import { useState, type FormEvent } from "react";
import { docExtension, docTitle, renameDoc, uniqueDocName, type DocFolder } from "../../lib/docs";
import { button, input } from "../../lib/ui";

interface Props {
  projectPath: string;
  folder: DocFolder;
  name: string;
  /** Nombres de archivo que ya existen en esa carpeta, para no chocar con ninguno. */
  existing: string[];
  onRenamed: (newName: string) => void;
  onError: (message: string) => void;
}

/** Botón "Renombrar" de una nota o un pizarrón: se vuelve un campo de texto al pulsarlo. */
export default function RenameDoc({ projectPath, folder, name, existing, onRenamed, onError }: Props) {
  const [title, setTitle] = useState<string | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const text = (title ?? "").trim();
    setTitle(null);
    if (!text) return;
    const others = existing.filter((other) => other !== name);
    const newName = uniqueDocName(text, docExtension(folder), others);
    if (newName === name) return;
    try {
      await renameDoc(projectPath, folder, name, newName);
      onRenamed(newName);
    } catch (e) {
      onError(String(e));
    }
  }

  if (title === null) {
    return (
      <button
        className={button}
        title="Cambia el nombre del archivo. Un panel abierto con el nombre anterior hay que cerrarlo."
        onClick={() => setTitle(docTitle(name))}
      >
        Renombrar
      </button>
    );
  }
  return (
    <form onSubmit={submit}>
      <input
        autoFocus
        className={`${input} w-48`}
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        onBlur={() => setTitle(null)}
        onKeyDown={(e) => e.key === "Escape" && setTitle(null)}
      />
    </form>
  );
}
