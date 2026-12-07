import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import type { DocFolder } from "./docs";
import type { ClaudeStateEvent } from "./extras";
import {
  insertLeaf,
  reconcileLayout,
  removeLeaf,
  setRatio,
  uniqueId,
  type LayoutNode,
  type SplitDirection,
} from "./layout";
import { dropScreen, pruneScreens } from "./screens";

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
  /**
   * Agente aislado: nombre de su copia de trabajo (`claude --worktree`). Trabaja en
   * `<proyecto>/.claude/worktrees/<nombre>`, en la rama `worktree-<nombre>`, sin tocar el proyecto.
   */
  worktree?: string;
}

export interface TerminalTab extends OpenTerminalOptions {
  id: string;
  /** Escritorio en el que vive el panel (ver `deskOf`). */
  desk: string;
  /**
   * Viene de la sesión anterior de la app (ver `loadSavedDesks`). Su proceso no se lanza hasta
   * que el panel se ve por primera vez, para no arrancar de golpe los agentes de todos los proyectos.
   */
  restored?: boolean;
}

/** ¿En este panel corre un agente? Vale también para un Claude abierto a mano en una terminal. */
export function isAgent(pane: TerminalTab): boolean {
  return pane.kind === "claude" || (pane.kind === "shell" && !!pane.sessionId);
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

export interface TerminalsState {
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

// ---- Recordar los escritorios entre una apertura de la app y la siguiente ----
// Es estado de la interfaz, no datos del proyecto: se guarda en el almacenamiento de la ventana.

const SAVED_DESKS_KEY = "brakt.desks";

type SavedDesks = Pick<TerminalsState, "terminals" | "layouts" | "activeIds">;

/** Lee los escritorios guardados. Si el contenido no sirve, se empieza de cero. */
export function loadSavedDesks(): SavedDesks {
  const empty: SavedDesks = { terminals: [], layouts: {}, activeIds: {} };
  try {
    const saved = JSON.parse(localStorage.getItem(SAVED_DESKS_KEY) ?? "null");
    if (!saved || !Array.isArray(saved.terminals)) return empty;
    const terminals: TerminalTab[] = saved.terminals
      .filter((t: TerminalTab) => t && typeof t.id === "string" && typeof t.desk === "string" && t.kind)
      // Los argumentos no se conservan: una sesión de Claude se reanuda por su id (ver TerminalView)
      // y así tampoco se repite el mensaje inicial con el que se creó.
      .map((t: TerminalTab) => ({ ...t, args: undefined, restored: true }));
    pruneScreens(terminals.map((t) => t.id));
    return { terminals, layouts: saved.layouts ?? {}, activeIds: saved.activeIds ?? {} };
  } catch {
    return empty;
  }
}

export function saveDesks(state: SavedDesks) {
  try {
    const terminals = state.terminals.map(({ restored: _restored, args: _args, ...pane }) => pane);
    localStorage.setItem(
      SAVED_DESKS_KEY,
      JSON.stringify({ terminals, layouts: state.layouts, activeIds: state.activeIds }),
    );
  } catch {
    // Sin almacenamiento disponible, simplemente no se recuerda.
  }
}

/** Saca un panel del mosaico de su escritorio y lo coloca en otro. */
export function relocate(state: TerminalsState, pane: TerminalTab, desk: string, placement?: Placement): TerminalsState {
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
  const [state, setState] = useState<TerminalsState>(() => ({
    ...loadSavedDesks(),
    desk: "",
    // El escritorio (paneles a pantalla completa) es la vista por defecto de un proyecto.
    maximized: true,
  }));

  useEffect(() => {
    saveDesks(state);
  }, [state.terminals, state.layouts, state.activeIds]);

  // Cada aviso de Claude dice en qué panel corre: así el panel sabe qué sesión tiene dentro,
  // aunque el `claude` se haya escrito a mano en una terminal o haya cambiado con /clear.
  useEffect(() => {
    const unlisten = listen<ClaudeStateEvent>("claude-state", (event) => {
      const { pane: ptyId, sessionId, state: claudeState, message } = event.payload;
      if (!ptyId || !sessionId) return;
      setState((prev) => {
        // El id del PTY es el del panel más la hora en que arrancó (ver TerminalView).
        const pane = prev.terminals.find((t) => ptyId.startsWith(`${t.id}-`));
        if (!pane) return prev;
        let next: string | undefined = sessionId;
        if (claudeState === "ended") {
          // Al salir de Claude la terminal vuelve a ser una terminal. "other" es cuando el
          // proceso muere al cerrar la app: ahí se conserva, para reanudarlo al reabrir.
          if (pane.kind !== "shell" || pane.sessionId !== sessionId || message === "other") return prev;
          next = undefined;
        }
        if (pane.sessionId === next) return prev;
        return {
          ...prev,
          terminals: prev.terminals.map((t) => (t.id === pane.id ? { ...t, sessionId: next } : t)),
        };
      });
    });
    return () => {
      unlisten.then((stop) => stop());
    };
  }, []);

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
    dropScreen(id);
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

/** Escribe un texto en una terminal sin enviarlo: queda en el renglón hasta que se pulse Enter. */
export function typeInTerminal(terminalId: string, text: string): boolean {
  const send = senders.get(terminalId);
  if (!send) return false;
  send(text);
  return true;
}

const pasters = new Map<string, (text: string) => void>();

/** Lo registra cada terminal: pega texto como lo haría Ctrl+V. */
export function registerTerminalPaster(terminalId: string, paste: (text: string) => void): () => void {
  pasters.set(terminalId, paste);
  return () => {
    if (pasters.get(terminalId) === paste) pasters.delete(terminalId);
  };
}

/**
 * Pega texto en una terminal abierta, igual que Ctrl+V: el programa de dentro lo recibe como un
 * pegado y no como teclas sueltas (Claude Code convierte así la ruta de una imagen en un adjunto
 * que se borra de un golpe).
 */
export function pasteInTerminal(terminalId: string, text: string): boolean {
  const paste = pasters.get(terminalId);
  if (!paste) return false;
  paste(text);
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
