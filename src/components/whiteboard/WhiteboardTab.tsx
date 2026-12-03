import { useCallback, useEffect, useState, type FormEvent } from "react";
import { createDoc, deleteDoc, docTitle, listDocs, type DocInfo } from "../../lib/docs";
import { getProjectInfo } from "../../lib/projects";
import { useTerminals } from "../../lib/terminals";
import { button, buttonDanger, buttonPrimary, input } from "../../lib/ui";
import BoardPanel from "./BoardPanel";
import PlannerInit from "../PlannerInit";
import RenameDoc from "../docs/RenameDoc";

/** Pestaña Pizarrón: lista de pizarrones a la izquierda y lienzo de Excalidraw a la derecha. */
export default function WhiteboardTab({ projectPath }: { projectPath: string }) {
  const { openTerminal } = useTerminals();
  const [initialized, setInitialized] = useState<boolean | null>(null);
  const [boards, setBoards] = useState<DocInfo[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [newTitle, setNewTitle] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState<string | null>(null);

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

  async function handleCreate(event: FormEvent) {
    event.preventDefault();
    const title = newTitle?.trim();
    if (!title) return;
    try {
      const name = await createDoc(projectPath, "pizarron", title);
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

  function openAsPane() {
    if (!selected) return;
    openTerminal({
      kind: "doc",
      title: docTitle(selected),
      projectPath,
      doc: { folder: "pizarron", name: selected },
      reuseKey: `doc:${projectPath}:pizarron:${selected}`,
    });
    // El mismo pizarrón no puede estar abierto dos veces: se pisarían al guardar.
    setSelected(null);
  }

  if (initialized === null) return <div className="p-5 text-sm text-stone-500">{error ?? "Cargando…"}</div>;
  if (!initialized) {
    return (
      <div className="flex h-full items-center justify-center p-6">
        <PlannerInit projectPath={projectPath} onDone={reload} />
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
        {error && <p className="px-2 pb-2 text-xs text-red-600 dark:text-red-400">{error}</p>}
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

      <div className="min-w-0 flex-1">
        {selected ? (
          <BoardPanel
            // "key" recrea el lienzo al cambiar de pizarrón.
            key={selected}
            projectPath={projectPath}
            name={selected}
            actions={
              <>
                <button className={button} title="Abre este pizarrón como panel del escritorio" onClick={openAsPane}>
                  ▦ Como panel
                </button>
                <RenameDoc
                  projectPath={projectPath}
                  folder="pizarron"
                  name={selected}
                  existing={boards.map((b) => b.name)}
                  onRenamed={(name) => {
                    setSelected(name);
                    reload();
                  }}
                  onError={setError}
                />
                {confirmDelete ? (
                  <button className={buttonDanger} onClick={handleDelete}>
                    ¿Seguro? Borrar
                  </button>
                ) : (
                  <button className={buttonDanger} onClick={() => setConfirmDelete(true)}>
                    Borrar
                  </button>
                )}
              </>
            }
          />
        ) : (
          <div className="flex h-full items-center justify-center text-xs text-stone-500">
            Elige un pizarrón de la lista o crea uno nuevo.
          </div>
        )}
      </div>
    </div>
  );
}
