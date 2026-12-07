// Aviso de versión nueva: una vez al día se le pregunta a GitHub cuál es la última versión
// publicada. Solo avisa; la app no descarga ni instala nada por su cuenta.
import { useEffect, useState } from "react";

declare const __APP_VERSION__: string;

/** Versión de esta app (la de package.json al compilar). */
export const APP_VERSION: string = __APP_VERSION__;

const LATEST_URL = "https://api.github.com/repos/Isaacgtz17/gestor_ia/releases/latest";
const RELEASES_PAGE = "https://github.com/Isaacgtz17/gestor_ia/releases/";
const EVERY_MS = 24 * 60 * 60 * 1000;

export interface NewVersion {
  version: string;
  url: string;
}

/** "v0.1.10" → [0, 1, 10]; `null` si no tiene esa forma. */
function parseVersion(text: string): number[] | null {
  const match = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(text.trim());
  return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : null;
}

/** ¿`latest` es una versión más nueva que `current`? Ante la duda, no. */
export function isNewer(latest: string, current: string): boolean {
  const a = parseVersion(latest);
  const b = parseVersion(current);
  if (!a || !b) return false;
  for (let i = 0; i < 3; i++) {
    if (a[i] !== b[i]) return a[i] > b[i];
  }
  return false;
}

/** Saca de la respuesta de GitHub la versión nueva, si la hay y su enlace es de fiar. */
export function pickNewVersion(release: unknown, current: string): NewVersion | null {
  if (!release || typeof release !== "object") return null;
  const { tag_name: tag, html_url: url } = release as { tag_name?: unknown; html_url?: unknown };
  if (typeof tag !== "string" || !isNewer(tag, current)) return null;
  return {
    version: tag.trim().replace(/^v/, ""),
    // Solo se abre la página de versiones de este repositorio, nunca otra dirección.
    url: typeof url === "string" && url.startsWith(RELEASES_PAGE) ? url : RELEASES_PAGE,
  };
}

/** Versión nueva disponible, o `null`. Con `enabled` apagado no se consulta nada. */
export function useNewVersion(enabled: boolean): NewVersion | null {
  const [found, setFound] = useState<NewVersion | null>(null);

  useEffect(() => {
    if (!enabled) {
      setFound(null);
      return;
    }
    let stopped = false;
    const check = async () => {
      try {
        const response = await fetch(LATEST_URL, { headers: { Accept: "application/vnd.github+json" } });
        if (!response.ok) return;
        const next = pickNewVersion(await response.json(), APP_VERSION);
        if (!stopped) setFound(next);
      } catch {
        // Sin red: se vuelve a intentar en la siguiente vuelta.
      }
    };
    const first = window.setTimeout(check, 15000);
    const timer = window.setInterval(check, EVERY_MS);
    return () => {
      stopped = true;
      window.clearTimeout(first);
      window.clearInterval(timer);
    };
  }, [enabled]);

  return found;
}
