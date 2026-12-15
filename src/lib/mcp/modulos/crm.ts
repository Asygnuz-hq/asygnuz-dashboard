import { z } from "zod/v4";
import { createAdminClient } from "@/lib/supabase/admin";
import { espoFetch, fetchLeads, type EspoConfig } from "@/lib/espocrm/client";
import { calcularMetricasCrecimiento } from "@/lib/espocrm/metrics";
import { obtenerProspeccion, type LeadProspeccion } from "@/lib/espocrm/prospeccion";
import { ETAPA, ETAPAS, esGanado, probDe, type EtapaId } from "@/lib/casos/etapas";
import { indicadores, type Supuestos } from "@/lib/casos/modelo";
import { margenMesTipico, type SupuestosMensualidad } from "@/lib/casos/mensualidad";
import { herramienta, type HerramientaModulo } from "./base";
import type { PrincipalMcp } from "../tokens";

// CRM: EspoCRM (leads, oportunidades, prospección) y casos de negocio. Solo
// lectura: actualizarLead (que escribe en EspoCRM) no se expone.

// El EspoCRM de la organización del token (tabla tenant_espocrm, sin sesión).
async function espoDe(tenantId: string): Promise<EspoConfig | null> {
  const { data } = await createAdminClient()
    .from("tenant_espocrm")
    .select("espocrm_api_url, espocrm_api_key")
    .eq("tenant_id", tenantId)
    .maybeSingle<{ espocrm_api_url: string; espocrm_api_key: string }>();
  return data ? { apiUrl: data.espocrm_api_url.replace(/\/+$/, ""), apiKey: data.espocrm_api_key } : null;
}

const SIN_ESPO = "Esta organización no tiene un EspoCRM conectado.";
// Valores de negocio y márgenes: solo quien ve plata (Financiero o Marketing y Pauta).
const veDinero = (p: PrincipalMcp) => p.modulos.financiero === true || p.modulos.marketing_pauta === true;

function prospecto(l: LeadProspeccion, conContacto: boolean) {
  return {
    id: l.id,
    empresa: l.accountName || l.name,
    nicho: l.cNicho,
    nivel: l.cNivel,
    puntaje: l.cPuntaje,
    rating: l.cRating,
    resenas: l.cResenas,
    etapa: l.cEtapa,
    etapa_maxima: l.cEtapaMaxima,
    contactado_en: l.cContactadoEn,
    tiene_pauta: l.cTienePauta,
    instagram: l.cInstagram,
    web: l.website,
    ...(conContacto ? { telefono: l.phoneNumber } : {}),
  };
}

const CAMPOS_PROSPECTO =
  "id,accountName,name,phoneNumber,website,cNicho,cNivel,cPuntaje,cRating,cResenas,cInstagram,cTienePauta,cLinkAnuncios,cMensaje,cHallazgos,cEtapa,cEtapaMaxima,cContactadoEn";

type FilaCaso = {
  id: string;
  nombre: string;
  cliente: string | null;
  tipo: "proyecto" | "mensualidad" | null;
  precio: number;
  supuestos: unknown;
  etapa: EtapaId;
  prob_cierre: number | null;
  fecha_cierre: string | null;
  responsable: string | null;
  proyecto_kaneo: string | null;
  notas: string | null;
  motivo_perdida: string | null;
  etapa_desde: string | null;
  actualizado_en: string;
};

// Igual que la pantalla de casos de negocio: proyecto = su precio; mensualidad =
// fee × meses mínimos + montaje. El margen sale de los supuestos (que nunca se devuelven).
function valorYMargen(c: FilaCaso): { valor: number; margen: number | null } {
  try {
    if (c.tipo === "mensualidad") {
      const s = c.supuestos as SupuestosMensualidad;
      return { valor: c.precio * s.mesesMinimo + s.montaje.cobro, margen: margenMesTipico(s, c.precio) as unknown as number };
    }
    return { valor: c.precio, margen: c.precio > 0 ? indicadores(c.supuestos as Supuestos, "probable", c.precio).margen : null };
  } catch {
    return { valor: c.precio ?? 0, margen: null };
  }
}

export const CRM: HerramientaModulo[] = [
  herramienta({
    name: "resumen_pipeline_crm",
    description:
      "Resumen del CRM (EspoCRM): total de leads, nuevos de la semana y del mes, tasa de contacto, leads por origen, categoría y etapa del pipeline, y leads recientes. Con acceso a plata, también el valor del pipeline.",
    modulo: "crm",
    input: z.object({}),
    run: async (_a, { p }) => {
      const config = await espoDe(p.tenantId);
      if (!config) return SIN_ESPO;
      const m = await calcularMetricasCrecimiento(config);
      const plata = veDinero(p);
      return {
        ...m,
        porEtapa: m.porEtapa.map((e) => (plata ? e : { etapa: e.etapa, total: e.total })),
        valorPipelineTotal: plata ? m.valorPipelineTotal : undefined,
      };
    },
  }),

  herramienta({
    name: "leads_recientes",
    description: "Leads de EspoCRM creados en los últimos días (por defecto 7), con estado, origen y fecha. Filtro opcional por estado.",
    modulo: "crm",
    input: z.object({
      dias: z.number().int().min(1).max(90).optional(),
      estado: z.string().max(60).optional().describe("Estado en EspoCRM, ej. New, Assigned, In Process"),
      limite: z.number().int().min(1).max(100).optional(),
    }),
    run: async ({ dias, estado, limite }, { p }) => {
      const config = await espoDe(p.tenantId);
      if (!config) return SIN_ESPO;
      const desde = Date.now() - (dias ?? 7) * 86400_000;
      const leads = (await fetchLeads(config))
        .filter((l) => new Date(l.createdAt).getTime() >= desde)
        .filter((l) => !estado || l.status.toLowerCase() === estado.toLowerCase())
        .slice(0, limite ?? 30);
      return {
        total: leads.length,
        leads: leads.map((l) => ({
          id: l.id,
          nombre: l.accountName || l.name,
          estado: l.status,
          origen: l.source,
          web: l.website,
          creado: l.createdAt,
        })),
      };
    },
  }),

  herramienta({
    name: "resumen_prospeccion",
    description:
      "Prospección comercial: embudo por nivel (A/B/C) y etapa (Contactado, Respondió, Reunión, Propuesta, Cliente), contactados hoy y esta semana, pendientes de calificar y tamaño de la cola.",
    modulo: "crm",
    requiere: (p) => p.modulos.prospeccion === true,
    input: z.object({}),
    run: async (_a, { p }) => {
      const config = await espoDe(p.tenantId);
      if (!config) return SIN_ESPO;
      const r = await obtenerProspeccion(config);
      return {
        embudo: r.embudo,
        contactados_hoy: r.contactadosHoy,
        contactados_semana: r.contactadosSemana,
        pendientes_calificar: r.pendientesCalificar,
        en_cola: r.cola.length,
        en_curso: r.enCurso.length,
      };
    },
  }),

  herramienta({
    name: "prospectos",
    description:
      "Lista de prospectos: los de la cola (por contactar) o los en curso, con nicho, nivel, puntaje, rating, etapa y si tienen pauta. Usa detalle_prospecto para el mensaje y los hallazgos.",
    modulo: "crm",
    requiere: (p) => p.modulos.prospeccion === true,
    input: z.object({
      lista: z.enum(["cola", "en_curso"]),
      nicho: z.enum(["Odontología", "Estética"]).optional(),
      limite: z.number().int().min(1).max(100).optional(),
    }),
    run: async ({ lista, nicho, limite }, { p }) => {
      const config = await espoDe(p.tenantId);
      if (!config) return SIN_ESPO;
      const r = await obtenerProspeccion(config);
      const filas = (lista === "cola" ? r.cola : r.enCurso).filter((l) => !nicho || l.cNicho === nicho);
      return { total: filas.length, prospectos: filas.slice(0, limite ?? 30).map((l) => prospecto(l, veDinero(p))) };
    },
  }),

  herramienta({
    name: "detalle_prospecto",
    description: "Detalle de un prospecto de EspoCRM por su id (de prospectos): datos, etapa, mensaje sugerido y hallazgos.",
    modulo: "crm",
    requiere: (p) => p.modulos.prospeccion === true,
    input: z.object({ id: z.string().regex(/^[a-z0-9]{10,24}$/, "id de EspoCRM") }),
    run: async ({ id }, { p }) => {
      const config = await espoDe(p.tenantId);
      if (!config) return SIN_ESPO;
      const l = await espoFetch<LeadProspeccion & { cLinkAnuncios: string | null }>(
        config,
        `/api/v1/Lead/${id}?select=${CAMPOS_PROSPECTO}`
      );
      return { ...prospecto(l, veDinero(p)), link_anuncios: l.cLinkAnuncios, mensaje: l.cMensaje, hallazgos: l.cHallazgos };
    },
  }),

  herramienta({
    name: "negocios_crm",
    description:
      "Casos de negocio (diagnóstico → propuesta → negociación → ganado/perdido): por defecto los abiertos, con etapa, probabilidad, fecha de cierre y responsable; con acceso a plata, valor, ponderado y KPIs (en juego, ganado, tasa de cierre). Con id trae notas y motivo de pérdida.",
    modulo: "crm",
    requiere: (p) => p.modulos.casos_negocio === true,
    input: z.object({
      etapa: z.enum(["abiertos", "todos", ...ETAPAS.map((e) => e.id)] as [string, ...string[]]).optional(),
      id: z.string().uuid().optional(),
    }),
    run: async ({ etapa, id }, { p, admin }) => {
      let q = admin
        .from("casos_negocio")
        .select(
          "id, nombre, cliente, tipo, precio, supuestos, etapa, prob_cierre, fecha_cierre, responsable, proyecto_kaneo, notas, motivo_perdida, etapa_desde, actualizado_en"
        )
        .eq("tenant_id", p.tenantId)
        .order("actualizado_en", { ascending: false })
        .limit(200);
      if (id) q = q.eq("id", id);
      const { data, error } = await q;
      if (error) throw new Error(error.message);
      const plata = veDinero(p);
      const filas = ((data ?? []) as FilaCaso[]).map((c) => {
        const prob = probDe(c.etapa, c.prob_cierre);
        const { valor, margen } = valorYMargen(c);
        return { c, prob, valor, ponderado: valor * prob, margen };
      });

      const abiertos = filas.filter((f) => ETAPA[f.c.etapa]?.abierta);
      const ganados = filas.filter((f) => esGanado(f.c.etapa));
      const cerrados = ganados.length + filas.filter((f) => f.c.etapa === "perdido").length;
      const elegidas = id
        ? filas
        : (etapa ?? "abiertos") === "abiertos"
          ? abiertos
          : etapa === "todos"
            ? filas
            : filas.filter((f) => f.c.etapa === etapa);

      return {
        kpis: {
          abiertos: abiertos.length,
          ganados: ganados.length,
          tasa_cierre: cerrados ? ganados.length / cerrados : null,
          ...(plata
            ? {
                en_juego: abiertos.reduce((a, f) => a + f.valor, 0),
                ponderado: abiertos.reduce((a, f) => a + f.ponderado, 0),
                ganado: ganados.reduce((a, f) => a + f.valor, 0),
                moneda: "COP",
              }
            : {}),
        },
        negocios: elegidas.map(({ c, prob, valor, ponderado, margen }) => ({
          id: c.id,
          nombre: c.nombre,
          cliente: c.cliente,
          tipo: c.tipo,
          etapa: ETAPA[c.etapa]?.nombre ?? c.etapa,
          prob_cierre: prob,
          fecha_cierre: c.fecha_cierre,
          responsable: c.responsable,
          actualizado: c.actualizado_en,
          ...(plata ? { valor, ponderado, margen } : {}),
          ...(id ? { notas: c.notas, motivo_perdida: c.motivo_perdida, proyecto_kaneo: c.proyecto_kaneo, en_etapa_desde: c.etapa_desde } : {}),
        })),
      };
    },
  }),
];
