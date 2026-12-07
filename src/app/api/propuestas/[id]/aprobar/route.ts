import { createAdminClient } from "@/lib/supabase/admin";
import { bodyValido } from "@/lib/api/validarBody";
import { tenantIdValido as uuidValido } from "@/lib/portal/tenantId";
import { createTask, fetchProjects, fetchWorkspaceMembers } from "@/lib/kaneo/client";
import { getKaneoConfigForTenant, kaneoErrorResponse } from "@/lib/kaneo/tenant-config";
import { requireApruebaPropuestas } from "@/lib/propuestas/auth";
import { aprobarPropuestaSchema } from "@/lib/propuestas/schemas";

// La descripción en Kaneo queda corta: el contexto largo vive en el acta.
function descripcionParaKaneo(
  descripcion: string,
  reunion: { titulo: string; fecha: string | null; enlace: string | null } | null
) {
  if (!reunion) return descripcion;
  const origen = [`Reunión: ${reunion.titulo}`, reunion.fecha, reunion.enlace].filter(Boolean).join(" · ");
  return descripcion ? `${descripcion}\n\n${origen}` : origen;
}

// POST /api/propuestas/[id]/aprobar
// Crea la tarea en Kaneo con lo que el PM dejó (título, proyecto, responsable,
// fecha). Es el único camino por el que una propuesta llega a Kaneo.
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!uuidValido(id)) return Response.json({ error: "id inválido" }, { status: 400 });

  const auth = await requireApruebaPropuestas();
  if (auth instanceof Response) return auth;

  const validado = await bodyValido(request, aprobarPropuestaSchema);
  if (validado instanceof Response) return validado;
  const datos = validado.data;

  // Proyecto y persona vienen del navegador: se comprueban contra el Kaneo
  // de este tenant antes de tocar nada.
  let kaneo: Awaited<ReturnType<typeof getKaneoConfigForTenant>>;
  try {
    kaneo = await getKaneoConfigForTenant(auth.tenantId);
    const [proyectos, miembros] = await Promise.all([
      fetchProjects(kaneo.config, kaneo.workspaceId),
      datos.kaneo_user_id ? fetchWorkspaceMembers(kaneo.config, kaneo.workspaceId) : Promise.resolve([]),
    ]);
    if (!proyectos.some((p) => p.id === datos.kaneo_project_id && !p.archivedAt)) {
      return Response.json({ error: "Ese proyecto no está activo en Kaneo." }, { status: 404 });
    }
    if (datos.kaneo_user_id && !miembros.some((m) => m.id === datos.kaneo_user_id)) {
      return Response.json({ error: "Esa persona no está en el workspace de Kaneo." }, { status: 404 });
    }
  } catch (err) {
    return kaneoErrorResponse(err, "No se pudo leer Kaneo.");
  }

  const admin = createAdminClient();

  // Reclamo atómico: si dos personas aprueban a la vez, solo una crea la tarea.
  const { data: propuesta } = await admin
    .from("ia_propuestas")
    .update({
      titulo: datos.titulo,
      descripcion: datos.descripcion,
      kaneo_project_id: datos.kaneo_project_id,
      kaneo_user_id: datos.kaneo_user_id ?? null,
      fecha_limite: datos.fecha_limite ?? null,
      prioridad: datos.prioridad,
      estado: "aprobada",
      error: null,
      decidido_por: auth.userId,
      decidido_en: new Date().toISOString(),
    })
    .eq("id", id)
    .eq("tenant_id", auth.tenantId)
    .in("estado", ["pendiente", "error"])
    .select("id, reunion_id")
    .maybeSingle();
  if (!propuesta) {
    return Response.json({ error: "Esta propuesta ya fue decidida o no existe." }, { status: 409 });
  }

  const { data: reunion } = propuesta.reunion_id
    ? await admin.from("ia_reuniones").select("titulo, fecha, enlace").eq("id", propuesta.reunion_id).maybeSingle()
    : { data: null };

  try {
    const tarea = await createTask(kaneo.config, datos.kaneo_project_id, {
      title: datos.titulo,
      description: descripcionParaKaneo(datos.descripcion.trim(), reunion),
      status: "to-do",
      priority: datos.prioridad,
      userId: datos.kaneo_user_id,
      // Mediodía UTC: el mismo día calendario en Colombia y en Europa.
      dueDate: datos.fecha_limite ? `${datos.fecha_limite}T12:00:00.000Z` : undefined,
    });
    await admin.from("ia_propuestas").update({ kaneo_task_id: tarea.id }).eq("id", id);
    return Response.json({ ok: true, kaneo_task_id: tarea.id, numero: tarea.number });
  } catch (err) {
    await admin
      .from("ia_propuestas")
      .update({ estado: "error", error: "Kaneo no creó la tarea. Revisa los datos y vuelve a aprobar." })
      .eq("id", id);
    return kaneoErrorResponse(err, "Kaneo no creó la tarea.");
  }
}
