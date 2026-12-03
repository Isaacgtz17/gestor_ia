import { useState } from "react";
import type { ProjectEntry } from "../lib/config";
import { PROJECT_TABS, type ProjectTabId } from "../lib/views";
import ClaudeTab from "./claude/ClaudeTab";
import Placeholder from "./Placeholder";
import TasksTab from "./tasks/TasksTab";
import TimelineTab from "./timeline/TimelineTab";

interface Props {
  project: ProjectEntry;
  /**
   * Las terminales están maximizadas: solo se muestra una barra compacta con el
   * nombre del proyecto y las pestañas, sin contenido.
   */
  compact: boolean;
  /** Se llama al elegir una pestaña en modo compacto, para volver a mostrar el contenido. */
  onRestore: () => void;
}

/** Área de un proyecto: encabezado, barra de pestañas y contenido de la pestaña activa. */
export default function ProjectTabs({ project, compact, onRestore }: Props) {
  const [activeTab, setActiveTab] = useState<ProjectTabId>("tasks");
  const current = PROJECT_TABS.find((t) => t.id === activeTab) ?? PROJECT_TABS[0];

  const tabButtons = PROJECT_TABS.map((tab) => (
    <button
      key={tab.id}
      title={compact ? `Ir a ${tab.label} (restaura el tamaño de las terminales)` : undefined}
      onClick={() => {
        setActiveTab(tab.id);
        if (compact) onRestore();
      }}
      className={`-mb-px border-b-2 px-3 py-1.5 text-xs uppercase tracking-wide ${
        tab.id === activeTab && !compact
          ? "border-orange-700 font-bold text-orange-800 dark:text-orange-400"
          : "border-transparent text-stone-600 hover:text-stone-900 dark:text-stone-400 dark:hover:text-stone-100"
      }`}
    >
      {tab.label}
    </button>
  ));

  if (compact) {
    return (
      <div className="flex items-center gap-3 px-3">
        <span className="shrink-0 text-sm font-bold text-stone-900 dark:text-stone-100" title={project.path}>
          {project.name}
        </span>
        <div className="flex min-w-0 gap-0.5 overflow-x-auto">{tabButtons}</div>
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col">
      <header className="px-4 pt-3">
        <h1 className="text-base font-bold text-stone-900 dark:text-stone-100">{project.name}</h1>
        <p className="truncate text-[11px] text-stone-500">{project.path}</p>
      </header>

      <div className="mt-2 flex gap-0.5 border-b border-stone-300 px-3 dark:border-stone-700">{tabButtons}</div>

      <div className="min-h-0 flex-1">
        {activeTab === "tasks" ? (
          <TasksTab projectPath={project.path} />
        ) : activeTab === "timeline" ? (
          <TimelineTab projectPath={project.path} />
        ) : activeTab === "claude" ? (
          <ClaudeTab projectPath={project.path} projectName={project.name} />
        ) : (
          <Placeholder title={current.label} stage={current.stage} />
        )}
      </div>
    </div>
  );
}
