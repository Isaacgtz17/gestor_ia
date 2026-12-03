import { listen } from "@tauri-apps/api/event";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { loadConfig, type ProjectEntry } from "../lib/config";
import { listDocs, uniqueDocName, writeDoc } from "../lib/docs";
import { hideCapture } from "../lib/extras";
import { projectsSnapshot } from "../lib/overview";
import { emptyTask, saveTask } from "../lib/tasks";
import { applyTheme } from "../lib/theme";
import { buttonPrimary, input } from "../lib/ui";

type CaptureKind = "tarea" | "idea";

const LAST_PROJECT_KEY = "planner.captureProject";

function lastProject(): string | null {
  try {
    return localStorage.getItem(LAST_PROJECT_KEY);
  } catch {
    return null;
  }
}

/**
 * Captura rápida: ventanita que aparece con el atajo global para anotar una tarea o
 * una idea sin abrir la app. Enter guarda, Escape cierra.
 */
export default function QuickCapture() {
  const [projects, setProjects] = useState<ProjectEntry[]>([]);
  const [projectPath, setProjectPath] = useState("");
  const [kind, setKind] = useState<CaptureKind>("tarea");
  const [text, setText] = useState("");
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  // Carga los proyectos que ya tienen `.planner/` (los únicos donde se puede guardar).
  const refresh = useCallback(async () => {
    try {
      const config = await loadConfig();
      applyTheme(config.theme);
      const visible = config.projects.filter((p) => !p.hidden);
      const snapshots = await projectsSnapshot(visible.map((p) => p.path));
      const ready = visible.filter((p) => snapshots.find((s) => s.path === p.path)?.initialized);
      setProjects(ready);
      // Por defecto, el último proyecto usado.
      const last = lastProject();
      setProjectPath((current) => {
        if (ready.some((p) => p.path === current)) return current;
        return ready.find((p) => p.path === last)?.path ?? ready[0]?.path ?? "";
      });
      setError(null);
    } catch (e) {
      setError(String(e));
    }
    setStatus(null);
    inputRef.current?.focus();
  }, []);

  useEffect(() => {
    refresh();
    // Cada vez que la ventana se muestra, se actualiza y toma el foco.
    const unlisten = listen("capture-shown", () => refresh());
    return () => {
      unlisten.then((stop) => stop());
    };
  }, [refresh]);

  function close() {
    setText("");
    hideCapture().catch(() => {});
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    const content = text.trim();
    if (!content || !projectPath) return;
    try {
      if (kind === "tarea") {
        await saveTask(projectPath, { ...emptyTask(), titulo: content });
      } else {
        const existing = await listDocs(projectPath, "ideas");
        const name = uniqueDocName(content, "md", existing.map((d) => d.name));
        await writeDoc(projectPath, "ideas", name, `# Idea\n\n${content}\n`);
      }
      try {
        localStorage.setItem(LAST_PROJECT_KEY, projectPath);
      } catch {
        // no pasa nada si no se puede recordar el proyecto
      }
      setStatus(kind === "tarea" ? "Tarea guardada" : "Idea guardada");
      setText("");
      // Un instante para ver la confirmación antes de cerrar.
      window.setTimeout(close, 500);
    } catch (e) {
      setError(String(e));
    }
  }

  const kindButton = (id: CaptureKind, labelText: string) => (
    <button
      type="button"
      onClick={() => {
        setKind(id);
        inputRef.current?.focus();
      }}
      className={`border px-3 py-1 text-xs uppercase tracking-wide ${
        kind === id
          ? "border-orange-700 bg-orange-700 text-white"
          : "border-stone-400 text-stone-600 dark:border-stone-600 dark:text-stone-400"
      }`}
    >
      {labelText}
    </button>
  );

  return (
    <form
      onSubmit={handleSubmit}
      onKeyDown={(e) => e.key === "Escape" && close()}
      className="flex h-full flex-col gap-3 border-2 border-orange-700 bg-stone-50 p-4 text-stone-900 dark:bg-stone-950 dark:text-stone-100"
    >
      <div className="flex items-center gap-2">
        <span className="text-sm font-bold tracking-widest text-orange-800 dark:text-orange-500">
          [ CAPTURA RÁPIDA ]
        </span>
        <span className="flex-1" />
        {kindButton("tarea", "Tarea")}
        {kindButton("idea", "Idea")}
      </div>

      <input
        ref={inputRef}
        autoFocus
        className={`${input} !py-2 !text-base`}
        placeholder={kind === "tarea" ? "¿Qué hay que hacer?" : "Anota la idea…"}
        value={text}
        onChange={(e) => setText(e.target.value)}
      />

      <div className="flex items-center gap-2">
        <select
          className={input}
          value={projectPath}
          onChange={(e) => setProjectPath(e.target.value)}
          disabled={projects.length === 0}
        >
          {projects.length === 0 && <option value="">Ningún proyecto tiene .planner todavía</option>}
          {projects.map((p) => (
            <option key={p.path} value={p.path}>
              {p.name}
            </option>
          ))}
        </select>
        <button type="submit" className={buttonPrimary} disabled={!text.trim() || !projectPath}>
          Guardar
        </button>
      </div>

      <p className="text-[11px] text-stone-500">
        {error ? (
          <span className="text-red-600 dark:text-red-400">{error}</span>
        ) : (
          (status ?? "Enter guarda · Escape cierra")
        )}
      </p>
    </form>
  );
}
