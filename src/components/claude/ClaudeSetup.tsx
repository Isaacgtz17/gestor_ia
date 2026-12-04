import { useCallback, useEffect, useState } from "react";
import {
  claudeMdStatus,
  configureClaudeMd,
  hooksStatus,
  uninstallHooks,
} from "../../lib/extras";
import { button } from "../../lib/ui";

/**
 * Integración opcional del proyecto con Claude Code:
 * - sección de Planner en CLAUDE.md (para que Claude sepa manejar `.planner/`), y
 * - quitar los avisos (hooks) instalados por versiones anteriores, que ya no hacen falta.
 */
export default function ClaudeSetup({ projectPath }: { projectPath: string }) {
  const [hasSection, setHasSection] = useState(false);
  const [hasHooks, setHasHooks] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      setHasSection(await claudeMdStatus(projectPath));
      setHasHooks(await hooksStatus(projectPath));
    } catch (e) {
      setError(String(e));
    }
  }, [projectPath]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  async function run(action: () => Promise<void>, done: string) {
    setError(null);
    try {
      await action();
      setMessage(done);
      await refresh();
    } catch (e) {
      setError(String(e));
    }
  }

  // Lo normal es que no haya nada que hacer: CLAUDE.md se configura al inicializar el proyecto.
  if (hasSection && !hasHooks && !message && !error) return null;

  return (
    <div className="flex flex-wrap items-center gap-2 border border-stone-300 px-2 py-1.5 text-xs dark:border-stone-700">
      <button
        className={button}
        title="Agrega al CLAUDE.md del proyecto una sección (entre marcadores planner:start y planner:end) corta que le dice a Claude dónde están tus tareas y que no las toque si no se lo pides (se cambia en Ajustes). No borra nada de lo que ya tengas."
        onClick={() =>
          run(
            () => configureClaudeMd(projectPath),
            hasSection ? "Sección de CLAUDE.md actualizada." : "Sección agregada a CLAUDE.md.",
          )
        }
      >
        {hasSection ? "CLAUDE.md ✓" : "Enseñar Brakt a Claude (CLAUDE.md)"}
      </button>
      {/* Los agentes abiertos desde la app ya avisan su estado solos. El botón solo queda
          para quitar una instalación antigua hecha en el proyecto. */}
      {hasHooks && (
        <button
          className={button}
          title="Quita los hooks de Brakt de .claude/settings.local.json (ya no hacen falta: la app avisa sola)"
          onClick={() => run(() => uninstallHooks(projectPath), "Avisos quitados de este proyecto.")}
        >
          Avisos de Claude ✓ quitar
        </button>
      )}
      <span className="min-w-0 flex-1 truncate text-[11px] text-stone-500">
        {error ? <span className="text-red-600 dark:text-red-400">{error}</span> : message}
      </span>

    </div>
  );
}
