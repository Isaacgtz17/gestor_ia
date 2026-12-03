import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { useEffect, useState } from "react";

// ---- Búsqueda global ----

/** "ideas" y "diagramas" son carpetas de versiones anteriores: hoy se tratan como notas. */
export type SearchKind = "proyecto" | "tarea" | "notas" | "ideas" | "diagramas" | "pizarron" | "conversacion";

export interface SearchItem {
  kind: SearchKind;
  projectPath: string;
  title: string;
  /** Texto secundario que también se busca (etiquetas, notas, id). */
  detail: string;
  /** Id de la tarea, nombre del archivo o sessionId, según el tipo. */
  id: string;
}

/** Todo lo buscable de los proyectos dados. La primera vez puede tardar unos segundos. */
export function searchIndex(projectPaths: string[]): Promise<SearchItem[]> {
  return invoke("search_index", { projectPaths });
}

// ---- CLAUDE.md ----

export function claudeMdStatus(projectPath: string): Promise<boolean> {
  return invoke("claude_md_status", { projectPath });
}

/** Agrega o actualiza la sección de Planner en el CLAUDE.md del proyecto. */
export function configureClaudeMd(projectPath: string): Promise<void> {
  return invoke("configure_claude_md", { projectPath });
}

// ---- Avisos de Claude Code (hooks) ----

export function hooksStatus(projectPath: string): Promise<boolean> {
  return invoke("hooks_status", { projectPath });
}

export function uninstallHooks(projectPath: string): Promise<void> {
  return invoke("uninstall_hooks", { projectPath });
}

/** "working" = procesando; "done" = terminó su turno; "waiting" = necesita respuesta o permiso. */
export type ClaudeState = "working" | "done" | "waiting";

export interface ClaudeStateEvent {
  sessionId: string;
  /** "ended" = se cerró ese Claude (`message` trae el motivo). */
  state: ClaudeState | "ended";
  message: string;
  cwd: string;
  /** Id del PTY del panel donde corre, si se abrió desde la app. */
  pane: string;
}

/** Estado de cada sesión de Claude Code, por sessionId (solo en proyectos con avisos instalados). */
export function useClaudeStates(): Record<string, ClaudeState> {
  const [states, setStates] = useState<Record<string, ClaudeState>>({});
  useEffect(() => {
    const unlisten = listen<ClaudeStateEvent>("claude-state", (event) => {
      const { sessionId, state } = event.payload;
      if (!sessionId) return;
      setStates((current) => {
        if (state !== "ended") return { ...current, [sessionId]: state };
        const { [sessionId]: _gone, ...rest } = current;
        return rest;
      });
    });
    return () => {
      unlisten.then((stop) => stop());
    };
  }, []);
  return states;
}

// ---- Ventanas ----

/** Abre la ventanita de captura rápida. */
export function openCapture(): Promise<void> {
  return invoke("open_capture");
}

/** Cambia el atajo global de captura rápida. Falla si otro programa ya lo usa. */
export function setQuickCaptureShortcut(shortcut: string): Promise<void> {
  return invoke("set_quick_capture_shortcut", { shortcut });
}

/** Motivo por el que el atajo actual no funciona, o `null` si está bien. */
export function quickCaptureError(): Promise<string | null> {
  return invoke("quick_capture_error");
}

/** Oculta la ventanita de captura rápida. */
export function hideCapture(): Promise<void> {
  return invoke("hide_capture");
}
