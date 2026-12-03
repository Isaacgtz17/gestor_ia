//! Lectura de las sesiones de Claude Code de un proyecto:
//! `%USERPROFILE%\.claude\projects\<ruta-codificada>\<session-id>.jsonl`.
//!
//! Solo lectura: nunca se escribe en `~/.claude`. El formato JSONL es interno de
//! Claude Code y puede cambiar, así que el lector ignora líneas y campos que no entiende.

use crate::claude_projects::{claude_projects_dir, encode_path};
use serde::de::IgnoredAny;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashMap;
use std::fs;
use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};
use std::sync::{LazyLock, Mutex};
use std::time::SystemTime;

/// Largo máximo del título tomado del primer mensaje.
const TITLE_MAX_CHARS: usize = 100;

/// Pausa máxima (minutos) entre dos mensajes para considerarlos parte del mismo rato de trabajo.
const ACTIVITY_GAP_MINUTES: i64 = 10;
/// Minutos que se suman al final de cada rato (leer la última respuesta también es trabajo).
const ACTIVITY_PAD_MINUTES: i64 = 1;
const LOCAL_FORMAT: &str = "%Y-%m-%dT%H:%M:%S";

/// Rato de trabajo continuo en una sesión, deducido de las horas de sus mensajes.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ActivityBlock {
    pub session_id: String,
    /// Fecha y hora local: AAAA-MM-DDTHH:MM:SS
    pub inicio: String,
    pub fin: String,
}

/// Sesión leída: sus datos generales y sus ratos de actividad.
#[derive(Debug, Clone)]
struct ParsedSession {
    info: SessionInfo,
    blocks: Vec<ActivityBlock>,
}

/// Agrupa las horas de los mensajes en ratos de trabajo: un hueco mayor a
/// ACTIVITY_GAP_MINUTES cierra el rato actual y empieza otro.
fn activity_blocks(session_id: &str, mut times: Vec<chrono::NaiveDateTime>) -> Vec<ActivityBlock> {
    times.sort();
    let gap = chrono::Duration::minutes(ACTIVITY_GAP_MINUTES);
    let pad = chrono::Duration::minutes(ACTIVITY_PAD_MINUTES);
    let mut ranges: Vec<(chrono::NaiveDateTime, chrono::NaiveDateTime)> = Vec::new();
    for time in times {
        match ranges.last_mut() {
            Some((_, end)) if time - *end <= gap => *end = time,
            _ => ranges.push((time, time)),
        }
    }
    ranges
        .into_iter()
        .map(|(start, end)| ActivityBlock {
            session_id: session_id.to_string(),
            inicio: start.format(LOCAL_FORMAT).to_string(),
            fin: (end + pad).format(LOCAL_FORMAT).to_string(),
        })
        .collect()
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionInfo {
    pub session_id: String,
    /// Título dado por Claude Code, resumen, o primer mensaje del usuario.
    pub title: String,
    /// Fecha ISO de la última línea con marca de tiempo (o la del archivo).
    pub last_activity: Option<String>,
    pub message_count: u32,
    pub git_branch: Option<String>,
}

/// Solo los campos que interesan de cada línea. Todo se lee como valor genérico
/// para que un cambio de tipo en un campo no invalide la línea entera.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Line {
    #[serde(rename = "type")]
    kind: Option<Value>,
    timestamp: Option<Value>,
    git_branch: Option<Value>,
    is_meta: Option<Value>,
    is_sidechain: Option<Value>,
    ai_title: Option<Value>,
    custom_title: Option<Value>,
    summary: Option<Value>,
    /// Presente en las líneas "user" que en realidad son resultados de herramientas.
    tool_use_result: Option<IgnoredAny>,
    message: Option<Message>,
}

#[derive(Deserialize)]
struct Message {
    content: Option<Value>,
}

fn text_of(value: &Option<Value>) -> Option<&str> {
    value.as_ref()?.as_str().filter(|s| !s.trim().is_empty())
}

fn is_true(value: &Option<Value>) -> bool {
    value.as_ref().and_then(Value::as_bool).unwrap_or(false)
}

/// Texto escrito por el usuario en un mensaje (el contenido puede ser texto o una lista de bloques).
fn user_text(message: &Message) -> Option<String> {
    match message.content.as_ref()? {
        Value::String(text) => Some(text.clone()),
        Value::Array(blocks) => blocks.iter().find_map(|block| {
            (block.get("type")?.as_str()? == "text")
                .then(|| block.get("text")?.as_str().map(str::to_string))
                .flatten()
        }),
        _ => None,
    }
}

fn shorten(text: &str) -> String {
    let single_line = text.split_whitespace().collect::<Vec<_>>().join(" ");
    if single_line.chars().count() <= TITLE_MAX_CHARS {
        return single_line;
    }
    let cut: String = single_line.chars().take(TITLE_MAX_CHARS).collect();
    format!("{cut}…")
}

fn parse_session(path: &Path) -> Option<ParsedSession> {
    let session_id = path.file_stem()?.to_string_lossy().to_string();
    let file = fs::File::open(path).ok()?;

    let mut custom_title: Option<String> = None;
    let mut ai_title: Option<String> = None;
    let mut summary: Option<String> = None;
    let mut first_message: Option<String> = None;
    let mut last_activity: Option<String> = None;
    let mut git_branch: Option<String> = None;
    let mut message_count = 0u32;
    let mut times: Vec<chrono::NaiveDateTime> = Vec::new();

    for line in BufReader::new(file).split(b'\n') {
        // Un error de lectura corta el archivo aquí, pero se conserva lo ya leído.
        let Ok(bytes) = line else { break };
        // Líneas con JSON inválido o forma inesperada se ignoran.
        let Ok(entry) = serde_json::from_slice::<Line>(&bytes) else {
            continue;
        };

        if let Some(ts) = text_of(&entry.timestamp) {
            // Las horas vienen en UTC; se pasan a hora local para agruparlas por día.
            if let Ok(parsed) = chrono::DateTime::parse_from_rfc3339(ts) {
                times.push(parsed.with_timezone(&chrono::Local).naive_local());
            }
            if last_activity.as_deref().is_none_or(|prev| ts > prev) {
                last_activity = Some(ts.to_string());
            }
        }
        if let Some(branch) = text_of(&entry.git_branch) {
            git_branch = Some(branch.to_string());
        }
        // Los títulos pueden repetirse: gana el último.
        if let Some(title) = text_of(&entry.custom_title) {
            custom_title = Some(title.to_string());
        }
        if let Some(title) = text_of(&entry.ai_title) {
            ai_title = Some(title.to_string());
        }
        if let Some(text) = text_of(&entry.summary) {
            summary = Some(text.to_string());
        }

        if is_true(&entry.is_sidechain) {
            continue; // mensajes de subagentes
        }
        match text_of(&entry.kind) {
            Some("assistant") => message_count += 1,
            Some("user") if entry.tool_use_result.is_none() && !is_true(&entry.is_meta) => {
                let Some(text) = entry.message.as_ref().and_then(user_text) else {
                    continue;
                };
                message_count += 1;
                // Los mensajes que empiezan con "<" son comandos o avisos internos, no texto del usuario.
                if first_message.is_none() && !text.trim_start().starts_with('<') {
                    first_message = Some(shorten(&text));
                }
            }
            _ => {}
        }
    }

    if message_count == 0 {
        return None; // archivo sin conversación
    }
    if last_activity.is_none() {
        last_activity = fs::metadata(path)
            .and_then(|m| m.modified())
            .ok()
            .map(|t| chrono::DateTime::<chrono::Utc>::from(t).to_rfc3339());
    }
    let blocks = activity_blocks(&session_id, times);
    let info = SessionInfo {
        session_id,
        title: custom_title
            .or(ai_title)
            .or(summary)
            .or(first_message)
            .unwrap_or_default(),
        last_activity,
        message_count,
        git_branch,
    };
    Some(ParsedSession { info, blocks })
}

type CacheKey = (SystemTime, u64);

/// Resultado por archivo, válido mientras no cambien su fecha y tamaño.
/// Evita releer sesiones de varios MB cada vez que se abre la pestaña.
static CACHE: LazyLock<Mutex<HashMap<PathBuf, (CacheKey, Option<ParsedSession>)>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));

fn cached_session(path: &Path) -> Option<ParsedSession> {
    let meta = fs::metadata(path).ok()?;
    let key = (meta.modified().ok()?, meta.len());
    if let Ok(cache) = CACHE.lock() {
        if let Some((cached_key, info)) = cache.get(path) {
            if *cached_key == key {
                return info.clone();
            }
        }
    }
    let info = parse_session(path);
    if let Ok(mut cache) = CACHE.lock() {
        cache.insert(path.to_path_buf(), (key, info.clone()));
    }
    info
}

/// Carpetas de `~/.claude/projects` que corresponden al proyecto. Puede haber más de
/// una si la ruta se usó con distinta combinación de mayúsculas.
fn session_dirs(project_path: &str) -> Vec<PathBuf> {
    let encoded = encode_path(project_path.trim_end_matches(['\\', '/']));
    let Some(root) = claude_projects_dir() else {
        return Vec::new();
    };
    let Ok(entries) = fs::read_dir(root) else {
        return Vec::new();
    };
    entries
        .flatten()
        .filter(|e| e.file_name().to_string_lossy().eq_ignore_ascii_case(&encoded))
        .map(|e| e.path())
        .filter(|p| p.is_dir())
        .collect()
}

fn sessions_in(dir: &Path) -> Vec<ParsedSession> {
    let Ok(entries) = fs::read_dir(dir) else {
        return Vec::new();
    };
    entries
        .flatten()
        .map(|e| e.path())
        .filter(|p| p.is_file() && p.extension().is_some_and(|ext| ext == "jsonl"))
        .filter_map(|p| cached_session(&p))
        .collect()
}

/// Sesiones de Claude Code del proyecto, de la más reciente a la más antigua.
#[tauri::command]
pub fn list_sessions(project_path: String) -> Vec<SessionInfo> {
    let mut sessions: Vec<SessionInfo> = session_dirs(&project_path)
        .iter()
        .flat_map(|dir| sessions_in(dir))
        .map(|parsed| parsed.info)
        .collect();
    sessions.sort_by(|a, b| b.last_activity.cmp(&a.last_activity));
    sessions.dedup_by(|a, b| a.session_id == b.session_id);
    sessions
}

/// Ratos de trabajo con Claude Code en el proyecto cuyo inicio cae entre dos
/// fechas `AAAA-MM-DD` (ambas incluidas), en orden cronológico.
pub fn activity_in_range(project_path: &str, from: &str, to: &str) -> Vec<ActivityBlock> {
    let mut blocks: Vec<ActivityBlock> = session_dirs(project_path)
        .iter()
        .flat_map(|dir| sessions_in(dir))
        .flat_map(|parsed| parsed.blocks)
        .filter(|block| {
            let day = block.inicio.get(..10).unwrap_or("");
            day >= from && day <= to
        })
        .collect();
    blocks.sort_by(|a, b| a.inicio.cmp(&b.inicio));
    blocks
}

/// Tiempo automático: ratos de trabajo deducidos de las sesiones de Claude Code.
#[tauri::command]
pub fn session_activity(project_path: String, from: String, to: String) -> Vec<ActivityBlock> {
    activity_in_range(&project_path, &from, &to)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn write_session(name: &str, lines: &[&str]) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("planner-sessions-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join(name);
        fs::write(&path, lines.join("\n")).unwrap();
        path
    }

    #[test]
    fn reads_title_count_branch_and_activity() {
        let path = write_session(
            "aaa.jsonl",
            &[
                r#"{"type":"user","isMeta":true,"message":{"content":"<local-command-caveat>x</local-command-caveat>"},"timestamp":"2026-12-03T10:00:00Z"}"#,
                r#"{"type":"user","message":{"content":[{"type":"text","text":"Arregla el   login\ncon Google"}]},"gitBranch":"main","timestamp":"2026-12-03T10:01:00Z"}"#,
                r#"{"type":"assistant","message":{"content":[{"type":"text","text":"Listo"}]},"timestamp":"2026-12-03T10:02:00Z"}"#,
                r#"{"type":"user","toolUseResult":{"ok":true},"message":{"content":[{"type":"tool_result"}]},"timestamp":"2026-12-03T10:03:00Z"}"#,
                "esto no es json",
                r#"{"type":"algo-nuevo","campoRaro":[1,2,3]}"#,
                r#"{"type":"user","timestamp":12345,"message":{"content":"segundo mensaje"}}"#,
            ],
        );
        let info = parse_session(&path).unwrap().info;
        assert_eq!(info.session_id, "aaa");
        assert_eq!(info.title, "Arregla el login con Google");
        // 2 del usuario + 1 del asistente; ni el meta ni el resultado de herramienta cuentan.
        assert_eq!(info.message_count, 3);
        assert_eq!(info.git_branch.as_deref(), Some("main"));
        assert_eq!(info.last_activity.as_deref(), Some("2026-12-03T10:03:00Z"));
    }

    #[test]
    fn ai_title_wins_over_first_message_and_empty_sessions_are_skipped() {
        let titled = write_session(
            "bbb.jsonl",
            &[
                r#"{"type":"user","message":{"content":"hola"}}"#,
                r#"{"type":"ai-title","aiTitle":"Primer título"}"#,
                r#"{"type":"ai-title","aiTitle":"Título final"}"#,
            ],
        );
        assert_eq!(parse_session(&titled).unwrap().info.title, "Título final");

        let empty = write_session("ccc.jsonl", &[r#"{"type":"mode","mode":"x"}"#]);
        assert!(parse_session(&empty).is_none());
    }
    #[test]
    fn groups_messages_into_work_blocks() {
        let at = |text: &str| chrono::NaiveDateTime::parse_from_str(text, LOCAL_FORMAT).unwrap();
        // Tres mensajes seguidos, una pausa de 40 minutos y dos mensajes más (desordenados a propósito).
        let blocks = activity_blocks(
            "s1",
            vec![
                at("2026-12-03T10:05:00"),
                at("2026-12-03T09:00:00"),
                at("2026-12-03T09:08:00"),
                at("2026-12-03T09:15:00"),
                at("2026-12-03T10:00:00"),
            ],
        );
        assert_eq!(blocks.len(), 2);
        assert_eq!(blocks[0].inicio, "2026-12-03T09:00:00");
        assert_eq!(blocks[0].fin, "2026-12-03T09:16:00"); // último mensaje + 1 minuto
        assert_eq!(blocks[1].inicio, "2026-12-03T10:00:00");
        assert_eq!(blocks[1].fin, "2026-12-03T10:06:00");
        assert!(activity_blocks("s1", Vec::new()).is_empty());
    }
}