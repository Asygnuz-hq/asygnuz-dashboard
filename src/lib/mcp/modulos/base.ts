import { z } from "zod/v4";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { PrincipalMcp } from "../tokens";

// Una herramienta de un módulo del dashboard para el conector MCP. Todas son de
// solo lectura: un cambio se pide con proponer_tarea y queda en Aprobaciones.
export type Modulo = "financiero" | "marketing_pauta" | "crm" | "operacion" | "nomina" | "portal_cliente";

export type ContextoHerramienta = { p: PrincipalMcp; admin: SupabaseClient };

export type HerramientaModulo<S extends z.ZodObject = z.ZodObject> = {
  name: string;
  description: string;
  // Módulo que la persona debe tener HOY en el dashboard para verla.
  modulo: Modulo;
  // Condición extra (ej. un submódulo como prospeccion o casos_negocio).
  requiere?: (p: PrincipalMcp) => boolean;
  input: S;
  run: (args: z.infer<S>, ctx: ContextoHerramienta) => Promise<unknown>;
};

export function herramienta<S extends z.ZodObject>(h: HerramientaModulo<S>): HerramientaModulo {
  return h as unknown as HerramientaModulo;
}

export function visible(h: HerramientaModulo, p: PrincipalMcp): boolean {
  return p.modulos[h.modulo] === true && (h.requiere ? h.requiere(p) : true);
}

export function esquemaJson(h: HerramientaModulo) {
  const { $schema: _omitido, ...resto } = z.toJSONSchema(h.input, { io: "input" }) as Record<string, unknown>;
  void _omitido;
  return resto;
}

// Periodo opcional en hora de Colombia. Sin fechas: el mes en curso.
export const FECHA = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "usa AAAA-MM-DD");

export function mesEnCurso(): { desde: string; hasta: string } {
  const hoy = new Date(Date.now() - 5 * 3600_000).toISOString().slice(0, 10);
  return { desde: `${hoy.slice(0, 7)}-01`, hasta: hoy };
}

// Tope de filas para no mandarle a Claude miles de registros de una vez.
export const MAX_FILAS = 200;
