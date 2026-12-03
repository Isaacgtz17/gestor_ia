import { invoke } from "@tauri-apps/api/core";

/**
 * Subcarpetas de `.planner/` que guardan documentos. Hoy solo se crean notas y pizarrones;
 * "ideas" y "diagramas" son de versiones anteriores y se muestran como notas.
 */
export type DocFolder = "notas" | "diagramas" | "ideas" | "pizarron";

/** Carpetas cuyos documentos se muestran juntos como notas. */
export const NOTE_FOLDERS: DocFolder[] = ["notas", "ideas", "diagramas"];

export interface DocInfo {
  name: string;
  modified: string | null;
}

export function listDocs(projectPath: string, folder: DocFolder): Promise<DocInfo[]> {
  return invoke("list_docs", { projectPath, folder });
}

export function readDoc(projectPath: string, folder: DocFolder, name: string): Promise<string> {
  return invoke("read_doc", { projectPath, folder, name });
}

export function writeDoc(projectPath: string, folder: DocFolder, name: string, content: string): Promise<void> {
  return invoke("write_doc", { projectPath, folder, name, content });
}

/** Cambia el nombre de archivo de un documento (falla si el nuevo ya existe). */
export function renameDoc(projectPath: string, folder: DocFolder, name: string, newName: string): Promise<void> {
  return invoke("rename_doc", { projectPath, folder, name, newName });
}

export function deleteDoc(projectPath: string, folder: DocFolder, name: string): Promise<void> {
  return invoke("delete_doc", { projectPath, folder, name });
}

/** Convierte un título en nombre de archivo: minúsculas, sin acentos, con guiones. */
export function slugify(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 50);
}

/** Nombre de archivo libre para un título, agregando -2, -3… si ya existe. */
export function uniqueDocName(title: string, extension: string, existing: string[]): string {
  const base = slugify(title) || "sin-titulo";
  const taken = new Set(existing.map((n) => n.toLowerCase()));
  let name = `${base}.${extension}`;
  for (let n = 2; taken.has(name); n++) name = `${base}-${n}.${extension}`;
  return name;
}

/** Extensión de los archivos de cada carpeta. */
export function docExtension(folder: DocFolder): "md" | "excalidraw" {
  return folder === "pizarron" ? "excalidraw" : "md";
}

/** Contenido inicial de un documento nuevo, según su carpeta. */
export function newDocContent(folder: DocFolder, title: string): string {
  if (folder === "pizarron") {
    return JSON.stringify(
      { type: "excalidraw", version: 2, source: "planner", elements: [], appState: {}, files: {} },
      null,
      2,
    );
  }
  return `# ${title}\n\n`;
}

/** Crea un documento nuevo con nombre libre y devuelve el nombre del archivo. */
export async function createDoc(projectPath: string, folder: DocFolder, title: string): Promise<string> {
  const existing = await listDocs(projectPath, folder);
  const name = uniqueDocName(title, docExtension(folder), existing.map((d) => d.name));
  await writeDoc(projectPath, folder, name, newDocContent(folder, title));
  return name;
}

/** Nombre para mostrar: sin extensión. */
export function docTitle(name: string): string {
  return name.replace(/\.(md|excalidraw)$/i, "");
}
