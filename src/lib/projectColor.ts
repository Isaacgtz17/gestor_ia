// Color de cada proyecto, para reconocer de un vistazo de quién es cada panel. Sale solo de
// la ruta (siempre el mismo para el mismo proyecto) y se puede cambiar a mano: se guarda como
// `color` en la entrada del proyecto de config.json (campo extra).
import type { ProjectEntry } from "./config";

/** Colores que se distinguen entre sí en tema claro y oscuro. Sin naranja: es el de la app. */
export const PROJECT_COLORS = [
  "#38bdf8", // azul cielo
  "#34d399", // verde
  "#a78bfa", // violeta
  "#f472b6", // rosa
  "#facc15", // amarillo
  "#2dd4bf", // turquesa
  "#f87171", // rojo
  "#a3e635", // lima
  "#818cf8", // índigo
] as const;

/** Color automático: depende solo de la ruta, así no cambia al reordenar la lista. */
export function autoColor(path: string): string {
  let hash = 0;
  for (const char of path.toLowerCase()) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return PROJECT_COLORS[hash % PROJECT_COLORS.length];
}

/** El color elegido a mano si es uno de la paleta; si no, el automático. */
export function projectColor(project: Pick<ProjectEntry, "path"> & { color?: unknown }): string {
  const chosen = project.color;
  return typeof chosen === "string" && (PROJECT_COLORS as readonly string[]).includes(chosen)
    ? chosen
    : autoColor(project.path);
}

/** Color de cada proyecto por su ruta, para quien solo conoce la ruta (los paneles). */
export function colorsByPath(projects: ProjectEntry[]): Record<string, string> {
  return Object.fromEntries(projects.map((p) => [p.path, projectColor(p)]));
}
