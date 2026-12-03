import { listen } from "@tauri-apps/api/event";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  deleteDoc,
  docTitle,
  listDocs,
  newDocContent,
  NOTE_FOLDERS,
  uniqueDocName,
  writeDoc,
  type DocFolder,
} from "../../lib/docs";
import { getProjectInfo } from "../../lib/projects";
import { useTerminals } from "../../lib/terminals";
import { button, buttonDanger, buttonPrimary, input } from "../../lib/ui";
import DocEditor from "./DocEditor";
import RenameDoc from "./RenameDoc";
import PlannerInit from "../PlannerInit";

/** Una nota: su archivo y la carpeta donde vive (las nuevas, siempre en `notas`). */
interface Note {
  folder: DocFolder;
  name: string;
}

const sameNote = (a: Note | null, b: Note) => !!a && a.folder === b.folder && a.name === b.name;

/** Pestaña Notas: lista a la izquierda, editor con vista previa a la derecha. */
export default function DocsTab({ projectPath }: { projectPath: string }) {
  const { openTerminal } = useTerminals();
  const [initialized, setInitialized] = useState<boolean | null>(null);
  const [notes, setNotes] = useState<Note[]>([]);
  const [selected, setSelected] = useState<Note | null>(null);
  const [newTitle, setNewTitle] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    try {
      const info = await getProjectInfo(projectPath);
      setInitialized(info.initialized);
      if (!info.initialized) return;
      // Se juntan las carpetas de versiones anteriores (ideas, diagramas) con las notas.
      const lists = await Promise.all(NOTE_FOLDERS.map((folder) => listDocs(projectPath, folder)));
      setNotes(lists.flatMap((list, i) => list.map((doc) => ({ folder: NOTE_FOLDERS[i], name: doc.name }))));
    } catch (e) {
      setError(String(e));
    }
  }, [projectPath]);

  useEffect(() => {
    setSelected(null);
    reload();
  }, [reload]);

  // La lista se actualiza cuando aparecen o desaparecen archivos (por ejemplo, creados por Claude).
  useEffect(() => {
    let timer: number | undefined;
    const unlisten = listen<string>("planner-changed", (event) => {
      if (event.payload !== projectPath) return;
      window.clearTimeout(timer);
      timer = window.setTimeout(reload, 300);
    });
    return () => {
      window.clearTimeout(timer);
      unlisten.then((stop) => stop());
    };
  }, [projectPath, reload]);

  // Si la nota abierta se borró por fuera, se deja de mostrar.
  useEffect(() => {
    if (selected && !notes.some((note) => sameNote(selected, note))) setSelected(null);
  }, [notes, selected]);

  async function handleCreate(event: FormEvent) {
    event.preventDefault();
    const title = newTitle?.trim();
    if (!title) return;
    try {
      const taken = notes.filter((note) => note.folder === "notas").map((note) => note.name);
      const name = uniqueDocName(title, "md", taken);
      await writeDoc(projectPath, "notas", name, newDocContent("notas", title));
      await reload();
      setSelected({ folder: "notas", name });
      setNewTitle(null);
      setError(null);
    } catch (e) {
      setError(String(e));
    }
  }

  async function handleDelete() {
    if (!selected) return;
    try {
      await deleteDoc(projectPath, selected.folder, selected.name);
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
      title: docTitle(selected.name),
      projectPath,
      doc: selected,
      // Si la nota ya está abierta como panel, se enfoca en vez de duplicarse.
      reuseKey: `doc:${projectPath}:${selected.folder}:${selected.name}`,
      docMode: "both",
    });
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
      <div className="flex w-60 shrink-0 flex-col border-r border-stone-300 dark:border-stone-700">
        <div className="p-2">
          {newTitle === null ? (
            <button className={`${buttonPrimary} w-full`} onClick={() => setNewTitle("")}>
              + Nueva nota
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
          {notes.length === 0 && <p className="px-3 py-2 text-xs text-stone-500">Nada todavía.</p>}
          {notes.map((note) => (
            <button
              key={`${note.folder}/${note.name}`}
              title={note.name}
              onClick={() => {
                setSelected(note);
                setConfirmDelete(false);
              }}
              className={`block w-full truncate px-3 py-1 text-left text-[13px] ${
                sameNote(selected, note)
                  ? "bg-orange-700 text-white"
                  : "text-stone-700 hover:bg-stone-200 dark:text-stone-300 dark:hover:bg-stone-800"
              }`}
            >
              {docTitle(note.name)}
            </button>
          ))}
        </div>
      </div>

      <div className="min-w-0 flex-1">
        {selected ? (
          <DocEditor
            // "key" reinicia el editor al cambiar de nota.
            key={`${selected.folder}/${selected.name}`}
            projectPath={projectPath}
            folder={selected.folder}
            name={selected.name}
            actions={
              <>
                <button
                  className={button}
                  title="Abre esta nota como panel junto a las terminales"
                  onClick={openAsPane}
                >
                  ▦ Como panel
                </button>
                <RenameDoc
                  projectPath={projectPath}
                  folder={selected.folder}
                  name={selected.name}
                  existing={notes.filter((n) => n.folder === selected.folder).map((n) => n.name)}
                  onRenamed={(name) => {
                    setSelected({ folder: selected.folder, name });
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
            Elige una nota de la lista o crea una nueva.
          </div>
        )}
      </div>
    </div>
  );
}
