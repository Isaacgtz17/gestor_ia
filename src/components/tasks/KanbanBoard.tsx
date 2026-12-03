import {
  DndContext,
  DragOverlay,
  PointerSensor,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import { useState } from "react";
import { pendingDeps } from "../../lib/deps";
import { compareTasks, STATUSES, statusOf, type Task, type TaskStatus } from "../../lib/tasks";
import TaskCard, { TaskCardBody, type CardAgent } from "./TaskCard";

interface Props {
  /** Tareas a mostrar (ya filtradas). */
  tasks: Task[];
  /** Todas las tareas del proyecto, para resolver dependencias aunque estén filtradas. */
  allTasks: Task[];
  onOpen: (task: Task) => void;
  onMove: (task: Task, status: TaskStatus) => void;
  /** Tarea con el cronómetro corriendo en este proyecto, y desde cuándo. */
  activeTimer: { taskId: string; since: string } | null;
  onToggleTimer: (task: Task) => void;
  /** Agente vinculado a una tarea, si lo tiene. */
  agentOf: (task: Task) => CardAgent | undefined;
}

function Column({
  status,
  label,
  tasks,
  allTasks,
  onOpen,
  activeTimer,
  onToggleTimer,
  agentOf,
}: Pick<Props, "tasks" | "allTasks" | "onOpen" | "activeTimer" | "onToggleTimer" | "agentOf"> & {
  status: TaskStatus;
  label: string;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: status });
  return (
    <div
      ref={setNodeRef}
      className={`flex min-h-0 min-w-52 flex-1 flex-col border ${
        isOver
          ? "border-orange-600 bg-orange-50 dark:bg-orange-950/30"
          : "border-stone-300 bg-stone-100 dark:border-stone-700 dark:bg-stone-900/40"
      }`}
    >
      <div className="flex items-center justify-between border-b border-stone-300 px-2 py-1.5 text-[11px] uppercase tracking-wider text-stone-600 dark:border-stone-700 dark:text-stone-400">
        <span>{label}</span>
        <span>{tasks.length}</span>
      </div>
      <div className="flex-1 space-y-2 overflow-y-auto p-2">
        {tasks.map((task) => (
          <TaskCard
            key={task.archivo}
            task={task}
            blockedBy={pendingDeps(task, allTasks).map((d) => d.id)}
            timer={{
              runningSince: activeTimer?.taskId === task.id ? activeTimer.since : null,
              onToggle: () => onToggleTimer(task),
            }}
            agent={agentOf(task)}
            onOpen={onOpen}
          />
        ))}
      </div>
    </div>
  );
}

/** Tablero con una columna por estado. Arrastrar una tarjeta a otra columna cambia su estado. */
export default function KanbanBoard({ tasks, allTasks, onOpen, onMove, activeTimer, onToggleTimer, agentOf }: Props) {
  const [dragging, setDragging] = useState<Task | null>(null);
  // Hay que mover 5 px para iniciar el arrastre; así un clic normal abre la tarea.
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }));

  function handleDragStart(event: DragStartEvent) {
    setDragging(tasks.find((t) => t.archivo === event.active.id) ?? null);
  }

  function handleDragEnd(event: DragEndEvent) {
    const task = dragging;
    setDragging(null);
    const target = event.over?.id as TaskStatus | undefined;
    if (task && target && statusOf(task) !== target) onMove(task, target);
  }

  return (
    <DndContext
      sensors={sensors}
      onDragStart={handleDragStart}
      onDragEnd={handleDragEnd}
      onDragCancel={() => setDragging(null)}
    >
      <div className="flex h-full gap-3 overflow-x-auto">
        {STATUSES.map((status) => (
          <Column
            key={status.id}
            status={status.id}
            label={status.label}
            tasks={tasks.filter((t) => statusOf(t) === status.id).sort(compareTasks)}
            allTasks={allTasks}
            onOpen={onOpen}
            activeTimer={activeTimer}
            onToggleTimer={onToggleTimer}
            agentOf={agentOf}
          />
        ))}
      </div>
      <DragOverlay>
        {dragging && (
          <TaskCardBody task={dragging} blockedBy={pendingDeps(dragging, allTasks).map((d) => d.id)} />
        )}
      </DragOverlay>
    </DndContext>
  );
}
