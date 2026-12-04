// Pizarrones escritos en Mermaid. Un diagrama en Mermaid son unas pocas líneas; el mismo dibujo
// en el formato de Excalidraw son cientos. Por eso a Claude se le pide Mermaid y la conversión a
// pizarrón editable la hace la app, sin gastar tokens.

/**
 * ¿El contenido de un archivo de pizarrón es Mermaid en vez de un dibujo ya guardado?
 * Los dibujos guardados son JSON (empiezan con "{"); cualquier otro texto se toma como Mermaid.
 */
export function isMermaidSource(text: string): boolean {
  const trimmed = text.trim();
  return trimmed !== "" && !trimmed.startsWith("{");
}

/** Quita la cerca ```mermaid … ``` si el diagrama vino envuelto como bloque de Markdown. */
export function cleanMermaid(text: string): string {
  const fenced = /^\s*```[ \t]*(?:mermaid)?[ \t]*\r?\n([\s\S]*?)\r?\n?```\s*$/i.exec(text);
  return (fenced ? fenced[1] : text).trim();
}

/** Texto de un archivo de pizarrón con estos elementos (mismo formato que un pizarrón nuevo). */
export function sceneJson(elements: readonly unknown[], files: unknown): string {
  return JSON.stringify(
    { type: "excalidraw", version: 2, source: "planner", elements, appState: {}, files: files ?? {} },
    null,
    2,
  );
}
