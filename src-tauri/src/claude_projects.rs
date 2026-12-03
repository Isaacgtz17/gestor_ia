//! Detección de proyectos a partir de `%USERPROFILE%\.claude\projects`.
//! Solo lectura: nunca se escribe nada dentro de `~/.claude`.

use serde::Serialize;
use serde_json::Value;
use std::fs;
use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};

/// Cuántos archivos de sesión y cuántas líneas de cada uno se revisan buscando `cwd`.
const MAX_SESSION_FILES: usize = 5;
const MAX_LINES_PER_FILE: usize = 200;

#[derive(Debug, Serialize)]
pub struct DetectedProject {
    pub path: String,
    pub name: String,
}

pub fn claude_projects_dir() -> Option<PathBuf> {
    let home = std::env::var_os("USERPROFILE")?;
    Some(PathBuf::from(home).join(".claude").join("projects"))
}

/// Codifica una ruta como lo hace Claude Code: todo carácter que no sea
/// letra o dígito ASCII se reemplaza por `-`.
pub fn encode_path(path: &str) -> String {
    path.chars()
        .map(|c| if c.is_ascii_alphanumeric() { c } else { '-' })
        .collect()
}

/// Busca el `cwd` dentro de las sesiones de la carpeta. Solo se acepta si al
/// codificarlo coincide con el nombre de la carpeta (la sesión pudo cambiar de directorio).
fn cwd_from_sessions(dir: &Path, encoded: &str) -> Option<PathBuf> {
    let mut sessions: Vec<(std::time::SystemTime, PathBuf)> = fs::read_dir(dir)
        .ok()?
        .flatten()
        .map(|entry| entry.path())
        .filter(|p| p.extension().is_some_and(|ext| ext == "jsonl"))
        .map(|p| {
            let modified = fs::metadata(&p)
                .and_then(|m| m.modified())
                .unwrap_or(std::time::UNIX_EPOCH);
            (modified, p)
        })
        .collect();
    // Las más recientes primero.
    sessions.sort_by(|a, b| b.0.cmp(&a.0));

    for (_, session) in sessions.into_iter().take(MAX_SESSION_FILES) {
        let Ok(file) = fs::File::open(&session) else {
            continue;
        };
        for line in BufReader::new(file).lines().take(MAX_LINES_PER_FILE) {
            // Líneas ilegibles o con JSON inválido se ignoran.
            let Ok(line) = line else { continue };
            let Ok(value) = serde_json::from_str::<Value>(&line) else {
                continue;
            };
            if let Some(cwd) = value.get("cwd").and_then(Value::as_str) {
                if encode_path(cwd).eq_ignore_ascii_case(encoded) {
                    return Some(PathBuf::from(cwd));
                }
            }
        }
    }
    None
}

/// Reconstruye la ruta recorriendo el disco: en cada nivel se busca una carpeta
/// cuyo nombre codificado coincida con el inicio de lo que falta por resolver.
fn resolve_encoded(dir: &Path, rest: &str) -> Option<PathBuf> {
    if rest.is_empty() {
        return Some(dir.to_path_buf());
    }
    for entry in fs::read_dir(dir).ok()?.flatten() {
        let path = entry.path();
        if !path.is_dir() {
            continue;
        }
        let encoded_name = encode_path(&entry.file_name().to_string_lossy());
        let len = encoded_name.len();
        if len == 0 || len > rest.len() || !rest[..len].eq_ignore_ascii_case(&encoded_name) {
            continue;
        }
        let found = if len == rest.len() {
            Some(path)
        } else if rest.as_bytes()[len] == b'-' {
            // El `-` siguiente es el separador de carpetas.
            resolve_encoded(&path, &rest[len + 1..])
        } else {
            None
        };
        if found.is_some() {
            return found;
        }
    }
    None
}

/// Decodifica un nombre como `C--Users-yo-proyectos-app-1` a una ruta real del disco.
fn decode_from_disk(encoded: &str) -> Option<PathBuf> {
    let bytes = encoded.as_bytes();
    if !encoded.is_ascii() || bytes.len() < 3 || !bytes[0].is_ascii_alphabetic() {
        return None;
    }
    if &bytes[1..3] != b"--" {
        return None;
    }
    let root = PathBuf::from(format!("{}:\\", bytes[0] as char));
    resolve_encoded(&root, &encoded[3..])
}

/// ¿La ruta es una copia de trabajo creada con `claude --worktree`? Viven en
/// `<proyecto>/.claude/worktrees/<nombre>`.
fn is_agent_worktree(path: &str) -> bool {
    path.replace('\\', "/").to_ascii_lowercase().contains("/.claude/worktrees/")
}

/// Lista los proyectos de Claude Code cuya carpeta todavía existe.
#[tauri::command]
pub fn detect_claude_projects() -> Vec<DetectedProject> {
    let Some(root) = claude_projects_dir() else {
        return Vec::new();
    };
    let Ok(entries) = fs::read_dir(&root) else {
        return Vec::new();
    };

    let mut projects: Vec<DetectedProject> = Vec::new();
    for entry in entries.flatten() {
        let dir = entry.path();
        if !dir.is_dir() {
            continue;
        }
        let encoded = entry.file_name().to_string_lossy().to_string();
        let resolved = cwd_from_sessions(&dir, &encoded).or_else(|| decode_from_disk(&encoded));
        let Some(path) = resolved else { continue };
        if !path.is_dir() {
            continue;
        }
        let path_text = path.to_string_lossy().to_string();
        // Las copias de trabajo de los agentes aislados no son proyectos aparte.
        if is_agent_worktree(&path_text) {
            continue;
        }
        if projects
            .iter()
            .any(|p| p.path.eq_ignore_ascii_case(&path_text))
        {
            continue;
        }
        let name = path
            .file_name()
            .map(|n| n.to_string_lossy().to_string())
            .unwrap_or_else(|| path_text.clone());
        projects.push(DetectedProject {
            path: path_text,
            name,
        });
    }
    projects.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
    projects
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn agent_worktrees_are_not_projects() {
        assert!(is_agent_worktree("C:\\p\\app\\.claude\\worktrees\\brakt-1a2b"));
        assert!(!is_agent_worktree("C:\\p\\app"));
        assert!(!is_agent_worktree("C:\\p\\worktrees\\app"));
    }

    #[test]
    fn encodes_like_claude_code() {
        assert_eq!(
            encode_path("C:\\Users\\yo\\proyectos\\gestor_ia"),
            "C--Users-yo-proyectos-gestor-ia"
        );
    }

    #[test]
    fn resolves_ambiguous_names_against_disk() {
        let root = std::env::temp_dir().join(format!("planner-decode-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        let target = root.join("mi_app").join("sub carpeta");
        fs::create_dir_all(&target).unwrap();

        let found = resolve_encoded(&root, "mi-app-sub-carpeta").unwrap();
        assert_eq!(found, target);
        assert!(resolve_encoded(&root, "no-existe").is_none());
    }
}
