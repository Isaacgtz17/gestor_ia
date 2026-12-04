// Tokens gastados con Claude Code. Brakt no los gasta ni los mide: los lee de lo que Claude Code
// anota en cada sesión (ver src-tauri/src/sessions.rs), para que se vea en qué se van.
import { listen } from "@tauri-apps/api/event";
import { useEffect, useState } from "react";
import { listSessions } from "./claude";

export interface TokenUsage {
  /** Lo que Claude leyó por primera vez (mensajes, archivos, resultados de comandos). */
  input: number;
  /** Lo que Claude escribió (respuestas, código, razonamiento). */
  output: number;
  /** Lo releído de la conversación anterior. Cuenta mucho menos que lo nuevo. */
  cached: number;
}

/** Tokens de un día (fecha local AAAA-MM-DD). */
export interface DayTokens extends TokenUsage {
  day: string;
}

export const NO_TOKENS: TokenUsage = { input: 0, output: 0, cached: 0 };

export function addTokens(a: TokenUsage, b: TokenUsage): TokenUsage {
  return { input: a.input + b.input, output: a.output + b.output, cached: a.cached + b.cached };
}

/**
 * La cifra que se muestra: lo leído nuevo más lo escrito. Lo releído de caché va aparte (en el
 * detalle) porque pesa mucho menos y, sumado, haría parecer enorme cualquier sesión larga.
 */
export function spentTokens(usage: TokenUsage): number {
  return usage.input + usage.output;
}

/** Cantidad de tokens en corto: "850", "12 mil", "1.2 M". */
export function formatTokens(count: number): string {
  if (!Number.isFinite(count) || count <= 0) return "0";
  if (count < 1000) return String(Math.round(count));
  if (count < 999_500) {
    const thousands = count / 1000;
    return `${thousands < 10 ? thousands.toFixed(1).replace(/\.0$/, "") : Math.round(thousands)} mil`;
  }
  const millions = count / 1_000_000;
  return `${millions < 10 ? millions.toFixed(1).replace(/\.0$/, "") : Math.round(millions)} M`;
}

/** Nombre corto del modelo a partir de su identificador: "claude-opus-4-5" → "Opus". */
export function modelLabel(model: string | null | undefined): string {
  if (!model) return "";
  const family = /(opus|sonnet|haiku|fable|mythos)/i.exec(model)?.[1];
  if (family) return family[0].toUpperCase() + family.slice(1).toLowerCase();
  return model.replace(/^claude-/, "");
}

/** Opus es el modelo que más rápido agota un plan: se resalta para que no pase inadvertido. */
export function isCostlyModel(model: string | null | undefined): boolean {
  return /opus/i.test(model ?? "");
}

/** Desglose para la ayuda al pasar el ratón. */
export function tokensDetail(usage: TokenUsage, model?: string | null): string {
  const lines = [
    model ? `Modelo: ${modelLabel(model)}${isCostlyModel(model) ? " (el que más gasta; cambia con /model)" : ""}` : "",
    `Leído nuevo: ${formatTokens(usage.input)}`,
    `Escrito por Claude: ${formatTokens(usage.output)}`,
    `Releído de caché: ${formatTokens(usage.cached)} (cuenta mucho menos)`,
    "Lo anota Claude Code; Brakt solo lo muestra. Cuánto es de tu plan depende de tu plan y del modelo.",
  ];
  return lines.filter(Boolean).join("\n");
}

export interface SessionTokens {
  tokens: TokenUsage;
  model: string | null;
}

/**
 * Tokens y modelo de las sesiones de varios proyectos, por id de sesión. Se vuelve a leer cuando
 * un agente cambia de estado (terminó, espera…) y al volver a la ventana.
 */
export function useSessionTokens(projectPaths: string[]): Record<string, SessionTokens> {
  const [bySession, setBySession] = useState<Record<string, SessionTokens>>({});
  // La lista se compara por contenido: el arreglo es nuevo en cada render.
  const key = [...new Set(projectPaths)].sort().join("\n");

  useEffect(() => {
    const paths = key ? key.split("\n") : [];
    if (paths.length === 0) {
      setBySession({});
      return;
    }
    let stopped = false;
    let timer: number | undefined;

    const load = async () => {
      const next: Record<string, SessionTokens> = {};
      for (const path of paths) {
        for (const session of await listSessions(path).catch(() => [])) {
          next[session.sessionId] = { tokens: session.tokens ?? NO_TOKENS, model: session.model ?? null };
        }
      }
      if (!stopped) setBySession(next);
    };
    // Varios avisos seguidos (un agente trabajando) se juntan en una sola lectura.
    const soon = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(load, 2000);
    };

    load();
    const unlisten = listen("claude-state", soon);
    window.addEventListener("focus", soon);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      unlisten.then((stop) => stop());
      window.removeEventListener("focus", soon);
    };
  }, [key]);

  return bySession;
}
