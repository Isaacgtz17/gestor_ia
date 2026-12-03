import { useCallback, useEffect, useState } from "react";
import {
  claudeMdStatus,
  configureClaudeMd,
  hooksStatus,
  installHooks,
  uninstallHooks,
} from "../../lib/extras";
import { button, buttonDanger, buttonPrimary } from "../../lib/ui";

/**
 * Integración opcional del proyecto con Claude Code:
 * - sección de Planner en CLAUDE.md (para que Claude sepa manejar `.planner/`), y
 * - avisos de "Claude espera respuesta" mediante hooks (se pide confirmación antes de instalar).
 */
export default function ClaudeSetup({ projectPath }: { projectPath: string }) {
  const [hasSection, setHasSection] = useState(false);
  const [hasHooks, setHasHooks] = useState(false);
  const [confirming, setConfirming] = useState(false);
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

  return (
    <div className="flex flex-wrap items-center gap-2 border border-stone-300 px-2 py-1.5 text-xs dark:border-stone-700">
      <span className="text-[11px] uppercase tracking-wider text-stone-500">Integración</span>
      <button
        className={button}
        title="Agrega al CLAUDE.md del proyecto una sección (entre marcadores planner:start y planner:end) que explica a Claude el formato de .planner y cómo crear, actualizar y completar tareas. No borra nada de lo que ya tengas."
        onClick={() =>
          run(
            () => configureClaudeMd(projectPath),
            hasSection ? "Sección de CLAUDE.md actualizada." : "Sección agregada a CLAUDE.md.",
          )
        }
      >
        {hasSection ? "CLAUDE.md ✓ actualizar" : "Configurar CLAUDE.md"}
      </button>
      {hasHooks ? (
        <button
          className={button}
          title="Quita los hooks de Planner de .claude/settings.local.json"
          onClick={() => run(() => uninstallHooks(projectPath), "Avisos quitados de este proyecto.")}
        >
          Avisos de Claude ✓ quitar
        </button>
      ) : (
        <button
          className={button}
          title="Hace que la app sepa cuándo Claude está esperando tu respuesta"
          onClick={() => setConfirming(true)}
        >
          Avisos de Claude: instalar…
        </button>
      )}
      <span className="min-w-0 flex-1 truncate text-[11px] text-stone-500">
        {error ? <span className="text-red-600 dark:text-red-400">{error}</span> : message}
      </span>

      {confirming && (
        <div
          className="fixed inset-0 z-20 flex items-center justify-center bg-black/50 p-6"
          onMouseDown={(e) => e.target === e.currentTarget && setConfirming(false)}
        >
          <div className="w-full max-w-xl border border-stone-400 bg-stone-50 text-stone-900 dark:border-stone-600 dark:bg-stone-900 dark:text-stone-100">
            <div className="border-b border-stone-300 px-4 py-2 text-xs uppercase tracking-wider text-stone-600 dark:border-stone-700 dark:text-stone-400">
              Instalar avisos de Claude Code en este proyecto
            </div>
            <div className="space-y-2 p-4 text-xs">
              <p>
                <b>Para qué sirve:</b> cada panel de Claude mostrará si está trabajando, si terminó, o si{" "}
                <b>espera tu respuesta</b>; y Windows te avisará con una notificación cuando te necesite.
              </p>
              <p>
                <b>Qué se modifica:</b>
              </p>
              <ul className="list-disc space-y-1 pl-5 text-stone-600 dark:text-stone-400">
                <li>
                  El archivo <code>.claude/settings.local.json</code> de este proyecto: se agregan tres hooks
                  (<code>UserPromptSubmit</code>, <code>Stop</code>, <code>Notification</code>). Tus otros hooks y
                  ajustes se conservan.
                </li>
                <li>
                  Se crea un script en <code>%APPDATA%\planner\hooks\planner-hook.ps1</code>. Lo único que hace es
                  guardar el aviso en un archivo local para que la app lo lea. No envía nada a ningún lado.
                </li>
              </ul>
              <p className="text-stone-500">
                Aplica a las sesiones que abras a partir de ahora en este proyecto (también fuera de la app). Se
                puede quitar cuando quieras con el mismo botón.
              </p>
            </div>
            <div className="flex justify-end gap-2 border-t border-stone-300 px-4 py-2 dark:border-stone-700">
              <button className={buttonDanger} onClick={() => setConfirming(false)}>
                No instalar
              </button>
              <button
                className={buttonPrimary}
                onClick={() => {
                  setConfirming(false);
                  run(() => installHooks(projectPath), "Avisos instalados. Aplican a las sesiones nuevas.");
                }}
              >
                Sí, instalar
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
