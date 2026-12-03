//! Registro de tiempo. Los intervalos viven en `.planner/tiempo/YYYY-MM.jsonl`
//! (una línea JSON por intervalo). El cronómetro en marcha —solo uno a la vez en
//! toda la app— se guarda en `%APPDATA%\planner\timer.json`, para que siga
//! contando aunque la app se cierre.

use crate::config::{app_dir, write_atomic};
use crate::project::planner_dir;
use chrono::NaiveDateTime;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::{AppHandle, Emitter};

const TIMESTAMP_FORMAT: &str = "%Y-%m-%dT%H:%M:%S";

/// Evita que dos operaciones del cronómetro se pisen.
static TIMER_LOCK: Mutex<()> = Mutex::new(());

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TimeEntry {
    /// Id de la tarea (puede ir vacío: tiempo sin tarea).
    #[serde(default)]
    pub tarea: String,
    pub inicio: String,
    pub fin: String,
    #[serde(default)]
    pub nota: String,
    /// Campos desconocidos: se conservan al guardar.
    #[serde(flatten)]
    pub extra: Map<String, Value>,
}

/// Un registro junto con su ubicación (archivo del mes y número de línea), para poder editarlo.
#[derive(Debug, Clone, Serialize)]
pub struct TimeRecord {
    pub month: String,
    pub index: usize,
    #[serde(flatten)]
    pub entry: TimeEntry,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ActiveTimer {
    pub project_path: String,
    pub tarea: String,
    #[serde(default)]
    pub titulo: String,
    pub inicio: String,
}

fn now_timestamp() -> String {
    chrono::Local::now().format(TIMESTAMP_FORMAT).to_string()
}

fn parse_timestamp(text: &str) -> Result<NaiveDateTime, String> {
    NaiveDateTime::parse_from_str(text, TIMESTAMP_FORMAT)
        .map_err(|_| format!("Fecha y hora inválidas: {text} (se espera AAAA-MM-DDTHH:MM:SS)"))
}

/// Mes (`YYYY-MM`) al que pertenece un registro, según su inicio.
fn month_of(entry: &TimeEntry) -> Result<String, String> {
    let start = parse_timestamp(&entry.inicio)?;
    let end = parse_timestamp(&entry.fin)?;
    if end < start {
        return Err("El fin no puede ser anterior al inicio".into());
    }
    Ok(start.format("%Y-%m").to_string())
}

fn is_month(text: &str) -> bool {
    let bytes = text.as_bytes();
    bytes.len() == 7
        && bytes[4] == b'-'
        && bytes
            .iter()
            .enumerate()
            .all(|(i, b)| i == 4 || b.is_ascii_digit())
}

fn time_dir(project_path: &str) -> PathBuf {
    planner_dir(project_path).join("tiempo")
}

fn month_file(dir: &Path, month: &str) -> Result<PathBuf, String> {
    if !is_month(month) {
        return Err(format!("Mes inválido: {month}"));
    }
    Ok(dir.join(format!("{month}.jsonl")))
}

/// Líneas no vacías del archivo, tal cual están (incluidas las que no se entiendan).
fn raw_lines(path: &Path) -> Vec<String> {
    fs::read_to_string(path)
        .unwrap_or_default()
        .trim_start_matches('\u{feff}')
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty())
        .map(str::to_string)
        .collect()
}

fn write_lines(path: &Path, lines: &[String]) -> Result<(), String> {
    let mut text = lines.join("\n");
    if !text.is_empty() {
        text.push('\n');
    }
    write_atomic(path, text.as_bytes())
}

fn to_line(entry: &TimeEntry) -> Result<String, String> {
    serde_json::to_string(entry).map_err(|e| format!("No se pudo serializar el registro: {e}"))
}

/// Registros de un mes. Las líneas que no se pueden leer se saltan, pero no se pierden.
fn read_month(dir: &Path, month: &str) -> Vec<TimeRecord> {
    let Ok(path) = month_file(dir, month) else {
        return Vec::new();
    };
    raw_lines(&path)
        .iter()
        .enumerate()
        .filter_map(|(index, line)| {
            let entry = serde_json::from_str::<TimeEntry>(line).ok()?;
            Some(TimeRecord {
                month: month.to_string(),
                index,
                entry,
            })
        })
        .collect()
}

/// Meses con archivo de tiempo, del más reciente al más antiguo.
fn months_in(dir: &Path) -> Vec<String> {
    let Ok(entries) = fs::read_dir(dir) else {
        return Vec::new();
    };
    let mut months: Vec<String> = entries
        .flatten()
        .filter_map(|e| {
            let name = e.file_name().to_string_lossy().to_string();
            let month = name.strip_suffix(".jsonl")?;
            is_month(month).then(|| month.to_string())
        })
        .collect();
    months.sort_by(|a, b| b.cmp(a));
    months
}

fn add_entry(dir: &Path, entry: &TimeEntry) -> Result<(), String> {
    let path = month_file(dir, &month_of(entry)?)?;
    let mut lines = raw_lines(&path);
    lines.push(to_line(entry)?);
    write_lines(&path, &lines)
}

fn remove_entry(dir: &Path, month: &str, index: usize) -> Result<(), String> {
    let path = month_file(dir, month)?;
    let mut lines = raw_lines(&path);
    if index >= lines.len() {
        return Err("Ese registro ya no existe (el archivo cambió). Actualiza la lista.".into());
    }
    lines.remove(index);
    write_lines(&path, &lines)
}

/// Registros cuyo inicio cae entre dos fechas `YYYY-MM-DD` (ambas incluidas).
pub fn read_range(project_path: &str, from: &str, to: &str) -> Vec<TimeRecord> {
    let dir = time_dir(project_path);
    let (Some(from_month), Some(to_month)) = (from.get(..7), to.get(..7)) else {
        return Vec::new();
    };
    months_in(&dir)
        .into_iter()
        .filter(|month| month.as_str() >= from_month && month.as_str() <= to_month)
        .flat_map(|month| read_month(&dir, &month))
        .filter(|record| {
            let day = record.entry.inicio.get(..10).unwrap_or("");
            day >= from && day <= to
        })
        .collect()
}

#[tauri::command]
pub fn list_time_months(project_path: String) -> Vec<String> {
    months_in(&time_dir(&project_path))
}

#[tauri::command]
pub fn list_time(project_path: String, month: String) -> Vec<TimeRecord> {
    read_month(&time_dir(&project_path), &month)
}

fn require_planner(project_path: &str) -> Result<(), String> {
    if planner_dir(project_path).is_dir() {
        Ok(())
    } else {
        Err("El proyecto no tiene .planner/. Inicialízalo desde la pestaña Tareas.".into())
    }
}

/// Agrega un registro manual.
#[tauri::command]
pub fn add_time(project_path: String, entry: TimeEntry) -> Result<(), String> {
    require_planner(&project_path)?;
    add_entry(&time_dir(&project_path), &entry)
}

/// Reemplaza un registro. Si cambió de mes, se mueve al archivo que le toca.
#[tauri::command]
pub fn update_time(
    project_path: String,
    month: String,
    index: usize,
    entry: TimeEntry,
) -> Result<(), String> {
    let dir = time_dir(&project_path);
    let new_month = month_of(&entry)?;
    if new_month != month {
        add_entry(&dir, &entry)?;
        return remove_entry(&dir, &month, index);
    }
    let path = month_file(&dir, &month)?;
    let mut lines = raw_lines(&path);
    if index >= lines.len() {
        return Err("Ese registro ya no existe (el archivo cambió). Actualiza la lista.".into());
    }
    lines[index] = to_line(&entry)?;
    write_lines(&path, &lines)
}

#[tauri::command]
pub fn delete_time(project_path: String, month: String, index: usize) -> Result<(), String> {
    remove_entry(&time_dir(&project_path), &month, index)
}

// ---- Cronómetro ----

fn timer_path() -> Result<PathBuf, String> {
    Ok(app_dir()?.join("timer.json"))
}

fn read_timer(path: &Path) -> Option<ActiveTimer> {
    serde_json::from_str(&fs::read_to_string(path).ok()?).ok()
}

/// Cierra el cronómetro en marcha guardando su intervalo en el proyecto.
/// Con `discard`, se descarta sin guardar nada.
fn finish_timer(path: &Path, discard: bool) -> Result<(), String> {
    let Some(timer) = read_timer(path) else {
        return Ok(());
    };
    if !discard {
        require_planner(&timer.project_path)?;
        let entry = TimeEntry {
            tarea: timer.tarea,
            inicio: timer.inicio,
            fin: now_timestamp(),
            nota: String::new(),
            extra: Map::new(),
        };
        add_entry(&time_dir(&timer.project_path), &entry)?;
    }
    fs::remove_file(path).map_err(|e| format!("No se pudo cerrar el cronómetro: {e}"))
}

#[tauri::command]
pub fn get_timer() -> Option<ActiveTimer> {
    read_timer(&timer_path().ok()?)
}

/// Inicia el cronómetro de una tarea. Si había otro corriendo, se detiene y se guarda primero.
#[tauri::command]
pub fn start_timer(
    app: AppHandle,
    project_path: String,
    tarea: String,
    titulo: String,
) -> Result<ActiveTimer, String> {
    let _guard = TIMER_LOCK.lock().map_err(|e| e.to_string())?;
    require_planner(&project_path)?;
    let path = timer_path()?;
    finish_timer(&path, false)?;

    let timer = ActiveTimer {
        project_path,
        tarea,
        titulo,
        inicio: now_timestamp(),
    };
    let json = serde_json::to_string_pretty(&timer).map_err(|e| e.to_string())?;
    write_atomic(&path, json.as_bytes())?;
    let _ = app.emit("timer-changed", Some(timer.clone()));
    crate::tray::refresh_tooltip(&app);
    Ok(timer)
}

/// Detiene el cronómetro y guarda el intervalo (o lo descarta con `discard`).
#[tauri::command]
pub fn stop_timer(app: AppHandle, discard: bool) -> Result<(), String> {
    let _guard = TIMER_LOCK.lock().map_err(|e| e.to_string())?;
    finish_timer(&timer_path()?, discard)?;
    let _ = app.emit("timer-changed", None::<ActiveTimer>);
    crate::tray::refresh_tooltip(&app);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn entry(tarea: &str, inicio: &str, fin: &str) -> TimeEntry {
        TimeEntry {
            tarea: tarea.into(),
            inicio: inicio.into(),
            fin: fin.into(),
            nota: String::new(),
            extra: Map::new(),
        }
    }

    fn temp_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("planner-time-{}-{name}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn reads_spec_line_and_skips_bad_ones_without_losing_them() {
        let dir = temp_dir("leer");
        fs::write(
            dir.join("2026-12.jsonl"),
            "{\"tarea\":\"T-001\",\"inicio\":\"2026-12-03T09:00:00\",\"fin\":\"2026-12-03T10:30:00\",\"nota\":\"maquetado\"}\n\nlinea rota\n",
        )
        .unwrap();
        let records = read_month(&dir, "2026-12");
        assert_eq!(records.len(), 1);
        assert_eq!(records[0].entry.nota, "maquetado");

        // Al agregar otro registro, la línea rota sigue en el archivo.
        add_entry(&dir, &entry("T-002", "2026-12-04T08:00:00", "2026-12-04T08:15:00")).unwrap();
        let text = fs::read_to_string(dir.join("2026-12.jsonl")).unwrap();
        assert!(text.contains("linea rota"));
        assert_eq!(read_month(&dir, "2026-12").len(), 2);
    }

    #[test]
    fn validates_and_files_by_month() {
        let dir = temp_dir("meses");
        assert!(add_entry(&dir, &entry("T-1", "2026-12-03T10:00:00", "2026-12-03T09:00:00")).is_err());
        assert!(add_entry(&dir, &entry("T-1", "ayer", "hoy")).is_err());
        add_entry(&dir, &entry("T-1", "2026-11-30T23:00:00", "2026-12-01T00:30:00")).unwrap();
        add_entry(&dir, &entry("T-1", "2026-12-01T09:00:00", "2026-12-01T10:00:00")).unwrap();
        assert_eq!(months_in(&dir), vec!["2026-12", "2026-11"]);

        remove_entry(&dir, "2026-11", 0).unwrap();
        assert!(read_month(&dir, "2026-11").is_empty());
        assert!(remove_entry(&dir, "2026-11", 0).is_err());
        assert!(month_file(&dir, "..\\x").is_err());
    }

    #[test]
    fn timer_saves_interval_or_discards() {
        let root = temp_dir("crono");
        fs::create_dir_all(root.join(".planner")).unwrap();
        let project = root.to_string_lossy().to_string();
        let timer_file = root.join("timer.json");
        let timer = ActiveTimer {
            project_path: project.clone(),
            tarea: "T-007".into(),
            titulo: "Prueba".into(),
            inicio: "2020-01-15T09:00:00".into(),
        };

        fs::write(&timer_file, serde_json::to_string(&timer).unwrap()).unwrap();
        finish_timer(&timer_file, false).unwrap();
        assert!(!timer_file.exists());
        let saved = read_month(&time_dir(&project), "2020-01");
        assert_eq!(saved.len(), 1);
        assert_eq!(saved[0].entry.tarea, "T-007");

        fs::write(&timer_file, serde_json::to_string(&timer).unwrap()).unwrap();
        finish_timer(&timer_file, true).unwrap();
        assert_eq!(read_month(&time_dir(&project), "2020-01").len(), 1);
        // Sin cronómetro en marcha, detener no es un error.
        finish_timer(&timer_file, false).unwrap();
    }
}
