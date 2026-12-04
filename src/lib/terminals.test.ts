import { beforeEach, describe, expect, it } from "vitest";
import { computeLayout, insertLeaf } from "./layout";
import { loadScreen, saveScreen } from "./screens";
import {
  deskOf,
  isAgent,
  loadSavedDesks,
  relocate,
  saveDesks,
  type TerminalTab,
  type TerminalsState,
} from "./terminals";
import { installFakeStorage } from "./testStorage";

beforeEach(() => {
  installFakeStorage();
});

function pane(id: string, desk: string, extra: Partial<TerminalTab> = {}): TerminalTab {
  return { id, desk, kind: "shell", title: id, projectPath: desk || null, ...extra };
}

/** Estado con dos paneles en el escritorio A y uno en el B. */
function twoDesks(): TerminalsState {
  return {
    terminals: [pane("pane-a1", "A"), pane("pane-a2", "A"), pane("pane-b1", "B")],
    layouts: {
      A: insertLeaf(insertLeaf(null, null, "pane-a1", "row"), "pane-a1", "pane-a2", "row"),
      B: insertLeaf(null, null, "pane-b1", "row"),
    },
    activeIds: { A: "pane-a2", B: "pane-b1" },
    desk: "A",
    maximized: true,
  };
}

const idsIn = (state: TerminalsState, desk: string) =>
  computeLayout(state.layouts[desk] ?? null).panes.map((p) => p.id);

describe("isAgent y deskOf", () => {
  it("un panel de Claude es agente; una terminal solo si tiene un Claude dentro", () => {
    expect(isAgent(pane("p", "A", { kind: "claude" }))).toBe(true);
    expect(isAgent(pane("p", "A", { kind: "shell" }))).toBe(false);
    expect(isAgent(pane("p", "A", { kind: "shell", sessionId: "abc" }))).toBe(true);
    expect(isAgent(pane("p", "A", { kind: "doc" }))).toBe(false);
  });

  it("cada proyecto tiene su escritorio; sin proyecto es el vacío", () => {
    expect(deskOf("C:\\proyecto")).toBe("C:\\proyecto");
    expect(deskOf(null)).toBe("");
  });
});

describe("relocate (mover un panel de escritorio)", () => {
  it("lo saca de su mosaico y lo pone en el otro, activo", () => {
    const before = twoDesks();
    const after = relocate(before, before.terminals[1], "B");
    expect(idsIn(after, "A")).toEqual(["pane-a1"]);
    expect(idsIn(after, "B")).toEqual(["pane-b1", "pane-a2"]);
    expect(after.terminals.find((t) => t.id === "pane-a2")!.desk).toBe("B");
    expect(after.activeIds.B).toBe("pane-a2");
    // Era el activo del escritorio A: pasa a serlo el que queda.
    expect(after.activeIds.A).toBe("pane-a1");
  });

  it("si no era el activo, el activo de su escritorio no cambia", () => {
    const before = twoDesks();
    const after = relocate(before, before.terminals[0], "B");
    expect(after.activeIds.A).toBe("pane-a2");
  });

  it("mover el último panel deja el escritorio vacío", () => {
    const before = twoDesks();
    const after = relocate(before, before.terminals[2], "A");
    expect(after.layouts.B).toBeNull();
    expect(after.activeIds.B).toBeNull();
    expect(idsIn(after, "A")).toEqual(["pane-a1", "pane-a2", "pane-b1"]);
  });

  it("a un escritorio nuevo: el panel lo ocupa entero", () => {
    const before = twoDesks();
    const after = relocate(before, before.terminals[0], "C");
    expect(after.layouts.C).toEqual({ type: "leaf", id: "pane-a1" });
  });

  it("al mismo escritorio solo lo enfoca", () => {
    const before = twoDesks();
    const after = relocate(before, before.terminals[0], "A");
    expect(after.layouts).toBe(before.layouts);
    expect(after.terminals).toBe(before.terminals);
    expect(after.activeIds.A).toBe("pane-a1");
  });

  it("no cambia el estado original", () => {
    const before = twoDesks();
    const copy = JSON.stringify(before);
    relocate(before, before.terminals[1], "B");
    expect(JSON.stringify(before)).toBe(copy);
  });
});

describe("recordar los escritorios", () => {
  it("lo guardado vuelve marcado como recordado y sin argumentos", () => {
    const state = twoDesks();
    state.terminals[0] = { ...state.terminals[0], kind: "claude", sessionId: "s1", args: ["hola"] };
    saveDesks(state);
    const loaded = loadSavedDesks();
    expect(loaded.terminals.map((t) => t.id)).toEqual(["pane-a1", "pane-a2", "pane-b1"]);
    expect(loaded.terminals.every((t) => t.restored)).toBe(true);
    expect(loaded.terminals[0].sessionId).toBe("s1");
    // El mensaje inicial no se repite al reabrir.
    expect(loaded.terminals[0].args).toBeUndefined();
    expect(loaded.layouts).toEqual(state.layouts);
    expect(loaded.activeIds).toEqual(state.activeIds);
  });

  it("sin nada guardado se empieza de cero", () => {
    expect(loadSavedDesks()).toEqual({ terminals: [], layouts: {}, activeIds: {} });
  });

  it("un contenido dañado no rompe el arranque", () => {
    for (const broken of ["{no es json", "42", '{"terminals":"x"}']) {
      localStorage.setItem("brakt.desks", broken);
      expect(loadSavedDesks()).toEqual({ terminals: [], layouts: {}, activeIds: {} });
    }
  });

  it("los paneles mal formados se descartan y los demás se conservan", () => {
    localStorage.setItem(
      "brakt.desks",
      JSON.stringify({ terminals: [null, { id: 5 }, { id: "pane-x" }, pane("pane-ok", "A")] }),
    );
    const loaded = loadSavedDesks();
    expect(loaded.terminals.map((t) => t.id)).toEqual(["pane-ok"]);
    expect(loaded.layouts).toEqual({});
  });

  it("al cargar se borran las pantallas de paneles que ya no existen", () => {
    saveDesks(twoDesks());
    saveScreen("pane-a1", "sigue");
    saveScreen("pane-viejo", "huérfana");
    loadSavedDesks();
    expect(loadScreen("pane-a1")).toBe("sigue");
    expect(loadScreen("pane-viejo")).toBeNull();
  });
});
