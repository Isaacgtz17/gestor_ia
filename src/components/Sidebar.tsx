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
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { ProjectEntry, Theme } from "../lib/config";
import { useRemoteNews } from "../lib/gitRemote";
import { emptyMeta, isolatedAgentOptions, listConversations, saveConversation } from "../lib/claude";
import { openCapture, useAgentInfo, type AgentInfo } from "../lib/extras";
import { loadCollapsed, saveCollapsed, shortTitle } from "../lib/paneTitle";
import { colorChoices, projectColor } from "../lib/projectColor";
import { openInBrowser } from "../lib/git";
import {
  clampSidebarWidth,
  loadSidebarHidden,
  loadSidebarWidth,
  saveSidebarHidden,
  saveSidebarWidth,
  SIDEBAR_DEFAULT,
} from "../lib/sidebarWidth";
import { APP_VERSION, useNewVersion } from "../lib/updates";
import { isAgent, useTerminals, type TerminalTab } from "../lib/terminals";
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
  /** Cambia el color con el que se reconoce un proyecto. */
  onSetColor: (path: string, color: string) => void;
  /** Al cambiar de proyecto, plegar los paneles de los demás (Ajustes). */
  autoFold: boolean;
  /** Preguntar a GitHub una vez al día si hay versión nueva (Ajustes). */
  checkUpdates: boolean;
}

const itemBase = "min-w-0 flex-1 truncate px-3 py-1 text-left text-[13px]";
const itemIdle = "text-stone-700 hover:bg-stone-300 dark:text-stone-300 dark:hover:bg-stone-800";
const itemActive = "bg-orange-700 text-white";
const iconButton = "flex-1 py-1.5 text-center text-sm";
const sectionTitle = "px-3 pb-1 text-[11px] uppercase tracking-widest text-stone-500";

/** Fila de proyecto (con sus agentes) que se puede arrastrar y sirve de destino para soltar otra. */
function SortableProject({ id, color, children }: { id: string; color: string; children: ReactNode }) {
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
        // Franja con el color del proyecto: abarca su renglón y los de sus paneles.
        borderLeft: `4px solid ${color}`,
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
  onSetColor,
  autoFold,
  checkUpdates,
}: Props) {
  const newVersion = useNewVersion(checkUpdates);
  /** Barra escondida (Alt+B): queda una tira delgada para volver a abrirla. */
  const [barHidden, setBarHidden] = useState(loadSidebarHidden);
  function toggleBar() {
    setBarHidden((current) => {
      saveSidebarHidden(!current);
      return !current;
    });
  }
  const [showHidden, setShowHidden] = useState(false);
  /** Proyectos con sus paneles plegados: siguen abiertos, solo no se listan. */
  const [collapsed, setCollapsed] = useState<string[]>(loadCollapsed);
  function toggleCollapsed(path: string) {
    setCollapsed((current) => {
      const next = current.includes(path) ? current.filter((p) => p !== path) : [...current, path];
      saveCollapsed(next);
      return next;
    });
  }
  /** Ancho de la barra: se cambia arrastrando su borde derecho. */
  const [width, setWidth] = useState(loadSidebarWidth);
  const resizing = useRef(false);
  /** Menú de clic derecho de un proyecto (las acciones que antes eran botones). */
  const [menu, setMenu] = useState<{ x: number; y: number; project: ProjectEntry } | null>(null);
  /** "Cerrar paneles" del menú pide un segundo clic: se pierde lo que esté corriendo. */
  const [closingAll, setClosingAll] = useState(false);
  useEffect(() => {
    setClosingAll(false);
    if (!menu) return;
    const close = () => setMenu(null);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    window.addEventListener("pointerdown", close);
    window.addEventListener("blur", close);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", close);
      window.removeEventListener("blur", close);
      window.removeEventListener("keydown", onKey);
    };
  }, [menu]);
  /** Aviso corto bajo la lista (p. ej. un proyecto sin git no admite agentes aislados). */
  const [notice, setNotice] = useState<string | null>(null);
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), 6000);
    return () => window.clearTimeout(timer);
  }, [notice]);
  const { terminals, activeId, maximized, openTerminal, closeTerminal, setActiveId, renameTerminal } = useTerminals();
  const agentInfo = useAgentInfo();
  /** Agente al que se le está cambiando el nombre (doble clic). */
  const [renaming, setRenaming] = useState<{ id: string; text: string } | null>(null);
  /** Panel cuyo cierre espera un segundo clic (terminales y agentes que están trabajando). */
  const [closing, setClosing] = useState<string | null>(null);

  /** Agentes (sesiones de Claude abiertas) de un proyecto. */
  const agentsOf = (path: string) => terminals.filter((t) => isAgent(t) && t.projectPath === path);
  /** Todo lo abierto de un proyecto: agentes primero, luego terminales, notas y pizarrones. */
  const panesOf = (path: string) => [
    ...agentsOf(path),
    ...terminals.filter((t) => !isAgent(t) && t.projectPath === path),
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

  /** Abre un agente aislado: trabaja en su propia copia del proyecto para no chocar con otros. */
  function newIsolatedAgent(project: ProjectEntry) {
    onSelect({ kind: "project", path: project.path });
    isolatedAgentOptions(project.path, project.name)
      .then((options) => openTerminal(options))
      .catch((e) => setNotice(String(e)));
  }

  /** Abre una terminal PowerShell en la carpeta del proyecto. */
  function newShell(project: ProjectEntry) {
    onSelect({ kind: "project", path: project.path });
    openTerminal({ kind: "shell", title: `PS ${project.name}`, projectPath: project.path });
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

  const infoOf = (agent: TerminalTab) => (agent.sessionId ? agentInfo[agent.sessionId] : undefined);
  // Avisos de "terminó" que ya viste (se guarda el aviso mismo: uno nuevo vuelve a contar).
  const [seen, setSeen] = useState<Record<string, AgentInfo>>({});
  const isUnseenDone = (t: TerminalTab) => {
    const info = infoOf(t);
    return info?.state === "done" && seen[t.sessionId ?? ""] !== info;
  };
  // Al estar viendo un agente que terminó, su aviso queda visto.
  const viewedPath = active.kind === "project" ? active.path : null;
  const viewed = maximized ? terminals.find((t) => t.id === activeId && t.desk === viewedPath) : undefined;
  const viewedInfo = viewed ? infoOf(viewed) : undefined;
  useEffect(() => {
    const sessionId = viewed?.sessionId;
    if (sessionId && viewedInfo?.state === "done") {
      setSeen((current) => (current[sessionId] === viewedInfo ? current : { ...current, [sessionId]: viewedInfo }));
    }
  }, [viewed?.sessionId, viewedInfo]);

  /** Agentes que te necesitan, de todos los proyectos: primero los que esperan, luego los que terminaron. */
  const waiting = terminals.filter((t) => isAgent(t) && infoOf(t)?.state === "waiting");
  const attention = [...waiting, ...terminals.filter((t) => isAgent(t) && isUnseenDone(t))];

  /** Va al siguiente agente que te necesita (después del que se está viendo, si es uno de ellos). */
  function goToWaiting() {
    if (attention.length === 0) return;
    const at = attention.findIndex((t) => t.id === activeId);
    goToAgent(attention[(at + 1) % attention.length]);
  }

  /** Marca de estado de un agente. */
  function agentMark(agent: TerminalTab) {
    const state = infoOf(agent)?.state;
    if (state === "waiting") {
      return <span title="Espera tu respuesta o un permiso" className="animate-pulse text-amber-500">●</span>;
    }
    if (state === "done") {
      // Verde vivo mientras no lo hayas visto; apagado después.
      return isUnseenDone(agent) ? (
        <span title="Terminó: falta que lo veas" className="font-bold text-green-500">✓</span>
      ) : (
        <span title="Terminó su turno" className="text-stone-500">✓</span>
      );
    }
    if (state === "working") return <span title="Trabajando" className="text-sky-500">…</span>;
    return <span title="Sin actividad todavía" className="text-stone-500">○</span>;
  }
  const timer = useActiveTimer();
  const elapsed = useElapsedSeconds(timer?.inicio ?? null);
  const hiddenCount = projects.filter((p) => p.hidden).length;
  // Commits que alguien subió al remoto y faltan por traer, por proyecto visible.
  const remoteNews = useRemoteNews(projects.filter((p) => !p.hidden).map((p) => p.path));
  // `projects` ya viene en el orden a mostrar (a mano o alfabético).
  const shown = projects.filter((p) => showHidden || !p.hidden);
  // Los proyectos con algo abierto (agentes, terminales…) suben al principio de la lista.
  const isBusy = (p: ProjectEntry) => terminals.some((t) => t.projectPath === p.path);
  const listed = [...shown.filter(isBusy), ...shown.filter((p) => !isBusy(p))];
  // Arrastrar solo empieza tras mover unos píxeles, para que un clic normal siga siendo clic.
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));

  // Atajos con Alt, para no soltar el teclado. Se guardan en una referencia para que el
  // escucha (que se registra una sola vez) use siempre los datos del último dibujado.
  const activePath = active.kind === "project" ? active.path : null;
  // Plegado solo: al entrar a un proyecto se despliega el suyo y se pliegan los demás.
  const projectPaths = projects.map((p) => p.path).join("\n");
  useEffect(() => {
    if (!autoFold || !activePath) return;
    const next = projectPaths.split("\n").filter((path) => path && path !== activePath);
    setCollapsed(next);
    saveCollapsed(next);
  }, [autoFold, activePath, projectPaths]);

  const shortcuts = useRef<(event: KeyboardEvent) => boolean>(() => false);
  shortcuts.current = (event) => {
    const key = event.key.toLowerCase();
    if (key === "b") {
      toggleBar();
      return true;
    }
    if (key === "e") {
      goToWaiting();
      return true;
    }
    if (key === "arrowup" || key === "arrowdown") {
      // En el editor de notas Alt+flecha mueve el renglón: ahí no se toca.
      if ((event.target as HTMLElement | null)?.closest?.(".cm-editor")) return false;
      const visible = listed.filter((p) => !p.hidden);
      if (visible.length === 0) return true;
      const at = visible.findIndex((p) => p.path === activePath);
      const step = key === "arrowdown" ? 1 : -1;
      const next = at === -1 ? 0 : (at + step + visible.length) % visible.length;
      onSelect({ kind: "project", path: visible[next].path });
      return true;
    }
    const project = projects.find((p) => p.path === activePath);
    if (!project) return false;
    if (key === "n") {
      newAgent(project);
      return true;
    }
    if (key === "t") {
      newShell(project);
      return true;
    }
    if (key === "a") {
      newIsolatedAgent(project);
      return true;
    }
    if (/^[1-9]$/.test(key)) {
      const pane = panesOf(project.path)[Number(key) - 1];
      if (pane) goToAgent(pane);
      return true;
    }
    return false;
  };
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      // Solo Alt: con Ctrl sería AltGr, que sirve para escribir símbolos.
      if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      if (shortcuts.current(event)) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    // En fase de captura, para ganarle a la terminal.
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, []);

  function handleDragEnd(event: DragEndEvent) {
    const from = String(event.active.id);
    const to = event.over ? String(event.over.id) : null;
    if (to && to !== from) onMove(from, to);
  }

  if (barHidden) {
    // Tira delgada: un clic (o Alt+B) devuelve la barra. Sigue avisando si un agente te necesita.
    return (
      <button
        title={`Mostrar la barra (Alt+B)${
          attention.length > 0
            ? `\nEsperan respuesta: ${waiting.length} · Terminaron: ${attention.length - waiting.length}`
            : ""
        }`}
        className={`flex w-4 shrink-0 flex-col items-center gap-1 border-r border-stone-300 bg-stone-200 pt-2 text-[11px] text-stone-500 hover:bg-stone-300 dark:border-stone-700 dark:bg-stone-900 dark:hover:bg-stone-800`}
        onClick={toggleBar}
      >
        <span>›</span>
        {waiting.length > 0 ? (
          <span className="animate-pulse text-amber-500">●</span>
        ) : (
          attention.length > 0 && <span className="font-bold text-green-500">✓</span>
        )}
      </button>
    );
  }

  return (
    <aside
      style={{ width }}
      className="relative flex shrink-0 flex-col border-r border-stone-300 bg-stone-200 dark:border-stone-700 dark:bg-stone-900"
    >
      {/* Borde derecho: arrastrar cambia el ancho; doble clic lo devuelve al de fábrica. */}
      <div
        title="Arrastra para cambiar el ancho · Doble clic: ancho normal"
        className="absolute top-0 -right-0.5 bottom-0 z-20 w-1.5 cursor-col-resize hover:bg-orange-700/60"
        onPointerDown={(e) => {
          resizing.current = true;
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          if (resizing.current) setWidth(clampSidebarWidth(e.clientX));
        }}
        onPointerUp={(e) => {
          if (!resizing.current) return;
          resizing.current = false;
          saveSidebarWidth(clampSidebarWidth(e.clientX));
        }}
        onDoubleClick={() => {
          setWidth(SIDEBAR_DEFAULT);
          saveSidebarWidth(SIDEBAR_DEFAULT);
        }}
      />
      <div className="flex items-center border-b border-stone-300 dark:border-stone-700">
        <span className="min-w-0 flex-1 truncate px-3 py-2 text-sm font-bold tracking-widest whitespace-nowrap text-orange-800 dark:text-orange-500">
          [ BRAKT ]
        </span>
        {attention.length > 0 && (
          <button
            title={`Esperan respuesta: ${waiting.length} · Terminaron: ${attention.length - waiting.length}. Ir al siguiente (Alt+E)`}
            className={`shrink-0 px-2 text-xs font-bold whitespace-nowrap ${
              waiting.length > 0 ? "animate-pulse text-amber-500 hover:text-amber-400" : "text-green-500 hover:text-green-400"
            }`}
            onClick={goToWaiting}
          >
            {waiting.length > 0 ? "●" : "✓"} {attention.length}
          </button>
        )}
        <span
          title={"Buscar en todo: tareas, notas, conversaciones y proyectos\n\nAtajos:\nAlt+1…9  ir a un panel del proyecto\nAlt+N  nuevo agente\nAlt+A  agente aislado (su propia copia)\nAlt+T  nueva terminal\nAlt+E  ir al agente que espera o terminó\nAlt+↑ / ↓  cambiar de proyecto\nAlt+B  esconder o mostrar esta barra"}
          className="shrink-0 pr-3 pl-1 text-[11px] whitespace-nowrap text-stone-500"
        >
          Ctrl+K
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
            const panes = panesOf(project.path);
            const folded = collapsed.includes(project.path);
            const waitingHere = panes.filter((t) => isAgent(t) && infoOf(t)?.state === "waiting").length;
            const doneHere = panes.some((t) => isAgent(t) && isUnseenDone(t));
            return (
              <SortableProject key={project.path} id={project.path} color={projectColor(project)}>
              <div
                title="Clic derecho: más acciones · Arrastra para cambiar el orden"
                className={`group flex ${project.hidden ? "opacity-50" : ""}`}
                onContextMenu={(e) => {
                  e.preventDefault();
                  setMenu({ x: e.clientX, y: e.clientY, project });
                }}
              >
                <button
                  title={`${project.path}${panes.length > 0 ? " · Doble clic: plegar o desplegar sus paneles" : ""}`}
                  className={`${itemBase} ${isActive ? itemActive : itemIdle}`}
                  onClick={() => onSelect({ kind: "project", path: project.path })}
                  onDoubleClick={() => panes.length > 0 && toggleCollapsed(project.path)}
                >
                  {project.name}
                  {remoteNews[project.path] > 0 && (
                    <span
                      title={`Hay ${remoteNews[project.path]} commits nuevos en el remoto: pestaña Git → pull`}
                      className={`ml-2 text-[11px] font-normal ${isActive ? "text-white" : "text-sky-500"}`}
                    >
                      ↓{remoteNews[project.path]}
                    </span>
                  )}
                </button>
                {panes.length > 0 && (
                  <button
                    title={
                      folded
                        ? `Mostrar sus ${panes.length} paneles${waitingHere > 0 ? ` (${waitingHere} esperan)` : ""}`
                        : "Plegar sus paneles (siguen abiertos)"
                    }
                    className={`shrink-0 px-1.5 text-[11px] whitespace-nowrap ${
                      isActive ? "bg-orange-700 text-white hover:bg-orange-600" : `text-stone-500 ${itemIdle}`
                    }`}
                    onClick={() => toggleCollapsed(project.path)}
                  >
                    {/* Plegado, el proyecto sigue avisando si un agente te necesita. */}
                    {folded && waitingHere > 0 && (
                      <span className={`animate-pulse ${isActive ? "" : "text-amber-500"}`}>● </span>
                    )}
                    {folded && waitingHere === 0 && doneHere && (
                      <span className={`font-bold ${isActive ? "" : "text-green-500"}`}>✓ </span>
                    )}
                    {folded ? `▸ ${panes.length}` : "▾"}
                  </button>
                )}
                {/* Solo queda a la vista la acción de todos los días; el resto va en el clic derecho. */}
                <button
                  title="Nuevo agente en este proyecto (Alt+N en el proyecto abierto) · Clic derecho: más acciones"
                  className="hidden w-7 shrink-0 text-orange-700 hover:bg-stone-300 group-hover:block dark:text-orange-500 dark:hover:bg-stone-800"
                  onClick={() => newAgent(project)}
                >
                  ✳
                </button>
              </div>
              {!folded && panes.map((agent, index) => {
                const isCurrent = isActive && maximized && agent.id === activeId;
                const info = isAgent(agent) ? infoOf(agent) : undefined;
                return (
                  <div
                    key={agent.id}
                    className="group/pane flex"
                    onMouseLeave={() => closing === agent.id && setClosing(null)}
                  >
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
                        title={`${agent.title}${agent.worktree ? `\nAislado: trabaja en su copia (rama worktree-${agent.worktree}). Clic derecho en su panel → Traer sus cambios.` : ""}${info?.message ? `\n${info.message}` : ""}\nClic: ir a este panel · Doble clic: cambiarle el nombre`}
                        className={`flex min-w-0 flex-1 flex-wrap items-center gap-x-1.5 py-0.5 pr-2 pl-6 text-left text-xs ${
                          isCurrent
                            ? "bg-stone-300 text-stone-900 dark:bg-stone-800 dark:text-stone-100"
                            : "text-stone-600 hover:bg-stone-300 dark:text-stone-400 dark:hover:bg-stone-800"
                        }`}
                        onClick={() => goToAgent(agent)}
                        onDoubleClick={() => setRenaming({ id: agent.id, text: agent.title })}
                      >
                        <span className="w-3 shrink-0 text-center">
                          {isAgent(agent) ? (
                            agentMark(agent)
                          ) : (
                            <span className="text-stone-500">
                              {agent.kind === "shell" ? "›" : agent.doc?.folder === "pizarron" ? "✎" : "▤"}
                            </span>
                          )}
                        </span>
                        <span className="min-w-0 flex-1 truncate">{shortTitle(agent.title, project.name)}</span>
                        {/* Número para ir con Alt+N, solo en el proyecto que se está viendo. */}
                        {isActive && index < 9 && <span className="text-[10px] text-stone-500">{index + 1}</span>}
                        {/* Solo cuando te necesita se muestra qué pide; lo demás va en la ayuda. */}
                        {info?.state === "waiting" && info.message && (
                          <span className="w-full truncate pl-[18px] text-[11px] text-amber-600 dark:text-amber-500">
                            {info.message}
                          </span>
                        )}
                      </button>
                    )}
                    {renaming?.id !== agent.id &&
                      (() => {
                        // Lo que se perdería sin aviso pide un segundo clic.
                        const risky = agent.kind === "shell" || info?.state === "working";
                        const asking = closing === agent.id;
                        return (
                          <button
                            title={
                              agent.kind === "doc"
                                ? "Cerrar este panel"
                                : isAgent(agent)
                                  ? "Cerrar este agente (su sesión se puede reanudar desde Sesiones)"
                                  : "Cerrar esta terminal (termina lo que esté corriendo)"
                            }
                            className={`shrink-0 px-1.5 text-xs whitespace-nowrap hover:bg-stone-300 hover:text-red-500 dark:hover:bg-stone-800 ${
                              asking ? "text-red-500" : "hidden text-stone-500 group-hover/pane:block"
                            }`}
                            onClick={() => {
                              if (risky && !asking) {
                                setClosing(agent.id);
                                return;
                              }
                              setClosing(null);
                              closeTerminal(agent.id);
                            }}
                          >
                            {asking ? "¿cerrar?" : "×"}
                          </button>
                        );
                      })()}
                  </div>
                );
              })}
              </SortableProject>
            );
          })}
          </DndContext>
          {notice && <p className="px-3 pt-1 text-[11px] text-amber-600 dark:text-amber-500">{notice}</p>}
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

      {menu && (
        <div
          className="fixed z-30 w-56 border border-stone-400 bg-stone-100 py-1 text-xs shadow-lg dark:border-stone-600 dark:bg-stone-900"
          style={{
            left: Math.max(4, Math.min(menu.x, window.innerWidth - 228)),
            top: Math.max(4, Math.min(menu.y, window.innerHeight - 220)),
          }}
          // Que el clic dentro del menú no lo cierre antes de ejecutar la opción.
          onPointerDown={(e) => e.stopPropagation()}
          onClick={() => setMenu(null)}
        >
          {(
            [
              ["✳ Nuevo agente", "Alt+N", () => newAgent(menu.project)],
              ["⑂ Agente aislado", "Alt+A", () => newIsolatedAgent(menu.project)],
              ["› Nueva terminal", "Alt+T", () => newShell(menu.project)],
              [
                menu.project.hidden ? "+ Mostrar proyecto" : "× Ocultar proyecto",
                "",
                () => onSetHidden(menu.project.path, !menu.project.hidden),
              ],
            ] as const
          ).map(([label, keys, run]) => (
            <button
              key={label}
              title={
                label.startsWith("⑂")
                  ? "Trabaja en su propia copia para no chocar con otros agentes"
                  : keys
                    ? "El atajo vale en el proyecto abierto"
                    : undefined
              }
              className={`flex w-full justify-between px-3 py-1 text-left ${itemIdle}`}
              onClick={run}
            >
              <span>{label}</span>
              <span className="text-[10px] text-stone-500">{keys}</span>
            </button>
          ))}
          {(() => {
            const panes = panesOf(menu.project.path);
            if (panes.length === 0) return null;
            return (
              <button
                title="Cierra todos los agentes, terminales y notas abiertas de este proyecto. Las sesiones de Claude se pueden reanudar desde Sesiones; lo que corra en una terminal se pierde."
                className={`flex w-full justify-between px-3 py-1 text-left ${
                  closingAll ? "text-red-500" : ""
                } ${itemIdle}`}
                onClick={(e) => {
                  if (!closingAll) {
                    // Primer clic: solo pregunta, sin cerrar el menú.
                    e.stopPropagation();
                    setClosingAll(true);
                    return;
                  }
                  panes.forEach((pane) => closeTerminal(pane.id));
                }}
              >
                <span>{closingAll ? `¿cerrar ${panes.length}?` : "■ Cerrar paneles"}</span>
                <span className="text-[10px] text-stone-500">{closingAll ? "" : panes.length}</span>
              </button>
            );
          })()}
          <div
            title="Color para reconocer este proyecto: su franja aquí y en sus paneles. Solo salen los que no usa otro proyecto."
            className="mt-1 flex flex-wrap items-center gap-1.5 border-t border-stone-300 px-3 pt-2 pb-1 dark:border-stone-700"
          >
            {colorChoices(projects, menu.project.path).map((color) => (
              <button
                key={color}
                className={`h-4 w-4 shrink-0 ${
                  projectColor(menu.project) === color ? "outline outline-2 outline-offset-1 outline-stone-500" : ""
                }`}
                style={{ background: color }}
                onClick={() => onSetColor(menu.project.path, color)}
              />
            ))}
          </div>
        </div>
      )}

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

      {newVersion && (
        <button
          title={`Hay una versión nueva de Brakt: ${newVersion.version} (tienes la ${APP_VERSION}).\nClic: abrir la página de descarga. Se instala encima sin tocar tus datos.`}
          className="border-t border-stone-300 px-3 py-1 text-left text-[11px] text-sky-600 hover:bg-stone-300 dark:border-stone-700 dark:text-sky-500 dark:hover:bg-stone-800"
          onClick={() => openInBrowser(newVersion.url).catch((e) => setNotice(String(e)))}
        >
          ↑ {newVersion.version}
        </button>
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
