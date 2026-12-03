import { useState } from "react";
import type { ProjectEntry, Theme } from "../lib/config";
import { openCapture } from "../lib/extras";
import { useTerminals } from "../lib/terminals";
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
}

const itemBase = "min-w-0 flex-1 truncate px-3 py-1 text-left text-[13px]";
const itemIdle = "text-stone-700 hover:bg-stone-300 dark:text-stone-300 dark:hover:bg-stone-800";
const itemActive = "bg-orange-700 text-white";
const sectionTitle = "px-3 pb-1 text-[11px] uppercase tracking-widest text-stone-500";

export default function Sidebar({
  projects,
  active,
  theme,
  onSelect,
  onToggleTheme,
  onAddFolder,
  onSetHidden,
}: Props) {
  const [showHidden, setShowHidden] = useState(false);
  const { terminals } = useTerminals();
  const timer = useActiveTimer();
  const elapsed = useElapsedSeconds(timer?.inicio ?? null);
  /** Cuántas terminales hay abiertas en la carpeta de un proyecto. */
  const openCount = (path: string) => terminals.filter((t) => t.projectPath === path).length;
  const hiddenCount = projects.filter((p) => p.hidden).length;
  const listed = projects
    .filter((p) => showHidden || !p.hidden)
    .sort((a, b) => a.name.localeCompare(b.name));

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
          {listed.map((project) => {
            const isActive = active.kind === "project" && active.path === project.path;
            return (
              <div key={project.path} className={`group flex ${project.hidden ? "opacity-50" : ""}`}>
                <button
                  title={project.path}
                  className={`${itemBase} ${isActive ? itemActive : itemIdle}`}
                  onClick={() => onSelect({ kind: "project", path: project.path })}
                >
                  {project.name}
                  {openCount(project.path) > 0 && (
                    <span
                      title="Terminales abiertas en este proyecto"
                      className={`ml-2 text-[11px] ${isActive ? "text-white" : "text-orange-700 dark:text-orange-500"}`}
                    >
                      ●{openCount(project.path)}
                    </span>
                  )}
                </button>
                <button
                  title={project.hidden ? "Mostrar proyecto" : "Ocultar proyecto"}
                  className="hidden w-7 shrink-0 text-stone-500 hover:bg-stone-300 hover:text-stone-900 group-hover:block dark:hover:bg-stone-800 dark:hover:text-stone-100"
                  onClick={() => onSetHidden(project.path, !project.hidden)}
                >
                  {project.hidden ? "+" : "×"}
                </button>
              </div>
            );
          })}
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

      <div className="border-t border-stone-300 py-1 dark:border-stone-700">
        <div className="flex">
          <button className={`${itemBase} ${itemIdle}`} onClick={onAddFolder}>
            + Agregar carpeta
          </button>
        </div>
        {hiddenCount > 0 && (
          <div className="flex">
            <button className={`${itemBase} ${itemIdle}`} onClick={() => setShowHidden((v) => !v)}>
              {showHidden ? "Esconder ocultos" : `Ver ocultos (${hiddenCount})`}
            </button>
          </div>
        )}
        <div className="flex">
          <button
            title="Anotar una tarea o idea al vuelo (el atajo de teclado se configura en Ajustes)"
            className={`${itemBase} ${itemIdle}`}
            onClick={() => openCapture().catch(() => {})}
          >
            + Captura rápida
          </button>
        </div>
        <div className="flex">
          <button
            className={`${itemBase} ${
              active.kind === "global" && active.id === "settings" ? itemActive : itemIdle
            }`}
            onClick={() => onSelect({ kind: "global", id: "settings" })}
          >
            Ajustes
          </button>
        </div>
        <div className="flex">
          <button className={`${itemBase} ${itemIdle}`} onClick={onToggleTheme}>
            {theme === "dark" ? "Tema: oscuro" : "Tema: claro"}
          </button>
        </div>
      </div>
    </aside>
  );
}
