import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { listConversations, listSessions, type ConversationMeta, type SessionInfo } from "../../lib/claude";
import { compareTasks, toIsoDate, todayIso } from "../../lib/tasks";
import {
  addTime,
  currentMonth,
  deleteTime,
  entryMinutes,
  formatClock,
  formatMinutes,
  listTime,
  listTimeMonths,
  sessionActivity,
  stopTimer,
  unionMinutes,
  updateTime,
  useActiveTimer,
  useElapsedSeconds,
  type ActivityBlock,
  type TimeEntry,
  type TimeRecord,
} from "../../lib/time";
import { button, buttonDanger, buttonPrimary, input, label } from "../../lib/ui";
import { useProjectData } from "../../lib/useProjectData";

/** Registro en edición: uno existente o uno nuevo (`record` = null). */
interface Editing {
  record: TimeRecord | null;
  tarea: string;
  /** Valores de <input type="datetime-local">: AAAA-MM-DDTHH:MM */
  inicio: string;
  fin: string;
  nota: string;
}

const cell = "border-b border-stone-200 px-2 py-1 text-left dark:border-stone-800";

/**
 * Pestaña Tiempo: tiempo automático (deducido de las sesiones de Claude Code) y, aparte,
 * los registros manuales o de cronómetro del mes, que se pueden editar.
 */
export default function TimeTab({ projectPath }: { projectPath: string }) {
  const { initialized, tasks } = useProjectData(projectPath);
  const timer = useActiveTimer();
  const running = timer && timer.projectPath === projectPath ? timer : null;
  const elapsed = useElapsedSeconds(running?.inicio ?? null);

  const [month, setMonth] = useState(currentMonth());
  const [months, setMonths] = useState<string[]>([]);
  const [records, setRecords] = useState<TimeRecord[]>([]);
  const [activity, setActivity] = useState<ActivityBlock[]>([]);
  const [sessions, setSessions] = useState<SessionInfo[]>([]);
  const [metas, setMetas] = useState<ConversationMeta[]>([]);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    try {
      const found = await listTimeMonths(projectPath);
      setRecords(await listTime(projectPath, month));
      const sessionList = await listSessions(projectPath);
      const sessionMonths = sessionList
        .map((s) => (s.lastActivity ? toIsoDate(new Date(s.lastActivity)).slice(0, 7) : null))
        .filter((m): m is string => !!m && /^\d{4}-\d{2}$/.test(m));
      setMonths([...new Set([currentMonth(), ...found, ...sessionMonths])].sort().reverse());
      // Tiempo automático del mes, con los datos para saber a qué tarea pertenece cada sesión.
      setActivity(await sessionActivity(projectPath, `${month}-01`, `${month}-31`));
      setSessions(sessionList);
      setMetas(await listConversations(projectPath).catch(() => []));
      setError(null);
    } catch (e) {
      setError(String(e));
    }
  }, [projectPath, month]);

  // Se recarga también cuando el cronómetro se inicia o se detiene (aparece un registro nuevo).
  useEffect(() => {
    reload();
  }, [reload, timer?.inicio]);

  const sorted = useMemo(() => [...records].sort((a, b) => b.inicio.localeCompare(a.inicio)), [records]);
  const totalMinutes = records.reduce((sum, r) => sum + entryMinutes(r), 0);
  const titleOf = (taskId: string) => tasks.find((t) => t.id === taskId)?.titulo ?? "";

  const byTask = useMemo(() => {
    const totals = new Map<string, number>();
    for (const record of records) {
      totals.set(record.tarea, (totals.get(record.tarea) ?? 0) + entryMinutes(record));
    }
    return [...totals.entries()].sort((a, b) => b[1] - a[1]);
  }, [records]);

  // Tiempo automático agrupado: por la tarea vinculada a la sesión o, si no tiene, por la sesión.
  const autoTotal = unionMinutes(activity);
  const autoGroups = useMemo(() => {
    const groups = new Map<string, { label: string; blocks: ActivityBlock[] }>();
    for (const block of activity) {
      const meta = metas.find((m) => m.sessionId === block.sessionId);
      const taskId = meta?.tareas[0];
      const key = taskId ? `tarea:${taskId}` : `sesion:${block.sessionId}`;
      if (!groups.has(key)) {
        const task = tasks.find((t) => t.id === taskId);
        const sessionName =
          meta?.nombre || sessions.find((s) => s.sessionId === block.sessionId)?.title || "(sesión sin título)";
        groups.set(key, {
          label: taskId ? `${taskId} ${task?.titulo ?? ""}` : `✳ ${sessionName}`,
          blocks: [],
        });
      }
      groups.get(key)!.blocks.push(block);
    }
    return [...groups.values()]
      .map((group) => ({ label: group.label, minutes: unionMinutes(group.blocks) }))
      .sort((a, b) => b.minutes - a.minutes);
  }, [activity, metas, sessions, tasks]);

  /** Nombre para mostrar de un rato: la tarea vinculada a su sesión o, si no hay, la sesión. */
  const blockLabel = (block: ActivityBlock) => {
    const meta = metas.find((m) => m.sessionId === block.sessionId);
    const taskId = meta?.tareas[0];
    if (taskId) return `${taskId} ${tasks.find((t) => t.id === taskId)?.titulo ?? ""}`;
    return meta?.nombre || sessions.find((s) => s.sessionId === block.sessionId)?.title || "(sesión sin título)";
  };

  // Diario: qué se trabajó cada día, del más reciente al más antiguo.
  const activityDays = useMemo(() => {
    const days = new Map<string, ActivityBlock[]>();
    for (const block of activity) {
      const day = block.inicio.slice(0, 10);
      days.set(day, [...(days.get(day) ?? []), block]);
    }
    return [...days.entries()].sort((a, b) => b[0].localeCompare(a[0]));
  }, [activity]);

  function startEditing(record: TimeRecord | null) {
    setConfirmDelete(false);
    if (record) {
      setEditing({
        record,
        tarea: record.tarea,
        inicio: record.inicio.slice(0, 16),
        fin: record.fin.slice(0, 16),
        nota: record.nota,
      });
    } else {
      const day = todayIso();
      setEditing({ record: null, tarea: "", inicio: `${day}T09:00`, fin: `${day}T10:00`, nota: "" });
    }
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!editing) return;
    const { record } = editing;
    // Se parte del registro original para conservar campos que la app no conoce.
    const { month: _month, index: _index, ...original } = record ?? ({} as Partial<TimeRecord>);
    const entry: TimeEntry = {
      ...original,
      tarea: editing.tarea,
      inicio: `${editing.inicio}:00`,
      fin: `${editing.fin}:00`,
      nota: editing.nota.trim(),
    };
    try {
      if (record) await updateTime(projectPath, record.month, record.index, entry);
      else await addTime(projectPath, entry);
      setEditing(null);
      await reload();
    } catch (e) {
      setError(String(e));
    }
  }

  async function handleDelete() {
    if (!editing?.record) return;
    try {
      await deleteTime(projectPath, editing.record.month, editing.record.index);
      setEditing(null);
      await reload();
    } catch (e) {
      setError(String(e));
    }
  }

  if (initialized === null) return <div className="p-5 text-sm text-stone-500">Cargando…</div>;
  if (!initialized) {
    return (
      <div className="p-5 text-sm text-stone-500">
        Este proyecto no tiene <code>.planner/</code>. Inicialízalo desde la pestaña Tareas.
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col gap-3 overflow-y-auto p-4">
      <div className="flex flex-wrap items-center gap-2">
        <button className={buttonPrimary} onClick={() => startEditing(null)}>
          + Registro manual
        </button>
        <select className={`${input} !w-auto`} value={month} onChange={(e) => setMonth(e.target.value)}>
          {months.map((m) => (
            <option key={m} value={m}>
              {m}
            </option>
          ))}
        </select>
        <span className="text-xs text-stone-500">
          Manual: <b className="text-stone-900 dark:text-stone-100">{formatMinutes(totalMinutes)}</b>
        </span>
        {running ? (
          <span className="ml-auto flex items-center gap-2 border border-orange-600 px-2 py-1 text-xs">
            ⏱ {running.tarea} {running.titulo} · {formatClock(elapsed)}
            <button className={button} onClick={() => stopTimer().catch((e) => setError(String(e)))}>
              ■ Detener
            </button>
          </span>
        ) : (
          <span className="ml-auto text-xs text-stone-500">
            El cronómetro se inicia con ▶ en una tarjeta de la pestaña Tareas.
          </span>
        )}
      </div>

      {error && <p className="text-xs text-red-600 dark:text-red-400">{error}</p>}

      <section className="border border-orange-600 p-3">
        <h2 className={label}>
          Automático — tiempo con Claude Code en {month}:{" "}
          <b className="text-stone-900 dark:text-stone-100">{formatMinutes(autoTotal)}</b>
        </h2>
        <p className="mb-2 text-[11px] text-stone-500">
          Se calcula solo con las horas de los mensajes de cada sesión: mensajes seguidos cuentan como un rato de
          trabajo y una pausa de más de 10 minutos lo corta. No hay que iniciar ni detener nada. Vincula una sesión
          a una tarea (pestaña Claude) para que su tiempo aparezca con el nombre de la tarea.
        </p>
        {autoGroups.length === 0 && <p className="text-xs text-stone-500">Sin sesiones de Claude en este mes.</p>}
        {autoGroups.map((group) => (
          <div key={group.label} className="flex items-center gap-2 py-0.5 text-xs">
            <span className="w-64 shrink-0 truncate" title={group.label}>
              {group.label}
            </span>
            <span className="h-2 flex-1 bg-stone-300 dark:bg-stone-800">
              <span
                className="block h-full bg-orange-700"
                style={{ width: `${autoTotal > 0 ? Math.min(100, (group.minutes / autoTotal) * 100) : 0}%` }}
              />
            </span>
            <span className="w-20 shrink-0 text-right">{formatMinutes(group.minutes)}</span>
          </div>
        ))}
      </section>

      {activityDays.length > 0 && (
        <section className="border border-stone-300 p-3 dark:border-stone-700">
          <h2 className={label}>Diario — qué trabajé cada día (automático)</h2>
          {activityDays.map(([day, blocks]) => (
            <div key={day} className="mb-3 last:mb-0">
              <p className="text-xs font-bold">
                {day} · {formatMinutes(unionMinutes(blocks))}
              </p>
              {blocks.map((block) => (
                <div key={block.sessionId + block.inicio} className="mt-1 border-l-2 border-orange-700 pl-2">
                  <p className="text-xs">
                    <span className="text-stone-500">
                      {block.inicio.slice(11, 16)}–{block.fin.slice(11, 16)} · {formatMinutes(entryMinutes({ ...block, tarea: "", nota: "" }))}
                    </span>{" "}
                    {blockLabel(block)}
                  </p>
                  {block.prompts.map((prompt, index) => (
                    <p key={index} className="truncate text-[11px] text-stone-500 select-text" title={prompt}>
                      › {prompt}
                    </p>
                  ))}
                </div>
              ))}
            </div>
          ))}
        </section>
      )}

      {byTask.length > 0 && (
        <section className="border border-stone-300 p-3 dark:border-stone-700">
          <h2 className={label}>Manual — por tarea</h2>
          {byTask.map(([taskId, minutes]) => (
            <div key={taskId || "sin-tarea"} className="flex items-center gap-2 py-0.5 text-xs">
              <span className="w-64 shrink-0 truncate">
                {taskId ? `${taskId} ${titleOf(taskId)}` : "(sin tarea)"}
              </span>
              <span className="h-2 flex-1 bg-stone-300 dark:bg-stone-800">
                <span
                  className="block h-full bg-orange-700"
                  style={{ width: `${totalMinutes > 0 ? (minutes / totalMinutes) * 100 : 0}%` }}
                />
              </span>
              <span className="w-20 shrink-0 text-right">{formatMinutes(minutes)}</span>
            </div>
          ))}
        </section>
      )}

      <section className="border border-stone-300 dark:border-stone-700">
        <table className="w-full text-xs">
          <thead>
            <tr className="text-[11px] uppercase tracking-wider text-stone-500">
              <th className={cell}>Día</th>
              <th className={cell}>Horario</th>
              <th className={cell}>Duración</th>
              <th className={cell}>Tarea</th>
              <th className={cell}>Nota</th>
              <th className={cell} />
            </tr>
          </thead>
          <tbody>
            {sorted.length === 0 && (
              <tr>
                <td className="px-2 py-3 text-stone-500" colSpan={6}>
                  Sin registros manuales en {month}. (Opcional: sirven para trabajo fuera de Claude.)
                </td>
              </tr>
            )}
            {sorted.map((record) => (
              <tr key={`${record.month}-${record.index}`} className="hover:bg-stone-200 dark:hover:bg-stone-900">
                <td className={cell}>{record.inicio.slice(0, 10)}</td>
                <td className={cell}>
                  {record.inicio.slice(11, 16)}–{record.fin.slice(11, 16)}
                </td>
                <td className={cell}>{formatMinutes(entryMinutes(record))}</td>
                <td className={`${cell} max-w-64 truncate`}>
                  {record.tarea ? `${record.tarea} ${titleOf(record.tarea)}` : "(sin tarea)"}
                </td>
                <td className={`${cell} max-w-64 truncate text-stone-500`}>{record.nota}</td>
                <td className={`${cell} text-right`}>
                  <button className={button} onClick={() => startEditing(record)}>
                    Editar
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      {editing && (
        <div
          className="fixed inset-0 z-20 flex items-center justify-center bg-black/50 p-6"
          onMouseDown={(e) => e.target === e.currentTarget && setEditing(null)}
        >
          <form
            onSubmit={handleSubmit}
            onKeyDown={(e) => e.key === "Escape" && setEditing(null)}
            className="w-full max-w-md border border-stone-400 bg-stone-50 dark:border-stone-600 dark:bg-stone-900"
          >
            <div className="border-b border-stone-300 px-4 py-2 text-xs uppercase tracking-wider text-stone-600 dark:border-stone-700 dark:text-stone-400">
              {editing.record ? "Editar registro" : "Registro manual"}
            </div>
            <div className="space-y-3 p-4">
              <div>
                <label className={label}>Tarea</label>
                <select
                  className={input}
                  value={editing.tarea}
                  onChange={(e) => setEditing({ ...editing, tarea: e.target.value })}
                >
                  <option value="">(sin tarea)</option>
                  {[...tasks].sort(compareTasks).map((t) => (
                    <option key={t.archivo} value={t.id}>
                      {t.id} — {t.titulo}
                    </option>
                  ))}
                  {/* Tarea del registro que ya no existe */}
                  {editing.tarea && !tasks.some((t) => t.id === editing.tarea) && (
                    <option value={editing.tarea}>{editing.tarea} (no existe)</option>
                  )}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className={label}>Inicio</label>
                  <input
                    type="datetime-local"
                    required
                    className={input}
                    value={editing.inicio}
                    onChange={(e) => setEditing({ ...editing, inicio: e.target.value })}
                  />
                </div>
                <div>
                  <label className={label}>Fin</label>
                  <input
                    type="datetime-local"
                    required
                    className={input}
                    value={editing.fin}
                    onChange={(e) => setEditing({ ...editing, fin: e.target.value })}
                  />
                </div>
              </div>
              <div>
                <label className={label}>Nota</label>
                <input
                  className={input}
                  value={editing.nota}
                  onChange={(e) => setEditing({ ...editing, nota: e.target.value })}
                />
              </div>
            </div>
            <div className="flex items-center gap-2 border-t border-stone-300 px-4 py-2 dark:border-stone-700">
              {editing.record &&
                (confirmDelete ? (
                  <button type="button" className={buttonDanger} onClick={handleDelete}>
                    ¿Seguro? Borrar
                  </button>
                ) : (
                  <button type="button" className={buttonDanger} onClick={() => setConfirmDelete(true)}>
                    Borrar
                  </button>
                ))}
              <div className="flex-1" />
              <button type="button" className={button} onClick={() => setEditing(null)}>
                Cancelar
              </button>
              <button type="submit" className={buttonPrimary}>
                Guardar
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
