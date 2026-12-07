import { describe, expect, it } from "vitest";
import { clampSidebarWidth, SIDEBAR_DEFAULT, SIDEBAR_MAX, SIDEBAR_MIN } from "./sidebarWidth";

describe("clampSidebarWidth", () => {
  it("respeta un ancho dentro de los límites", () => {
    expect(clampSidebarWidth(200)).toBe(200);
    expect(clampSidebarWidth(200.6)).toBe(201);
  });

  it("no deja pasar de los límites", () => {
    expect(clampSidebarWidth(10)).toBe(SIDEBAR_MIN);
    expect(clampSidebarWidth(5000)).toBe(SIDEBAR_MAX);
  });

  it("vuelve al ancho de fábrica si el valor guardado no sirve", () => {
    expect(clampSidebarWidth(Number("abc"))).toBe(SIDEBAR_DEFAULT);
    expect(clampSidebarWidth(undefined)).toBe(SIDEBAR_DEFAULT);
  });
});
