import type { GanttTask } from "frappe-gantt";
import { useMemo, useState } from "react";
import { saveMilestones, type Milestone } from "../../lib/milestones";
import { compareTasks, deleteTask, saveTask, statusOf, toIsoDate, type Task } from "../../lib/tasks";
import { button, buttonPrimary } from "../../lib/ui";
import { useProjectData } from "../../lib/useProjectData";
import MilestonesDialog from "../MilestonesDialog";
import TaskDialog from "../tasks/TaskDialog";
import GanttChart, { type GanttViewMode } from "./GanttChart";

const VIEW_MODES: { id: GanttViewMode; label: string }[] = [
  { id: "Day", label: "Día" },
  { id: "Week", label: "Semana" },
  { id: "Month", label: "Mes" },
];

const LEGEND: { label: string; className: string }[] = [
  { label: "Pendiente", className: "bg-stone-400" },
  { label: "En curso", className: "bg-orange-700" },
  { label: "Bloqueada", className: "bg-red-700" },
  { label: "Hecha", className: "bg-green-700" },
  { label: "Hito", className: "bg-amber-500" },
];

/** Pestaña Timeline: Gantt con tareas (barras), dependencias (flechas) e hitos (marcas). */
export default function TimelineTab({ projectPath }: { projectPath: string }) {
  const { initialized, tasks, milestones, error, setError, reload } = useProjectData(projectPath);
  const [viewMode, setViewMode] = useState<GanttViewMode>("Day");
  const [editing, setEditing] = useState<Task | null>(null);
  const [editingMilestones, setEditingMilestones] = useState(false);

  // Solo entran al Gantt las tareas con al menos una fecha.
  const dated = useMemo(
    () => tasks.filter((t) => t.inicio || t.fin).sort(compareTasks),
    [tasks],
  );
  const undated = tasks.filter((t) => !t.inicio && !t.fin).sort(compareTasks);

  const items = useMemo<GanttTask[]>(() => {
    const datedIds = new Set(dated.map((t) => t.id));
    const taskItems = dated.map((t) => ({
      id: t.id,
      name: `${t.id} ${t.titulo}`,
      start: (t.inicio ?? t.fin)!,
      end: (t.fin ?? t.inicio)!,
      progress: 0,
      // Solo flechas hacia tareas que también están en el gráfico.
      dependencies: t.depende_de.filter((dep) => datedIds.has(dep)),
      custom_class: `estado-${statusOf(t)}`,
    }));
    const milestoneItems = milestones
      .filter((m) => m.fecha && !datedIds.has(m.id))
      .map((m) => ({
        id: m.id,
        name: `◆ ${m.nombre}`,
        start: m.fecha!,
        end: m.fecha!,
        progress: 0,
        dependencies: [],
        custom_class: "gantt-hito",
      }));
    return [...milestoneItems, ...taskItems];
  }, [dated, milestones]);

  async function handleDateChange(id: string, start: Date, end: Date) {
    try {
      const task = tasks.find((t) => t.id === id);
      if (task) {
        await saveTask(projectPath, { ...task, inicio: toIsoDate(start), fin: toIsoDate(end) });
      } else if (milestones.some((m) => m.id === id)) {
        // Un hito es un solo día: se toma el inicio de la barra.
        await saveMilestones(
          projectPath,
          milestones.map((m) => (m.id === id ? { ...m, fecha: toIsoDate(start) } : m)),
        );
      }
    } catch (e) {
      setError(String(e));
    }
    await reload();
  }

  function handleClick(id: string) {
    const task = tasks.find((t) => t.id === id);
    if (task) setEditing(task);
    else if (milestones.some((m) => m.id === id)) setEditingMilestones(true);
  }

  async function handleSave(task: Task) {
    await saveTask(projectPath, task);
    await reload();
  }

  async function handleDelete(task: Task) {
    await deleteTask(projectPath, task.archivo);
    await reload();
  }

  async function handleSaveMilestones(list: Milestone[]) {
    await saveMilestones(projectPath, list);
    await reload();
  }

  if (initialized === null) {
    return <div className="p-5 text-sm text-stone-500">{error ?? "Cargando…"}</div>;
  }
  if (!initialized) {
    return (
      <div className="p-5 text-sm text-stone-500">
        Este proyecto no tiene <code>.planner/</code>. Inicialízalo desde la pestaña Tareas.
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col gap-3 p-4">
      <div className="flex flex-wrap items-center gap-2">
        {VIEW_MODES.map((mode) => (
          <button
            key={mode.id}
            className={mode.id === viewMode ? buttonPrimary : button}
            onClick={() => setViewMode(mode.id)}
          >
            {mode.label}
          </button>
        ))}
        <button className={button} onClick={() => setEditingMilestones(true)}>
          Hitos ({milestones.length})
        </button>
        <div className="ml-auto flex flex-wrap items-center gap-3 text-[11px] text-stone-500">
          {LEGEND.map((item) => (
            <span key={item.label} className="flex items-center gap-1">
              <span className={`inline-block h-2.5 w-2.5 ${item.className}`} />
              {item.label}
            </span>
          ))}
        </div>
      </div>

      {error && <p className="text-xs text-red-600 dark:text-red-400">{error}</p>}

      <div className="min-h-0 flex-1 overflow-auto border border-stone-300 dark:border-stone-700">
        {items.length === 0 ? (
          <p className="p-4 text-xs text-stone-500">
            Nada que mostrar todavía: pon fecha de inicio o fin a alguna tarea, o crea un hito con fecha.
          </p>
        ) : (
          <GanttChart items={items} viewMode={viewMode} onClick={handleClick} onDateChange={handleDateChange} />
        )}
      </div>

      {undated.length > 0 && (
        <div className="max-h-28 overflow-y-auto text-xs">
          <p className="mb-1 text-[11px] uppercase tracking-wider text-stone-500">
            Sin fechas ({undated.length}) — clic para asignar
          </p>
          <div className="flex flex-wrap gap-1.5">
            {undated.map((t) => (
              <button key={t.archivo} className={button + " !normal-case"} onClick={() => setEditing(t)}>
                {t.id} {t.titulo}
              </button>
            ))}
          </div>
        </div>
      )}

      {editing && (
        <TaskDialog
          key={editing.archivo}
          task={editing}
          allTasks={tasks}
          milestones={milestones}
          onSave={handleSave}
          onDelete={handleDelete}
          onClose={() => setEditing(null)}
        />
      )}
      {editingMilestones && (
        <MilestonesDialog
          milestones={milestones}
          onSave={handleSaveMilestones}
          onClose={() => setEditingMilestones(false)}
        />
      )}
    </div>
  );
}
