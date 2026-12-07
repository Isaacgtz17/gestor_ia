import { invoke } from "@tauri-apps/api/core";

// Tipos que reflejan %APPDATA%\planner\config.json (ver src-tauri/src/config.rs).

export type Theme = "dark" | "light";

export interface ProjectEntry {
  path: string;
  name: string;
  source: "claude" | "manual";
  hidden: boolean;
  /** Respaldar `.planner/` en git (se activa en Ajustes). Apagado por defecto. */
  versionPlanner?: boolean;
  /** Color elegido a mano para reconocer el proyecto (ver `lib/projectColor.ts`). */
  color?: string;
}

/** Uso de IA en los reportes: nunca, solo al pedirlo con el botón, o en cada reporte. */
export type AiMode = "off" | "manual" | "auto";

export interface ReportsConfig {
  /** Generar reportes automáticamente (diario y semanal). */
  enabled: boolean;
  dailyTime: string;
  weeklyDay: string;
  /** Campo del formato original; lo que manda ahora es `aiMode`. */
  aiSummary: boolean;
  aiMode: AiMode;
  /** Modelo para el resumen: "haiku" (el más barato), "sonnet", "opus". */
  aiModel: string;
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
  /** Al cerrar la ventana: `true` la esconde en la bandeja; `false` cierra la app. */
  closeToTray: boolean;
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
