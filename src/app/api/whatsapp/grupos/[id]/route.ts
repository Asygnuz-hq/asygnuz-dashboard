import { createAdminClient } from "@/lib/supabase/admin";
import { requireAsygnuzAdmin } from "@/lib/portal/adminAuth";
import { bodyValido } from "@/lib/api/validarBody";
import { tenantIdValido as uuidValido } from "@/lib/portal/tenantId";
import { ASYGNUZ_TENANT_ID } from "@/lib/constantes";
import { editarGrupoSchema } from "@/lib/whatsapp/schemas";
import { contextoKaneo } from "@/lib/propuestas/procesar";
import { enfoqueDeGrupo, proyectoEnEnfoque } from "@/lib/asistente/enfoque";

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

  // Proyectos de un grupo interno: tienen que existir y ser del enfoque. El
  // nombre se toma de Kaneo, no del navegador.
  let kaneoProyectos: { id: string; nombre: string }[] | null = null;
  const idsElegidos = [...new Set(datos.kaneo_proyectos)];
  if (datos.tipo === "interno" && idsElegidos.length) {
    const { proyectos } = await contextoKaneo(ASYGNUZ_TENANT_ID);
    const elegidos = proyectos.filter((p) => idsElegidos.includes(p.id));
    if (elegidos.length !== idsElegidos.length) {
      return Response.json({ error: "Uno de los proyectos no existe en Kaneo o está archivado." }, { status: 404 });
    }
    const enfoque = enfoqueDeGrupo(datos.enfoque);
    const fuera = elegidos.find((p) => !proyectoEnEnfoque(p.nombre, enfoque));
    if (fuera) {
      return Response.json({ error: `${fuera.nombre} no es del enfoque de este grupo.` }, { status: 400 });
    }
    kaneoProyectos = elegidos;
  }

  if (datos.tipo === "cliente" && datos.encargado_id) {
    const { data } = await admin
      .from("wa_personas")
      .select("id")
      .eq("id", datos.encargado_id)
      .eq("tenant_id", ASYGNUZ_TENANT_ID)
      .neq("rol", "cliente")
      .maybeSingle();
    if (!data) return Response.json({ error: "El encargado tiene que ser alguien del equipo en la lista." }, { status: 404 });
  }
  if (datos.tipo === "cliente" && datos.grupo_aviso_id) {
    const { data } = await admin
      .from("wa_grupos")
      .select("id")
      .eq("id", datos.grupo_aviso_id)
      .eq("tenant_id", ASYGNUZ_TENANT_ID)
      .eq("tipo", "interno")
      .maybeSingle();
    if (!data) return Response.json({ error: "Los avisos van a un grupo interno del equipo." }, { status: 404 });
  }

  // Un grupo interno nunca queda atado a los datos de un cliente, y el
  // enfoque solo aplica a los internos.
  const fila: Record<string, unknown> =
    datos.tipo === "cliente"
      ? { ...datos, enfoque: null, kaneo_proyectos: null }
      : {
          ...datos,
          kaneo_proyectos: kaneoProyectos,
          cliente_nombre: null,
          meta_conexion_id: null,
          tenant_cliente_id: null,
          kaneo_project_id: null,
          encargado_id: null,
          grupo_aviso_id: null,
        };

  const actualizar = (cambios: Record<string, unknown>) =>
    admin.from("wa_grupos").update(cambios).eq("id", id).eq("tenant_id", ASYGNUZ_TENANT_ID).select("*").maybeSingle();

  let { data, error } = await actualizar(fila);
  // Si falta correr el SQL de una columna, se guarda lo demás y solo se avisa
  // si de verdad eligieron algo que la necesita.
  const columnasNuevas = [
    { col: "kaneo_project_id", usada: Boolean(datos.kaneo_project_id), sql: "schema-whatsapp-grupo-proyecto.sql", que: "elegir el proyecto" },
    { col: "enfoque", usada: datos.tipo === "interno" && datos.enfoque !== "general", sql: "schema-whatsapp-enfoque-recordatorios.sql", que: "elegir el enfoque" },
    { col: "kaneo_proyectos", usada: Boolean(kaneoProyectos), sql: "schema-whatsapp-grupo-proyectos-interno.sql", que: "elegir los proyectos del grupo" },
    { col: "encargado_id", usada: Boolean(fila.encargado_id), sql: "schema-whatsapp-seguimiento-clientes.sql", que: "elegir el encargado" },
    { col: "grupo_aviso_id", usada: Boolean(fila.grupo_aviso_id), sql: "schema-whatsapp-seguimiento-clientes.sql", que: "elegir dónde avisar" },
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
