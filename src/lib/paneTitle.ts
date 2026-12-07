/**
 * Nombre corto de un panel para mostrarlo donde el proyecto ya se sabe (su escritorio, su
 * renglón en la barra lateral): "Claude Gestor_ia 2" queda en "Claude 2". Un nombre puesto a
 * mano no se toca.
 */
export function shortTitle(title: string, projectName: string | null | undefined): string {
  if (!projectName) return title;
  for (const prefix of ["Claude", "PS"]) {
    const full = `${prefix} ${projectName}`;
    if (title === full) return prefix;
    if (title.startsWith(`${full} `)) return `${prefix}${title.slice(full.length)}`;
  }
  return title;
}

const COLLAPSED_KEY = "brakt.collapsed";

/** Proyectos con sus paneles plegados en la barra lateral (se recuerda en esta ventana). */
export function loadCollapsed(): string[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(COLLAPSED_KEY) ?? "[]");
    return Array.isArray(saved) ? saved.filter((p): p is string => typeof p === "string") : [];
  } catch {
    return [];
  }
}

export function saveCollapsed(paths: string[]) {
  try {
    localStorage.setItem(COLLAPSED_KEY, JSON.stringify(paths));
  } catch {
    // Sin espacio: el plegado dura solo hasta cerrar la app.
  }
}
