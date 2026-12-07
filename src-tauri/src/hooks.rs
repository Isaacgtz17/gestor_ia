//! Avisos de Claude Code ("está esperando respuesta", "terminó").
//!
//! Cada agente abierto desde la app recibe, con `claude --settings`, unos hooks que en cada
//! evento ejecutan un script pequeño. El script deja un archivo en
//! `%APPDATA%\planner\signals\` y la app lo lee.
//!
//! Versiones anteriores instalaban esos hooks en `<proyecto>/.claude/settings.local.json`;
//! aquí queda solo cómo detectarlos y quitarlos (se tocan únicamente las entradas propias,
//! las que nombran `planner-hook`).

use crate::alerts::notify;
use crate::config::{app_dir, write_atomic};
use serde::Serialize;
use serde_json::{json, Map, Value};
use std::fs;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Emitter, Manager};

/// Eventos de Claude Code que se escuchan.
const EVENTS: [&str; 6] = [
    "UserPromptSubmit",
    "Stop",
    "Notification",
    "PreToolUse",
    "PostToolUse",
    "SessionEnd",
];
/// Herramientas con las que Claude se detiene a preguntarte algo. Solo para ellas se
/// escuchan PreToolUse/PostToolUse (escuchar todas lanzaría el script en cada paso).
const ASK_TOOLS: &str = "AskUserQuestion|ExitPlanMode";
/// Texto que identifica nuestras entradas dentro del archivo de ajustes.
const MARKER: &str = "planner-hook";

const HOOK_SCRIPT: &str = r#"# Hook de Planner: guarda el aviso de Claude Code para que la app lo lea.
$raw = [Console]::In.ReadToEnd()
$dir = Join-Path $env:APPDATA 'planner\signals'
New-Item -ItemType Directory -Force -Path $dir | Out-Null
# Se anota de qué panel de la app viene (la variable la pone la app al abrir la terminal).
$pane = ($env:BRAKT_PANE -replace '[^A-Za-z0-9_-]', '')
$text = '{"pane":"' + $pane + '","event":' + $raw + '}'
[IO.File]::WriteAllText((Join-Path $dir ([guid]::NewGuid().ToString() + '.json')), $text)
"#;

fn settings_path(project_path: &str) -> PathBuf {
    Path::new(project_path)
        .join(".claude")
        .join("settings.local.json")
}

fn signals_dir() -> Result<PathBuf, String> {
    Ok(app_dir()?.join("signals"))
}

/// Escribe el script del hook y devuelve el comando que lo ejecuta.
fn hook_command() -> Result<String, String> {
    let script = app_dir()?.join("hooks").join(format!("{MARKER}.ps1"));
    write_atomic(&script, HOOK_SCRIPT.as_bytes())?;
    // Con diagonales normales la ruta funciona igual desde cmd, PowerShell o bash.
    let path = script.to_string_lossy().replace('\\', "/");
    Ok(format!(
        "powershell -NoProfile -ExecutionPolicy Bypass -File \"{path}\""
    ))
}

/// Archivo de ajustes con solo nuestros hooks, para pasarlo a `claude --settings`.
/// Así cualquier agente abierto desde la app reporta su estado sin tocar el proyecto.
/// El comando es idéntico al que se instala por proyecto, y Claude Code no repite
/// comandos de hook iguales, así que tener ambos no duplica avisos.
pub fn agent_settings_file() -> Result<String, String> {
    let mut settings = Map::new();
    add_ours(&mut settings, &hook_command()?)?;
    let path = app_dir()?.join("hooks").join("agent-settings.json");
    write_settings(&path, &settings)?;
    Ok(path.to_string_lossy().to_string())
}

/// ¿Esta entrada de hooks es de Planner?
fn is_ours(entry: &Value) -> bool {
    entry
        .get("hooks")
        .and_then(Value::as_array)
        .is_some_and(|hooks| {
            hooks.iter().any(|hook| {
                hook.get("command")
                    .and_then(Value::as_str)
                    .is_some_and(|command| command.contains(MARKER))
            })
        })
}

/// Quita nuestras entradas del objeto de ajustes, dejando intacto todo lo demás.
fn remove_ours(settings: &mut Map<String, Value>) {
    let Some(hooks) = settings.get_mut("hooks").and_then(Value::as_object_mut) else {
        return;
    };
    for event in EVENTS {
        if let Some(entries) = hooks.get_mut(event).and_then(Value::as_array_mut) {
            entries.retain(|entry| !is_ours(entry));
            if entries.is_empty() {
                hooks.remove(event);
            }
        }
    }
    if hooks.is_empty() {
        settings.remove("hooks");
    }
}

/// Agrega nuestras entradas (reemplazando las anteriores si las había).
fn add_ours(settings: &mut Map<String, Value>, command: &str) -> Result<(), String> {
    remove_ours(settings);
    let hooks = settings
        .entry("hooks")
        .or_insert_with(|| json!({}))
        .as_object_mut()
        .ok_or("El campo \"hooks\" del archivo no es un objeto")?;
    for event in EVENTS {
        let entries = hooks
            .entry(event)
            .or_insert_with(|| json!([]))
            .as_array_mut()
            .ok_or_else(|| format!("hooks.{event} no es una lista"))?;
        let mut entry = json!({ "hooks": [{ "type": "command", "command": command }] });
        if event.ends_with("ToolUse") {
            entry["matcher"] = json!(ASK_TOOLS);
        }
        entries.push(entry);
    }
    Ok(())
}

/// Lee el archivo de ajustes. Si no existe, objeto vacío; si está dañado, error (no se toca).
fn read_settings(path: &Path) -> Result<Map<String, Value>, String> {
    let text = match fs::read_to_string(path) {
        Ok(text) => text,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Map::new()),
        Err(e) => return Err(format!("No se pudo leer {}: {e}", path.display())),
    };
    let text = text.trim_start_matches('\u{feff}');
    if text.trim().is_empty() {
        return Ok(Map::new());
    }
    match serde_json::from_str::<Value>(text) {
        Ok(Value::Object(map)) => Ok(map),
        _ => Err(format!(
            "{} no es un JSON válido; no se modificó.",
            path.display()
        )),
    }
}

fn write_settings(path: &Path, settings: &Map<String, Value>) -> Result<(), String> {
    let json = serde_json::to_string_pretty(settings).map_err(|e| e.to_string())?;
    write_atomic(path, (json + "\n").as_bytes())
}

/// ¿El proyecto tiene instalados los avisos de Planner?
#[tauri::command]
pub fn hooks_status(project_path: String) -> bool {
    read_settings(&settings_path(&project_path))
        .ok()
        .and_then(|settings| settings.get("hooks").cloned())
        .and_then(|hooks| hooks.as_object().cloned())
        .is_some_and(|hooks| {
            hooks
                .values()
                .filter_map(Value::as_array)
                .flatten()
                .any(is_ours)
        })
}

/// Quita los avisos de Planner del proyecto.
#[tauri::command]
pub fn uninstall_hooks(project_path: String) -> Result<(), String> {
    let path = settings_path(&project_path);
    if !path.exists() {
        return Ok(());
    }
    let mut settings = read_settings(&path)?;
    remove_ours(&mut settings);
    write_settings(&path, &settings)
}

/// Estado de una sesión de Claude Code, para mostrarlo en su panel.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct ClaudeState {
    session_id: String,
    /// "working" (procesando), "done" (terminó su turno), "waiting" (necesita respuesta o
    /// permiso) o "ended" (se cerró Claude; `message` trae el motivo).
    state: &'static str,
    message: String,
    cwd: String,
    /// Panel de la app donde corre ese Claude (id del PTY), si se abrió desde ella.
    pane: String,
}

/// Primera línea con texto, recortada: lo justo para mostrar junto al agente.
fn one_line(text: &str) -> String {
    let line = text.lines().map(str::trim).find(|l| !l.is_empty()).unwrap_or_default();
    line.chars().take(160).collect()
}

/// ¿Es el aviso de inactividad de Claude Code ("Claude is waiting for your input")? Sale solo
/// tras un rato sin que escribas: no pregunta nada ni pide permiso, así que no cuenta como
/// "espera". El agente se queda como estaba (terminó, o con su pregunta abierta).
fn is_idle_notice(value: &Value) -> bool {
    let text = |key: &str| value.get(key).and_then(Value::as_str).unwrap_or_default();
    text("hook_event_name") == "Notification"
        && (text("notification_type") == "idle_prompt"
            || text("message").trim() == "Claude is waiting for your input")
}

fn parse_signal(text: &str) -> Option<ClaudeState> {
    let wrapper: Value = serde_json::from_str(text.trim_start_matches('\u{feff}')).ok()?;
    // El script envuelve el aviso de Claude Code en {"pane", "event"}; también se acepta suelto.
    let pane = wrapper
        .get("pane")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_string();
    let value = wrapper.get("event").cloned().unwrap_or(wrapper);
    if is_idle_notice(&value) {
        return None;
    }
    let ended = value.get("hook_event_name").and_then(Value::as_str) == Some("SessionEnd");
    let state = match value.get("hook_event_name")?.as_str()? {
        "UserPromptSubmit" => "working",
        "Stop" => "done",
        "Notification" => "waiting",
        // Claude abrió una pregunta (o pide aprobar un plan): te necesita.
        "PreToolUse" => "waiting",
        // Ya le respondiste: sigue trabajando.
        "PostToolUse" => "working",
        "SessionEnd" => "ended",
        _ => return None,
    };
    let event = value.get("hook_event_name").and_then(Value::as_str).unwrap_or_default();
    let is_question = event == "PreToolUse";
    let text_of = |key: &str| {
        value
            .get(key)
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_string()
    };
    Some(ClaudeState {
        session_id: text_of("session_id"),
        state,
        message: if is_question {
            // La pregunta misma, si viene; si no, un texto genérico.
            value
                .pointer("/tool_input/questions/0/question")
                .and_then(Value::as_str)
                .map(one_line)
                .unwrap_or_else(|| "Claude tiene una pregunta para ti.".to_string())
        } else if ended {
            text_of("reason")
        } else if event == "UserPromptSubmit" {
            // Lo que le encargaste: sirve para saber en qué anda.
            one_line(&text_of("prompt"))
        } else if event == "Stop" {
            one_line(&text_of("last_assistant_message"))
        } else {
            text_of("message")
        },
        cwd: text_of("cwd"),
        pane,
    })
}

/// Lee y borra los avisos pendientes. Un archivo a medio escribir se deja para la siguiente pasada.
fn drain_signals(dir: &Path) -> Vec<ClaudeState> {
    let Ok(entries) = fs::read_dir(dir) else {
        return Vec::new();
    };
    let mut files: Vec<PathBuf> = entries
        .flatten()
        .map(|e| e.path())
        .filter(|p| p.extension().is_some_and(|ext| ext == "json"))
        .collect();
    // En orden de llegada, para que el último estado sea el que quede.
    files.sort_by_key(|p| fs::metadata(p).and_then(|m| m.modified()).ok());

    let mut states = Vec::new();
    for file in files {
        let Ok(text) = fs::read_to_string(&file) else {
            continue;
        };
        if text.trim().is_empty() {
            continue; // todavía se está escribiendo
        }
        if let Some(state) = parse_signal(&text) {
            states.push(state);
        }
        let _ = fs::remove_file(&file);
    }
    states
}

/// Revisa cada segundo si llegaron avisos y los pasa a la interfaz (y a una notificación si hace falta).
pub fn start_signal_poller(app: AppHandle) {
    let Ok(dir) = signals_dir() else { return };
    let _ = fs::create_dir_all(&dir);
    // Avisos de una ejecución anterior ya no sirven.
    let _ = drain_signals(&dir);

    std::thread::spawn(move || loop {
        for state in drain_signals(&dir) {
            let focused = app
                .get_webview_window("main")
                .and_then(|w| w.is_focused().ok())
                .unwrap_or(false);
            let project = Path::new(&state.cwd)
                .file_name()
                .map(|n| n.to_string_lossy().to_string())
                .unwrap_or_default();
            // Si estás en otra ventana, el botón de la barra de tareas parpadea: sin parar cuando
            // un agente te espera, un momento cuando solo terminó.
            if !focused {
                let attention = match state.state {
                    "waiting" => Some(tauri::UserAttentionType::Critical),
                    "done" => Some(tauri::UserAttentionType::Informational),
                    _ => None,
                };
                if let (Some(kind), Some(window)) = (attention, app.get_webview_window("main")) {
                    let _ = window.request_user_attention(Some(kind));
                }
            }
            match state.state {
                "waiting" => {
                    let body = if state.message.is_empty() {
                        "Claude necesita tu respuesta.".to_string()
                    } else {
                        state.message.clone()
                    };
                    notify(&app, &format!("Claude espera — {project}"), &body);
                }
                // Que terminó solo se avisa si no estás mirando la app.
                "done" if !focused => {
                    notify(&app, &format!("Claude terminó — {project}"), "Ya puedes revisar su respuesta.");
                }
                _ => {}
            }
            let _ = app.emit("claude-state", state);
        }
        std::thread::sleep(std::time::Duration::from_secs(1));
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn installs_and_removes_only_our_entries() {
        // Ajustes con un hook ajeno y otro campo que no deben tocarse.
        let mut settings: Map<String, Value> = serde_json::from_str(
            r#"{"permissions":{"allow":["Bash(npm test)"]},
                "hooks":{"Stop":[{"hooks":[{"type":"command","command":"echo ajeno"}]}]}}"#,
        )
        .unwrap();

        add_ours(&mut settings, "powershell -File \"C:/x/planner-hook.ps1\"").unwrap();
        let hooks = settings["hooks"].as_object().unwrap();
        assert_eq!(hooks["Stop"].as_array().unwrap().len(), 2);
        assert_eq!(hooks["Notification"].as_array().unwrap().len(), 1);

        // Instalar dos veces no duplica.
        add_ours(&mut settings, "powershell -File \"C:/x/planner-hook.ps1\"").unwrap();
        assert_eq!(settings["hooks"]["Stop"].as_array().unwrap().len(), 2);

        remove_ours(&mut settings);
        let hooks = settings["hooks"].as_object().unwrap();
        assert_eq!(hooks.len(), 1);
        assert_eq!(hooks["Stop"][0]["hooks"][0]["command"], "echo ajeno");
        assert!(settings.contains_key("permissions"));
    }

    #[test]
    fn removing_from_clean_settings_leaves_no_hooks_key() {
        let mut settings = Map::new();
        add_ours(&mut settings, "x planner-hook").unwrap();
        remove_ours(&mut settings);
        assert!(settings.is_empty());
    }

    #[test]
    fn reads_signals_from_claude_code() {
        let waiting = parse_signal(
            r#"{"session_id":"abc","cwd":"C:\\p\\app","hook_event_name":"Notification","message":"Claude needs your permission"}"#,
        )
        .unwrap();
        assert_eq!(waiting.state, "waiting");
        assert_eq!(waiting.session_id, "abc");
        assert_eq!(waiting.message, "Claude needs your permission");
        assert_eq!(waiting.pane, "");
        // Como lo escribe el script: con el panel de la app alrededor.
        let wrapped = parse_signal(
            r#"{"pane":"pane-1a2b-99","event":{"hook_event_name":"UserPromptSubmit","session_id":"abc"}}"#,
        )
        .unwrap();
        assert_eq!((wrapped.state, wrapped.pane.as_str(), wrapped.session_id.as_str()), ("working", "pane-1a2b-99", "abc"));
        let ended = parse_signal(r#"{"hook_event_name":"SessionEnd","session_id":"abc","reason":"prompt_input_exit"}"#).unwrap();
        assert_eq!((ended.state, ended.message.as_str()), ("ended", "prompt_input_exit"));
        assert_eq!(parse_signal(r#"{"hook_event_name":"Stop","session_id":"abc"}"#).unwrap().state, "done");
        let question = parse_signal(
            r#"{"hook_event_name":"PreToolUse","session_id":"abc","tool_name":"AskUserQuestion"}"#,
        )
        .unwrap();
        assert_eq!(question.state, "waiting");
        assert!(!question.message.is_empty());
        let asked = parse_signal(
            r#"{"hook_event_name":"PreToolUse","session_id":"abc","tool_input":{"questions":[{"question":"¿Uso SQLite?"}]}}"#,
        )
        .unwrap();
        assert_eq!(asked.message, "¿Uso SQLite?");
        let prompt = parse_signal(
            r#"{"hook_event_name":"UserPromptSubmit","session_id":"abc","prompt":"\n  arregla el login\ny las pruebas"}"#,
        )
        .unwrap();
        assert_eq!(prompt.message, "arregla el login");
        assert_eq!(
            parse_signal(r#"{"hook_event_name":"PostToolUse","session_id":"abc"}"#).unwrap().state,
            "working"
        );
        // El aviso de inactividad no es una pregunta: se ignora, con o sin el tipo declarado.
        assert!(parse_signal(
            r#"{"hook_event_name":"Notification","session_id":"abc","message":"Claude is waiting for your input","notification_type":"idle_prompt"}"#
        )
        .is_none());
        assert!(parse_signal(
            r#"{"hook_event_name":"Notification","session_id":"abc","message":"Claude is waiting for your input"}"#
        )
        .is_none());
        // Un permiso sí cuenta como espera.
        assert_eq!(
            parse_signal(
                r#"{"hook_event_name":"Notification","session_id":"abc","message":"Claude needs your permission to use Bash","notification_type":"permission_prompt"}"#
            )
            .unwrap()
            .state,
            "waiting"
        );
        assert!(parse_signal(r#"{"hook_event_name":"OtroEvento"}"#).is_none());
        assert!(parse_signal("no es json").is_none());
    }
}
