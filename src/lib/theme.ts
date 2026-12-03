import type { Theme } from "./config";

/** Aplica el tema: clase "dark" para Tailwind y `data-theme` para frappe-gantt. */
export function applyTheme(theme: Theme): void {
  const root = document.documentElement;
  root.classList.toggle("dark", theme === "dark");
  root.dataset.theme = theme;
}
