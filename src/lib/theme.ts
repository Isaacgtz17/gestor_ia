import type { Theme } from "./config";

/** Aplica el tema poniendo o quitando la clase "dark" en <html>. */
export function applyTheme(theme: Theme): void {
  document.documentElement.classList.toggle("dark", theme === "dark");
}
