import { useState, type FormEvent } from "react";
import { PRIORITIES, STATUSES, type Task } from "../../lib/tasks";
import { button, buttonDanger, buttonPrimary, input, label } from "../../lib/ui";

interface Props {
  task: Task;
  onSave: (task: Task) => Promise<void>;
  onDelete: (task: Task) => Promise<void>;
  onClose: () => void;
}

/** Ventana para crear o editar una tarea. */
export default function TaskDialog({ task, onSave, onDelete, onClose }: Props) {
  const isNew = task.archivo === "";
  const [draft, setDraft] = useState<Task>(task);
  const [tagsText, setTagsText] = useState(task.etiquetas.join(", "));
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function set<K extends keyof Task>(field: K, value: Task[K]) {
    setDraft((d) => ({ ...d, [field]: value }));
  }

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await action();
      onClose();
    } catch (e) {
      setError(String(e));
      setBusy(false);
    }
  }

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    const etiquetas = tagsText
      .split(",")
      .map((t) => t.trim().replace(/^#/, ""))
      .filter(Boolean);
    run(() => onSave({ ...draft, etiquetas: [...new Set(etiquetas)] }));
  }

  return (
    <div
      className="fixed inset-0 z-20 flex items-center justify-center bg-black/50 p-6"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <form
        onSubmit={handleSubmit}
        onKeyDown={(e) => e.key === "Escape" && onClose()}
        className="flex max-h-full w-full max-w-xl flex-col border border-stone-400 bg-stone-50 dark:border-stone-600 dark:bg-stone-900"
      >
        <div className="border-b border-stone-300 px-4 py-2 text-xs uppercase tracking-wider text-stone-600 dark:border-stone-700 dark:text-stone-400">
          {isNew ? "Nueva tarea" : `Editar ${task.id}`}
        </div>

        <div className="space-y-3 overflow-y-auto p-4">
          <div>
            <label className={label}>Título</label>
            <input
              autoFocus
              className={input}
              value={draft.titulo}
              onChange={(e) => set("titulo", e.target.value)}
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className={label}>Estado</label>
              <select className={input} value={draft.estado} onChange={(e) => set("estado", e.target.value)}>
                {STATUSES.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className={label}>Prioridad</label>
              <select
                className={input}
                value={draft.prioridad}
                onChange={(e) => set("prioridad", e.target.value)}
              >
                {PRIORITIES.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className={label}>Inicio</label>
              <input
                type="date"
                className={input}
                value={draft.inicio ?? ""}
                onChange={(e) => set("inicio", e.target.value || null)}
              />
            </div>
            <div>
              <label className={label}>Fin</label>
              <input
                type="date"
                className={input}
                value={draft.fin ?? ""}
                onChange={(e) => set("fin", e.target.value || null)}
              />
            </div>
          </div>

          <div>
            <label className={label}>Etiquetas (separadas por coma)</label>
            <input
              className={input}
              placeholder="backend, auth"
              value={tagsText}
              onChange={(e) => setTagsText(e.target.value)}
            />
          </div>

          <div>
            <label className={label}>Descripción (Markdown)</label>
            <textarea
              rows={7}
              className={`${input} resize-y`}
              value={draft.descripcion}
              onChange={(e) => set("descripcion", e.target.value)}
            />
          </div>

          {!isNew && <p className="text-[11px] text-stone-500">Archivo: .planner/tareas/{task.archivo}</p>}
          {error && <p className="text-xs text-red-600 dark:text-red-400">{error}</p>}
        </div>

        <div className="flex items-center gap-2 border-t border-stone-300 px-4 py-2 dark:border-stone-700">
          {!isNew &&
            (confirmDelete ? (
              <button type="button" disabled={busy} className={buttonDanger} onClick={() => run(() => onDelete(task))}>
                ¿Seguro? Borrar
              </button>
            ) : (
              <button type="button" className={buttonDanger} onClick={() => setConfirmDelete(true)}>
                Borrar
              </button>
            ))}
          <div className="flex-1" />
          <button type="button" className={button} onClick={onClose}>
            Cancelar
          </button>
          <button type="submit" disabled={busy || draft.titulo.trim() === ""} className={buttonPrimary}>
            Guardar
          </button>
        </div>
      </form>
    </div>
  );
}
