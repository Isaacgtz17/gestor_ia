// Mosaico de paneles como árbol binario: cada división parte un espacio en dos
// (lado a lado o uno sobre otro) y cada hoja es un panel. Así se puede armar, por
// ejemplo, un panel grande a la izquierda y dos apilados a la derecha.

/** "row" = lado a lado; "column" = uno arriba del otro. */
export type SplitDirection = "row" | "column";

export type LayoutNode =
  | { type: "leaf"; id: string }
  | {
      type: "split";
      id: string;
      direction: SplitDirection;
      /** Parte del espacio (0 a 1) que ocupa `first`. */
      ratio: number;
      first: LayoutNode;
      second: LayoutNode;
    };

/** Rectángulo en fracciones (0 a 1) del área total. */
export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface PaneRect {
  id: string;
  rect: Rect;
}

export interface DividerRect {
  splitId: string;
  direction: SplitDirection;
  /** Espacio de la división completa (sirve para calcular la proporción al arrastrar). */
  parent: Rect;
  ratio: number;
}

const MIN_RATIO = 0.1;

/** Id único. No se usa un contador porque se reiniciaría al recargar el código y repetiría ids. */
export function uniqueId(prefix: string): string {
  return `${prefix}-${crypto.randomUUID().slice(0, 8)}`;
}

/** Ids de los paneles que hay en el árbol, en orden. */
function leafIds(node: LayoutNode | null): string[] {
  if (!node) return [];
  return node.type === "leaf" ? [node.id] : [...leafIds(node.first), ...leafIds(node.second)];
}

/**
 * Deja el árbol coherente con la lista real de paneles: quita los huecos de paneles
 * que ya no existen (o repetidos) y agrega los que falten. Así el mosaico nunca
 * muestra espacios vacíos ni paneles encimados.
 */
export function reconcileLayout(root: LayoutNode | null, paneIds: string[]): LayoutNode | null {
  const wanted = new Set(paneIds);
  const seen = new Set<string>();
  const prune = (node: LayoutNode): LayoutNode | null => {
    if (node.type === "leaf") {
      if (!wanted.has(node.id) || seen.has(node.id)) return null;
      seen.add(node.id);
      return node;
    }
    const first = prune(node.first);
    const second = prune(node.second);
    if (!first) return second;
    if (!second) return first;
    return { ...node, first, second };
  };
  let result = root ? prune(root) : null;
  for (const id of paneIds) {
    if (!seen.has(id)) {
      seen.add(id);
      result = insertLeaf(result, null, id, "row");
    }
  }
  // Si nada cambió se devuelve el mismo árbol, para no provocar renders de más.
  return leafIds(result).join() === leafIds(root).join() ? root : result;
}

function hasLeaf(node: LayoutNode, id: string): boolean {
  return node.type === "leaf" ? node.id === id : hasLeaf(node.first, id) || hasLeaf(node.second, id);
}

/**
 * Agrega un panel nuevo partiendo el panel `targetId` en la dirección indicada.
 * Si no hay objetivo (o ya no existe), se parte el mosaico completo.
 */
export function insertLeaf(
  root: LayoutNode | null,
  targetId: string | null,
  newId: string,
  direction: SplitDirection,
): LayoutNode {
  const leaf: LayoutNode = { type: "leaf", id: newId };
  if (!root) return leaf;
  const split = (node: LayoutNode): LayoutNode => ({
    type: "split",
    id: uniqueId("split"),
    direction,
    ratio: 0.5,
    first: node,
    second: leaf,
  });
  if (!targetId || !hasLeaf(root, targetId)) return split(root);

  const visit = (node: LayoutNode): LayoutNode => {
    if (node.type === "leaf") return node.id === targetId ? split(node) : node;
    return { ...node, first: visit(node.first), second: visit(node.second) };
  };
  return visit(root);
}

/** Quita un panel; su vecino ocupa el espacio que quedó libre. */
export function removeLeaf(root: LayoutNode | null, id: string): LayoutNode | null {
  if (!root) return null;
  if (root.type === "leaf") return root.id === id ? null : root;
  const first = removeLeaf(root.first, id);
  const second = removeLeaf(root.second, id);
  if (!first) return second;
  if (!second) return first;
  return { ...root, first, second };
}

/** Cambia la proporción de una división (al arrastrar su divisor). */
export function setRatio(root: LayoutNode | null, splitId: string, ratio: number): LayoutNode | null {
  if (!root || root.type === "leaf") return root;
  if (root.id === splitId) {
    return { ...root, ratio: Math.min(1 - MIN_RATIO, Math.max(MIN_RATIO, ratio)) };
  }
  return {
    ...root,
    first: setRatio(root.first, splitId, ratio)!,
    second: setRatio(root.second, splitId, ratio)!,
  };
}

/** Convierte el árbol en rectángulos de paneles y de divisores. */
export function computeLayout(root: LayoutNode | null): { panes: PaneRect[]; dividers: DividerRect[] } {
  const panes: PaneRect[] = [];
  const dividers: DividerRect[] = [];
  const visit = (node: LayoutNode, rect: Rect) => {
    if (node.type === "leaf") {
      panes.push({ id: node.id, rect });
      return;
    }
    dividers.push({ splitId: node.id, direction: node.direction, parent: rect, ratio: node.ratio });
    if (node.direction === "row") {
      const firstWidth = rect.w * node.ratio;
      visit(node.first, { ...rect, w: firstWidth });
      visit(node.second, { ...rect, x: rect.x + firstWidth, w: rect.w - firstWidth });
    } else {
      const firstHeight = rect.h * node.ratio;
      visit(node.first, { ...rect, h: firstHeight });
      visit(node.second, { ...rect, y: rect.y + firstHeight, h: rect.h - firstHeight });
    }
  };
  if (root) visit(root, { x: 0, y: 0, w: 1, h: 1 });
  return { panes, dividers };
}
