import { createAdminClient } from "@/lib/supabase/admin";

// Contexto fijo del asistente que escribe el equipo en /asistente/conocimiento:
// quién es quién, servicios, procesos, clientes. Va al inicio del prompt, que
// queda en caché de Anthropic: repetirlo en cada pregunta cuesta el 10 %.

export const AUDIENCIAS = ["equipo", "clientes", "todos"] as const;
export type Audiencia = (typeof AUDIENCIAS)[number];

type Entrada = { titulo: string; contenido: string; para: Audiencia };

// Tope para que el contexto no se coma el presupuesto de cada pregunta.
const MAX_CARACTERES = 24_000;
const VIGENCIA_MS = 5 * 60_000;

const cache = new Map<string, { entradas: Entrada[]; vence: number }>();

async function entradas(tenantId: string): Promise<Entrada[]> {
  const guardado = cache.get(tenantId);
  if (guardado && guardado.vence > Date.now()) return guardado.entradas;
  const { data, error } = await createAdminClient()
    .from("asistente_conocimiento")
    .select("titulo, contenido, para")
    .eq("tenant_id", tenantId)
    .eq("activo", true)
    .order("orden")
    .order("creado_en");
  // Sin la tabla (SQL sin correr) el asistente sigue igual, sin contexto extra.
  if (error) console.error("[asistente] conocimiento", error.message);
  const lista = error ? [] : ((data ?? []) as Entrada[]);
  cache.set(tenantId, { entradas: lista, vence: Date.now() + VIGENCIA_MS });
  return lista;
}

// Texto listo para el prompt. Un cliente solo ve lo marcado para clientes.
export async function textoConocimiento(tenantId: string, para: "equipo" | "clientes"): Promise<string> {
  const filas = (await entradas(tenantId)).filter((e) => e.para === "todos" || e.para === para);
  let texto = "";
  for (const e of filas) {
    const bloque = `## ${e.titulo.trim()}\n${e.contenido.trim()}\n\n`;
    if (texto.length + bloque.length > MAX_CARACTERES) break;
    texto += bloque;
  }
  return texto.trim();
}

// Tras editar desde el dashboard. Otras instancias lo toman en máximo 5 minutos.
export function olvidarConocimiento(tenantId: string) {
  cache.delete(tenantId);
}
