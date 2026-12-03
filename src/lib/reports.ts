import { invoke } from "@tauri-apps/api/core";

export type ReportKind = "diario" | "semanal";

export interface GeneratedReport {
  kind: ReportKind;
  /** Nombre del archivo: `AAAA-MM-DD.md` o `AAAA-Www.md`. */
  name: string;
  content: string;
  /** No hubo actividad en ningún proyecto. */
  empty: boolean;
  aiUsed: boolean;
  /** Motivo por el que no se pudo redactar con IA (el reporte se guardó con plantilla). */
  aiError: string | null;
  saved: boolean;
}

/**
 * Genera el reporte del día o de la semana que contiene `date` (AAAA-MM-DD), para todos
 * los proyectos visibles. Guarda el global y una copia por proyecto.
 */
export function generateReport(kind: ReportKind, date: string, useAi: boolean): Promise<GeneratedReport> {
  return invoke("generate_report", { kind, date, useAi });
}

/** Reportes guardados, del más reciente al más antiguo. Sin proyecto, los globales. */
export function listReports(projectPath: string | null, kind: ReportKind): Promise<string[]> {
  return invoke("list_reports", { projectPath, kind });
}

export function readReport(projectPath: string | null, kind: ReportKind, name: string): Promise<string> {
  return invoke("read_report", { projectPath, kind, name });
}

/** Fecha (AAAA-MM-DD) dentro del periodo de un reporte, a partir del nombre de su archivo. */
export function reportDate(name: string): string | null {
  const daily = /^(\d{4}-\d{2}-\d{2})\.md$/.exec(name);
  if (daily) return daily[1];
  const weekly = /^(\d{4})-W(\d{2})\.md$/.exec(name);
  if (!weekly) return null;
  // Lunes de la semana ISO: la semana 1 es la que contiene el 4 de enero.
  const jan4 = new Date(Date.UTC(Number(weekly[1]), 0, 4));
  const monday = new Date(jan4);
  monday.setUTCDate(jan4.getUTCDate() - ((jan4.getUTCDay() + 6) % 7) + (Number(weekly[2]) - 1) * 7);
  return monday.toISOString().slice(0, 10);
}
