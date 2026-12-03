import type { Task } from "./tasks";

/** Dependencias de la tarea que existen y todavía no están hechas. */
export function pendingDeps(task: Task, tasks: Task[]): Task[] {
  return task.depende_de
    .map((id) => tasks.find((t) => t.id === id))
    .filter((dep): dep is Task => !!dep && dep.estado !== "hecha");
}

/**
 * ¿Hacer que `taskId` dependa de `candidateId` crearía un ciclo?
 * Ocurre si `candidateId` ya depende, directa o indirectamente, de `taskId`.
 */
export function wouldCreateCycle(taskId: string, candidateId: string, tasks: Task[]): boolean {
  if (!taskId) return false; // una tarea nueva todavía no es dependencia de nadie
  const pending = [candidateId];
  const visited = new Set<string>();
  while (pending.length > 0) {
    const id = pending.pop()!;
    if (id === taskId) return true;
    if (visited.has(id)) continue;
    visited.add(id);
    pending.push(...(tasks.find((t) => t.id === id)?.depende_de ?? []));
  }
  return false;
}
