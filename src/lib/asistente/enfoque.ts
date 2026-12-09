import { frenteDeProyecto } from "@/lib/kaneo/client";

// De qué se habla en cada grupo interno. Lo elige JM en /whatsapp. El
// servidor solo le da al asistente las herramientas del enfoque: aunque
// alguien insista, no tiene con qué responder lo que no toca.
// - todo: según el rol de quien pregunta (dashboard, chat directo y grupos
//   de Dirección).
// - general: tareas, parrilla, aprobaciones y reuniones, sin pauta (lo ve
//   todo el grupo, así que no depende de quién pregunta).
// - marketing: proyectos [Growth], parrilla y pauta.
// - software: proyectos [Software].
export type Enfoque = "todo" | "general" | "marketing" | "software";
export const ENFOQUES_GRUPO = ["general", "marketing", "software", "direccion"] as const;
export type EnfoqueGrupo = (typeof ENFOQUES_GRUPO)[number];

export function enfoqueDeGrupo(valor: string | null | undefined): Enfoque {
  if (valor === "marketing" || valor === "software") return valor;
  if (valor === "direccion") return "todo";
  return "general";
}

// Por el prefijo del nombre en Kaneo: "[Growth] One Star" es marketing y
// "[Software] One Star" es software, aunque sean del mismo cliente.
export function proyectoEnEnfoque(nombreProyecto: string, enfoque: Enfoque): boolean {
  if (enfoque === "marketing") return frenteDeProyecto(nombreProyecto) === "Growth";
  if (enfoque === "software") return frenteDeProyecto(nombreProyecto) === "Software";
  return true;
}

// Proyectos elegidos a mano para un grupo interno en /whatsapp (ej. solo
// [Software] Financieramente). Si hay, mandan sobre el prefijo del enfoque:
// el grupo solo ve esos, y no ve la carga de todo el equipo.
export type ProyectoFoco = { id: string; nombre: string };

export function proyectosDeGrupo(valor: unknown): ProyectoFoco[] | null {
  if (!Array.isArray(valor)) return null;
  const lista = valor.filter(
    (p): p is ProyectoFoco => typeof p?.id === "string" && p.id !== "" && typeof p?.nombre === "string"
  );
  return lista.length ? lista : null;
}

export function proyectoVisible(
  p: { id: string; nombre: string },
  enfoque: Enfoque,
  foco: ProyectoFoco[] | null | undefined
): boolean {
  if (foco?.length) return foco.some((f) => f.id === p.id);
  return proyectoEnEnfoque(p.nombre, enfoque);
}

export const enfoqueLimitaProyectos = (e: Enfoque) => e === "marketing" || e === "software";
export const enfoqueVeParrilla = (e: Enfoque) => e !== "software";
export const enfoqueVeCarga = (e: Enfoque) => e === "todo" || e === "general";
export const enfoqueVePauta = (e: Enfoque) => e === "todo" || e === "marketing";
