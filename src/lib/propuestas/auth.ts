import { createClient } from "@/lib/supabase/server";
import { bloqueoMfa } from "@/lib/api/mfa";

// /aprobaciones y /api/propuestas/* las usa solo quien tenga
// aprueba_propuestas en su fila de profiles (hoy JM y el PM), no todo el
// equipo. El tenant sale de la sesión, nunca de la URL ni del body.
export async function requireApruebaPropuestas(): Promise<{ userId: string; tenantId: string; nombre: string } | Response> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return Response.json({ error: "No autorizado" }, { status: 401 });
  }
  const bloqueo = await bloqueoMfa(supabase);
  if (bloqueo) return bloqueo;

  const [{ data: puede }, { data: tenantRows }] = await Promise.all([
    supabase.rpc("aprueba_propuestas"),
    supabase.rpc("tenant_actual"),
  ]);
  if (puede !== true) {
    return Response.json({ error: "No tienes permiso para aprobar propuestas." }, { status: 403 });
  }
  const tenant = Array.isArray(tenantRows) ? tenantRows[0] : tenantRows;
  if (!tenant?.id) {
    return Response.json({ error: "No se pudo determinar la organización del usuario" }, { status: 403 });
  }

  // Nombre para firmar lo que pida desde el asistente del dashboard.
  const nombre = typeof user.user_metadata?.full_name === "string" ? user.user_metadata.full_name : user.email ?? "";
  return { userId: user.id, tenantId: tenant.id as string, nombre };
}
