import { fetchForecast, fetchProjects, fetchProjectTasks } from "@/lib/kaneo/client";
import { getKaneoConfigForTenant } from "@/lib/kaneo/tenant-config";

// Consultas a Kaneo que no necesitan IA. Las usa la herramienta del asistente
// y también los atajos de WhatsApp, que responden sin llamar a Claude.

export type TareaAbierta = {
  proyecto: string;
  numero: number;
  titulo: string;
  estado: string;
  prioridad: string;
  fecha_limite: string | null;
};

export async function tareasAbiertasDe(tenantId: string, kaneoUserId: string): Promise<TareaAbierta[]> {
  const { config, workspaceId } = await getKaneoConfigForTenant(tenantId);
  const proyectos = (await fetchProjects(config, workspaceId)).filter((p) => !p.archivedAt);
  const porProyecto = await Promise.all(
    proyectos.map(async (p) =>
      (await fetchProjectTasks(config, p.id).catch(() => []))
        .filter((t) => t.assigneeId === kaneoUserId && t.status !== "done")
        .map((t) => ({
          proyecto: p.name,
          numero: t.number,
          titulo: t.title,
          estado: t.status,
          prioridad: t.priority,
          fecha_limite: t.dueDate?.slice(0, 10) ?? null,
        }))
    )
  );
  return porProyecto.flat().sort((a, b) => (a.fecha_limite ?? "9999").localeCompare(b.fecha_limite ?? "9999"));
}

export async function cargaDelEquipo(tenantId: string, dias?: number) {
  const { config, workspaceId } = await getKaneoConfigForTenant(tenantId);
  return fetchForecast(config, workspaceId, dias);
}
