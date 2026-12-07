import { describe, expect, it, vi } from "vitest";

// El módulo importa la API de Tauri, que no existe fuera de la app.
vi.mock("@tauri-apps/api/webview", () => ({ getCurrentWebview: () => ({}) }));
vi.mock("./terminals", () => ({ pasteInTerminal: () => true }));

import { pathsToText, quotePath } from "./fileDrop";

describe("quotePath", () => {
  it("deja sin comillas una ruta sencilla", () => {
    expect(quotePath("C:\\Users\\yo\\foto.png")).toBe("C:\\Users\\yo\\foto.png");
  });

  it("pone comillas si hay espacios o símbolos", () => {
    expect(quotePath("G:\\Mi unidad\\Descargas\\a.pdf")).toBe('"G:\\Mi unidad\\Descargas\\a.pdf"');
    expect(quotePath("C:\\p\\a&b.txt")).toBe('"C:\\p\\a&b.txt"');
    expect(quotePath("C:\\p\\año (1).txt")).toBe('"C:\\p\\año (1).txt"');
  });
});

describe("pathsToText", () => {
  it("une varias rutas con espacio y deja uno al final", () => {
    expect(pathsToText(["C:\\a.txt", "C:\\mi carpeta\\b.txt"])).toBe('C:\\a.txt "C:\\mi carpeta\\b.txt" ');
  });

  it("no escribe nada sin rutas", () => {
    expect(pathsToText([])).toBe("");
  });

  it("descarta rutas con saltos de línea o comillas", () => {
    expect(pathsToText(["C:\\a\nrm -rf.txt", 'C:\\b".txt', "C:\\c.txt"])).toBe("C:\\c.txt ");
  });
});
