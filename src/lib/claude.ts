import { invoke } from "@tauri-apps/api/core";
import { saveTask, type Task } from "./tasks";
import type { OpenTerminalOptions } from "./terminals";
import type { TokenUsage } from "./tokens";

/** Sesión de Claude Code leída de ~/.claude/projects (solo lectura). */
export interface SessionInfo {
  sessionId: string;
  title: string;
  lastActivity: string | null;
  messageCount: number;
  gitBranch: string | null;
  /** Tokens gastados en toda la sesión, incluidos sus subagentes. */
  tokens: TokenUsage;
  /** Modelo de la última respuesta, si se conoce. */
  model: string | null;
}

/** Metadatos propios de una sesión, guardados en `.planner/conversaciones.json`. */
export interface ConversationMeta {
  sessionId: string;
  nombre: string;
  favorita: boolean;
  notas: string;
  tareas: string[];
  etiquetas: string[];
  ultimaActividad: string | null;
  [extra: string]: unknown;
}

export function listSessions(projectPath: string): Promise<SessionInfo[]> {
  return invoke("list_sessions", { projectPath });
}

export function listConversations(projectPath: string): Promise<ConversationMeta[]> {
  return invoke("list_conversations", { projectPath });
}

/** Agrega o reemplaza los metadatos de una sesión. */
export function saveConversation(projectPath: string, meta: ConversationMeta): Promise<void> {
  return invoke("save_conversation", { projectPath, meta });
}

export function emptyMeta(sessionId: string): ConversationMeta {
  return {
    sessionId,
    nombre: "",
    favorita: false,
    notas: "",
    tareas: [],
    etiquetas: [],
    ultimaActividad: null,
  };
}

/**
 * "Trabajar con Claude" desde una tarea: abre una sesión nueva con un mensaje inicial
 * que apunta al archivo de la tarea y deja vinculadas tarea y sesión en ambos sentidos.
 */
export async function startTaskSession(
  projectPath: string,
  task: Task,
  openTerminal: (options: OpenTerminalOptions) => void,
): Promise<void> {
  // El id se genera aquí para poder guardar el vínculo antes de que Claude escriba nada.
  const sessionId = crypto.randomUUID();
  const prompt =
    `Lee .planner/tareas/${task.archivo} y ayúdame a trabajar en esa tarea. ` +
    `Cuando avances, actualiza su estado en ese mismo archivo.`;

  await saveTask(projectPath, { ...task, conversaciones: [...task.conversaciones, sessionId] });
  await saveConversation(projectPath, {
    ...emptyMeta(sessionId),
    nombre: task.titulo,
    tareas: [task.id],
    etiquetas: task.etiquetas,
    ultimaActividad: new Date().toISOString(),
  });
  openTerminal({
    kind: "claude",
    title: `${task.id} ${task.titulo}`,
    projectPath,
    sessionId,
    args: ["--session-id", sessionId, prompt],
  });
}

/**
 * Opciones para abrir un agente aislado: una sesión de Claude que trabaja en su propia copia
 * del proyecto (git worktree), para que varios agentes no se pisen los archivos.
 */
export async function isolatedAgentOptions(projectPath: string, projectName: string): Promise<OpenTerminalOptions> {
  // Que git no muestre las copias como archivos nuevos del proyecto. Falla si no hay git.
  await invoke("ignore_agent_worktrees", { projectPath });
  const sessionId = crypto.randomUUID();
  const short = sessionId.slice(0, 4);
  const worktree = `brakt-${short}`;
  return {
    kind: "claude",
    title: `Claude ${projectName} ⑂${short}`,
    projectPath,
    sessionId,
    worktree,
    args: ["--worktree", worktree, "--session-id", sessionId],
  };
}

/** Mensaje para pedirle a un agente aislado que lleve sus cambios al proyecto. */
export const MERGE_REQUEST =
  "Confirma tus cambios pendientes y fusiona la rama de esta copia de trabajo en la rama que tiene " +
  "abierta la carpeta original del proyecto. Si hay conflictos, detente y explícamelos.";

/** Lo que se perdería al borrar la copia de un agente aislado. Vacío = nada. */
export function agentWorktreePending(projectPath: string, name: string): Promise<string[]> {
  return invoke("agent_worktree_pending", { projectPath, name });
}

/** Borra la copia de un agente aislado y su rama. El agente debe estar cerrado. */
export function removeAgentWorktree(projectPath: string, name: string): Promise<void> {
  return invoke("remove_agent_worktree", { projectPath, name });
}
