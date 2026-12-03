//! Metadatos propios sobre las sesiones de Claude Code: `.planner/conversaciones.json`.
//! Aquí se guardan nombre, favorita, notas y tareas vinculadas; los archivos de Claude no se tocan.

use crate::config::write_atomic;
use crate::project::planner_dir;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::fs;
use std::path::Path;

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConversationMeta {
    pub session_id: String,
    #[serde(default)]
    pub nombre: String,
    #[serde(default)]
    pub favorita: bool,
    #[serde(default)]
    pub notas: String,
    #[serde(default)]
    pub tareas: Vec<String>,
    #[serde(default)]
    pub etiquetas: Vec<String>,
    #[serde(default)]
    pub ultima_actividad: Option<String>,
    /// Campos desconocidos: se conservan al guardar.
    #[serde(flatten)]
    pub extra: Map<String, Value>,
}

fn read_from(path: &Path) -> Result<Vec<ConversationMeta>, String> {
    if !path.exists() {
        return Ok(Vec::new());
    }
    let text =
        fs::read_to_string(path).map_err(|e| format!("No se pudo leer {}: {e}", path.display()))?;
    let text = text.trim_start_matches('\u{feff}');
    if text.trim().is_empty() {
        return Ok(Vec::new());
    }
    serde_json::from_str(text).map_err(|e| format!("conversaciones.json inválido: {e}"))
}

/// Metadatos de las conversaciones del proyecto; lista vacía si no hay o no se pueden leer.
pub fn read_conversations(project_path: &str) -> Vec<ConversationMeta> {
    read_from(&planner_dir(project_path).join("conversaciones.json")).unwrap_or_default()
}

/// Agrega la conversación o reemplaza la que tenga el mismo `sessionId`.
fn upsert(path: &Path, meta: ConversationMeta) -> Result<(), String> {
    if meta.session_id.trim().is_empty() {
        return Err("La conversación no tiene sessionId".into());
    }
    let mut list = read_from(path)?;
    match list.iter_mut().find(|c| c.session_id == meta.session_id) {
        Some(existing) => *existing = meta,
        None => list.push(meta),
    }
    let json = serde_json::to_string_pretty(&list)
        .map_err(|e| format!("No se pudieron serializar las conversaciones: {e}"))?;
    write_atomic(path, (json + "\n").as_bytes())
}

#[tauri::command]
pub fn list_conversations(project_path: String) -> Result<Vec<ConversationMeta>, String> {
    read_from(&planner_dir(&project_path).join("conversaciones.json"))
}

#[tauri::command]
pub fn save_conversation(project_path: String, meta: ConversationMeta) -> Result<(), String> {
    let dir = planner_dir(&project_path);
    if !dir.is_dir() {
        return Err("El proyecto no tiene .planner/. Inicialízalo desde la pestaña Tareas.".into());
    }
    upsert(&dir.join("conversaciones.json"), meta)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn upsert_adds_then_replaces() {
        let dir = std::env::temp_dir().join(format!("planner-conv-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        let path = dir.join("conversaciones.json");

        // Formato del spec, con un campo extra desconocido.
        write_atomic(
            &path,
            br#"[{"sessionId":"s1","nombre":"Login","favorita":true,"notas":"","tareas":["T-001"],"etiquetas":["auth"],"ultimaActividad":"2026-12-03T15:20:00","otro":1}]"#,
        )
        .unwrap();

        let mut first = read_from(&path).unwrap().remove(0);
        assert!(first.favorita);
        first.notas = "Falta probar".into();
        upsert(&path, first).unwrap();
        upsert(
            &path,
            ConversationMeta {
                session_id: "s2".into(),
                ..Default::default()
            },
        )
        .unwrap();

        let list = read_from(&path).unwrap();
        assert_eq!(list.len(), 2);
        assert_eq!(list[0].notas, "Falta probar");
        let text = fs::read_to_string(&path).unwrap();
        assert!(text.contains("\"otro\"") && text.contains("\"ultimaActividad\""));
    }
}
