import { createAdminClient } from "@/lib/supabase/admin";
import { bodyValido } from "@/lib/api/validarBody";
import { tenantIdValido as uuidValido } from "@/lib/portal/tenantId";
import { olvidarConocimiento } from "@/lib/asistente/conocimiento";
import {
  COLUMNAS_CONOCIMIENTO,
  editarConocimientoSchema,
  errorConocimiento,
  requireAdminAsygnuz,
} from "@/lib/asistente/conocimientoApi";

type Params = { params: Promise<{ id: string }> };

export async function PUT(request: Request, { params }: Params) {
  const { id } = await params;
  if (!uuidValido(id)) return Response.json({ error: "id inválido" }, { status: 400 });
  const auth = await requireAdminAsygnuz();
  if (auth instanceof Response) return auth;
  const validado = await bodyValido(request, editarConocimientoSchema);
  if (validado instanceof Response) return validado;
  const { data, error } = await createAdminClient()
    .from("asistente_conocimiento")
    .update({ ...validado.data, actualizado_en: new Date().toISOString() })
    .eq("id", id)
    .eq("tenant_id", auth.tenantId)
    .select(COLUMNAS_CONOCIMIENTO)
    .maybeSingle();
  if (error) return errorConocimiento(error.message);
  if (!data) return Response.json({ error: "No encontrado." }, { status: 404 });
  olvidarConocimiento(auth.tenantId);
  return Response.json({ entrada: data });
}

export async function DELETE(_request: Request, { params }: Params) {
  const { id } = await params;
  if (!uuidValido(id)) return Response.json({ error: "id inválido" }, { status: 400 });
  const auth = await requireAdminAsygnuz();
  if (auth instanceof Response) return auth;
  const { error } = await createAdminClient()
    .from("asistente_conocimiento")
    .delete()
    .eq("id", id)
    .eq("tenant_id", auth.tenantId);
  if (error) return errorConocimiento(error.message);
  olvidarConocimiento(auth.tenantId);
  return Response.json({ ok: true });
}
