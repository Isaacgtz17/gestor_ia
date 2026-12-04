// Resumen de git de un proyecto (solo lectura). Ver `src-tauri/src/git.rs`.
import { invoke } from "@tauri-apps/api/core";

export interface GitStatus {
  /** Rama abierta; vacío si se está en un commit suelto. */
  branch: string;
  upstream: string | null;
  /** Commits por subir / por traer respecto al remoto. */
  ahead: number;
  behind: number;
  modified: number;
  untracked: number;
  conflicts: number;
}

/** Un archivo con cambios sin confirmar. */
export interface GitChange {
  path: string;
  kind: "nuevo" | "cambiado" | "agregado" | "borrado" | "renombrado" | "conflicto";
}

export interface GitCommit {
  hash: string;
  author: string;
  date: string;
  subject: string;
}

export interface GitBranch {
  name: string;
  date: string;
  subject: string;
  current: boolean;
  /** Rama de un agente aislado. */
  agent: boolean;
  /** Ya está fusionada en la rama abierta. */
  merged: boolean;
  /** Commits que tiene y la rama abierta no. */
  ahead: number;
}

export interface GitOverview {
  isRepo: boolean;
  status: GitStatus;
  changes: GitChange[];
  commits: GitCommit[];
  branches: GitBranch[];
  /** `.planner/` ya entró a algún commit del repositorio. */
  plannerTracked: boolean;
  /** El respaldo de `.planner/` en git está activado en Ajustes para este proyecto. */
  plannerVersioned: boolean;
  /** Con el respaldo activado, el `.gitignore` del proyecto sigue ignorando `.planner/`. */
  plannerIgnored: boolean;
  /** Archivos de `.planner/` cuyo contenido parece traer credenciales. */
  plannerSecrets: string[];
  /** Archivos con pinta de credenciales que git ya versiona. */
  secretsTracked: string[];
  /** Archivos con pinta de credenciales sin versionar ni ignorar. */
  secretsLoose: string[];
}

/** Aplica al momento el respaldo de `.planner/` en git (o lo quita) en un proyecto. */
export function applyPlannerVersioning(projectPath: string, versioned: boolean): Promise<void> {
  return invoke("apply_planner_versioning", { projectPath, versioned });
}

export interface PullRequest {
  number: number;
  title: string;
  author: string;
  branch: string;
  draft: boolean;
  url: string;
}

export interface PullRequests {
  /** `false` si no hay `gh` o el proyecto no está en GitHub: la sección no se muestra. */
  available: boolean;
  list: PullRequest[];
}

export function gitOverview(projectPath: string): Promise<GitOverview> {
  return invoke("git_overview", { projectPath });
}

export function gitPullRequests(projectPath: string): Promise<PullRequests> {
  return invoke("git_pull_requests", { projectPath });
}

/** Archivos que tocó un commit, como `M ruta` (A agregado, M cambiado, D borrado). */
export function gitCommitFiles(projectPath: string, hash: string): Promise<string[]> {
  return invoke("git_commit_files", { projectPath, hash });
}

/** Abre una dirección `https://` en el navegador del sistema. */
export function openInBrowser(url: string): Promise<void> {
  return invoke("open_in_browser", { url });
}
