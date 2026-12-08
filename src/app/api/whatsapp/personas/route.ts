import { createAdminClient } from "@/lib/supabase/admin";
import { requireAsygnuzAdmin } from "@/lib/portal/adminAuth";
import { bodyValido } from "@/lib/api/validarBody";
import { ASYGNUZ_TENANT_ID } from "@/lib/constantes";
import { crearPersonaSchema } from "@/lib/whatsapp/schemas";
import { AVISO_SQL_CLIENTE, clienteValido, faltaColumnaCliente } from "@/lib/whatsapp/personasApi";

// POST /api/whatsapp/personas — agrega a alguien a la lista del asistente.
export async function POST(request: Request) {
  const auth = await requireAsygnuzAdmin();
  if (auth instanceof Response) return auth;

  const validado = await bodyValido(request, crearPersonaSchema);
  if (validado instanceof Response) return validado;

  const datos: Record<string, unknown> = { ...validado.data };
  // Solo un cliente pertenece a un cliente.
  if (datos.rol !== "cliente") datos.tenant_cliente_id = null;
  if (!(await clienteValido(datos.tenant_cliente_id as string | null))) {
    return Response.json({ error: "Ese cliente no existe." }, { status: 404 });
  }
  const insertar = (fila: Record<string, unknown>) =>
    createAdminClient().from("wa_personas").insert({ tenant_id: ASYGNUZ_TENANT_ID, ...fila }).select("*").single();
  let { data, error } = await insertar(datos);
  if (error && faltaColumnaCliente(error.message)) {
    if (datos.tenant_cliente_id) return Response.json({ error: AVISO_SQL_CLIENTE }, { status: 409 });
    delete datos.tenant_cliente_id;
    ({ data, error } = await insertar(datos));
  }
  if (error) {
    // Ya está en la lista: si traen su LID (de "Escribieron y no están en la
    // lista"), se le suma a esa persona en vez de fallar.
    if (error.code === "23505" && validado.data.lid) {
      const { data: actualizada, error: errorLid } = await createAdminClient()
        .from("wa_personas")
        .update({ lid: validado.data.lid, actualizado_en: new Date().toISOString() })
        .eq("tenant_id", ASYGNUZ_TENANT_ID)
        .eq("telefono", validado.data.telefono)
        .select("*")
        .single();
      if (errorLid) return Response.json({ error: errorLid.message }, { status: 500 });
      return Response.json({ persona: actualizada, actualizada: true }, { status: 200 });
    }
    if (error.code === "23505") return Response.json({ error: "Ese teléfono ya está en la lista." }, { status: 409 });
    return Response.json({ error: error.message }, { status: 500 });
  }
  return Response.json({ persona: data }, { status: 201 });
}
