import { describe, expect, it } from "vitest";
import type { AppConfig, ProjectEntry } from "./config";
import { assignColors, autoColor, colorAt, colorChoices, colorsByPath, PROJECT_COLORS, projectColor } from "./projectColor";

const entry = (name: string, color?: string): ProjectEntry => ({
  path: `C:\\p\\${name}`,
  name,
  source: "manual",
  hidden: false,
  ...(color ? { color } : {}),
});
const config = (projects: ProjectEntry[]) => ({ projects }) as unknown as AppConfig;

describe("colorAt", () => {
  it("empieza por la paleta y sigue con colores generados válidos", () => {
    expect(colorAt(0)).toBe(PROJECT_COLORS[0]);
    expect(colorAt(PROJECT_COLORS.length)).toMatch(/^#[0-9a-f]{6}$/);
  });

  it("no repite ninguno en los primeros 60", () => {
    const colors = Array.from({ length: 60 }, (_, i) => colorAt(i));
    expect(new Set(colors).size).toBe(60);
  });
});

describe("projectColor", () => {
  it("usa el color guardado", () => {
    expect(projectColor(entry("a", "#123abc"))).toBe("#123abc");
  });

  it("ignora un valor que no es un color y da uno de reserva estable", () => {
    expect(projectColor({ path: "C:\\p\\a", color: "url(x)" })).toBe(autoColor("C:\\p\\a"));
    expect(projectColor({ path: "C:\\p\\a", color: 7 })).toBe(autoColor("c:\\P\\A"));
  });
});

describe("assignColors", () => {
  it("nunca repite, aunque haya muchos más proyectos que colores en la paleta", () => {
    const many = Array.from({ length: 40 }, (_, i) => entry(`p${i}`));
    const colors = assignColors(config(many))!.projects.map((p) => p.color);
    expect(new Set(colors).size).toBe(40);
  });

  it("respeta los que ya tienen color propio y da a los demás los primeros libres", () => {
    const result = assignColors(config([entry("a"), entry("b", PROJECT_COLORS[0]), entry("c")]));
    expect(result!.projects.map((p) => p.color)).toEqual([PROJECT_COLORS[1], PROJECT_COLORS[0], PROJECT_COLORS[2]]);
  });

  it("si dos comparten color, el primero lo conserva y el otro recibe uno nuevo", () => {
    const result = assignColors(config([entry("a", PROJECT_COLORS[3]), entry("b", PROJECT_COLORS[3])]));
    expect(result!.projects.map((p) => p.color)).toEqual([PROJECT_COLORS[3], PROJECT_COLORS[0]]);
  });

  it("no cambia nada si todos tienen un color distinto", () => {
    expect(assignColors(config([entry("a", PROJECT_COLORS[2]), entry("b", "#123abc")]))).toBeNull();
  });
});

describe("colorChoices", () => {
  it("ofrece el color propio y solo los que no usa otro proyecto", () => {
    const projects = [entry("a", PROJECT_COLORS[0]), entry("b", PROJECT_COLORS[1])];
    const choices = colorChoices(projects, projects[0].path, 5);
    expect(choices).toContain(PROJECT_COLORS[0]);
    expect(choices).not.toContain(PROJECT_COLORS[1]);
    expect(choices).toHaveLength(5);
  });

  it("incluye el color propio aunque esté lejos en la lista", () => {
    const projects = [entry("a", colorAt(30))];
    expect(colorChoices(projects, projects[0].path, 4)).toEqual([colorAt(30), colorAt(0), colorAt(1), colorAt(2)]);
  });
});

describe("colorsByPath", () => {
  it("arma el mapa por ruta", () => {
    expect(colorsByPath([entry("a", "#123abc")])).toEqual({ "C:\\p\\a": "#123abc" });
  });
});
