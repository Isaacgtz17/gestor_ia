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

/// Lo que git no debe ver nunca en un proyecto: los datos de la app (los reportes y las
/// conversaciones citan lo que le escribes a Claude) y los archivos `.env` con credenciales.
const PRIVATE_IGNORE: [&str; 4] = [".planner/", ".env", ".env.*", "!.env.example"];

/// Devuelve el contenido de `.git/info/exclude` con las líneas que falten, o `None` si ya
/// estaban todas.
fn with_lines_ignored(existing: &str, lines: &[&str]) -> Option<String> {
    let missing: Vec<&str> = lines
        .iter()
        .copied()
        .filter(|wanted| !existing.lines().any(|line| line.trim() == *wanted))
        .collect();
    if missing.is_empty() {
        return None;
    }
    let mut text = existing.to_string();
    if !text.is_empty() && !text.ends_with('\n') {
        text.push('\n');
    }
    for line in missing {
        text.push_str(line);
        text.push('\n');
    }
    Some(text)
}

fn with_worktrees_ignored(existing: &str) -> Option<String> {
    with_lines_ignored(existing, &[WORKTREES_IGNORE])
}

/// Al abrir un proyecto: anota en `.git/info/exclude` (solo local, no se versiona ni cambia el
/// `.gitignore` del equipo) que git ignore `.planner/` y los `.env`. No afecta a lo que ya
/// esté confirmado: eso lo avisa la pestaña Git. Sin git, o si falla, no pasa nada.
pub fn ignore_private_files(project_path: &str) {
    let git = Path::new(project_path).join(".git");
    if !git.is_dir() {
        return;
    }
    let exclude = git.join("info").join("exclude");
    let existing = fs::read_to_string(&exclude).unwrap_or_default();
    if let Some(text) = with_lines_ignored(&existing, &PRIVATE_IGNORE) {
        let _ = fs::create_dir_all(git.join("info"));
        let _ = write_atomic(&exclude, text.as_bytes());
    }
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
    fn private_lines_are_added_only_when_missing() {
        let text = with_lines_ignored(".env\n", &PRIVATE_IGNORE).unwrap();
        assert_eq!(text, ".env\n.planner/\n.env.*\n!.env.example\n");
        assert!(with_lines_ignored(&text, &PRIVATE_IGNORE).is_none());
    }

    #[test]
    fn worktrees_line_is_added_once() {
        assert_eq!(with_worktrees_ignored("").unwrap(), ".claude/worktrees/\n");
        assert_eq!(with_worktrees_ignored("# x\n*.log").unwrap(), "# x\n*.log\n.claude/worktrees/\n");
        assert!(with_worktrees_ignored("a\n.claude/worktrees/\n").is_none());
    }
}
