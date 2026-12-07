import { describe, expect, it } from "vitest";
import type { AppConfig } from "./config";
import { assignColors, autoColor, colorsByPath, PROJECT_COLORS, projectColor } from "./projectColor";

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

describe("assignColors", () => {
  const entry = (name: string, color?: string) => ({
    path: `C:\\p\\${name}`,
    name,
    source: "manual" as const,
    hidden: false,
    ...(color ? { color } : {}),
  });
  const config = (projects: ReturnType<typeof entry>[]) => ({ projects }) as unknown as AppConfig;

  it("no repite color mientras alcance la paleta", () => {
    const names = PROJECT_COLORS.map((_, i) => `p${i}`);
    const result = assignColors(config(names.map((n) => entry(n))));
    const colors = result!.projects.map((p) => p.color);
    expect(new Set(colors).size).toBe(PROJECT_COLORS.length);
  });

  it("respeta los ya elegidos y reparte los que quedan libres", () => {
    const result = assignColors(config([entry("a", PROJECT_COLORS[0]), entry("b"), entry("c")]));
    expect(result!.projects.map((p) => p.color)).toEqual([PROJECT_COLORS[0], PROJECT_COLORS[1], PROJECT_COLORS[2]]);
  });

  it("reemplaza un color que ya no está en la paleta", () => {
    const result = assignColors(config([entry("a", "#38bdf8")]));
    expect(result!.projects[0].color).toBe(PROJECT_COLORS[0]);
  });

  it("no cambia nada si todos tienen color", () => {
    expect(assignColors(config([entry("a", PROJECT_COLORS[2])]))).toBeNull();
  });

  it("con más proyectos que colores, reparte parejo", () => {
    const many = Array.from({ length: PROJECT_COLORS.length * 2 }, (_, i) => entry(`p${i}`));
    const counts = new Map<string, number>();
    for (const p of assignColors(config(many))!.projects) counts.set(p.color!, (counts.get(p.color!) ?? 0) + 1);
    expect([...counts.values()].every((n) => n === 2)).toBe(true);
  });
});
