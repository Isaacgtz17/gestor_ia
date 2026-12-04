//! Observa la carpeta `.planner/` del proyecto activo y avisa al frontend
//! con el evento `planner-changed` cuando algo cambia (lo edite la app, Claude o el usuario).

use crate::project::planner_dir;
use notify::{EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, State};

/// Watcher del proyecto activo. Solo hay uno a la vez.
#[derive(Default)]
pub struct WatcherState(pub Mutex<Option<RecommendedWatcher>>);

/// Empieza a observar `.planner/` del proyecto dado (o deja de observar si es `null`).
#[tauri::command]
pub fn watch_project(
    app: AppHandle,
    state: State<WatcherState>,
    project_path: Option<String>,
) -> Result<(), String> {
    let mut current = state.0.lock().map_err(|e| e.to_string())?;
    // Soltar el watcher anterior lo detiene.
    *current = None;

    let Some(project_path) = project_path else {
        return Ok(());
    };
    let dir = planner_dir(&project_path);
    if !dir.is_dir() {
        // Proyecto sin inicializar: se vuelve a llamar después de crear `.planner/`.
        return Ok(());
    }
    // Los datos de la app y los `.env` no deben llegar a git.
    crate::project::ignore_private_files(&project_path);
    // La sección de CLAUDE.md, si el proyecto la tiene, se pone al día con la versión actual.
    crate::claude_md::refresh_claude_md(&project_path);

    let payload = project_path.clone();
    let mut watcher = notify::recommended_watcher(move |result: notify::Result<notify::Event>| {
        if let Ok(event) = result {
            if matches!(event.kind, EventKind::Access(_)) {
                return;
            }
            // El frontend agrupa los eventos seguidos antes de recargar.
            let _ = app.emit("planner-changed", payload.clone());
        }
    })
    .map_err(|e| format!("No se pudo crear el observador de archivos: {e}"))?;

    watcher
        .watch(&dir, RecursiveMode::Recursive)
        .map_err(|e| format!("No se pudo observar {}: {e}", dir.display()))?;

    *current = Some(watcher);
    Ok(())
}
