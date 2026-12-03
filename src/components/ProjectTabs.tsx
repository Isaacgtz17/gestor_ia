import {
  closestCenter,
  DndContext,
  PointerSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import { useState, type ReactNode } from "react";
import type { ProjectEntry } from "../lib/config";
import { newDocContent } from "../lib/docs";
import { PROJECT_TABS, type ProjectTabId } from "../lib/views";
import ClaudeTab from "./claude/ClaudeTab";
import Placeholder from "./Placeholder";
import TasksTab from "./tasks/TasksTab";
import TimelineTab from "./timeline/TimelineTab";
import TimeTab from "./time/TimeTab";
import DocsTab, { type DocFolderOption } from "./docs/DocsTab";
import WhiteboardTab from "./whiteboard/WhiteboardTab";

// Notas muestra también las ideas enviadas desde el pizarrón y los diagramas (Mermaid) que
// ya existieran: la pestaña Diagramas se quitó porque para dibujar está el pizarrón.
const NOTE_FOLDERS: DocFolderOption[] = [
  { id: "notas", label: "Notas" },
  { id: "ideas", label: "Ideas" },
  { id: "diagramas", label: "Diagramas" },
];

const noteTemplate = (title: string) => newDocContent("notas", title);

/** Pestaña de la barra que se puede arrastrar para cambiarla de lugar. */
function SortableTab({ id, children }: { id: string; children: ReactNode }) {
  const drag = useDraggable({ id });
  const drop = useDroppable({ id });
  return (
    <div
      ref={(node) => {
        drag.setNodeRef(node);
        drop.setNodeRef(node);
      }}
      {...drag.listeners}
      style={{
        // Solo se mueve en horizontal, siguiendo al cursor.
        transform: drag.transform ? `translateX(${drag.transform.x}px)` : undefined,
        position: "relative",
        zIndex: drag.isDragging ? 10 : undefined,
        opacity: drag.isDragging ? 0.7 : undefined,
      }}
      // La línea naranja marca dónde quedará la pestaña al soltarla.
      className={`shrink-0 ${drop.isOver && !drag.isDragging ? "shadow-[-2px_0_0_0_#c2410c]" : ""}`}
    >
      {children}
    </div>
  );
}

interface Props {
  project: ProjectEntry;
  /** Pestañas a mostrar, ya en el orden elegido por el usuario. */
  tabs: { id: ProjectTabId; label: string }[];
  /** Mueve una pestaña al lugar de otra (arrastrar y soltar). */
  onMoveTab: (from: string, to: string) => void;
  /**
   * Las terminales están maximizadas: solo se muestra una barra compacta con el
   * nombre del proyecto y las pestañas, sin contenido.
   */
  compact: boolean;
  /** Se llama al elegir una pestaña en modo compacto, para volver a mostrar el contenido. */
  onRestore: () => void;
  /** Vuelve al escritorio de paneles. */
  onDesktop: () => void;
  /** Paneles abiertos en total (se muestra junto a "Escritorio"). */
  paneCount: number;
  /** Pestaña con la que se abre el proyecto. */
  initialTab?: ProjectTabId;
}

/** Área de un proyecto: encabezado, barra de pestañas y contenido de la pestaña activa. */
export default function ProjectTabs({
  project,
  tabs,
  onMoveTab,
  compact,
  onRestore,
  onDesktop,
  paneCount,
  initialTab,
}: Props) {
  const [activeTab, setActiveTab] = useState<ProjectTabId>(initialTab ?? "tasks");
  const current = PROJECT_TABS.find((t) => t.id === activeTab) ?? PROJECT_TABS[0];
  /** Dentro de la pestaña Tiempo: el plan (calendario) o las horas trabajadas. */
  const [timeView, setTimeView] = useState<"plan" | "hours">("plan");
  // Arrastrar solo empieza tras mover unos píxeles, para que un clic normal siga siendo clic.
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));

  function handleDragEnd(event: DragEndEvent) {
    const from = String(event.active.id);
    const to = event.over ? String(event.over.id) : null;
    if (to && to !== from) onMoveTab(from, to);
  }

  const desktopButton = (
    <button
      key="desktop"
      title="Escritorio: terminales, Claude, notas y pizarrones en paneles"
      onClick={onDesktop}
      className={`shrink-0 border-b-2 px-3 py-1.5 text-xs uppercase tracking-wide ${
        compact
          ? "border-orange-700 font-bold text-orange-800 dark:text-orange-400"
          : "border-transparent text-stone-600 hover:text-stone-900 dark:text-stone-400 dark:hover:text-stone-100"
      }`}
    >
      ▦ Escritorio
      {paneCount > 0 && (
        <span title="Paneles abiertos (siguen activos aunque estés en otra pestaña)"> ·{paneCount}</span>
      )}
    </button>
  );

  const tabButtons = tabs.map((tab) => (
    <SortableTab key={tab.id} id={tab.id}>
    <button
      title={`${tab.label} · arrastra para cambiarla de lugar (mostrar u ocultar pestañas: Ajustes)`}
      onClick={() => {
        setActiveTab(tab.id);
        if (compact) onRestore();
      }}
      className={`shrink-0 border-b-2 px-3 py-1.5 text-xs uppercase tracking-wide ${
        tab.id === activeTab && !compact
          ? "border-orange-700 font-bold text-orange-800 dark:text-orange-400"
          : "border-transparent text-stone-600 hover:text-stone-900 dark:text-stone-400 dark:hover:text-stone-100"
      }`}
    >
      {tab.label}
    </button>
    </SortableTab>
  ));

  // La misma barra en el escritorio y en las pestañas: así nada salta de lugar al cambiar.
  // (La ruta completa del proyecto sale al dejar el ratón sobre su nombre.)
  const bar = (
    <div className="flex shrink-0 items-center gap-3 px-3">
      <span className="shrink-0 text-sm font-bold text-stone-900 dark:text-stone-100" title={project.path}>
        {project.name}
      </span>
      <div className="flex min-w-0 gap-0.5 overflow-hidden">
        {desktopButton}
        <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
          {tabButtons}
        </DndContext>
      </div>
    </div>
  );

  if (compact) return bar;

  return (
    <div className="flex h-full flex-col">
      {bar}
      <div className="shrink-0 border-b border-stone-300 dark:border-stone-700" />

      <div className="min-h-0 flex-1">
        {activeTab === "tasks" ? (
          <TasksTab projectPath={project.path} />
        ) : activeTab === "timeline" ? (
          <div className="flex h-full flex-col">
            <div className="flex shrink-0 gap-1 px-3 pt-2">
              {(
                [
                  ["plan", "Plan", "Calendario de tareas e hitos: qué toca y cuándo"],
                  ["hours", "Horas trabajadas", "Tiempo real por tarea: cronómetro y sesiones de Claude"],
                ] as const
              ).map(([id, text, help]) => (
                <button
                  key={id}
                  title={help}
                  onClick={() => setTimeView(id)}
                  className={`border px-3 py-1 text-xs ${
                    timeView === id
                      ? "border-orange-700 bg-orange-700 text-white"
                      : "border-stone-400 text-stone-600 hover:text-stone-900 dark:border-stone-600 dark:text-stone-400 dark:hover:text-stone-100"
                  }`}
                >
                  {text}
                </button>
              ))}
            </div>
            <div className="min-h-0 flex-1">
              {timeView === "plan" ? (
                <TimelineTab projectPath={project.path} />
              ) : (
                <TimeTab projectPath={project.path} />
              )}
            </div>
          </div>
        ) : activeTab === "claude" ? (
          <ClaudeTab projectPath={project.path} projectName={project.name} />
        ) : activeTab === "notes" ? (
          <DocsTab key="notes" projectPath={project.path} folders={NOTE_FOLDERS} template={noteTemplate} />
        ) : activeTab === "whiteboard" ? (
          <WhiteboardTab projectPath={project.path} />
        ) : (
          <Placeholder title={current.label} stage={current.stage} />
        )}
      </div>
    </div>
  );
}
