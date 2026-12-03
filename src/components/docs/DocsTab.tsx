import { open } from "@tauri-apps/plugin-dialog";
import { listen } from "@tauri-apps/api/event";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  deleteDoc,
  diagramDocument,
  docTitle,
  extractMermaidBlocks,
  listDocs,
  readExternalText,
  uniqueDocName,
  writeDoc,
  type DocFolder,
  type DocInfo,
} from "../../lib/docs";
import { getProjectInfo } from "../../lib/projects";
import { useTerminals } from "../../lib/terminals";
import { button, buttonDanger, buttonPrimary, input } from "../../lib/ui";
import DocEditor from "./DocEditor";

export interface DocFolderOption {
  id: DocFolder;
  label: string;
}

interface Props {
  projectPath: string;
  /** Carpetas que muestra la pestaña (Notas muestra notas e ideas; Diagramas, solo diagramas). */
  folders: DocFolderOption[];
  /** Contenido inicial de un documento nuevo. */
  template: (title: string) => string;
  /** Muestra los botones para traer diagramas Mermaid de un archivo o del portapapeles. */
  allowMermaidImport?: boolean;
}

/** Pestaña de documentos Markdown: lista a la izquierda, editor con vista previa a la derecha. */
export default function DocsTab({ projectPath, folders, template, allowMermaidImport }: Props) {
  const { openTerminal } = useTerminals();
  const [folder, setFolder] = useState<DocFolder>(folders[0].id);
  const [initialized, setInitialized] = useState<boolean | null>(null);
  const [docs, setDocs] = useState<DocInfo[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [newTitle, setNewTitle] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    try {
      const info = await getProjectInfo(projectPath);
      setInitialized(info.initialized);
      if (info.initialized) setDocs(await listDocs(projectPath, folder));
    } catch (e) {
      setError(String(e));
    }
  }, [projectPath, folder]);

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

  // Si el documento abierto se borró por fuera, se deja de mostrar.
  useEffect(() => {
    if (selected && !docs.some((d) => d.name === selected)) setSelected(null);
  }, [docs, selected]);

  async function createDoc(title: string, content: string) {
    const name = uniqueDocName(title, "md", docs.map((d) => d.name));
    await writeDoc(projectPath, folder, name, content);
    await reload();
    setSelected(name);
  }

  async function handleCreate(event: FormEvent) {
    event.preventDefault();
    const title = newTitle?.trim();
    if (!title) return;
    try {
      await createDoc(title, template(title));
      setNewTitle(null);
      setError(null);
    } catch (e) {
      setError(String(e));
    }
  }

  async function handleDelete() {
    if (!selected) return;
    try {
      await deleteDoc(projectPath, folder, selected);
      setSelected(null);
      setConfirmDelete(false);
      await reload();
    } catch (e) {
      setError(String(e));
    }
  }

  /** Crea un diagrama a partir de los bloques Mermaid encontrados en un texto. */
  async function importMermaid(text: string, title: string) {
    const blocks = extractMermaidBlocks(text);
    if (blocks.length === 0) {
      setError("No se encontraron bloques ```mermaid en ese contenido.");
      return;
    }
    await createDoc(title, diagramDocument(title, blocks));
    setError(null);
  }

  async function importFromFile() {
    try {
      const path = await open({ title: "Archivo con bloques mermaid", multiple: false });
      if (typeof path !== "string") return;
      const fileName = path.split(/[\\/]/).pop() ?? "importado";
      await importMermaid(await readExternalText(path), fileName.replace(/\.[^.]+$/, ""));
    } catch (e) {
      setError(String(e));
    }
  }

  async function importFromClipboard() {
    try {
      await importMermaid(await navigator.clipboard.readText(), "Diagrama pegado");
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
      doc: { folder, name: selected },
      // Si el documento ya está abierto como panel, se enfoca en vez de duplicarse.
      reuseKey: `doc:${projectPath}:${folder}:${selected}`,
      docMode: "both",
      maximize: true,
    });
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
      <div className="flex w-60 shrink-0 flex-col border-r border-stone-300 dark:border-stone-700">
        {folders.length > 1 && (
          <div className="flex border-b border-stone-300 dark:border-stone-700">
            {folders.map((f) => (
              <button
                key={f.id}
                onClick={() => setFolder(f.id)}
                className={`flex-1 px-2 py-1.5 text-xs uppercase tracking-wide ${
                  f.id === folder
                    ? "bg-orange-700 text-white"
                    : "text-stone-600 hover:bg-stone-200 dark:text-stone-400 dark:hover:bg-stone-800"
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>
        )}

        <div className="flex flex-col gap-1.5 p-2">
          {newTitle === null ? (
            <button className={buttonPrimary} onClick={() => setNewTitle("")}>
              + Nuevo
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
          {allowMermaidImport && (
            <>
              <button
                className={button}
                title="Crea un diagrama con los bloques ```mermaid de un archivo"
                onClick={importFromFile}
              >
                Importar de archivo
              </button>
              <button
                className={button}
                title="Copia una respuesta de Claude con bloques ```mermaid y pégala aquí"
                onClick={importFromClipboard}
              >
                Pegar del portapapeles
              </button>
            </>
          )}
        </div>

        {error && <p className="px-2 pb-2 text-xs text-red-600 dark:text-red-400">{error}</p>}

        <div className="min-h-0 flex-1 overflow-y-auto">
          {docs.length === 0 && <p className="px-3 py-2 text-xs text-stone-500">Nada todavía.</p>}
          {docs.map((doc) => (
            <button
              key={doc.name}
              title={doc.name}
              onClick={() => {
                setSelected(doc.name);
                setConfirmDelete(false);
              }}
              className={`block w-full truncate px-3 py-1 text-left text-[13px] ${
                doc.name === selected
                  ? "bg-orange-700 text-white"
                  : "text-stone-700 hover:bg-stone-200 dark:text-stone-300 dark:hover:bg-stone-800"
              }`}
            >
              {docTitle(doc.name)}
            </button>
          ))}
        </div>
      </div>

      <div className="min-w-0 flex-1">
        {selected ? (
          <DocEditor
            // "key" reinicia el editor al cambiar de documento.
            key={`${folder}/${selected}`}
            projectPath={projectPath}
            folder={folder}
            name={selected}
            actions={
              <>
                <button
                  className={button}
                  title="Abre este documento como panel junto a las terminales"
                  onClick={openAsPane}
                >
                  ▦ Como panel
                </button>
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
            Elige un documento de la lista o crea uno nuevo.
          </div>
        )}
      </div>
    </div>
  );
}
