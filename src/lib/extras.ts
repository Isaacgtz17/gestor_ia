import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { useEffect, useMemo, useState } from "react";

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
/** Aplica ya, en los proyectos que tienen la sección de CLAUDE.md, si Claude mantiene las tareas. */
export function setClaudeManagesTasks(active: boolean): Promise<void> {
  return invoke("set_claude_manages_tasks", { active });
}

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

/** Lo último que se sabe de un agente: su estado y una línea de contexto. */
export interface AgentInfo {
  state: ClaudeState;
  /** Qué pide (si espera), qué le encargaste (si trabaja) o lo último que dijo (si terminó). */
  message: string;
}

/** Aviso interno: el usuario contestó en la terminal de esa sesión (ver TerminalView). */
const ANSWERED_EVENT = "brakt-agent-answered";

/** Lo llama la terminal cuando se contesta un permiso o una pregunta de Claude. */
export function markAnswered(sessionId: string) {
  window.dispatchEvent(new CustomEvent(ANSWERED_EVENT, { detail: sessionId }));
}

/** Estado y contexto de cada agente, por sessionId. */
export function useAgentInfo(): Record<string, AgentInfo> {
  const [info, setInfo] = useState<Record<string, AgentInfo>>({});
  useEffect(() => {
    const unlisten = listen<ClaudeStateEvent>("claude-state", (event) => {
      const { sessionId, state, message } = event.payload;
      if (!sessionId) return;
      setInfo((current) => {
        if (state !== "ended") return { ...current, [sessionId]: { state, message } };
        const { [sessionId]: _gone, ...rest } = current;
        return rest;
      });
    });
    // Tras aprobar un permiso Claude no avisa hasta acabar el turno: se da por hecho que sigue.
    const onAnswered = (event: Event) => {
      const sessionId = (event as CustomEvent<string>).detail;
      setInfo((current) =>
        current[sessionId]?.state === "waiting"
          ? { ...current, [sessionId]: { state: "working", message: "" } }
          : current,
      );
    };
    window.addEventListener(ANSWERED_EVENT, onAnswered);
    return () => {
      unlisten.then((stop) => stop());
      window.removeEventListener(ANSWERED_EVENT, onAnswered);
    };
  }, []);
  return info;
}

/** Solo el estado de cada agente, por sessionId. */
export function useClaudeStates(): Record<string, ClaudeState> {
  const info = useAgentInfo();
  return useMemo(
    () => Object.fromEntries(Object.entries(info).map(([id, agent]) => [id, agent.state])),
    [info],
  );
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

/** Dos tonos cortos: un agente espera respuesta. Se genera aquí, sin archivo de sonido. */
export function playWaitSound() {
  try {
    const audio = new AudioContext();
    [660, 880].forEach((frequency, i) => {
      const tone = audio.createOscillator();
      const volume = audio.createGain();
      const start = audio.currentTime + i * 0.14;
      tone.frequency.value = frequency;
      volume.gain.setValueAtTime(0.08, start);
      volume.gain.exponentialRampToValueAtTime(0.001, start + 0.12);
      tone.connect(volume).connect(audio.destination);
      tone.start(start);
      tone.stop(start + 0.13);
    });
    window.setTimeout(() => audio.close().catch(() => {}), 800);
  } catch {
    // Sin salida de audio: no pasa nada.
  }
}
