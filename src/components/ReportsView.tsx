import { listen } from "@tauri-apps/api/event";
import { useCallback, useEffect, useState } from "react";
import type { ProjectEntry, ReportsConfig } from "../lib/config";
import { generateReport, listReports, readReport, reportDate, type ReportKind } from "../lib/reports";
import { todayIso } from "../lib/tasks";
import { button, buttonPrimary } from "../lib/ui";
import MarkdownPreview from "./docs/MarkdownPreview";

interface Props {
  /** Proyectos entre los que se puede elegir para ver solo sus reportes. */
  projects: ProjectEntry[];
  settings: ReportsConfig;
  onOpenSettings: () => void;
}

const KINDS: { id: ReportKind; label: string }[] = [
  { id: "diario", label: "Diarios" },
  { id: "semanal", label: "Semanales" },
];

/** Vista de reportes: lista a la izquierda, reporte a la derecha, con "Generar ahora" y "Copiar". */
export default function ReportsView({ projects, settings, onOpenSettings }: Props) {
  // De quién son los reportes que se ven: `null` = todos los proyectos juntos.
  const [projectPath, setProjectPath] = useState<string | null>(null);
  const [kind, setKind] = useState<ReportKind>("diario");
  const [names, setNames] = useState<string[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [content, setContent] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const aiAllowed = settings.aiMode !== "off";

  const reload = useCallback(async () => {
    try {
      const list = await listReports(projectPath, kind);
      setNames(list);
      // Se conserva el reporte elegido si sigue existiendo; si no, se abre el más reciente.
      setSelected((current) => (current && list.includes(current) ? current : (list[0] ?? null)));
    } catch (e) {
      setError(String(e));
    }
  }, [projectPath, kind]);

  useEffect(() => {
    reload();
  }, [reload]);

  // Aparece solo cuando el programador genera uno en segundo plano.
  useEffect(() => {
    const unlisten = listen("report-generated", () => reload());
    return () => {
      unlisten.then((stop) => stop());
    };
  }, [reload]);

  useEffect(() => {
    if (!selected) {
      setContent("");
      return;
    }
    let cancelled = false;
    readReport(projectPath, kind, selected)
      .then((text) => !cancelled && setContent(text))
      .catch((e) => !cancelled && setError(String(e)));
    return () => {
      cancelled = true;
    };
  }, [projectPath, kind, selected, names]);

  /** Genera (o regenera) el reporte del periodo que contiene `date`. */
  async function generate(date: string, useAi: boolean, label: string) {
    setBusy(label);
    setMessage(null);
    setError(null);
    try {
      const report = await generateReport(kind, date, useAi);
      await reload();
      // En un proyecto puede no haber copia si ese proyecto no tuvo actividad.
      const list = await listReports(projectPath, kind);
      if (list.includes(report.name)) setSelected(report.name);
      if (report.aiError) {
        setError(`No se pudo redactar con IA; se guardó con plantilla. ${report.aiError}`);
      } else if (projectPath && !list.includes(report.name)) {
        setMessage("Reporte generado, pero este proyecto no tuvo actividad en ese periodo. Está en «Todos los proyectos».");
      } else {
        setMessage(
          report.empty
            ? "Reporte generado: sin actividad en ese periodo."
            : report.aiUsed
              ? `Reporte redactado con IA (${settings.aiModel}).`
              : "Reporte generado con plantilla (sin IA, cero tokens).",
        );
      }
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(null);
    }
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(content);
      setMessage("Copiado al portapapeles.");
    } catch (e) {
      setError(String(e));
    }
  }

  const selectedDate = selected ? reportDate(selected) : null;
  const periodWord = kind === "diario" ? "hoy" : "esta semana";

  return (
    <div className="flex h-full min-h-0">
      <div className="flex w-56 shrink-0 flex-col border-r border-stone-300 dark:border-stone-700">
        <div className="flex border-b border-stone-300 dark:border-stone-700">
          {KINDS.map((k) => (
            <button
              key={k.id}
              onClick={() => setKind(k.id)}
              className={`flex-1 px-2 py-1.5 text-xs uppercase tracking-wide ${
                k.id === kind
                  ? "bg-orange-700 text-white"
                  : "text-stone-600 hover:bg-stone-200 dark:text-stone-400 dark:hover:bg-stone-800"
              }`}
            >
              {k.label}
            </button>
          ))}
        </div>
        <div className="p-2">
          <button
            className={`${buttonPrimary} w-full`}
            disabled={busy !== null}
            title="Arma el reporte con plantilla, sin IA: no gasta tokens"
            onClick={() => generate(todayIso(), settings.aiMode === "auto", "generar")}
          >
            {busy === "generar" ? "Generando…" : `Generar ${periodWord}`}
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto">
          {names.length === 0 && <p className="px-3 py-2 text-xs text-stone-500">Sin reportes todavía.</p>}
          {names.map((name) => (
            <button
              key={name}
              onClick={() => setSelected(name)}
              className={`block w-full truncate px-3 py-1 text-left text-[13px] ${
                name === selected
                  ? "bg-orange-700 text-white"
                  : "text-stone-700 hover:bg-stone-200 dark:text-stone-300 dark:hover:bg-stone-800"
              }`}
            >
              {name.replace(/\.md$/, "")}
            </button>
          ))}
        </div>
        <button
          className="border-t border-stone-300 px-3 py-1.5 text-left text-[11px] text-stone-500 hover:bg-stone-200 dark:border-stone-700 dark:hover:bg-stone-800"
          onClick={onOpenSettings}
        >
          {settings.enabled ? `Automático: diario ${settings.dailyTime}` : "Automático: apagado"} · IA:{" "}
          {settings.aiMode === "off" ? "nunca" : settings.aiMode === "auto" ? "siempre" : "al pedirla"} · Ajustes →
        </button>
      </div>

      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-stone-300 px-3 py-1.5 dark:border-stone-700">
          <select
            title="Ver los reportes de todos los proyectos juntos o solo de uno"
            className="border border-stone-400 bg-transparent px-2 py-1 text-xs font-bold dark:border-stone-600 dark:bg-stone-900"
            value={projectPath ?? ""}
            onChange={(e) => {
              setProjectPath(e.target.value || null);
              setMessage(null);
            }}
          >
            <option value="">Todos los proyectos</option>
            {projects.map((p) => (
              <option key={p.path} value={p.path}>
                {p.name}
              </option>
            ))}
          </select>
          <span className="min-w-0 flex-1 truncate text-[11px] text-stone-500">{message}</span>
          {selectedDate && (
            <>
              <button
                className={button}
                disabled={busy !== null}
                title="Vuelve a armar este reporte con los datos actuales (sin IA)"
                onClick={() => generate(selectedDate, false, "regenerar")}
              >
                {busy === "regenerar" ? "Regenerando…" : "Regenerar"}
              </button>
              {aiAllowed && (
                <button
                  className={button}
                  disabled={busy !== null}
                  title={`Agrega un resumen redactado por Claude (${settings.aiModel}). Gasta tokens: del orden de 1 000 a 4 000 por reporte.`}
                  onClick={() => generate(selectedDate, true, "ia")}
                >
                  {busy === "ia" ? "Redactando…" : `✳ Redactar con IA (${settings.aiModel})`}
                </button>
              )}
              <button className={button} onClick={copy}>
                Copiar
              </button>
            </>
          )}
        </div>
        {error && <p className="shrink-0 px-3 py-1 text-xs text-red-600 dark:text-red-400">{error}</p>}
        <div className="min-h-0 flex-1 overflow-auto p-4">
          {selected ? (
            <MarkdownPreview source={content} />
          ) : (
            <p className="text-xs text-stone-500">
              Todavía no hay reportes. "Generar {periodWord}" crea uno con lo trabajado: tareas, tiempo, commits y
              sesiones de Claude Code.
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
