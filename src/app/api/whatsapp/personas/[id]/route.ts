import { createAdminClient } from "@/lib/supabase/admin";
import { requireAsygnuzAdmin } from "@/lib/portal/adminAuth";
import { bodyValido } from "@/lib/api/validarBody";
import { tenantIdValido as uuidValido } from "@/lib/portal/tenantId";
import { ASYGNUZ_TENANT_ID } from "@/lib/constantes";
import { editarPersonaSchema } from "@/lib/whatsapp/schemas";
import { AVISO_SQL_CLIENTE, clienteValido, faltaColumnaCliente } from "@/lib/whatsapp/personasApi";

type Params = { params: Promise<{ id: string }> };

// PATCH /api/whatsapp/personas/[id] — cambiar rol, límite, bloquear…
export async function PATCH(request: Request, { params }: Params) {
  const { id } = await params;
  if (!uuidValido(id)) return Response.json({ error: "id inválido" }, { status: 400 });
  const auth = await requireAsygnuzAdmin();
  if (auth instanceof Response) return auth;

  const validado = await bodyValido(request, editarPersonaSchema);
  if (validado instanceof Response) return validado;

  const cambios: Record<string, unknown> = { ...validado.data, actualizado_en: new Date().toISOString() };
  // Si deja de ser cliente, deja de pertenecer a uno.
  if (cambios.rol && cambios.rol !== "cliente") cambios.tenant_cliente_id = null;
  if (!(await clienteValido(cambios.tenant_cliente_id as string | null | undefined))) {
    return Response.json({ error: "Ese cliente no existe." }, { status: 404 });
  }
  const actualizar = (fila: Record<string, unknown>) =>
    createAdminClient()
      .from("wa_personas")
      .update(fila)
      .eq("id", id)
      .eq("tenant_id", ASYGNUZ_TENANT_ID)
      .select("*")
      .maybeSingle();
  let { data, error } = await actualizar(cambios);
  if (error && faltaColumnaCliente(error.message)) {
    if (cambios.tenant_cliente_id) return Response.json({ error: AVISO_SQL_CLIENTE }, { status: 409 });
    delete cambios.tenant_cliente_id;
    ({ data, error } = await actualizar(cambios));
  }
  if (error) {
    if (error.code === "23505") return Response.json({ error: "Ese teléfono ya está en la lista." }, { status: 409 });
    return Response.json({ error: error.message }, { status: 500 });
  }
  if (!data) return Response.json({ error: "Persona no encontrada." }, { status: 404 });
  return Response.json({ persona: data });
}

// DELETE /api/whatsapp/personas/[id] — sacarla de la lista (el bot deja de
// responderle). Sus mensajes guardados no se tocan.
export async function DELETE(_request: Request, { params }: Params) {
  const { id } = await params;
  if (!uuidValido(id)) return Response.json({ error: "id inválido" }, { status: 400 });
  const auth = await requireAsygnuzAdmin();
  if (auth instanceof Response) return auth;

  const { data, error } = await createAdminClient()
    .from("wa_personas")
    .delete()
    .eq("id", id)
    .eq("tenant_id", ASYGNUZ_TENANT_ID)
    .select("id")
    .maybeSingle();
  if (error) return Response.json({ error: error.message }, { status: 500 });
  if (!data) return Response.json({ error: "Persona no encontrada." }, { status: 404 });
  return Response.json({ ok: true });
}
