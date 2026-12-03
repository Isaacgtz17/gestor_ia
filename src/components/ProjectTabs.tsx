import { useState } from "react";
import type { ProjectEntry, ReportsConfig } from "../lib/config";
import ReportsView from "./ReportsView";
import { newDocContent } from "../lib/docs";
import { PROJECT_TABS, type ProjectTabId } from "../lib/views";
import ClaudeTab from "./claude/ClaudeTab";
import Placeholder from "./Placeholder";
import TasksTab from "./tasks/TasksTab";
import TimelineTab from "./timeline/TimelineTab";
import TimeTab from "./time/TimeTab";
import DocsTab, { type DocFolderOption } from "./docs/DocsTab";
import WhiteboardTab from "./whiteboard/WhiteboardTab";

// Notas muestra también las ideas enviadas desde el pizarrón.
const NOTE_FOLDERS: DocFolderOption[] = [
  { id: "notas", label: "Notas" },
  { id: "ideas", label: "Ideas" },
];
const DIAGRAM_FOLDERS: DocFolderOption[] = [{ id: "diagramas", label: "Diagramas" }];

const noteTemplate = (title: string) => newDocContent("notas", title);
const diagramTemplate = (title: string) => newDocContent("diagramas", title);

interface Props {
  project: ProjectEntry;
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
  reportSettings: ReportsConfig;
  onOpenSettings: () => void;
}

/** Área de un proyecto: encabezado, barra de pestañas y contenido de la pestaña activa. */
export default function ProjectTabs({
  project,
  compact,
  onRestore,
  onDesktop,
  paneCount,
  initialTab,
  reportSettings,
  onOpenSettings,
}: Props) {
  const [activeTab, setActiveTab] = useState<ProjectTabId>(initialTab ?? "tasks");
  const current = PROJECT_TABS.find((t) => t.id === activeTab) ?? PROJECT_TABS[0];

  const desktopButton = (
    <button
      key="desktop"
      title="Escritorio: terminales, Claude, notas, diagramas y pizarrones en paneles"
      onClick={onDesktop}
      className={`${compact ? "" : "-mb-px"} shrink-0 border-b-2 px-3 py-1.5 text-xs uppercase tracking-wide ${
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

  const tabButtons = PROJECT_TABS.map((tab) => (
    <button
      key={tab.id}
      title={compact ? `Ver ${tab.label} a pantalla completa (los paneles siguen abiertos)` : undefined}
      onClick={() => {
        setActiveTab(tab.id);
        if (compact) onRestore();
      }}
      className={`${compact ? "" : "-mb-px"} shrink-0 border-b-2 px-3 py-1.5 text-xs uppercase tracking-wide ${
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
        <div className="flex min-w-0 gap-0.5 overflow-hidden">
          {desktopButton}
          {tabButtons}
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col">
      <header className="px-4 pt-3">
        <h1 className="text-base font-bold text-stone-900 dark:text-stone-100">{project.name}</h1>
        <p className="truncate text-[11px] text-stone-500">{project.path}</p>
      </header>

      <div className="mt-2 flex gap-0.5 border-b border-stone-300 px-3 dark:border-stone-700">
        {desktopButton}
        {tabButtons}
      </div>

      <div className="min-h-0 flex-1">
        {activeTab === "tasks" ? (
          <TasksTab projectPath={project.path} />
        ) : activeTab === "timeline" ? (
          <TimelineTab projectPath={project.path} />
        ) : activeTab === "claude" ? (
          <ClaudeTab projectPath={project.path} projectName={project.name} />
        ) : activeTab === "notes" ? (
          <DocsTab key="notes" projectPath={project.path} folders={NOTE_FOLDERS} template={noteTemplate} />
        ) : activeTab === "diagrams" ? (
          <DocsTab
            key="diagrams"
            projectPath={project.path}
            folders={DIAGRAM_FOLDERS}
            template={diagramTemplate}
            allowMermaidImport
          />
        ) : activeTab === "whiteboard" ? (
          <WhiteboardTab projectPath={project.path} />
        ) : activeTab === "time" ? (
          <TimeTab projectPath={project.path} />
        ) : activeTab === "reports" ? (
          <ReportsView projectPath={project.path} settings={reportSettings} onOpenSettings={onOpenSettings} />
        ) : (
          <Placeholder title={current.label} stage={current.stage} />
        )}
      </div>
    </div>
  );
}
