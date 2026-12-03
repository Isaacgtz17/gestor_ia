//! Tareas: un archivo Markdown por tarea en `.planner/tareas/`,
//! con frontmatter YAML y la descripción como cuerpo.

use crate::config::write_atomic;
use crate::project::planner_dir;
use serde::{Deserialize, Deserializer, Serialize};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};

/// Acepta `null` (o un valor vacío en YAML) y lo convierte al valor por defecto.
fn null_to_default<'de, D, T>(deserializer: D) -> Result<T, D::Error>
where
    D: Deserializer<'de>,
    T: Default + Deserialize<'de>,
{
    Ok(Option::<T>::deserialize(deserializer)?.unwrap_or_default())
}

/// Campos del frontmatter YAML.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct TaskMeta {
    #[serde(default, deserialize_with = "null_to_default")]
    pub id: String,
    #[serde(default, deserialize_with = "null_to_default")]
    pub titulo: String,
    /// pendiente | en_curso | bloqueada | hecha
    #[serde(default, deserialize_with = "null_to_default")]
    pub estado: String,
    /// baja | media | alta
    #[serde(default, deserialize_with = "null_to_default")]
    pub prioridad: String,
    #[serde(default)]
    pub inicio: Option<String>,
    #[serde(default)]
    pub fin: Option<String>,
    #[serde(default, deserialize_with = "null_to_default")]
    pub depende_de: Vec<String>,
    #[serde(default)]
    pub hito: Option<String>,
    #[serde(default, deserialize_with = "null_to_default")]
    pub etiquetas: Vec<String>,
    #[serde(default, deserialize_with = "null_to_default")]
    pub conversaciones: Vec<String>,
    #[serde(default)]
    pub creada: Option<String>,
    #[serde(default)]
    pub completada: Option<String>,
    /// Campos desconocidos del frontmatter: se conservan al guardar.
    #[serde(flatten)]
    pub extra: BTreeMap<String, serde_yaml::Value>,
}

/// Tarea tal como viaja entre Rust y el frontend.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct Task {
    #[serde(flatten)]
    pub meta: TaskMeta,
    /// Cuerpo Markdown del archivo.
    #[serde(default)]
    pub descripcion: String,
    /// Nombre del archivo dentro de `tareas/` (vacío si la tarea es nueva).
    #[serde(default)]
    pub archivo: String,
}

#[derive(Debug, Serialize)]
pub struct TaskFileError {
    pub archivo: String,
    pub error: String,
}

#[derive(Debug, Serialize)]
pub struct TaskList {
    pub tasks: Vec<Task>,
    /// Archivos que no se pudieron leer. No impiden cargar el resto.
    pub errors: Vec<TaskFileError>,
}

pub fn tasks_dir(project_path: &str) -> PathBuf {
    planner_dir(project_path).join("tareas")
}

/// Separa el frontmatter (entre líneas `---`) del cuerpo.
fn split_frontmatter(text: &str) -> Option<(&str, &str)> {
    let text = text.trim_start_matches('\u{feff}');
    let rest = text.strip_prefix("---")?;
    let rest = rest
        .strip_prefix("\r\n")
        .or_else(|| rest.strip_prefix('\n'))?;
    let mut offset = 0;
    for line in rest.split_inclusive('\n') {
        if line.trim_end() == "---" {
            return Some((&rest[..offset], &rest[offset + line.len()..]));
        }
        offset += line.len();
    }
    None
}

fn parse_task(text: &str, file_name: &str) -> Result<Task, String> {
    let (yaml, body) = split_frontmatter(text)
        .ok_or_else(|| "Falta el frontmatter YAML entre líneas '---'".to_string())?;
    let mut meta: TaskMeta =
        serde_yaml::from_str(yaml).map_err(|e| format!("Frontmatter inválido: {e}"))?;
    if meta.id.is_empty() {
        return Err("La tarea no tiene 'id'".into());
    }
    if meta.estado.is_empty() {
        meta.estado = "pendiente".into();
    }
    if meta.prioridad.is_empty() {
        meta.prioridad = "media".into();
    }
    Ok(Task {
        meta,
        descripcion: body.replace("\r\n", "\n").trim().to_string(),
        archivo: file_name.to_string(),
    })
}

fn render_task(task: &Task) -> Result<String, String> {
    let yaml = serde_yaml::to_string(&task.meta)
        .map_err(|e| format!("No se pudo serializar la tarea: {e}"))?;
    let body = task.descripcion.trim();
    let mut out = format!("---\n{yaml}---\n");
    if !body.is_empty() {
        out.push_str(body);
        out.push('\n');
    }
    Ok(out)
}

/// Nombres de los archivos `.md` de la carpeta de tareas.
fn task_file_names(dir: &Path) -> Vec<String> {
    let Ok(entries) = fs::read_dir(dir) else {
        return Vec::new();
    };
    let mut names: Vec<String> = entries
        .flatten()
        .filter(|e| e.path().is_file())
        .map(|e| e.file_name().to_string_lossy().to_string())
        .filter(|n| n.to_lowercase().ends_with(".md") && !n.starts_with('.'))
        .collect();
    names.sort();
    names
}

pub fn read_tasks(dir: &Path) -> TaskList {
    let mut list = TaskList {
        tasks: Vec::new(),
        errors: Vec::new(),
    };
    for name in task_file_names(dir) {
        let result = fs::read_to_string(dir.join(&name))
            .map_err(|e| format!("No se pudo leer: {e}"))
            .and_then(|text| parse_task(&text, &name));
        match result {
            Ok(task) => list.tasks.push(task),
            Err(error) => list.errors.push(TaskFileError {
                archivo: name,
                error,
            }),
        }
    }
    list
}

/// Número de un id o nombre de archivo con forma `T-012...`.
fn task_number(text: &str) -> Option<u32> {
    let digits: String = text
        .strip_prefix("T-")?
        .chars()
        .take_while(|c| c.is_ascii_digit())
        .collect();
    digits.parse().ok()
}

/// Siguiente id libre. Mira ids y nombres de archivo, por si alguno no se pudo leer.
fn next_task_id(dir: &Path, tasks: &[Task]) -> String {
    let from_ids = tasks.iter().filter_map(|t| task_number(&t.meta.id));
    let from_files = task_file_names(dir)
        .into_iter()
        .filter_map(|n| task_number(&n));
    let max = from_ids.chain(from_files).max().unwrap_or(0);
    format!("T-{:03}", max + 1)
}

/// Convierte un título en un trozo de nombre de archivo: minúsculas, sin acentos, con guiones.
fn slugify(title: &str) -> String {
    let mut slug = String::new();
    for c in title.to_lowercase().chars() {
        let mapped = match c {
            'á' | 'à' | 'ä' | 'â' => 'a',
            'é' | 'è' | 'ë' | 'ê' => 'e',
            'í' | 'ì' | 'ï' | 'î' => 'i',
            'ó' | 'ò' | 'ö' | 'ô' => 'o',
            'ú' | 'ù' | 'ü' | 'û' => 'u',
            'ñ' => 'n',
            c if c.is_ascii_alphanumeric() => c,
            _ => '-',
        };
        if mapped == '-' && (slug.is_empty() || slug.ends_with('-')) {
            continue;
        }
        slug.push(mapped);
        if slug.len() >= 40 {
            break;
        }
    }
    slug.trim_end_matches('-').to_string()
}

/// Rechaza nombres con separadores de ruta, para no escribir fuera de `tareas/`.
fn validate_file_name(name: &str) -> Result<(), String> {
    let invalid = name.is_empty()
        || name.contains(['/', '\\', ':'])
        || name.contains("..")
        || !name.to_lowercase().ends_with(".md");
    if invalid {
        return Err(format!("Nombre de archivo de tarea inválido: {name}"));
    }
    Ok(())
}

fn now_timestamp() -> String {
    chrono::Local::now().format("%Y-%m-%dT%H:%M:%S").to_string()
}

/// Indica si las dependencias de `task` forman un ciclo (A depende de B y B, directa
/// o indirectamente, depende de A).
fn creates_cycle(task: &TaskMeta, others: &[Task]) -> bool {
    let deps_of: HashMap<&str, &Vec<String>> = others
        .iter()
        .filter(|t| t.meta.id != task.id)
        .map(|t| (t.meta.id.as_str(), &t.meta.depende_de))
        .collect();
    let mut pending: Vec<&str> = task.depende_de.iter().map(String::as_str).collect();
    let mut visited: HashSet<&str> = HashSet::new();
    while let Some(id) = pending.pop() {
        if id == task.id {
            return true;
        }
        if visited.insert(id) {
            if let Some(deps) = deps_of.get(id) {
                pending.extend(deps.iter().map(String::as_str));
            }
        }
    }
    false
}

fn save_task_in(dir: &Path, mut task: Task) -> Result<Task, String> {
    task.meta.titulo = task.meta.titulo.trim().to_string();
    if task.meta.titulo.is_empty() {
        return Err("La tarea necesita un título".into());
    }

    let existing = read_tasks(dir);
    if task.meta.id.is_empty() {
        task.meta.id = next_task_id(dir, &existing.tasks);
    }

    // Dependencias: sin repetidos, sin depender de sí misma y sin ciclos.
    let own_id = task.meta.id.clone();
    let mut seen: HashSet<String> = HashSet::new();
    task.meta
        .depende_de
        .retain(|dep| dep != &own_id && seen.insert(dep.clone()));
    if creates_cycle(&task.meta, &existing.tasks) {
        return Err(format!(
            "Las dependencias de {own_id} forman un ciclo: alguna de esas tareas ya depende de ella"
        ));
    }
    if task.meta.creada.is_none() {
        task.meta.creada = Some(now_timestamp());
    }
    // `completada` acompaña siempre al estado "hecha".
    if task.meta.estado == "hecha" {
        if task.meta.completada.is_none() {
            task.meta.completada = Some(now_timestamp());
        }
    } else {
        task.meta.completada = None;
    }

    if task.archivo.is_empty() {
        // Tarea nueva: T-001-titulo-en-slug.md, sin pisar un archivo existente.
        let slug = slugify(&task.meta.titulo);
        let base = if slug.is_empty() {
            task.meta.id.clone()
        } else {
            format!("{}-{slug}", task.meta.id)
        };
        let mut name = format!("{base}.md");
        let mut n = 2;
        while dir.join(&name).exists() {
            name = format!("{base}-{n}.md");
            n += 1;
        }
        task.archivo = name;
    } else {
        validate_file_name(&task.archivo)?;
    }

    write_atomic(&dir.join(&task.archivo), render_task(&task)?.as_bytes())?;
    Ok(task)
}

#[tauri::command]
pub fn list_tasks(project_path: String) -> TaskList {
    read_tasks(&tasks_dir(&project_path))
}

/// Crea o actualiza una tarea. Devuelve la tarea como quedó guardada.
#[tauri::command]
pub fn save_task(project_path: String, task: Task) -> Result<Task, String> {
    save_task_in(&tasks_dir(&project_path), task)
}

#[tauri::command]
pub fn delete_task(project_path: String, archivo: String) -> Result<(), String> {
    validate_file_name(&archivo)?;
    let path = tasks_dir(&project_path).join(&archivo);
    if !path.exists() {
        return Ok(());
    }
    fs::remove_file(&path).map_err(|e| format!("No se pudo borrar {}: {e}", path.display()))
}

#[cfg(test)]
mod tests {
    use super::*;

    const SAMPLE: &str = "---\r\nid: T-001\r\ntitulo: Login con Google\r\nestado: pendiente        # comentario\r\nprioridad: alta\r\ninicio: 2026-12-04\r\nfin: 2026-12-08\r\ndepende_de: []\r\nhito: H-01\r\netiquetas: [backend, auth]\r\nconversaciones:\r\ncreada: 2026-12-03T10:00:00\r\ncompletada: null\r\ncampo_nuevo: 42\r\n---\r\nDescripción libre.\r\n\r\n- criterio\r\n";

    fn temp_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("planner-tasks-{}-{name}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn parses_spec_example() {
        let task = parse_task(SAMPLE, "T-001-login-google.md").unwrap();
        assert_eq!(task.meta.id, "T-001");
        assert_eq!(task.meta.estado, "pendiente");
        assert_eq!(task.meta.inicio.as_deref(), Some("2026-12-04"));
        assert_eq!(task.meta.creada.as_deref(), Some("2026-12-03T10:00:00"));
        assert_eq!(task.meta.etiquetas, vec!["backend", "auth"]);
        // `conversaciones:` vacío equivale a lista vacía.
        assert!(task.meta.conversaciones.is_empty());
        assert!(task.meta.completada.is_none());
        assert_eq!(task.descripcion, "Descripción libre.\n\n- criterio");
    }

    #[test]
    fn roundtrip_keeps_unknown_fields() {
        let task = parse_task(SAMPLE, "T-001.md").unwrap();
        let text = render_task(&task).unwrap();
        assert!(text.contains("campo_nuevo: 42"));
        let again = parse_task(&text, "T-001.md").unwrap();
        assert_eq!(again.meta.titulo, "Login con Google");
        assert_eq!(again.meta.fin.as_deref(), Some("2026-12-08"));
        assert_eq!(again.descripcion, task.descripcion);
    }

    #[test]
    fn creates_updates_and_numbers_tasks() {
        let dir = temp_dir("crud");
        let mut new_task = Task::default();
        new_task.meta.titulo = "Diseñar página de inicio".into();
        new_task.meta.estado = "pendiente".into();
        let first = save_task_in(&dir, new_task.clone()).unwrap();
        assert_eq!(first.meta.id, "T-001");
        assert_eq!(first.archivo, "T-001-disenar-pagina-de-inicio.md");
        assert!(first.meta.creada.is_some());

        let second = save_task_in(&dir, new_task).unwrap();
        assert_eq!(second.meta.id, "T-002");

        // Pasar a "hecha" llena `completada`; salir de "hecha" la limpia.
        let mut done = first.clone();
        done.meta.estado = "hecha".into();
        let done = save_task_in(&dir, done).unwrap();
        assert!(done.meta.completada.is_some());
        let mut reopened = done.clone();
        reopened.meta.estado = "en_curso".into();
        assert!(save_task_in(&dir, reopened).unwrap().meta.completada.is_none());

        assert_eq!(read_tasks(&dir).tasks.len(), 2);
    }

    #[test]
    fn bad_file_does_not_break_the_list() {
        let dir = temp_dir("bad");
        fs::write(dir.join("T-001-ok.md"), SAMPLE).unwrap();
        fs::write(dir.join("T-007-rota.md"), "sin frontmatter").unwrap();
        let list = read_tasks(&dir);
        assert_eq!(list.tasks.len(), 1);
        assert_eq!(list.errors.len(), 1);
        // El número del archivo roto también cuenta para el siguiente id.
        assert_eq!(next_task_id(&dir, &list.tasks), "T-008");
    }

    #[test]
    fn rejects_dependency_cycles() {
        let dir = temp_dir("ciclos");
        let mut base = Task::default();
        base.meta.titulo = "Tarea".into();
        let a = save_task_in(&dir, base.clone()).unwrap();
        let mut b = base.clone();
        b.meta.depende_de = vec![a.meta.id.clone()];
        let b = save_task_in(&dir, b).unwrap();
        let mut c = base;
        c.meta.depende_de = vec![b.meta.id.clone()];
        let c = save_task_in(&dir, c).unwrap();

        // A -> C cerraría el ciclo A -> C -> B -> A.
        let mut a_cycle = a.clone();
        a_cycle.meta.depende_de = vec![c.meta.id.clone()];
        assert!(save_task_in(&dir, a_cycle).is_err());

        // Depender de sí misma y los repetidos se descartan sin error.
        let mut a_self = a;
        a_self.meta.depende_de = vec!["T-001".into(), "T-099".into(), "T-099".into()];
        assert_eq!(save_task_in(&dir, a_self).unwrap().meta.depende_de, vec!["T-099"]);
    }

    #[test]
    fn rejects_paths_outside_tasks_dir() {
        assert!(validate_file_name("..\\..\\algo.md").is_err());
        assert!(validate_file_name("sub/T-001.md").is_err());
        assert!(validate_file_name("T-001-ok.md").is_ok());
    }
}
