//! Hitos del proyecto: `.planner/hitos.json`, una lista `[{ id, nombre, fecha, descripcion }]`.

use crate::config::write_atomic;
use crate::project::planner_dir;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::fs;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct Milestone {
    pub id: String,
    #[serde(default)]
    pub nombre: String,
    /// Fecha YYYY-MM-DD.
    #[serde(default)]
    pub fecha: Option<String>,
    #[serde(default)]
    pub descripcion: String,
    /// Campos desconocidos: se conservan al guardar.
    #[serde(flatten)]
    pub extra: Map<String, Value>,
}

fn milestones_path(project_path: &str) -> PathBuf {
    planner_dir(project_path).join("hitos.json")
}

fn read_from(path: &Path) -> Result<Vec<Milestone>, String> {
    if !path.exists() {
        return Ok(Vec::new());
    }
    let text =
        fs::read_to_string(path).map_err(|e| format!("No se pudo leer {}: {e}", path.display()))?;
    let text = text.trim_start_matches('\u{feff}');
    if text.trim().is_empty() {
        return Ok(Vec::new());
    }
    serde_json::from_str(text).map_err(|e| format!("hitos.json inválido: {e}"))
}

pub fn read_milestones(project_path: &str) -> Result<Vec<Milestone>, String> {
    read_from(&milestones_path(project_path))
}

fn write_to(path: &Path, milestones: &[Milestone]) -> Result<(), String> {
    let json = serde_json::to_string_pretty(milestones)
        .map_err(|e| format!("No se pudieron serializar los hitos: {e}"))?;
    write_atomic(path, (json + "\n").as_bytes())
}

#[tauri::command]
pub fn list_milestones(project_path: String) -> Result<Vec<Milestone>, String> {
    read_milestones(&project_path)
}

/// Reemplaza la lista completa de hitos.
#[tauri::command]
pub fn save_milestones(project_path: String, milestones: Vec<Milestone>) -> Result<(), String> {
    if let Some(m) = milestones.iter().find(|m| m.id.trim().is_empty()) {
        return Err(format!("El hito '{}' no tiene id", m.nombre));
    }
    write_to(&milestones_path(&project_path), &milestones)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn roundtrip_and_missing_file() {
        let dir = std::env::temp_dir().join(format!("planner-hitos-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        let path = dir.join("hitos.json");
        assert!(read_from(&path).unwrap().is_empty());

        write_atomic(
            &path,
            br#"[{"id":"H-01","nombre":"Beta","fecha":"2026-12-20","descripcion":"","dueno":"yo"}]"#,
        )
        .unwrap();
        let list = read_from(&path).unwrap();
        assert_eq!(list[0].fecha.as_deref(), Some("2026-12-20"));

        write_to(&path, &list).unwrap();
        // El campo desconocido sobrevive al guardado.
        assert!(fs::read_to_string(&path).unwrap().contains("dueno"));
    }
}
