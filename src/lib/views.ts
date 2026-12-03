// Definición de las vistas globales y de las pestañas de proyecto.

/** "settings" es una vista global, pero se abre desde el botón Ajustes y no aparece en la lista. */
export type GlobalViewId = "week" | "progress" | "reports" | "settings";

export const GLOBAL_VIEWS: { id: GlobalViewId; label: string; stage: number }[] = [
  { id: "week", label: "Mi semana", stage: 5 },
  { id: "progress", label: "Panel de progreso", stage: 2 },
  { id: "reports", label: "Reportes globales", stage: 6 },
];

export type ProjectTabId =
  | "tasks"
  | "timeline"
  | "claude"
  | "notes"
  | "diagrams"
  | "whiteboard"
  | "time"
  | "reports";

export const PROJECT_TABS: { id: ProjectTabId; label: string; stage: number }[] = [
  { id: "tasks", label: "Tareas", stage: 1 },
  { id: "timeline", label: "Timeline", stage: 2 },
  { id: "claude", label: "Claude", stage: 3 },
  { id: "notes", label: "Notas", stage: 4 },
  { id: "diagrams", label: "Diagramas", stage: 4 },
  { id: "whiteboard", label: "Pizarrón", stage: 4 },
  { id: "time", label: "Tiempo", stage: 5 },
  { id: "reports", label: "Reportes", stage: 6 },
];

/** Qué se muestra en el área principal: una vista global o un proyecto. */
export type ActiveView =
  | { kind: "global"; id: GlobalViewId }
  | { kind: "project"; path: string; /** Pestaña con la que se abre (por defecto, Tareas). */ tab?: ProjectTabId };
