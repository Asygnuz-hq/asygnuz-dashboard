import { cargaDelEquipo, tareasAbiertasDe } from "@/lib/asistente/kaneoDirecto";

// Mensajes que se responden sin llamar a Claude: confirmaciones, saludos,
// ayuda y las dos consultas más comunes (mis tareas, carga del equipo).
// Solo frases cortas y exactas; cualquier otra cosa va al asistente.

export type Atajo =
  | { tipo: "reaccion"; emoji: string }
  | { tipo: "texto"; texto: string }
  | { tipo: "ignorar" };

type Quien = { nombre: string; rol: "admin" | "pm" | "equipo"; kaneoUserId: string | null };

export function normalizar(texto: string): string {
  return texto
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    // Las menciones llegan como @número.
    .replace(/@\S+/g, " ")
    .replace(/[^a-z0-9ñ\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const CONFIRMACIONES = new Set([
  "ok", "okey", "okay", "oki", "dale", "listo", "listo gracias", "gracias", "mil gracias", "muchas gracias",
  "perfecto", "perfecto gracias", "super", "genial", "de una", "vale", "bueno", "entendido", "excelente",
  "buenisimo", "gracias asistente", "ok gracias", "dale gracias", "entendido gracias", "con gusto",
]);
const SALUDOS = new Set([
  "hola", "holi", "holis", "buenas", "buen dia", "buenos dias", "buenas tardes", "buenas noches", "hey",
  "hello", "que mas", "quiubo", "hola asistente",
]);
const AYUDA = new Set(["ayuda", "menu", "comandos", "help", "que puedes hacer", "que sabes hacer", "como funcionas"]);
const MIS_TAREAS = new Set([
  "mis tareas", "mis pendientes", "que tengo pendiente", "que tengo", "tareas pendientes",
  "mis tareas pendientes", "pendientes", "que tengo hoy", "tareas",
]);
const CARGA = new Set(["carga", "carga del equipo", "como esta la carga", "como esta la carga del equipo", "como va el equipo"]);

// "Gracias", "ok", un saludo o solo emojis: no es algo que haya que responder.
export function esSoloCortesia(texto: string | null): boolean {
  const n = normalizar(texto ?? "");
  return !n || CONFIRMACIONES.has(n) || SALUDOS.has(n);
}

function textoAyuda(q: Quien): string {
  const pauta = q.rol === "equipo" ? "" : "\n- ¿Cómo va la pauta de Lumia este mes?";
  return `Puedo ayudarte con:
- mis tareas (te las traigo de Kaneo al instante)
- carga del equipo
- ¿Qué tareas vencidas hay y de quién son?
- ¿Qué se decidió en la última reunión con OneStar?${pauta}
- ¿Qué se publica esta semana? (parrilla)
- ¿Qué hay pendiente en Aprobaciones?
- Proponer una tarea: "crea una tarea para Salomé: piezas de Lumia para el viernes" (queda en Aprobaciones hasta que Manuel la apruebe)
- Recordatorios: "recuérdame mañana a las 9 publicar el reel de Lumia" o "recuérdale a Salomé el viernes a las 3 entregar el guion"`;
}

function fechaCorta(iso: string): string {
  return new Date(`${iso}T12:00:00-05:00`).toLocaleDateString("es-CO", { day: "numeric", month: "short", timeZone: "America/Bogota" });
}

function hoyIso(): string {
  return new Date(Date.now() - 5 * 3600_000).toISOString().slice(0, 10);
}

async function textoMisTareas(tenantId: string, q: Quien): Promise<string> {
  if (!q.kaneoUserId) return "Todavía no tengo asociado tu usuario de Kaneo. Pídele a JM que lo agregue en la lista de WhatsApp.";
  const tareas = await tareasAbiertasDe(tenantId, q.kaneoUserId);
  if (tareas.length === 0) return "Cero tareas abiertas en Kaneo. Buen momento para adelantar lo que viene.";
  const hoy = hoyIso();
  const vencidas = tareas.filter((t) => t.fecha_limite && t.fecha_limite < hoy).length;
  const lineas = tareas.slice(0, 15).map((t) => {
    const fecha = t.fecha_limite
      ? ` · ${t.fecha_limite < hoy ? "venció" : "vence"} ${fechaCorta(t.fecha_limite)}`
      : "";
    return `- ${t.proyecto} #${t.numero}: ${t.titulo}${fecha}`;
  });
  const mas = tareas.length > 15 ? `\n...y ${tareas.length - 15} más.` : "";
  const resumen = vencidas ? ` (${vencidas} vencida${vencidas === 1 ? "" : "s"})` : "";
  const foco = vencidas ? "\nPrimero las vencidas: ciérralas o reprográmalas hoy." : "";
  return `Tienes ${tareas.length} tarea${tareas.length === 1 ? "" : "s"} abierta${tareas.length === 1 ? "" : "s"}${resumen}:\n${lineas.join("\n")}${mas}${foco}`;
}

const ESTADO: Record<string, string> = { ok: "bien", tight: "justo", overloaded: "sobrecargado" };

async function textoCarga(tenantId: string): Promise<string> {
  const f = await cargaDelEquipo(tenantId);
  const lineas = f.people
    .slice()
    .sort((a, b) => (b.utilization ?? 0) - (a.utilization ?? 0))
    .map((p) => `- ${p.userName}: ${p.upcoming} próximas, ${p.overdue} vencidas (${ESTADO[p.status] ?? p.status})`);
  const sinAsignar = f.unassigned.upcoming + f.unassigned.overdue;
  return `Carga de los próximos ${f.windowDays} días:\n${lineas.join("\n")}\nSin asignar: ${sinAsignar}. Vencidas del equipo: ${f.team.overdue}.`;
}

// conDatos false (grupos de marketing o software): "mis tareas" y "carga"
// no se responden aquí sino con el asistente, que filtra por el enfoque.
export async function buscarAtajo(
  texto: string,
  q: Quien,
  tenantId: string,
  opciones: { conDatos?: boolean } = {}
): Promise<Atajo | null> {
  const conDatos = opciones.conDatos ?? true;
  const n = normalizar(texto);
  // Solo emojis o stickers de texto: no hay nada que responder.
  if (!n) return { tipo: "ignorar" };
  if (CONFIRMACIONES.has(n)) return { tipo: "reaccion", emoji: "👍" };
  if (SALUDOS.has(n)) {
    return { tipo: "texto", texto: `Hola, ${q.nombre.split(" ")[0]}. ¿Qué movemos hoy? Escribe "ayuda" si quieres ejemplos.` };
  }
  if (AYUDA.has(n)) return { tipo: "texto", texto: textoAyuda(q) };
  if (conDatos && MIS_TAREAS.has(n)) return { tipo: "texto", texto: await textoMisTareas(tenantId, q) };
  if (conDatos && CARGA.has(n)) return { tipo: "texto", texto: await textoCarga(tenantId) };
  return null;
}
