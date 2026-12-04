//! Lectura de varios proyectos a la vez, para las vistas globales (Panel de progreso, Mi semana).

use crate::milestones::{read_milestones, Milestone};
use crate::project::planner_dir;
use crate::tasks::{read_tasks, tasks_dir, Task};
use crate::sessions::{activity_in_range, tokens_in_range, ActivityBlock, DayTokens};
use crate::time::{read_range, TimeRecord};
use serde::Serialize;

#[derive(Debug, Serialize)]
pub struct ProjectSnapshot {
    pub path: String,
    pub initialized: bool,
    pub tasks: Vec<Task>,
    pub milestones: Vec<Milestone>,
}

#[derive(Debug, Serialize)]
pub struct ProjectTime {
    pub path: String,
    /// Tiempo registrado a mano o con el cronómetro.
    pub records: Vec<TimeRecord>,
    /// Tiempo automático: ratos de trabajo en sesiones de Claude Code.
    pub activity: Vec<ActivityBlock>,
    /// Tokens gastados con Claude Code, por día.
    pub tokens: Vec<DayTokens>,
}

/// Tiempo registrado en cada proyecto entre dos fechas `YYYY-MM-DD` (ambas incluidas).
#[tauri::command]
pub fn projects_time(project_paths: Vec<String>, from: String, to: String) -> Vec<ProjectTime> {
    project_paths
        .into_iter()
        .map(|path| ProjectTime {
            records: read_range(&path, &from, &to),
            activity: activity_in_range(&path, &from, &to),
            tokens: tokens_in_range(&path, &from, &to),
            path,
        })
        .collect()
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
