//! Reportes diarios y semanales.
//!
//! Cada reporte se arma con datos que ya existen en disco: tareas, tiempo, commits de
//! Git, sesiones de Claude Code y documentos modificados. Con eso se escribe un reporte
//! con plantilla (sin gastar tokens). De forma opcional, un resumen redactado por IA con
//! `claude -p`, llamado en modo mínimo (sin plugins, hooks, MCP ni herramientas) para
//! que cueste lo menos posible.

use crate::config::{app_dir, load_config, write_atomic, AppConfig};
use crate::conversations::read_conversations;
use crate::project::planner_dir;
use crate::pty::find_in_path;
use crate::sessions::{activity_in_range, list_sessions, ActivityBlock};
use crate::tasks::{read_tasks, tasks_dir};
use crate::time::read_range;
use chrono::{Datelike, Duration, NaiveDate, NaiveDateTime, NaiveTime, Weekday};
use serde::Serialize;
use std::collections::HashSet;
use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::Mutex;
use std::time::Instant;
use tauri::{AppHandle, Emitter};

const TIMESTAMP_FORMAT: &str = "%Y-%m-%dT%H:%M:%S";
/// Tiempo máximo de espera a `claude -p`.
const AI_TIMEOUT_SECS: u64 = 120;
/// Tamaño máximo del borrador que se envía a la IA (lo que sobre se recorta).
const AI_MAX_INPUT_CHARS: usize = 12_000;
/// Días hacia atrás en los que se generan reportes que no se hicieron (PC apagada).
const CATCH_UP_DAYS: i64 = 7;
const MAX_COMMITS: usize = 50;
const DOC_FOLDERS: [&str; 4] = ["notas", "ideas", "diagramas", "pizarron"];

const AI_SYSTEM_PROMPT: &str = "Eres un asistente que redacta reportes de trabajo en español \
profesional y conciso. Con los datos que recibes escribe cuatro secciones con encabezado de \
nivel 3 de Markdown: Qué se hizo, Avances por proyecto, Bloqueos, Siguiente paso. No inventes \
nada que no esté en los datos; si no hay bloqueos, dilo. Máximo 250 palabras. Responde solo \
con el reporte.";

/// Evita que el programador y el botón manual generen el mismo reporte a la vez.
static GENERATE_LOCK: Mutex<()> = Mutex::new(());

#[cfg(windows)]
fn hide_console(command: &mut Command) {
    use std::os::windows::process::CommandExt;
    // CREATE_NO_WINDOW: que no parpadee una consola al lanzar git o claude.
    command.creation_flags(0x0800_0000);
}

#[cfg(not(windows))]
fn hide_console(_command: &mut Command) {}

// ---- Periodo del reporte ----

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Kind {
    Daily,
    Weekly,
}

impl Kind {
    fn parse(text: &str) -> Result<Self, String> {
        match text {
            "diario" => Ok(Kind::Daily),
            "semanal" => Ok(Kind::Weekly),
            other => Err(format!("Tipo de reporte desconocido: {other}")),
        }
    }

    fn folder(self) -> &'static str {
        match self {
            Kind::Daily => "diario",
            Kind::Weekly => "semanal",
        }
    }
}

struct Period {
    kind: Kind,
    from: NaiveDate,
    to: NaiveDate,
}

impl Period {
    /// Periodo que contiene la fecha dada: ese día, o su semana de lunes a domingo.
    fn containing(kind: Kind, date: NaiveDate) -> Self {
        match kind {
            Kind::Daily => Period {
                kind,
                from: date,
                to: date,
            },
            Kind::Weekly => {
                let monday = date - Duration::days(date.weekday().num_days_from_monday() as i64);
                Period {
                    kind,
                    from: monday,
                    to: monday + Duration::days(6),
                }
            }
        }
    }

    /// Nombre del archivo: `YYYY-MM-DD.md` o `YYYY-Www.md` (semana ISO).
    fn file_name(&self) -> String {
        match self.kind {
            Kind::Daily => format!("{}.md", self.from),
            Kind::Weekly => {
                let week = self.from.iso_week();
                format!("{}-W{:02}.md", week.year(), week.week())
            }
        }
    }

    fn title(&self) -> String {
        match self.kind {
            Kind::Daily => format!(
                "# Reporte diario — {} ({})",
                self.from,
                weekday_name(self.from.weekday())
            ),
            Kind::Weekly => format!(
                "# Reporte semanal — {} ({} a {})",
                self.file_name().trim_end_matches(".md"),
                self.from,
                self.to
            ),
        }
    }

    fn contains(&self, date_text: &str) -> bool {
        let from = self.from.to_string();
        let to = self.to.to_string();
        date_text
            .get(..10)
            .is_some_and(|day| day >= from.as_str() && day <= to.as_str())
    }
}

fn weekday_name(day: Weekday) -> &'static str {
    match day {
        Weekday::Mon => "lunes",
        Weekday::Tue => "martes",
        Weekday::Wed => "miércoles",
        Weekday::Thu => "jueves",
        Weekday::Fri => "viernes",
        Weekday::Sat => "sábado",
        Weekday::Sun => "domingo",
    }
}

/// Día de la semana a partir de su nombre en la configuración ("mon", "friday"…).
fn parse_weekday(text: &str) -> Option<Weekday> {
    match text.to_lowercase().get(..3)? {
        "mon" => Some(Weekday::Mon),
        "tue" => Some(Weekday::Tue),
        "wed" => Some(Weekday::Wed),
        "thu" => Some(Weekday::Thu),
        "fri" => Some(Weekday::Fri),
        "sat" => Some(Weekday::Sat),
        "sun" => Some(Weekday::Sun),
        _ => None,
    }
}

// ---- Recolección de datos ----

/// Lo que pasó en un proyecto durante el periodo.
#[derive(Default)]
struct ProjectActivity {
    name: String,
    created: Vec<String>,
    completed: Vec<String>,
    updated: Vec<String>,
    in_progress: Vec<String>,
    blocked: Vec<String>,
    commits: Vec<String>,
    /// Ratos de trabajo con Claude: (texto de la línea, pedidos del usuario).
    work: Vec<(String, Vec<String>)>,
    auto_minutes: i64,
    manual_minutes: i64,
    docs: Vec<String>,
}

impl ProjectActivity {
    fn has_activity(&self) -> bool {
        !(self.created.is_empty()
            && self.completed.is_empty()
            && self.updated.is_empty()
            && self.commits.is_empty()
            && self.work.is_empty()
            && self.docs.is_empty()
            && self.manual_minutes == 0)
    }
}

fn parse_local(text: &str) -> Option<NaiveDateTime> {
    NaiveDateTime::parse_from_str(text, TIMESTAMP_FORMAT).ok()
}

/// Minutos cubiertos por un conjunto de intervalos, sin contar dos veces los que se enciman.
fn union_minutes(mut ranges: Vec<(NaiveDateTime, NaiveDateTime)>) -> i64 {
    ranges.sort();
    let mut total = Duration::zero();
    let mut covered_until: Option<NaiveDateTime> = None;
    for (start, end) in ranges {
        let from = covered_until.map_or(start, |covered| covered.max(start));
        if end > from {
            total += end - from;
            covered_until = Some(end);
        }
    }
    total.num_minutes()
}

fn format_minutes(minutes: i64) -> String {
    if minutes >= 60 {
        format!("{}h {:02}m", minutes / 60, minutes % 60)
    } else {
        format!("{minutes}m")
    }
}

/// Fecha local (`YYYY-MM-DD`) de la última modificación de un archivo.
fn modified_day(path: &Path) -> Option<String> {
    let modified = fs::metadata(path).and_then(|m| m.modified()).ok()?;
    Some(
        chrono::DateTime::<chrono::Local>::from(modified)
            .format("%Y-%m-%d")
            .to_string(),
    )
}

/// Commits del periodo hechos por el usuario configurado en git. Vacío si no es un repositorio.
fn git_commits(project_path: &str, period: &Period) -> Vec<String> {
    let run = |args: &[&str]| -> Option<String> {
        let mut command = Command::new("git");
        command.arg("-C").arg(project_path).args(args);
        hide_console(&mut command);
        let output = command.output().ok()?;
        output
            .status
            .success()
            .then(|| String::from_utf8_lossy(&output.stdout).to_string())
    };

    let since = format!("--since={}T00:00:00", period.from);
    let until = format!("--until={}T23:59:59", period.to);
    let mut args = vec![
        "log",
        since.as_str(),
        until.as_str(),
        "--no-merges",
        "--pretty=format:%h %s",
    ];
    let author = run(&["config", "user.email"])
        .map(|email| email.trim().to_string())
        .filter(|email| !email.is_empty())
        .map(|email| format!("--author={email}"));
    if let Some(author) = &author {
        args.push(author.as_str());
    }
    run(&args)
        .unwrap_or_default()
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty())
        .take(MAX_COMMITS)
        .map(str::to_string)
        .collect()
}

fn collect_project(project_path: &str, name: &str, period: &Period) -> ProjectActivity {
    let mut activity = ProjectActivity {
        name: name.to_string(),
        ..Default::default()
    };
    let from = period.from.to_string();
    let to = period.to.to_string();
    let planner = planner_dir(project_path);

    // Tareas.
    let tasks_path = tasks_dir(project_path);
    for task in read_tasks(&tasks_path).tasks {
        let label = format!("{} {}", task.meta.id, task.meta.titulo);
        let created = task.meta.creada.as_deref().is_some_and(|d| period.contains(d));
        let completed = task
            .meta
            .completada
            .as_deref()
            .is_some_and(|d| period.contains(d));
        if completed {
            activity.completed.push(label.clone());
        }
        if created {
            activity.created.push(label.clone());
        }
        if !created && !completed {
            let touched = modified_day(&tasks_path.join(&task.archivo))
                .is_some_and(|day| period.contains(&day));
            if touched {
                activity.updated.push(format!("{label} ({})", task.meta.estado));
            }
        }
        match task.meta.estado.as_str() {
            "en_curso" => activity.in_progress.push(label),
            "bloqueada" => activity.blocked.push(label),
            _ => {}
        }
    }

    // Tiempo manual o de cronómetro.
    activity.manual_minutes = read_range(project_path, &from, &to)
        .iter()
        .filter_map(|r| Some((parse_local(&r.entry.inicio)?, parse_local(&r.entry.fin)?)))
        .map(|(start, end)| (end - start).num_minutes().max(0))
        .sum();

    // Trabajo con Claude Code (tiempo automático).
    let blocks: Vec<ActivityBlock> = activity_in_range(project_path, &from, &to);
    if !blocks.is_empty() {
        let sessions = list_sessions(project_path.to_string());
        let metas = read_conversations(project_path);
        let title_of = |session_id: &str| -> String {
            metas
                .iter()
                .find(|m| m.session_id == session_id)
                .map(|m| m.nombre.clone())
                .filter(|n| !n.is_empty())
                .or_else(|| {
                    sessions
                        .iter()
                        .find(|s| s.session_id == session_id)
                        .map(|s| s.title.clone())
                })
                .filter(|t| !t.is_empty())
                .unwrap_or_else(|| "(sesión sin título)".into())
        };
        let mut ranges = Vec::new();
        for block in &blocks {
            let (Some(start), Some(end)) = (parse_local(&block.inicio), parse_local(&block.fin)) else {
                continue;
            };
            ranges.push((start, end));
            let day = match period.kind {
                Kind::Weekly => format!("{} ", &block.inicio[..10]),
                Kind::Daily => String::new(),
            };
            let line = format!(
                "{day}{}–{} ({}) {}",
                &block.inicio[11..16],
                &block.fin[11..16],
                format_minutes((end - start).num_minutes()),
                title_of(&block.session_id)
            );
            activity.work.push((line, block.prompts.clone()));
        }
        activity.auto_minutes = union_minutes(ranges);
    }

    activity.commits = git_commits(project_path, period);

    // Notas, ideas, diagramas y pizarrones tocados en el periodo.
    for folder in DOC_FOLDERS {
        let Ok(entries) = fs::read_dir(planner.join(folder)) else {
            continue;
        };
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().to_string();
            if name.starts_with('.') || !entry.path().is_file() {
                continue;
            }
            if modified_day(&entry.path()).is_some_and(|day| period.contains(&day)) {
                activity.docs.push(format!("{folder}/{name}"));
            }
        }
    }
    activity.docs.sort();
    activity
}

// ---- Redacción con plantilla ----

fn push_list(out: &mut String, title: &str, items: &[String]) {
    if items.is_empty() {
        return;
    }
    out.push_str(&format!("**{title}**\n\n"));
    for item in items {
        out.push_str(&format!("- {item}\n"));
    }
    out.push('\n');
}

/// Sección Markdown de un proyecto, o `None` si no tuvo actividad en el periodo.
fn project_section(activity: &ProjectActivity) -> Option<String> {
    if !activity.has_activity() {
        return None;
    }
    let mut out = format!("## {}\n\n", activity.name);

    let mut time = Vec::new();
    if activity.auto_minutes > 0 {
        time.push(format!("con Claude {}", format_minutes(activity.auto_minutes)));
    }
    if activity.manual_minutes > 0 {
        time.push(format!("manual {}", format_minutes(activity.manual_minutes)));
    }
    if !time.is_empty() {
        out.push_str(&format!("Tiempo: {}\n\n", time.join(" · ")));
    }

    push_list(&mut out, "Tareas completadas", &activity.completed);
    push_list(&mut out, "Tareas creadas", &activity.created);
    push_list(&mut out, "Tareas actualizadas", &activity.updated);
    push_list(&mut out, "En curso", &activity.in_progress);
    push_list(&mut out, "Bloqueadas", &activity.blocked);
    push_list(
        &mut out,
        &format!("Commits ({})", activity.commits.len()),
        &activity.commits,
    );

    if !activity.work.is_empty() {
        out.push_str("**Trabajo con Claude Code**\n\n");
        for (line, prompts) in &activity.work {
            out.push_str(&format!("- {line}\n"));
            for prompt in prompts {
                out.push_str(&format!("  - {prompt}\n"));
            }
        }
        out.push('\n');
    }
    push_list(&mut out, "Notas, ideas y diagramas modificados", &activity.docs);
    Some(out)
}

fn totals_line(activities: &[&ProjectActivity]) -> String {
    let auto: i64 = activities.iter().map(|a| a.auto_minutes).sum();
    let manual: i64 = activities.iter().map(|a| a.manual_minutes).sum();
    let completed: usize = activities.iter().map(|a| a.completed.len()).sum();
    let commits: usize = activities.iter().map(|a| a.commits.len()).sum();
    format!(
        "Proyectos con actividad: {} · tiempo con Claude: {} · tiempo manual: {} · tareas completadas: {} · commits: {}",
        activities.len(),
        format_minutes(auto),
        format_minutes(manual),
        completed,
        commits
    )
}

// ---- Resumen con IA ----

/// Comando para `claude -p` en modo mínimo: sin ajustes del usuario (hooks, plugins,
/// CLAUDE.md), sin MCP, sin herramientas y sin guardar la sesión. Así la llamada cuesta
/// cientos de tokens en vez de decenas de miles.
fn claude_print_command(model: &str) -> Command {
    let mut command = match find_in_path("claude.exe") {
        Some(exe) => Command::new(exe),
        None => {
            let mut cmd = Command::new("cmd.exe");
            cmd.args(["/c", "claude"]);
            cmd
        }
    };
    command.args([
        "-p",
        "--restricted",
        "--strict-mcp-config",
        "--no-session-persistence",
        "--tools",
        "",
        "--system-prompt",
        AI_SYSTEM_PROMPT,
    ]);
    // Solo se aceptan nombres de modelo simples, para no pasar texto raro a la línea de comandos.
    let safe_model = !model.is_empty()
        && model
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '.');
    if safe_model {
        command.args(["--model", model]);
    }
    // Si la app se lanzó desde una sesión de Claude Code, que esta llamada no lo herede.
    command.env_remove("CLAUDECODE");
    command.env_remove("CLAUDE_CODE_ENTRYPOINT");
    command
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    hide_console(&mut command);
    command
}

/// Redacta el resumen con `claude -p`. El borrador viaja por la entrada estándar.
fn ai_summary(draft: &str, model: &str) -> Result<String, String> {
    let input: String = draft.chars().take(AI_MAX_INPUT_CHARS).collect();
    let mut command = claude_print_command(model);
    // Carpeta neutra: que no cargue el CLAUDE.md ni la configuración de ningún proyecto.
    if let Ok(dir) = app_dir() {
        let _ = fs::create_dir_all(&dir);
        command.current_dir(dir);
    }
    let mut child = command
        .spawn()
        .map_err(|e| format!("No se pudo ejecutar claude: {e}"))?;

    if let Some(mut stdin) = child.stdin.take() {
        let _ = stdin.write_all(input.as_bytes());
    } // al soltar stdin se cierra, y claude sabe que ya no hay más texto

    // La salida se lee en hilos aparte para que el proceso no se atore con el búfer lleno.
    let mut stdout = child.stdout.take().ok_or("Sin salida de claude")?;
    let mut stderr = child.stderr.take().ok_or("Sin salida de error de claude")?;
    let out_thread = std::thread::spawn(move || {
        let mut text = String::new();
        let _ = stdout.read_to_string(&mut text);
        text
    });
    let err_thread = std::thread::spawn(move || {
        let mut text = String::new();
        let _ = stderr.read_to_string(&mut text);
        text
    });

    let started = Instant::now();
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status,
            Ok(None) if started.elapsed().as_secs() > AI_TIMEOUT_SECS => {
                let _ = child.kill();
                return Err(format!("claude tardó más de {AI_TIMEOUT_SECS} segundos"));
            }
            Ok(None) => std::thread::sleep(std::time::Duration::from_millis(200)),
            Err(e) => return Err(format!("Error esperando a claude: {e}")),
        }
    };
    let output = out_thread.join().unwrap_or_default();
    let errors = err_thread.join().unwrap_or_default();
    let text = output.trim();
    if !status.success() || text.is_empty() {
        let detail: String = errors.trim().chars().take(300).collect();
        return Err(format!("claude -p falló. {detail}"));
    }
    Ok(text.to_string())
}

// ---- Generación ----

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GeneratedReport {
    pub kind: String,
    /// Nombre del archivo (`YYYY-MM-DD.md` o `YYYY-Www.md`).
    pub name: String,
    pub content: String,
    /// No hubo actividad en ningún proyecto.
    pub empty: bool,
    pub ai_used: bool,
    /// Motivo por el que no se pudo redactar con IA (el reporte se guardó con plantilla).
    pub ai_error: Option<String>,
    /// El archivo se escribió en disco.
    pub saved: bool,
}

fn global_reports_dir(kind: Kind) -> Result<PathBuf, String> {
    Ok(app_dir()?.join("reportes").join(kind.folder()))
}

/// Arma y guarda el reporte del periodo que contiene `date`, para todos los proyectos
/// visibles. Con `skip_if_empty`, un periodo sin actividad no genera archivo.
fn generate(
    config: &AppConfig,
    kind: Kind,
    date: NaiveDate,
    use_ai: bool,
    skip_if_empty: bool,
) -> Result<GeneratedReport, String> {
    let _guard = GENERATE_LOCK.lock().map_err(|e| e.to_string())?;
    let period = Period::containing(kind, date);
    let name = period.file_name();

    let projects: Vec<(String, ProjectActivity)> = config
        .projects
        .iter()
        .filter(|p| !p.hidden && Path::new(&p.path).is_dir())
        .map(|p| (p.path.clone(), collect_project(&p.path, &p.name, &period)))
        .collect();
    let active: Vec<(&String, &ProjectActivity, String)> = projects
        .iter()
        .filter_map(|(path, activity)| Some((path, activity, project_section(activity)?)))
        .collect();
    let empty = active.is_empty();

    let mut report = GeneratedReport {
        kind: kind.folder().to_string(),
        name: name.clone(),
        content: String::new(),
        empty,
        ai_used: false,
        ai_error: None,
        saved: false,
    };
    if empty && skip_if_empty {
        return Ok(report);
    }

    let data = if empty {
        "Sin actividad registrada en este periodo.\n".to_string()
    } else {
        let activities: Vec<&ProjectActivity> = active.iter().map(|(_, a, _)| *a).collect();
        let sections: Vec<&str> = active.iter().map(|(_, _, s)| s.as_str()).collect();
        format!("{}\n\n{}", totals_line(&activities), sections.join("\n"))
    };

    let mut content = format!("{}\n\n", period.title());
    if use_ai && !empty {
        let model = config.reports.ai_model.as_str();
        match ai_summary(&data, model) {
            Ok(summary) => {
                report.ai_used = true;
                content.push_str(&format!(
                    "## Resumen (redactado con IA, modelo {model})\n\n{summary}\n\n---\n\n## Datos\n\n"
                ));
            }
            // Si la IA falla, el reporte se guarda igual con la plantilla.
            Err(error) => report.ai_error = Some(error),
        }
    }
    content.push_str(&data);

    write_atomic(&global_reports_dir(kind)?.join(&name), content.as_bytes())?;
    report.saved = true;

    // Copia por proyecto: solo su sección (sin el resumen de IA, que es del conjunto).
    for (path, _, section) in &active {
        let planner = planner_dir(path);
        if !planner.is_dir() {
            continue; // proyecto sin .planner/: aparece en el reporte global pero no guarda copia
        }
        let project_content = format!("{}\n\n{section}", period.title());
        let target = planner.join("reportes").join(kind.folder()).join(&name);
        let _ = write_atomic(&target, project_content.as_bytes());
    }

    report.content = content;
    Ok(report)
}

/// "Generar ahora": reporte del día o de la semana que contiene `date` (`YYYY-MM-DD`).
#[tauri::command]
pub async fn generate_report(
    app: AppHandle,
    kind: String,
    date: String,
    use_ai: bool,
) -> Result<GeneratedReport, String> {
    let kind = Kind::parse(&kind)?;
    let date = NaiveDate::parse_from_str(&date, "%Y-%m-%d")
        .map_err(|_| format!("Fecha inválida: {date}"))?;
    // En un hilo aparte: leer varios repositorios y esperar a la IA puede tardar.
    let report = tauri::async_runtime::spawn_blocking(move || {
        let config = load_config()?;
        let use_ai = use_ai && config.reports.ai_mode != "off";
        generate(&config, kind, date, use_ai, false)
    })
    .await
    .map_err(|e| e.to_string())??;
    let _ = app.emit("report-generated", report.clone());
    Ok(report)
}

// ---- Lectura de reportes guardados ----

fn reports_dir(project_path: Option<&str>, kind: Kind) -> Result<PathBuf, String> {
    match project_path {
        Some(path) => Ok(planner_dir(path).join("reportes").join(kind.folder())),
        None => global_reports_dir(kind),
    }
}

/// Acepta solo nombres con forma `2026-12-03.md` o `2026-W49.md`.
fn valid_report_name(name: &str) -> bool {
    let Some(stem) = name.strip_suffix(".md") else {
        return false;
    };
    let digits = |text: &str| !text.is_empty() && text.chars().all(|c| c.is_ascii_digit());
    let parts: Vec<&str> = stem.split('-').collect();
    match parts.as_slice() {
        [year, month, day] => {
            year.len() == 4 && digits(year) && month.len() == 2 && digits(month) && day.len() == 2 && digits(day)
        }
        [year, week] => {
            year.len() == 4
                && digits(year)
                && week.len() == 3
                && week.starts_with('W')
                && digits(&week[1..])
        }
        _ => false,
    }
}

/// Reportes guardados, del más reciente al más antiguo. Sin `project_path`, los globales.
#[tauri::command]
pub fn list_reports(project_path: Option<String>, kind: String) -> Result<Vec<String>, String> {
    let dir = reports_dir(project_path.as_deref(), Kind::parse(&kind)?)?;
    let Ok(entries) = fs::read_dir(dir) else {
        return Ok(Vec::new());
    };
    let mut names: Vec<String> = entries
        .flatten()
        .map(|e| e.file_name().to_string_lossy().to_string())
        .filter(|name| valid_report_name(name))
        .collect();
    names.sort_by(|a, b| b.cmp(a));
    Ok(names)
}

#[tauri::command]
pub fn read_report(
    project_path: Option<String>,
    kind: String,
    name: String,
) -> Result<String, String> {
    if !valid_report_name(&name) {
        return Err(format!("Nombre de reporte inválido: {name}"));
    }
    let path = reports_dir(project_path.as_deref(), Kind::parse(&kind)?)?.join(&name);
    fs::read_to_string(&path).map_err(|e| format!("No se pudo leer {}: {e}", path.display()))
}

// ---- Programador ----

/// Reportes que tocan en este momento según la configuración: (tipo, fecha).
/// Incluye los de días anteriores que no se generaron porque la PC estaba apagada.
fn due_reports(config: &AppConfig, now: NaiveDateTime) -> Vec<(Kind, NaiveDate)> {
    let reports = &config.reports;
    let report_time =
        NaiveTime::parse_from_str(&reports.daily_time, "%H:%M").unwrap_or(NaiveTime::MIN);
    let today = now.date();
    let work_days: Vec<Weekday> = reports
        .work_days
        .iter()
        .filter_map(|d| parse_weekday(d))
        .collect();
    let mut due = Vec::new();

    // Diarios: días laborales de la última semana; el de hoy, solo pasada la hora configurada.
    for offset in (0..=CATCH_UP_DAYS).rev() {
        let day = today - Duration::days(offset);
        let ready = offset > 0 || now.time() >= report_time;
        if ready && work_days.contains(&day.weekday()) {
            due.push((Kind::Daily, day));
        }
    }

    // Semanales: la semana pasada siempre; la actual, cuando ya pasó el día y la hora configurados.
    let weekly_day = parse_weekday(&reports.weekly_day).unwrap_or(Weekday::Fri);
    let monday = today - Duration::days(today.weekday().num_days_from_monday() as i64);
    due.push((Kind::Weekly, monday - Duration::days(7)));
    let report_day = monday + Duration::days(weekly_day.num_days_from_monday() as i64);
    if today > report_day || (today == report_day && now.time() >= report_time) {
        due.push((Kind::Weekly, monday));
    }
    due
}

/// Una pasada del programador: genera lo que toque y todavía no exista.
fn run_due_reports(app: &AppHandle, checked: &mut HashSet<String>) {
    let Ok(config) = load_config() else { return };
    if !config.reports.enabled {
        return;
    }
    let now = chrono::Local::now().naive_local();
    for (kind, date) in due_reports(&config, now) {
        let name = Period::containing(kind, date).file_name();
        let key = format!("{}/{name}", kind.folder());
        // Cada reporte se intenta una sola vez por ejecución de la app.
        if !checked.insert(key) {
            continue;
        }
        let exists = global_reports_dir(kind).is_ok_and(|dir| dir.join(&name).exists());
        if exists {
            continue;
        }
        let use_ai = config.reports.ai_mode == "auto";
        if let Ok(report) = generate(&config, kind, date, use_ai, true) {
            if report.saved {
                let title = match kind {
                    Kind::Daily => "Planner — reporte diario listo",
                    Kind::Weekly => "Planner — reporte semanal listo",
                };
                crate::alerts::notify(app, title, report.name.trim_end_matches(".md"));
                let _ = app.emit("report-generated", report);
            }
        }
    }
}

/// Arranca el programador: revisa cada minuto si toca generar algún reporte.
pub fn start_scheduler(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        let mut checked: HashSet<String> = HashSet::new();
        loop {
            let handle = app.clone();
            let mut seen = std::mem::take(&mut checked);
            // La generación bloquea (lee repositorios, puede llamar a la IA): va en un hilo aparte.
            let result = tauri::async_runtime::spawn_blocking(move || {
                run_due_reports(&handle, &mut seen);
                seen
            })
            .await;
            if let Ok(seen) = result {
                checked = seen;
            }
            tokio::time::sleep(std::time::Duration::from_secs(60)).await;
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    fn day(text: &str) -> NaiveDate {
        NaiveDate::parse_from_str(text, "%Y-%m-%d").unwrap()
    }

    fn at(text: &str) -> NaiveDateTime {
        NaiveDateTime::parse_from_str(text, TIMESTAMP_FORMAT).unwrap()
    }

    #[test]
    fn periods_and_file_names() {
        // 2026-12-03 es jueves.
        let daily = Period::containing(Kind::Daily, day("2026-12-03"));
        assert_eq!(daily.file_name(), "2026-12-03.md");
        assert!(daily.title().contains("jueves"));

        let weekly = Period::containing(Kind::Weekly, day("2026-12-03"));
        assert_eq!(weekly.from, day("2026-11-30"));
        assert_eq!(weekly.to, day("2026-12-06"));
        assert_eq!(weekly.file_name(), "2026-W49.md");
        assert!(weekly.contains("2026-12-06T23:00:00"));
        assert!(!weekly.contains("2026-12-07T00:00:00"));
    }

    #[test]
    fn union_does_not_double_count_overlaps() {
        let minutes = union_minutes(vec![
            (at("2026-12-03T09:00:00"), at("2026-12-03T10:00:00")),
            (at("2026-12-03T09:30:00"), at("2026-12-03T10:30:00")),
            (at("2026-12-03T12:00:00"), at("2026-12-03T12:15:00")),
        ]);
        assert_eq!(minutes, 105);
        assert_eq!(format_minutes(105), "1h 45m");
        assert_eq!(format_minutes(45), "45m");
    }

    #[test]
    fn section_only_for_projects_with_activity() {
        let idle = ProjectActivity {
            name: "quieto".into(),
            in_progress: vec!["T-001 Algo".into()],
            ..Default::default()
        };
        // Tener tareas en curso no cuenta como actividad del periodo.
        assert!(project_section(&idle).is_none());

        let busy = ProjectActivity {
            name: "activo".into(),
            completed: vec!["T-002 Login".into()],
            commits: vec!["abc123 arregla token".into()],
            work: vec![("09:00–09:46 (46m) Login".into(), vec!["arregla el login".into()])],
            auto_minutes: 46,
            ..Default::default()
        };
        let section = project_section(&busy).unwrap();
        assert!(section.contains("## activo"));
        assert!(section.contains("Tiempo: con Claude 46m"));
        assert!(section.contains("- T-002 Login"));
        assert!(section.contains("**Commits (1)**"));
        assert!(section.contains("  - arregla el login"));
    }

    #[test]
    fn schedule_respects_time_workdays_and_catches_up() {
        let config = AppConfig::default(); // 18:00, lun-vie, semanal el viernes
        // Jueves 3 de diciembre a las 17:00: el diario de hoy todavía no toca.
        let before = due_reports(&config, at("2026-12-03T17:00:00"));
        assert!(!before.contains(&(Kind::Daily, day("2026-12-03"))));
        assert!(before.contains(&(Kind::Daily, day("2026-12-02"))));
        // Sábado y domingo no son laborales.
        assert!(!before.contains(&(Kind::Daily, day("2026-11-28"))));
        // La semana pasada sí; la actual aún no (es jueves).
        assert!(before.contains(&(Kind::Weekly, day("2026-11-23"))));
        assert!(!before.contains(&(Kind::Weekly, day("2026-11-30"))));

        let after = due_reports(&config, at("2026-12-04T18:30:00")); // viernes, pasada la hora
        assert!(after.contains(&(Kind::Daily, day("2026-12-04"))));
        assert!(after.contains(&(Kind::Weekly, day("2026-11-30"))));
    }

    /// Prueba manual contra los datos reales de esta máquina (equivale a pulsar "Generar hoy").
    /// Se corre con: cargo test real_daily_report -- --ignored --nocapture
    #[test]
    #[ignore]
    fn real_daily_report() {
        let config = load_config().unwrap();
        let today = chrono::Local::now().date_naive();
        let report = generate(&config, Kind::Daily, today, false, false).unwrap();
        println!("--- {} (vacío: {}) ---\n{}", report.name, report.empty, report.content);
        assert!(report.saved);
    }

    /// Prueba manual de la llamada real a `claude -p` (gasta unos cientos de tokens).
    /// Se corre con: cargo test real_ai_summary -- --ignored --nocapture
    #[test]
    #[ignore]
    fn real_ai_summary() {
        let draft = "## demo\n\n**Tareas completadas**\n\n- T-001 Login con Google\n\n**Commits (1)**\n\n- abc123 arregla el token\n";
        let summary = ai_summary(draft, "haiku").unwrap();
        println!("--- resumen IA ---\n{summary}");
        assert!(summary.contains("Login") || summary.contains("login"));
    }

    #[test]
    fn report_names_are_validated() {
        assert!(valid_report_name("2026-12-03.md"));
        assert!(valid_report_name("2026-W49.md"));
        assert!(!valid_report_name("..\\config.md"));
        assert!(!valid_report_name("2026-12-03.txt"));
        assert!(!valid_report_name("notas.md"));
    }
}
