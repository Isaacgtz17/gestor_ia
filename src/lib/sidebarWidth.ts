/** Ancho de la barra lateral, ajustable arrastrando su borde (se recuerda en esta ventana). */

export const SIDEBAR_DEFAULT = 240;
export const SIDEBAR_MIN = 150;
export const SIDEBAR_MAX = 480;

const WIDTH_KEY = "brakt.sidebarWidth";

/** Deja el ancho dentro de los límites; un valor que no es número vuelve al de fábrica. */
export function clampSidebarWidth(width: unknown): number {
  if (typeof width !== "number" || !Number.isFinite(width)) return SIDEBAR_DEFAULT;
  return Math.round(Math.min(SIDEBAR_MAX, Math.max(SIDEBAR_MIN, width)));
}

export function loadSidebarWidth(): number {
  try {
    const saved = localStorage.getItem(WIDTH_KEY);
    return saved === null ? SIDEBAR_DEFAULT : clampSidebarWidth(Number(saved));
  } catch {
    return SIDEBAR_DEFAULT;
  }
}

const HIDDEN_KEY = "brakt.sidebarHidden";

/** ¿La barra quedó escondida (Alt+B) la última vez? */
export function loadSidebarHidden(): boolean {
  try {
    return localStorage.getItem(HIDDEN_KEY) === "1";
  } catch {
    return false;
  }
}

export function saveSidebarHidden(hidden: boolean) {
  try {
    localStorage.setItem(HIDDEN_KEY, hidden ? "1" : "0");
  } catch {
    // Sin espacio: dura solo hasta cerrar la app.
  }
}

export function saveSidebarWidth(width: number) {
  try {
    localStorage.setItem(WIDTH_KEY, String(clampSidebarWidth(width)));
  } catch {
    // Sin espacio: el ancho dura solo hasta cerrar la app.
  }
}
