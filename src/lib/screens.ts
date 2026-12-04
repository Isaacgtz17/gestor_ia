// Lo que había en pantalla en cada terminal PowerShell, para volver a mostrarlo al reabrir la app.
// El proceso no sobrevive al cierre: solo se recupera el texto, y PowerShell empieza debajo.
// Es estado de la interfaz, como los escritorios: va en el almacenamiento de la ventana.

const PREFIX = "brakt.screen.";

/** Renglones de historial que se guardan por terminal (más pesaría demasiado). */
export const SCREEN_LINES = 1000;

/** Tope por terminal, en caracteres. Una pantalla más grande que esto no se guarda. */
const MAX_CHARS = 400_000;

/** Solo los paneles del escritorio se recuerdan; la terminal de la pestaña Git no. */
export function remembersScreen(paneId: string): boolean {
  return paneId.startsWith("pane-");
}

export function saveScreen(paneId: string, content: string) {
  try {
    if (content.length > MAX_CHARS) localStorage.removeItem(PREFIX + paneId);
    else localStorage.setItem(PREFIX + paneId, content);
  } catch {
    // Almacenamiento lleno o no disponible: esta terminal no se recuerda.
  }
}

export function loadScreen(paneId: string): string | null {
  try {
    return localStorage.getItem(PREFIX + paneId) || null;
  } catch {
    return null;
  }
}

export function dropScreen(paneId: string) {
  try {
    localStorage.removeItem(PREFIX + paneId);
  } catch {
    // Nada que borrar.
  }
}

/** Borra las pantallas de paneles que ya no existen. */
export function pruneScreens(paneIds: string[]) {
  try {
    const keep = new Set(paneIds.map((id) => PREFIX + id));
    const stale: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key?.startsWith(PREFIX) && !keep.has(key)) stale.push(key);
    }
    stale.forEach((key) => localStorage.removeItem(key));
  } catch {
    // Sin almacenamiento no hay nada que limpiar.
  }
}
