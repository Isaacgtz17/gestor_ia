import { invoke } from "@tauri-apps/api/core";
import type { AppConfig, ProjectEntry } from "./config";

export interface DetectedProject {
  path: string;
  name: string;
}

export interface ProjectInfo {
  exists: boolean;
  initialized: boolean;
}

/** Proyectos de Claude Code (~/.claude/projects) cuya carpeta todavía existe. */
export function detectClaudeProjects(): Promise<DetectedProject[]> {
  return invoke("detect_claude_projects");
}

export function getProjectInfo(projectPath: string): Promise<ProjectInfo> {
  return invoke("project_info", { projectPath });
}

/** Crea la carpeta `.planner/` del proyecto. */
export function initPlanner(projectPath: string): Promise<void> {
  return invoke("init_planner", { projectPath });
}

/** Observa `.planner/` del proyecto (o deja de observar con `null`). */
export function watchProject(projectPath: string | null): Promise<void> {
  return invoke("watch_project", { projectPath });
}

function samePath(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase();
}

/**
 * Agrega a la configuración los proyectos detectados que aún no estén.
 * Devuelve `null` si no hay nada nuevo.
 */
export function mergeDetected(config: AppConfig, detected: DetectedProject[]): AppConfig | null {
  const added: ProjectEntry[] = detected
    .filter((d) => !config.projects.some((p) => samePath(p.path, d.path)))
    .map((d) => ({ path: d.path, name: d.name, source: "claude", hidden: false }));
  if (added.length === 0) return null;
  return { ...config, projects: [...config.projects, ...added] };
}

/** Agrega una carpeta elegida a mano. Si ya estaba (aunque oculta), la deja visible. */
export function addManualProject(config: AppConfig, path: string): AppConfig {
  const existing = config.projects.find((p) => samePath(p.path, path));
  if (existing) {
    return {
      ...config,
      projects: config.projects.map((p) => (p === existing ? { ...p, hidden: false } : p)),
    };
  }
  const name = path.split(/[\\/]/).filter(Boolean).pop() ?? path;
  return {
    ...config,
    projects: [...config.projects, { path, name, source: "manual", hidden: false }],
  };
}

export function setProjectHidden(config: AppConfig, path: string, hidden: boolean): AppConfig {
  return {
    ...config,
    projects: config.projects.map((p) => (p.path === path ? { ...p, hidden } : p)),
  };
}
