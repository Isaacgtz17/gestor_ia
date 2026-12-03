import type { AiMode, AppConfig, ReportsConfig } from "../lib/config";
import { input, label } from "../lib/ui";

interface Props {
  config: AppConfig;
  onChange: (config: AppConfig) => void;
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
export default function SettingsView({ config, onChange }: Props) {
  const reports = config.reports;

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
      <h1 className="text-base font-bold">Ajustes</h1>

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
