import { describe, expect, it } from "vitest";
import { shortTitle } from "./paneTitle";

describe("shortTitle", () => {
  it("quita el nombre del proyecto de los nombres automáticos", () => {
    expect(shortTitle("Claude Gestor_ia", "Gestor_ia")).toBe("Claude");
    expect(shortTitle("Claude Gestor_ia 2", "Gestor_ia")).toBe("Claude 2");
    expect(shortTitle("PS Gestor_ia", "Gestor_ia")).toBe("PS");
  });

  it("deja igual los nombres puestos a mano y los de otro proyecto", () => {
    expect(shortTitle("Arreglar login", "Gestor_ia")).toBe("Arreglar login");
    expect(shortTitle("Claude Gestor_ia_viejo", "Gestor_ia")).toBe("Claude Gestor_ia_viejo");
    expect(shortTitle("Claude otro", "Gestor_ia")).toBe("Claude otro");
    expect(shortTitle("Claude Gestor_ia", null)).toBe("Claude Gestor_ia");
  });
});
