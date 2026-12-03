import { invoke } from "@tauri-apps/api/core";

export type TaskStatus = "pendiente" | "en_curso" | "bloqueada" | "hecha";
export type TaskPriority = "baja" | "media" | "alta";

/** Tarea: frontmatter de `.planner/tareas/*.md` + descripción (cuerpo) + nombre de archivo. */
export interface Task {
  id: string;
  titulo: string;
  estado: string;
  prioridad: string;
  inicio: string | null;
  fin: string | null;
  depende_de: string[];
  hito: string | null;
  etiquetas: string[];
  conversaciones: string[];
  creada: string | null;
  completada: string | null;
  descripcion: string;
  /** Vacío mientras la tarea no se haya guardado. */
  archivo: string;
  // Campos desconocidos del frontmatter se conservan al guardar.
  [extra: string]: unknown;
}

export interface TaskList {
  tasks: Task[];
  errors: { archivo: string; error: string }[];
}

export const STATUSES: { id: TaskStatus; label: string }[] = [
  { id: "pendiente", label: "Pendiente" },
  { id: "en_curso", label: "En curso" },
  { id: "bloqueada", label: "Bloqueada" },
  { id: "hecha", label: "Hecha" },
];

export const PRIORITIES: { id: TaskPriority; label: string }[] = [
  { id: "alta", label: "Alta" },
  { id: "media", label: "Media" },
  { id: "baja", label: "Baja" },
];

const PRIORITY_ORDER: Record<string, number> = { alta: 0, media: 1, baja: 2 };

/** Columna del Kanban de una tarea. Un estado desconocido se muestra como pendiente. */
export function statusOf(task: Task): TaskStatus {
  return STATUSES.some((s) => s.id === task.estado) ? (task.estado as TaskStatus) : "pendiente";
}

/** Orden dentro de una columna: prioridad (alta primero) y luego id. */
export function compareTasks(a: Task, b: Task): number {
  const byPriority = (PRIORITY_ORDER[a.prioridad] ?? 1) - (PRIORITY_ORDER[b.prioridad] ?? 1);
  return byPriority !== 0 ? byPriority : a.id.localeCompare(b.id, undefined, { numeric: true });
}

/** Fecha local como YYYY-MM-DD. */
export function toIsoDate(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** Fecha local de hoy como YYYY-MM-DD. */
export function todayIso(): string {
  return toIsoDate(new Date());
}

/** Hoy más (o menos) cierta cantidad de días, como YYYY-MM-DD. */
export function isoDaysFromToday(days: number): string {
  const date = new Date();
  date.setDate(date.getDate() + days);
  return toIsoDate(date);
}

/** Tarea sin terminar cuya fecha de fin ya pasó. */
export function isOverdue(task: Task): boolean {
  return !!task.fin && task.estado !== "hecha" && task.fin < todayIso();
}

export function emptyTask(): Task {
  return {
    id: "",
    titulo: "",
    estado: "pendiente",
    prioridad: "media",
    inicio: null,
    fin: null,
    depende_de: [],
    hito: null,
    etiquetas: [],
    conversaciones: [],
    creada: null,
    completada: null,
    descripcion: "",
    archivo: "",
  };
}

export function listTasks(projectPath: string): Promise<TaskList> {
  return invoke("list_tasks", { projectPath });
}

/** Crea o actualiza una tarea; devuelve cómo quedó guardada (con id y archivo). */
export function saveTask(projectPath: string, task: Task): Promise<Task> {
  return invoke("save_task", { projectPath, task });
}

export function deleteTask(projectPath: string, archivo: string): Promise<void> {
  return invoke("delete_task", { projectPath, archivo });
}
