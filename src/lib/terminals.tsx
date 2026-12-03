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
  /**
   * Escritorio donde se coloca el panel. Por defecto, el de su propio proyecto.
   * Solo se indica para poner a mano un panel de un proyecto en el escritorio de otro.
   */
  desk?: string;
  /** Argumentos para `claude` (se ignoran en "shell"). */
  args?: string[];
  /** Sesión de Claude asociada: si ya hay una terminal con ella, se reutiliza. */
  sessionId?: string;
  /** Sin efecto: abrir un panel siempre lleva al escritorio. Se conserva por compatibilidad. */
  maximize?: boolean;
}

export interface TerminalTab extends OpenTerminalOptions {
  id: string;
  /** Escritorio en el que vive el panel (ver `deskOf`). */
  desk: string;
}

/** Clave del escritorio de un proyecto. Cada proyecto tiene el suyo; "" = sin proyecto. */
export function deskOf(projectPath: string | null): string {
  return projectPath ?? "";
}

/** Dónde colocar una terminal nueva dentro del mosaico. */
export interface Placement {
  /** Panel que se parte en dos. Por defecto, el activo. */
  besideId?: string | null;
  /** "row" = a la derecha; "column" = abajo. Por defecto, a la derecha. */
  direction?: SplitDirection;
}

interface TerminalsState {
  /** Todos los paneles abiertos, de todos los escritorios. */
  terminals: TerminalTab[];
  /** Acomodo del mosaico de cada escritorio. */
  layouts: Record<string, LayoutNode | null>;
  /** Panel activo de cada escritorio. */
  activeIds: Record<string, string | null>;
  /** Escritorio que se está viendo (el del proyecto abierto). */
  desk: string;
  /** Se está viendo el escritorio de paneles (en vez de una pestaña como Tareas o Tiempo). */
  maximized: boolean;
}

interface TerminalsContextValue {
  /** Todos los paneles abiertos, de todos los escritorios (siguen vivos aunque no se vean). */
  terminals: TerminalTab[];
  /** Escritorio que se está viendo. */
  desk: string;
  /** Paneles del escritorio que se está viendo. */
  deskTerminals: TerminalTab[];
  /** Mosaico del escritorio que se está viendo. */
  layout: LayoutNode | null;
  /** Panel activo del escritorio que se está viendo. */
  activeId: string | null;
  maximized: boolean;
  setMaximized: (maximized: boolean) => void;
  /** Cambia el escritorio que se ve (al cambiar de proyecto). */
  setDesk: (desk: string) => void;
  openTerminal: (options: OpenTerminalOptions, placement?: Placement) => void;
  closeTerminal: (id: string) => void;
  setActiveId: (id: string) => void;
  /** Cambia el nombre que se muestra de un panel (no toca su proceso). */
  renameTerminal: (id: string, title: string) => void;
  /** Pasa un panel a otro escritorio sin reiniciarlo. */
  moveTerminal: (id: string, desk: string, placement?: Placement) => void;
  resizeSplit: (splitId: string, ratio: number) => void;
}

const TerminalsContext = createContext<TerminalsContextValue | null>(null);

/** Saca un panel del mosaico de su escritorio y lo coloca en otro. */
function relocate(state: TerminalsState, pane: TerminalTab, desk: string, placement?: Placement): TerminalsState {
  if (pane.desk === desk) return { ...state, activeIds: { ...state.activeIds, [desk]: pane.id } };
  const remaining = state.terminals.filter((t) => t.desk === pane.desk && t.id !== pane.id);
  return {
    ...state,
    terminals: state.terminals.map((t) => (t.id === pane.id ? { ...t, desk } : t)),
    layouts: {
      ...state.layouts,
      [pane.desk]: removeLeaf(state.layouts[pane.desk] ?? null, pane.id),
      [desk]: insertLeaf(
        state.layouts[desk] ?? null,
        placement?.besideId ?? state.activeIds[desk] ?? null,
        pane.id,
        placement?.direction ?? "row",
      ),
    },
    activeIds: {
      ...state.activeIds,
      [pane.desk]:
        state.activeIds[pane.desk] === pane.id
          ? (remaining[remaining.length - 1]?.id ?? null)
          : (state.activeIds[pane.desk] ?? null),
      [desk]: pane.id,
    },
  };
}

/** Estado global de las terminales: viven en la app, no en una pestaña, para no perderse al navegar. */
export function TerminalsProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<TerminalsState>({
    terminals: [],
    layouts: {},
    activeIds: {},
    desk: "",
    // El escritorio (paneles a pantalla completa) es la vista por defecto de un proyecto.
    maximized: true,
  });

  const openTerminal = useCallback((options: OpenTerminalOptions, placement?: Placement) => {
    const id = uniqueId("pane");
    setState((prev) => {
      // Cada panel va al escritorio de su proyecto, salvo que se pida otro a mano.
      const desk = options.desk ?? deskOf(options.projectPath);
      const existing = prev.terminals.find(
        (t) =>
          (options.sessionId && t.sessionId === options.sessionId) ||
          (options.reuseKey && t.reuseKey === options.reuseKey),
      );
      // Abrir cualquier panel lleva al escritorio, que es donde se ven.
      if (existing) return { ...relocate(prev, existing, desk, placement), maximized: true };
      return {
        ...prev,
        maximized: true,
        terminals: [...prev.terminals, { ...options, id, desk }],
        layouts: {
          ...prev.layouts,
          [desk]: insertLeaf(
            prev.layouts[desk] ?? null,
            placement?.besideId ?? prev.activeIds[desk] ?? null,
            id,
            placement?.direction ?? "row",
          ),
        },
        activeIds: { ...prev.activeIds, [desk]: id },
      };
    });
  }, []);

  const closeTerminal = useCallback((id: string) => {
    setState((prev) => {
      const pane = prev.terminals.find((t) => t.id === id);
      if (!pane) return prev;
      const terminals = prev.terminals.filter((t) => t.id !== id);
      const remaining = terminals.filter((t) => t.desk === pane.desk);
      return {
        ...prev,
        terminals,
        layouts: { ...prev.layouts, [pane.desk]: removeLeaf(prev.layouts[pane.desk] ?? null, id) },
        activeIds: {
          ...prev.activeIds,
          [pane.desk]:
            prev.activeIds[pane.desk] === id
              ? (remaining[remaining.length - 1]?.id ?? null)
              : (prev.activeIds[pane.desk] ?? null),
        },
      };
    });
  }, []);

  const setActiveId = useCallback((id: string) => {
    setState((prev) => {
      const pane = prev.terminals.find((t) => t.id === id);
      if (!pane || prev.activeIds[pane.desk] === id) return prev;
      return { ...prev, activeIds: { ...prev.activeIds, [pane.desk]: id } };
    });
  }, []);

  const renameTerminal = useCallback((id: string, title: string) => {
    setState((prev) => ({
      ...prev,
      terminals: prev.terminals.map((t) => (t.id === id ? { ...t, title } : t)),
    }));
  }, []);

  const moveTerminal = useCallback((id: string, desk: string, placement?: Placement) => {
    setState((prev) => {
      const pane = prev.terminals.find((t) => t.id === id);
      return pane ? relocate(prev, pane, desk, placement) : prev;
    });
  }, []);

  const resizeSplit = useCallback((splitId: string, ratio: number) => {
    setState((prev) => ({
      ...prev,
      layouts: { ...prev.layouts, [prev.desk]: setRatio(prev.layouts[prev.desk] ?? null, splitId, ratio) },
    }));
  }, []);

  const setMaximized = useCallback((maximized: boolean) => {
    setState((prev) => (prev.maximized === maximized ? prev : { ...prev, maximized }));
  }, []);

  const setDesk = useCallback((desk: string) => {
    setState((prev) => (prev.desk === desk ? prev : { ...prev, desk }));
  }, []);

  const value = useMemo(() => {
    // Red de seguridad: paneles con id repetido se descartan y el mosaico se ajusta a los que hay.
    const terminals = state.terminals.filter(
      (t, index, list) => list.findIndex((other) => other.id === t.id) === index,
    );
    const deskTerminals = terminals.filter((t) => t.desk === state.desk);
    const layout = reconcileLayout(state.layouts[state.desk] ?? null, deskTerminals.map((t) => t.id));
    return {
      terminals,
      desk: state.desk,
      deskTerminals,
      layout,
      activeId: state.activeIds[state.desk] ?? null,
      maximized: state.maximized,
      openTerminal,
      closeTerminal,
      setActiveId,
      renameTerminal,
      moveTerminal,
      resizeSplit,
      setMaximized,
      setDesk,
    };
  }, [state, openTerminal, closeTerminal, setActiveId, renameTerminal, moveTerminal, resizeSplit, setMaximized, setDesk]);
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
