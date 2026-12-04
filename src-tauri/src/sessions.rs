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
/// Silencio máximo (horas) que se acepta como "Claude seguía trabajando". Más que eso
/// suele ser la PC suspendida, no trabajo.
const ACTIVITY_MAX_SILENCE_HOURS: i64 = 3;
/// Cuántos mensajes del usuario se guardan por rato, como resumen de lo que se pidió.
const ACTIVITY_MAX_PROMPTS: usize = 8;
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
    /// Lo que el usuario pidió durante ese rato (primeros mensajes, acortados).
    pub prompts: Vec<String>,
}

/// Tokens gastados, tal como los anota Claude Code en cada respuesta.
#[derive(Debug, Clone, Copy, Default, PartialEq, Serialize)]
pub struct TokenUsage {
    /// Lo que Claude leyó por primera vez (mensajes, archivos, resultados de comandos).
    pub input: u64,
    /// Lo que Claude escribió (respuestas, código, razonamiento).
    pub output: u64,
    /// Lo releído de la conversación anterior. Cuenta mucho menos que lo nuevo.
    pub cached: u64,
}

impl TokenUsage {
    fn add(&mut self, other: TokenUsage) {
        self.input += other.input;
        self.output += other.output;
        self.cached += other.cached;
    }

    /// Lee el campo `usage` de una respuesta. Los campos que falten cuentan como cero.
    fn from_value(usage: &Value) -> Option<TokenUsage> {
        let number = |key: &str| usage.get(key).and_then(Value::as_u64).unwrap_or(0);
        usage.is_object().then(|| TokenUsage {
            input: number("input_tokens") + number("cache_creation_input_tokens"),
            output: number("output_tokens"),
            cached: number("cache_read_input_tokens"),
        })
    }
}

/// Tokens gastados en un día (fecha local `AAAA-MM-DD`).
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct DayTokens {
    pub day: String,
    #[serde(flatten)]
    pub tokens: TokenUsage,
}

/// Sesión leída: sus datos generales, sus ratos de actividad y sus tokens por día.
#[derive(Debug, Clone)]
struct ParsedSession {
    info: SessionInfo,
    blocks: Vec<ActivityBlock>,
    tokens_by_day: Vec<DayTokens>,
}

/// Una línea de la sesión con hora. `prompt` trae el texto si es un mensaje escrito por el usuario.
struct Stamp {
    time: chrono::NaiveDateTime,
    prompt: Option<String>,
}

/// Agrupa las líneas de la sesión en ratos de trabajo.
///
/// Un hueco largo solo corta el rato si lo que sigue es un mensaje del usuario: eso
/// significa que se fue y volvió. Si lo que sigue es de Claude (por ejemplo, el resultado
/// de un comando que tardó 30 minutos), Claude estuvo trabajando y el rato continúa.
fn activity_blocks(session_id: &str, mut stamps: Vec<Stamp>) -> Vec<ActivityBlock> {
    stamps.sort_by_key(|s| s.time);
    let pause = chrono::Duration::minutes(ACTIVITY_GAP_MINUTES);
    let max_silence = chrono::Duration::hours(ACTIVITY_MAX_SILENCE_HOURS);
    let pad = chrono::Duration::minutes(ACTIVITY_PAD_MINUTES);

    let mut ranges: Vec<(chrono::NaiveDateTime, chrono::NaiveDateTime, Vec<String>)> = Vec::new();
    for stamp in stamps {
        let continues = ranges.last().is_some_and(|(_, end, _)| {
            let gap = stamp.time - *end;
            gap <= pause || (stamp.prompt.is_none() && gap <= max_silence)
        });
        if !continues {
            ranges.push((stamp.time, stamp.time, Vec::new()));
        }
        if let Some((_, end, prompts)) = ranges.last_mut() {
            *end = stamp.time;
            if let Some(prompt) = stamp.prompt {
                if prompts.len() < ACTIVITY_MAX_PROMPTS {
                    prompts.push(prompt);
                }
            }
        }
    }
    ranges
        .into_iter()
        .map(|(start, end, prompts)| ActivityBlock {
            session_id: session_id.to_string(),
            inicio: start.format(LOCAL_FORMAT).to_string(),
            fin: (end + pad).format(LOCAL_FORMAT).to_string(),
            prompts,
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
    /// Tokens gastados en toda la sesión, incluidos los de sus subagentes.
    pub tokens: TokenUsage,
    /// Modelo de la última respuesta (p. ej. `claude-opus-4-5`), si se conoce.
    pub model: Option<String>,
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
    id: Option<Value>,
    model: Option<Value>,
    usage: Option<Value>,
}

/// Tokens de las respuestas de un archivo de sesión, por mensaje. Claude Code escribe una línea
/// por cada trozo de una misma respuesta y todas repiten su gasto: por eso se guarda una sola
/// vez por id de mensaje (gana la última línea, que trae la cifra final).
#[derive(Default)]
struct TokenLedger {
    by_message: HashMap<String, (String, TokenUsage)>,
    without_id: usize,
}

impl TokenLedger {
    fn record(&mut self, message: &Message, day: &str) {
        let Some(tokens) = message.usage.as_ref().and_then(TokenUsage::from_value) else {
            return;
        };
        let id = match text_of(&message.id) {
            Some(id) => id.to_string(),
            None => {
                self.without_id += 1;
                format!("sin-id-{}", self.without_id)
            }
        };
        self.by_message.insert(id, (day.to_string(), tokens));
    }

    fn total(&self) -> TokenUsage {
        let mut total = TokenUsage::default();
        self.by_message.values().for_each(|(_, tokens)| total.add(*tokens));
        total
    }

    fn by_day(&self) -> Vec<DayTokens> {
        let mut days: std::collections::BTreeMap<&str, TokenUsage> = Default::default();
        for (day, tokens) in self.by_message.values() {
            days.entry(day.as_str()).or_default().add(*tokens);
        }
        days.into_iter()
            .map(|(day, tokens)| DayTokens { day: day.to_string(), tokens })
            .collect()
    }
}

/// Suma al libro los tokens de los subagentes de una sesión, que Claude Code guarda aparte en
/// `<carpeta>/<sessionId>/subagents/*.jsonl`. Si no existe esa carpeta, no hay nada que sumar.
fn record_subagents(session_file: &Path, ledger: &mut TokenLedger) {
    let Some(dir) = session_file.parent().zip(session_file.file_stem()).map(|(p, s)| p.join(s).join("subagents")) else {
        return;
    };
    let Ok(entries) = fs::read_dir(dir) else { return };
    for path in entries.flatten().map(|e| e.path()) {
        if !path.extension().is_some_and(|ext| ext == "jsonl") {
            continue;
        }
        let Ok(file) = fs::File::open(&path) else { continue };
        for bytes in BufReader::new(file).split(b'\n').map_while(Result::ok) {
            let Ok(entry) = serde_json::from_slice::<Line>(&bytes) else { continue };
            if text_of(&entry.kind) == Some("assistant") {
                if let Some(message) = &entry.message {
                    ledger.record(message, &local_day(&entry.timestamp));
                }
            }
        }
    }
}

/// Día local (`AAAA-MM-DD`) de una marca de tiempo en UTC; vacío si no se entiende.
fn local_day(timestamp: &Option<Value>) -> String {
    text_of(timestamp)
        .and_then(|ts| chrono::DateTime::parse_from_rfc3339(ts).ok())
        .map(|parsed| parsed.with_timezone(&chrono::Local).format("%Y-%m-%d").to_string())
        .unwrap_or_default()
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
    let mut times: Vec<Stamp> = Vec::new();
    let mut ledger = TokenLedger::default();
    let mut model: Option<String> = None;

    for line in BufReader::new(file).split(b'\n') {
        // Un error de lectura corta el archivo aquí, pero se conserva lo ya leído.
        let Ok(bytes) = line else { break };
        // Líneas con JSON inválido o forma inesperada se ignoran.
        let Ok(entry) = serde_json::from_slice::<Line>(&bytes) else {
            continue;
        };

        // Posición de esta línea en `times`, por si resulta ser un mensaje del usuario.
        let mut stamp_index: Option<usize> = None;
        if let Some(ts) = text_of(&entry.timestamp) {
            // Las horas vienen en UTC; se pasan a hora local para agruparlas por día.
            if let Ok(parsed) = chrono::DateTime::parse_from_rfc3339(ts) {
                stamp_index = Some(times.len());
                times.push(Stamp {
                    time: parsed.with_timezone(&chrono::Local).naive_local(),
                    prompt: None,
                });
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

        // Los tokens cuentan aunque la respuesta sea de un subagente: también se gastan.
        if text_of(&entry.kind) == Some("assistant") {
            if let Some(message) = &entry.message {
                ledger.record(message, &local_day(&entry.timestamp));
            }
        }
        if is_true(&entry.is_sidechain) {
            continue; // mensajes de subagentes
        }
        // Modelo de la conversación principal; los avisos internos traen nombres entre "<>".
        if let Some(name) = entry.message.as_ref().and_then(|m| text_of(&m.model)) {
            if !name.starts_with('<') {
                model = Some(name.to_string());
            }
        }
        match text_of(&entry.kind) {
            Some("assistant") => message_count += 1,
            Some("user") if entry.tool_use_result.is_none() && !is_true(&entry.is_meta) => {
                let Some(text) = entry.message.as_ref().and_then(user_text) else {
                    continue;
                };
                message_count += 1;
                // Los mensajes que empiezan con "<" son comandos o avisos internos, no texto del usuario.
                if text.trim_start().starts_with('<') {
                    continue;
                }
                let short = shorten(&text);
                if let Some(index) = stamp_index {
                    times[index].prompt = Some(short.clone());
                }
                if first_message.is_none() {
                    first_message = Some(short);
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
    record_subagents(path, &mut ledger);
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
        tokens: ledger.total(),
        model,
    };
    Some(ParsedSession {
        info,
        blocks,
        tokens_by_day: ledger.by_day(),
    })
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

/// Tokens gastados con Claude Code en el proyecto, por día, entre dos fechas `AAAA-MM-DD`
/// (ambas incluidas). Solo salen los días con gasto.
pub fn tokens_in_range(project_path: &str, from: &str, to: &str) -> Vec<DayTokens> {
    let mut days: std::collections::BTreeMap<String, TokenUsage> = Default::default();
    for parsed in session_dirs(project_path).iter().flat_map(|dir| sessions_in(dir)) {
        for entry in parsed.tokens_by_day {
            if entry.day.as_str() >= from && entry.day.as_str() <= to {
                days.entry(entry.day).or_default().add(entry.tokens);
            }
        }
    }
    days.into_iter().map(|(day, tokens)| DayTokens { day, tokens }).collect()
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
    fn counts_tokens_once_per_message_and_keeps_the_model() {
        let path = write_session(
            "ddd.jsonl",
            &[
                r#"{"type":"user","message":{"content":"hola"},"timestamp":"2026-12-03T18:00:00Z"}"#,
                // La misma respuesta en dos líneas (dos trozos): su gasto se cuenta una vez, con la cifra final.
                r#"{"type":"assistant","timestamp":"2026-12-03T18:00:05Z","message":{"id":"msg_1","model":"claude-opus-4-5","usage":{"input_tokens":10,"cache_creation_input_tokens":90,"cache_read_input_tokens":1000,"output_tokens":5}}}"#,
                r#"{"type":"assistant","timestamp":"2026-12-03T18:00:06Z","message":{"id":"msg_1","model":"claude-opus-4-5","usage":{"input_tokens":10,"cache_creation_input_tokens":90,"cache_read_input_tokens":1000,"output_tokens":40}}}"#,
                // Un subagente también gasta, aunque no cuente como mensaje ni cambie el modelo.
                r#"{"type":"assistant","isSidechain":true,"timestamp":"2026-12-03T18:01:00Z","message":{"id":"msg_2","model":"claude-haiku-4-5","usage":{"input_tokens":200,"output_tokens":20}}}"#,
                // Aviso interno: su "modelo" no es un modelo.
                r#"{"type":"assistant","timestamp":"2026-12-03T18:02:00Z","message":{"id":"msg_3","model":"<synthetic>","usage":{"input_tokens":0,"output_tokens":0}}}"#,
                // Respuesta sin datos de gasto, o con el campo en otra forma: no rompe nada.
                r#"{"type":"assistant","timestamp":"2026-12-03T18:03:00Z","message":{"id":"msg_4","usage":"raro"}}"#,
            ],
        );
        let parsed = parse_session(&path).unwrap();
        assert_eq!(parsed.info.tokens, TokenUsage { input: 300, output: 60, cached: 1000 });
        assert_eq!(parsed.info.model.as_deref(), Some("claude-opus-4-5"));
        assert_eq!(parsed.info.message_count, 5); // el usuario y cuatro líneas de respuesta propias
        let total: u64 = parsed.tokens_by_day.iter().map(|d| d.tokens.input + d.tokens.output).sum();
        assert_eq!(total, 360);
        assert!(parsed.tokens_by_day.iter().all(|d| d.day.len() == 10));
    }

    #[test]
    fn adds_the_tokens_of_subagents_kept_in_their_own_files() {
        let path = write_session(
            "eee.jsonl",
            &[r#"{"type":"assistant","timestamp":"2026-12-03T18:00:00Z","message":{"id":"msg_1","usage":{"input_tokens":1,"output_tokens":2}}}"#],
        );
        let subagents = path.with_extension("").join("subagents");
        fs::create_dir_all(&subagents).unwrap();
        fs::write(
            subagents.join("agent-1.jsonl"),
            r#"{"type":"assistant","timestamp":"2026-12-03T18:00:30Z","message":{"id":"msg_9","usage":{"input_tokens":100,"output_tokens":50}}}"#,
        )
        .unwrap();
        fs::write(subagents.join("notas.txt"), "no es una sesión").unwrap();
        assert_eq!(
            parse_session(&path).unwrap().info.tokens,
            TokenUsage { input: 101, output: 52, cached: 0 }
        );
    }

    /// Prueba manual contra las sesiones reales de una carpeta:
    /// `$env:BRAKT_PROJECT="C:\ruta"; cargo test real_tokens -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn real_tokens() {
        let project = std::env::var("BRAKT_PROJECT").expect("define BRAKT_PROJECT");
        let started = std::time::Instant::now();
        for s in list_sessions(project.clone()) {
            println!(
                "{} | {:?} | {} mensajes | leído {} escrito {} caché {}",
                &s.session_id[..8], s.model, s.message_count, s.tokens.input, s.tokens.output, s.tokens.cached
            );
        }
        println!("lectura: {:?}", started.elapsed());
        for d in tokens_in_range(&project, "2000-01-01", "2999-12-31") {
            println!("{} | leído {} escrito {} caché {}", d.day, d.tokens.input, d.tokens.output, d.tokens.cached);
        }
    }

    /// Línea de Claude (sin texto del usuario) a cierta hora.
    fn claude_at(text: &str) -> Stamp {
        Stamp {
            time: chrono::NaiveDateTime::parse_from_str(text, LOCAL_FORMAT).unwrap(),
            prompt: None,
        }
    }

    /// Mensaje escrito por el usuario a cierta hora.
    fn user_at(text: &str, prompt: &str) -> Stamp {
        Stamp {
            prompt: Some(prompt.to_string()),
            ..claude_at(text)
        }
    }

    #[test]
    fn user_pause_splits_blocks() {
        // Trabajo de 9:00 a 9:15, el usuario se va 45 minutos y vuelve a escribir a las 10:00
        // (las líneas van desordenadas a propósito).
        let blocks = activity_blocks(
            "s1",
            vec![
                claude_at("2026-12-03T10:05:00"),
                user_at("2026-12-03T09:00:00", "arregla el login"),
                claude_at("2026-12-03T09:08:00"),
                claude_at("2026-12-03T09:15:00"),
                user_at("2026-12-03T10:00:00", "ahora el registro"),
            ],
        );
        assert_eq!(blocks.len(), 2);
        assert_eq!(blocks[0].inicio, "2026-12-03T09:00:00");
        assert_eq!(blocks[0].fin, "2026-12-03T09:16:00"); // última línea + 1 minuto
        assert_eq!(blocks[0].prompts, vec!["arregla el login"]);
        assert_eq!(blocks[1].inicio, "2026-12-03T10:00:00");
        assert_eq!(blocks[1].prompts, vec!["ahora el registro"]);
        assert!(activity_blocks("s1", Vec::new()).is_empty());
    }

    #[test]
    fn long_running_work_by_claude_stays_in_one_block() {
        // Claude lanza un comando a las 9:02 y el resultado llega 40 minutos después:
        // no hubo pausa del usuario, así que todo es un solo rato.
        let blocks = activity_blocks(
            "s1",
            vec![
                user_at("2026-12-03T09:00:00", "corre todas las pruebas"),
                claude_at("2026-12-03T09:02:00"),
                claude_at("2026-12-03T09:42:00"),
                claude_at("2026-12-03T09:45:00"),
            ],
        );
        assert_eq!(blocks.len(), 1);
        assert_eq!(blocks[0].fin, "2026-12-03T09:46:00");

        // Un silencio de 8 horas (PC suspendida) sí corta, aunque lo siguiente sea de Claude.
        let overnight = activity_blocks(
            "s1",
            vec![claude_at("2026-12-03T01:00:00"), claude_at("2026-12-03T09:00:00")],
        );
        assert_eq!(overnight.len(), 2);
    }
}