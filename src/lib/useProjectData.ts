import { listen } from "@tauri-apps/api/event";
import { useCallback, useEffect, useState } from "react";
import { listMilestones, type Milestone } from "./milestones";
import { getProjectInfo } from "./projects";
import { listTasks, type Task, type TaskList } from "./tasks";

/**
 * Tareas e hitos de un proyecto, recargados en vivo cuando cambia algo en `.planner/`
 * (lo edite la app, Claude o un editor externo).
 */
export function useProjectData(projectPath: string) {
  // null = todavía no se sabe si el proyecto tiene `.planner/`.
  const [initialized, setInitialized] = useState<boolean | null>(null);
  const [taskList, setTaskList] = useState<TaskList>({ tasks: [], errors: [] });
  const [milestones, setMilestones] = useState<Milestone[]>([]);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    try {
      const info = await getProjectInfo(projectPath);
      setInitialized(info.initialized);
      if (!info.initialized) return;
      setTaskList(await listTasks(projectPath));
      setMilestones(await listMilestones(projectPath));
      setError(null);
    } catch (e) {
      setError(String(e));
    }
  }, [projectPath]);

  useEffect(() => {
    reload();
  }, [reload]);

  useEffect(() => {
    let timer: number | undefined;
    const unlisten = listen<string>("planner-changed", (event) => {
      if (event.payload !== projectPath) return;
      // Varios eventos seguidos (temporal + renombrar) se agrupan en una sola recarga.
      window.clearTimeout(timer);
      timer = window.setTimeout(reload, 150);
    });
    return () => {
      window.clearTimeout(timer);
      unlisten.then((stop) => stop());
    };
  }, [projectPath, reload]);

  /** Cambia una tarea en pantalla de inmediato, antes de que se guarde en disco. */
  const patchTask = useCallback((archivo: string, patch: Partial<Task>) => {
    setTaskList((list) => ({
      ...list,
      tasks: list.tasks.map((t) => (t.archivo === archivo ? { ...t, ...patch } : t)),
    }));
  }, []);

  return {
    initialized,
    tasks: taskList.tasks,
    fileErrors: taskList.errors,
    milestones,
    error,
    setError,
    reload,
    patchTask,
  };
}
