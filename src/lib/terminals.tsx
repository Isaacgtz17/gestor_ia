import { invoke } from "@tauri-apps/api/core";
import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import type { DocFolder } from "./docs";
import {
  insertLeaf,
  reconcileLayout,
  removeLeaf,
  setRatio,
  uniqueId,
  type LayoutNode,
  type SplitDirection,
} from "./layout";

/** "claude" = sesión de Claude Code; "shell" = PowerShell normal (comandos, ssh, git…). */
export type TerminalKind = "claude" | "shell";

/** Un panel del mosaico puede ser una terminal o un documento (nota, diagrama, idea). */
export type PaneKind = TerminalKind | "doc";

export interface OpenTerminalOptions {
  kind: PaneKind;
  /** Documento que muestra el panel (solo en "doc"). */
  doc?: { folder: DocFolder; name: string };
  /** Vista inicial de un documento Markdown: editor, vista previa o ambos. */
  docMode?: "edit" | "both" | "preview";
  /** Si ya hay un panel con esta clave, se enfoca en vez de abrir otro. */
  reuseKey?: string;
  title: string;
  /** Carpeta de trabajo. `null` = carpeta del usuario. */
  projectPath: string | null;
  /** Argumentos para `claude` (se ignoran en "shell"). */
  args?: string[];
  /** Sesión de Claude asociada: si ya hay una terminal con ella, se reutiliza. */
  sessionId?: string;
  /** Sin efecto: abrir un panel siempre lleva al escritorio. Se conserva por compatibilidad. */
  maximize?: boolean;
}

export interface TerminalTab extends OpenTerminalOptions {
  id: string;
}

/** Dónde colocar una terminal nueva dentro del mosaico. */
export interface Placement {
  /** Panel que se parte en dos. Por defecto, el activo. */
  besideId?: string | null;
  /** "row" = a la derecha; "column" = abajo. Por defecto, a la derecha. */
  direction?: SplitDirection;
}

interface TerminalsState {
  terminals: TerminalTab[];
  /** Acomodo de los paneles en el mosaico. */
  layout: LayoutNode | null;
  activeId: string | null;
  /** Se está viendo el escritorio de paneles (en vez de una pestaña como Tareas o Timeline). */
  maximized: boolean;
}

interface TerminalsContextValue extends TerminalsState {
  setMaximized: (maximized: boolean) => void;
  openTerminal: (options: OpenTerminalOptions, placement?: Placement) => void;
  closeTerminal: (id: string) => void;
  setActiveId: (id: string) => void;
  resizeSplit: (splitId: string, ratio: number) => void;
}

const TerminalsContext = createContext<TerminalsContextValue | null>(null);

/** Estado global de las terminales: viven en la app, no en una pestaña, para no perderse al navegar. */
export function TerminalsProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<TerminalsState>({
    terminals: [],
    layout: null,
    activeId: null,
    // El escritorio (paneles a pantalla completa) es la vista por defecto de un proyecto.
    maximized: true,
  });

  const openTerminal = useCallback((options: OpenTerminalOptions, placement?: Placement) => {
    const id = uniqueId("pane");
    setState((prev) => {
      const existing = prev.terminals.find(
        (t) =>
          (options.sessionId && t.sessionId === options.sessionId) ||
          (options.reuseKey && t.reuseKey === options.reuseKey),
      );
      // Abrir cualquier panel lleva al escritorio, que es donde se ven.
      const maximized = true;
      if (existing) return { ...prev, activeId: existing.id, maximized };
      return {
        maximized,
        terminals: [...prev.terminals, { ...options, id }],
        layout: insertLeaf(
          prev.layout,
          placement?.besideId ?? prev.activeId,
          id,
          placement?.direction ?? "row",
        ),
        activeId: id,
      };
    });
  }, []);

  const closeTerminal = useCallback((id: string) => {
    setState((prev) => {
      const terminals = prev.terminals.filter((t) => t.id !== id);
      return {
        ...prev,
        terminals,
        layout: removeLeaf(prev.layout, id),
        activeId: prev.activeId === id ? (terminals[terminals.length - 1]?.id ?? null) : prev.activeId,
      };
    });
  }, []);

  const setActiveId = useCallback((id: string) => {
    setState((prev) => (prev.activeId === id ? prev : { ...prev, activeId: id }));
  }, []);

  const resizeSplit = useCallback((splitId: string, ratio: number) => {
    setState((prev) => ({ ...prev, layout: setRatio(prev.layout, splitId, ratio) }));
  }, []);

  const setMaximized = useCallback((maximized: boolean) => {
    setState((prev) => (prev.maximized === maximized ? prev : { ...prev, maximized }));
  }, []);

  const value = useMemo(() => {
    // Red de seguridad: paneles con id repetido se descartan y el mosaico se ajusta a los que hay.
    const terminals = state.terminals.filter(
      (t, index, list) => list.findIndex((other) => other.id === t.id) === index,
    );
    const layout = reconcileLayout(state.layout, terminals.map((t) => t.id));
    return { ...state, terminals, layout, openTerminal, closeTerminal, setActiveId, resizeSplit, setMaximized };
  }, [state, openTerminal, closeTerminal, setActiveId, resizeSplit, setMaximized]);
  return <TerminalsContext.Provider value={value}>{children}</TerminalsContext.Provider>;
}

export function useTerminals(): TerminalsContextValue {
  const value = useContext(TerminalsContext);
  if (!value) throw new Error("useTerminals debe usarse dentro de TerminalsProvider");
  return value;
}

// ---- Enviar texto a una terminal abierta ----

const senders = new Map<string, (text: string) => void>();

/** Cada terminal registra aquí cómo escribirle. Devuelve la función para darse de baja. */
export function registerTerminalSender(terminalId: string, send: (text: string) => void): () => void {
  senders.set(terminalId, send);
  return () => {
    if (senders.get(terminalId) === send) senders.delete(terminalId);
  };
}

/** Escribe un mensaje en una terminal abierta y lo envía con Enter. */
export function sendToTerminal(terminalId: string, message: string): boolean {
  const send = senders.get(terminalId);
  if (!send) return false;
  send(message);
  // El Enter va aparte y un instante después, para que no se tome como parte del texto pegado.
  window.setTimeout(() => send("\r"), 150);
  return true;
}

// ---- Comandos del PTY (ver src-tauri/src/pty.rs) ----

export interface PtyOutput {
  id: string;
  data: string;
}

export function ptySpawn(options: {
  id: string;
  kind: TerminalKind;
  cwd: string | null;
  args: string[];
  cols: number;
  rows: number;
}): Promise<void> {
  return invoke("pty_spawn", options);
}

export function ptyWrite(id: string, data: string): Promise<void> {
  return invoke("pty_write", { id, data });
}

export function ptyResize(id: string, cols: number, rows: number): Promise<void> {
  return invoke("pty_resize", { id, cols, rows });
}

export function ptyKill(id: string): Promise<void> {
  return invoke("pty_kill", { id });
}
