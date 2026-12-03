import { listen } from "@tauri-apps/api/event";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { readDoc, writeDoc, type DocFolder } from "../../lib/docs";
import CodeEditor, { type CodeEditorHandle } from "./CodeEditor";
import MarkdownPreview from "./MarkdownPreview";
import MarkdownToolbar from "./MarkdownToolbar";

/** Qué se muestra: solo el editor, editor + vista previa, o solo la vista previa. */
type ViewMode = "edit" | "both" | "preview";

const VIEW_MODES: { id: ViewMode; label: string }[] = [
  { id: "edit", label: "Editor" },
  { id: "both", label: "Ambos" },
  { id: "preview", label: "Vista" },
];

/** Tiempo sin escribir antes de guardar solo. */
const SAVE_DELAY_MS = 600;

interface Props {
  projectPath: string;
  folder: DocFolder;
  name: string;
  /** Botones extra para la barra (abrir como panel, borrar…). */
  actions?: ReactNode;
  /** En un panel angosto conviene empezar con una sola vista. */
  initialMode?: ViewMode;
}

/**
 * Editor de un documento Markdown con vista previa (los bloques ```mermaid se dibujan).
 * Guarda solo al dejar de escribir y se actualiza si el archivo cambia por fuera.
 */
export default function DocEditor({ projectPath, folder, name, actions, initialMode = "both" }: Props) {
  const [content, setContent] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<ViewMode>(initialMode);
  const [saving, setSaving] = useState(false);

  /** Último texto que se sabe que está en disco. */
  const savedRef = useRef("");
  /** Texto actual del editor (para guardar al salir). */
  const contentRef = useRef<string | null>(null);
  const timerRef = useRef<number | undefined>(undefined);
  const editorRef = useRef<CodeEditorHandle>(null);

  const save = useCallback(async () => {
    window.clearTimeout(timerRef.current);
    const text = contentRef.current;
    if (text === null || text === savedRef.current) return;
    setSaving(true);
    try {
      await writeDoc(projectPath, folder, name, text);
      savedRef.current = text;
      setError(null);
    } catch (e) {
      setError(String(e));
    } finally {
      setSaving(false);
    }
  }, [projectPath, folder, name]);

  // Carga inicial, y guardado de lo pendiente al cerrar o cambiar de documento.
  useEffect(() => {
    let cancelled = false;
    contentRef.current = null;
    setContent(null);
    readDoc(projectPath, folder, name)
      .then((text) => {
        if (cancelled) return;
        savedRef.current = text;
        contentRef.current = text;
        setContent(text);
        setError(null);
      })
      .catch((e) => !cancelled && setError(String(e)));
    return () => {
      cancelled = true;
      save();
    };
  }, [projectPath, folder, name, save]);

  // Si el archivo cambia por fuera (Claude, otro editor) y aquí no hay cambios sin guardar, se recarga.
  useEffect(() => {
    const unlisten = listen<string>("planner-changed", async (event) => {
      if (event.payload !== projectPath) return;
      if (contentRef.current !== savedRef.current) return;
      try {
        const text = await readDoc(projectPath, folder, name);
        // Mientras se leía pudo haberse escrito algo: en ese caso no se pisa.
        if (contentRef.current !== savedRef.current || text === savedRef.current) return;
        savedRef.current = text;
        contentRef.current = text;
        setContent(text);
      } catch {
        // el archivo pudo borrarse; se conserva lo que hay en pantalla
      }
    });
    return () => {
      unlisten.then((stop) => stop());
    };
  }, [projectPath, folder, name]);

  function handleChange(text: string) {
    contentRef.current = text;
    setContent(text);
    window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(save, SAVE_DELAY_MS);
  }

  const dirty = content !== null && content !== savedRef.current;
  const modeButton = "border px-1.5 py-0.5 text-[11px] uppercase tracking-wide";

  return (
    <div className="flex h-full min-h-0 flex-col bg-stone-50 text-stone-900 dark:bg-stone-950 dark:text-stone-100">
      <div className="flex shrink-0 items-center gap-1.5 border-b border-stone-300 px-2 py-1 dark:border-stone-700">
        {VIEW_MODES.map((m) => (
          <button
            key={m.id}
            onClick={() => setMode(m.id)}
            className={`${modeButton} ${
              mode === m.id
                ? "border-orange-700 bg-orange-700 text-white"
                : "border-stone-400 text-stone-600 hover:bg-stone-200 dark:border-stone-600 dark:text-stone-400 dark:hover:bg-stone-800"
            }`}
          >
            {m.label}
          </button>
        ))}
        <span className="ml-2 min-w-0 flex-1 truncate text-[11px] text-stone-500">
          .planner/{folder}/{name}
          {error ? "" : saving || dirty ? " · guardando…" : " · guardado"}
        </span>
        {actions}
      </div>

      {error && <p className="shrink-0 px-2 py-1 text-xs text-red-600 dark:text-red-400">{error}</p>}

      {content !== null && mode !== "preview" && <MarkdownToolbar editor={editorRef} />}

      {content === null ? (
        !error && <p className="p-3 text-xs text-stone-500">Cargando…</p>
      ) : (
        <div className="flex min-h-0 flex-1">
          {mode !== "preview" && (
            <div className="min-w-0 flex-1">
              <CodeEditor ref={editorRef} value={content} onChange={handleChange} />
            </div>
          )}
          {mode !== "edit" && (
            <div
              className={`min-w-0 flex-1 overflow-auto p-4 ${
                mode === "both" ? "border-l border-stone-300 dark:border-stone-700" : ""
              }`}
            >
              <MarkdownPreview source={content} />
            </div>
          )}
        </div>
      )}
    </div>
  );
}
