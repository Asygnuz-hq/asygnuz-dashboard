import { z } from "zod";
import { KANEO_PRIORIDADES } from "@/lib/kaneo/schemas";

const FECHA_RE = /^\d{4}-\d{2}-\d{2}$/;
const fecha = z.string().regex(FECHA_RE, "usa el formato AAAA-MM-DD");

// n8n manda "" o null en los campos que no tiene: se tratan como ausentes.
function opcional<T extends z.ZodTypeAny>(schema: T) {
  return z.preprocess((v) => (v === "" || v === null ? undefined : v), schema.optional());
}

// Un PM revisa todo lo que sale de aquí, pero una transcripción de 2 horas
// ronda los 150.000 caracteres: el tope deja margen sin aceptar cualquier cosa.
const transcripcion = z
  .string()
  .trim()
  .min(200, "la transcripción es demasiado corta")
  .max(400_000, "la transcripción es demasiado larga");

export const ingresarReunionSchema = z.object({
  titulo: z.string().trim().min(1, "requerido").max(300),
  fecha: opcional(fecha),
  origen: z.enum(["drive", "fathom"]).default("drive"),
  origen_id: opcional(z.string().trim().min(1).max(300)),
  enlace: opcional(z.string().url().max(2000)),
  transcripcion,
});

export const reunionManualSchema = z.object({
  titulo: z.string().trim().min(1, "requerido").max(300),
  fecha: opcional(fecha),
  transcripcion,
});

export const aprobarPropuestaSchema = z.object({
  titulo: z.string().trim().min(1, "requerido").max(200),
  descripcion: z.string().max(5000).default(""),
  kaneo_project_id: z.string().trim().min(1, "elige el proyecto"),
  kaneo_user_id: opcional(z.string().trim().min(1)),
  fecha_limite: opcional(fecha),
  prioridad: z.enum(KANEO_PRIORIDADES).default("no-priority"),
});

export const descartarPropuestaSchema = z.object({
  motivo: opcional(z.string().trim().max(500)),
});

export function fechaValida(valor: string | null | undefined): valor is string {
  if (!valor || !FECHA_RE.test(valor)) return false;
  const d = new Date(`${valor}T12:00:00.000Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === valor;
}
