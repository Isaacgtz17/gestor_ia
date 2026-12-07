// Color de cada proyecto, para reconocer de un vistazo de quién es cada panel. Se guarda como
// `color` en la entrada del proyecto de config.json (campo extra). A los que no tienen se les
// reparte el menos usado, para que dos proyectos no compartan color mientras alcance la paleta.
import type { AppConfig, ProjectEntry } from "./config";

/**
 * Colores bien separados entre sí (no hay dos azules ni dos verdes parecidos), en un orden que
 * alterna fríos y cálidos para que los vecinos de la lista contrasten. Sin naranja: es el de la app.
 */
export const PROJECT_COLORS = [
  "#3b82f6", // azul
  "#facc15", // amarillo
  "#ec4899", // rosa
  "#22c55e", // verde
  "#a855f7", // morado
  "#22d3ee", // celeste
  "#ef4444", // rojo
  "#94a3b8", // gris
] as const;

const isPaletteColor = (color: unknown): color is string =>
  typeof color === "string" && (PROJECT_COLORS as readonly string[]).includes(color);

/** Color automático: depende solo de la ruta, así no cambia al reordenar la lista. */
export function autoColor(path: string): string {
  let hash = 0;
  for (const char of path.toLowerCase()) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return PROJECT_COLORS[hash % PROJECT_COLORS.length];
}

/** El color elegido a mano si es uno de la paleta; si no, el automático. */
export function projectColor(project: Pick<ProjectEntry, "path"> & { color?: unknown }): string {
  return isPaletteColor(project.color) ? project.color : autoColor(project.path);
}

/**
 * Da color a los proyectos que no tienen uno válido: a cada uno, el menos usado hasta ese
 * momento (en empate, el primero de la paleta). Devuelve `null` si no hubo nada que cambiar.
 */
export function assignColors(config: AppConfig): AppConfig | null {
  const used = new Map<string, number>(PROJECT_COLORS.map((color) => [color, 0]));
  for (const project of config.projects) {
    if (isPaletteColor(project.color)) used.set(project.color, (used.get(project.color) ?? 0) + 1);
  }
  let changed = false;
  const projects = config.projects.map((project) => {
    if (isPaletteColor(project.color)) return project;
    const color = PROJECT_COLORS.reduce((best, next) => ((used.get(next) ?? 0) < (used.get(best) ?? 0) ? next : best));
    used.set(color, (used.get(color) ?? 0) + 1);
    changed = true;
    return { ...project, color };
  });
  return changed ? { ...config, projects } : null;
}

/** Color de cada proyecto por su ruta, para quien solo conoce la ruta (los paneles). */
export function colorsByPath(projects: ProjectEntry[]): Record<string, string> {
  return Object.fromEntries(projects.map((p) => [p.path, projectColor(p)]));
}
