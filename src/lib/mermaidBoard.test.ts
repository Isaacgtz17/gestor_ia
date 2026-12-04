import { describe, expect, it } from "vitest";
import { newDocContent } from "./docs";
import { cleanMermaid, fitDiamondLabels, isMermaidSource, sceneJson } from "./mermaidBoard";

describe("pizarrones en Mermaid", () => {
  it("distingue Mermaid de un dibujo guardado", () => {
    expect(isMermaidSource("flowchart TD\n  A --> B")).toBe(true);
    expect(isMermaidSource("```mermaid\nsequenceDiagram\n  A->>B: hola\n```")).toBe(true);
    expect(isMermaidSource(newDocContent("pizarron", "x"))).toBe(false);
    expect(isMermaidSource('  \n{"type":"excalidraw","elements":[]}')).toBe(false);
    // Un archivo vacío es un pizarrón en blanco, no un diagrama.
    expect(isMermaidSource("")).toBe(false);
    expect(isMermaidSource("  \n")).toBe(false);
  });

  it("quita la cerca de Markdown y deja el diagrama", () => {
    expect(cleanMermaid("```mermaid\nflowchart TD\n  A --> B\n```\n")).toBe("flowchart TD\n  A --> B");
    expect(cleanMermaid("```\r\nflowchart LR\r\n  A --> B\r\n```")).toBe("flowchart LR\r\n  A --> B");
    expect(cleanMermaid("\nflowchart TD\n  A --> B\n")).toBe("flowchart TD\n  A --> B");
  });

  it("ensancha desde el centro los rombos donde no cabe la palabra más larga", () => {
    const narrow = { type: "diamond", x: 100, y: 0, width: 200, height: 200, label: { text: "¿Credenciales válidas?", fontSize: 20 } };
    const wide = { ...narrow, width: 600 };
    const box = { ...narrow, type: "rectangle" };
    const [fitted, untouched, rectangle] = fitDiamondLabels([narrow, wide, box]);
    // "¿Credenciales" (13 letras) a 20 px: 143 px de texto + 10 de margen, por dos.
    expect(fitted.width).toBe(306);
    expect(fitted.x + fitted.width / 2).toBe(narrow.x + narrow.width / 2);
    expect(untouched).toBe(wide);
    expect(rectangle).toBe(box);
    expect(fitDiamondLabels([{ type: "diamond", x: 0, width: 10 }])[0].width).toBe(10);
  });

  it("el dibujo convertido se guarda como un pizarrón normal", () => {
    const saved = sceneJson([{ id: "a", type: "rectangle" }], undefined);
    expect(isMermaidSource(saved)).toBe(false);
    const data = JSON.parse(saved);
    expect(data.type).toBe("excalidraw");
    expect(data.elements).toHaveLength(1);
    expect(data.files).toEqual({});
  });
});
