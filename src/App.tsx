import { listen } from "@tauri-apps/api/event";
import { open } from "@tauri-apps/plugin-dialog";
import { useEffect, useRef, useState } from "react";
import ProjectTabs from "./components/ProjectTabs";
import ReportsView from "./components/ReportsView";
import SearchPalette from "./components/SearchPalette";
import SettingsView from "./components/SettingsView";
import type { SearchItem } from "./lib/extras";
import Sidebar from "./components/Sidebar";
import TerminalDock from "./components/terminal/TerminalDock";
import WeekView from "./components/WeekView";
import { TerminalsProvider, useTerminals } from "./lib/terminals";
import { playWaitSound, type ClaudeStateEvent } from "./lib/extras";
import { loadConfig, saveConfig, type AppConfig } from "./lib/config";
import {
  addManualProject,
  detectClaudeProjects,
  mergeDetected,
  moveProject,
  orderedProjects,
  setProjectColor,
  setProjectHidden,
  watchProject,
} from "./lib/projects";
import { useFileDrop } from "./lib/fileDrop";
import { assignColors, colorsByPath } from "./lib/projectColor";
import { applyTheme } from "./lib/theme";
import { GLOBAL_VIEWS, moveTab, visibleTabs, type ActiveView } from "./lib/views";

export default function App() {
  return (
    <TerminalsProvider>
      <AppShell />
    </TerminalsProvider>
  );
}

/** Dónde se guarda el último proyecto que se estaba viendo. */
const LAST_PROJECT_KEY = "brakt.lastProject";

function AppShell() {
  const { deskTerminals, maximized, setMaximized, setDesk, openTerminal } = useTerminals();
  const [searching, setSearching] = useState(false);
  // Soltar archivos sobre una terminal escribe su ruta.
  useFileDrop();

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
  /** Vista en la que se estaba antes de abrir Ajustes. */
  const beforeSettings = useRef<{ view: ActiveView; maximized: boolean } | null>(null);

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
        // Se vuelve al proyecto en el que se estaba al cerrar la app, si sigue en la lista.
        const last = localStorage.getItem(LAST_PROJECT_KEY);
        if (last && loaded.projects.some((p) => p.path === last && !p.hidden)) {
          setActive({ kind: "project", path: last });
        }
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

  // Cada proyecto tiene su propio escritorio de paneles: al cambiar de proyecto, cambia el escritorio.
  useEffect(() => {
    setDesk(activePath ?? "");
  }, [activePath, setDesk]);

  // Se recuerda dónde se estaba, para abrir ahí la próxima vez (solo cuando ya cargó la lista).
  const loaded = config !== null;
  useEffect(() => {
    if (loaded) localStorage.setItem(LAST_PROJECT_KEY, activePath ?? "");
  }, [loaded, activePath]);

  // Cada proyecto recibe un color propio la primera vez que aparece (y queda guardado).
  useEffect(() => {
    const colored = config && assignColors(config);
    if (colored) updateConfig(colored);
  }, [config]);

  // Sonido opcional (Ajustes) cuando un agente pasa a esperar respuesta.
  const waitSound = config?.waitSound === true;
  useEffect(() => {
    if (!waitSound) return;
    const stop = listen<ClaudeStateEvent>("claude-state", (event) => {
      if (event.payload.state === "waiting") playWaitSound();
    });
    return () => {
      stop.then((off) => off());
    };
  }, [waitSound]);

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

  const inSettings = active.kind === "global" && active.id === "settings";

  function openSettings() {
    // Se recuerda dónde estabas para volver ahí al cerrar Ajustes.
    if (!inSettings) beforeSettings.current = { view: active, maximized };
    setActive({ kind: "global", id: "settings" });
    setMaximized(false);
  }

  function closeSettings() {
    const back = beforeSettings.current ?? { view: { kind: "global", id: "week" } as ActiveView, maximized: false };
    setActive(back.view);
    setMaximized(back.maximized);
  }

  /** Desde una vista global: abrir el proyecto directo en su tablero de tareas. */
  function openProjectTasks(path: string) {
    setActive({ kind: "project", path, tab: "tasks" });
    setMaximized(false);
  }

  return (
    <div className="flex h-full bg-stone-50 text-stone-900 dark:bg-stone-950 dark:text-stone-100">
      <Sidebar
        projects={orderedProjects(config)}
        onMove={(from, to) => updateConfig(moveProject(config, from, to))}
        active={active}
        theme={config.theme}
        onSelect={(view) => {
          // El engrane abre Ajustes; si ya están abiertos, los cierra.
          if (view.kind === "global" && view.id === "settings") {
            if (inSettings) closeSettings();
            else openSettings();
            return;
          }
          setActive(view);
          // Un proyecto se abre en su escritorio, salvo que se pida una pestaña concreta;
          // las vistas globales necesitan toda el área.
          setMaximized(view.kind === "project" && !view.tab);
        }}
        onToggleTheme={toggleTheme}
        onAddFolder={addFolder}
        onSetHidden={setHidden}
        onSetColor={(path, color) => updateConfig(setProjectColor(config, path, color))}
        autoFold={config.autoFold === true}
        checkUpdates={config.checkUpdates !== false}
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
              tabs={visibleTabs(config)}
              onMoveTab={(from, to) => updateConfig(moveTab(config, from, to))}
              compact={compact}
              paneCount={deskTerminals.length}
              initialTab={active.kind === "project" ? active.tab : undefined}
              onRestore={() => setMaximized(false)}
              onDesktop={() => setMaximized(true)}
            />
          ) : activeGlobal?.id === "week" ? (
            <WeekView projects={config.projects.filter((p) => !p.hidden)} onOpenProject={openProjectTasks} />
          ) : activeGlobal?.id === "reports" ? (
            <ReportsView
              projects={orderedProjects(config).filter((p) => !p.hidden)}
              settings={config.reports}
              onOpenSettings={openSettings}
            />
          ) : active.kind === "global" && active.id === "settings" ? (
            <SettingsView config={config} onChange={updateConfig} onClose={closeSettings} />
          ) : null}
        </div>
        <TerminalDock
          projectPath={activeProject?.path ?? null}
          projectName={activeProject?.name ?? null}
          fill={compact}
          colors={colorsByPath(config.projects)}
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
