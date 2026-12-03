import { useMemo, useState } from "react";
import { startTaskSession } from "../../lib/claude";
import { useClaudeStates } from "../../lib/extras";
import { useTerminals } from "../../lib/terminals";
import { startTimer, stopTimer, useActiveTimer } from "../../lib/time";
import { saveMilestones, type Milestone } from "../../lib/milestones";
import {
  deleteTask,
  emptyTask,
  PRIORITIES,
  saveTask,
  type Task,
  type TaskStatus,
} from "../../lib/tasks";
import { button, buttonPrimary, input } from "../../lib/ui";
import { useProjectData } from "../../lib/useProjectData";
import MilestonesDialog from "../MilestonesDialog";
import PlannerInit from "../PlannerInit";
import KanbanBoard from "./KanbanBoard";
import type { CardAgent } from "./TaskCard";
import TaskDialog from "./TaskDialog";

/** Pestaña Tareas: inicializar `.planner/`, filtros y tablero Kanban. */
export default function TasksTab({ projectPath }: { projectPath: string }) {
  const { initialized, tasks, fileErrors, milestones, error, setError, reload, patchTask } =
    useProjectData(projectPath);
  const { openTerminal, terminals } = useTerminals();
  const claudeStates = useClaudeStates();

  /** Agente de una tarea: la última sesión que se abrió con "Trabajar con Claude". */
  function agentOf(task: Task): CardAgent | undefined {
    const sessionId = task.conversaciones[task.conversaciones.length - 1];
    if (!sessionId) return undefined;
    return {
      open: terminals.some((t) => t.sessionId === sessionId),
      state: claudeStates[sessionId],
      // Si ya está abierto, esto solo lo enfoca; si no, reanuda la sesión.
      onGo: () =>
        openTerminal({
          kind: "claude",
          title: `${task.id} ${task.titulo}`,
          projectPath,
          sessionId,
          args: ["--resume", sessionId],
        }),
    };
  }
  const timer = useActiveTimer();
  // Solo cuenta el cronómetro si corre para una tarea de este proyecto.
  const activeTimer =
    timer && timer.projectPath === projectPath ? { taskId: timer.tarea, since: timer.inicio } : null;
  const [editing, setEditing] = useState<Task | null>(null);
  const [editingMilestones, setEditingMilestones] = useState(false);
  const [priorityFilter, setPriorityFilter] = useState("");
  const [tagFilter, setTagFilter] = useState<string[]>([]);

  const allTags = useMemo(() => [...new Set(tasks.flatMap((t) => t.etiquetas))].sort(), [tasks]);

  const visibleTasks = tasks.filter(
    (t) =>
      (priorityFilter === "" || t.prioridad === priorityFilter) &&
      (tagFilter.length === 0 || tagFilter.some((tag) => t.etiquetas.includes(tag))),
  );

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

  function handleMove(task: Task, status: TaskStatus) {
    // Se mueve de inmediato en pantalla y luego se guarda en el archivo.
    patchTask(task.archivo, { estado: status });
    saveTask(projectPath, { ...task, estado: status })
      .catch((e) => setError(String(e)))
      .finally(reload);
  }

  function handleToggleTimer(task: Task) {
    // Iniciar en otra tarea detiene y guarda la que estuviera corriendo (solo hay un cronómetro).
    const action = activeTimer?.taskId === task.id ? stopTimer() : startTimer(projectPath, task.id, task.titulo);
    action.catch((e) => setError(String(e)));
  }

  function toggleTag(tag: string) {
    setTagFilter((tags) => (tags.includes(tag) ? tags.filter((t) => t !== tag) : [...tags, tag]));
  }

  if (initialized === null) {
    return <div className="p-5 text-sm text-stone-500">{error ?? "Cargando…"}</div>;
  }

  if (!initialized) {
    return (
      <div className="flex h-full items-center justify-center p-6">
        <PlannerInit projectPath={projectPath} onDone={reload} />
      </div>
    );
  }

  const filtering = priorityFilter !== "" || tagFilter.length > 0;

  return (
    <div className="flex h-full flex-col gap-3 p-4">
      <div className="flex flex-wrap items-center gap-2">
        <button className={buttonPrimary} onClick={() => setEditing(emptyTask())}>
          + Nueva tarea
        </button>
        <button className={button} onClick={() => setEditingMilestones(true)}>
          Hitos ({milestones.length})
        </button>
        <select
          className={`${input} !w-auto`}
          value={priorityFilter}
          onChange={(e) => setPriorityFilter(e.target.value)}
        >
          <option value="">Prioridad: todas</option>
          {PRIORITIES.map((p) => (
            <option key={p.id} value={p.id}>
              Prioridad: {p.label.toLowerCase()}
            </option>
          ))}
        </select>
        {allTags.map((tag) => (
          <button
            key={tag}
            onClick={() => toggleTag(tag)}
            className={`border px-1.5 py-0.5 text-xs ${
              tagFilter.includes(tag)
                ? "border-orange-700 bg-orange-700 text-white"
                : "border-stone-400 text-stone-600 hover:bg-stone-200 dark:border-stone-600 dark:text-stone-400 dark:hover:bg-stone-800"
            }`}
          >
            #{tag}
          </button>
        ))}
        {filtering && (
          <button
            className={button}
            onClick={() => {
              setPriorityFilter("");
              setTagFilter([]);
            }}
          >
            Limpiar filtros
          </button>
        )}
        <span className="ml-auto text-xs text-stone-500">
          {filtering ? `${visibleTasks.length} de ${tasks.length}` : tasks.length} tareas
        </span>
      </div>

      {error && <p className="text-xs text-red-600 dark:text-red-400">{error}</p>}
      {fileErrors.length > 0 && (
        <div className="border border-red-600 px-2 py-1 text-xs text-red-700 dark:text-red-400">
          {fileErrors.map((e) => (
            <p key={e.archivo}>
              No se pudo leer {e.archivo}: {e.error}
            </p>
          ))}
        </div>
      )}

      <div className="min-h-0 flex-1">
        <KanbanBoard
          tasks={visibleTasks}
          allTasks={tasks}
          onOpen={setEditing}
          onMove={handleMove}
          activeTimer={activeTimer}
          onToggleTimer={handleToggleTimer}
          agentOf={agentOf}
        />
      </div>

      {editing && (
        <TaskDialog
          // "key" reinicia el formulario al abrir otra tarea.
          key={editing.archivo || "nueva"}
          task={editing}
          allTasks={tasks}
          milestones={milestones}
          onSave={handleSave}
          onDelete={handleDelete}
          onWorkWithClaude={(task) => startTaskSession(projectPath, task, openTerminal)}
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
