import { useEffect, useState } from "react";
import type { AiMode, AppConfig, ReportsConfig } from "../lib/config";
import {
  openCapture,
  quickCaptureError,
  setClaudeManagesTasks,
  setQuickCaptureShortcut,
  playWaitSound,
} from "../lib/extras";
import { applyPlannerVersioning } from "../lib/git";
import { button, buttonPrimary, input, label } from "../lib/ui";
import { isTabHidden, orderedTabs, setTabHidden } from "../lib/views";

interface Props {
  config: AppConfig;
  onChange: (config: AppConfig) => void;
  /** Cierra Ajustes y vuelve a la vista anterior. */
  onClose: () => void;
}

const WEEK_DAYS: { id: string; long: string; label: string }[] = [
  { id: "mon", long: "monday", label: "Lunes" },
  { id: "tue", long: "tuesday", label: "Martes" },
  { id: "wed", long: "wednesday", label: "Miércoles" },
  { id: "thu", long: "thursday", label: "Jueves" },
  { id: "fri", long: "friday", label: "Viernes" },
  { id: "sat", long: "saturday", label: "Sábado" },
  { id: "sun", long: "sunday", label: "Domingo" },
];

const AI_MODES: { id: AiMode; title: string; detail: string }[] = [
  {
    id: "off",
    title: "Nunca",
    detail: "Solo plantilla. Cero tokens.",
  },
  {
    id: "manual",
    title: "Solo cuando yo lo pida",
    detail: 'Al pulsar "Redactar con IA" en un reporte.',
  },
  {
    id: "auto",
    title: "Automático en cada reporte",
    detail: "Una llamada por reporte.",
  },
];

const AI_MODELS: { id: string; label: string }[] = [
  { id: "haiku", label: "Haiku — barato y rápido" },
  { id: "sonnet", label: "Sonnet — mejor redacción" },
  { id: "opus", label: "Opus — el más caro" },
];

const panel = "border border-stone-300 p-4 dark:border-stone-700";
const sectionTitle = "mb-3 text-sm font-bold";
const option = "flex cursor-pointer items-start gap-2 py-1";

/** Ajustes de la app. Cada cambio se guarda al momento en `config.json`. */
export default function SettingsView({ config, onChange, onClose }: Props) {
  // Escape cierra Ajustes, salvo que se esté escribiendo en un campo.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const tag = (event.target as HTMLElement | null)?.tagName;
      if (event.key === "Escape" && tag !== "INPUT" && tag !== "TEXTAREA" && tag !== "SELECT") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const reports = config.reports;
  const [shortcutDraft, setShortcutDraft] = useState(config.shortcuts.quickCapture);
  const [shortcutError, setShortcutError] = useState<string | null>(null);

  // Al abrir Ajustes se muestra si el atajo guardado no se pudo registrar al arrancar.
  useEffect(() => {
    quickCaptureError()
      .then(setShortcutError)
      .catch(() => {});
  }, []);

  /** Registra el atajo nuevo; solo se guarda en la configuración si Windows lo aceptó. */
  async function applyShortcut() {
    const shortcut = shortcutDraft.trim();
    try {
      await setQuickCaptureShortcut(shortcut);
      setShortcutError(null);
      onChange({ ...config, shortcuts: { ...config.shortcuts, quickCapture: shortcut } });
    } catch (e) {
      setShortcutError(String(e));
      // El intento fallido quitó el atajo anterior: se vuelve a poner el que estaba guardado.
      setQuickCaptureShortcut(config.shortcuts.quickCapture).catch(() => {});
    }
  }

  // Respaldo de `.planner/` en git: se decide proyecto por proyecto.
  const backupProjects = config.projects.filter((p) => !p.hidden);
  const [confirmingBackup, setConfirmingBackup] = useState<string | null>(null);
  const [backupError, setBackupError] = useState<string | null>(null);

  function setBackup(projectPath: string, versioned: boolean) {
    setConfirmingBackup(null);
    setBackupError(null);
    onChange({
      ...config,
      projects: config.projects.map((p) => (p.path === projectPath ? { ...p, versionPlanner: versioned } : p)),
    });
    // Se aplica ya, sin esperar a reabrir el proyecto.
    applyPlannerVersioning(projectPath, versioned).catch((e) => setBackupError(String(e)));
  }

  function setReports(patch: Partial<ReportsConfig>) {
    onChange({ ...config, reports: { ...reports, ...patch } });
  }

  function toggleWorkDay(id: string) {
    const workDays = reports.workDays.includes(id)
      ? reports.workDays.filter((d) => d !== id)
      : [...reports.workDays, id];
    setReports({ workDays });
  }

  return (
    <div className="h-full space-y-4 overflow-y-auto p-4">
      <div className="sticky -top-4 z-10 -mx-4 -mt-4 flex items-center border-b border-stone-300 bg-stone-50 px-4 py-2 dark:border-stone-700 dark:bg-stone-950">
        <h1 className="flex-1 text-base font-bold">Ajustes</h1>
        <span className="mr-3 text-[11px] text-stone-500">Los cambios se guardan solos</span>
        <button className={button} title="Cerrar Ajustes y volver a donde estabas (Esc)" onClick={onClose}>
          × Cerrar
        </button>
      </div>

      <section className={panel}>
        <h2 className={sectionTitle}>Pestañas del proyecto</h2>
        <p className="mb-2 text-xs text-stone-500">Cuáles se ven. El orden se cambia arrastrándolas en la barra.</p>
        <div className="flex flex-wrap gap-2">
          {orderedTabs(config).map((tab) => {
            const shown = !isTabHidden(config, tab.id);
            return (
              <button
                key={tab.id}
                title={shown ? "Clic para ocultarla" : "Clic para mostrarla"}
                className={shown ? buttonPrimary : button}
                onClick={() => onChange(setTabHidden(config, tab.id, shown))}
              >
                {shown ? "✓ " : ""}
                {tab.label}
              </button>
            );
          })}
        </div>
      </section>

      <section className={panel}>
        <h2 className={sectionTitle}>Al cerrar la ventana (la X)</h2>
        <label className={option}>
          <input
            type="radio"
            name="closeToTray"
            className="mt-0.5 accent-orange-700"
            checked={!config.closeToTray}
            onChange={() => onChange({ ...config, closeToTray: false })}
          />
          <span>
            <span className="block text-sm">Cerrar la app</span>
            <span className="block text-xs text-stone-500">También se cierran las terminales.</span>
          </span>
        </label>
        <label className={option}>
          <input
            type="radio"
            name="closeToTray"
            className="mt-0.5 accent-orange-700"
            checked={config.closeToTray}
            onChange={() => onChange({ ...config, closeToTray: true })}
          />
          <span>
            <span className="block text-sm">Esconderla en la bandeja y dejarla corriendo</span>
            <span className="block text-xs text-stone-500">
              Todo sigue corriendo. Se vuelve con el ícono P junto al reloj; clic derecho ahí para salir.
            </span>
          </span>
        </label>
      </section>

      <section className={panel}>
        <h2 className={sectionTitle}>Captura rápida</h2>
        <p className="mb-3 text-xs text-stone-500">Anotar una tarea o nota desde cualquier programa.</p>
        <div className="flex max-w-xl items-end gap-2">
          <div className="flex-1">
            <label className={label} title="Ejemplos: Ctrl+Alt+N, Ctrl+Shift+J, Alt+F9. Si otro programa ya lo usa, Windows lo rechaza.">Atajo</label>
            <input
              className={input}
              value={shortcutDraft}
              onChange={(e) => setShortcutDraft(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && applyShortcut()}
            />
          </div>
          <button className={buttonPrimary} onClick={applyShortcut}>
            Aplicar
          </button>
          <button className={button} onClick={() => openCapture().catch(() => {})}>
            Probar
          </button>
        </div>
        <p className="mt-2 text-xs">
          {shortcutError ? (
            <span className="text-red-600 dark:text-red-400">{shortcutError}</span>
          ) : (
            <span className="text-stone-500">
              Atajo activo: <b>{config.shortcuts.quickCapture || "(ninguno)"}</b>
            </span>
          )}
        </p>
      </section>

      <section className={panel}>
        <h2 className={sectionTitle}>Avisos</h2>
        <label className={option}>
          <input
            type="checkbox"
            className="mt-0.5 accent-orange-700"
            checked={config.waitSound === true}
            onChange={(e) => {
              if (e.target.checked) playWaitSound();
              onChange({ ...config, waitSound: e.target.checked });
            }}
          />
          <span>
            <span className="block text-sm">Sonido cuando un agente te espera</span>
            <span className="block text-xs text-stone-500">Dos tonos cortos. Al marcarlo suena una vez de prueba.</span>
          </span>
        </label>
        <label className={option}>
          <input
            type="checkbox"
            className="mt-0.5 accent-orange-700"
            checked={config.checkUpdates !== false}
            onChange={(e) => onChange({ ...config, checkUpdates: e.target.checked })}
          />
          <span>
            <span className="block text-sm">Avisar si hay versión nueva</span>
            <span className="block max-w-2xl text-xs text-stone-500">
              Una vez al día pregunta a GitHub cuál es la última versión; no envía ningún dato tuyo. Solo avisa en
              la barra lateral: no descarga ni instala nada.
            </span>
          </span>
        </label>
      </section>

      <section className={panel}>
        <h2 className={sectionTitle}>Barra lateral</h2>
        <label className={option}>
          <input
            type="checkbox"
            className="mt-0.5 accent-orange-700"
            checked={config.autoFold === true}
            onChange={(e) => onChange({ ...config, autoFold: e.target.checked })}
          />
          <span>
            <span className="block text-sm">Plegar los demás proyectos al cambiar</span>
            <span className="block max-w-2xl text-xs text-stone-500">
              Al entrar a un proyecto se ven sus paneles y se pliegan los de los otros (siguen abiertos). Un
              proyecto plegado sigue avisando si un agente te espera. Alt+B esconde la barra entera.
            </span>
          </span>
        </label>
      </section>

      <section className={panel}>
        <h2 className={sectionTitle}>Claude y tus tareas</h2>
        <label className={option}>
          <input
            type="checkbox"
            className="mt-0.5 accent-orange-700"
            checked={config.claudeManagesTasks === true}
            onChange={(e) => {
              onChange({ ...config, claudeManagesTasks: e.target.checked });
              setClaudeManagesTasks(e.target.checked).catch(() => {});
            }}
          />
          <span>
            <span className="block text-sm">Que Claude mueva mis tareas solo</span>
            <span className="block max-w-2xl text-xs text-stone-500">
              Apagado: Claude solo toca tus tareas si se lo pides, y las tarjetas las mueves tú. Encendido: las
              marca en curso y hechas mientras trabaja; gasta más tokens en cada encargo. La app en sí no usa IA.
            </span>
          </span>
        </label>
      </section>

      <section className={panel}>
        <h2 className={sectionTitle}>Respaldo en git</h2>
        <p className="mb-2 max-w-2xl text-xs text-stone-500">
          Tus tareas, tiempos, notas y pizarrones viven solo en este disco (carpeta <b>.planner/</b> de cada
          proyecto) y git los ignora. Aquí puedes dejar que entren a git, proyecto por proyecto, para que viajen
          con tus commits. Apagado mientras no lo marques.
        </p>
        {backupProjects.length === 0 && <p className="text-xs text-stone-500">No hay proyectos en la lista.</p>}
        {backupProjects.map((project) => (
          <div key={project.path}>
            <label className={option} title={project.path}>
              <input
                type="checkbox"
                className="mt-0.5 accent-orange-700"
                checked={project.versionPlanner === true || confirmingBackup === project.path}
                onChange={(e) => {
                  // Activarlo pide leer los riesgos primero; apagarlo es inmediato.
                  if (e.target.checked) setConfirmingBackup(project.path);
                  else setBackup(project.path, false);
                }}
              />
              <span className="text-sm">{project.name}</span>
            </label>
            {confirmingBackup === project.path && (
              <div className="mb-2 ml-5 max-w-2xl border border-amber-600 px-3 py-2 text-xs">
                <p className="mb-1 font-bold text-amber-600">Antes de activarlo</p>
                <ul className="list-disc space-y-1 pl-4">
                  <li>
                    Quien pueda ver el repositorio verá tus tareas, notas, tiempos y los nombres de tus sesiones. Si
                    el repositorio es público, cualquiera.
                  </li>
                  <li>
                    Git no olvida: lo que entra a un commit sigue en el historial aunque luego lo borres o apagues
                    esto.
                  </li>
                  <li>
                    Una clave pegada en una nota se sube con ella. La pestaña Git avisa en rojo si algún archivo
                    parece traer una, pero es una sospecha por patrones: no lo detecta todo.
                  </li>
                  <li>
                    Nunca entran los reportes (citan lo que le escribes a Claude) ni los archivos .env. Brakt no
                    confirma ni sube nada: eso lo sigues haciendo tú.
                  </li>
                </ul>
                <div className="mt-2 flex gap-2">
                  <button className={buttonPrimary} onClick={() => setBackup(project.path, true)}>
                    Entiendo, activar
                  </button>
                  <button className={button} onClick={() => setConfirmingBackup(null)}>
                    Cancelar
                  </button>
                </div>
              </div>
            )}
          </div>
        ))}
        {backupError && <p className="mt-1 text-xs text-red-600 dark:text-red-400">{backupError}</p>}
      </section>

      <section className={panel}>
        <h2 className={sectionTitle}>Reportes</h2>
        <label className={option}>
          <input
            type="checkbox"
            className="mt-0.5 accent-orange-700"
            checked={reports.enabled}
            onChange={(e) => setReports({ enabled: e.target.checked })}
          />
          <span>
            <span className="block text-sm">Generarlos solos</span>
            <span className="block text-xs text-stone-500">Diario y semanal. Apagado: solo con el botón.</span>
          </span>
        </label>

        <div className={`mt-3 grid max-w-xl grid-cols-2 gap-3 ${reports.enabled ? "" : "opacity-40"}`}>
          <div>
            <label className={label}>Hora del reporte diario</label>
            <input
              type="time"
              className={input}
              disabled={!reports.enabled}
              value={reports.dailyTime}
              onChange={(e) => e.target.value && setReports({ dailyTime: e.target.value })}
            />
          </div>
          <div>
            <label className={label}>Día del reporte semanal</label>
            <select
              className={input}
              disabled={!reports.enabled}
              value={reports.weeklyDay}
              onChange={(e) => setReports({ weeklyDay: e.target.value })}
            >
              {WEEK_DAYS.map((d) => (
                <option key={d.id} value={d.long}>
                  {d.label}
                </option>
              ))}
            </select>
          </div>
          <div className="col-span-2">
            <label className={label}>Días con reporte diario</label>
            <div className="flex flex-wrap gap-1.5">
              {WEEK_DAYS.map((d) => {
                const active = reports.workDays.includes(d.id);
                return (
                  <button
                    key={d.id}
                    disabled={!reports.enabled}
                    onClick={() => toggleWorkDay(d.id)}
                    className={`border px-2 py-1 text-xs ${
                      active
                        ? "border-orange-700 bg-orange-700 text-white"
                        : "border-stone-400 text-stone-600 dark:border-stone-600 dark:text-stone-400"
                    }`}
                  >
                    {d.label}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        <p
          className={`${label} mt-4`}
          title="Sin IA el reporte sale con plantilla y los mismos datos. Con IA se agrega un resumen en prosa: de 1 000 a 4 000 tokens por reporte, de tu plan de Claude Code."
        >
          Resumen con IA
        </p>
        {AI_MODES.map((mode) => (
          <label key={mode.id} className={option}>
            <input
              type="radio"
              name="aiMode"
              className="mt-0.5 accent-orange-700"
              checked={reports.aiMode === mode.id}
              onChange={() => setReports({ aiMode: mode.id })}
            />
            <span>
              <span className="block text-sm">{mode.title}</span>
              <span className="block text-xs text-stone-500">{mode.detail}</span>
            </span>
          </label>
        ))}

        <div className={`mt-3 max-w-xl ${reports.aiMode === "off" ? "opacity-40" : ""}`}>
          <label className={label}>Modelo</label>
          <select
            className={input}
            disabled={reports.aiMode === "off"}
            value={reports.aiModel}
            onChange={(e) => setReports({ aiModel: e.target.value })}
          >
            {AI_MODELS.map((m) => (
              <option key={m.id} value={m.id}>
                {m.label}
              </option>
            ))}
            {/* Modelo escrito a mano en config.json */}
            {!AI_MODELS.some((m) => m.id === reports.aiModel) && (
              <option value={reports.aiModel}>{reports.aiModel}</option>
            )}
          </select>
        </div>
      </section>
    </div>
  );
}
