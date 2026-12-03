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
import type { ProjectEntry, Theme } from "../lib/config";
import { emptyMeta, listConversations, saveConversation } from "../lib/claude";
import { openCapture, useClaudeStates } from "../lib/extras";
import { useTerminals, type TerminalTab } from "../lib/terminals";
import { formatClock, stopTimer, useActiveTimer, useElapsedSeconds } from "../lib/time";
import { GLOBAL_VIEWS, type ActiveView } from "../lib/views";

interface Props {
  projects: ProjectEntry[];
  active: ActiveView;
  theme: Theme;
  onSelect: (view: ActiveView) => void;
  onToggleTheme: () => void;
  onAddFolder: () => void;
  onSetHidden: (path: string, hidden: boolean) => void;
  /** Mueve un proyecto al lugar de otro (arrastrar y soltar). */
  onMove: (fromPath: string, toPath: string) => void;
}

const itemBase = "min-w-0 flex-1 truncate px-3 py-1 text-left text-[13px]";
const itemIdle = "text-stone-700 hover:bg-stone-300 dark:text-stone-300 dark:hover:bg-stone-800";
const itemActive = "bg-orange-700 text-white";
const iconButton = "flex-1 py-1.5 text-center text-sm";
const sectionTitle = "px-3 pb-1 text-[11px] uppercase tracking-widest text-stone-500";

/** Fila de proyecto (con sus agentes) que se puede arrastrar y sirve de destino para soltar otra. */
function SortableProject({ id, children }: { id: string; children: ReactNode }) {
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
        // Solo se mueve en vertical, siguiendo al cursor.
        transform: drag.transform ? `translateY(${drag.transform.y}px)` : undefined,
        position: "relative",
        zIndex: drag.isDragging ? 10 : undefined,
        opacity: drag.isDragging ? 0.7 : undefined,
      }}
      // La línea naranja marca dónde quedará el proyecto al soltarlo.
      className={drop.isOver && !drag.isDragging ? "shadow-[0_-2px_0_0_#c2410c]" : ""}
    >
      {children}
    </div>
  );
}

export default function Sidebar({
  projects,
  active,
  theme,
  onSelect,
  onToggleTheme,
  onAddFolder,
  onSetHidden,
  onMove,
}: Props) {
  const [showHidden, setShowHidden] = useState(false);
  const { terminals, activeId, maximized, openTerminal, setActiveId, renameTerminal } = useTerminals();
  const claudeStates = useClaudeStates();
  /** Agente al que se le está cambiando el nombre (doble clic). */
  const [renaming, setRenaming] = useState<{ id: string; text: string } | null>(null);

  /** Agentes (sesiones de Claude abiertas) de un proyecto. */
  const agentsOf = (path: string) => terminals.filter((t) => t.kind === "claude" && t.projectPath === path);
  /** Todo lo abierto de un proyecto: agentes primero, luego terminales, notas y pizarrones. */
  const panesOf = (path: string) => [
    ...agentsOf(path),
    ...terminals.filter((t) => t.kind !== "claude" && t.projectPath === path),
  ];

  /** Va al escritorio del proyecto y enfoca el panel de ese agente. */
  function goToAgent(agent: TerminalTab) {
    // Normalmente vive en el escritorio de su proyecto; si se llevó a otro, se va a ese.
    if (agent.desk) onSelect({ kind: "project", path: agent.desk });
    setActiveId(agent.id);
  }

  /** Abre un agente nuevo (sesión de Claude con id propio) en el proyecto. */
  function newAgent(project: ProjectEntry) {
    const sessionId = crypto.randomUUID();
    const count = agentsOf(project.path).length;
    onSelect({ kind: "project", path: project.path });
    openTerminal({
      kind: "claude",
      title: count === 0 ? `Claude ${project.name}` : `Claude ${project.name} ${count + 1}`,
      projectPath: project.path,
      sessionId,
      args: ["--session-id", sessionId],
    });
  }

  /** Guarda el nombre nuevo en el panel y, si el proyecto tiene `.planner/`, en sus conversaciones. */
  async function commitRename(agent: TerminalTab) {
    const title = renaming?.text.trim();
    setRenaming(null);
    if (!title || title === agent.title) return;
    renameTerminal(agent.id, title);
    if (!agent.projectPath || !agent.sessionId) return;
    try {
      const metas = await listConversations(agent.projectPath);
      const meta = metas.find((m) => m.sessionId === agent.sessionId) ?? emptyMeta(agent.sessionId);
      await saveConversation(agent.projectPath, { ...meta, nombre: title });
    } catch {
      // Proyecto sin `.planner/`: el nombre queda solo mientras el panel siga abierto.
    }
  }

  /** Marca de estado de un agente (necesita los avisos instalados en el proyecto). */
  function agentMark(agent: TerminalTab) {
    const state = agent.sessionId ? claudeStates[agent.sessionId] : undefined;
    if (state === "waiting") {
      return <span title="Espera tu respuesta o un permiso" className="animate-pulse text-amber-500">●</span>;
    }
    if (state === "done") return <span title="Terminó su turno" className="text-green-600">✓</span>;
    if (state === "working") return <span title="Trabajando" className="text-sky-500">…</span>;
    return <span title="Sin avisos todavía (se activan en la pestaña Claude → Integración)" className="text-stone-500">○</span>;
  }
  const timer = useActiveTimer();
  const elapsed = useElapsedSeconds(timer?.inicio ?? null);
  const hiddenCount = projects.filter((p) => p.hidden).length;
  // `projects` ya viene en el orden a mostrar (a mano o alfabético).
  const shown = projects.filter((p) => showHidden || !p.hidden);
  // Los proyectos con algo abierto (agentes, terminales…) suben al principio de la lista.
  const isBusy = (p: ProjectEntry) => terminals.some((t) => t.projectPath === p.path);
  const listed = [...shown.filter(isBusy), ...shown.filter((p) => !isBusy(p))];
  // Arrastrar solo empieza tras mover unos píxeles, para que un clic normal siga siendo clic.
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));

  function handleDragEnd(event: DragEndEvent) {
    const from = String(event.active.id);
    const to = event.over ? String(event.over.id) : null;
    if (to && to !== from) onMove(from, to);
  }

  return (
    <aside className="flex w-60 shrink-0 flex-col border-r border-stone-300 bg-stone-200 dark:border-stone-700 dark:bg-stone-900">
      <div className="flex items-center border-b border-stone-300 dark:border-stone-700">
        <span className="flex-1 px-3 py-2 text-sm font-bold tracking-widest text-orange-800 dark:text-orange-500">
          [ PLANNER ]
        </span>
        <span
          title="Buscar en todo: tareas, notas, ideas, conversaciones y proyectos"
          className="px-3 text-[11px] text-stone-500"
        >
          Ctrl+K busca
        </span>
      </div>

      <nav className="flex-1 space-y-4 overflow-y-auto py-2">
        <section>
          {GLOBAL_VIEWS.map((view) => {
            const isActive = active.kind === "global" && active.id === view.id;
            return (
              <div key={view.id} className="flex">
                <button
                  className={`${itemBase} ${isActive ? itemActive : itemIdle}`}
                  onClick={() => onSelect({ kind: "global", id: view.id })}
                >
                  {view.label}
                </button>
              </div>
            );
          })}
        </section>

        <section>
          <h2 className={sectionTitle}>Proyectos</h2>
          {listed.length === 0 && <p className="px-3 text-xs text-stone-500">Sin proyectos.</p>}
          <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
          {listed.map((project) => {
            const isActive = active.kind === "project" && active.path === project.path;
            return (
              <SortableProject key={project.path} id={project.path}>
              <div
                title="Arrastra para cambiar el orden"
                className={`group flex ${project.hidden ? "opacity-50" : ""}`}
              >
                <button
                  title={project.path}
                  className={`${itemBase} ${isActive ? itemActive : itemIdle}`}
                  onClick={() => onSelect({ kind: "project", path: project.path })}
                >
                  {project.name}
                </button>
                <button
                  title={project.hidden ? "Mostrar proyecto" : "Ocultar proyecto"}
                  className="hidden w-7 shrink-0 text-stone-500 hover:bg-stone-300 hover:text-stone-900 group-hover:block dark:hover:bg-stone-800 dark:hover:text-stone-100"
                  onClick={() => onSetHidden(project.path, !project.hidden)}
                >
                  {project.hidden ? "+" : "×"}
                </button>
                <button
                  title="Nuevo agente: abre otra sesión de Claude en este proyecto"
                  className="hidden w-7 shrink-0 text-orange-700 hover:bg-stone-300 group-hover:block dark:text-orange-500 dark:hover:bg-stone-800"
                  onClick={() => newAgent(project)}
                >
                  ✳
                </button>
              </div>
              {panesOf(project.path).map((agent) => {
                const isCurrent = isActive && maximized && agent.id === activeId;
                return (
                  <div key={agent.id} className="flex">
                    {renaming?.id === agent.id ? (
                      <input
                        autoFocus
                        onPointerDown={(e) => e.stopPropagation()}
                        className="mx-3 my-0.5 min-w-0 flex-1 border border-orange-600 bg-transparent px-1 text-xs outline-none"
                        value={renaming.text}
                        onChange={(e) => setRenaming({ id: agent.id, text: e.target.value })}
                        onBlur={() => commitRename(agent)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") commitRename(agent);
                          if (e.key === "Escape") setRenaming(null);
                        }}
                      />
                    ) : (
                      <button
                        title={`${agent.title}\nClic: ir a este panel · Doble clic: cambiarle el nombre`}
                        className={`flex min-w-0 flex-1 items-center gap-1.5 py-0.5 pr-2 pl-6 text-left text-xs ${
                          isCurrent
                            ? "bg-stone-300 text-stone-900 dark:bg-stone-800 dark:text-stone-100"
                            : "text-stone-600 hover:bg-stone-300 dark:text-stone-400 dark:hover:bg-stone-800"
                        }`}
                        onClick={() => goToAgent(agent)}
                        onDoubleClick={() => setRenaming({ id: agent.id, text: agent.title })}
                      >
                        <span className="w-3 shrink-0 text-center">
                          {agent.kind === "claude" ? (
                            agentMark(agent)
                          ) : (
                            <span className="text-stone-500">
                              {agent.kind === "shell" ? "›" : agent.doc?.folder === "pizarron" ? "✎" : "▤"}
                            </span>
                          )}
                        </span>
                        <span className="truncate">{agent.title}</span>
                      </button>
                    )}
                  </div>
                );
              })}
              </SortableProject>
            );
          })}
          </DndContext>
          {hiddenCount > 0 && (
            <button
              className="mt-1 w-full px-3 py-0.5 text-left text-[11px] text-stone-500 hover:text-stone-900 dark:hover:text-stone-100"
              onClick={() => setShowHidden((v) => !v)}
            >
              {showHidden ? "Esconder ocultos" : `Ver ocultos (${hiddenCount})`}
            </button>
          )}
        </section>
      </nav>

      {timer && (
        <div className="flex items-stretch border-t border-orange-600 bg-orange-700 text-white">
          <button
            title={`Cronómetro en marcha: ${timer.tarea} ${timer.titulo}\n${timer.projectPath}\nClic para ir al proyecto`}
            className="min-w-0 flex-1 px-3 py-1.5 text-left"
            onClick={() => onSelect({ kind: "project", path: timer.projectPath, tab: "tasks" })}
          >
            <span className="block truncate text-[11px]">
              ⏱ {timer.tarea} {timer.titulo}
            </span>
            <span className="block text-sm font-bold">{formatClock(elapsed)}</span>
          </button>
          <button
            title="Detener y guardar el tiempo"
            className="px-3 text-sm hover:bg-orange-600"
            onClick={() => stopTimer().catch(() => {})}
          >
            ■
          </button>
        </div>
      )}

      {/* Acciones en una sola fila de iconos; el nombre de cada una sale al dejar el ratón encima. */}
      <div className="flex border-t border-stone-300 dark:border-stone-700">
        <button title="Agregar carpeta de proyecto" className={`${iconButton} ${itemIdle}`} onClick={onAddFolder}>
          +
        </button>
        <button
          title="Captura rápida: anotar una tarea o idea al vuelo (el atajo de teclado se configura en Ajustes)"
          className={`${iconButton} ${itemIdle}`}
          onClick={() => openCapture().catch(() => {})}
        >
          ✎
        </button>
        <button
          title="Ajustes"
          className={`${iconButton} ${
            active.kind === "global" && active.id === "settings" ? itemActive : itemIdle
          }`}
          onClick={() => onSelect({ kind: "global", id: "settings" })}
        >
          ⚙
        </button>
        <button
          title={theme === "dark" ? "Tema oscuro (clic para claro)" : "Tema claro (clic para oscuro)"}
          className={`${iconButton} ${itemIdle}`}
          onClick={onToggleTheme}
        >
          {theme === "dark" ? "☾" : "☀"}
        </button>
      </div>
    </aside>
  );
}
