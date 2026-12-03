import { invoke } from "@tauri-apps/api/core";
import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";

/** "claude" = sesión de Claude Code; "shell" = PowerShell normal (comandos, ssh, git…). */
export type TerminalKind = "claude" | "shell";

export interface OpenTerminalOptions {
  kind: TerminalKind;
  title: string;
  /** Carpeta de trabajo. `null` = carpeta del usuario. */
  projectPath: string | null;
  /** Argumentos para `claude` (se ignoran en "shell"). */
  args?: string[];
  /** Sesión de Claude asociada: si ya hay una terminal con ella, se reutiliza. */
  sessionId?: string;
}

export interface TerminalTab extends OpenTerminalOptions {
  id: string;
}

interface TerminalsContextValue {
  terminals: TerminalTab[];
  activeId: string | null;
  openTerminal: (options: OpenTerminalOptions) => void;
  closeTerminal: (id: string) => void;
  setActiveId: (id: string) => void;
}

const TerminalsContext = createContext<TerminalsContextValue | null>(null);

let nextTerminalNumber = 1;

/** Estado global de las terminales: viven en la app, no en una pestaña, para no perderse al navegar. */
export function TerminalsProvider({ children }: { children: ReactNode }) {
  const [terminals, setTerminals] = useState<TerminalTab[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);

  const openTerminal = useCallback(
    (options: OpenTerminalOptions) => {
      const existing = options.sessionId
        ? terminals.find((t) => t.sessionId === options.sessionId)
        : undefined;
      if (existing) {
        setActiveId(existing.id);
        return;
      }
      const tab: TerminalTab = { ...options, id: `term-${nextTerminalNumber++}` };
      setTerminals((list) => [...list, tab]);
      setActiveId(tab.id);
    },
    [terminals],
  );

  const closeTerminal = useCallback(
    (id: string) => {
      const remaining = terminals.filter((t) => t.id !== id);
      setTerminals(remaining);
      if (activeId === id) setActiveId(remaining[remaining.length - 1]?.id ?? null);
    },
    [terminals, activeId],
  );

  const value = useMemo(
    () => ({ terminals, activeId, openTerminal, closeTerminal, setActiveId }),
    [terminals, activeId, openTerminal, closeTerminal],
  );
  return <TerminalsContext.Provider value={value}>{children}</TerminalsContext.Provider>;
}

export function useTerminals(): TerminalsContextValue {
  const value = useContext(TerminalsContext);
  if (!value) throw new Error("useTerminals debe usarse dentro de TerminalsProvider");
  return value;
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
