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

/** Lo que se usa de una figura recién convertida desde Mermaid (antes de ser elemento del pizarrón). */
interface ShapeSkeleton {
  type: string;
  x?: number;
  width?: number;
  label?: { text?: string; fontSize?: number };
}

/** Ancho aproximado de una letra de la fuente a mano de Excalidraw, como fracción de su tamaño. */
const CHAR_WIDTH_RATIO = 0.55;
/** Margen que Excalidraw deja a cada lado del texto dentro de una figura. */
const TEXT_PADDING = 5;

/**
 * Ensancha los rombos cuyo texto no cabe. Un rombo solo deja para el texto la mitad de su ancho,
 * y el conversor lo calcula con otra letra: sin esto, palabras largas salen partidas
 * ("¿Credenciale / s"). Se ensancha desde el centro para que las flechas sigan cuadrando.
 */
export function fitDiamondLabels<T extends ShapeSkeleton>(elements: readonly T[]): T[] {
  return elements.map((element) => {
    const text = element.label?.text;
    if (element.type !== "diamond" || !text || element.width === undefined || element.x === undefined) {
      return element;
    }
    const longestWord = Math.max(...text.split(/\s+/).map((word) => word.length));
    const fontSize = element.label?.fontSize ?? 20;
    const needed = 2 * (Math.ceil(longestWord * fontSize * CHAR_WIDTH_RATIO) + TEXT_PADDING * 2);
    if (element.width >= needed) return element;
    return { ...element, x: element.x - (needed - element.width) / 2, width: needed };
  });
}

/** Texto de un archivo de pizarrón con estos elementos (mismo formato que un pizarrón nuevo). */
export function sceneJson(elements: readonly unknown[], files: unknown): string {
  return JSON.stringify(
    { type: "excalidraw", version: 2, source: "planner", elements, appState: {}, files: files ?? {} },
    null,
    2,
  );
}
