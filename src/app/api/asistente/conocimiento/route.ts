import { createAdminClient } from "@/lib/supabase/admin";
import { bodyValido } from "@/lib/api/validarBody";
import { olvidarConocimiento } from "@/lib/asistente/conocimiento";
import {
  COLUMNAS_CONOCIMIENTO,
  crearConocimientoSchema,
  errorConocimiento,
  requireAdminAsygnuz,
} from "@/lib/asistente/conocimientoApi";

// GET /api/asistente/conocimiento — el contexto fijo del asistente.
export async function GET() {
  const auth = await requireAdminAsygnuz();
  if (auth instanceof Response) return auth;
  const { data, error } = await createAdminClient()
    .from("asistente_conocimiento")
    .select(COLUMNAS_CONOCIMIENTO)
    .eq("tenant_id", auth.tenantId)
    .order("orden")
    .order("creado_en");
  if (error) return errorConocimiento(error.message);
  return Response.json({ entradas: data ?? [] });
}

// POST /api/asistente/conocimiento — agrega un tema.
export async function POST(request: Request) {
  const auth = await requireAdminAsygnuz();
  if (auth instanceof Response) return auth;
  const validado = await bodyValido(request, crearConocimientoSchema);
  if (validado instanceof Response) return validado;
  const { data, error } = await createAdminClient()
    .from("asistente_conocimiento")
    .insert({ ...validado.data, tenant_id: auth.tenantId })
    .select(COLUMNAS_CONOCIMIENTO)
    .single();
  if (error) return errorConocimiento(error.message);
  olvidarConocimiento(auth.tenantId);
  return Response.json({ entrada: data });
}
