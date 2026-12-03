import { invoke } from "@tauri-apps/api/core";

/** Hito de `.planner/hitos.json`. */
export interface Milestone {
  id: string;
  nombre: string;
  fecha: string | null;
  descripcion: string;
  [extra: string]: unknown;
}

export function listMilestones(projectPath: string): Promise<Milestone[]> {
  return invoke("list_milestones", { projectPath });
}

/** Reemplaza la lista completa de hitos del proyecto. */
export function saveMilestones(projectPath: string, milestones: Milestone[]): Promise<void> {
  return invoke("save_milestones", { projectPath, milestones });
}

/** Siguiente id libre con forma H-01. */
export function nextMilestoneId(milestones: Milestone[]): string {
  const numbers = milestones.map((m) => Number(/^H-(\d+)/.exec(m.id)?.[1] ?? 0));
  return `H-${String(Math.max(0, ...numbers) + 1).padStart(2, "0")}`;
}
