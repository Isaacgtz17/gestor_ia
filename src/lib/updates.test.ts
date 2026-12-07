import { describe, expect, it } from "vitest";
import { APP_VERSION, isNewer, pickNewVersion } from "./updates";

describe("isNewer", () => {
  it("compara por números, no por letras", () => {
    expect(isNewer("v0.1.5", "0.1.4")).toBe(true);
    expect(isNewer("v0.1.10", "0.1.9")).toBe(true);
    expect(isNewer("v0.2.0", "0.1.9")).toBe(true);
    expect(isNewer("v1.0.0", "0.9.9")).toBe(true);
  });

  it("no avisa de la misma versión ni de una anterior", () => {
    expect(isNewer("v0.1.4", "0.1.4")).toBe(false);
    expect(isNewer("v0.1.3", "0.1.4")).toBe(false);
    expect(isNewer("v0.1.9", "0.2.0")).toBe(false);
  });

  it("ante un texto raro, no avisa", () => {
    expect(isNewer("nightly", "0.1.4")).toBe(false);
    expect(isNewer("v0.1.5", "")).toBe(false);
    expect(isNewer("v0.1.5-beta", "0.1.4")).toBe(false);
  });
});

describe("pickNewVersion", () => {
  const page = "https://github.com/Isaacgtz17/gestor_ia/releases/";

  it("da la versión y su página", () => {
    expect(pickNewVersion({ tag_name: "v0.1.5", html_url: `${page}tag/v0.1.5` }, "0.1.4")).toEqual({
      version: "0.1.5",
      url: `${page}tag/v0.1.5`,
    });
  });

  it("no usa un enlace que no sea de la página de versiones", () => {
    expect(pickNewVersion({ tag_name: "v0.1.5", html_url: "https://otro.sitio/x" }, "0.1.4")?.url).toBe(page);
    expect(pickNewVersion({ tag_name: "v0.1.5" }, "0.1.4")?.url).toBe(page);
  });

  it("sin versión nueva o con una respuesta rara, nada", () => {
    expect(pickNewVersion({ tag_name: "v0.1.4" }, "0.1.4")).toBeNull();
    expect(pickNewVersion({ message: "Not Found" }, "0.1.4")).toBeNull();
    expect(pickNewVersion(null, "0.1.4")).toBeNull();
  });
});

describe("APP_VERSION", () => {
  it("trae la versión de package.json", () => {
    expect(APP_VERSION).toMatch(/^\d+\.\d+\.\d+$/);
  });
});
