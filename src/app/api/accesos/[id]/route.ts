import { z } from "zod";
import { bodyValido } from "@/lib/api/validarBody";
import { requireAdminDelTenant } from "@/lib/accesos/auth";
import { CLAVES_MODULOS } from "@/lib/accesos/modulos";
import { tenantIdValido as uuidValido } from "@/lib/portal/tenantId";

type Params = { params: Promise<{ id: string }> };

// null = todos los módulos del tenant (sin restricción).
const schema = z.object({
  modulos: z.array(z.enum(CLAVES_MODULOS)).max(CLAVES_MODULOS.length).nullable(),
});

// PATCH /api/accesos/[id] — cambia los módulos de una persona del tenant.
// Se escribe con la sesión del admin (no con service_role): así también lo
// valida el trigger proteger_profiles y la RLS de profiles.
export async function PATCH(request: Request, { params }: Params) {
  const { id } = await params;
  if (!uuidValido(id)) return Response.json({ error: "id inválido" }, { status: 400 });
  const auth = await requireAdminDelTenant();
  if (auth instanceof Response) return auth;
  if (id === auth.userId) {
    return Response.json({ error: "No puedes cambiar tus propios accesos: pídeselo a otro admin." }, { status: 400 });
  }

  const validado = await bodyValido(request, schema);
  if (validado instanceof Response) return validado;
  const modulos = validado.data.modulos ? [...new Set(validado.data.modulos)] : null;

  const { data, error } = await auth.supabase
    .from("profiles")
    .update({ modulos_permitidos: modulos })
    .eq("id", id)
    .eq("tenant_id", auth.tenantId)
    .select("id, modulos_permitidos")
    .maybeSingle();
  if (error) return Response.json({ error: error.message }, { status: 500 });
  if (!data) return Response.json({ error: "Esa persona no es de tu organización." }, { status: 404 });
  return Response.json({ id: data.id, modulos: data.modulos_permitidos });
}
