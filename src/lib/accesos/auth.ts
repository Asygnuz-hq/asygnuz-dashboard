import { createClient } from "@/lib/supabase/server";
import { bloqueoMfa } from "@/lib/api/mfa";

type SupabaseServidor = Awaited<ReturnType<typeof createClient>>;

// Quien administra los accesos de su tenant: sesión, 2FA y rol admin. El
// tenant sale de la sesión (tenant_actual), nunca del request.
export async function requireAdminDelTenant(): Promise<
  { userId: string; tenantId: string; supabase: SupabaseServidor } | Response
> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return Response.json({ error: "No autorizado" }, { status: 401 });
  const bloqueo = await bloqueoMfa(supabase);
  if (bloqueo) return bloqueo;

  const [{ data: perfil }, { data: tenantRows }] = await Promise.all([
    supabase.from("profiles").select("rol").eq("id", user.id).maybeSingle(),
    supabase.rpc("tenant_actual"),
  ]);
  if (perfil?.rol !== "admin") {
    return Response.json({ error: "Solo un administrador puede cambiar los accesos." }, { status: 403 });
  }
  const tenant = (Array.isArray(tenantRows) ? tenantRows[0] : tenantRows) as { id: string } | null;
  if (!tenant?.id) return Response.json({ error: "Sin organización asignada." }, { status: 403 });

  return { userId: user.id, tenantId: tenant.id, supabase };
}
