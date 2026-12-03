import { useDraggable } from "@dnd-kit/core";
import type { ClaudeState } from "../../lib/extras";
import { isOverdue, type Task } from "../../lib/tasks";
import { formatClock, useElapsedSeconds } from "../../lib/time";

const PRIORITY_STYLE: Record<string, string> = {
  alta: "bg-orange-700 text-white",
  media: "bg-stone-300 text-stone-800 dark:bg-stone-700 dark:text-stone-200",
  baja: "border border-stone-400 text-stone-500 dark:border-stone-600",
};

/** Cronómetro de la tarjeta: si está corriendo, desde cuándo, y cómo alternarlo. */
export interface CardTimer {
  /** Inicio del cronómetro si corre para esta tarea; `null` si no. */
  runningSince: string | null;
  onToggle: () => void;
}

/** Agente (sesión de Claude) vinculado a la tarea con "Trabajar con Claude". */
export interface CardAgent {
  /** Tiene un panel abierto ahora mismo. */
  open: boolean;
  state?: ClaudeState;
  /** Va a su panel; si está cerrado, reanuda la sesión. */
  onGo: () => void;
}

interface BodyProps {
  task: Task;
  agent?: CardAgent;
  /** Ids de dependencias sin terminar: la tarea se muestra como bloqueada. */
  blockedBy?: string[];
  timer?: CardTimer;
}

/** Botón de cronómetro: ▶ para iniciar; con el tiempo corriendo, ■ para detener. */
function TimerButton({ timer }: { timer: CardTimer }) {
  const seconds = useElapsedSeconds(timer.runningSince);
  const running = timer.runningSince !== null;
  return (
    <button
      title={running ? "Detener cronómetro y guardar el tiempo" : "Iniciar cronómetro en esta tarea"}
      // Que el clic no abra la tarea ni empiece a arrastrar la tarjeta.
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation();
        timer.onToggle();
      }}
      className={`px-1 ${
        running ? "bg-orange-700 text-white" : "text-stone-400 hover:text-orange-700 dark:hover:text-orange-400"
      }`}
    >
      {running ? `■ ${formatClock(seconds)}` : "▶"}
    </button>
  );
}

/** Marca del agente de la tarea, con los mismos símbolos que la barra lateral. */
function AgentButton({ agent }: { agent: CardAgent }) {
  const [mark, color, text] = !agent.open
    ? ["✳", "text-stone-400", "Agente cerrado: reanudar su sesión"]
    : agent.state === "waiting"
      ? ["●", "animate-pulse text-amber-500", "El agente te espera: ir a él"]
      : agent.state === "working"
        ? ["…", "text-sky-500", "El agente está trabajando: ir a él"]
        : agent.state === "done"
          ? ["✓", "text-green-500", "El agente terminó: ir a él"]
          : ["✳", "text-orange-600", "Ir al agente de esta tarea"];
  return (
    <button
      title={text}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation();
        agent.onGo();
      }}
      className={`px-1 font-bold hover:bg-stone-200 dark:hover:bg-stone-800 ${color}`}
    >
      {mark}
    </button>
  );
}

/** Contenido visual de la tarjeta (se reutiliza para la copia que sigue al cursor). */
export function TaskCardBody({ task, blockedBy = [], timer, agent }: BodyProps) {
  const overdue = isOverdue(task);
  const blocked = blockedBy.length > 0 && task.estado !== "hecha";
  return (
    <div
      className={`border bg-white p-2 dark:bg-stone-900 ${
        timer?.runningSince
          ? "border-orange-600"
          : blocked
            ? "border-dashed border-red-600 dark:border-red-500"
            : "border-stone-300 dark:border-stone-700"
      }`}
    >
      <div className="flex items-center justify-between gap-2 text-[11px]">
        <span className="flex items-center gap-1.5 text-stone-500">
          {task.id}
          {timer && <TimerButton timer={timer} />}
          {agent && <AgentButton agent={agent} />}
        </span>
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
export default function TaskCard({ task, blockedBy, timer, agent, onOpen }: Props) {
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
      <TaskCardBody task={task} blockedBy={blockedBy} timer={timer} agent={agent} />
    </div>
  );
}
