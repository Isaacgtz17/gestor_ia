//! Índice para la búsqueda global (Ctrl+K): tareas, documentos y conversaciones de
//! los proyectos. La búsqueda en sí (difusa) la hace el frontend sobre esta lista.

use crate::conversations::read_conversations;
use crate::project::planner_dir;
use crate::sessions::list_sessions;
use crate::tasks::{read_tasks, tasks_dir};
use serde::Serialize;
use std::fs;

const DOC_FOLDERS: [&str; 4] = ["notas", "ideas", "diagramas", "pizarron"];

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchItem {
    /// "tarea", "notas", "ideas", "diagramas", "pizarron" o "conversacion".
    pub kind: String,
    pub project_path: String,
    pub title: String,
    /// Texto secundario que también se busca (etiquetas, notas, id).
    pub detail: String,
    /// Id de la tarea, nombre del archivo o sessionId, según el tipo.
    pub id: String,
}

fn index_project(project_path: &str) -> Vec<SearchItem> {
    let mut items = Vec::new();
    let item = |kind: &str, title: String, detail: String, id: String| SearchItem {
        kind: kind.to_string(),
        project_path: project_path.to_string(),
        title,
        detail,
        id,
    };

    for task in read_tasks(&tasks_dir(project_path)).tasks {
        let detail = format!(
            "{} {} {}",
            task.meta.id,
            task.meta.estado,
            task.meta.etiquetas.join(" ")
        );
        items.push(item("tarea", task.meta.titulo, detail, task.meta.id));
    }

    for folder in DOC_FOLDERS {
        let Ok(entries) = fs::read_dir(planner_dir(project_path).join(folder)) else {
            continue;
        };
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().to_string();
            if name.starts_with('.') || !entry.path().is_file() {
                continue;
            }
            let title = name
                .trim_end_matches(".md")
                .trim_end_matches(".excalidraw")
                .replace('-', " ");
            items.push(item(folder, title, String::new(), name));
        }
    }

    let metas = read_conversations(project_path);
    for session in list_sessions(project_path.to_string()) {
        let meta = metas.iter().find(|m| m.session_id == session.session_id);
        let title = meta
            .map(|m| m.nombre.clone())
            .filter(|n| !n.is_empty())
            .unwrap_or_else(|| session.title.clone());
        let detail = meta
            .map(|m| format!("{} {}", m.notas, m.tareas.join(" ")))
            .unwrap_or_default();
        items.push(item("conversacion", title, detail, session.session_id));
    }
    items
}

/// Todo lo que se puede buscar en los proyectos dados. La primera vez puede tardar,
/// porque lee las sesiones de Claude Code de cada proyecto; después quedan en memoria.
#[tauri::command]
pub async fn search_index(project_paths: Vec<String>) -> Result<Vec<SearchItem>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        project_paths
            .iter()
            .flat_map(|path| index_project(path))
            .collect()
    })
    .await
    .map_err(|e| e.to_string())
}
