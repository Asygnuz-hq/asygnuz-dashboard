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
    // Ya está en la lista: si traen su LID (de "Escribieron y no están en la
    // lista"), se le suma a esa persona en vez de fallar.
    if (error.code === "23505" && validado.data.lid) {
      const { data: actualizada, error: errorLid } = await createAdminClient()
        .from("wa_personas")
        .update({ lid: validado.data.lid, actualizado_en: new Date().toISOString() })
        .eq("tenant_id", ASYGNUZ_TENANT_ID)
        .eq("telefono", validado.data.telefono)
        .select("id, telefono, lid, nombre, rol, kaneo_user_id, bloqueado, limite_diario")
        .single();
      if (errorLid) return Response.json({ error: errorLid.message }, { status: 500 });
      return Response.json({ persona: actualizada, actualizada: true }, { status: 200 });
    }
    if (error.code === "23505") return Response.json({ error: "Ese teléfono ya está en la lista." }, { status: 409 });
    return Response.json({ error: error.message }, { status: 500 });
  }
  return Response.json({ persona: data }, { status: 201 });
}
