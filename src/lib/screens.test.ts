import { beforeEach, describe, expect, it } from "vitest";
import { dropScreen, loadScreen, pruneScreens, remembersScreen, saveScreen } from "./screens";
import { installFakeStorage } from "./testStorage";

beforeEach(() => {
  installFakeStorage();
});

describe("pantallas recordadas", () => {
  it("guarda y devuelve lo que había en pantalla", () => {
    saveScreen("pane-1", "PS C:\\proyecto> git status");
    expect(loadScreen("pane-1")).toBe("PS C:\\proyecto> git status");
    expect(loadScreen("pane-2")).toBeNull();
  });

  it("guardar de nuevo reemplaza lo anterior", () => {
    saveScreen("pane-1", "uno");
    saveScreen("pane-1", "dos");
    expect(loadScreen("pane-1")).toBe("dos");
  });

  it("una pantalla vacía cuenta como que no hay nada", () => {
    saveScreen("pane-1", "");
    expect(loadScreen("pane-1")).toBeNull();
  });

  it("una pantalla demasiado grande no se guarda y borra la anterior", () => {
    saveScreen("pane-1", "corta");
    saveScreen("pane-1", "x".repeat(400_001));
    expect(loadScreen("pane-1")).toBeNull();
  });

  it("cerrar un panel borra su pantalla", () => {
    saveScreen("pane-1", "uno");
    dropScreen("pane-1");
    expect(loadScreen("pane-1")).toBeNull();
  });

  it("la limpieza borra solo las de paneles que ya no existen", () => {
    saveScreen("pane-1", "uno");
    saveScreen("pane-2", "dos");
    saveScreen("pane-3", "tres");
    localStorage.setItem("brakt.lastProject", "C:\\proyecto");
    pruneScreens(["pane-2"]);
    expect(loadScreen("pane-1")).toBeNull();
    expect(loadScreen("pane-2")).toBe("dos");
    expect(loadScreen("pane-3")).toBeNull();
    // Lo que no es una pantalla no se toca.
    expect(localStorage.getItem("brakt.lastProject")).toBe("C:\\proyecto");
  });

  it("si el almacenamiento falla no se rompe nada", () => {
    globalThis.localStorage = {
      ...installFakeStorage(),
      setItem: () => {
        throw new Error("lleno");
      },
    };
    expect(() => saveScreen("pane-1", "uno")).not.toThrow();
  });

  it("solo los paneles del escritorio se recuerdan", () => {
    expect(remembersScreen("pane-a1b2c3d4")).toBe(true);
    expect(remembersScreen("git-a1b2c3d4")).toBe(false);
  });
});
