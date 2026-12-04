import { describe, expect, it } from "vitest";
import {
  computeLayout,
  insertLeaf,
  reconcileLayout,
  removeLeaf,
  setRatio,
  uniqueId,
  type LayoutNode,
} from "./layout";

/** Ids de los paneles tal como quedan en pantalla, en orden. */
function paneIds(root: LayoutNode | null): string[] {
  return computeLayout(root).panes.map((p) => p.id);
}

/** Arma un mosaico agregando paneles uno tras otro a la derecha del anterior. */
function rowOf(...ids: string[]): LayoutNode | null {
  let root: LayoutNode | null = null;
  let previous: string | null = null;
  for (const id of ids) {
    root = insertLeaf(root, previous, id, "row");
    previous = id;
  }
  return root;
}

describe("uniqueId", () => {
  it("lleva el prefijo y no se repite", () => {
    const ids = new Set(Array.from({ length: 200 }, () => uniqueId("pane")));
    expect(ids.size).toBe(200);
    for (const id of ids) expect(id).toMatch(/^pane-[0-9a-f]{8}$/);
  });
});

describe("insertLeaf", () => {
  it("el primer panel ocupa todo", () => {
    const root = insertLeaf(null, null, "a", "row");
    expect(root).toEqual({ type: "leaf", id: "a" });
    expect(computeLayout(root).panes).toEqual([{ id: "a", rect: { x: 0, y: 0, w: 1, h: 1 } }]);
  });

  it("parte el panel indicado y deja el nuevo después", () => {
    const root = insertLeaf(rowOf("a", "b"), "a", "c", "column");
    expect(paneIds(root)).toEqual(["a", "c", "b"]);
    const { panes } = computeLayout(root);
    // "a" y "c" comparten la mitad izquierda, uno arriba del otro.
    expect(panes.find((p) => p.id === "a")!.rect).toEqual({ x: 0, y: 0, w: 0.5, h: 0.5 });
    expect(panes.find((p) => p.id === "c")!.rect).toEqual({ x: 0, y: 0.5, w: 0.5, h: 0.5 });
    expect(panes.find((p) => p.id === "b")!.rect).toEqual({ x: 0.5, y: 0, w: 0.5, h: 1 });
  });

  it("sin objetivo, o con uno que ya no existe, parte el mosaico completo", () => {
    for (const target of [null, "no-existe"]) {
      const root = insertLeaf(rowOf("a", "b"), target, "c", "column");
      expect(root.type).toBe("split");
      if (root.type === "split") {
        expect(root.direction).toBe("column");
        expect(root.second).toEqual({ type: "leaf", id: "c" });
      }
    }
  });
});

describe("removeLeaf", () => {
  it("el vecino ocupa el espacio libre", () => {
    const root = removeLeaf(rowOf("a", "b"), "a");
    expect(root).toEqual({ type: "leaf", id: "b" });
  });

  it("quitar el único panel deja el mosaico vacío", () => {
    expect(removeLeaf(rowOf("a"), "a")).toBeNull();
    expect(removeLeaf(null, "a")).toBeNull();
  });

  it("quitar uno que no existe no cambia los paneles", () => {
    expect(paneIds(removeLeaf(rowOf("a", "b", "c"), "x"))).toEqual(["a", "b", "c"]);
  });
});

describe("setRatio", () => {
  it("cambia solo la división indicada y respeta los límites", () => {
    const root = rowOf("a", "b") as Extract<LayoutNode, { type: "split" }>;
    expect((setRatio(root, root.id, 0.3) as typeof root).ratio).toBe(0.3);
    expect((setRatio(root, root.id, 0) as typeof root).ratio).toBe(0.1);
    expect((setRatio(root, root.id, 5) as typeof root).ratio).toBe(0.9);
    expect((setRatio(root, "otra", 0.3) as typeof root).ratio).toBe(0.5);
  });
});

describe("computeLayout", () => {
  it("los paneles cubren toda el área sin encimarse", () => {
    let root = rowOf("a", "b", "c");
    root = insertLeaf(root, "b", "d", "column");
    root = insertLeaf(root, "a", "e", "column");
    const { panes, dividers } = computeLayout(root);
    expect(panes).toHaveLength(5);
    expect(dividers).toHaveLength(4);
    const area = panes.reduce((sum, p) => sum + p.rect.w * p.rect.h, 0);
    expect(area).toBeCloseTo(1);
    for (const { rect } of panes) {
      expect(rect.x).toBeGreaterThanOrEqual(0);
      expect(rect.y).toBeGreaterThanOrEqual(0);
      expect(rect.x + rect.w).toBeLessThanOrEqual(1 + 1e-9);
      expect(rect.y + rect.h).toBeLessThanOrEqual(1 + 1e-9);
    }
  });

  it("la proporción reparte el espacio", () => {
    const root = rowOf("a", "b") as Extract<LayoutNode, { type: "split" }>;
    const { panes } = computeLayout(setRatio(root, root.id, 0.25));
    expect(panes[0].rect.w).toBeCloseTo(0.25);
    expect(panes[1].rect.x).toBeCloseTo(0.25);
    expect(panes[1].rect.w).toBeCloseTo(0.75);
  });

  it("sin mosaico no hay nada que pintar", () => {
    expect(computeLayout(null)).toEqual({ panes: [], dividers: [] });
  });
});

describe("reconcileLayout", () => {
  it("si ya coincide devuelve el mismo árbol", () => {
    const root = rowOf("a", "b");
    expect(reconcileLayout(root, ["a", "b"])).toBe(root);
  });

  it("quita los paneles que ya no existen", () => {
    expect(paneIds(reconcileLayout(rowOf("a", "b", "c"), ["a", "c"]))).toEqual(["a", "c"]);
  });

  it("agrega los que faltan", () => {
    expect(paneIds(reconcileLayout(rowOf("a"), ["a", "b"]))).toEqual(["a", "b"]);
    expect(paneIds(reconcileLayout(null, ["a", "b"]))).toEqual(["a", "b"]);
  });

  it("un panel repetido en el árbol queda una sola vez", () => {
    const broken: LayoutNode = {
      type: "split",
      id: "s",
      direction: "row",
      ratio: 0.5,
      first: { type: "leaf", id: "a" },
      second: { type: "leaf", id: "a" },
    };
    expect(paneIds(reconcileLayout(broken, ["a"]))).toEqual(["a"]);
  });

  it("sin paneles queda vacío", () => {
    expect(reconcileLayout(rowOf("a", "b"), [])).toBeNull();
  });
});
