// Color de cada proyecto, para reconocer de un vistazo de quién es cada panel. Se guarda como
// `color` en la entrada del proyecto de config.json (campo extra). Nunca hay dos proyectos con
// el mismo: los primeros salen de una paleta elegida a mano y, cuando se acaba, se generan más.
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

function hslToHex(hue: number, saturation: number, lightness: number): string {
  const s = saturation / 100;
  const l = lightness / 100;
  const a = s * Math.min(l, 1 - l);
  const channel = (n: number) => {
    const k = (n + hue / 30) % 12;
    const value = l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    return Math.round(value * 255)
      .toString(16)
      .padStart(2, "0");
  };
  return `#${channel(0)}${channel(8)}${channel(4)}`;
}

/**
 * El color número `index` de una lista sin fin: primero la paleta y después tonos generados.
 * Cada tono nuevo cae lejos de los anteriores (ángulo áureo) y alterna claro y oscuro.
 */
export function colorAt(index: number): string {
  if (index < PROJECT_COLORS.length) return PROJECT_COLORS[index];
  const extra = index - PROJECT_COLORS.length;
  return hslToHex((25 + extra * 137.508) % 360, 70, [62, 45, 75][extra % 3]);
}

const isColor = (color: unknown): color is string => typeof color === "string" && /^#[0-9a-f]{6}$/.test(color);

/** Color de reserva para una ruta que no está en la lista de proyectos. */
export function autoColor(path: string): string {
  let hash = 0;
  for (const char of path.toLowerCase()) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return PROJECT_COLORS[hash % PROJECT_COLORS.length];
}

/** El color guardado del proyecto; si aún no tiene, uno de reserva. */
export function projectColor(project: Pick<ProjectEntry, "path"> & { color?: unknown }): string {
  return isColor(project.color) ? project.color : autoColor(project.path);
}

/** Los primeros `count` colores de la lista que no están en `taken`. */
function firstFree(taken: Set<string>, count: number): string[] {
  const free: string[] = [];
  for (let index = 0; free.length < count; index++) {
    const color = colorAt(index);
    if (!taken.has(color)) free.push(color);
  }
  return free;
}

/**
 * Deja a cada proyecto con un color que nadie más tiene. El que ya tiene uno propio lo conserva;
 * al que le falta, o lo comparte con uno anterior de la lista, se le da el primero libre.
 * Devuelve `null` si no hubo nada que cambiar.
 */
export function assignColors(config: AppConfig): AppConfig | null {
  // Primero se apartan los colores que se quedan, para no dárselos a otro por adelantado.
  const taken = new Set<string>();
  const keeps = config.projects.map((project) => {
    if (!isColor(project.color) || taken.has(project.color)) return false;
    taken.add(project.color);
    return true;
  });
  if (keeps.every(Boolean)) return null;
  const projects = config.projects.map((project, index) => {
    if (keeps[index]) return project;
    const [color] = firstFree(taken, 1);
    taken.add(color);
    return { ...project, color };
  });
  return { ...config, projects };
}

/**
 * Colores entre los que puede elegir un proyecto: el suyo y los primeros que no usa ningún otro
 * (así, al cambiarlo a mano, tampoco se repite).
 */
export function colorChoices(projects: ProjectEntry[], path: string, count = 12): string[] {
  const own = projects.find((p) => p.path === path);
  const taken = new Set(projects.filter((p) => p.path !== path && isColor(p.color)).map((p) => p.color as string));
  const free = firstFree(taken, count);
  const current = own && isColor(own.color) ? own.color : null;
  return current && !free.includes(current) ? [current, ...free.slice(0, count - 1)] : free;
}

/** Color de cada proyecto por su ruta, para quien solo conoce la ruta (los paneles). */
export function colorsByPath(projects: ProjectEntry[]): Record<string, string> {
  return Object.fromEntries(projects.map((p) => [p.path, projectColor(p)]));
}
