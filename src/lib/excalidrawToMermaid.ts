// Convierte elementos de Excalidraw en un `flowchart` de Mermaid:
// las cajas son nodos, las flechas vinculadas a cajas son conexiones y el
// texto suelto se devuelve aparte como notas.

/** Lo que se usa de un elemento de Excalidraw (el formato real trae muchos más campos). */
export interface SceneElement {
  id: string;
  type: string;
  isDeleted?: boolean;
  text?: string;
  /** En un texto: id de la caja o flecha a la que pertenece. */
  containerId?: string | null;
  /** En una flecha: caja de la que sale y a la que llega. */
  startBinding?: { elementId: string } | null;
  endBinding?: { elementId: string } | null;
}

export interface FlowchartResult {
  /** Código Mermaid, o cadena vacía si no hay ninguna caja. */
  mermaid: string;
  /** Textos sueltos (no pertenecen a una caja ni a una flecha). */
  notes: string[];
  nodeCount: number;
  edgeCount: number;
  /** Flechas ignoradas por no estar pegadas a dos cajas seleccionadas. */
  skippedArrows: number;
}

const SHAPES: Record<string, [string, string]> = {
  rectangle: ["[", "]"],
  ellipse: ["([", "])"],
  diamond: ["{", "}"],
};

/** Etiqueta entre comillas, sin caracteres que rompan la sintaxis de Mermaid. */
function label(text: string): string {
  const clean = text.replace(/"/g, "'").replace(/\s*\n\s*/g, "<br/>").trim();
  return `"${clean}"`;
}

export function elementsToFlowchart(elements: readonly SceneElement[]): FlowchartResult {
  const alive = elements.filter((e) => !e.isDeleted);

  // Texto contenido en cada caja o flecha.
  const boundText = new Map<string, string>();
  for (const element of alive) {
    if (element.type === "text" && element.containerId && element.text) {
      boundText.set(element.containerId, element.text);
    }
  }

  const nodeIds = new Map<string, string>(); // id de Excalidraw -> id de Mermaid
  const lines: string[] = [];
  for (const element of alive) {
    const shape = SHAPES[element.type];
    if (!shape) continue;
    const nodeId = `N${nodeIds.size + 1}`;
    nodeIds.set(element.id, nodeId);
    const text = boundText.get(element.id) ?? `Caja ${nodeIds.size}`;
    lines.push(`  ${nodeId}${shape[0]}${label(text)}${shape[1]}`);
  }

  let edgeCount = 0;
  let skippedArrows = 0;
  for (const element of alive) {
    if (element.type !== "arrow" && element.type !== "line") continue;
    const from = nodeIds.get(element.startBinding?.elementId ?? "");
    const to = nodeIds.get(element.endBinding?.elementId ?? "");
    if (!from || !to) {
      skippedArrows++;
      continue;
    }
    const text = boundText.get(element.id);
    const connector = element.type === "arrow" ? "-->" : "---";
    lines.push(text ? `  ${from} ${connector}|${label(text)}| ${to}` : `  ${from} ${connector} ${to}`);
    edgeCount++;
  }

  const notes = alive
    .filter((e) => e.type === "text" && !e.containerId && e.text?.trim())
    .map((e) => e.text!.trim().replace(/\s*\n\s*/g, " "));

  return {
    mermaid: nodeIds.size > 0 ? ["flowchart TD", ...lines].join("\n") : "",
    notes,
    nodeCount: nodeIds.size,
    edgeCount,
    skippedArrows,
  };
}

/** Archivo de idea (`.planner/ideas/<slug>.md`) con las secciones que espera Claude. */
export function ideaDocument(title: string, flow: FlowchartResult, request: string): string {
  const notes = flow.notes.length > 0 ? flow.notes.map((n) => `- ${n}`).join("\n") : "_Sin notas._";
  const diagram = flow.mermaid ? "```mermaid\n" + flow.mermaid + "\n```" : "_Sin diagrama._";
  return [
    "# Idea",
    "",
    title,
    "",
    "## Notas",
    "",
    notes,
    "",
    "## Diagrama",
    "",
    diagram,
    "",
    "## Pedido para Claude",
    "",
    request.trim(),
    "",
  ].join("\n");
}
