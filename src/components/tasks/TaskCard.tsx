import { useDraggable } from "@dnd-kit/core";
import { isOverdue, type Task } from "../../lib/tasks";

const PRIORITY_STYLE: Record<string, string> = {
  alta: "bg-orange-700 text-white",
  media: "bg-stone-300 text-stone-800 dark:bg-stone-700 dark:text-stone-200",
  baja: "border border-stone-400 text-stone-500 dark:border-stone-600",
};

interface BodyProps {
  task: Task;
  /** Ids de dependencias sin terminar: la tarea se muestra como bloqueada. */
  blockedBy?: string[];
}

/** Contenido visual de la tarjeta (se reutiliza para la copia que sigue al cursor). */
export function TaskCardBody({ task, blockedBy = [] }: BodyProps) {
  const overdue = isOverdue(task);
  const blocked = blockedBy.length > 0 && task.estado !== "hecha";
  return (
    <div
      className={`border bg-white p-2 dark:bg-stone-900 ${
        blocked
          ? "border-dashed border-red-600 dark:border-red-500"
          : "border-stone-300 dark:border-stone-700"
      }`}
    >
      <div className="flex items-center justify-between gap-2 text-[11px]">
        <span className="text-stone-500">{task.id}</span>
        <span className={`px-1.5 uppercase ${PRIORITY_STYLE[task.prioridad] ?? PRIORITY_STYLE.media}`}>
          {task.prioridad}
        </span>
      </div>
      <p className="mt-1 text-sm break-words text-stone-900 dark:text-stone-100">{task.titulo}</p>
      {blocked && (
        <p className="mt-1 text-[11px] text-red-700 dark:text-red-400">
          Bloqueada: espera {blockedBy.join(", ")}
        </p>
      )}
      {(task.fin || task.hito || task.etiquetas.length > 0) && (
        <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px]">
          {task.fin && (
            <span className={overdue ? "font-bold text-red-600 dark:text-red-400" : "text-stone-500"}>
              {overdue ? "! " : ""}
              {task.fin}
            </span>
          )}
          {task.hito && <span className="text-stone-500">◆ {task.hito}</span>}
          {task.etiquetas.map((tag) => (
            <span key={tag} className="text-orange-800 dark:text-orange-400">
              #{tag}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

interface Props extends BodyProps {
  onOpen: (task: Task) => void;
}

/** Tarjeta arrastrable. Un clic (sin arrastrar) abre la edición. */
export default function TaskCard({ task, blockedBy, onOpen }: Props) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({ id: task.archivo });
  return (
    <div
      ref={setNodeRef}
      {...attributes}
      {...listeners}
      onClick={() => onOpen(task)}
      className={`cursor-grab hover:outline hover:outline-1 hover:outline-orange-600 ${
        isDragging ? "opacity-30" : ""
      }`}
    >
      <TaskCardBody task={task} blockedBy={blockedBy} />
    </div>
  );
}
