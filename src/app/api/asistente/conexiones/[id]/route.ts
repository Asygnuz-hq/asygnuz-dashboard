import { createAdminClient } from "@/lib/supabase/admin";
import { requireApruebaPropuestas } from "@/lib/propuestas/auth";
import { tenantIdValido as uuidValido } from "@/lib/portal/tenantId";

// DELETE /api/asistente/conexiones/[id]
// Revoca una conexión con Claude: desde ya, ese token no entra. Solo las propias.
export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!uuidValido(id)) return Response.json({ error: "id inválido" }, { status: 400 });
  const auth = await requireApruebaPropuestas();
  if (auth instanceof Response) return auth;

  const { data, error } = await createAdminClient()
    .from("mcp_tokens")
    .update({ revocado_en: new Date().toISOString() })
    .eq("id", id)
    .eq("user_id", auth.userId)
    .is("revocado_en", null)
    .select("id")
    .maybeSingle();
  if (error) return Response.json({ error: error.message }, { status: 500 });
  if (!data) return Response.json({ error: "No encontrada o ya revocada." }, { status: 404 });
  return Response.json({ ok: true });
}
