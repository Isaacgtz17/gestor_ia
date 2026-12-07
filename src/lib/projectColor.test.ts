import { describe, expect, it } from "vitest";
import { autoColor, colorsByPath, PROJECT_COLORS, projectColor } from "./projectColor";

describe("autoColor", () => {
  it("da siempre el mismo color de la paleta para la misma ruta", () => {
    const color = autoColor("C:\\Users\\yo\\app");
    expect(PROJECT_COLORS).toContain(color);
    expect(autoColor("C:\\Users\\yo\\app")).toBe(color);
    // En Windows la ruta es la misma con otras mayúsculas.
    expect(autoColor("c:\\users\\YO\\App")).toBe(color);
  });

  it("reparte rutas distintas entre varios colores", () => {
    const used = new Set(["a", "b", "c", "d", "e", "f", "g", "h"].map((n) => autoColor(`C:\\p\\${n}`)));
    expect(used.size).toBeGreaterThan(3);
  });
});

describe("projectColor", () => {
  it("respeta el color elegido si es de la paleta", () => {
    expect(projectColor({ path: "C:\\p\\a", color: PROJECT_COLORS[3] })).toBe(PROJECT_COLORS[3]);
  });

  it("ignora un color que no es de la paleta", () => {
    expect(projectColor({ path: "C:\\p\\a", color: "url(x)" })).toBe(autoColor("C:\\p\\a"));
    expect(projectColor({ path: "C:\\p\\a", color: 7 })).toBe(autoColor("C:\\p\\a"));
  });
});

describe("colorsByPath", () => {
  it("arma el mapa por ruta", () => {
    const projects = [{ path: "C:\\p\\a", name: "a", source: "manual" as const, hidden: false }];
    expect(colorsByPath(projects)).toEqual({ "C:\\p\\a": autoColor("C:\\p\\a") });
  });
});
