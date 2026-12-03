import { useCallback, useEffect, useState } from "react";
import type { ProjectEntry } from "../lib/config";
import { projectsSnapshot, type ProjectSnapshot } from "../lib/overview";
import { isoDaysFromToday, isOverdue, todayIso } from "../lib/tasks";
import { button } from "../lib/ui";

interface Props {
  projects: ProjectEntry[];
  onOpenProject: (path: string) => void;
}

/** Días a futuro que cuentan como "próximo". */
const DUE_SOON_DAYS = 7;
const MILESTONE_DAYS = 30;

const sectionTitle = "mb-2 text-[11px] uppercase tracking-widest text-stone-500";
const panel = "border border-stone-300 p-3 dark:border-stone-700";
const row =
  "flex w-full items-baseline gap-2 px-1 py-0.5 text-left text-xs hover:bg-stone-200 dark:hover:bg-stone-800";

/** Panel de progreso global: avance por proyecto, tareas atrasadas, próximas a vencer e hitos cercanos. */
export default function ProgressView({ projects, onOpenProject }: Props) {
  const [snapshots, setSnapshots] = useState<ProjectSnapshot[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const paths = projects.map((p) => p.path);
  const pathsKey = paths.join("|");

  const reload = useCallback(() => {
    projectsSnapshot(pathsKey === "" ? [] : pathsKey.split("|"))
      .then((result) => {
        setSnapshots(result);
        setError(null);
      })
      .catch((e) => setError(String(e)));
  }, [pathsKey]);

  useEffect(reload, [reload]);

  if (error) return <div className="p-5 text-sm text-red-600 dark:text-red-400">{error}</div>;
  if (!snapshots) return <div className="p-5 text-sm text-stone-500">Cargando…</div>;

  const nameOf = (path: string) => projects.find((p) => p.path === path)?.name ?? path;
  const active = snapshots.filter((s) => s.initialized);
  const today = todayIso();
  const soonLimit = isoDaysFromToday(DUE_SOON_DAYS);
  const milestoneLimit = isoDaysFromToday(MILESTONE_DAYS);

  const allTasks = active.flatMap((s) => s.tasks.map((task) => ({ task, path: s.path })));
  const overdue = allTasks
    .filter(({ task }) => isOverdue(task))
    .sort((a, b) => a.task.fin!.localeCompare(b.task.fin!));
  const dueSoon = allTasks
    .filter(({ task }) => task.fin && task.estado !== "hecha" && task.fin >= today && task.fin <= soonLimit)
    .sort((a, b) => a.task.fin!.localeCompare(b.task.fin!));
  const upcomingMilestones = active
    .flatMap((s) => s.milestones.map((milestone) => ({ milestone, path: s.path })))
    .filter(({ milestone }) => milestone.fecha && milestone.fecha >= today && milestone.fecha <= milestoneLimit)
    .sort((a, b) => a.milestone.fecha!.localeCompare(b.milestone.fecha!));

  return (
    <div className="h-full space-y-4 overflow-y-auto p-4">
      <div className="flex items-center gap-3">
        <h1 className="text-base font-bold">Panel de progreso</h1>
        <button className={button} onClick={reload}>
          Actualizar
        </button>
      </div>

      <section className={panel}>
        <h2 className={sectionTitle}>Avance por proyecto</h2>
        {active.length === 0 && (
          <p className="text-xs text-stone-500">
            Ningún proyecto tiene <code>.planner/</code> todavía. Abre un proyecto e inicialízalo.
          </p>
        )}
        <div className="space-y-1">
          {active.map((s) => {
            const total = s.tasks.length;
            const done = s.tasks.filter((t) => t.estado === "hecha").length;
            const percent = total === 0 ? 0 : Math.round((done / total) * 100);
            const late = s.tasks.filter(isOverdue).length;
            return (
              <button key={s.path} className={row} onClick={() => onOpenProject(s.path)}>
                <span className="w-48 shrink-0 truncate font-bold">{nameOf(s.path)}</span>
                <span className="h-2.5 flex-1 self-center bg-stone-300 dark:bg-stone-800">
                  <span className="block h-full bg-orange-700" style={{ width: `${percent}%` }} />
                </span>
                <span className="w-10 shrink-0 text-right">{percent}%</span>
                <span className="w-24 shrink-0 text-right text-stone-500">
                  {done}/{total} tareas
                </span>
                <span
                  className={`w-24 shrink-0 text-right ${late > 0 ? "text-red-600 dark:text-red-400" : "text-stone-500"}`}
                >
                  {late} atrasadas
                </span>
              </button>
            );
          })}
        </div>
      </section>

      <div className="grid gap-4 lg:grid-cols-3">
        <section className={panel}>
          <h2 className={sectionTitle}>Atrasadas ({overdue.length})</h2>
          {overdue.length === 0 && <p className="text-xs text-stone-500">Nada atrasado.</p>}
          {overdue.map(({ task, path }) => (
            <button key={path + task.archivo} className={row} onClick={() => onOpenProject(path)}>
              <span className="shrink-0 text-red-600 dark:text-red-400">{task.fin}</span>
              <span className="min-w-0 flex-1 truncate">{task.titulo}</span>
              <span className="shrink-0 text-stone-500">{nameOf(path)}</span>
            </button>
          ))}
        </section>

        <section className={panel}>
          <h2 className={sectionTitle}>
            Vencen en {DUE_SOON_DAYS} días ({dueSoon.length})
          </h2>
          {dueSoon.length === 0 && <p className="text-xs text-stone-500">Nada por vencer.</p>}
          {dueSoon.map(({ task, path }) => (
            <button key={path + task.archivo} className={row} onClick={() => onOpenProject(path)}>
              <span className="shrink-0 text-stone-500">{task.fin}</span>
              <span className="min-w-0 flex-1 truncate">{task.titulo}</span>
              <span className="shrink-0 text-stone-500">{nameOf(path)}</span>
            </button>
          ))}
        </section>

        <section className={panel}>
          <h2 className={sectionTitle}>
            Hitos en {MILESTONE_DAYS} días ({upcomingMilestones.length})
          </h2>
          {upcomingMilestones.length === 0 && <p className="text-xs text-stone-500">Sin hitos cercanos.</p>}
          {upcomingMilestones.map(({ milestone, path }) => (
            <button key={path + milestone.id} className={row} onClick={() => onOpenProject(path)}>
              <span className="shrink-0 text-stone-500">{milestone.fecha}</span>
              <span className="min-w-0 flex-1 truncate">◆ {milestone.nombre}</span>
              <span className="shrink-0 text-stone-500">{nameOf(path)}</span>
            </button>
          ))}
        </section>
      </div>
    </div>
  );
}
