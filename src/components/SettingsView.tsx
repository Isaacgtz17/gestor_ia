import { useEffect, useState } from "react";
import type { AiMode, AppConfig, ReportsConfig } from "../lib/config";
import { openCapture, quickCaptureError, setQuickCaptureShortcut } from "../lib/extras";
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
    detail: "Los reportes salen solo con plantilla. Cero tokens. Se oculta el botón de IA.",
  },
  {
    id: "manual",
    title: "Solo cuando yo lo pida",
    detail: 'Plantilla por defecto. La IA se usa únicamente al pulsar "Redactar con IA" en un reporte.',
  },
  {
    id: "auto",
    title: "Automático en cada reporte",
    detail: "Cada reporte diario y semanal se redacta con IA al generarse. Una llamada por reporte.",
  },
];

const AI_MODELS: { id: string; label: string }[] = [
  { id: "haiku", label: "Haiku — el más barato y rápido (recomendado)" },
  { id: "sonnet", label: "Sonnet — mejor redacción, cuesta más" },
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
        <p className="mb-2 max-w-3xl text-xs text-stone-500">
          Elige cuáles aparecen en la barra de arriba. Para cambiar el orden, arrástralas en la misma barra.
          Ocultar una pestaña no borra nada: solo deja de verse.
        </p>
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
            <span className="block text-xs text-stone-500">
              Como cualquier programa. Se cierran también las terminales abiertas; las sesiones de Claude se
              pueden reanudar después desde la pestaña Claude.
            </span>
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
              Terminales, cronómetro y reportes automáticos siguen funcionando. Para volver a verla: clic en el
              ícono con la P junto al reloj de Windows (puede estar tras la flechita ^), o abre Planner otra vez.
              Para cerrarla del todo: clic derecho en ese ícono → Salir.
            </span>
          </span>
        </label>
      </section>

      <section className={panel}>
        <h2 className={sectionTitle}>Captura rápida</h2>
        <p className="mb-3 max-w-3xl text-xs text-stone-500">
          Ventanita para anotar una tarea o una idea desde cualquier programa, sin abrir Planner. Se abre con
          el atajo de teclado o con el botón "Captura rápida" de la barra lateral. Un atajo solo puede tener un
          dueño en Windows: si otro programa ya lo usa (por ejemplo, la app de Claude usa Ctrl+Alt+Espacio),
          hay que elegir otro.
        </p>
        <div className="flex max-w-xl items-end gap-2">
          <div className="flex-1">
            <label className={label}>Atajo (ejemplos: Ctrl+Alt+N, Ctrl+Shift+J, Alt+F9)</label>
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
        <h2 className={sectionTitle}>Reportes automáticos</h2>
        <label className={option}>
          <input
            type="checkbox"
            className="mt-0.5 accent-orange-700"
            checked={reports.enabled}
            onChange={(e) => setReports({ enabled: e.target.checked })}
          />
          <span>
            <span className="block text-sm">Generar reportes automáticamente</span>
            <span className="block text-xs text-stone-500">
              Diario a la hora indicada y semanal el día elegido. Si la PC estaba apagada, se generan al abrir la
              app. Apagado, solo se generan con el botón "Generar".
            </span>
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
            <label className={label}>Días laborales (el reporte diario solo se genera estos días)</label>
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
      </section>

      <section className={panel}>
        <h2 className={sectionTitle}>Resumen redactado con IA (consumo de tokens)</h2>
        <p className="mb-3 max-w-3xl text-xs text-stone-500">
          Un reporte nunca necesita IA: sin ella sale con plantilla y los mismos datos. La IA solo agrega arriba
          un resumen en prosa (qué se hizo, avances, bloqueos, siguiente paso). Cuando se usa, la app llama a{" "}
          <code>claude -p</code> en modo mínimo —sin tus plugins, hooks, MCP ni herramientas— así que gasta del
          orden de 1 000 a 4 000 tokens por reporte, no las decenas de miles de una sesión normal. Se descuenta
          de tu plan de Claude Code.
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
          <label className={label}>Modelo para el resumen</label>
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

      <section className={panel}>
        <h2 className={sectionTitle}>Medición de tiempo</h2>
        <p className="max-w-3xl text-xs text-stone-500">
          El tiempo con Claude Code se calcula solo, leyendo las horas de los mensajes de cada sesión. No usa IA
          ni gasta tokens: es una lectura de archivos que ya están en tu disco. El cronómetro manual es opcional,
          para trabajo fuera de Claude.
        </p>
      </section>

      <p className="text-[11px] text-stone-500">Los cambios se guardan solos en %APPDATA%\planner\config.json.</p>
    </div>
  );
}
