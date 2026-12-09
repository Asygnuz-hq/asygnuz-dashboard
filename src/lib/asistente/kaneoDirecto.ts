import { fetchForecast, fetchProjects, fetchProjectTasks } from "@/lib/kaneo/client";
import { getKaneoConfigForTenant } from "@/lib/kaneo/tenant-config";
import { createAdminClient } from "@/lib/supabase/admin";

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

// incluirProyecto: para un grupo con enfoque o con proyectos elegidos, solo
// se consultan esos (y se ahorran llamadas a Kaneo).
export async function tareasAbiertasDe(
  tenantId: string,
  kaneoUserId: string,
  incluirProyecto: (p: { id: string; nombre: string }) => boolean = () => true
): Promise<TareaAbierta[]> {
  const { config, workspaceId } = await getKaneoConfigForTenant(tenantId);
  const proyectos = (await fetchProjects(config, workspaceId)).filter(
    (p) => !p.archivedAt && incluirProyecto({ id: p.id, nombre: p.name })
  );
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

// Proyectos de Kaneo conectados al portal de un cliente (los mismos que
// muestra su portal en "Avance").
export async function proyectosDelPortal(tenantClienteId: string | null): Promise<string[]> {
  if (!tenantClienteId) return [];
  const { data } = await createAdminClient()
    .from("portal_kaneo_proyectos")
    .select("kaneo_project_id")
    .eq("tenant_id", tenantClienteId);
  return (data ?? []).map((f) => f.kaneo_project_id as string);
}

// Al revés: los clientes (portales) y sus cuentas de Meta conectados a unos
// proyectos de Kaneo. Para que un grupo de un solo cliente vea su parrilla y
// su pauta, y no las de los demás. Si algo falla, vacío: no ve nada.
export async function clientesDeProyectos(
  kaneoProyectoIds: string[]
): Promise<{ tenantIds: string[]; metaConexionIds: string[] }> {
  if (!kaneoProyectoIds.length) return { tenantIds: [], metaConexionIds: [] };
  const admin = createAdminClient();
  const { data } = await admin.from("portal_kaneo_proyectos").select("tenant_id").in("kaneo_project_id", kaneoProyectoIds);
  const tenantIds = [...new Set((data ?? []).map((f) => f.tenant_id as string))];
  if (!tenantIds.length) return { tenantIds, metaConexionIds: [] };
  const { data: metas } = await admin.from("portal_meta_conexiones").select("conexion_id").in("tenant_id", tenantIds);
  return { tenantIds, metaConexionIds: [...new Set((metas ?? []).map((m) => m.conexion_id as string))] };
}

type TareaCliente = { titulo: string; fecha_limite: string | null; proyecto: string };

const estadoCliente = (status: string) =>
  status === "done" ? "hecha" : status === "in-progress" ? "en curso" : status === "in-review" ? "en revisión" : "por hacer";

// Avance para contarle al cliente: conteos, atrasadas, en curso y próximas.
// Nunca dice quién tiene cada tarea: eso es interno.
export async function avanceDeProyectos(tenantId: string, ids: string[]) {
  const { config, workspaceId } = await getKaneoConfigForTenant(tenantId);
  const proyectos = (await fetchProjects(config, workspaceId)).filter((p) => ids.includes(p.id));
  const tareas = (
    await Promise.all(
      proyectos.map(async (p) =>
        (await fetchProjectTasks(config, p.id).catch(() => [])).map((t) => ({
          titulo: t.title,
          estado: estadoCliente(t.status),
          fecha_limite: t.dueDate?.slice(0, 10) ?? null,
          proyecto: p.name.replace(/^\[(Growth|Software)\]\s*/, ""),
        }))
      )
    )
  ).flat();

  const hoy = new Date(Date.now() - 5 * 3600_000).toISOString().slice(0, 10);
  const en14 = new Date(Date.now() - 5 * 3600_000 + 14 * 86400_000).toISOString().slice(0, 10);
  const abiertas = tareas.filter((t) => t.estado !== "hecha");
  const porFecha = (a: TareaCliente, b: TareaCliente) => (a.fecha_limite ?? "9999").localeCompare(b.fecha_limite ?? "9999");
  const sinEstado = ({ titulo, fecha_limite, proyecto }: TareaCliente) => ({ titulo, fecha_limite, proyecto });
  const hechas = tareas.length - abiertas.length;

  return {
    proyectos: proyectos.map((p) => p.name.replace(/^\[(Growth|Software)\]\s*/, "")),
    total: tareas.length,
    hechas,
    porcentaje_avance: tareas.length ? Math.round((hechas / tareas.length) * 100) : 0,
    en_curso: abiertas.filter((t) => t.estado === "en curso").slice(0, 15).map(sinEstado),
    en_revision: abiertas.filter((t) => t.estado === "en revisión").slice(0, 15).map(sinEstado),
    // Nombre suave a propósito: el modelo tiende a repetir la palabra que recibe.
    en_ajuste_de_fecha: abiertas.filter((t) => t.fecha_limite && t.fecha_limite < hoy).sort(porFecha).slice(0, 15).map(sinEstado),
    proximas_14_dias: abiertas
      .filter((t) => t.fecha_limite && t.fecha_limite >= hoy && t.fecha_limite <= en14)
      .sort(porFecha)
      .slice(0, 15)
      .map(sinEstado),
    por_hacer_sin_fecha: abiertas.filter((t) => !t.fecha_limite && t.estado === "por hacer").length,
  };
}
