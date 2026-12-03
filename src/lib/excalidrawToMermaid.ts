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
  // Posición y tamaño en el lienzo.
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  /** En flechas y líneas: puntos del trazo, relativos a (x, y). */
  points?: readonly (readonly number[])[];
}

/** Distancia máxima (px) entre la punta de una flecha suelta y una caja para considerarlas unidas. */
const ARROW_REACH = 40;

interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

function boxOf(element: SceneElement): Box | null {
  if (element.x === undefined || element.y === undefined) return null;
  // El ancho o alto pueden ser negativos si la figura se dibujó hacia atrás.
  const x2 = element.x + (element.width ?? 0);
  const y2 = element.y + (element.height ?? 0);
  return {
    left: Math.min(element.x, x2),
    top: Math.min(element.y, y2),
    right: Math.max(element.x, x2),
    bottom: Math.max(element.y, y2),
  };
}

/** Distancia de un punto a una caja (0 si está dentro). */
function distanceToBox(px: number, py: number, box: Box): number {
  const dx = Math.max(box.left - px, 0, px - box.right);
  const dy = Math.max(box.top - py, 0, py - box.bottom);
  return Math.hypot(dx, dy);
}

/** Figura más cercana a un punto, dentro del alcance dado. Entre varias, gana la más chica. */
function shapeAt(
  px: number,
  py: number,
  shapes: SceneElement[],
  reach: number,
): SceneElement | undefined {
  let best: { shape: SceneElement; distance: number; area: number } | undefined;
  for (const shape of shapes) {
    const box = boxOf(shape);
    if (!box) continue;
    const distance = distanceToBox(px, py, box);
    if (distance > reach) continue;
    const area = (box.right - box.left) * (box.bottom - box.top);
    if (!best || distance < best.distance || (distance === best.distance && area < best.area)) {
      best = { shape, distance, area };
    }
  }
  return best?.shape;
}

/** Punto inicial o final de una flecha, en coordenadas del lienzo. */
function arrowEnd(arrow: SceneElement, which: "start" | "end"): [number, number] | null {
  const points = arrow.points;
  if (arrow.x === undefined || arrow.y === undefined || !points || points.length < 2) return null;
  const point = which === "start" ? points[0] : points[points.length - 1];
  return [arrow.x + (point[0] ?? 0), arrow.y + (point[1] ?? 0)];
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

  const shapes = alive.filter((e) => SHAPES[e.type]);

  // Texto suelto colocado encima de una caja sin etiqueta: se toma como su etiqueta.
  // (En Excalidraw el texto solo queda "dentro" de la caja si se escribe con doble clic sobre ella.)
  const usedAsLabel = new Set<string>();
  for (const element of alive) {
    if (element.type !== "text" || element.containerId || !element.text?.trim()) continue;
    const box = boxOf(element);
    if (!box) continue;
    const unlabeled = shapes.filter((s) => !boundText.has(s.id));
    const shape = shapeAt((box.left + box.right) / 2, (box.top + box.bottom) / 2, unlabeled, 0);
    if (shape) {
      boundText.set(shape.id, element.text);
      usedAsLabel.add(element.id);
    }
  }

  /** Caja a la que llega un extremo de la flecha: por vínculo o, si no hay, por cercanía. */
  const endpoint = (arrow: SceneElement, which: "start" | "end"): string | undefined => {
    const bound = (which === "start" ? arrow.startBinding : arrow.endBinding)?.elementId;
    if (bound && shapes.some((s) => s.id === bound)) return bound;
    const point = arrowEnd(arrow, which);
    return point ? shapeAt(point[0], point[1], shapes, ARROW_REACH)?.id : undefined;
  };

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
    const from = nodeIds.get(endpoint(element, "start") ?? "");
    const to = nodeIds.get(endpoint(element, "end") ?? "");
    // Sin dos cajas distintas en los extremos no hay conexión que dibujar.
    if (!from || !to || from === to) {
      skippedArrows++;
      continue;
    }
    const text = boundText.get(element.id);
    const connector = element.type === "arrow" ? "-->" : "---";
    lines.push(text ? `  ${from} ${connector}|${label(text)}| ${to}` : `  ${from} ${connector} ${to}`);
    edgeCount++;
  }

  const notes = alive
    .filter((e) => e.type === "text" && !e.containerId && !usedAsLabel.has(e.id) && e.text?.trim())
    .map((e) => e.text!.trim().replace(/\s*\n\s*/g, " "));

  return {
    mermaid: nodeIds.size > 0 ? ["flowchart TD", ...lines].join("\n") : "",
    notes,
    nodeCount: nodeIds.size,
    edgeCount,
    skippedArrows,
  };
}

/** Nota con la idea (`.planner/notas/<slug>.md`) con las secciones que espera Claude. */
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
