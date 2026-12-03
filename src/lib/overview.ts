import { invoke } from "@tauri-apps/api/core";
import type { Milestone } from "./milestones";
import type { Task } from "./tasks";

/** Tareas e hitos de un proyecto, para las vistas globales. */
export interface ProjectSnapshot {
  path: string;
  initialized: boolean;
  tasks: Task[];
  milestones: Milestone[];
}

export function projectsSnapshot(projectPaths: string[]): Promise<ProjectSnapshot[]> {
  return invoke("projects_snapshot", { projectPaths });
}
