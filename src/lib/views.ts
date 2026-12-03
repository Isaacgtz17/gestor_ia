// Definición de las vistas globales y de las pestañas de proyecto.
import type { AppConfig } from "./config";

/** "settings" es una vista global, pero se abre desde el botón Ajustes y no aparece en la lista. */
export type GlobalViewId = "week" | "reports" | "settings";

export const GLOBAL_VIEWS: { id: GlobalViewId; label: string }[] = [
  { id: "week", label: "Mi semana" },
  { id: "reports", label: "Reportes" },
];

export type ProjectTabId =
  | "tasks"
  | "timeline"
  | "claude"
  | "git"
  | "notes"
  | "whiteboard";

export const PROJECT_TABS: { id: ProjectTabId; label: string }[] = [
  { id: "tasks", label: "Tareas" },
  // Plan (calendario de tareas e hitos) y horas trabajadas, juntos en una pestaña.
  { id: "timeline", label: "Tiempo" },
  { id: "claude", label: "Sesiones" },
  { id: "git", label: "Git" },
  { id: "notes", label: "Notas" },
  { id: "whiteboard", label: "Pizarrón" },
];

/** Qué se muestra en el área principal: una vista global o un proyecto. */
export type ActiveView =
  | { kind: "global"; id: GlobalViewId }
  | { kind: "project"; path: string; /** Pestaña con la que se abre (por defecto, Tareas). */ tab?: ProjectTabId };

// ---- Barra de pestañas personalizable (se guarda en config.json, campo `tabs`) ----

interface TabsConfig {
  order: string[];
  hidden: string[];
}

function tabsConfig(config: AppConfig): TabsConfig {
  const raw = (config.tabs ?? {}) as Partial<TabsConfig>;
  return {
    order: Array.isArray(raw.order) ? raw.order : [],
    hidden: Array.isArray(raw.hidden) ? raw.hidden : [],
  };
}

/** Todas las pestañas en el orden elegido por el usuario (las que no haya acomodado, al final). */
export function orderedTabs(config: AppConfig) {
  const { order } = tabsConfig(config);
  const position = (id: string) => (order.includes(id) ? order.indexOf(id) : order.length);
  return [...PROJECT_TABS].sort((a, b) => position(a.id) - position(b.id));
}

export function isTabHidden(config: AppConfig, id: ProjectTabId): boolean {
  return tabsConfig(config).hidden.includes(id);
}

/** Pestañas que se muestran en la barra, ya ordenadas. */
export function visibleTabs(config: AppConfig) {
  return orderedTabs(config).filter((tab) => !isTabHidden(config, tab.id));
}

/** Mueve una pestaña al lugar de otra (arrastrar y soltar en la barra). */
export function moveTab(config: AppConfig, from: string, to: string): AppConfig {
  const ids = orderedTabs(config).map((tab) => tab.id as string);
  const fromIndex = ids.indexOf(from);
  const toIndex = ids.indexOf(to);
  if (fromIndex < 0 || toIndex < 0 || fromIndex === toIndex) return config;
  ids.splice(toIndex, 0, ids.splice(fromIndex, 1)[0]);
  return { ...config, tabs: { ...tabsConfig(config), order: ids } };
}

/** Muestra u oculta una pestaña de la barra. */
export function setTabHidden(config: AppConfig, id: ProjectTabId, hidden: boolean): AppConfig {
  const current = tabsConfig(config);
  const rest = current.hidden.filter((other) => other !== id);
  return { ...config, tabs: { ...current, hidden: hidden ? [...rest, id] : rest } };
}
