import { KaneoHttpError, idSeguro } from "./errores";
// Cliente de solo lectura contra la API de Kaneo. Corre siempre en servidor
// (route handlers / server components) — la API key nunca debe llegar al navegador.
//
// Multi-tenant: cada cliente del SaaS tiene su propia instancia de Kaneo
// (mismo servidor físico, workspace/api key propios) -- por eso toda función
// de acá recibe un KaneoConfig como primer argumento en vez de leer
// KANEO_API_URL/KANEO_API_KEY de process.env. Quien llama resuelve ese
// config con getKaneoConfigForCurrentUser() (ver tenant-config.ts), nunca
// lo pasa un componente de cliente.

export type KaneoConfig = { apiUrl: string; apiKey: string };

export type KaneoProject = {
  id: string;
  workspaceId: string;
  slug: string;
  icon: string | null;
  name: string;
  description: string | null;
  createdAt: string;
  isPublic: boolean;
  archivedAt: string | null;
  lastTaskNumber: number;
};

export type KaneoTaskLabel = { id: string; name: string; color: string };

export type KaneoTask = {
  id: string;
  title: string;
  number: number;
  description: string | null;
  status: string;
  priority: "no-priority" | "low" | "medium" | "high" | "urgent";
  startDate: string | null;
  dueDate: string | null;
  createdAt: string;
  userId: string | null;
  assigneeName: string | null;
  assigneeId: string | null;
  projectId: string;
  isMilestone?: boolean;
  // Fork ASYGNUZ: "requirement" (Requisito de Negocio) se comporta como épica.
  issueType?: "task" | "story" | "bug" | "epic" | "requirement" | null;
};

async function kaneoFetch<T>(
  config: KaneoConfig,
  path: string,
  init?: { method?: "GET" | "POST" | "PUT" | "DELETE"; body?: unknown }
): Promise<T> {
  const res = await fetch(`${config.apiUrl}${path}`, {
    method: init?.method ?? "GET",
    headers: {
      Authorization: `Bearer ${config.apiKey}`,
      ...(init?.body ? { "Content-Type": "application/json" } : {}),
    },
    body: init?.body ? JSON.stringify(init.body) : undefined,
    // Los datos operativos cambian seguido; no cachear entre requests.
    cache: "no-store",
  });
  if (!res.ok) {
    const detalle = await res.text().catch(() => "");
    // El cuerpo de Kaneo solo va al log del servidor, no al navegador.
    console.error(`[kaneo] ${init?.method ?? "GET"} ${path} -> HTTP ${res.status}${detalle ? `: ${detalle.slice(0, 300)}` : ""}`);
    throw new KaneoHttpError(res.status, `Kaneo API -> HTTP ${res.status}`);
  }
  if (res.status === 204) return undefined as T;
  return res.json() as Promise<T>;
}

// Pronóstico de capacidad: lo calcula Kaneo (project-metrics/.../forecast); el
// dashboard solo lo lee, nunca lo recalcula ni escribe nada.
export type KaneoForecastEstado = "idle" | "ok" | "tight" | "overloaded" | "no-history";

export type KaneoForecastProyeccion = {
  closedInHistory: number;
  velocityPerWeek: number;
  capacity: number;
  upcoming: number;
  overdue: number;
  demand: number;
  utilization: number | null;
  status: KaneoForecastEstado;
  atRisk: number;
  confidence: "low" | "medium" | "high";
};

export type KaneoForecast = {
  windowDays: number;
  historyDays: number;
  team: KaneoForecastProyeccion;
  people: Array<
    KaneoForecastProyeccion & { userId: string; userName: string | null; userImage: string | null }
  >;
  unassigned: { upcoming: number; overdue: number };
  scheduleReliability: { onTimePercentage: number | null; averageDeviationDays: number | null };
};

export async function fetchForecast(
  config: KaneoConfig,
  workspaceId: string,
  days?: number
): Promise<KaneoForecast> {
  const qs = days ? `?days=${days}` : "";
  return kaneoFetch<KaneoForecast>(
    config,
    `/api/project-metrics/workspace/${idSeguro(workspaceId)}/forecast${qs}`
  );
}

export async function fetchProjects(config: KaneoConfig, workspaceId: string): Promise<KaneoProject[]> {
  return kaneoFetch<KaneoProject[]>(config, `/api/project?workspaceId=${idSeguro(workspaceId)}`);
}

// ASYGNUZ: desde 2026-09-01 volvimos a un solo workspace (antes había uno
// separado por frente, con su propio KANEO_WORKSPACE_ID_GROWTH/SOFTWARE).
// Ahora el frente se distingue por el nombre del proyecto: prefijo
// "[Growth] "/"[Software] " para los proyectos de cliente, o el nombre
// exacto de los proyectos internos de seguimiento de cada unidad. Lo que no
// matchea (p. ej. "Proyectos Asygnuz", el catch-all general) no pertenece a
// ningún frente y se excluye de los reportes por frente. Es una convención
// propia del tenant ASYGNUZ, no algo que otros clientes del SaaS necesiten.
export function frenteDeProyecto(nombre: string): "Growth" | "Software" | null {
  if (nombre.startsWith("[Growth] ") || nombre === "ASYGNUZ Growth") return "Growth";
  if (nombre.startsWith("[Software] ") || nombre === "ASYGNUZ Software") return "Software";
  return null;
}

export async function fetchProjectTasks(config: KaneoConfig, projectId: string): Promise<KaneoTask[]> {
  const resp = await kaneoFetch<{ data: { columns: { tasks: KaneoTask[] }[] } }>(
    config,
    `/api/task/tasks/${idSeguro(projectId)}`
  );
  return resp.data.columns.flatMap((c) => c.tasks);
}

export type KaneoTaskRelation = {
  id: string;
  sourceTaskId: string;
  targetTaskId: string;
  relationType: "subtask" | "blocks" | "related";
};

// No hay endpoint masivo de relaciones: se consulta tarea por tarea.
export async function fetchTaskRelations(config: KaneoConfig, taskId: string): Promise<KaneoTaskRelation[]> {
  try {
    return await kaneoFetch<KaneoTaskRelation[]>(config, `/api/task-relation/${idSeguro(taskId)}`);
  } catch {
    return [];
  }
}

// Fork ASYGNUZ: GET /api/task/requirements?workspaceId= — todos los
// Requisitos de Negocio del workspace con su spec y el avance de historias
// ya calculado. Reemplaza el recorrido tablero-por-tablero + getTask por
// requisito.
export type KaneoRequirement = {
  id: string;
  number: number | null;
  title: string;
  status: string;
  priority: KaneoTask["priority"];
  startDate: string | null;
  dueDate: string | null;
  createdAt: string;
  spec: {
    context?: string;
    traceabilityStatus?: string;
    plannedPct?: number;
    implementationPhase?: string;
    platform?: string;
    changeType?: string;
  } | null;
  projectId: string;
  projectName: string;
  projectSlug: string;
  totalStories: number;
  doneStories: number;
  executedPct: number | null;
  stories: {
    id: string;
    number: number | null;
    title: string;
    status: string;
    done: boolean;
  }[];
};

export async function fetchWorkspaceRequirements(
  config: KaneoConfig,
  workspaceId: string
): Promise<KaneoRequirement[]> {
  return kaneoFetch<KaneoRequirement[]>(
    config,
    `/api/task/requirements?workspaceId=${idSeguro(workspaceId)}`
  );
}

export type KaneoWorkspaceMember = {
  id: string;
  name: string;
  email: string;
  image: string | null;
  role: string;
};

export async function fetchWorkspaceMembers(
  config: KaneoConfig,
  workspaceId: string
): Promise<KaneoWorkspaceMember[]> {
  return kaneoFetch<KaneoWorkspaceMember[]>(config, `/api/workspace/${idSeguro(workspaceId)}/members`);
}

// Los siguientes 3 usan el endpoint /api/project-member del fork
// (Asygnuz-hq/kaneo, PR #1) — en producción desde 2026-08-14.
export type KaneoProjectMember = {
  id: string;
  userId: string;
  name: string;
  email: string;
  createdAt: string;
};

export async function fetchProjectMembers(
  config: KaneoConfig,
  projectId: string
): Promise<KaneoProjectMember[]> {
  return kaneoFetch<KaneoProjectMember[]>(config, `/api/project-member/${idSeguro(projectId)}`);
}

export async function addProjectMember(config: KaneoConfig, projectId: string, userId: string): Promise<void> {
  await kaneoFetch(config, `/api/project-member/${idSeguro(projectId)}`, { method: "POST", body: { userId } });
}

export async function removeProjectMember(
  config: KaneoConfig,
  projectId: string,
  userId: string
): Promise<void> {
  await kaneoFetch(config, `/api/project-member/${idSeguro(projectId)}/${idSeguro(userId)}`, { method: "DELETE" });
}

// Escritura de tareas -- la llave de Kaneo que usa este cliente está acotada
// a task:[read,create,update] (ver apps/api/src/user/controllers en el fork),
// nunca puede hacer más que eso aunque el resto de la cuenta tenga más acceso.

export async function createTask(
  config: KaneoConfig,
  projectId: string,
  input: {
    title: string;
    description?: string;
    status: string;
    priority?: string;
    // userId = responsable (id de usuario de Kaneo).
    userId?: string;
    // ISO; Kaneo la parsea con new Date().
    dueDate?: string;
  }
): Promise<KaneoTask> {
  return kaneoFetch<KaneoTask>(config, `/api/task/${idSeguro(projectId)}`, {
    method: "POST",
    body: {
      title: input.title,
      description: input.description ?? "",
      status: input.status,
      priority: input.priority ?? "no-priority",
      ...(input.userId ? { userId: input.userId } : {}),
      ...(input.dueDate ? { dueDate: input.dueDate } : {}),
    },
  });
}

export async function updateTaskStatus(config: KaneoConfig, taskId: string, status: string): Promise<KaneoTask> {
  return kaneoFetch<KaneoTask>(config, `/api/task/status/${idSeguro(taskId)}`, {
    method: "PUT",
    body: { status },
  });
}

export async function getTask(config: KaneoConfig, taskId: string): Promise<KaneoTask> {
  return kaneoFetch<KaneoTask>(config, `/api/task/${idSeguro(taskId)}`);
}

export async function updateTaskTitle(config: KaneoConfig, taskId: string, title: string): Promise<KaneoTask> {
  return kaneoFetch<KaneoTask>(config, `/api/task/title/${idSeguro(taskId)}`, { method: "PUT", body: { title } });
}

export async function updateTaskDescription(
  config: KaneoConfig,
  taskId: string,
  description: string
): Promise<KaneoTask> {
  return kaneoFetch<KaneoTask>(config, `/api/task/description/${idSeguro(taskId)}`, {
    method: "PUT",
    body: { description },
  });
}

export async function updateTaskPriority(
  config: KaneoConfig,
  taskId: string,
  priority: KaneoTask["priority"]
): Promise<KaneoTask> {
  return kaneoFetch<KaneoTask>(config, `/api/task/priority/${idSeguro(taskId)}`, {
    method: "PUT",
    body: { priority },
  });
}

export type KaneoComment = {
  id: string;
  taskId: string;
  userId: string;
  content: string;
  createdAt: string;
  updatedAt: string;
  user: { name: string; image: string | null };
};

// GET /api/comment/{taskId} no exige task:update (solo membresía del
// workspace), pero crear sí -- ambas ya cubiertas por la llave acotada.
export async function getTaskComments(config: KaneoConfig, taskId: string): Promise<KaneoComment[]> {
  return kaneoFetch<KaneoComment[]>(config, `/api/comment/${idSeguro(taskId)}`);
}

export async function createTaskComment(config: KaneoConfig, taskId: string, content: string): Promise<void> {
  await kaneoFetch(config, `/api/comment/${idSeguro(taskId)}`, { method: "POST", body: { content } });
}

// /api/task/{id} (getTask) no trae labels -- solo el tablero las embebe.
export async function getTaskLabels(config: KaneoConfig, taskId: string): Promise<KaneoTaskLabel[]> {
  return kaneoFetch<KaneoTaskLabel[]>(config, `/api/label/task/${idSeguro(taskId)}`);
}
