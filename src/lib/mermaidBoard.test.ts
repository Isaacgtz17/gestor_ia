import { describe, expect, it } from "vitest";
import { newDocContent } from "./docs";
import { cleanMermaid, isMermaidSource, sceneJson } from "./mermaidBoard";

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

  it("el dibujo convertido se guarda como un pizarrón normal", () => {
    const saved = sceneJson([{ id: "a", type: "rectangle" }], undefined);
    expect(isMermaidSource(saved)).toBe(false);
    const data = JSON.parse(saved);
    expect(data.type).toBe("excalidraw");
    expect(data.elements).toHaveLength(1);
    expect(data.files).toEqual({});
  });
});
