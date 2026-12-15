import { z } from "zod/v4";
import type { SupabaseClient } from "@supabase/supabase-js";
import { ASYGNUZ_TENANT_ID } from "@/lib/constantes";
import { FECHA, MAX_FILAS, herramienta, type HerramientaModulo } from "./base";

// Financiero: clientes, ingresos, cuentas por cobrar, cuentas y gastos.
// Las vistas (v_saldo_cuentas, v_historico_mensual…) no traen tenant_id y
// con el service_role mezclarían organizaciones: se leen las tablas base,
// filtradas por tenant y sin borrados, y se suma aquí igual que las vistas.

const MES = z.string().regex(/^\d{4}-\d{2}$/, "usa AAAA-MM");
const num = (v: unknown) => (typeof v === "number" ? v : Number(v ?? 0)) || 0;
const redondear = (n: number) => Math.round(n);
const hoyBogota = () => new Date(Date.now() - 5 * 3600_000).toISOString().slice(0, 10);

function rangoMes(mes: string) {
  const [a, m] = mes.split("-").map(Number);
  const siguiente = m === 12 ? `${a + 1}-01` : `${a}-${String(m + 1).padStart(2, "0")}`;
  return { inicio: `${mes}-01`, fin: `${siguiente}-01` };
}

function mesAnterior(mes: string) {
  const [a, m] = mes.split("-").map(Number);
  return m === 1 ? `${a - 1}-12` : `${a}-${String(m - 1).padStart(2, "0")}`;
}

async function configuracion(admin: SupabaseClient, tenantId: string) {
  const { data } = await admin
    .from("configuracion")
    .select("trm_actual, mes_activo, meta_ingresos_cop, meta_margen_pct")
    .eq("tenant_id", tenantId)
    .maybeSingle();
  return data as { trm_actual: number | null; mes_activo: string | null; meta_ingresos_cop: number | null; meta_margen_pct: number | null } | null;
}

// Mes pedido, o el mes activo del dashboard, o el mes en curso.
async function mesPorDefecto(admin: SupabaseClient, tenantId: string, mes?: string) {
  if (mes) return mes;
  const c = await configuracion(admin, tenantId);
  return (c?.mes_activo ?? hoyBogota()).slice(0, 7);
}

// Ingresos cobrados (caja: fecha_pago_real) y gastos de un mes, como v_historico_mensual.
async function resultadoDelMes(admin: SupabaseClient, tenantId: string, mes: string) {
  const { inicio, fin } = rangoMes(mes);
  const [ing, gv, gf] = await Promise.all([
    admin
      .from("ingresos")
      .select("monto_cop")
      .eq("tenant_id", tenantId)
      .is("eliminado_en", null)
      .eq("estado", "Cobrado")
      .gte("fecha_pago_real", inicio)
      .lt("fecha_pago_real", fin),
    admin.from("gastos_variables").select("monto_cop").eq("tenant_id", tenantId).is("eliminado_en", null).eq("mes", inicio),
    admin.from("gastos_fijos").select("monto_cop").eq("tenant_id", tenantId).is("eliminado_en", null).eq("activo", true),
  ]);
  const ingresos = (ing.data ?? []).reduce((a, r) => a + num(r.monto_cop), 0);
  const variables = (gv.data ?? []).reduce((a, r) => a + num(r.monto_cop), 0);
  const fijos = (gf.data ?? []).reduce((a, r) => a + num(r.monto_cop), 0);
  const gastos = variables + fijos;
  return {
    ingresos_cop: redondear(ingresos),
    gastos_fijos_cop: redondear(fijos),
    gastos_variables_cop: redondear(variables),
    gastos_cop: redondear(gastos),
    utilidad_neta_cop: redondear(ingresos - gastos),
    margen_pct: ingresos > 0 ? Math.round(((ingresos - gastos) / ingresos) * 1000) / 10 : null,
  };
}

type Pendiente = {
  cliente: string | null;
  clientes: { nombre: string } | null;
  concepto: string | null;
  mes: string | null;
  moneda: string;
  monto_original: number;
  monto_cop: number;
  trm_estimada_hoy: number | null;
  fecha_pago_esperada: string | null;
  factura_no: string | null;
  tipo_ingreso: string | null;
};

const nombreCliente = (r: { cliente: string | null; clientes: { nombre: string } | null }) =>
  r.clientes?.nombre ?? r.cliente ?? "Sin cliente";

// Lo pendiente en COP: con la TRM de hoy si es en otra moneda y el cron ya la calculó.
const pendienteCop = (r: Pendiente) =>
  r.moneda !== "COP" && r.trm_estimada_hoy ? num(r.monto_original) * num(r.trm_estimada_hoy) : num(r.monto_cop);

async function pendientes(admin: SupabaseClient, tenantId: string) {
  const { data, error } = await admin
    .from("ingresos")
    .select("cliente, clientes(nombre), concepto, mes, moneda, monto_original, monto_cop, trm_estimada_hoy, fecha_pago_esperada, factura_no, tipo_ingreso")
    .eq("tenant_id", tenantId)
    .is("eliminado_en", null)
    .eq("estado", "Pendiente")
    .order("fecha_pago_esperada", { ascending: true, nullsFirst: false })
    .limit(1000);
  if (error) throw new Error(error.message);
  return (data ?? []) as unknown as Pendiente[];
}

export const FINANCIERO: HerramientaModulo[] = [
  herramienta({
    name: "resumen_financiero",
    description:
      "Resultado de un mes (por defecto el mes activo del dashboard): ingresos cobrados (por fecha de pago real), gastos fijos y variables, utilidad neta y margen; comparación con el mes anterior y con las metas; total pendiente por cobrar y TRM actual. Montos en COP.",
    modulo: "financiero",
    input: z.object({ mes: MES.optional().describe("AAAA-MM") }),
    run: async ({ mes }, { p, admin }) => {
      const elegido = await mesPorDefecto(admin, p.tenantId, mes);
      const [actual, anterior, config, porCobrar] = await Promise.all([
        resultadoDelMes(admin, p.tenantId, elegido),
        resultadoDelMes(admin, p.tenantId, mesAnterior(elegido)),
        configuracion(admin, p.tenantId),
        pendientes(admin, p.tenantId),
      ]);
      return {
        mes: elegido,
        ...actual,
        mes_anterior: { mes: mesAnterior(elegido), ...anterior },
        metas: { ingresos_cop: config?.meta_ingresos_cop ?? null, margen_pct: config?.meta_margen_pct ?? null },
        pendiente_por_cobrar_cop: redondear(porCobrar.reduce((a, r) => a + pendienteCop(r), 0)),
        trm_actual: config?.trm_actual ?? null,
        nota: "Ingresos en base caja: cuenta lo cobrado según la fecha real de pago.",
      };
    },
  }),

  herramienta({
    name: "cuentas_por_cobrar",
    description:
      "Lo que nos deben: cada ingreso pendiente con cliente, concepto, moneda, monto, monto estimado en COP (TRM de hoy si es en USD/EUR), fecha esperada de pago y días de mora; más totales por cliente y total general. Filtros: cliente y solo vencidas.",
    modulo: "financiero",
    input: z.object({
      cliente: z.string().max(100).optional().describe("Parte del nombre del cliente"),
      solo_vencidas: z.boolean().optional(),
    }),
    run: async ({ cliente, solo_vencidas }, { p, admin }) => {
      const hoy = hoyBogota();
      const filas = (await pendientes(admin, p.tenantId))
        .filter((r) => !cliente || nombreCliente(r).toLowerCase().includes(cliente.toLowerCase()))
        .map((r) => {
          const vencida = !!r.fecha_pago_esperada && r.fecha_pago_esperada < hoy;
          const dias = vencida ? Math.floor((Date.parse(hoy) - Date.parse(r.fecha_pago_esperada!)) / 86400_000) : 0;
          return {
            cliente: nombreCliente(r),
            concepto: r.concepto,
            tipo: r.tipo_ingreso,
            mes: r.mes,
            moneda: r.moneda,
            monto_original: num(r.monto_original),
            monto_cop_estimado: redondear(pendienteCop(r)),
            fecha_pago_esperada: r.fecha_pago_esperada,
            dias_vencido: dias,
            factura: r.factura_no,
          };
        })
        .filter((r) => !solo_vencidas || r.dias_vencido > 0);
      const porCliente = new Map<string, number>();
      for (const r of filas) porCliente.set(r.cliente, (porCliente.get(r.cliente) ?? 0) + r.monto_cop_estimado);
      return {
        total_cop: filas.reduce((a, r) => a + r.monto_cop_estimado, 0),
        vencido_cop: filas.filter((r) => r.dias_vencido > 0).reduce((a, r) => a + r.monto_cop_estimado, 0),
        por_cliente: [...porCliente.entries()].sort((a, b) => b[1] - a[1]).map(([c, t]) => ({ cliente: c, total_cop: t })),
        pendientes: filas.slice(0, MAX_FILAS),
      };
    },
  }),

  herramienta({
    name: "ingresos_del_mes",
    description: "Ingresos cobrados en un mes (por fecha real de pago): cliente, concepto, tipo, moneda, monto, TRM aplicada y monto en COP, con el total.",
    modulo: "financiero",
    input: z.object({ mes: MES.optional().describe("AAAA-MM; por defecto el mes activo") }),
    run: async ({ mes }, { p, admin }) => {
      const elegido = await mesPorDefecto(admin, p.tenantId, mes);
      const { inicio, fin } = rangoMes(elegido);
      const { data, error } = await admin
        .from("ingresos")
        .select("cliente, clientes(nombre), concepto, tipo_ingreso, moneda, monto_original, trm_aplicada, monto_cop, fecha_pago_real")
        .eq("tenant_id", p.tenantId)
        .is("eliminado_en", null)
        .eq("estado", "Cobrado")
        .gte("fecha_pago_real", inicio)
        .lt("fecha_pago_real", fin)
        .order("fecha_pago_real")
        .limit(MAX_FILAS);
      if (error) throw new Error(error.message);
      const filas = ((data ?? []) as unknown as (Pendiente & { trm_aplicada: number | null; fecha_pago_real: string })[]).map((r) => ({
        cliente: nombreCliente(r),
        concepto: r.concepto,
        tipo: r.tipo_ingreso,
        moneda: r.moneda,
        monto_original: num(r.monto_original),
        trm_aplicada: r.trm_aplicada,
        monto_cop: redondear(num(r.monto_cop)),
        fecha_pago: r.fecha_pago_real,
      }));
      return { mes: elegido, total_cop: filas.reduce((a, r) => a + r.monto_cop, 0), ingresos: filas };
    },
  }),

  herramienta({
    name: "ingresos_por_cliente",
    description:
      "Por cliente: cobrado en el periodo (por fecha de pago), pendiente hoy, número de cobros, último pago y participación en el total. Sin fechas: los últimos 12 meses.",
    modulo: "financiero",
    input: z.object({
      desde: FECHA.optional(),
      hasta: FECHA.optional(),
      cliente: z.string().max(100).optional().describe("Parte del nombre del cliente"),
    }),
    run: async ({ desde, hasta, cliente }, { p, admin }) => {
      const hoy = hoyBogota();
      const inicio = desde ?? `${Number(hoy.slice(0, 4)) - 1}${hoy.slice(4, 7)}-01`;
      const fin = hasta ?? hoy;
      const [cobrados, porCobrar] = await Promise.all([
        admin
          .from("ingresos")
          .select("cliente, clientes(nombre), monto_cop, fecha_pago_real")
          .eq("tenant_id", p.tenantId)
          .is("eliminado_en", null)
          .eq("estado", "Cobrado")
          .gte("fecha_pago_real", inicio)
          .lte("fecha_pago_real", fin)
          .limit(5000),
        pendientes(admin, p.tenantId),
      ]);
      if (cobrados.error) throw new Error(cobrados.error.message);
      const mapa = new Map<string, { cobrado_cop: number; cobros: number; ultimo_pago: string | null; pendiente_cop: number }>();
      const fila = (c: string) => mapa.get(c) ?? mapa.set(c, { cobrado_cop: 0, cobros: 0, ultimo_pago: null, pendiente_cop: 0 }).get(c)!;
      for (const r of (cobrados.data ?? []) as unknown as (Pendiente & { fecha_pago_real: string })[]) {
        const f = fila(nombreCliente(r));
        f.cobrado_cop += num(r.monto_cop);
        f.cobros += 1;
        if (!f.ultimo_pago || r.fecha_pago_real > f.ultimo_pago) f.ultimo_pago = r.fecha_pago_real;
      }
      for (const r of porCobrar) fila(nombreCliente(r)).pendiente_cop += pendienteCop(r);
      const total = [...mapa.values()].reduce((a, f) => a + f.cobrado_cop, 0);
      const clientes = [...mapa.entries()]
        .filter(([c]) => !cliente || c.toLowerCase().includes(cliente.toLowerCase()))
        .map(([c, f]) => ({
          cliente: c,
          cobrado_cop: redondear(f.cobrado_cop),
          pendiente_cop: redondear(f.pendiente_cop),
          cobros: f.cobros,
          ultimo_pago: f.ultimo_pago,
          participacion_pct: total > 0 ? Math.round((f.cobrado_cop / total) * 1000) / 10 : 0,
        }))
        .sort((a, b) => b.cobrado_cop - a.cobrado_cop);
      return { desde: inicio, hasta: fin, total_cobrado_cop: redondear(total), clientes };
    },
  }),

  herramienta({
    name: "saldos_cuentas",
    description:
      "Saldo actual de cada cuenta (saldo inicial ± movimientos) en su moneda, totales por moneda y total consolidado en COP (USD con la TRM actual; EUR queda aparte).",
    modulo: "financiero",
    input: z.object({ incluir_inactivas: z.boolean().optional() }),
    run: async ({ incluir_inactivas }, { p, admin }) => {
      let q = admin.from("cuentas").select("id, nombre, moneda, tipo, activa, saldo_inicial").eq("tenant_id", p.tenantId).is("eliminado_en", null);
      if (!incluir_inactivas) q = q.eq("activa", true);
      const [{ data: cuentas, error }, { data: movs }, config] = await Promise.all([
        q,
        admin.from("movimientos_cuenta").select("cuenta_id, tipo, monto").eq("tenant_id", p.tenantId).is("eliminado_en", null).limit(20000),
        configuracion(admin, p.tenantId),
      ]);
      if (error) throw new Error(error.message);
      const SUMAN = ["Ingreso", "Compra USD", "Compra EUR", "Rendimiento", "Transferencia Entrada"];
      const RESTAN = ["Gasto", "Venta USD", "Venta EUR", "Transferencia Salida"];
      const delta = new Map<string, number>();
      for (const m of movs ?? []) {
        const signo = SUMAN.includes(m.tipo) ? 1 : RESTAN.includes(m.tipo) ? -1 : 0;
        delta.set(m.cuenta_id, (delta.get(m.cuenta_id) ?? 0) + signo * num(m.monto));
      }
      const filas = (cuentas ?? []).map((c) => ({
        cuenta: c.nombre as string,
        tipo: c.tipo as string,
        moneda: c.moneda as string,
        activa: c.activa as boolean,
        saldo: Math.round((num(c.saldo_inicial) + (delta.get(c.id) ?? 0)) * 100) / 100,
      }));
      const porMoneda: Record<string, number> = {};
      for (const f of filas) porMoneda[f.moneda] = (porMoneda[f.moneda] ?? 0) + f.saldo;
      const trm = num(config?.trm_actual);
      return {
        cuentas: filas,
        total_por_moneda: porMoneda,
        consolidado_cop_sin_eur: redondear((porMoneda.COP ?? 0) + (porMoneda.USD ?? 0) * trm),
        trm_usada: trm || null,
      };
    },
  }),

  herramienta({
    name: "movimientos_cuenta",
    description: "Movimientos de las cuentas en un rango (por defecto los últimos 30 días): fecha, cuenta, tipo, monto, tasa de cambio y descripción. Filtro opcional por nombre de cuenta.",
    modulo: "financiero",
    input: z.object({
      cuenta: z.string().max(100).optional(),
      desde: FECHA.optional(),
      hasta: FECHA.optional(),
      limite: z.number().int().min(1).max(MAX_FILAS).optional(),
    }),
    run: async ({ cuenta, desde, hasta, limite }, { p, admin }) => {
      const hoy = hoyBogota();
      const inicio = desde ?? new Date(Date.parse(hoy) - 30 * 86400_000).toISOString().slice(0, 10);
      const { data, error } = await admin
        .from("movimientos_cuenta")
        .select("fecha, tipo, monto, tasa_cambio, descripcion, cuentas(nombre, moneda)")
        .eq("tenant_id", p.tenantId)
        .is("eliminado_en", null)
        .gte("fecha", inicio)
        .lte("fecha", hasta ?? hoy)
        .order("fecha", { ascending: false })
        .limit(1000);
      if (error) throw new Error(error.message);
      const filas = ((data ?? []) as unknown as { fecha: string; tipo: string; monto: number; tasa_cambio: number | null; descripcion: string | null; cuentas: { nombre: string; moneda: string } | null }[])
        .filter((m) => !cuenta || (m.cuentas?.nombre ?? "").toLowerCase().includes(cuenta.toLowerCase()))
        .slice(0, limite ?? 100)
        .map((m) => ({ fecha: m.fecha, cuenta: m.cuentas?.nombre, moneda: m.cuentas?.moneda, tipo: m.tipo, monto: num(m.monto), tasa_cambio: m.tasa_cambio, descripcion: m.descripcion }));
      return { desde: inicio, hasta: hasta ?? hoy, movimientos: filas };
    },
  }),

  herramienta({
    name: "clientes_financiero",
    description: "Lista de clientes del módulo financiero con tipo, estado (Activo, En riesgo, Pausado, Terminado), fecha de inicio y contacto.",
    modulo: "financiero",
    input: z.object({ estado: z.enum(["Activo", "En riesgo", "Pausado", "Terminado"]).optional() }),
    run: async ({ estado }, { p, admin }) => {
      let q = admin
        .from("clientes")
        .select("nombre, tipo, estado, fecha_inicio, contacto")
        .eq("tenant_id", p.tenantId)
        .is("eliminado_en", null)
        .order("nombre")
        .limit(MAX_FILAS);
      if (estado) q = q.eq("estado", estado);
      const { data, error } = await q;
      if (error) throw new Error(error.message);
      return { total: data?.length ?? 0, clientes: data ?? [] };
    },
  }),

  herramienta({
    name: "deudas_personales",
    description: "Deudas personales entre los socios (acreedor, deudor, monto, moneda, fecha, estado) y lo pendiente por acreedor. Solo ASYGNUZ.",
    modulo: "financiero",
    // La tabla no tiene tenant_id: es de los socios de ASYGNUZ y de nadie más.
    requiere: (p) => p.tenantId === ASYGNUZ_TENANT_ID,
    input: z.object({ estado: z.enum(["Pendiente", "Pagado"]).optional() }),
    run: async ({ estado }, { admin }) => {
      let q = admin
        .from("deudas_personales")
        .select("acreedor, deudor, monto, moneda, fecha, estado")
        .is("eliminado_en", null)
        .order("fecha", { ascending: false })
        .limit(MAX_FILAS);
      if (estado) q = q.eq("estado", estado);
      const { data, error } = await q;
      if (error) throw new Error(error.message);
      const pendientePorAcreedor: Record<string, Record<string, number>> = {};
      for (const d of data ?? []) {
        if (d.estado !== "Pendiente") continue;
        const a = (pendientePorAcreedor[d.acreedor] ??= {});
        a[d.moneda] = (a[d.moneda] ?? 0) + num(d.monto);
      }
      return { pendiente_por_acreedor: pendientePorAcreedor, deudas: data ?? [] };
    },
  }),
];
