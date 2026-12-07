import { createAdminClient } from "@/lib/supabase/admin";
import { bodyValido } from "@/lib/api/validarBody";
import { tenantIdValido as uuidValido } from "@/lib/portal/tenantId";
import { requireApruebaPropuestas } from "@/lib/propuestas/auth";
import { descartarPropuestaSchema } from "@/lib/propuestas/schemas";

// POST /api/propuestas/[id]/descartar
// El motivo queda guardado: es la materia prima para ajustar las reglas del agente.
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!uuidValido(id)) return Response.json({ error: "id inválido" }, { status: 400 });

  const auth = await requireApruebaPropuestas();
  if (auth instanceof Response) return auth;

  const validado = await bodyValido(request, descartarPropuestaSchema);
  if (validado instanceof Response) return validado;

  const { data: propuesta } = await createAdminClient()
    .from("ia_propuestas")
    .update({
      estado: "descartada",
      motivo_descarte: validado.data.motivo ?? null,
      decidido_por: auth.userId,
      decidido_en: new Date().toISOString(),
    })
    .eq("id", id)
    .eq("tenant_id", auth.tenantId)
    .in("estado", ["pendiente", "error"])
    .select("id")
    .maybeSingle();
  if (!propuesta) {
    return Response.json({ error: "Esta propuesta ya fue decidida o no existe." }, { status: 409 });
  }
  return Response.json({ ok: true });
}
