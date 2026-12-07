import { createClient } from "@/lib/supabase/server";
import { bloqueoMfa } from "@/lib/api/mfa";

// Quien puede ver el informe: sesión, 2FA y el módulo Marketing y Pauta de la
// persona (modulos_habilitados_tenant ya cruza tenant y persona). El tenant
// sale de la sesión, nunca del request.
export async function requireMarketingPauta(): Promise<
  { userId: string; tenantId: string; esAdmin: boolean } | Response
> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return Response.json({ error: "No autorizado" }, { status: 401 });
  const bloqueo = await bloqueoMfa(supabase);
  if (bloqueo) return bloqueo;

  const [{ data: modulos }, { data: tenantRows }, { data: perfil }] = await Promise.all([
    supabase.rpc("modulos_habilitados_tenant"),
    supabase.rpc("tenant_actual"),
    supabase.from("profiles").select("rol").eq("id", user.id).maybeSingle(),
  ]);
  if ((modulos as Record<string, unknown> | null)?.marketing_pauta !== true) {
    return Response.json({ error: "No tienes acceso a Marketing y Pauta." }, { status: 403 });
  }
  const tenant = (Array.isArray(tenantRows) ? tenantRows[0] : tenantRows) as { id: string } | null;
  if (!tenant?.id) return Response.json({ error: "Sin organización asignada." }, { status: 403 });

  return { userId: user.id, tenantId: tenant.id, esAdmin: perfil?.rol === "admin" };
}
