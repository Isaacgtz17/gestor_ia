import { listen } from "@tauri-apps/api/event";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  emptyMeta,
  listConversations,
  listSessions,
  saveConversation,
  type ConversationMeta,
  type SessionInfo,
} from "../../lib/claude";
import { compareTasks, saveTask } from "../../lib/tasks";
import { useTerminals } from "../../lib/terminals";
import { button, buttonPrimary, input, label } from "../../lib/ui";
import { useProjectData } from "../../lib/useProjectData";
import { formatTokens, modelLabel, spentTokens, tokensDetail } from "../../lib/tokens";
import PlannerInit from "../PlannerInit";
import ClaudeSetup from "./ClaudeSetup";

interface Props {
  projectPath: string;
  projectName: string;
}

/** Sesión de Claude Code combinada con sus metadatos de `.planner/conversaciones.json`. */
interface Row {
  sessionId: string;
  session: SessionInfo | null;
  meta: ConversationMeta;
  name: string;
  lastActivity: string | null;
}

function formatDate(iso: string | null): string {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString("es", { dateStyle: "short", timeStyle: "short" });
}

/** Pestaña Sesiones: sesiones de Claude Code del proyecto, con nombre, favorita, notas y tareas vinculadas. */
export default function ClaudeTab({ projectPath, projectName }: Props) {
  const { initialized, tasks, reload: reloadTasks } = useProjectData(projectPath);
  const { openTerminal, terminals, renameTerminal } = useTerminals();
  /** Sesión a la que se le está cambiando el nombre en la lista. */
  const [renaming, setRenaming] = useState<{ id: string; text: string } | null>(null);
  const [sessions, setSessions] = useState<SessionInfo[]>([]);
  const [metas, setMetas] = useState<ConversationMeta[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [draft, setDraft] = useState<ConversationMeta | null>(null);

  const reload = useCallback(async () => {
    try {
      setSessions(await listSessions(projectPath));
      setMetas(await listConversations(projectPath));
      setError(null);
    } catch (e) {
      setError(String(e));
    } finally {
      setLoading(false);
    }
  }, [projectPath]);

  useEffect(() => {
    reload();
  }, [reload]);

  // La lista se refresca sola: cuando un agente avisa de su estado, cuando cambia algo en
  // `.planner/` y al volver a la ventana.
  useEffect(() => {
    let timer: number | undefined;
    const soon = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(reload, 400);
    };
    const stops = [listen("claude-state", soon), listen("planner-changed", soon)];
    window.addEventListener("focus", soon);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("focus", soon);
      stops.forEach((stop) => stop.then((off) => off()));
    };
  }, [reload]);

  const rows = useMemo<Row[]>(() => {
    const ids = new Set([...sessions.map((s) => s.sessionId), ...metas.map((m) => m.sessionId)]);
    const list = [...ids].map((sessionId) => {
      const session = sessions.find((s) => s.sessionId === sessionId) ?? null;
      const meta = metas.find((m) => m.sessionId === sessionId) ?? emptyMeta(sessionId);
      return {
        sessionId,
        session,
        meta,
        name: meta.nombre || session?.title || "(sin título)",
        lastActivity: session?.lastActivity ?? meta.ultimaActividad,
      };
    });
    // Favoritas arriba; dentro de cada grupo, la más reciente primero.
    return list.sort(
      (a, b) =>
        Number(b.meta.favorita) - Number(a.meta.favorita) ||
        (b.lastActivity ?? "").localeCompare(a.lastActivity ?? ""),
    );
  }, [sessions, metas]);

  const query = search.trim().toLowerCase();
  const visibleRows = rows.filter(
    (r) =>
      query === "" ||
      [r.name, r.session?.title, r.meta.notas, r.session?.gitBranch, ...r.meta.tareas, ...r.meta.etiquetas]
        .join(" ")
        .toLowerCase()
        .includes(query),
  );
  const selected = rows.find((r) => r.sessionId === selectedId) ?? null;

  function select(row: Row) {
    setSelectedId(row.sessionId);
    setDraft({ ...row.meta, nombre: row.meta.nombre || row.session?.title || "" });
  }

  function openSession(row: Row) {
    openTerminal({
      kind: "claude",
      title: row.name,
      projectPath,
      sessionId: row.sessionId,
      args: ["--resume", row.sessionId],
    });
  }

  function newSession() {
    const sessionId = crypto.randomUUID();
    openTerminal({
      kind: "claude",
      title: `Claude ${projectName}`,
      projectPath,
      sessionId,
      args: ["--session-id", sessionId],
    });
  }

  async function persist(meta: ConversationMeta, previousTasks: string[]) {
    try {
      await saveConversation(projectPath, meta);
      // El vínculo también se guarda en el archivo de cada tarea afectada.
      for (const task of tasks) {
        const wasLinked = previousTasks.includes(task.id);
        const isLinked = meta.tareas.includes(task.id);
        if (wasLinked === isLinked) continue;
        const conversaciones = isLinked
          ? [...new Set([...task.conversaciones, meta.sessionId])]
          : task.conversaciones.filter((id) => id !== meta.sessionId);
        await saveTask(projectPath, { ...task, conversaciones });
      }
      await Promise.all([reload(), reloadTasks()]);
    } catch (e) {
      setError(String(e));
    }
  }

  /** Guarda el nombre escrito en la lista (y lo refleja en el panel, si la sesión está abierta). */
  function commitRename(row: Row) {
    const nombre = renaming?.text.trim();
    setRenaming(null);
    if (!nombre || nombre === row.name) return;
    if (draft?.sessionId === row.sessionId) setDraft({ ...draft, nombre });
    const open = terminals.find((t) => t.sessionId === row.sessionId);
    if (open) renameTerminal(open.id, nombre);
    persist({ ...row.meta, nombre, ultimaActividad: row.lastActivity }, row.meta.tareas);
  }

  function toggleFavorite(row: Row) {
    const meta = { ...row.meta, favorita: !row.meta.favorita, ultimaActividad: row.lastActivity };
    if (draft?.sessionId === row.sessionId) setDraft({ ...draft, favorita: meta.favorita });
    persist(meta, row.meta.tareas);
  }

  function saveDraft() {
    if (!draft || !selected) return;
    persist({ ...draft, ultimaActividad: selected.lastActivity }, selected.meta.tareas);
  }

  function toggleDraftTask(taskId: string) {
    setDraft((d) =>
      d && {
        ...d,
        tareas: d.tareas.includes(taskId) ? d.tareas.filter((t) => t !== taskId) : [...d.tareas, taskId],
      },
    );
  }

  return (
    <div className="flex h-full min-h-0">
      <div className="flex min-w-0 flex-1 flex-col gap-3 p-4">
        <div className="flex flex-wrap items-center gap-2">
          <button className={buttonPrimary} onClick={newSession}>
            + Nueva sesión
          </button>
          <input
            className={`${input} !w-64`}
            placeholder="Buscar sesiones…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <span className="ml-auto text-xs text-stone-500">{rows.length} sesiones</span>
        </div>

        <ClaudeSetup projectPath={projectPath} />

        {error && <p className="text-xs text-red-600 dark:text-red-400">{error}</p>}
        {initialized === false && <PlannerInit projectPath={projectPath} onDone={reloadTasks} />}

        <div className="min-h-0 flex-1 overflow-y-auto border border-stone-300 dark:border-stone-700">
          {loading && <p className="p-3 text-xs text-stone-500">Leyendo sesiones…</p>}
          {!loading && visibleRows.length === 0 && (
            <p className="p-3 text-xs text-stone-500">
              {rows.length === 0 ? "Este proyecto todavía no tiene sesiones de Claude Code." : "Sin resultados."}
            </p>
          )}
          {visibleRows.map((row) => (
            <div
              key={row.sessionId}
              onClick={() => select(row)}
              onDoubleClick={() => openSession(row)}
              className={`flex cursor-pointer items-center gap-2 border-b border-stone-200 px-2 py-1.5 dark:border-stone-800 ${
                row.sessionId === selectedId
                  ? "bg-orange-100 dark:bg-orange-950/40"
                  : "hover:bg-stone-200 dark:hover:bg-stone-900"
              }`}
            >
              <button
                title={row.meta.favorita ? "Quitar de favoritas" : "Marcar como favorita"}
                disabled={!initialized}
                className={`w-5 shrink-0 text-sm disabled:opacity-30 ${
                  row.meta.favorita ? "text-amber-500" : "text-stone-400 hover:text-amber-500"
                }`}
                onClick={(e) => {
                  e.stopPropagation();
                  toggleFavorite(row);
                }}
              >
                {row.meta.favorita ? "★" : "☆"}
              </button>
              <div className="min-w-0 flex-1">
                {renaming?.id === row.sessionId ? (
                  <input
                    autoFocus
                    className={`${input} !py-0.5`}
                    value={renaming.text}
                    onClick={(e) => e.stopPropagation()}
                    onDoubleClick={(e) => e.stopPropagation()}
                    onChange={(e) => setRenaming({ id: row.sessionId, text: e.target.value })}
                    onBlur={() => commitRename(row)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") commitRename(row);
                      if (e.key === "Escape") setRenaming(null);
                    }}
                  />
                ) : (
                  <p className="truncate text-sm">{row.name}</p>
                )}
                <p className="truncate text-[11px] text-stone-500">
                  {formatDate(row.lastActivity)}
                  {row.session ? ` · ${row.session.messageCount} mensajes` : " · sin actividad todavía"}
                  {row.session?.gitBranch ? ` · ${row.session.gitBranch}` : ""}
                  {row.session && spentTokens(row.session.tokens) > 0 && (
                    <span title={tokensDetail(row.session.tokens, row.session.model)}>
                      {" · "}
                      {row.session.model ? `${modelLabel(row.session.model)} · ` : ""}
                      {formatTokens(spentTokens(row.session.tokens))} tokens
                    </span>
                  )}
                  {row.meta.tareas.length > 0 ? ` · ${row.meta.tareas.join(", ")}` : ""}
                </p>
              </div>
              <button
                className={button}
                disabled={!initialized}
                title={
                  initialized
                    ? "Cambiar el nombre de esta sesión"
                    : "Para renombrar, primero inicializa .planner (aviso de arriba o pestaña Tareas)"
                }
                onClick={(e) => {
                  e.stopPropagation();
                  setRenaming({ id: row.sessionId, text: row.name });
                }}
              >
                ✎ Renombrar
              </button>
              <button
                className={button}
                onClick={(e) => {
                  e.stopPropagation();
                  openSession(row);
                }}
              >
                Abrir
              </button>
            </div>
          ))}
        </div>
      </div>

      {selected && draft && (
        <aside className="flex w-80 shrink-0 flex-col gap-3 overflow-y-auto border-l border-stone-300 p-4 dark:border-stone-700">
          <div>
            <label className={label}>Nombre</label>
            <input
              className={input}
              value={draft.nombre}
              onChange={(e) => setDraft({ ...draft, nombre: e.target.value })}
            />
          </div>
          <div>
            <label className={label}>Notas</label>
            <textarea
              rows={6}
              className={`${input} resize-y`}
              value={draft.notas}
              onChange={(e) => setDraft({ ...draft, notas: e.target.value })}
            />
          </div>
          <div>
            <label className={label}>Tareas vinculadas</label>
            {tasks.length === 0 && <p className="text-xs text-stone-500">El proyecto no tiene tareas.</p>}
            <div className="max-h-40 overflow-y-auto">
              {[...tasks].sort(compareTasks).map((task) => (
                <label
                  key={task.archivo}
                  className="flex items-center gap-2 px-1 py-0.5 text-xs hover:bg-stone-200 dark:hover:bg-stone-800"
                >
                  <input
                    type="checkbox"
                    className="accent-orange-700"
                    checked={draft.tareas.includes(task.id)}
                    onChange={() => toggleDraftTask(task.id)}
                  />
                  <span className="text-stone-500">{task.id}</span>
                  <span className="truncate">{task.titulo}</span>
                </label>
              ))}
            </div>
          </div>
          <p className="text-[11px] break-all text-stone-500">Sesión: {selected.sessionId}</p>
          <div className="flex gap-2">
            <button className={buttonPrimary} disabled={!initialized} onClick={saveDraft}>
              Guardar
            </button>
            <button className={button} onClick={() => openSession(selected)}>
              Abrir
            </button>
            <button className={button} onClick={() => setSelectedId(null)}>
              Cerrar
            </button>
          </div>
        </aside>
      )}
    </div>
  );
}
