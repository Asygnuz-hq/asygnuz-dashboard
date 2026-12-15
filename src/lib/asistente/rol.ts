import type { createClient } from "@/lib/supabase/server";

export type RolAsistente = "admin" | "pm" | "equipo";

// Qué ve la persona en el asistente sale de sus módulos (tenant ∩ persona,
// ver schema-permisos-persona.sql): sin Financiero ni Marketing y Pauta no
// tiene herramientas de pauta ni de plata. Necesita la sesión de la persona.
export async function rolSegunModulos(supabase: Awaited<ReturnType<typeof createClient>>): Promise<RolAsistente> {
  const { data } = await supabase.rpc("modulos_habilitados_tenant");
  const modulos = (data ?? {}) as Record<string, unknown>;
  if (modulos.financiero === true) return "admin";
  if (modulos.marketing_pauta === true) return "pm";
  return "equipo";
}
