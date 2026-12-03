import { useState } from "react";
import { nextMilestoneId, type Milestone } from "../lib/milestones";
import { button, buttonDanger, buttonPrimary, input } from "../lib/ui";

interface Props {
  milestones: Milestone[];
  onSave: (milestones: Milestone[]) => Promise<void>;
  onClose: () => void;
}

/** Ventana para crear, editar y borrar los hitos del proyecto. */
export default function MilestonesDialog({ milestones, onSave, onClose }: Props) {
  const [draft, setDraft] = useState<Milestone[]>(milestones);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function update(id: string, patch: Partial<Milestone>) {
    setDraft((list) => list.map((m) => (m.id === id ? { ...m, ...patch } : m)));
  }

  function add() {
    setDraft((list) => [...list, { id: nextMilestoneId(list), nombre: "", fecha: null, descripcion: "" }]);
  }

  async function handleSave() {
    if (draft.some((m) => m.nombre.trim() === "")) {
      setError("Todos los hitos necesitan un nombre.");
      return;
    }
    setBusy(true);
    try {
      await onSave(draft.map((m) => ({ ...m, nombre: m.nombre.trim() })));
      onClose();
    } catch (e) {
      setError(String(e));
      setBusy(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-20 flex items-center justify-center bg-black/50 p-6"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <div
        onKeyDown={(e) => e.key === "Escape" && onClose()}
        className="flex max-h-full w-full max-w-2xl flex-col border border-stone-400 bg-stone-50 dark:border-stone-600 dark:bg-stone-900"
      >
        <div className="border-b border-stone-300 px-4 py-2 text-xs uppercase tracking-wider text-stone-600 dark:border-stone-700 dark:text-stone-400">
          Hitos del proyecto
        </div>

        <div className="space-y-2 overflow-y-auto p-4">
          {draft.length === 0 && <p className="text-xs text-stone-500">Todavía no hay hitos.</p>}
          {draft.map((m) => (
            <div key={m.id} className="flex items-center gap-2">
              <span className="w-12 shrink-0 text-xs text-stone-500">{m.id}</span>
              <input
                className={input}
                placeholder="Nombre"
                value={m.nombre}
                onChange={(e) => update(m.id, { nombre: e.target.value })}
              />
              <input
                type="date"
                className={`${input} !w-40 shrink-0`}
                value={m.fecha ?? ""}
                onChange={(e) => update(m.id, { fecha: e.target.value || null })}
              />
              <input
                className={input}
                placeholder="Descripción"
                value={m.descripcion}
                onChange={(e) => update(m.id, { descripcion: e.target.value })}
              />
              <button
                type="button"
                title="Borrar hito"
                className={buttonDanger}
                onClick={() => setDraft((list) => list.filter((x) => x.id !== m.id))}
              >
                ×
              </button>
            </div>
          ))}
          {error && <p className="text-xs text-red-600 dark:text-red-400">{error}</p>}
        </div>

        <div className="flex items-center gap-2 border-t border-stone-300 px-4 py-2 dark:border-stone-700">
          <button type="button" className={button} onClick={add}>
            + Hito
          </button>
          <div className="flex-1" />
          <button type="button" className={button} onClick={onClose}>
            Cancelar
          </button>
          <button type="button" disabled={busy} className={buttonPrimary} onClick={handleSave}>
            Guardar
          </button>
        </div>
      </div>
    </div>
  );
}
