import { z } from "zod/v4";
import type { SupabaseClient } from "@supabase/supabase-js";
import { calcularAvance } from "@/lib/portal/avance";
import { calcularVentana24h, determinarCanalRespuesta } from "@/lib/bandeja/texto";
import { MAX_FILAS, herramienta, type HerramientaModulo } from "./base";
import type { PrincipalMcp } from "../tokens";

// Portales de clientes y marketing (bandeja de Instagram, flujos, informe de
// pauta). Las pantallas exigen gestiona_portales; aquí también. Nunca salen
// tokens, rutas de Storage ni el JSON crudo de Meta, y de los mensajes de
// terceros solo una vista previa corta.

const gestiona = (p: PrincipalMcp) => p.gestionaPortales;
const veDinero = (p: PrincipalMcp) => p.modulos.financiero === true || p.modulos.marketing_pauta === true;
const hoyBogota = () => new Date(Date.now() - 5 * 3600_000).toISOString().slice(0, 10);
const previa = (t: string | null) => (t && t.length > 140 ? `${t.slice(0, 140)}…` : t);
const horasDesde = (iso: string) => Math.round((Date.now() - Date.parse(iso)) / 3600_000);

type Portal = { id: string; nombre: string; subdominio: string | null };

async function portales(admin: SupabaseClient): Promise<Portal[]> {
  const { data, error } = await admin
    .from("tenants")
    .select("id, nombre, subdominio")
    .eq("modulos_habilitados->>portal_cliente", "true")
    .order("nombre");
  if (error) throw new Error(error.message);
  return (data ?? []) as Portal[];
}

// Un portal por nombre (parte del nombre o subdominio). Varios: los lista.
async function unPortal(admin: SupabaseClient, cliente: string): Promise<Portal | string> {
  const t = cliente.toLowerCase();
  const todos = await portales(admin);
  const exacto = todos.find((x) => x.nombre.toLowerCase() === t || x.subdominio?.toLowerCase() === t);
  if (exacto) return exacto;
  const parecidos = todos.filter((x) => x.nombre.toLowerCase().includes(t) || x.subdominio?.toLowerCase().includes(t));
  if (parecidos.length === 1) return parecidos[0];
  if (!parecidos.length) return `No hay un portal que se llame "${cliente}". Portales: ${todos.map((x) => x.nombre).join(", ")}.`;
  return `Hay varios portales que coinciden: ${parecidos.map((x) => x.nombre).join(", ")}. Di cuál.`;
}

function contar<T>(filas: T[], clave: (f: T) => string): Record<string, number> {
  const c: Record<string, number> = {};
  for (const f of filas) c[clave(f)] = (c[clave(f)] ?? 0) + 1;
  return c;
}

export const PORTALES: HerramientaModulo[] = [
  herramienta({
    name: "portales_de_clientes",
    description:
      "Los portales de clientes con su estado: fechas y tipo de proyecto, piezas esperando aprobación del cliente, publicaciones de la parrilla en los próximos 14 días, cambios pedidos por el cliente y si tienen Meta y Kaneo conectados.",
    modulo: "operacion",
    requiere: gestiona,
    input: z.object({}),
    run: async (_a, { admin }) => {
      const lista = await portales(admin);
      if (!lista.length) return { portales: [] };
      const ids = lista.map((x) => x.id);
      const hoy = hoyBogota();
      const en14 = new Date(Date.parse(hoy) + 14 * 86400_000).toISOString().slice(0, 10);
      const [proy, piezas, parrilla, cambios, meta, kaneo] = await Promise.all([
        admin.from("portal_proyecto").select("tenant_id, fecha_inicio, fecha_fin, tipo_proyecto").in("tenant_id", ids),
        admin.from("portal_piezas").select("tenant_id").in("tenant_id", ids).eq("estado", "pendiente").is("archivada_en", null),
        admin.from("portal_contenido").select("tenant_id").in("tenant_id", ids).gte("fecha_publicacion", hoy).lte("fecha_publicacion", en14),
        admin.from("portal_contenido").select("tenant_id").in("tenant_id", ids).eq("aprobacion_cliente", "cambios"),
        admin.from("portal_meta_conexiones").select("tenant_id").in("tenant_id", ids),
        admin.from("portal_kaneo_proyectos").select("tenant_id").in("tenant_id", ids),
      ]);
      const por = (r: { data: { tenant_id: string }[] | null }) => contar(r.data ?? [], (f) => f.tenant_id);
      const [nPiezas, nParrilla, nCambios, nMeta, nKaneo] = [por(piezas), por(parrilla), por(cambios), por(meta), por(kaneo)];
      const proyecto = new Map((proy.data ?? []).map((x) => [x.tenant_id as string, x]));
      return {
        portales: lista.map((x) => ({
          cliente: x.nombre,
          subdominio: x.subdominio,
          tipo_proyecto: proyecto.get(x.id)?.tipo_proyecto ?? null,
          fecha_inicio: proyecto.get(x.id)?.fecha_inicio ?? null,
          fecha_fin: proyecto.get(x.id)?.fecha_fin ?? null,
          piezas_por_aprobar: nPiezas[x.id] ?? 0,
          parrilla_proximos_14_dias: nParrilla[x.id] ?? 0,
          cambios_pedidos: nCambios[x.id] ?? 0,
          meta_conectado: (nMeta[x.id] ?? 0) > 0,
          kaneo_conectado: (nKaneo[x.id] ?? 0) > 0,
        })),
      };
    },
  }),

  herramienta({
    name: "piezas_por_aprobar",
    description:
      "Piezas que el cliente todavía no aprueba en su portal (por revisar y sin archivar): cliente, título, fase (historias, fee, pauta), entrega, tipo, formato, comentario del equipo y días esperando. Filtros: cliente y fase.",
    modulo: "operacion",
    requiere: gestiona,
    input: z.object({
      cliente: z.string().max(100).optional(),
      fase: z.enum(["historias", "fee", "pauta"]).optional(),
    }),
    run: async ({ cliente, fase }, { admin }) => {
      let ids: string[] | null = null;
      let nombres = new Map<string, string>();
      if (cliente) {
        const portal = await unPortal(admin, cliente);
        if (typeof portal === "string") return portal;
        ids = [portal.id];
        nombres = new Map([[portal.id, portal.nombre]]);
      } else {
        const todos = await portales(admin);
        ids = todos.map((x) => x.id);
        nombres = new Map(todos.map((x) => [x.id, x.nombre]));
      }
      let q = admin
        .from("portal_piezas")
        .select("tenant_id, titulo, fase, entrega, tipo, formato, nota, creado_en")
        .in("tenant_id", ids)
        .eq("estado", "pendiente")
        .is("archivada_en", null)
        .order("creado_en")
        .limit(MAX_FILAS);
      if (fase) q = q.eq("fase", fase);
      const { data, error } = await q;
      if (error) throw new Error(error.message);
      const filas = (data ?? []).map((x) => ({
        cliente: nombres.get(x.tenant_id as string) ?? null,
        titulo: x.titulo,
        fase: x.fase,
        entrega: x.entrega,
        tipo: x.tipo,
        formato: x.formato,
        comentario_equipo: x.nota,
        dias_esperando: Math.floor((Date.now() - Date.parse(x.creado_en as string)) / 86400_000),
      }));
      return { total: filas.length, por_cliente: contar(filas, (f) => f.cliente ?? "—"), piezas: filas };
    },
  }),

  herramienta({
    name: "resumen_de_portal",
    description:
      "Resumen del portal de un cliente: datos del proyecto, últimas reuniones, hojas de trabajo, pilares de contenido, piezas por estado y destino, parrilla por estado y aprobación del cliente, y las cuentas de Meta y proyectos de Kaneo conectados.",
    modulo: "operacion",
    requiere: gestiona,
    input: z.object({ cliente: z.string().min(2).max(100) }),
    run: async ({ cliente }, { p, admin }) => {
      const portal = await unPortal(admin, cliente);
      if (typeof portal === "string") return portal;
      const t = portal.id;
      const [proy, reuniones, hojas, pilares, piezas, parrilla, metas, kaneo] = await Promise.all([
        admin
          .from("portal_proyecto")
          .select("fecha_inicio, fecha_fin, tipo_proyecto, descripcion, contacto_nombre, responsable_nombre, presupuesto_mensual_pauta")
          .eq("tenant_id", t)
          .maybeSingle(),
        admin.from("portal_reuniones").select("titulo, fecha").eq("tenant_id", t).order("fecha", { ascending: false }).limit(3),
        admin.from("portal_hojas").select("titulo, tipo, visible_cliente").eq("tenant_id", t).order("orden"),
        admin.from("portal_pilares").select("titulo, texto").eq("tenant_id", t).order("orden"),
        admin.from("portal_piezas").select("estado, destinos, archivada_en").eq("tenant_id", t),
        admin.from("portal_contenido").select("estado, aprobacion_cliente").eq("tenant_id", t),
        admin.from("portal_meta_conexiones").select("meta_conexiones(cliente_nombre, instagram_username)").eq("tenant_id", t),
        admin.from("portal_kaneo_proyectos").select("kaneo_project_nombre").eq("tenant_id", t),
      ]);
      const pz = (piezas.data ?? []) as { estado: string; destinos: string[] | null; archivada_en: string | null }[];
      const { presupuesto_mensual_pauta, ...proyecto } = (proy.data ?? {}) as Record<string, unknown>;
      return {
        cliente: portal.nombre,
        subdominio: portal.subdominio,
        proyecto: { ...proyecto, ...(veDinero(p) ? { presupuesto_mensual_pauta } : {}) },
        ultimas_reuniones: reuniones.data ?? [],
        hojas: hojas.data ?? [],
        pilares: pilares.data ?? [],
        piezas: {
          en_aprobacion_por_estado: contar(pz.filter((x) => !x.archivada_en), (x) => x.estado),
          ya_en_parrilla: pz.filter((x) => x.archivada_en).length,
          aprobadas_por_destino: contar(
            pz.filter((x) => x.estado === "aprobada").flatMap((x) => x.destinos ?? []),
            (d) => d
          ),
        },
        parrilla: {
          por_estado: contar((parrilla.data ?? []) as { estado: string }[], (x) => x.estado),
          por_aprobacion_cliente: contar((parrilla.data ?? []) as { aprobacion_cliente: string | null }[], (x) => x.aprobacion_cliente ?? "pendiente"),
        },
        meta: ((metas.data ?? []) as unknown as { meta_conexiones: { cliente_nombre: string; instagram_username: string | null } | null }[])
          .map((x) => x.meta_conexiones)
          .filter(Boolean),
        kaneo: (kaneo.data ?? []).map((x) => x.kaneo_project_nombre),
      };
    },
  }),

  herramienta({
    name: "avance_de_cliente",
    description:
      "El avance completo de un cliente como lo ve en su portal: resumen en palabras, metas del periodo, trabajo (Kaneo), contenido (parrilla e Instagram), pauta y cuenta. Periodo: 7d, 30d (por defecto), 90d o mes.",
    modulo: "operacion",
    requiere: (p) => gestiona(p) && veDinero(p),
    input: z.object({
      cliente: z.string().min(2).max(100),
      periodo: z.enum(["7d", "30d", "90d", "mes"]).optional(),
    }),
    run: async ({ cliente, periodo }, { admin }) => {
      const portal = await unPortal(admin, cliente);
      if (typeof portal === "string") return portal;
      return { cliente: portal.nombre, ...(await calcularAvance(portal.id, periodo ?? "30d")) };
    },
  }),

  herramienta({
    name: "bandeja_sin_responder",
    description:
      "Bandeja de Instagram: conversaciones y comentarios sin responder de los últimos días (por defecto 7), por cuenta: usuario, tipo, vista previa corta, cuándo llegó, horas esperando, por dónde se puede responder y si la ventana de 24 h sigue abierta. Filtros: cliente y tipo.",
    modulo: "marketing_pauta",
    requiere: gestiona,
    input: z.object({
      cliente: z.string().max(100).optional().describe("Parte del nombre del cliente o de la cuenta"),
      tipo: z.enum(["message", "comment"]).optional(),
      dias: z.number().int().min(1).max(30).optional(),
    }),
    run: async ({ cliente, tipo, dias }, { p, admin }) => {
      const { data: conexiones } = await admin
        .from("meta_conexiones")
        .select("id, cliente_nombre, instagram_username")
        .eq("tenant_id", p.tenantId);
      const cuentas = new Map(
        (conexiones ?? [])
          .filter(
            (c) =>
              !cliente ||
              (c.cliente_nombre ?? "").toLowerCase().includes(cliente.toLowerCase()) ||
              (c.instagram_username ?? "").toLowerCase().includes(cliente.toLowerCase())
          )
          .map((c) => [c.id as string, c])
      );
      if (!cuentas.size) return { total: 0, conversaciones: [] };
      let q = admin
        .from("ig_conversaciones")
        .select(
          "conexion_id, ig_usuario_nombre, ultimo_mensaje_usuario_en, ultimo_dm_usuario_en, ha_enviado_dm, comment_id_origen, respuesta_privada_enviada, ultimo_mensaje_texto, tipo_ultimo_evento"
        )
        .in("conexion_id", [...cuentas.keys()])
        .eq("estado", "pendiente")
        .gte("ultimo_mensaje_usuario_en", new Date(Date.now() - (dias ?? 7) * 86400_000).toISOString())
        .order("ultimo_mensaje_usuario_en", { ascending: false })
        .limit(MAX_FILAS);
      if (tipo) q = q.eq("tipo_ultimo_evento", tipo);
      const { data, error } = await q;
      if (error) throw new Error(error.message);
      const filas = (data ?? []).map((c) => {
        const cuenta = cuentas.get(c.conexion_id as string);
        const ref = c.ha_enviado_dm && c.ultimo_dm_usuario_en ? c.ultimo_dm_usuario_en : c.ultimo_mensaje_usuario_en;
        const ventana = calcularVentana24h(ref as string);
        return {
          cuenta: cuenta?.instagram_username ? `@${cuenta.instagram_username}` : cuenta?.cliente_nombre,
          cliente: cuenta?.cliente_nombre,
          usuario: c.ig_usuario_nombre ? `@${c.ig_usuario_nombre}` : null,
          tipo: c.tipo_ultimo_evento,
          vista_previa: previa(c.ultimo_mensaje_texto as string | null),
          recibido: c.ultimo_mensaje_usuario_en,
          horas_esperando: horasDesde(c.ultimo_mensaje_usuario_en as string),
          se_puede_responder_por: determinarCanalRespuesta(c as Parameters<typeof determinarCanalRespuesta>[0]).canal,
          ventana_24h_abierta: !ventana.vencida,
        };
      });
      return { total: filas.length, por_cuenta: contar(filas, (f) => f.cuenta ?? "—"), conversaciones: filas };
    },
  }),

  herramienta({
    name: "flujos_de_instagram",
    description:
      "Flujos automáticos de Instagram (palabra clave → respuesta pública → DM con enlaces): cuenta, nombre, palabras clave, dónde aplica, si está activo, cuántas veces respondió y falló en 30 días y los clics de sus enlaces.",
    modulo: "marketing_pauta",
    requiere: gestiona,
    input: z.object({ cliente: z.string().max(100).optional() }),
    run: async ({ cliente }, { p, admin }) => {
      const { data: conexiones } = await admin
        .from("meta_conexiones")
        .select("id, cliente_nombre, instagram_username")
        .eq("tenant_id", p.tenantId);
      const cuentas = new Map(
        (conexiones ?? [])
          .filter((c) => !cliente || `${c.cliente_nombre} ${c.instagram_username ?? ""}`.toLowerCase().includes(cliente.toLowerCase()))
          .map((c) => [c.id as string, c])
      );
      if (!cuentas.size) return { flujos: [] };
      const { data: flujos, error } = await admin
        .from("ig_flujos")
        .select("id, conexion_id, nombre, palabras_clave, aplica_a, activo, actualizado_en")
        .in("conexion_id", [...cuentas.keys()])
        .order("nombre");
      if (error) throw new Error(error.message);
      const ids = (flujos ?? []).map((f) => f.id as string);
      if (!ids.length) return { flujos: [] };
      const hace30 = new Date(Date.now() - 30 * 86400_000).toISOString();
      const [acciones, links] = await Promise.all([
        admin.from("ig_acciones").select("flujo_id, resultado").in("flujo_id", ids).gte("ejecutado_en", hace30).limit(10000),
        admin.from("ig_links_tracking").select("flujo_id, titulo, clics_count").in("flujo_id", ids),
      ]);
      return {
        flujos: (flujos ?? []).map((f) => {
          const propias = (acciones.data ?? []).filter((a) => a.flujo_id === f.id);
          const cuenta = cuentas.get(f.conexion_id as string);
          return {
            cuenta: cuenta?.instagram_username ? `@${cuenta.instagram_username}` : cuenta?.cliente_nombre,
            nombre: f.nombre,
            palabras_clave: f.palabras_clave,
            aplica_a: f.aplica_a,
            activo: f.activo,
            respuestas_30d: propias.filter((a) => a.resultado === "exito").length,
            errores_30d: propias.filter((a) => a.resultado !== "exito").length,
            enlaces: (links.data ?? []).filter((l) => l.flujo_id === f.id).map((l) => ({ titulo: l.titulo, clics: l.clics_count })),
          };
        }),
      };
    },
  }),

  herramienta({
    name: "informe_de_pauta",
    description:
      "Informe semanal de pauta (el más reciente o el de una semana): resumen general, alertas, recomendaciones y resultados por cliente; más las alertas de pauta de los últimos 7 días.",
    modulo: "marketing_pauta",
    input: z.object({ semana_inicio: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("Lunes de la semana, AAAA-MM-DD") }),
    run: async ({ semana_inicio }, { p, admin }) => {
      let q = admin
        .from("pauta_informes")
        .select("semana_inicio, semana_fin, resumen_general, alertas, recomendaciones, por_cliente, enviado_whatsapp, creado_en")
        .eq("tenant_id", p.tenantId)
        .order("semana_inicio", { ascending: false })
        .limit(1);
      if (semana_inicio) q = q.eq("semana_inicio", semana_inicio);
      const hace7 = new Date(Date.now() - 7 * 86400_000).toISOString().slice(0, 10);
      const [informe, alertas] = await Promise.all([
        q.maybeSingle(),
        admin
          .from("pauta_alertas")
          .select("fecha, cliente_nombre, campana, tipo, mensaje")
          .eq("tenant_id", p.tenantId)
          .gte("fecha", hace7)
          .order("fecha", { ascending: false })
          .limit(100),
      ]);
      if (informe.error) throw new Error(informe.error.message);
      return { informe: informe.data ?? null, alertas_7_dias: alertas.data ?? [] };
    },
  }),
];
