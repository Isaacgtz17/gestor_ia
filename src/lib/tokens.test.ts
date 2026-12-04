import { describe, expect, it } from "vitest";
import { addTokens, formatTokens, isCostlyModel, modelLabel, spentTokens, tokensDetail } from "./tokens";

describe("tokens", () => {
  it("la cifra mostrada es lo leído nuevo más lo escrito, sin la caché", () => {
    expect(spentTokens({ input: 300, output: 60, cached: 100_000 })).toBe(360);
  });

  it("suma por partes", () => {
    expect(addTokens({ input: 1, output: 2, cached: 3 }, { input: 10, output: 20, cached: 30 })).toEqual({
      input: 11,
      output: 22,
      cached: 33,
    });
  });

  it("formato corto", () => {
    expect(formatTokens(0)).toBe("0");
    expect(formatTokens(-5)).toBe("0");
    expect(formatTokens(NaN)).toBe("0");
    expect(formatTokens(850)).toBe("850");
    expect(formatTokens(1000)).toBe("1 mil");
    expect(formatTokens(1500)).toBe("1.5 mil");
    expect(formatTokens(12_400)).toBe("12 mil");
    expect(formatTokens(180_000)).toBe("180 mil");
    // Justo antes del millón no debe salir "1000 mil".
    expect(formatTokens(999_600)).toBe("1 M");
    expect(formatTokens(1_250_000)).toBe("1.3 M");
    expect(formatTokens(42_000_000)).toBe("42 M");
  });

  it("nombre corto del modelo", () => {
    expect(modelLabel("claude-opus-4-5-20251101")).toBe("Opus");
    expect(modelLabel("claude-sonnet-5-5")).toBe("Sonnet");
    expect(modelLabel("us.anthropic.claude-haiku-4-5")).toBe("Haiku");
    expect(modelLabel("claude-otro-9")).toBe("otro-9");
    expect(modelLabel(null)).toBe("");
  });

  it("solo Opus se marca como el que más gasta", () => {
    expect(isCostlyModel("claude-opus-4-5")).toBe(true);
    expect(isCostlyModel("claude-sonnet-5-5")).toBe(false);
    expect(isCostlyModel(null)).toBe(false);
  });

  it("el detalle explica cada parte y avisa con Opus", () => {
    const detail = tokensDetail({ input: 12_000, output: 3_000, cached: 500_000 }, "claude-opus-4-5");
    expect(detail).toContain("Modelo: Opus");
    expect(detail).toContain("/model");
    expect(detail).toContain("Leído nuevo: 12 mil");
    expect(detail).toContain("Escrito por Claude: 3 mil");
    expect(detail).toContain("Releído de caché: 500 mil");
    expect(tokensDetail({ input: 1, output: 1, cached: 0 })).not.toContain("Modelo");
  });
});
