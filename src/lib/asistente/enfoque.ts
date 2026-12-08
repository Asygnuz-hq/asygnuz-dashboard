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

export const enfoqueLimitaProyectos = (e: Enfoque) => e === "marketing" || e === "software";
export const enfoqueVeParrilla = (e: Enfoque) => e !== "software";
export const enfoqueVeCarga = (e: Enfoque) => e === "todo" || e === "general";
export const enfoqueVePauta = (e: Enfoque) => e === "todo" || e === "marketing";
