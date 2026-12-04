//! Carpeta `.planner/` de un proyecto: estado e inicialización.

use crate::config::write_atomic;
use serde::Serialize;
use serde_json::json;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;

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

/// Con el respaldo en git activado para un proyecto, `.planner/` deja de ignorarse, salvo los
/// reportes: se pueden volver a generar y citan lo que le escribes a Claude. Los `.env` siguen fuera.
const BACKUP_IGNORE: [&str; 4] = [".planner/reportes/", ".env", ".env.*", "!.env.example"];

/// Campo de cada proyecto en `config.json` (entre los campos extra): respaldar `.planner/` en git.
const BACKUP_FIELD: &str = "versionPlanner";

/// ¿El usuario activó en Ajustes el respaldo de `.planner/` en git para este proyecto?
/// Apagado por defecto y ante cualquier duda (sin configuración, proyecto que no está en la lista).
pub fn planner_versioned(project_path: &str) -> bool {
    let same = |a: &str, b: &str| {
        let clean = |p: &str| p.trim_end_matches(['\\', '/']).replace('/', "\\").to_lowercase();
        clean(a) == clean(b)
    };
    crate::config::load_config()
        .map(|config| {
            config
                .projects
                .iter()
                .any(|p| same(&p.path, project_path) && p.extra.get(BACKUP_FIELD) == Some(&serde_json::Value::Bool(true)))
        })
        .unwrap_or(false)
}

/// Contenido de `.git/info/exclude` según si `.planner/` se respalda en git, o `None` si ya está bien.
fn private_exclude(existing: &str, versioned: bool) -> Option<String> {
    if !versioned {
        return with_lines_ignored(existing, &PRIVATE_IGNORE);
    }
    // Se quita la línea que escondía toda la carpeta; lo demás del archivo no se toca.
    let kept: Vec<&str> = existing.lines().filter(|line| line.trim() != ".planner/").collect();
    let mut without = kept.join("\n");
    if !without.is_empty() {
        without.push('\n');
    }
    let removed = kept.len() != existing.lines().count();
    match with_lines_ignored(&without, &BACKUP_IGNORE) {
        Some(text) => Some(text),
        None => removed.then_some(without),
    }
}

/// Escribe `.git/info/exclude` (solo local, no se versiona ni cambia el `.gitignore` del equipo).
/// No afecta a lo que ya esté confirmado: eso lo avisa la pestaña Git. Sin git no pasa nada.
fn write_private_exclude(project_path: &str, versioned: bool) -> Result<(), String> {
    let git = Path::new(project_path).join(".git");
    if !git.is_dir() {
        return Ok(());
    }
    let exclude = git.join("info").join("exclude");
    let existing = fs::read_to_string(&exclude).unwrap_or_default();
    match private_exclude(&existing, versioned) {
        Some(text) => write_atomic(&exclude, text.as_bytes()),
        None => Ok(()),
    }
}

/// Al abrir un proyecto: que git ignore los `.env` y, salvo que el usuario haya activado el
/// respaldo en Ajustes, también `.planner/`. Si falla, no pasa nada.
pub fn ignore_private_files(project_path: &str) {
    let _ = write_private_exclude(project_path, planner_versioned(project_path));
}

/// Al cambiar el respaldo en Ajustes: se aplica al momento, sin esperar a reabrir el proyecto.
/// El valor llega del frontend porque la configuración puede no haberse guardado todavía.
#[tauri::command]
pub fn apply_planner_versioning(project_path: String, versioned: bool) -> Result<(), String> {
    write_private_exclude(&project_path, versioned)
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

/// Nombre de copia aceptable: viene del frontend y acaba en una ruta y en un nombre de rama.
fn worktree_name_ok(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 64
        && name.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

/// Ejecuta git en una carpeta; devuelve su salida o el mensaje de error de git.
fn git_in(dir: &Path, args: &[&str]) -> Result<String, String> {
    let mut command = Command::new("git");
    command.arg("-C").arg(dir).args(args);
    crate::reports::hide_console(&mut command);
    let output = command
        .output()
        .map_err(|e| format!("No se pudo ejecutar git: {e}"))?;
    if output.status.success() {
        Ok(String::from_utf8_lossy(&output.stdout).to_string())
    } else {
        Err(String::from_utf8_lossy(&output.stderr).trim().to_string())
    }
}

/// Carpeta y rama de la copia de un agente aislado.
fn agent_worktree(project_path: &str, name: &str) -> Result<(PathBuf, String), String> {
    if !worktree_name_ok(name) {
        return Err(format!("Nombre de copia inválido: {name}"));
    }
    let dir = Path::new(project_path).join(".claude").join("worktrees").join(name);
    Ok((dir, format!("worktree-{name}")))
}

fn branch_exists(project: &Path, branch: &str) -> bool {
    git_in(project, &["rev-parse", "--verify", "--quiet", &format!("refs/heads/{branch}")]).is_ok()
}

/// Lo que se perdería al borrar la copia de un agente: archivos sin confirmar y commits que
/// todavía no están en la rama abierta del proyecto. Lista vacía = se puede borrar sin perder nada.
#[tauri::command(async)]
pub fn agent_worktree_pending(project_path: String, name: String) -> Result<Vec<String>, String> {
    let (dir, branch) = agent_worktree(&project_path, &name)?;
    let project = Path::new(&project_path);
    let mut pending = Vec::new();
    if dir.is_dir() {
        let changed = git_in(&dir, &["status", "--porcelain"])
            .map(|text| text.lines().filter(|l| !l.trim().is_empty()).count())
            .unwrap_or(0);
        if changed > 0 {
            pending.push(format!("{changed} archivos con cambios sin confirmar"));
        }
    }
    if branch_exists(project, &branch) {
        let ahead: u32 = git_in(project, &["rev-list", "--count", &format!("HEAD..{branch}")])
            .ok()
            .and_then(|text| text.trim().parse().ok())
            .unwrap_or(0);
        if ahead > 0 {
            pending.push(format!("{ahead} commits que no están en el proyecto"));
        }
    }
    Ok(pending)
}

/// Borra la copia de un agente aislado y su rama. No pregunta: quien llama ya mostró lo que se
/// pierde (`agent_worktree_pending`). El agente debe estar cerrado, o Windows no deja borrar.
#[tauri::command(async)]
pub fn remove_agent_worktree(project_path: String, name: String) -> Result<(), String> {
    let (dir, branch) = agent_worktree(&project_path, &name)?;
    let project = Path::new(&project_path);
    let dir_text = dir.to_string_lossy().to_string();
    if dir.is_dir() {
        // Claude Code deja su copia bloqueada mientras la usa.
        let _ = git_in(project, &["worktree", "unlock", &dir_text]);
        git_in(project, &["worktree", "remove", "--force", &dir_text])
            .map_err(|e| format!("No se pudo borrar la copia (¿sigue abierto el agente?): {e}"))?;
    } else {
        // La carpeta ya no está: que git olvide el registro.
        let _ = git_in(project, &["worktree", "prune"]);
    }
    if branch_exists(project, &branch) {
        git_in(project, &["branch", "-D", &branch])
            .map_err(|e| format!("No se pudo borrar la rama {branch}: {e}"))?;
    }
    Ok(())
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
    fn backup_stops_ignoring_planner_but_keeps_reports_and_env_out() {
        // Venía de estar ignorado: se quita solo esa línea y se conserva lo ajeno.
        let before = "# mío\n*.log\n.planner/\n.env\n.env.*\n!.env.example\n";
        let on = private_exclude(before, true).unwrap();
        assert_eq!(on, "# mío\n*.log\n.env\n.env.*\n!.env.example\n.planner/reportes/\n");
        assert!(private_exclude(&on, true).is_none());

        // Al apagarlo, toda la carpeta vuelve a ignorarse.
        let off = private_exclude(&on, false).unwrap();
        assert!(off.lines().any(|line| line == ".planner/"));
        assert!(private_exclude(&off, false).is_none());

        // Un archivo vacío queda con lo mínimo.
        assert_eq!(
            private_exclude("", true).unwrap(),
            ".planner/reportes/\n.env\n.env.*\n!.env.example\n"
        );
    }

    #[test]
    fn rejects_worktree_names_that_could_leave_the_folder() {
        assert!(worktree_name_ok("brakt-1a2b"));
        for bad in ["", "..", "a/b", "a\\b", "a b", "x;y"] {
            assert!(!worktree_name_ok(bad), "{bad}");
        }
        assert!(agent_worktree("C:\\p", "..\\fuera").is_err());
    }

    #[test]
    fn reports_pending_work_and_removes_worktree_and_branch() {
        let root = std::env::temp_dir().join(format!("planner-wt-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(&root).unwrap();
        // Sin git en la máquina no hay nada que probar.
        if git_in(&root, &["init", "-q"]).is_err() {
            return;
        }
        let commit = |dir: &Path, message: &str| {
            git_in(dir, &["add", "-A"]).unwrap();
            git_in(dir, &["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", message]).unwrap();
        };
        fs::write(root.join("a.txt"), "uno").unwrap();
        commit(&root, "inicio");
        let project = root.to_string_lossy().to_string();
        let copy = root.join(".claude").join("worktrees").join("x1");
        let copy_text = copy.to_string_lossy().to_string();
        git_in(&root, &["worktree", "add", "-q", "-b", "worktree-x1", &copy_text]).unwrap();
        git_in(&root, &["worktree", "lock", &copy_text]).unwrap();

        // Recién creada no hay nada que perder.
        assert!(agent_worktree_pending(project.clone(), "x1".into()).unwrap().is_empty());
        // Un commit propio y un archivo suelto: dos avisos.
        fs::write(copy.join("b.txt"), "dos").unwrap();
        commit(&copy, "trabajo del agente");
        fs::write(copy.join("c.txt"), "tres").unwrap();
        assert_eq!(agent_worktree_pending(project.clone(), "x1".into()).unwrap().len(), 2);

        remove_agent_worktree(project.clone(), "x1".into()).unwrap();
        assert!(!copy.exists());
        assert!(!branch_exists(&root, "worktree-x1"));
        // Repetirlo no falla.
        remove_agent_worktree(project, "x1".into()).unwrap();
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn worktrees_line_is_added_once() {
        assert_eq!(with_worktrees_ignored("").unwrap(), ".claude/worktrees/\n");
        assert_eq!(with_worktrees_ignored("# x\n*.log").unwrap(), "# x\n*.log\n.claude/worktrees/\n");
        assert!(with_worktrees_ignored("a\n.claude/worktrees/\n").is_none());
    }
}
