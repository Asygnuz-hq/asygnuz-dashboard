import { createAdminClient } from "@/lib/supabase/admin";
import { requireAsygnuzAdmin } from "@/lib/portal/adminAuth";
import { bodyValido } from "@/lib/api/validarBody";
import { tenantIdValido as uuidValido } from "@/lib/portal/tenantId";
import { ASYGNUZ_TENANT_ID } from "@/lib/constantes";
import { editarGrupoSchema } from "@/lib/whatsapp/schemas";

// PATCH /api/whatsapp/grupos/[id]
// Tipo, modo y a qué datos tiene acceso el bot en el grupo de un cliente.
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!uuidValido(id)) return Response.json({ error: "id inválido" }, { status: 400 });
  const auth = await requireAsygnuzAdmin();
  if (auth instanceof Response) return auth;

  const validado = await bodyValido(request, editarGrupoSchema);
  if (validado instanceof Response) return validado;
  const datos = validado.data;

  const admin = createAdminClient();
  // La cuenta de Meta tiene que ser de ASYGNUZ; el portal, un tenant que exista.
  if (datos.meta_conexion_id) {
    const { data } = await admin
      .from("meta_conexiones")
      .select("id")
      .eq("id", datos.meta_conexion_id)
      .eq("tenant_id", ASYGNUZ_TENANT_ID)
      .maybeSingle();
    if (!data) return Response.json({ error: "Esa cuenta de Meta no existe." }, { status: 404 });
  }
  if (datos.tenant_cliente_id) {
    const { data } = await admin.from("tenants").select("id").eq("id", datos.tenant_cliente_id).maybeSingle();
    if (!data) return Response.json({ error: "Ese portal de cliente no existe." }, { status: 404 });
  }

  // Un grupo interno nunca queda atado a los datos de un cliente.
  const fila =
    datos.tipo === "cliente"
      ? datos
      : { ...datos, cliente_nombre: null, meta_conexion_id: null, tenant_cliente_id: null };

  const { data, error } = await admin
    .from("wa_grupos")
    .update(fila)
    .eq("id", id)
    .eq("tenant_id", ASYGNUZ_TENANT_ID)
    .select("id, jid, nombre, tipo, modo, cliente_nombre, meta_conexion_id, tenant_cliente_id, creado_en")
    .maybeSingle();
  if (error) return Response.json({ error: error.message }, { status: 500 });
  if (!data) return Response.json({ error: "Grupo no encontrado." }, { status: 404 });
  return Response.json({ grupo: data });
}
