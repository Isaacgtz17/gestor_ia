// Soltar archivos sobre una terminal escribe su ruta, como en la terminal de Windows. Tauri
// intercepta el arrastre (el navegador no da rutas reales) y avisa con las rutas y el punto
// donde se soltó; aquí se busca qué terminal hay debajo y se le pega el texto, sin Enter.
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { useEffect } from "react";
import { pasteInTerminal } from "./terminals";

/** Atributo que marca en la página el recuadro de cada terminal (ver `TerminalView`). */
export const TERMINAL_ATTR = "data-terminal-id";

/** Una ruta lista para la línea de comandos: entre comillas si tiene espacios o símbolos. */
export function quotePath(path: string): string {
  return /^[\w\-.:\\/]+$/.test(path) ? path : `"${path}"`;
}

/** Varias rutas separadas por espacio, con uno al final para seguir escribiendo. */
export function pathsToText(paths: string[]): string {
  // Sin saltos de línea ni comillas: un nombre raro no debe ejecutar nada ni romper el texto.
  const safe = paths.filter((path) => path && !/["\r\n\0]/.test(path));
  return safe.length === 0 ? "" : `${safe.map(quotePath).join(" ")} `;
}

/** Escucha los archivos soltados en la ventana y los escribe en la terminal de debajo. */
export function useFileDrop() {
  useEffect(() => {
    const stop = getCurrentWebview().onDragDropEvent((event) => {
      if (event.payload.type !== "drop") return;
      const text = pathsToText(event.payload.paths);
      if (!text) return;
      // El punto llega en píxeles físicos; la página mide en píxeles lógicos.
      const scale = window.devicePixelRatio || 1;
      const { x, y } = event.payload.position;
      const under = document.elementFromPoint(x / scale, y / scale);
      const id = under?.closest(`[${TERMINAL_ATTR}]`)?.getAttribute(TERMINAL_ATTR);
      // Como un pegado, no como teclas: así Claude Code trata la ruta de una imagen como adjunto.
      if (id) pasteInTerminal(id, text);
    });
    return () => {
      stop.then((off) => off()).catch(() => {});
    };
  }, []);
}
