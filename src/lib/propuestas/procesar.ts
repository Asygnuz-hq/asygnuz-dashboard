import { createAdminClient } from "@/lib/supabase/admin";
import { sinSecretos } from "@/lib/ia/claude";
import { fetchProjects, fetchProjectTasks, fetchWorkspaceMembers } from "@/lib/kaneo/client";
import { KaneoHttpError } from "@/lib/kaneo/errores";
import { getKaneoConfigForTenant, KaneoConfigError } from "@/lib/kaneo/tenant-config";
import { extraerActa, mensajeDeErrorClaude, MODELO_REUNIONES, type ContextoKaneo } from "./extraccion";

// Solo id y nombre: la lista de miembros de Kaneo también trae correo y
// tarifas, que no tienen por qué salir del servidor ni ir al modelo.
// Con conTareas también trae las tareas abiertas de cada proyecto, para que
// el agente de reuniones no proponga algo que ya está en Kaneo.
export async function contextoKaneo(tenantId: string, opciones: { conTareas?: boolean } = {}): Promise<ContextoKaneo> {
  const { config, workspaceId } = await getKaneoConfigForTenant(tenantId);
  const [todos, miembros] = await Promise.all([
    fetchProjects(config, workspaceId),
    fetchWorkspaceMembers(config, workspaceId),
  ]);
  const proyectos = todos
    .filter((p) => !p.archivedAt)
    .map((p) => ({ id: p.id, nombre: p.name }))
    .sort((a, b) => a.nombre.localeCompare(b.nombre, "es"));

  let tareasAbiertas: ContextoKaneo["tareasAbiertas"];
  if (opciones.conTareas) {
    const porProyecto = await Promise.all(
      proyectos.map(async (p) => {
        try {
          return (await fetchProjectTasks(config, p.id))
            .filter((t) => t.status !== "done")
            .map((t) => ({ proyecto: p.nombre, titulo: t.title, responsable: t.assigneeName }));
        } catch {
          return [];
        }
      })
    );
    // Tope para no inflar el prompt: ~15 tokens por tarea.
    tareasAbiertas = porProyecto.flat().slice(0, 400);
  }

  return {
    proyectos,
    personas: miembros
      .map((m) => ({ id: m.id, nombre: m.name }))
      .sort((a, b) => a.nombre.localeCompare(b.nombre, "es")),
    tareasAbiertas,
  };
}

function mensajeDeError(err: unknown): string {
  const deClaude = mensajeDeErrorClaude(err);
  if (deClaude) return deClaude;
  if (err instanceof KaneoConfigError) return err.message;
  if (err instanceof KaneoHttpError) return `Kaneo no respondió (HTTP ${err.status}).`;
  if (err instanceof Error) return sinSecretos(err.message);
  return "Error desconocido al procesar la reunión.";
}

// Corre después de responder a quien mandó la reunión (after() en la ruta).
// Nunca lanza: si algo falla, la reunión queda en "error" con el motivo y se
// puede reprocesar desde /aprobaciones.
export async function procesarReunion(reunionId: string): Promise<void> {
  const admin = createAdminClient();

  // Reclamo atómico: si llegan dos ejecuciones, solo una procesa.
  const { data: reunion } = await admin
    .from("ia_reuniones")
    .update({ estado: "procesando", error: null })
    .eq("id", reunionId)
    .in("estado", ["recibida", "error"])
    .select("id, tenant_id, titulo, fecha, transcripcion")
    .maybeSingle();
  if (!reunion) return;

  try {
    const contexto = await contextoKaneo(reunion.tenant_id, { conTareas: true });
    const { acta, tokensEntrada, tokensSalida } = await extraerActa({
      titulo: reunion.titulo,
      fecha: reunion.fecha,
      transcripcion: reunion.transcripcion,
      contexto,
    });

    // Reprocesar no duplica: se reemplazan las propuestas aún sin decidir.
    await admin.from("ia_propuestas").delete().eq("reunion_id", reunion.id).eq("estado", "pendiente");

    if (acta.tareas.length > 0) {
      const { error } = await admin.from("ia_propuestas").insert(
        acta.tareas.map((t) => ({
          tenant_id: reunion.tenant_id,
          reunion_id: reunion.id,
          origen: "reunion",
          titulo: t.titulo,
          descripcion: t.descripcion,
          kaneo_project_id: t.proyecto_id,
          kaneo_user_id: t.responsable_id,
          responsable_mencionado: t.responsable_mencionado,
          fecha_limite: t.fecha_limite,
          prioridad: t.prioridad,
          cita: t.cita,
        }))
      );
      if (error) throw new Error(`No se guardaron las propuestas: ${error.message}`);
    }

    const { error } = await admin
      .from("ia_reuniones")
      .update({
        estado: "lista",
        // Las tareas viven en ia_propuestas; el acta guarda solo lo demás.
        acta: {
          resumen: acta.resumen,
          cliente: acta.cliente,
          decisiones: acta.decisiones,
          pendientes: acta.pendientes,
        },
        modelo: MODELO_REUNIONES,
        tokens_entrada: tokensEntrada,
        tokens_salida: tokensSalida,
        procesado_en: new Date().toISOString(),
      })
      .eq("id", reunion.id);
    if (error) throw new Error(`No se guardó el acta: ${error.message}`);
  } catch (err) {
    console.error("[reuniones] fallo procesando", reunion.id, err);
    await admin.from("ia_reuniones").update({ estado: "error", error: mensajeDeError(err) }).eq("id", reunion.id);
  }
}
