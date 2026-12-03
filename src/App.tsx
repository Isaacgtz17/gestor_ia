import { open } from "@tauri-apps/plugin-dialog";
import { useEffect, useState } from "react";
import Placeholder from "./components/Placeholder";
import ProgressView from "./components/ProgressView";
import ProjectTabs from "./components/ProjectTabs";
import ReportsView from "./components/ReportsView";
import SearchPalette from "./components/SearchPalette";
import SettingsView from "./components/SettingsView";
import type { SearchItem } from "./lib/extras";
import Sidebar from "./components/Sidebar";
import TerminalDock from "./components/terminal/TerminalDock";
import WeekView from "./components/WeekView";
import { TerminalsProvider, useTerminals } from "./lib/terminals";
import { loadConfig, saveConfig, type AppConfig } from "./lib/config";
import {
  addManualProject,
  detectClaudeProjects,
  mergeDetected,
  setProjectHidden,
  watchProject,
} from "./lib/projects";
import { applyTheme } from "./lib/theme";
import { GLOBAL_VIEWS, type ActiveView } from "./lib/views";

export default function App() {
  return (
    <TerminalsProvider>
      <AppShell />
    </TerminalsProvider>
  );
}

function AppShell() {
  const { terminals, maximized, setMaximized, openTerminal } = useTerminals();
  const [searching, setSearching] = useState(false);

  // Ctrl+K abre la búsqueda global desde cualquier parte, incluso con el foco en una terminal.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.ctrlKey && !event.altKey && !event.shiftKey && event.key.toLowerCase() === "k") {
        event.preventDefault();
        event.stopPropagation();
        setSearching((open) => !open);
      }
    };
    // En fase de captura, para ganarle a la terminal (que si no se quedaría con la tecla).
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, []);
  const [config, setConfig] = useState<AppConfig | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [active, setActive] = useState<ActiveView>({ kind: "global", id: "week" });

  // Carga inicial: configuración global + proyectos nuevos detectados en ~/.claude/projects.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        let loaded = await loadConfig();
        const detected = await detectClaudeProjects().catch(() => []);
        const merged = mergeDetected(loaded, detected);
        if (cancelled) return;
        if (merged) {
          loaded = merged;
          await saveConfig(merged);
        }
        applyTheme(loaded.theme);
        setConfig(loaded);
      } catch (e) {
        if (!cancelled) setError(String(e));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // El backend observa `.planner/` solo del proyecto que se está viendo.
  const activePath = active.kind === "project" ? active.path : null;
  useEffect(() => {
    watchProject(activePath).catch((e) => setError(String(e)));
  }, [activePath]);

  /** Actualiza la configuración en memoria y la persiste en disco. */
  function updateConfig(next: AppConfig) {
    setConfig(next);
    saveConfig(next).catch((e) => setError(String(e)));
  }

  function toggleTheme() {
    if (!config) return;
    const theme = config.theme === "dark" ? "light" : "dark";
    applyTheme(theme);
    updateConfig({ ...config, theme });
  }

  async function addFolder() {
    if (!config) return;
    const selected = await open({ directory: true, title: "Elegir carpeta del proyecto" });
    if (typeof selected !== "string") return;
    updateConfig(addManualProject(config, selected));
    setActive({ kind: "project", path: selected });
  }

  function setHidden(path: string, hidden: boolean) {
    if (!config) return;
    updateConfig(setProjectHidden(config, path, hidden));
    // Si se oculta el proyecto que se está viendo, volver a una vista global.
    if (hidden && activePath === path) setActive({ kind: "global", id: "week" });
  }

  if (!config) {
    return (
      <div className="flex h-full items-center justify-center bg-stone-50 p-6 text-sm text-stone-600 dark:bg-stone-950 dark:text-stone-400">
        {error ? `No se pudo cargar la configuración: ${error}` : "Cargando…"}
      </div>
    );
  }

  const activeProject = activePath ? config.projects.find((p) => p.path === activePath) : undefined;
  const activeGlobal =
    active.kind === "global" ? GLOBAL_VIEWS.find((v) => v.id === active.id) : undefined;
  // Dos vistas exclusivas dentro de un proyecto: el escritorio de paneles (con el proyecto
  // reducido a una barra compacta) o una pestaña a pantalla completa. Nunca las dos a la vez.
  const compact = maximized && !!activeProject;

  /** Abre lo elegido en la búsqueda global. */
  function handleSearchPick(item: SearchItem) {
    setSearching(false);
    const path = item.projectPath;
    if (item.kind === "tarea") {
      openProjectTasks(path);
      return;
    }
    // Lo demás se abre en el escritorio del proyecto.
    setActive({ kind: "project", path });
    setMaximized(true);
    if (item.kind === "conversacion") {
      openTerminal({
        kind: "claude",
        title: item.title || "Claude",
        projectPath: path,
        sessionId: item.id,
        args: ["--resume", item.id],
      });
    } else if (item.kind !== "proyecto") {
      openTerminal({
        kind: "doc",
        title: item.title,
        projectPath: path,
        doc: { folder: item.kind, name: item.id },
        docMode: "preview",
        reuseKey: `doc:${path}:${item.kind}:${item.id}`,
      });
    }
  }

  function openSettings() {
    setActive({ kind: "global", id: "settings" });
    setMaximized(false);
  }

  /** Desde una vista global: abrir el proyecto directo en su tablero de tareas. */
  function openProjectTasks(path: string) {
    setActive({ kind: "project", path, tab: "tasks" });
    setMaximized(false);
  }

  return (
    <div className="flex h-full bg-stone-50 text-stone-900 dark:bg-stone-950 dark:text-stone-100">
      <Sidebar
        projects={config.projects}
        active={active}
        theme={config.theme}
        onSelect={(view) => {
          setActive(view);
          // Un proyecto se abre en su escritorio, salvo que se pida una pestaña concreta;
          // las vistas globales necesitan toda el área.
          setMaximized(view.kind === "project" && !view.tab);
        }}
        onToggleTheme={toggleTheme}
        onAddFolder={addFolder}
        onSetHidden={setHidden}
      />

      <main className="relative flex min-w-0 flex-1 flex-col">
        {error && (
          <div className="flex items-center gap-3 bg-red-700 px-4 py-1.5 text-xs text-white">
            <span className="flex-1">Error: {error}</span>
            <button onClick={() => setError(null)}>×</button>
          </div>
        )}
        <div className={compact ? "shrink-0" : "min-h-0 flex-1"}>
          {activeProject ? (
            // "key" reinicia la pestaña activa al cambiar de proyecto.
            <ProjectTabs
              key={activeProject.path}
              project={activeProject}
              compact={compact}
              paneCount={terminals.length}
              initialTab={active.kind === "project" ? active.tab : undefined}
              reportSettings={config.reports}
              onOpenSettings={openSettings}
              onRestore={() => setMaximized(false)}
              onDesktop={() => setMaximized(true)}
            />
          ) : activeGlobal?.id === "progress" ? (
            <ProgressView projects={config.projects.filter((p) => !p.hidden)} onOpenProject={openProjectTasks} />
          ) : activeGlobal?.id === "week" ? (
            <WeekView projects={config.projects.filter((p) => !p.hidden)} onOpenProject={openProjectTasks} />
          ) : activeGlobal?.id === "reports" ? (
            <ReportsView projectPath={null} settings={config.reports} onOpenSettings={openSettings} />
          ) : active.kind === "global" && active.id === "settings" ? (
            <SettingsView config={config} onChange={updateConfig} />
          ) : (
            <Placeholder title={activeGlobal?.label ?? "Planner"} stage={activeGlobal?.stage ?? 1} />
          )}
        </div>
        <TerminalDock
          projectPath={activeProject?.path ?? null}
          projectName={activeProject?.name ?? null}
          fill={compact}
        />
      </main>

      {searching && (
        <SearchPalette
          projects={config.projects.filter((p) => !p.hidden)}
          onPick={handleSearchPick}
          onClose={() => setSearching(false)}
        />
      )}
    </div>
  );
}
