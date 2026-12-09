import { createAdminClient } from "@/lib/supabase/admin";
import { ASYGNUZ_TENANT_ID } from "@/lib/constantes";
import { fetchProjects, fetchProjectTasks } from "@/lib/kaneo/client";
import { getKaneoConfigForTenant } from "@/lib/kaneo/tenant-config";
import {
  enfoqueDeGrupo,
  enfoqueLimitaProyectos,
  enfoqueVeParrilla,
  proyectosDeGrupo,
  proyectoVisible,
} from "@/lib/asistente/enfoque";
import { clientesDeProyectos } from "@/lib/asistente/kaneoDirecto";
import { enviarYGuardar } from "./enviar";
import { normalizar } from "./atajos";

// Recordatorios que la gente programa por WhatsApp y agenda automática de la
// mañana. Los dispara pg_cron en Supabase (ver
// supabase/schema-whatsapp-enfoque-recordatorios.sql): cada minuto, solo si
// hay alguno vencido, llama a /api/cron/recordatorios.

const TENANT = ASYGNUZ_TENANT_ID;
const MAX_PENDIENTES_POR_PERSONA = 30;
const ZONA = "America/Bogota";

export type Repetir = "diario" | "lunes_a_viernes" | "semanal" | "mensual";

export type QuienProgramaWa = { id: string; nombre: string; telefono: string; rol: string };

type FilaRecordatorio = {
  id: string;
  chat_jid: string;
  grupo_id: string | null;
  creado_por: string | null;
  creado_por_nombre: string | null;
  texto: string;
  menciones: string[];
  enviar_en: string;
  repetir: Repetir | null;
};

type PersonaLista = { id: string; nombre: string; telefono: string; kaneo_user_id: string | null };

// Bogotá es UTC-5 todo el año.
export function desdeHoraColombia(texto: string): Date | null {
  const m = texto.trim().match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{1,2}):(\d{2})$/);
  if (!m) return null;
  const [, a, me, d, h, mi] = m.map(Number);
  if (h > 23 || mi > 59) return null;
  const fecha = new Date(Date.UTC(a, me - 1, d, h + 5, mi));
  // Rechaza fechas que no existen (31 de febrero).
  const local = new Date(fecha.getTime() - 5 * 3600_000);
  return local.getUTCDate() === d && local.getUTCMonth() === me - 1 ? fecha : null;
}

export function cuandoEnPalabras(fecha: Date): string {
  return fecha.toLocaleString("es-CO", {
    timeZone: ZONA,
    weekday: "long",
    day: "numeric",
    month: "long",
    hour: "numeric",
    minute: "2-digit",
  });
}

const DIA = 86400_000;
function diaSemanaBogota(fecha: Date): number {
  return new Date(fecha.getTime() - 5 * 3600_000).getUTCDay();
}

export function siguienteFecha(desde: Date, repetir: Repetir, ahora = new Date()): Date {
  let f = new Date(desde);
  do {
    if (repetir === "semanal") f = new Date(f.getTime() + 7 * DIA);
    else if (repetir === "mensual") {
      const local = new Date(f.getTime() - 5 * 3600_000);
      const dia = local.getUTCDate();
      const sig = new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth() + 1, 1, local.getUTCHours() + 5, local.getUTCMinutes()));
      const ultimo = new Date(Date.UTC(sig.getUTCFullYear(), sig.getUTCMonth() + 1, 0)).getUTCDate();
      sig.setUTCDate(Math.min(dia, ultimo));
      f = sig;
    } else {
      f = new Date(f.getTime() + DIA);
      if (repetir === "lunes_a_viernes") while ([0, 6].includes(diaSemanaBogota(f))) f = new Date(f.getTime() + DIA);
    }
  } while (f <= ahora);
  return f;
}

async function personasDeLaLista(): Promise<PersonaLista[]> {
  const { data } = await createAdminClient()
    .from("wa_personas")
    .select("id, nombre, telefono, kaneo_user_id")
    .eq("tenant_id", TENANT)
    .eq("bloqueado", false);
  return (data as PersonaLista[]) ?? [];
}

// "Salomé", "salome castro" o "yo". Devuelve teléfonos, o el motivo si un
// nombre no está o es ambiguo.
export function resolverMenciones(
  nombres: string[],
  quien: QuienProgramaWa,
  lista: PersonaLista[]
): { telefonos: string[]; nombres: string[] } | { error: string } {
  const telefonos = new Set<string>();
  const encontrados: string[] = [];
  for (const crudo of nombres) {
    const n = normalizar(crudo);
    if (!n) continue;
    if (["yo", "a mi", "mi", "me"].includes(n)) {
      telefonos.add(quien.telefono);
      encontrados.push(quien.nombre);
      continue;
    }
    const exactos = lista.filter((p) => normalizar(p.nombre) === n);
    const parciales = exactos.length
      ? exactos
      : lista.filter((p) => normalizar(p.nombre).split(" ").some((parte) => parte === n) || normalizar(p.nombre).startsWith(n));
    if (parciales.length === 0) return { error: `No encontré a "${crudo}" en la lista de WhatsApp. Pídele a JM que lo agregue en /whatsapp.` };
    if (parciales.length > 1) {
      return { error: `Hay varias personas que coinciden con "${crudo}": ${parciales.map((p) => p.nombre).join(", ")}. Pregunta cuál.` };
    }
    telefonos.add(parciales[0].telefono);
    encontrados.push(parciales[0].nombre);
  }
  return { telefonos: [...telefonos], nombres: encontrados };
}

export async function crearRecordatorio(
  donde: { chatJid: string; grupoId: string | null },
  quien: QuienProgramaWa,
  r: { fecha_hora: string; texto: string; mencionar?: string[]; repetir?: Repetir | null; en_privado?: boolean }
): Promise<string> {
  const cuando = desdeHoraColombia(r.fecha_hora);
  if (!cuando) return "La fecha no es válida. Usa AAAA-MM-DD HH:MM en hora de Colombia.";
  const ahora = Date.now();
  if (cuando.getTime() < ahora + 30_000) return "Esa hora ya pasó. Pregunta para cuándo lo quiere.";
  if (cuando.getTime() > ahora + 366 * DIA) return "Solo programo recordatorios hasta un año adelante.";
  const texto = r.texto.trim().slice(0, 500);
  if (!texto) return "Falta qué hay que recordar.";

  const admin = createAdminClient();
  const { count } = await admin
    .from("wa_recordatorios")
    .select("id", { count: "exact", head: true })
    .eq("tenant_id", TENANT)
    .eq("creado_por", quien.id)
    .eq("estado", "pendiente");
  if ((count ?? 0) >= MAX_PENDIENTES_POR_PERSONA) {
    return `Ya tiene ${MAX_PENDIENTES_POR_PERSONA} recordatorios pendientes. Que cancele alguno primero.`;
  }

  const privado = Boolean(r.en_privado) || !donde.grupoId;
  const pedidos = (r.mencionar ?? []).filter((n) => normalizar(n));
  let menciones: string[] = [];
  let nombres: string[] = [];
  if (!privado && pedidos.length) {
    const res = resolverMenciones(pedidos, quien, await personasDeLaLista());
    if ("error" in res) return res.error;
    menciones = res.telefonos;
    nombres = res.nombres;
  }
  const otros = pedidos.filter((n) => !["yo", "a mi", "mi", "me"].includes(normalizar(n)));
  if (privado && otros.length && !donde.grupoId) {
    return "Desde el chat privado el recordatorio solo te llega a ti. Para etiquetar a otras personas, pídelo en el grupo.";
  }

  const { error } = await admin.from("wa_recordatorios").insert({
    tenant_id: TENANT,
    chat_jid: privado ? `${quien.telefono}@s.whatsapp.net` : donde.chatJid,
    grupo_id: privado ? null : donde.grupoId,
    creado_por: quien.id,
    creado_por_nombre: quien.nombre,
    texto,
    menciones,
    enviar_en: cuando.toISOString(),
    repetir: r.repetir ?? null,
  });
  if (error) {
    if (/wa_recordatorios/.test(error.message)) {
      return "Los recordatorios todavía no están activados: falta correr supabase/schema-whatsapp-enfoque-recordatorios.sql. Dile a JM.";
    }
    throw error;
  }
  const lugar = privado ? "por chat privado" : "en este grupo";
  const etiqueta = nombres.length ? `, etiquetando a ${nombres.join(", ")}` : "";
  const repite = r.repetir ? ` Se repite: ${r.repetir.replace(/_/g, " ")}.` : "";
  return `Listo: programado para el ${cuandoEnPalabras(cuando)} ${lugar}${etiqueta}.${repite}`;
}

export async function listarRecordatorios(quien: QuienProgramaWa, chatJid: string): Promise<string> {
  const { data, error } = await createAdminClient()
    .from("wa_recordatorios")
    .select("id, texto, enviar_en, repetir, grupo_id, creado_por_nombre")
    .eq("tenant_id", TENANT)
    .eq("estado", "pendiente")
    .or(`creado_por.eq.${quien.id},chat_jid.eq."${chatJid.replace(/"/g, "")}"`)
    .order("enviar_en")
    .limit(30);
  if (error) {
    if (/wa_recordatorios/.test(error.message)) return "Los recordatorios todavía no están activados.";
    throw error;
  }
  return JSON.stringify(
    (data ?? []).map((r) => ({
      id: r.id,
      cuando: cuandoEnPalabras(new Date(r.enviar_en as string)),
      texto: r.texto,
      repetir: r.repetir,
      donde: r.grupo_id ? "grupo" : "privado",
      programado_por: r.creado_por_nombre,
    }))
  );
}

export async function cancelarRecordatorio(quien: QuienProgramaWa, id: string): Promise<string> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return "Ese id no es válido. Usa mis_recordatorios para verlos.";
  let consulta = createAdminClient()
    .from("wa_recordatorios")
    .update({ estado: "cancelado" })
    .eq("tenant_id", TENANT)
    .eq("id", id)
    .eq("estado", "pendiente");
  // Admin y PM pueden cancelar cualquiera; el resto, solo los suyos.
  if (quien.rol !== "admin" && quien.rol !== "pm") consulta = consulta.eq("creado_por", quien.id);
  const { data, error } = await consulta.select("texto").maybeSingle();
  if (error) throw error;
  return data ? `Cancelado: "${data.texto}".` : "No encontré ese recordatorio pendiente entre los que puede cancelar.";
}

function textoDelRecordatorio(r: FilaRecordatorio): string {
  const etiquetas = r.menciones.map((t) => `@${t}`).join(" ");
  const para = etiquetas ? ` para ${etiquetas}` : "";
  const quien = r.grupo_id && r.creado_por_nombre ? `\n(Lo programó ${r.creado_por_nombre.split(" ")[0]})` : "";
  return `⏰ Recordatorio${para}: ${r.texto}${quien}`;
}

export async function enviarRecordatoriosPendientes(): Promise<{ enviados: number; fallidos: number }> {
  const admin = createAdminClient();
  const ahora = new Date();
  const { data, error } = await admin
    .from("wa_recordatorios")
    .select("id, chat_jid, grupo_id, creado_por, creado_por_nombre, texto, menciones, enviar_en, repetir")
    .eq("tenant_id", TENANT)
    .eq("estado", "pendiente")
    .lte("enviar_en", ahora.toISOString())
    .order("enviar_en")
    .limit(40);
  if (error) throw error;

  let enviados = 0;
  let fallidos = 0;
  for (const r of (data as FilaRecordatorio[]) ?? []) {
    // Se reserva antes de enviar: si dos llamadas coinciden, solo una lo manda.
    const { data: reservado } = await admin
      .from("wa_recordatorios")
      .update({ estado: "enviando" })
      .eq("id", r.id)
      .eq("estado", "pendiente")
      .select("id")
      .maybeSingle();
    if (!reservado) continue;
    try {
      // Uno que se quedó sin enviar más de un día (caída larga) ya no sirve.
      const muyTarde = !r.repetir && ahora.getTime() - new Date(r.enviar_en).getTime() > DIA;
      if (!muyTarde) {
        await enviarYGuardar(r.chat_jid, textoDelRecordatorio(r), { grupoId: r.grupo_id, menciones: r.menciones });
        enviados++;
      }
      const cambios = r.repetir
        ? { estado: "pendiente", enviado_en: ahora.toISOString(), enviar_en: siguienteFecha(new Date(r.enviar_en), r.repetir, ahora).toISOString() }
        : { estado: muyTarde ? "error" : "enviado", enviado_en: muyTarde ? null : ahora.toISOString(), error: muyTarde ? "Vencido sin enviar" : null };
      await admin.from("wa_recordatorios").update(cambios).eq("id", r.id);
    } catch (err) {
      fallidos++;
      console.error("[recordatorios] envío", err);
      await admin
        .from("wa_recordatorios")
        .update({ estado: "error", error: err instanceof Error ? err.message.slice(0, 300) : "Falló el envío" })
        .eq("id", r.id);
    }
  }
  return { enviados, fallidos };
}

// ---------- Agenda de la mañana (grupos internos en modo Activo) ----------

type TareaAgenda = { proyectoId: string; proyecto: string; numero: number; titulo: string; fecha: string; responsableId: string | null; responsable: string | null };

function isoBogota(desplazamientoDias = 0): string {
  return new Date(Date.now() - 5 * 3600_000 + desplazamientoDias * DIA).toISOString().slice(0, 10);
}

function fechaCorta(iso: string): string {
  return new Date(`${iso}T12:00:00-05:00`).toLocaleDateString("es-CO", { day: "numeric", month: "short", timeZone: ZONA });
}

const ESTADO_PIEZA: Record<string, string> = { grabacion: "en grabación", edicion: "en edición", revision: "en revisión", publicado: "publicada" };
const sinPrefijo = (nombre: string) => nombre.replace(/^\[(Growth|Software)\]\s*/, "");

export async function agendaDeLaManana(): Promise<{ grupos: number }> {
  const admin = createAdminClient();
  const { data: grupos } = await admin
    .from("wa_grupos")
    .select("*")
    .eq("tenant_id", TENANT)
    .eq("tipo", "interno")
    .eq("modo", "activo");
  if (!grupos?.length) return { grupos: 0 };

  const hoy = isoBogota();
  const manana = isoBogota(1);

  // Kaneo: tareas abiertas que vencen hoy o ya vencieron.
  const { config, workspaceId } = await getKaneoConfigForTenant(TENANT);
  const proyectos = (await fetchProjects(config, workspaceId)).filter((p) => !p.archivedAt);
  const tareas: TareaAgenda[] = (
    await Promise.all(
      proyectos.map(async (p) =>
        (await fetchProjectTasks(config, p.id).catch(() => []))
          .filter((t) => t.status !== "done" && t.dueDate && t.dueDate.slice(0, 10) <= hoy)
          .map((t) => ({
            proyectoId: p.id,
            proyecto: p.name,
            numero: t.number,
            titulo: t.title,
            fecha: t.dueDate!.slice(0, 10),
            responsableId: t.assigneeId,
            responsable: t.assigneeName,
          }))
      )
    )
  ).flat();

  const [{ data: piezas }, { data: propuestas }, lista] = await Promise.all([
    admin
      .from("portal_contenido")
      .select("tenant_id, titulo, estado, fecha_publicacion, tenants(nombre)")
      .in("fecha_publicacion", [hoy, manana])
      .neq("estado", "publicado")
      .order("fecha_publicacion"),
    admin.from("ia_propuestas").select("kaneo_project_id").eq("tenant_id", TENANT).eq("estado", "pendiente"),
    personasDeLaLista(),
  ]);
  const telefonoDe = new Map(lista.filter((p) => p.kaneo_user_id).map((p) => [p.kaneo_user_id as string, p.telefono]));
  const nombreProyecto = new Map(proyectos.map((p) => [p.id, p.name]));
  const titulo = new Date().toLocaleDateString("es-CO", { timeZone: ZONA, weekday: "long", day: "numeric", month: "long" });

  let enviados = 0;
  for (const g of grupos) {
    const enfoque = enfoqueDeGrupo(g.enfoque as string | null);
    // Con proyectos elegidos: solo sus tareas y la parrilla de su cliente.
    const foco = proyectosDeGrupo(g.kaneo_proyectos);
    const clientesFoco = foco ? (await clientesDeProyectos(foco.map((p) => p.id))).tenantIds : null;
    const menciones = new Set<string>();
    const quien = (t: TareaAgenda) => {
      const tel = t.responsableId ? telefonoDe.get(t.responsableId) : undefined;
      if (tel) {
        menciones.add(tel);
        return `@${tel}`;
      }
      return t.responsable ?? "sin responsable";
    };
    const linea = (t: TareaAgenda) => `- ${quien(t)} ${sinPrefijo(t.proyecto)} #${t.numero}: ${t.titulo}`;

    const suyas = tareas.filter((t) => proyectoVisible({ id: t.proyectoId, nombre: t.proyecto }, enfoque, foco));
    const vencenHoy = suyas.filter((t) => t.fecha === hoy);
    const vencidas = suyas.filter((t) => t.fecha < hoy).sort((a, b) => a.fecha.localeCompare(b.fecha));
    const partes: string[] = [];

    if (enfoqueVeParrilla(enfoque)) {
      const nombreCliente = (p: { tenants?: unknown }) => (p.tenants as { nombre?: string } | null)?.nombre ?? "Cliente";
      const visibles = (piezas ?? []).filter((p) => !clientesFoco || clientesFoco.includes(p.tenant_id as string));
      const deHoy = visibles.filter((p) => p.fecha_publicacion === hoy);
      const deManana = visibles.filter((p) => p.fecha_publicacion === manana);
      if (deHoy.length) {
        partes.push(`Se publica hoy y aún no está publicada:\n${deHoy.slice(0, 10).map((p) => `- ${nombreCliente(p)}: ${p.titulo} (${ESTADO_PIEZA[p.estado as string] ?? p.estado})`).join("\n")}`);
      }
      if (deManana.length) {
        partes.push(`Sale mañana:\n${deManana.slice(0, 10).map((p) => `- ${nombreCliente(p)}: ${p.titulo} (${ESTADO_PIEZA[p.estado as string] ?? p.estado})`).join("\n")}`);
      }
    }
    if (vencenHoy.length) {
      partes.push(`Vence hoy:\n${vencenHoy.slice(0, 12).map(linea).join("\n")}${vencenHoy.length > 12 ? `\n...y ${vencenHoy.length - 12} más.` : ""}`);
    }
    if (vencidas.length) {
      const lineas = vencidas.slice(0, 8).map((t) => `${linea(t)} (venció ${fechaCorta(t.fecha)})`);
      partes.push(`Vencidas (${vencidas.length}): ciérrenlas o reprográmenlas hoy.\n${lineas.join("\n")}${vencidas.length > 8 ? `\n...y ${vencidas.length - 8} más.` : ""}`);
    }
    const pendientes = (propuestas ?? []).filter((p) =>
      foco || enfoqueLimitaProyectos(enfoque)
        ? Boolean(p.kaneo_project_id) &&
          proyectoVisible(
            { id: p.kaneo_project_id as string, nombre: nombreProyecto.get(p.kaneo_project_id as string) ?? "" },
            enfoque,
            foco
          )
        : true
    ).length;
    if (pendientes) partes.push(`En Aprobaciones esperando a Manuel: ${pendientes}.`);

    const cuerpo = partes.length
      ? partes.join("\n\n")
      : "Nada vence hoy y no hay publicaciones pendientes. Buen día para adelantar lo que viene.";
    try {
      await enviarYGuardar(g.jid as string, `Buenos días. Agenda de hoy, ${titulo}:\n\n${cuerpo}`, {
        grupoId: g.id as string,
        menciones: [...menciones],
      });
      enviados++;
    } catch (err) {
      console.error("[agenda] envío", g.jid, err);
    }
  }
  return { grupos: enviados };
}
