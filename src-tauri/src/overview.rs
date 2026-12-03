//! Lectura de varios proyectos a la vez, para las vistas globales (Panel de progreso, Mi semana).

use crate::milestones::{read_milestones, Milestone};
use crate::project::planner_dir;
use crate::tasks::{read_tasks, tasks_dir, Task};
use serde::Serialize;

#[derive(Debug, Serialize)]
pub struct ProjectSnapshot {
    pub path: String,
    pub initialized: bool,
    pub tasks: Vec<Task>,
    pub milestones: Vec<Milestone>,
}

/// Tareas e hitos de cada proyecto. Un proyecto sin `.planner/` o con archivos
/// dañados no impide leer los demás.
#[tauri::command]
pub fn projects_snapshot(project_paths: Vec<String>) -> Vec<ProjectSnapshot> {
    project_paths
        .into_iter()
        .map(|path| {
            let initialized = planner_dir(&path).is_dir();
            let (tasks, milestones) = if initialized {
                (
                    read_tasks(&tasks_dir(&path)).tasks,
                    read_milestones(&path).unwrap_or_default(),
                )
            } else {
                (Vec::new(), Vec::new())
            };
            ProjectSnapshot {
                path,
                initialized,
                tasks,
                milestones,
            }
        })
        .collect()
}
