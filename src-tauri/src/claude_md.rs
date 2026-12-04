//! "Configurar CLAUDE.md": agrega al CLAUDE.md del proyecto una sección que explica
//! a Claude el formato de `.planner/`. Solo se toca lo que hay entre los marcadores;
//! el resto del archivo queda igual.

use crate::config::write_atomic;
use std::fs;
use std::path::{Path, PathBuf};

const START: &str = "<!-- planner:start -->";
const END: &str = "<!-- planner:end -->";

/// Archivo con el formato completo de `.planner/`. Claude lo lee solo cuando le piden tocar
/// tareas, hitos o notas: así no viaja en cada sesión dentro de CLAUDE.md.
const FORMAT_FILE: &str = "FORMATO.md";

/// Campo de `config.json` (entre los campos extra): Claude mantiene las tareas al día por su cuenta.
const ACTIVE_FIELD: &str = "claudeManagesTasks";

/// Lo que va en CLAUDE.md. Corto a propósito: se carga en todas las sesiones del proyecto.
/// Por defecto Claude no toca `.planner/` si no se lo piden, para no gastar tokens en llevar
/// el tablero; con `active`, lo mantiene al día mientras trabaja.
fn section_body(active: bool) -> String {
    let tasks = if active {
        "- Mantén las tareas al día mientras trabajas: al empezar una, `estado: en_curso`; al\n  \
         terminarla, `estado: hecha` y `completada` con la fecha y hora. Lee antes `.planner/FORMATO.md`."
    } else {
        "- No leas ni cambies `.planner/` por tu cuenta: solo si el usuario lo pide.\n\
         - Si te pide crear o cambiar tareas, hitos o notas, lee antes `.planner/FORMATO.md`."
    };
    format!(
        "## Brakt\n\n\
         Este proyecto usa la app Brakt: sus tareas y notas son archivos de texto en `.planner/`.\n\n\
         {tasks}\n\
         - No generes pizarrones ni diagramas salvo petición expresa. Si te piden uno, lee antes\n  \
         `.planner/FORMATO.md`: va en Mermaid, y en formato largo solo si lo piden \"detallado\"."
    )
}

const FORMAT_BODY: &str = r#"# Formato de `.planner/`

Lo usa la app Brakt, que se actualiza sola cuando estos archivos cambian.

## Tareas: `.planner/tareas/T-NNN-titulo-corto.md`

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

## Otros archivos

- `.planner/hitos.json`: lista `[{ "id": "H-01", "nombre": "...", "fecha": "AAAA-MM-DD", "descripcion": "..." }]`.
- `.planner/notas/*.md`: notas libres en Markdown. Si una nota trae la sección
  "Pedido para Claude" (las que se envían desde el pizarrón), atiende lo que pide.
- `.planner/tiempo/`, `.planner/reportes/` y `.planner/conversaciones.json`: los administra la
  app; no hace falta editarlos.

## Pizarrones y diagramas: `.planner/pizarron/nombre-corto.excalidraw`

Solo si el usuario pide un diagrama. Hay dos modos; usa el rápido salvo que pida el otro.

### Rápido (por defecto)

Escribe en el archivo **el diagrama en Mermaid y nada más** (sin JSON, sin cercas de Markdown); la
app lo convierte en un pizarrón editable al abrirlo. Son segundos y pocos tokens:

```
flowchart TD
  A[Usuario] --> B{¿Tiene sesión?}
  B -- sí --> C[Panel]
  B -- no --> D[Login]
```

- Usa `flowchart`, `sequenceDiagram` o `classDiagram`: quedan como figuras editables. Los demás
  tipos quedan como imagen fija.
- Hazlo corto: los nodos y flechas que hagan falta para entenderlo.
- Puedes dar color por tipo de caja con `classDef fuente fill:#a5d8ff,stroke:#1971c2` y
  `class A,B fuente`. Pocos colores, con sentido.
- No uses `subgraph`: la app no lo convierte y el diagrama queda como imagen fija.
- No se puede elegir la posición de las cajas, ni poner título, leyenda o texto suelto.

### Detallado (solo si el usuario dice "detallado" o pide el formato completo de Excalidraw)

Para diagramas acomodados a mano: columnas, zonas, leyenda, título, notas sueltas. **Antes de
empezar, avisa en una línea** que tarda minutos y gasta muchos tokens (decenas de veces más que
el rápido). Después escribe el archivo como JSON de Excalidraw:
`{"type":"excalidraw","version":2,"source":"planner","elements":[…],"appState":{},"files":{}}`.

Si el usuario pide algo que el modo rápido no puede hacer (posiciones, leyenda, zonas) sin haber
dicho "detallado", hazlo en rápido y dile en una línea qué quedó fuera y que puede pedirlo detallado.

Para cambiar un pizarrón que ya está en JSON (empieza con `{`): si el cambio es pequeño, edita
solo los elementos necesarios; si no, crea otro archivo.
"#;

/// ¿El usuario activó en Ajustes que Claude mantenga las tareas al día? Apagado por defecto.
fn claude_manages_tasks() -> bool {
    crate::config::load_config()
        .map(|config| config.extra.get(ACTIVE_FIELD) == Some(&serde_json::Value::Bool(true)))
        .unwrap_or(false)
}

fn claude_md_path(project_path: &str) -> PathBuf {
    Path::new(project_path).join("CLAUDE.md")
}

fn section(active: bool) -> String {
    format!("{START}\n{}\n{END}", section_body(active))
}

/// Devuelve el contenido con la sección de Brakt puesta o actualizada.
fn with_section(existing: &str, active: bool) -> String {
    let block = section(active);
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

fn has_section(text: &str) -> bool {
    text.contains(START) && text.contains(END)
}

/// ¿El CLAUDE.md del proyecto ya tiene la sección de Brakt?
#[tauri::command]
pub fn claude_md_status(project_path: String) -> bool {
    fs::read_to_string(claude_md_path(&project_path))
        .map(|text| has_section(&text))
        .unwrap_or(false)
}

/// Pone la sección en CLAUDE.md (lo crea si no existe) y deja el formato en `.planner/FORMATO.md`.
/// No escribe nada que ya esté igual.
fn write_section(project_path: &str, active: bool) -> Result<(), String> {
    if !Path::new(project_path).is_dir() {
        return Err(format!("La carpeta no existe: {project_path}"));
    }
    let planner = crate::project::planner_dir(project_path);
    if planner.is_dir() {
        let format_path = planner.join(FORMAT_FILE);
        if fs::read_to_string(&format_path).ok().as_deref() != Some(FORMAT_BODY) {
            write_atomic(&format_path, FORMAT_BODY.as_bytes())?;
        }
    }
    let path = claude_md_path(project_path);
    let existing = match fs::read_to_string(&path) {
        Ok(text) => text,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => String::new(),
        // Si existe pero no se puede leer, no se sobrescribe.
        Err(e) => return Err(format!("No se pudo leer {}: {e}", path.display())),
    };
    let updated = with_section(&existing, active);
    if updated == existing {
        return Ok(());
    }
    write_atomic(&path, updated.as_bytes())
}

/// Agrega o actualiza la sección de Brakt en el CLAUDE.md del proyecto.
#[tauri::command]
pub fn configure_claude_md(project_path: String) -> Result<(), String> {
    write_section(&project_path, claude_manages_tasks())
}

/// Al abrir un proyecto: si ya tenía la sección, se pone al día (las versiones anteriores
/// dejaban un texto largo que hacía a Claude llevar el tablero siempre). Si no la tenía, no se agrega.
pub fn refresh_claude_md(project_path: &str) {
    if claude_md_status(project_path.to_string()) {
        let _ = write_section(project_path, claude_manages_tasks());
    }
}

/// Al cambiar en Ajustes si Claude mantiene las tareas: se aplica ya a los proyectos que tienen
/// la sección. El valor llega del frontend porque la configuración puede no haberse guardado todavía.
#[tauri::command]
pub fn set_claude_manages_tasks(active: bool) -> Result<(), String> {
    for project in crate::config::load_config()?.projects {
        if claude_md_status(project.path.clone()) {
            let _ = write_section(&project.path, active);
        }
    }
    Ok(())
}
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn appends_without_touching_existing_content() {
        let original = "# Mi proyecto\n\nReglas propias.\n";
        let updated = with_section(original, false);
        assert!(updated.starts_with("# Mi proyecto\n\nReglas propias."));
        assert!(has_section(&updated));
        assert!(updated.contains(".planner/FORMATO.md"));
    }

    #[test]
    fn replaces_only_between_markers_and_is_idempotent() {
        let original = format!("Antes\n\n{START}\nversión vieja\n{END}\n\nDespués\n");
        let updated = with_section(&original, false);
        assert!(updated.starts_with("Antes\n\n"));
        assert!(updated.ends_with("\n\nDespués\n"));
        assert!(!updated.contains("versión vieja"));
        assert_eq!(updated.matches(START).count(), 1);
        // Aplicarlo otra vez no cambia nada.
        assert_eq!(with_section(&updated, false), updated);
    }

    #[test]
    fn creates_content_for_missing_file() {
        let created = with_section("", false);
        assert!(created.starts_with(START));
        assert!(created.ends_with(&format!("{END}\n")));
    }

    #[test]
    fn by_default_claude_leaves_the_board_alone_and_the_section_stays_short() {
        let passive = section_body(false);
        assert!(passive.contains("solo si el usuario lo pide"));
        assert!(!passive.contains("en_curso"));
        assert!(passive.contains("No generes pizarrones"));
        // Se carga en cada sesión: que no vuelva a crecer sin darnos cuenta.
        assert!(passive.len() < 600, "{}", passive.len());

        let active = section_body(true);
        assert!(active.contains("Mantén las tareas al día"));
        assert!(active.contains("No generes pizarrones"));
        assert!(active.len() < 600, "{}", active.len());
    }

    #[test]
    fn writes_the_format_file_and_switches_mode_in_place() {
        let root = std::env::temp_dir().join(format!("planner-claudemd-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(root.join(".planner")).unwrap();
        fs::write(root.join("CLAUDE.md"), "# Mío\n").unwrap();
        let path = root.to_string_lossy().to_string();

        write_section(&path, false).unwrap();
        let passive = fs::read_to_string(root.join("CLAUDE.md")).unwrap();
        assert!(passive.starts_with("# Mío"));
        assert!(passive.contains("solo si el usuario lo pide"));
        let format = fs::read_to_string(root.join(".planner/FORMATO.md")).unwrap();
        assert!(format.contains("estado: pendiente"));

        write_section(&path, true).unwrap();
        let active = fs::read_to_string(root.join("CLAUDE.md")).unwrap();
        assert!(active.starts_with("# Mío"));
        assert!(active.contains("Mantén las tareas al día"));
        assert_eq!(active.matches(START).count(), 1);
        let _ = fs::remove_dir_all(&root);
    }
}