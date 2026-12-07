import { z } from "zod";
import { requireAdminDelTenant } from "@/lib/accesos/auth";
import { ASYGNUZ_TENANT_ID } from "@/lib/constantes";
import { AUDIENCIAS } from "./conocimiento";

export const COLUMNAS_CONOCIMIENTO = "id, titulo, contenido, para, activo, orden, actualizado_en";

export const crearConocimientoSchema = z.object({
  titulo: z.string().trim().min(1, "requerido").max(120),
  contenido: z.string().trim().min(1, "requerido").max(6000),
  para: z.enum(AUDIENCIAS).default("equipo"),
  activo: z.boolean().default(true),
  orden: z.number().int().min(0).max(1000).default(100),
});

export const editarConocimientoSchema = crearConocimientoSchema
  .partial()
  .refine((v) => Object.keys(v).length > 0, "nada que cambiar");

// El contexto del asistente es de la agencia: lo editan los admin de ASYGNUZ.
export async function requireAdminAsygnuz() {
  const auth = await requireAdminDelTenant();
  if (auth instanceof Response) return auth;
  if (auth.tenantId !== ASYGNUZ_TENANT_ID) {
    return Response.json({ error: "Solo el equipo de ASYGNUZ edita el contexto del asistente." }, { status: 403 });
  }
  return auth;
}

// Mientras no se corra el SQL, la tabla no existe: se avisa en vez de un 500 críptico.
export function errorConocimiento(mensaje: string) {
  const falta = /asistente_conocimiento/.test(mensaje) && /exist|schema cache/i.test(mensaje);
  return Response.json(
    { error: falta ? "Falta correr supabase/schema-asistente-equipo.sql en Supabase." : mensaje },
    { status: falta ? 409 : 500 }
  );
}
