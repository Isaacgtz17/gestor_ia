import { useEffect, useState, type FormEvent } from "react";
import { createDoc, docTitle, listDocs, NOTE_FOLDERS, type DocFolder, type DocInfo } from "../../lib/docs";
import { button, buttonPrimary, input, label } from "../../lib/ui";

/** Tipos de documento que se pueden abrir como panel. */
export const DOC_KINDS: { folder: DocFolder; label: string; icon: string; folders: DocFolder[] }[] = [
  // Las notas incluyen las carpetas de versiones anteriores (ideas y diagramas).
  { folder: "notas", label: "Nota", icon: "▤", folders: NOTE_FOLDERS },
  { folder: "pizarron", label: "Pizarrón", icon: "✎", folders: ["pizarron"] },
];

/** Tipo al que pertenece una carpeta (una idea o un diagrama antiguos cuentan como nota). */
export function kindOf(folder: DocFolder) {
  return DOC_KINDS.find((k) => k.folders.includes(folder)) ?? DOC_KINDS[0];
}

const overlay = "fixed inset-0 z-40 flex items-center justify-center bg-black/50 p-6";
const dialog =
  "flex max-h-full w-full flex-col border border-stone-400 bg-stone-50 text-stone-900 dark:border-stone-600 dark:bg-stone-900 dark:text-stone-100";
const header =
  "border-b border-stone-300 px-4 py-2 text-xs uppercase tracking-wider text-stone-600 dark:border-stone-700 dark:text-stone-400";

interface NewDocProps {
  projectPath: string;
  folder: DocFolder;
  /** Se llama con el nombre del archivo creado. */
  onCreated: (name: string) => void;
  onClose: () => void;
}

/** Pide el título de una nota o pizarrón nuevo y crea el archivo. */
export function NewDocDialog({ projectPath, folder, onCreated, onClose }: NewDocProps) {
  const kind = kindOf(folder);
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!title.trim()) return;
    setBusy(true);
    try {
      onCreated(await createDoc(projectPath, folder, title.trim()));
      onClose();
    } catch (e) {
      setError(String(e));
      setBusy(false);
    }
  }

  return (
    <div className={overlay} onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <form
        onSubmit={handleSubmit}
        onKeyDown={(e) => e.key === "Escape" && onClose()}
        className={`${dialog} max-w-md`}
      >
        <div className={header}>
          {kind.icon} {kind.label} — nuevo
        </div>
        <div className="space-y-2 p-4">
          <label className={label}>¿Cómo se llama?</label>
          <input
            autoFocus
            className={input}
            placeholder={`Título de ${kind.label.toLowerCase()}`}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
                    {error && <p className="text-xs text-red-600 dark:text-red-400">{error}</p>}
        </div>
        <div className="flex justify-end gap-2 border-t border-stone-300 px-4 py-2 dark:border-stone-700">
          <button type="button" className={button} onClick={onClose}>
            Cancelar
          </button>
          <button type="submit" className={buttonPrimary} disabled={busy || !title.trim()}>
            Crear y abrir
          </button>
        </div>
      </form>
    </div>
  );
}

interface OpenDocProps {
  projectPath: string;
  onPick: (folder: DocFolder, name: string) => void;
  onClose: () => void;
}

/** Lista las notas y pizarrones del proyecto para abrir uno como panel. */
export function OpenDocDialog({ projectPath, onPick, onClose }: OpenDocProps) {
  const [docs, setDocs] = useState<{ folder: DocFolder; name: string }[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const folders = DOC_KINDS.flatMap((k) => k.folders);
    Promise.all(folders.map((folder) => listDocs(projectPath, folder)))
      .then((lists) => {
        if (cancelled) return;
        setDocs(lists.flatMap((list: DocInfo[], i) => list.map((doc) => ({ folder: folders[i], name: doc.name }))));
      })
      .catch((e) => !cancelled && setError(String(e)));
    return () => {
      cancelled = true;
    };
  }, [projectPath]);

  return (
    <div className={overlay} onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div onKeyDown={(e) => e.key === "Escape" && onClose()} className={`${dialog} max-w-lg`}>
        <div className={header}>Abrir como panel</div>
        <div className="min-h-24 space-y-3 overflow-y-auto p-4">
          {error && <p className="text-xs text-red-600 dark:text-red-400">{error}</p>}
          {!docs && !error && <p className="text-xs text-stone-500">Buscando…</p>}
          {docs && docs.length === 0 && (
            <p className="text-xs text-stone-500">Este proyecto todavía no tiene notas ni pizarrones.</p>
          )}
          {docs &&
            DOC_KINDS.map((kind) => {
              const items = docs.filter((doc) => kind.folders.includes(doc.folder));
              if (items.length === 0) return null;
              return (
                <div key={kind.folder}>
                  <p className={label}>
                    {kind.icon} {kind.label === "Nota" ? "Notas" : "Pizarrones"}
                  </p>
                  {items.map((doc) => (
                    <button
                      key={`${doc.folder}/${doc.name}`}
                      className="block w-full truncate px-2 py-1 text-left text-[13px] hover:bg-orange-700 hover:text-white"
                      onClick={() => {
                        onPick(doc.folder, doc.name);
                        onClose();
                      }}
                    >
                      {docTitle(doc.name)}
                    </button>
                  ))}
                </div>
              );
            })}
        </div>
        <div className="flex justify-end border-t border-stone-300 px-4 py-2 dark:border-stone-700">
          <button className={button} onClick={onClose}>
            Cancelar
          </button>
        </div>
      </div>
    </div>
  );
}
