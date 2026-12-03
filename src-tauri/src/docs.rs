//! Documentos de texto del proyecto: notas, diagramas, ideas (Markdown) y pizarrones
//! (Excalidraw), cada tipo en su subcarpeta de `.planner/`.

use crate::config::write_atomic;
use crate::project::planner_dir;
use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};

/// Subcarpetas permitidas y la extensión de sus archivos.
const FOLDERS: [(&str, &str); 4] = [
    ("notas", "md"),
    ("diagramas", "md"),
    ("ideas", "md"),
    ("pizarron", "excalidraw"),
];

/// Tamaño máximo de un archivo externo que se puede importar.
const MAX_IMPORT_BYTES: u64 = 2 * 1024 * 1024;

#[derive(Debug, Serialize)]
pub struct DocInfo {
    pub name: String,
    /// Fecha ISO de última modificación.
    pub modified: Option<String>,
}

fn extension_of(folder: &str) -> Result<&'static str, String> {
    FOLDERS
        .iter()
        .find(|(name, _)| *name == folder)
        .map(|(_, ext)| *ext)
        .ok_or_else(|| format!("Carpeta de documentos desconocida: {folder}"))
}

fn folder_path(project_path: &str, folder: &str) -> Result<PathBuf, String> {
    extension_of(folder)?;
    Ok(planner_dir(project_path).join(folder))
}

/// Ruta de un documento. Rechaza nombres con separadores o con otra extensión,
/// para no leer ni escribir fuera de la subcarpeta.
fn doc_path(project_path: &str, folder: &str, name: &str) -> Result<PathBuf, String> {
    let extension = extension_of(folder)?;
    let suffix = format!(".{extension}");
    let invalid = name.contains(['/', '\\', ':'])
        || name.contains("..")
        || name.starts_with('.')
        || !name.to_lowercase().ends_with(&suffix)
        || name.len() <= suffix.len();
    if invalid {
        return Err(format!("Nombre de documento inválido: {name}"));
    }
    Ok(folder_path(project_path, folder)?.join(name))
}

fn modified_iso(path: &Path) -> Option<String> {
    let modified = fs::metadata(path).and_then(|m| m.modified()).ok()?;
    Some(chrono::DateTime::<chrono::Utc>::from(modified).to_rfc3339())
}

/// Documentos de una subcarpeta, del más reciente al más antiguo.
#[tauri::command]
pub fn list_docs(project_path: String, folder: String) -> Result<Vec<DocInfo>, String> {
    let dir = folder_path(&project_path, &folder)?;
    let suffix = format!(".{}", extension_of(&folder)?);
    let Ok(entries) = fs::read_dir(&dir) else {
        return Ok(Vec::new()); // la carpeta todavía no existe
    };
    let mut docs: Vec<DocInfo> = entries
        .flatten()
        .filter(|e| e.path().is_file())
        .map(|e| (e.file_name().to_string_lossy().to_string(), e.path()))
        .filter(|(name, _)| name.to_lowercase().ends_with(&suffix) && !name.starts_with('.'))
        .map(|(name, path)| DocInfo {
            name,
            modified: modified_iso(&path),
        })
        .collect();
    docs.sort_by(|a, b| b.modified.cmp(&a.modified));
    Ok(docs)
}

#[tauri::command]
pub fn read_doc(project_path: String, folder: String, name: String) -> Result<String, String> {
    let path = doc_path(&project_path, &folder, &name)?;
    let text =
        fs::read_to_string(&path).map_err(|e| format!("No se pudo leer {}: {e}", path.display()))?;
    Ok(text.trim_start_matches('\u{feff}').to_string())
}

#[tauri::command]
pub fn write_doc(
    project_path: String,
    folder: String,
    name: String,
    content: String,
) -> Result<(), String> {
    if !planner_dir(&project_path).is_dir() {
        return Err("El proyecto no tiene .planner/. Inicialízalo desde la pestaña Tareas.".into());
    }
    write_atomic(&doc_path(&project_path, &folder, &name)?, content.as_bytes())
}

#[tauri::command]
pub fn delete_doc(project_path: String, folder: String, name: String) -> Result<(), String> {
    let path = doc_path(&project_path, &folder, &name)?;
    if !path.exists() {
        return Ok(());
    }
    fs::remove_file(&path).map_err(|e| format!("No se pudo borrar {}: {e}", path.display()))
}

/// Lee un archivo de texto cualquiera elegido por el usuario (para importar sus diagramas).
#[tauri::command]
pub fn read_external_text(path: String) -> Result<String, String> {
    let size = fs::metadata(&path)
        .map_err(|e| format!("No se pudo abrir {path}: {e}"))?
        .len();
    if size > MAX_IMPORT_BYTES {
        return Err("El archivo es demasiado grande para importarlo (máximo 2 MB).".into());
    }
    fs::read_to_string(&path).map_err(|e| format!("No se pudo leer {path} como texto: {e}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_folder_and_name() {
        assert!(doc_path("C:\\p", "notas", "idea.md").is_ok());
        assert!(doc_path("C:\\p", "pizarron", "flujo.excalidraw").is_ok());
        // Carpeta fuera de la lista, extensión equivocada y rutas que salen de la carpeta.
        assert!(doc_path("C:\\p", "tareas", "T-001.md").is_err());
        assert!(doc_path("C:\\p", "notas", "idea.txt").is_err());
        assert!(doc_path("C:\\p", "notas", "..\\..\\secreto.md").is_err());
        assert!(doc_path("C:\\p", "notas", "sub/idea.md").is_err());
        assert!(doc_path("C:\\p", "notas", ".md").is_err());
    }

    #[test]
    fn writes_lists_reads_and_deletes() {
        let root = std::env::temp_dir().join(format!("planner-docs-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(root.join(".planner")).unwrap();
        let project = root.to_string_lossy().to_string();

        assert!(list_docs(project.clone(), "notas".into()).unwrap().is_empty());
        write_doc(project.clone(), "notas".into(), "uno.md".into(), "# Hola".into()).unwrap();
        let docs = list_docs(project.clone(), "notas".into()).unwrap();
        assert_eq!(docs.len(), 1);
        assert_eq!(docs[0].name, "uno.md");
        assert_eq!(
            read_doc(project.clone(), "notas".into(), "uno.md".into()).unwrap(),
            "# Hola"
        );
        delete_doc(project.clone(), "notas".into(), "uno.md".into()).unwrap();
        assert!(list_docs(project, "notas".into()).unwrap().is_empty());
    }
}
