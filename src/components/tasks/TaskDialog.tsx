import { useState, type FormEvent } from "react";
import { wouldCreateCycle } from "../../lib/deps";
import type { Milestone } from "../../lib/milestones";
import { compareTasks, PRIORITIES, STATUSES, type Task } from "../../lib/tasks";
import { button, buttonDanger, buttonPrimary, input, label } from "../../lib/ui";

interface Props {
  task: Task;
  /** Todas las tareas del proyecto (para elegir dependencias). */
  allTasks: Task[];
  milestones: Milestone[];
  onSave: (task: Task) => Promise<void>;
  onDelete: (task: Task) => Promise<void>;
  /** Abre una sesión de Claude Code para la tarea (tal como está guardada). */
  onWorkWithClaude?: (task: Task) => Promise<void>;
  onClose: () => void;
}

/** Ventana para crear o editar una tarea. */
export default function TaskDialog({
  task,
  allTasks,
  milestones,
  onSave,
  onDelete,
  onWorkWithClaude,
  onClose,
}: Props) {
  const isNew = task.archivo === "";
  const [draft, setDraft] = useState<Task>(task);
  const [tagsText, setTagsText] = useState(task.etiquetas.join(", "));
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const otherTasks = allTasks.filter((t) => t.archivo !== task.archivo).sort(compareTasks);

  function set<K extends keyof Task>(field: K, value: Task[K]) {
    setDraft((d) => ({ ...d, [field]: value }));
  }

  function toggleDependency(id: string) {
    setDraft((d) => ({
      ...d,
      depende_de: d.depende_de.includes(id)
        ? d.depende_de.filter((dep) => dep !== id)
        : [...d.depende_de, id],
    }));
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

          <div className="grid grid-cols-2 gap-3">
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
              <label className={label}>Hito</label>
              <select className={input} value={draft.hito ?? ""} onChange={(e) => set("hito", e.target.value || null)}>
                <option value="">Sin hito</option>
                {milestones.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.id} — {m.nombre}
                  </option>
                ))}
                {/* Hito guardado en la tarea que ya no existe en hitos.json */}
                {draft.hito && !milestones.some((m) => m.id === draft.hito) && (
                  <option value={draft.hito}>{draft.hito} (no existe)</option>
                )}
              </select>
            </div>
          </div>

          {otherTasks.length > 0 && (
            <div>
              <label className={label}>Depende de (debe terminarse antes)</label>
              <div className="max-h-28 overflow-y-auto border border-stone-400 bg-white p-1 dark:border-stone-600 dark:bg-stone-950">
                {otherTasks.map((other) => {
                  const checked = draft.depende_de.includes(other.id);
                  const cycle = !checked && wouldCreateCycle(task.id, other.id, allTasks);
                  return (
                    <label
                      key={other.archivo}
                      title={cycle ? `${other.id} ya depende de esta tarea` : undefined}
                      className={`flex items-center gap-2 px-1 py-0.5 text-xs ${
                        cycle ? "opacity-40" : "hover:bg-stone-200 dark:hover:bg-stone-800"
                      }`}
                    >
                      <input
                        type="checkbox"
                        className="accent-orange-700"
                        checked={checked}
                        disabled={cycle}
                        onChange={() => toggleDependency(other.id)}
                      />
                      <span className="text-stone-500">{other.id}</span>
                      <span className={`truncate ${other.estado === "hecha" ? "line-through" : ""}`}>
                        {other.titulo}
                      </span>
                    </label>
                  );
                })}
              </div>
            </div>
          )}

          <div>
            <label className={label}>Descripción (Markdown)</label>
            <textarea
              rows={6}
              className={`${input} resize-y`}
              value={draft.descripcion}
              onChange={(e) => set("descripcion", e.target.value)}
            />
          </div>

          {!isNew && (
            <p className="text-[11px] text-stone-500">
              Archivo: .planner/tareas/{task.archivo}
              {task.conversaciones.length > 0 && ` · ${task.conversaciones.length} sesión(es) de Claude vinculadas`}
            </p>
          )}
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
          {!isNew && onWorkWithClaude && (
            <button
              type="button"
              disabled={busy}
              title="Abre una sesión nueva de Claude Code apuntando a esta tarea y la deja vinculada"
              className={button}
              onClick={() => run(() => onWorkWithClaude(task))}
            >
              ✳ Trabajar con Claude
            </button>
          )}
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
