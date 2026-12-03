// Aviso de commits nuevos en el remoto ("alguien subió cambios"): cada cierto tiempo se
// consulta el remoto de cada proyecto visible y se cuenta cuánto falta por traer.
import { invoke } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";

/** Cada cuánto se consulta el remoto de todos los proyectos. */
const EVERY_MS = 10 * 60 * 1000;
/** Lo emite la pestaña Git tras un comando (p. ej. un pull) para volver a contar ese proyecto. */
export const GIT_CHANGED = "brakt-git-changed";
/** Se emite cuando cambia la cuenta de un proyecto, para que la pestaña Git se vuelva a leer. */
export const GIT_REMOTE = "brakt-git-remote";

/**
 * Hace `git fetch` (no toca tus archivos) y devuelve cuántos commits del remoto faltan por
 * traer; `null` si el proyecto no usa git, no tiene remoto o no hubo red.
 */
function checkRemote(projectPath: string): Promise<number | null> {
  return invoke("git_check_remote", { projectPath });
}

/** Commits por traer de cada proyecto (solo los que tienen alguno). */
export function useRemoteNews(projectPaths: string[]): Record<string, number> {
  const [news, setNews] = useState<Record<string, number>>({});
  // La lista se compara por contenido: el arreglo es nuevo en cada render.
  const key = projectPaths.join("\n");

  useEffect(() => {
    const paths = key ? key.split("\n") : [];
    let stopped = false;
    let running = false;

    const check = async (path: string) => {
      const count = (await checkRemote(path).catch(() => null)) ?? 0;
      if (stopped) return;
      setNews((current) => {
        if ((current[path] ?? 0) === count) return current;
        window.dispatchEvent(new CustomEvent(GIT_REMOTE, { detail: path }));
        const next = { ...current };
        if (count > 0) next[path] = count;
        else delete next[path];
        return next;
      });
    };
    // De uno en uno, para no lanzar muchas conexiones a la vez.
    const checkAll = async () => {
      if (running) return;
      running = true;
      for (const path of paths) {
        if (stopped) break;
        await check(path);
      }
      running = false;
    };

    const first = window.setTimeout(checkAll, 8000);
    const timer = window.setInterval(checkAll, EVERY_MS);
    const onChanged = (event: Event) => {
      const path = (event as CustomEvent<string>).detail;
      if (paths.includes(path)) check(path);
    };
    window.addEventListener(GIT_CHANGED, onChanged);
    return () => {
      stopped = true;
      window.clearTimeout(first);
      window.clearInterval(timer);
      window.removeEventListener(GIT_CHANGED, onChanged);
    };
  }, [key]);

  return news;
}
