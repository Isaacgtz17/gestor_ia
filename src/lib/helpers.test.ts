// Pruebas de las funciones sueltas que no dependen del backend.
import { describe, expect, it } from "vitest";
import type { AppConfig } from "./config";
import { pendingDeps, wouldCreateCycle } from "./deps";
import { docTitle, slugify, uniqueDocName } from "./docs";
import { emptyTask, type Task } from "./tasks";
import { entryMinutes, formatClock, formatMinutes, unionMinutes } from "./time";
import { moveTab, orderedTabs, setTabHidden, visibleTabs } from "./views";

function task(id: string, depende_de: string[] = [], estado = "pendiente"): Task {
  return { ...emptyTask(), id, depende_de, estado };
}

describe("dependencias entre tareas", () => {
  const tasks = [task("a", ["b"]), task("b", ["c"]), task("c"), task("d", [], "hecha")];

  it("detecta un ciclo directo e indirecto", () => {
    expect(wouldCreateCycle("b", "a", tasks)).toBe(true);
    expect(wouldCreateCycle("c", "a", tasks)).toBe(true);
  });

  it("una dependencia normal no es ciclo", () => {
    expect(wouldCreateCycle("a", "c", tasks)).toBe(false);
    expect(wouldCreateCycle("c", "d", tasks)).toBe(false);
  });

  it("una tarea nueva no puede cerrar un ciclo", () => {
    expect(wouldCreateCycle("", "a", tasks)).toBe(false);
  });

  it("termina aunque los datos ya traigan un ciclo", () => {
    const looped = [task("x", ["y"]), task("y", ["x"])];
    expect(wouldCreateCycle("z", "x", looped)).toBe(false);
  });

  it("pendientes: solo las que existen y no están hechas", () => {
    const t = task("e", ["c", "d", "no-existe"]);
    expect(pendingDeps(t, tasks).map((dep) => dep.id)).toEqual(["c"]);
  });
});

describe("nombres de documentos", () => {
  it("slugify quita acentos, símbolos y guiones sobrantes", () => {
    expect(slugify("  Diseño de la Función: ¡año 2026!  ")).toBe("diseno-de-la-funcion-ano-2026");
    expect(slugify("¿?")).toBe("");
    expect(slugify("a".repeat(80))).toHaveLength(50);
  });

  it("uniqueDocName numera cuando el nombre ya existe (sin distinguir mayúsculas)", () => {
    expect(uniqueDocName("Mi nota", "md", [])).toBe("mi-nota.md");
    expect(uniqueDocName("Mi nota", "md", ["Mi-Nota.md", "mi-nota-2.md"])).toBe("mi-nota-3.md");
    expect(uniqueDocName("¿?", "md", [])).toBe("sin-titulo.md");
  });

  it("docTitle quita la extensión", () => {
    expect(docTitle("plan.md")).toBe("plan");
    expect(docTitle("boceto.EXCALIDRAW")).toBe("boceto");
    expect(docTitle("v1.2.md")).toBe("v1.2");
  });
});

describe("tiempo", () => {
  it("unionMinutes no cuenta dos veces lo que se encima", () => {
    expect(
      unionMinutes([
        { inicio: "2026-01-01T10:00:00", fin: "2026-01-01T11:00:00" },
        { inicio: "2026-01-01T10:30:00", fin: "2026-01-01T11:30:00" },
        { inicio: "2026-01-01T13:00:00", fin: "2026-01-01T13:15:00" },
      ]),
    ).toBe(105);
  });

  it("unionMinutes ignora ratos inválidos o al revés", () => {
    expect(
      unionMinutes([
        { inicio: "basura", fin: "2026-01-01T11:00:00" },
        { inicio: "2026-01-01T12:00:00", fin: "2026-01-01T11:00:00" },
      ]),
    ).toBe(0);
  });

  it("entryMinutes nunca da negativo", () => {
    const base = { tarea: "", nota: "" };
    expect(entryMinutes({ ...base, inicio: "2026-01-01T10:00:00", fin: "2026-01-01T10:45:00" })).toBe(45);
    expect(entryMinutes({ ...base, inicio: "2026-01-01T10:00:00", fin: "2026-01-01T09:00:00" })).toBe(0);
    expect(entryMinutes({ ...base, inicio: "x", fin: "y" })).toBe(0);
  });

  it("formatos de minutos y de reloj", () => {
    expect(formatMinutes(25)).toBe("25m");
    expect(formatMinutes(65)).toBe("1h 05m");
    expect(formatMinutes(59.6)).toBe("1h 00m");
    expect(formatClock(3909)).toBe("01:05:09");
    expect(formatClock(0)).toBe("00:00:00");
  });
});

describe("barra de pestañas a medida", () => {
  const base = {} as AppConfig;
  const ids = (config: AppConfig) => orderedTabs(config).map((tab) => tab.id);

  it("sin configurar, el orden de fábrica", () => {
    expect(ids(base)).toEqual(["tasks", "timeline", "claude", "git", "notes", "whiteboard"]);
  });

  it("mover una pestaña la deja en el lugar de la otra", () => {
    expect(ids(moveTab(base, "git", "tasks"))).toEqual(["git", "tasks", "timeline", "claude", "notes", "whiteboard"]);
    expect(ids(moveTab(base, "tasks", "claude"))).toEqual(["timeline", "claude", "tasks", "git", "notes", "whiteboard"]);
  });

  it("mover a sí misma o una que no existe no cambia nada", () => {
    expect(moveTab(base, "git", "git")).toBe(base);
    expect(moveTab(base, "git", "no-existe")).toBe(base);
  });

  it("las pestañas que el orden guardado no conoce van al final", () => {
    const config = { tabs: { order: ["notes", "tasks"], hidden: [] } } as unknown as AppConfig;
    expect(ids(config).slice(0, 2)).toEqual(["notes", "tasks"]);
    expect(ids(config)).toHaveLength(6);
  });

  it("ocultar y volver a mostrar", () => {
    const hidden = setTabHidden(base, "git", true);
    expect(visibleTabs(hidden).map((tab) => tab.id)).not.toContain("git");
    expect(setTabHidden(hidden, "git", true)).toEqual(hidden);
    expect(visibleTabs(setTabHidden(hidden, "git", false)).map((tab) => tab.id)).toContain("git");
  });

  it("una configuración dañada se trata como vacía", () => {
    const config = { tabs: { order: "x", hidden: 3 } } as unknown as AppConfig;
    expect(ids(config)).toHaveLength(6);
    expect(visibleTabs(config)).toHaveLength(6);
  });
});
