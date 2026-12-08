import { createAdminClient } from "@/lib/supabase/admin";
import { requireAsygnuzAdmin } from "@/lib/portal/adminAuth";
import { bodyValido } from "@/lib/api/validarBody";
import { tenantIdValido as uuidValido } from "@/lib/portal/tenantId";
import { ASYGNUZ_TENANT_ID } from "@/lib/constantes";
import { editarGrupoSchema } from "@/lib/whatsapp/schemas";
import { contextoKaneo } from "@/lib/propuestas/procesar";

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

  if (datos.kaneo_project_id) {
    const { proyectos } = await contextoKaneo(ASYGNUZ_TENANT_ID);
    if (!proyectos.some((p) => p.id === datos.kaneo_project_id)) {
      return Response.json({ error: "Ese proyecto no existe en Kaneo." }, { status: 404 });
    }
  }

  // Un grupo interno nunca queda atado a los datos de un cliente, y el
  // enfoque solo aplica a los internos.
  const fila: Record<string, unknown> =
    datos.tipo === "cliente"
      ? { ...datos, enfoque: null }
      : { ...datos, cliente_nombre: null, meta_conexion_id: null, tenant_cliente_id: null, kaneo_project_id: null };

  const actualizar = (cambios: Record<string, unknown>) =>
    admin.from("wa_grupos").update(cambios).eq("id", id).eq("tenant_id", ASYGNUZ_TENANT_ID).select("*").maybeSingle();

  let { data, error } = await actualizar(fila);
  // Si falta correr el SQL de una columna, se guarda lo demás y solo se avisa
  // si de verdad eligieron algo que la necesita.
  const columnasNuevas = [
    { col: "kaneo_project_id", usada: Boolean(datos.kaneo_project_id), sql: "schema-whatsapp-grupo-proyecto.sql", que: "elegir el proyecto" },
    { col: "enfoque", usada: datos.tipo === "interno" && datos.enfoque !== "general", sql: "schema-whatsapp-enfoque-recordatorios.sql", que: "elegir el enfoque" },
  ];
  for (let i = 0; i < columnasNuevas.length && error; i++) {
    const falta = columnasNuevas.find((c) => error!.message.includes(c.col) && c.col in fila);
    if (!falta) break;
    if (falta.usada) {
      return Response.json({ error: `Para ${falta.que} falta correr supabase/${falta.sql} en Supabase.` }, { status: 409 });
    }
    delete fila[falta.col];
    ({ data, error } = await actualizar(fila));
  }
  if (error) return Response.json({ error: error.message }, { status: 500 });
  if (!data) return Response.json({ error: "Grupo no encontrado." }, { status: 404 });
  return Response.json({ grupo: data });
}
