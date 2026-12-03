import { invoke } from "@tauri-apps/api/core";

// Tipos que reflejan %APPDATA%\planner\config.json (ver src-tauri/src/config.rs).

export type Theme = "dark" | "light";

export interface ProjectEntry {
  path: string;
  name: string;
  source: "claude" | "manual";
  hidden: boolean;
}

export interface ReportsConfig {
  dailyTime: string;
  weeklyDay: string;
  aiSummary: boolean;
  workDays: string[];
}

export interface ShortcutsConfig {
  quickCapture: string;
  search: string;
}

export interface AppConfig {
  projects: ProjectEntry[];
  theme: Theme;
  reports: ReportsConfig;
  shortcuts: ShortcutsConfig;
  // Campos que esta versión no conoce se conservan tal cual al guardar.
  [extra: string]: unknown;
}

/** Lee la configuración global (la crea con valores por defecto si no existe). */
export function loadConfig(): Promise<AppConfig> {
  return invoke<AppConfig>("load_config");
}

/** Guarda la configuración global completa. */
export function saveConfig(config: AppConfig): Promise<void> {
  return invoke("save_config", { config });
}
