import { useCallback, useEffect, useState } from "react";
import type { ProjectEntry } from "../lib/config";
import { projectsSnapshot, type ProjectSnapshot } from "../lib/overview";
import { compareTasks, isoDaysFromToday, isOverdue, toIsoDate, todayIso, type Task } from "../lib/tasks";
import { addTokens, formatTokens, NO_TOKENS, spentTokens, tokensDetail } from "../lib/tokens";
import {
  entryMinutes,
  formatMinutes,
  projectsTime,
  unionMinutes,
  useActiveTimer,
  type ProjectTime,
} from "../lib/time";
import { button } from "../lib/ui";

interface Props {
  projects: ProjectEntry[];
  onOpenProject: (path: string) => void;
}

const DAY_NAMES = ["Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado", "Domingo"];

/** Los siete días (AAAA-MM-DD) de la semana que empieza el lunes, desplazada `offset` semanas. */
function weekDays(offset: number): string[] {
  const monday = new Date();
  const weekday = (monday.getDay() + 6) % 7; // lunes = 0
  monday.setDate(monday.getDate() - weekday + offset * 7);
  return Array.from({ length: 7 }, (_, i) => {
    const day = new Date(monday);
    day.setDate(monday.getDate() + i);
    return toIsoDate(day);
  });
}

/** ¿La tarea toca trabajarse ese día? Sí, si el día cae entre su inicio y su fin. */
function isOnDay(task: Task, day: string): boolean {
  const start = task.inicio ?? task.fin;
  const end = task.fin ?? task.inicio;
  return !!start && !!end && start <= day && day <= end;
}

const PRIORITY_MARK: Record<string, string> = {
  alta: "border-l-orange-700",
  media: "border-l-stone-400",
  baja: "border-l-stone-300 dark:border-l-stone-700",
};

/**
 * Mi semana: avance de cada proyecto e hitos cercanos en una línea, las tareas atrasadas,
 * y las tareas de todos los proyectos para cada día (según sus fechas) con el tiempo trabajado.
 */
export default function WeekView({ projects, onOpenProject }: Props) {
  const [offset, setOffset] = useState(0);
  const [snapshots, setSnapshots] = useState<ProjectSnapshot[] | null>(null);
  const [times, setTimes] = useState<ProjectTime[]>([]);
  const [error, setError] = useState<string | null>(null);
  const timer = useActiveTimer();

  const days = weekDays(offset);
  const from = days[0];
  const to = days[6];
  const pathsKey = projects.map((p) => p.path).join("|");

  const reload = useCallback(async () => {
    const paths = pathsKey === "" ? [] : pathsKey.split("|");
    try {
      setSnapshots(await projectsSnapshot(paths));
      setTimes(await projectsTime(paths, from, to));
      setError(null);
    } catch (e) {
      setError(String(e));
    }
  }, [pathsKey, from, to]);

  // Se recarga también al detener el cronómetro: aparece tiempo nuevo.
  useEffect(() => {
    reload();
  }, [reload, timer?.inicio]);

  // Y al volver a la ventana, por si Claude o tú cambiaron tareas mientras tanto.
  useEffect(() => {
    window.addEventListener("focus", reload);
    return () => window.removeEventListener("focus", reload);
  }, [reload]);

  if (error) return <div className="p-5 text-sm text-red-600 dark:text-red-400">{error}</div>;
  if (!snapshots) return <div className="p-5 text-sm text-stone-500">Cargando…</div>;

  const today = todayIso();
  const nameOf = (path: string) => projects.find((p) => p.path === path)?.name ?? path;
  const open = snapshots
    .filter((s) => s.initialized)
    .flatMap((s) => s.tasks.filter((t) => t.estado !== "hecha").map((task) => ({ task, path: s.path })));
  const overdue = open
    .filter(({ task }) => isOverdue(task))
    .sort((a, b) => a.task.fin!.localeCompare(b.task.fin!));

  const minutesOn = (day: string) =>
    times
      .flatMap((t) => t.records)
      .filter((r) => r.inicio.slice(0, 10) === day)
      .reduce((sum, r) => sum + entryMinutes(r), 0);
  /** Tiempo automático (sesiones de Claude Code) de un día, sumando todos los proyectos. */
  const autoMinutesOn = (day: string) =>
    times.reduce(
      (sum, t) => sum + unionMinutes(t.activity.filter((block) => block.inicio.slice(0, 10) === day)),
      0,
    );
  /** Tokens gastados con Claude Code un día, sumando todos los proyectos. */
  const tokensOn = (day: string) =>
    times
      .flatMap((t) => t.tokens ?? [])
      .filter((entry) => entry.day === day)
      .reduce(addTokens, NO_TOKENS);
  /** Sesiones de Claude trabajadas un día: tiempo y lo que se pidió, de mayor a menor tiempo. */
  const workedOn = (day: string) =>
    times
      .flatMap((t) => {
        const bySession = new Map<string, typeof t.activity>();
        for (const block of t.activity.filter((b) => b.inicio.slice(0, 10) === day)) {
          bySession.set(block.sessionId, [...(bySession.get(block.sessionId) ?? []), block]);
        }
        return [...bySession.entries()].map(([sessionId, blocks]) => ({
          path: t.path,
          sessionId,
          minutes: unionMinutes(blocks),
          prompts: blocks.flatMap((b) => b.prompts),
        }));
      })
      .sort((a, b) => b.minutes - a.minutes);
  // Avance de cada proyecto con tareas: hechas / total y cuántas van atrasadas.
  const progress = snapshots
    .filter((s) => s.initialized && s.tasks.length > 0)
    .map((s) => {
      const total = s.tasks.length;
      const done = s.tasks.filter((t) => t.estado === "hecha").length;
      return { path: s.path, total, done, late: s.tasks.filter(isOverdue).length };
    });
  // Hitos de los próximos 30 días, del más cercano al más lejano.
  const milestoneLimit = isoDaysFromToday(30);
  const milestones = snapshots
    .filter((s) => s.initialized)
    .flatMap((s) => s.milestones.map((milestone) => ({ milestone, path: s.path })))
    .filter(({ milestone }) => milestone.fecha && milestone.fecha >= today && milestone.fecha <= milestoneLimit)
    .sort((a, b) => a.milestone.fecha!.localeCompare(b.milestone.fecha!));
  const weekMinutes = days.reduce((sum, day) => sum + minutesOn(day), 0);
  const weekAutoMinutes = days.reduce((sum, day) => sum + autoMinutesOn(day), 0);
  const weekTokens = days.map(tokensOn).reduce(addTokens, NO_TOKENS);

  const taskRow = (task: Task, path: string, extra?: string) => (
    <button
      key={path + task.archivo}
      title={`${task.titulo} — ${nameOf(path)}`}
      onClick={() => onOpenProject(path)}
      className={`block w-full border-l-4 bg-white px-2 py-1 text-left hover:bg-orange-100 dark:bg-stone-900 dark:hover:bg-stone-800 ${
        PRIORITY_MARK[task.prioridad] ?? PRIORITY_MARK.media
      }`}
    >
      <span className="block truncate text-xs">{task.titulo}</span>
      <span className="block truncate text-[11px] text-stone-500">
        {extra ? `${extra} · ` : ""}
        {nameOf(path)} · {task.id}
      </span>
    </button>
  );

  return (
    <div className="flex h-full flex-col gap-3 p-4">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="text-base font-bold">Mi semana</h1>
        <button className={button} onClick={() => setOffset((o) => o - 1)}>
          ← Anterior
        </button>
        <button className={button} disabled={offset === 0} onClick={() => setOffset(0)}>
          Esta semana
        </button>
        <button className={button} onClick={() => setOffset((o) => o + 1)}>
          Siguiente →
        </button>
        <span className="text-xs text-stone-500">
          {from} a {to}
        </span>
        <span className="ml-auto text-xs text-stone-500">
          Con Claude: <b className="text-stone-900 dark:text-stone-100">{formatMinutes(weekAutoMinutes)}</b>
          {spentTokens(weekTokens) > 0 && (
            <span title={`Tokens gastados esta semana en estos proyectos\n${tokensDetail(weekTokens)}`}>
              {" · "}
              <b className="text-stone-900 dark:text-stone-100">{formatTokens(spentTokens(weekTokens))}</b> tokens
            </span>
          )}
          {weekMinutes > 0 && <> · manual: {formatMinutes(weekMinutes)}</>}
        </span>
      </div>

      {(progress.length > 0 || milestones.length > 0) && (
        <div className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-1 text-[11px]">
          {progress.map((p) => (
            <button
              key={p.path}
              title={`${nameOf(p.path)}: ${p.done} de ${p.total} tareas hechas${p.late > 0 ? `, ${p.late} atrasadas` : ""}`}
              className="flex items-center gap-1.5 hover:text-orange-700 dark:hover:text-orange-400"
              onClick={() => onOpenProject(p.path)}
            >
              <span className="max-w-32 truncate font-bold">{nameOf(p.path)}</span>
              <span className="h-1.5 w-16 bg-stone-300 dark:bg-stone-800">
                <span className="block h-full bg-orange-700" style={{ width: `${(p.done / p.total) * 100}%` }} />
              </span>
              <span className="text-stone-500">
                {p.done}/{p.total}
              </span>
              {p.late > 0 && <span className="text-red-600 dark:text-red-400">{p.late} ⚠</span>}
            </button>
          ))}
          {milestones.map(({ milestone, path }) => (
            <button
              key={path + milestone.id}
              title={`Hito de ${nameOf(path)}`}
              className="text-stone-500 hover:text-orange-700 dark:hover:text-orange-400"
              onClick={() => onOpenProject(path)}
            >
              ◆ {milestone.fecha!.slice(5)} {milestone.nombre}
            </button>
          ))}
        </div>
      )}

      {overdue.length > 0 && (
        <section className="shrink-0 border border-red-600 p-2">
          <h2 className="mb-1.5 text-[11px] uppercase tracking-widest text-red-600 dark:text-red-400">
            Atrasadas ({overdue.length})
          </h2>
          <div className="grid max-h-32 gap-1.5 overflow-y-auto sm:grid-cols-2 lg:grid-cols-4">
            {overdue.map(({ task, path }) => taskRow(task, path, `venció ${task.fin}`))}
          </div>
        </section>
      )}

      <div className="grid min-h-0 flex-1 grid-cols-7 gap-2">
        {days.map((day, index) => {
          const dayTasks = open
            .filter(({ task }) => isOnDay(task, day) && !isOverdue(task))
            .sort((a, b) => compareTasks(a.task, b.task));
          const minutes = minutesOn(day);
          const autoMinutes = autoMinutesOn(day);
          const dayTokens = spentTokens(tokensOn(day));
          const isToday = day === today;
          return (
            <section
              key={day}
              className={`flex min-h-0 min-w-0 flex-col border ${
                isToday ? "border-orange-600" : "border-stone-300 dark:border-stone-700"
              }`}
            >
              <header
                title="✳ tiempo automático con Claude Code y tokens gastados · ⏱ tiempo manual o de cronómetro"
                className={`shrink-0 border-b px-2 py-1 ${
                  isToday
                    ? "border-orange-600 bg-orange-700 text-white"
                    : "border-stone-300 text-stone-600 dark:border-stone-700 dark:text-stone-400"
                }`}
              >
                <p className="truncate text-[11px] uppercase tracking-wider">
                  {DAY_NAMES[index]} {day.slice(8)}
                  {isToday ? " · hoy" : ""}
                </p>
                <p className={`text-[11px] ${isToday ? "text-orange-100" : "text-stone-500"}`}>
                  {dayTasks.length} tareas
                  {autoMinutes > 0 ? ` · ✳ ${formatMinutes(autoMinutes)}` : ""}
                  {dayTokens > 0 ? ` · ${formatTokens(dayTokens)} tok` : ""}
                  {minutes > 0 ? ` · ⏱ ${formatMinutes(minutes)}` : ""}
                  {autoMinutes + minutes === 0 ? " · sin tiempo" : ""}
                </p>
              </header>
              <div className="min-h-0 flex-1 space-y-1.5 overflow-y-auto bg-stone-100 p-1.5 dark:bg-stone-900/40">
                {dayTasks.map(({ task, path }) => taskRow(task, path))}
                {/* Lo trabajado ese día con Claude Code, por sesión. */}
                {workedOn(day).map((work) => (
                  <button
                    key={work.path + work.sessionId}
                    title={`${nameOf(work.path)} — ${formatMinutes(work.minutes)}\n${work.prompts.join("\n")}`}
                    onClick={() => onOpenProject(work.path)}
                    className="block w-full border-l-4 border-l-transparent px-2 py-1 text-left hover:bg-orange-100 dark:hover:bg-stone-800"
                  >
                    <span className="block truncate text-[11px] text-stone-700 dark:text-stone-300">
                      ✳ {work.prompts[0] ?? "(sesión de Claude)"}
                    </span>
                    <span className="block truncate text-[11px] text-stone-500">
                      {formatMinutes(work.minutes)} · {nameOf(work.path)}
                    </span>
                  </button>
                ))}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}
