import { lazy, Suspense, useCallback, useEffect, useState, type FormEvent } from "react";
import { deleteDoc, docTitle, listDocs, uniqueDocName, writeDoc, type DocInfo } from "../../lib/docs";
import { elementsToFlowchart, type FlowchartResult } from "../../lib/excalidrawToMermaid";
import { getProjectInfo } from "../../lib/projects";
import { buttonDanger, buttonPrimary, input } from "../../lib/ui";
import type { BoardApi } from "./Board";
import SendToClaudeDialog from "./SendToClaudeDialog";

// Excalidraw pesa varios MB: se descarga solo al abrir esta pestaña.
const Board = lazy(() => import("./Board"));

const EMPTY_BOARD = JSON.stringify(
  { type: "excalidraw", version: 2, source: "planner", elements: [], appState: {}, files: {} },
  null,
  2,
);

/** Pestaña Pizarrón: lista de pizarrones a la izquierda y lienzo de Excalidraw a la derecha. */
export default function WhiteboardTab({ projectPath }: { projectPath: string }) {
  const [initialized, setInitialized] = useState<boolean | null>(null);
  const [boards, setBoards] = useState<DocInfo[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [newTitle, setNewTitle] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [api, setApi] = useState<BoardApi | null>(null);
  const [sending, setSending] = useState<{ flow: FlowchartResult; usedWholeBoard: boolean } | null>(null);

  const reload = useCallback(async () => {
    try {
      const info = await getProjectInfo(projectPath);
      setInitialized(info.initialized);
      if (info.initialized) setBoards(await listDocs(projectPath, "pizarron"));
    } catch (e) {
      setError(String(e));
    }
  }, [projectPath]);

  useEffect(() => {
    reload();
  }, [reload]);

  // Funciones estables: si cambiaran en cada render, el lienzo se recargaría.
  const handleApi = useCallback((next: BoardApi | null) => setApi(next), []);
  const handleError = useCallback((message: string) => setError(message), []);

  async function handleCreate(event: FormEvent) {
    event.preventDefault();
    const title = newTitle?.trim();
    if (!title) return;
    try {
      const name = uniqueDocName(title, "excalidraw", boards.map((b) => b.name));
      await writeDoc(projectPath, "pizarron", name, EMPTY_BOARD);
      await reload();
      setSelected(name);
      setNewTitle(null);
      setError(null);
    } catch (e) {
      setError(String(e));
    }
  }

  async function handleDelete() {
    if (!selected) return;
    try {
      await deleteDoc(projectPath, "pizarron", selected);
      setSelected(null);
      setConfirmDelete(false);
      await reload();
    } catch (e) {
      setError(String(e));
    }
  }

  function startSending() {
    if (!api) return;
    const all = api.getSceneElements();
    const selectedIds = Object.entries(api.getAppState().selectedElementIds)
      .filter(([, isSelected]) => isSelected)
      .map(([id]) => id);
    const usedWholeBoard = selectedIds.length === 0;
    // Con selección: los elementos elegidos más el texto que llevan dentro.
    const chosen = usedWholeBoard
      ? all
      : all.filter((e) => selectedIds.includes(e.id) || (e.containerId && selectedIds.includes(e.containerId)));
    const flow = elementsToFlowchart(chosen);
    if (flow.nodeCount === 0 && flow.notes.length === 0) {
      setError("No hay cajas ni texto que enviar. Dibuja algo primero.");
      return;
    }
    setError(null);
    setSending({ flow, usedWholeBoard });
  }

  if (initialized === null) return <div className="p-5 text-sm text-stone-500">{error ?? "Cargando…"}</div>;
  if (!initialized) {
    return (
      <div className="p-5 text-sm text-stone-500">
        Este proyecto no tiene <code>.planner/</code>. Inicialízalo desde la pestaña Tareas.
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0">
      <div className="flex w-52 shrink-0 flex-col border-r border-stone-300 dark:border-stone-700">
        <div className="p-2">
          {newTitle === null ? (
            <button className={`${buttonPrimary} w-full`} onClick={() => setNewTitle("")}>
              + Nuevo pizarrón
            </button>
          ) : (
            <form onSubmit={handleCreate} className="flex gap-1">
              <input
                autoFocus
                className={input}
                placeholder="Título"
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                onKeyDown={(e) => e.key === "Escape" && setNewTitle(null)}
              />
              <button type="submit" className={buttonPrimary}>
                OK
              </button>
            </form>
          )}
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto">
          {boards.length === 0 && <p className="px-3 py-2 text-xs text-stone-500">Nada todavía.</p>}
          {boards.map((board) => (
            <button
              key={board.name}
              onClick={() => {
                setSelected(board.name);
                setConfirmDelete(false);
              }}
              className={`block w-full truncate px-3 py-1 text-left text-[13px] ${
                board.name === selected
                  ? "bg-orange-700 text-white"
                  : "text-stone-700 hover:bg-stone-200 dark:text-stone-300 dark:hover:bg-stone-800"
              }`}
            >
              {docTitle(board.name)}
            </button>
          ))}
        </div>
      </div>

      <div className="flex min-w-0 flex-1 flex-col">
        {selected && (
          <div className="flex shrink-0 items-center gap-2 border-b border-stone-300 px-2 py-1 dark:border-stone-700">
            <button
              className={buttonPrimary}
              disabled={!api}
              title="Convierte las cajas y flechas seleccionadas (o todo el pizarrón) en una idea para Claude"
              onClick={startSending}
            >
              ✳ Enviar a Claude
            </button>
            <span className="min-w-0 flex-1 truncate text-[11px] text-stone-500">
              .planner/pizarron/{selected} · se guarda solo
            </span>
            {confirmDelete ? (
              <button className={buttonDanger} onClick={handleDelete}>
                ¿Seguro? Borrar
              </button>
            ) : (
              <button className={buttonDanger} onClick={() => setConfirmDelete(true)}>
                Borrar
              </button>
            )}
          </div>
        )}
        {error && <p className="shrink-0 px-2 py-1 text-xs text-red-600 dark:text-red-400">{error}</p>}

        <div className="min-h-0 flex-1">
          {selected ? (
            <Suspense fallback={<p className="p-3 text-xs text-stone-500">Cargando Excalidraw…</p>}>
              <Board
                // "key" recrea el lienzo al cambiar de pizarrón.
                key={selected}
                projectPath={projectPath}
                name={selected}
                onApi={handleApi}
                onError={handleError}
              />
            </Suspense>
          ) : (
            <div className="flex h-full items-center justify-center text-xs text-stone-500">
              Elige un pizarrón de la lista o crea uno nuevo.
            </div>
          )}
        </div>
      </div>

      {sending && selected && (
        <SendToClaudeDialog
          projectPath={projectPath}
          defaultTitle={docTitle(selected)}
          flow={sending.flow}
          usedWholeBoard={sending.usedWholeBoard}
          onClose={() => setSending(null)}
        />
      )}
    </div>
  );
}
