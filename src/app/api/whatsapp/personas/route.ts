import { createAdminClient } from "@/lib/supabase/admin";
import { requireAsygnuzAdmin } from "@/lib/portal/adminAuth";
import { bodyValido } from "@/lib/api/validarBody";
import { ASYGNUZ_TENANT_ID } from "@/lib/constantes";
import { crearPersonaSchema } from "@/lib/whatsapp/schemas";

// POST /api/whatsapp/personas — agrega a alguien a la lista del asistente.
export async function POST(request: Request) {
  const auth = await requireAsygnuzAdmin();
  if (auth instanceof Response) return auth;

  const validado = await bodyValido(request, crearPersonaSchema);
  if (validado instanceof Response) return validado;

  const { data, error } = await createAdminClient()
    .from("wa_personas")
    .insert({ tenant_id: ASYGNUZ_TENANT_ID, ...validado.data })
    .select("id, telefono, lid, nombre, rol, kaneo_user_id, bloqueado, limite_diario")
    .single();
  if (error) {
    if (error.code === "23505") return Response.json({ error: "Ese teléfono ya está en la lista." }, { status: 409 });
    return Response.json({ error: error.message }, { status: 500 });
  }
  return Response.json({ persona: data }, { status: 201 });
}
