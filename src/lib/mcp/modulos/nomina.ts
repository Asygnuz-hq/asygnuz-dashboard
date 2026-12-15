import { z } from "zod/v4";
import type { SupabaseClient } from "@supabase/supabase-js";
import { MAX_FILAS, herramienta, type HerramientaModulo } from "./base";

// Nómina: equipo fijo, diseñadores (pago por pieza) y nómina de RRHH.
// v_resumen_disenador y v_costo_equipo_mes no traen tenant_id: con el
// service_role mezclarían organizaciones, así que se suman las tablas base.

const MES = z.string().regex(/^\d{4}-\d{2}$/, "usa AAAA-MM");
const num = (v: unknown) => (typeof v === "number" ? v : Number(v ?? 0)) || 0;

async function mesPorDefecto(admin: SupabaseClient, tenantId: string, mes?: string) {
  if (mes) return mes;
  const { data } = await admin.from("configuracion").select("mes_activo").eq("tenant_id", tenantId).maybeSingle();
  return ((data?.mes_activo as string | null) ?? new Date(Date.now() - 5 * 3600_000).toISOString()).slice(0, 7);
}

type Tarea = {
  disenador_id: string;
  mes: string;
  proyecto_tarea: string | null;
  tipo: string | null;
  piezas_entregadas: number | null;
  revisiones: number | null;
  fecha_limite: string | null;
  fecha_entregada: string | null;
  estado: string | null;
  tarifa_cop: number | null;
  total_cop: number | null;
  calificacion: number | null;
  aprobado: boolean | null;
  clientes: { nombre: string } | null;
};

const COLUMNAS_TAREA =
  "disenador_id, mes, proyecto_tarea, tipo, piezas_entregadas, revisiones, fecha_limite, fecha_entregada, estado, tarifa_cop, total_cop, calificacion, aprobado, clientes(nombre)";

async function tareasDelMes(admin: SupabaseClient, tenantId: string, mes: string): Promise<Tarea[]> {
  const { data, error } = await admin
    .from("control_mensual_tareas")
    .select(COLUMNAS_TAREA)
    .eq("tenant_id", tenantId)
    .is("eliminado_en", null)
    .eq("mes", `${mes}-01`)
    .limit(2000);
  if (error) throw new Error(error.message);
  return (data ?? []) as unknown as Tarea[];
}

async function disenadores(admin: SupabaseClient, tenantId: string) {
  const { data } = await admin.from("disenadores").select("id, nombre, activo").eq("tenant_id", tenantId).is("eliminado_en", null);
  return new Map((data ?? []).map((d) => [d.id as string, { nombre: d.nombre as string, activo: d.activo as boolean }]));
}

function resumir(tareas: Tarea[]) {
  const calificadas = tareas.filter((t) => t.calificacion != null);
  return {
    tareas: tareas.length,
    piezas: tareas.reduce((a, t) => a + num(t.piezas_entregadas), 0),
    revisiones: tareas.reduce((a, t) => a + num(t.revisiones), 0),
    total_a_pagar_cop: Math.round(tareas.reduce((a, t) => a + num(t.total_cop), 0)),
    sin_aprobar: tareas.filter((t) => !t.aprobado).length,
    calificacion_promedio: calificadas.length
      ? Math.round((calificadas.reduce((a, t) => a + num(t.calificacion), 0) / calificadas.length) * 10) / 10
      : null,
  };
}

export const NOMINA: HerramientaModulo[] = [
  herramienta({
    name: "equipo_actual",
    description:
      "Quiénes están en el equipo: personal fijo (rol, moneda y costo mensual en COP, fecha de ingreso), diseñadores por pieza y empleados de RRHH (estado y fecha de ingreso).",
    modulo: "nomina",
    input: z.object({ incluir_inactivos: z.boolean().optional() }),
    run: async ({ incluir_inactivos }, { p, admin }) => {
      let fijos = admin
        .from("equipo")
        .select("nombre, rol, moneda, costo_mensual, costo_mensual_cop, fecha_ingreso, activo")
        .eq("tenant_id", p.tenantId)
        .is("eliminado_en", null)
        .order("nombre");
      if (!incluir_inactivos) fijos = fijos.eq("activo", true);
      const [f, d, e] = await Promise.all([
        fijos,
        disenadores(admin, p.tenantId),
        admin.from("empleados").select("nombres, apellidos, estado, fecha_ingreso").eq("tenant_id", p.tenantId).order("nombres"),
      ]);
      if (f.error) throw new Error(f.error.message);
      return {
        fijos: f.data ?? [],
        disenadores: [...d.entries()]
          .filter(([, x]) => incluir_inactivos || x.activo)
          .map(([id, x]) => ({ id, nombre: x.nombre, activo: x.activo })),
        empleados: (e.data ?? []).map((x) => ({ nombre: `${x.nombres} ${x.apellidos ?? ""}`.trim(), estado: x.estado, fecha_ingreso: x.fecha_ingreso })),
      };
    },
  }),

  herramienta({
    name: "pago_disenadores_mes",
    description:
      "Lo que se le debe a cada diseñador en un mes (por defecto el mes activo): tareas, piezas, revisiones, total a pagar en COP, tareas sin aprobar y calificación promedio; más el total del mes.",
    modulo: "nomina",
    input: z.object({ mes: MES.optional().describe("AAAA-MM") }),
    run: async ({ mes }, { p, admin }) => {
      const elegido = await mesPorDefecto(admin, p.tenantId, mes);
      const [tareas, nombres] = await Promise.all([tareasDelMes(admin, p.tenantId, elegido), disenadores(admin, p.tenantId)]);
      const porDisenador = new Map<string, Tarea[]>();
      for (const t of tareas) porDisenador.set(t.disenador_id, [...(porDisenador.get(t.disenador_id) ?? []), t]);
      const filas = [...porDisenador.entries()]
        .map(([id, ts]) => ({ disenador_id: id, disenador: nombres.get(id)?.nombre ?? "Sin nombre", ...resumir(ts) }))
        .sort((a, b) => b.total_a_pagar_cop - a.total_a_pagar_cop);
      return { mes: elegido, total_cop: filas.reduce((a, f) => a + f.total_a_pagar_cop, 0), disenadores: filas };
    },
  }),

  herramienta({
    name: "resumen_nomina_mes",
    description:
      "Costo del equipo en un mes (por defecto el mes activo): costo fijo, pago a diseñadores y total en COP; más la nómina de RRHH de ese periodo si existe (estado, devengado, deducciones, aportes de la empresa).",
    modulo: "nomina",
    input: z.object({ mes: MES.optional().describe("AAAA-MM") }),
    run: async ({ mes }, { p, admin }) => {
      const elegido = await mesPorDefecto(admin, p.tenantId, mes);
      const [anio, m] = elegido.split("-").map(Number);
      const [fijos, tareas, nomina] = await Promise.all([
        admin.from("equipo").select("costo_mensual_cop").eq("tenant_id", p.tenantId).is("eliminado_en", null).eq("activo", true),
        tareasDelMes(admin, p.tenantId, elegido),
        admin
          .from("nominas")
          .select("estado, total_devengado, total_deducido, total_aportes_empresa")
          .eq("tenant_id", p.tenantId)
          .eq("periodo_anio", anio)
          .eq("periodo_mes", m)
          .maybeSingle(),
      ]);
      const costoFijo = Math.round((fijos.data ?? []).reduce((a, r) => a + num(r.costo_mensual_cop), 0));
      const disenos = resumir(tareas).total_a_pagar_cop;
      return {
        mes: elegido,
        costo_fijo_cop: costoFijo,
        costo_disenadores_cop: disenos,
        costo_total_cop: costoFijo + disenos,
        nomina_rrhh: nomina.data ?? null,
      };
    },
  }),

  herramienta({
    name: "detalle_disenador",
    description:
      "Detalle de un diseñador (por id o parte del nombre): histórico (total pagado, piezas, calificación promedio, % aprobadas) y sus tareas de un mes (por defecto el activo) con cliente, tipo, piezas, estado, fechas, tarifa y total.",
    modulo: "nomina",
    input: z.object({
      disenador: z.string().min(2).max(100).describe("Id o parte del nombre"),
      mes: MES.optional().describe("AAAA-MM"),
    }),
    run: async ({ disenador, mes }, { p, admin }) => {
      const nombres = await disenadores(admin, p.tenantId);
      const coincide = [...nombres.entries()].filter(
        ([id, d]) => id === disenador || d.nombre.toLowerCase().includes(disenador.toLowerCase())
      );
      if (!coincide.length) return "No encontré ese diseñador. Usa equipo_actual para ver los nombres.";
      if (coincide.length > 1) return { varios: coincide.map(([id, d]) => ({ id, nombre: d.nombre })) };
      const [id, d] = coincide[0];
      const elegido = await mesPorDefecto(admin, p.tenantId, mes);
      const { data, error } = await admin
        .from("control_mensual_tareas")
        .select(COLUMNAS_TAREA)
        .eq("tenant_id", p.tenantId)
        .is("eliminado_en", null)
        .eq("disenador_id", id)
        .order("mes", { ascending: false })
        .limit(2000);
      if (error) throw new Error(error.message);
      const todas = (data ?? []) as unknown as Tarea[];
      const delMes = todas.filter((t) => t.mes.startsWith(elegido));
      const hist = resumir(todas);
      return {
        nombre: d.nombre,
        activo: d.activo,
        historico: {
          total_pagado_cop: hist.total_a_pagar_cop,
          piezas: hist.piezas,
          calificacion_promedio: hist.calificacion_promedio,
          pct_aprobadas: todas.length ? Math.round(((todas.length - hist.sin_aprobar) / todas.length) * 1000) / 10 : null,
        },
        mes: elegido,
        resumen_mes: resumir(delMes),
        tareas: delMes.slice(0, MAX_FILAS).map((t) => ({
          cliente: t.clientes?.nombre ?? null,
          proyecto: t.proyecto_tarea,
          tipo: t.tipo,
          piezas: t.piezas_entregadas,
          revisiones: t.revisiones,
          estado: t.estado,
          fecha_limite: t.fecha_limite,
          fecha_entregada: t.fecha_entregada,
          tarifa_cop: t.tarifa_cop,
          total_cop: t.total_cop,
          aprobado: t.aprobado,
        })),
      };
    },
  }),

  herramienta({
    name: "historial_nominas",
    description: "Nóminas de RRHH de un año (por defecto el actual): periodo, estado, total devengado, deducido y aportes de la empresa.",
    modulo: "nomina",
    input: z.object({ anio: z.number().int().min(2020).max(2100).optional() }),
    run: async ({ anio }, { p, admin }) => {
      const elegido = anio ?? Number(new Date(Date.now() - 5 * 3600_000).toISOString().slice(0, 4));
      const { data, error } = await admin
        .from("nominas")
        .select("periodo_mes, periodo_anio, estado, total_devengado, total_deducido, total_aportes_empresa")
        .eq("tenant_id", p.tenantId)
        .eq("periodo_anio", elegido)
        .order("periodo_mes");
      if (error) throw new Error(error.message);
      return { anio: elegido, nominas: data ?? [] };
    },
  }),
];
