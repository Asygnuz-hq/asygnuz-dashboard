import { createAdminClient } from "@/lib/supabase/admin";
import { requireAdminDelTenant } from "@/lib/accesos/auth";
import { MODULOS_PERSONA } from "@/lib/accesos/modulos";

// GET /api/accesos — personas del tenant con su rol y sus módulos.
export async function GET() {
  const auth = await requireAdminDelTenant();
  if (auth instanceof Response) return auth;

  const admin = createAdminClient();
  const [{ data: perfiles, error }, { data: tenant }] = await Promise.all([
    admin
      .from("profiles")
      .select("id, full_name, rol, modulos_permitidos")
      .eq("tenant_id", auth.tenantId)
      .order("full_name"),
    admin.from("tenants").select("modulos_habilitados").eq("id", auth.tenantId).maybeSingle(),
  ]);
  if (error) return Response.json({ error: error.message }, { status: 500 });

  // Los correos viven en auth.users: solo se cruzan los de este tenant.
  const ids = new Set((perfiles ?? []).map((p) => p.id as string));
  const correos = new Map<string, string>();
  for (let pagina = 1; pagina <= 10; pagina++) {
    const { data } = await admin.auth.admin.listUsers({ page: pagina, perPage: 1000 });
    for (const u of data?.users ?? []) if (ids.has(u.id) && u.email) correos.set(u.id, u.email);
    if (!data || data.users.length < 1000) break;
  }

  const delTenant = (tenant?.modulos_habilitados ?? {}) as Record<string, unknown>;
  return Response.json({
    yo: auth.userId,
    modulos: MODULOS_PERSONA.filter((m) => delTenant[m.clave] === true),
    personas: (perfiles ?? []).map((p) => ({
      id: p.id,
      nombre: p.full_name,
      correo: correos.get(p.id as string) ?? null,
      rol: p.rol,
      modulos: Array.isArray(p.modulos_permitidos) ? p.modulos_permitidos : null,
    })),
  });
}
