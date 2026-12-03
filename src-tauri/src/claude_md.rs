//! "Configurar CLAUDE.md": agrega al CLAUDE.md del proyecto una sección que explica
//! a Claude el formato de `.planner/`. Solo se toca lo que hay entre los marcadores;
//! el resto del archivo queda igual.

use crate::config::write_atomic;
use std::fs;
use std::path::{Path, PathBuf};

const START: &str = "<!-- planner:start -->";
const END: &str = "<!-- planner:end -->";

const SECTION_BODY: &str = r#"## Planner: tareas y notas del proyecto

Este proyecto usa la app Planner. Todo vive como archivos de texto en `.planner/` y la app
se actualiza sola cuando cambian. Puedes leerlos y editarlos directamente.

### Tareas: `.planner/tareas/T-NNN-titulo-corto.md`

Una tarea por archivo, con frontmatter YAML y la descripción en Markdown debajo:

```markdown
---
id: T-001
titulo: Login con Google
estado: pendiente        # pendiente | en_curso | bloqueada | hecha
prioridad: alta          # baja | media | alta
inicio: 2026-12-04       # o null
fin: 2026-12-08          # o null
depende_de: []           # ids de tareas que deben terminarse antes
hito: null               # id de un hito de .planner/hitos.json, o null
etiquetas: [backend, auth]
conversaciones: []       # sessionIds de Claude Code que trabajaron la tarea
creada: 2026-12-03T10:00:00
completada: null
---
Descripción, criterios de aceptación y notas.
```

- **Crear**: usa el siguiente número libre (`T-002`, `T-003`…) en `id` y en el nombre del
  archivo; pon `creada` con la fecha y hora actual y `completada: null`.
- **Empezar a trabajar**: cambia `estado` a `en_curso`.
- **Completar**: cambia `estado` a `hecha` y llena `completada` con la fecha y hora actual.
- **Bloqueo**: cambia `estado` a `bloqueada` y explica el motivo en la descripción.
- Si conoces tu `sessionId`, agrégalo a `conversaciones` de la tarea que estés trabajando.
- No dejes dependencias circulares en `depende_de`.

### Otros archivos

- `.planner/hitos.json`: lista `[{ "id": "H-01", "nombre": "...", "fecha": "AAAA-MM-DD", "descripcion": "..." }]`.
- `.planner/notas/*.md`: notas libres en Markdown.
- `.planner/diagramas/*.md`: Markdown con bloques ```mermaid.
- `.planner/ideas/*.md`: ideas enviadas desde el pizarrón; atiende su sección "Pedido para Claude".
- `.planner/tiempo/`, `.planner/reportes/`, `.planner/conversaciones.json` y `.planner/pizarron/`:
  los administra la app; no hace falta editarlos."#;

fn claude_md_path(project_path: &str) -> PathBuf {
    Path::new(project_path).join("CLAUDE.md")
}

fn section() -> String {
    format!("{START}\n{SECTION_BODY}\n{END}")
}

/// Devuelve el contenido con la sección de Planner puesta o actualizada.
fn with_section(existing: &str) -> String {
    let block = section();
    if let (Some(start), Some(end)) = (existing.find(START), existing.find(END)) {
        if start < end {
            // Ya estaba: se reemplaza solo lo que hay entre los marcadores.
            return format!("{}{block}{}", &existing[..start], &existing[end + END.len()..]);
        }
    }
    if existing.trim().is_empty() {
        return format!("{block}\n");
    }
    format!("{}\n\n{block}\n", existing.trim_end())
}

/// ¿El CLAUDE.md del proyecto ya tiene la sección de Planner?
#[tauri::command]
pub fn claude_md_status(project_path: String) -> bool {
    fs::read_to_string(claude_md_path(&project_path))
        .map(|text| text.contains(START) && text.contains(END))
        .unwrap_or(false)
}

/// Agrega o actualiza la sección de Planner en el CLAUDE.md (lo crea si no existe).
#[tauri::command]
pub fn configure_claude_md(project_path: String) -> Result<(), String> {
    if !Path::new(&project_path).is_dir() {
        return Err(format!("La carpeta no existe: {project_path}"));
    }
    let path = claude_md_path(&project_path);
    let existing = match fs::read_to_string(&path) {
        Ok(text) => text,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => String::new(),
        // Si existe pero no se puede leer, no se sobrescribe.
        Err(e) => return Err(format!("No se pudo leer {}: {e}", path.display())),
    };
    write_atomic(&path, with_section(&existing).as_bytes())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn appends_without_touching_existing_content() {
        let original = "# Mi proyecto\n\nReglas propias.\n";
        let updated = with_section(original);
        assert!(updated.starts_with("# Mi proyecto\n\nReglas propias."));
        assert!(updated.contains(START) && updated.contains(END));
        assert!(updated.contains("estado: pendiente"));
    }

    #[test]
    fn replaces_only_between_markers_and_is_idempotent() {
        let original = format!("Antes\n\n{START}\nversión vieja\n{END}\n\nDespués\n");
        let updated = with_section(&original);
        assert!(updated.starts_with("Antes\n\n"));
        assert!(updated.ends_with("\n\nDespués\n"));
        assert!(!updated.contains("versión vieja"));
        assert_eq!(updated.matches(START).count(), 1);
        // Aplicarlo otra vez no cambia nada.
        assert_eq!(with_section(&updated), updated);
    }

    #[test]
    fn creates_content_for_missing_file() {
        let created = with_section("");
        assert!(created.starts_with(START));
        assert!(created.ends_with(&format!("{END}\n")));
    }
}
