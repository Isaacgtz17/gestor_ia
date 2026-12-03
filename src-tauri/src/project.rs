//! Carpeta `.planner/` de un proyecto: estado e inicialización.

use crate::config::write_atomic;
use serde::Serialize;
use serde_json::json;
use std::fs;
use std::path::{Path, PathBuf};

/// Subcarpetas que se crean al inicializar.
const SUBDIRS: [&str; 6] = [
    "tareas",
    "tiempo",
    "notas",
    "pizarron",
    "reportes/diario",
    "reportes/semanal",
];

pub fn planner_dir(project_path: &str) -> PathBuf {
    Path::new(project_path).join(".planner")
}

#[derive(Debug, Serialize)]
pub struct ProjectInfo {
    /// La carpeta del proyecto existe en disco.
    pub exists: bool,
    /// El proyecto ya tiene `.planner/`.
    pub initialized: bool,
}

#[tauri::command]
pub fn project_info(project_path: String) -> ProjectInfo {
    ProjectInfo {
        exists: Path::new(&project_path).is_dir(),
        initialized: planner_dir(&project_path).is_dir(),
    }
}

/// Crea `.planner/` con su estructura. No sobrescribe archivos que ya existan.
#[tauri::command]
pub fn init_planner(project_path: String) -> Result<(), String> {
    let project = Path::new(&project_path);
    if !project.is_dir() {
        return Err(format!("La carpeta no existe: {project_path}"));
    }
    let dir = planner_dir(&project_path);
    for sub in SUBDIRS {
        let path = dir.join(sub);
        fs::create_dir_all(&path).map_err(|e| format!("No se pudo crear {}: {e}", path.display()))?;
    }

    let name = project
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| project_path.clone());
    let project_json = json!({
        "nombre": name,
        "descripcion": "",
        "color": "#c2410c",
        "inicio": null,
        "fin": null
    });

    write_if_missing(&dir.join("proyecto.json"), &pretty(&project_json)?)?;
    write_if_missing(&dir.join("hitos.json"), "[]\n")?;
    write_if_missing(&dir.join("conversaciones.json"), "[]\n")?;
    // Para que Claude sepa usar `.planner/` desde el primer momento. Si falla (por ejemplo,
    // un CLAUDE.md que no se puede leer), el proyecto queda inicializado igual.
    let _ = crate::claude_md::configure_claude_md(project_path);
    Ok(())
}

/// Línea que hace que git ignore las copias de trabajo de los agentes aislados.
const WORKTREES_IGNORE: &str = ".claude/worktrees/";

/// Devuelve el contenido de `.git/info/exclude` con la línea de las copias, o `None` si ya estaba.
fn with_worktrees_ignored(existing: &str) -> Option<String> {
    if existing.lines().any(|line| line.trim() == WORKTREES_IGNORE) {
        return None;
    }
    let mut text = existing.to_string();
    if !text.is_empty() && !text.ends_with('\n') {
        text.push('\n');
    }
    text.push_str(WORKTREES_IGNORE);
    text.push('\n');
    Some(text)
}

/// Antes de abrir un agente aislado: anota en `.git/info/exclude` (solo local, no se versiona)
/// que se ignoren sus copias, para que no salgan como archivos nuevos del proyecto.
#[tauri::command]
pub fn ignore_agent_worktrees(project_path: String) -> Result<(), String> {
    let git = Path::new(&project_path).join(".git");
    if !git.is_dir() {
        return Err("Un agente aislado necesita que el proyecto use git.".to_string());
    }
    let exclude = git.join("info").join("exclude");
    let existing = fs::read_to_string(&exclude).unwrap_or_default();
    match with_worktrees_ignored(&existing) {
        Some(text) => write_atomic(&exclude, text.as_bytes()),
        None => Ok(()),
    }
}

fn pretty(value: &serde_json::Value) -> Result<String, String> {
    serde_json::to_string_pretty(value)
        .map(|s| s + "\n")
        .map_err(|e| e.to_string())
}

fn write_if_missing(path: &Path, contents: &str) -> Result<(), String> {
    if path.exists() {
        return Ok(());
    }
    write_atomic(path, contents.as_bytes())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn init_creates_structure_without_overwriting() {
        let root = std::env::temp_dir().join(format!("planner-init-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(root.join(".planner")).unwrap();
        fs::write(root.join(".planner/hitos.json"), "[{\"id\":\"H-01\"}]").unwrap();

        let path = root.to_string_lossy().to_string();
        init_planner(path.clone()).unwrap();

        assert!(root.join(".planner/tareas").is_dir());
        assert!(root.join(".planner/reportes/semanal").is_dir());
        assert!(root.join(".planner/proyecto.json").is_file());
        // El archivo que ya existía no se toca.
        let hitos = fs::read_to_string(root.join(".planner/hitos.json")).unwrap();
        assert!(hitos.contains("H-01"));
        assert!(project_info(path).initialized);
    }

    #[test]
    fn worktrees_line_is_added_once() {
        assert_eq!(with_worktrees_ignored("").unwrap(), ".claude/worktrees/\n");
        assert_eq!(with_worktrees_ignored("# x\n*.log").unwrap(), "# x\n*.log\n.claude/worktrees/\n");
        assert!(with_worktrees_ignored("a\n.claude/worktrees/\n").is_none());
    }
}
