import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { useEffect, useState } from "react";

/** Intervalo de tiempo, como se guarda en `.planner/tiempo/YYYY-MM.jsonl`. */
export interface TimeEntry {
  tarea: string;
  /** Fecha y hora local: AAAA-MM-DDTHH:MM:SS */
  inicio: string;
  fin: string;
  nota: string;
  [extra: string]: unknown;
}

/** Registro con su ubicación (mes y línea), necesaria para editarlo o borrarlo. */
export interface TimeRecord extends TimeEntry {
  month: string;
  index: number;
}

/** Cronómetro en marcha. Solo puede haber uno en toda la app. */
export interface ActiveTimer {
  projectPath: string;
  tarea: string;
  titulo: string;
  inicio: string;
}

export interface ProjectTime {
  path: string;
  records: TimeRecord[];
}

export function listTimeMonths(projectPath: string): Promise<string[]> {
  return invoke("list_time_months", { projectPath });
}

export function listTime(projectPath: string, month: string): Promise<TimeRecord[]> {
  return invoke("list_time", { projectPath, month });
}

export function addTime(projectPath: string, entry: TimeEntry): Promise<void> {
  return invoke("add_time", { projectPath, entry });
}

export function updateTime(projectPath: string, month: string, index: number, entry: TimeEntry): Promise<void> {
  return invoke("update_time", { projectPath, month, index, entry });
}

export function deleteTime(projectPath: string, month: string, index: number): Promise<void> {
  return invoke("delete_time", { projectPath, month, index });
}

/** Tiempo de varios proyectos entre dos fechas AAAA-MM-DD (incluidas). */
export function projectsTime(projectPaths: string[], from: string, to: string): Promise<ProjectTime[]> {
  return invoke("projects_time", { projectPaths, from, to });
}

export function getTimer(): Promise<ActiveTimer | null> {
  return invoke("get_timer");
}

/** Inicia el cronómetro de una tarea; si había otro, se detiene y se guarda. */
export function startTimer(projectPath: string, tarea: string, titulo: string): Promise<ActiveTimer> {
  return invoke("start_timer", { projectPath, tarea, titulo });
}

/** Detiene el cronómetro y guarda el intervalo (con `discard`, lo descarta). */
export function stopTimer(discard = false): Promise<void> {
  return invoke("stop_timer", { discard });
}

/** Cronómetro en marcha, actualizado en vivo cuando se inicia o detiene desde cualquier vista. */
export function useActiveTimer(): ActiveTimer | null {
  const [timer, setTimer] = useState<ActiveTimer | null>(null);
  useEffect(() => {
    let cancelled = false;
    getTimer()
      .then((current) => !cancelled && setTimer(current))
      .catch(() => {});
    const unlisten = listen<ActiveTimer | null>("timer-changed", (event) => setTimer(event.payload));
    return () => {
      cancelled = true;
      unlisten.then((stop) => stop());
    };
  }, []);
  return timer;
}

/** Segundos transcurridos desde `since`, actualizados cada segundo. */
export function useElapsedSeconds(since: string | null): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!since) return;
    setNow(Date.now());
    const interval = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(interval);
  }, [since]);
  if (!since) return 0;
  return Math.max(0, Math.floor((now - new Date(since).getTime()) / 1000));
}

/** Duración de un registro en minutos. */
export function entryMinutes(entry: TimeEntry): number {
  const ms = new Date(entry.fin).getTime() - new Date(entry.inicio).getTime();
  return Number.isFinite(ms) ? Math.max(0, ms / 60000) : 0;
}

/** Minutos como "1h 05m" o "25m". */
export function formatMinutes(minutes: number): string {
  const total = Math.round(minutes);
  const hours = Math.floor(total / 60);
  const rest = total % 60;
  return hours > 0 ? `${hours}h ${String(rest).padStart(2, "0")}m` : `${rest}m`;
}

/** Segundos como reloj "01:05:09". */
export function formatClock(seconds: number): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(Math.floor(seconds / 3600))}:${pad(Math.floor((seconds % 3600) / 60))}:${pad(seconds % 60)}`;
}

/** Mes actual como AAAA-MM. */
export function currentMonth(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
}
