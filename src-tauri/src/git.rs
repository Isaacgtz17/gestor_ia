// Resumen de git de un proyecto para la pestaña Git: rama, cambios, commits, ramas y PR.
// Solo lectura: la app nunca confirma, sube ni fusiona; eso lo hace un agente o la terminal.

use crate::pty::find_in_path;
use crate::reports::hide_console;
use serde::Serialize;
use std::process::Command;

/// Separador de campos en las salidas de git (no aparece en mensajes ni nombres).
const SEP: char = '\u{1f}';
const MAX_COMMITS: &str = "40";
const MAX_BRANCHES: usize = 200;
const MAX_CHANGES: usize = 200;

#[derive(Debug, Default, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct GitStatus {
    /// Rama abierta; vacío si se está en un commit suelto.
    pub branch: String,
    /// Rama remota que sigue (p. ej. `origin/main`), si la hay.
    pub upstream: Option<String>,
    /// Commits propios que faltan por subir / commits del remoto que faltan por traer.
    pub ahead: u32,
    pub behind: u32,
    pub modified: u32,
    pub untracked: u32,
    pub conflicts: u32,
}

/// Un archivo con cambios sin confirmar.
#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct GitChange {
    pub path: String,
    /// `nuevo`, `cambiado`, `agregado`, `borrado`, `renombrado` o `conflicto`.
    pub kind: String,
}

#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct GitCommit {
    pub hash: String,
    pub author: String,
    pub date: String,
    pub subject: String,
}

#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct GitBranch {
    pub name: String,
    pub date: String,
    pub subject: String,
    pub current: bool,
    /// Rama de un agente aislado (`claude --worktree` las llama `worktree-<nombre>`).
    pub agent: bool,
    /// Todo lo suyo ya está en la rama abierta.
    pub merged: bool,
    /// Commits que tiene y la rama abierta no.
    pub ahead: u32,
}

#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitOverview {
    pub is_repo: bool,
    pub status: GitStatus,
    pub changes: Vec<GitChange>,
    pub commits: Vec<GitCommit>,
    pub branches: Vec<GitBranch>,
    /// `.planner/` ya entró a algún commit: ignorarlo no basta, hay que sacarlo del repositorio.
    pub planner_tracked: bool,
    /// El usuario activó en Ajustes el respaldo de `.planner/` en git para este proyecto.
    pub planner_versioned: bool,
    /// Con el respaldo activado, otra regla (el `.gitignore` del proyecto) sigue ignorando `.planner/`.
    pub planner_ignored: bool,
    /// Archivos de `.planner/` cuyo contenido parece traer credenciales (solo si va a git).
    pub planner_secrets: Vec<String>,
    /// Archivos con pinta de credenciales que git ya versiona (se suben con el próximo push).
    pub secrets_tracked: Vec<String>,
    /// Archivos con pinta de credenciales sin versionar y sin ignorar (entrarían con `git add`).
    pub secrets_loose: Vec<String>,
}

#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PullRequest {
    pub number: u64,
    pub title: String,
    pub author: String,
    pub branch: String,
    pub draft: bool,
    pub url: String,
}

#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PullRequests {
    /// `false` si no está instalado `gh` o el proyecto no tiene remoto de GitHub.
    pub available: bool,
    pub list: Vec<PullRequest>,
}

/// Ejecuta git en el proyecto y devuelve su salida, o `None` si falla.
fn git(project_path: &str, args: &[&str]) -> Option<String> {
    let mut command = Command::new("git");
    command.arg("-C").arg(project_path).args(args);
    hide_console(&mut command);
    let output = command.output().ok()?;
    output
        .status
        .success()
        .then(|| String::from_utf8_lossy(&output.stdout).to_string())
}

/// Lee la salida de `git status --porcelain=v2 --branch`.
fn parse_status(text: &str) -> GitStatus {
    let mut status = GitStatus::default();
    for line in text.lines() {
        if let Some(head) = line.strip_prefix("# branch.head ") {
            if head != "(detached)" {
                status.branch = head.to_string();
            }
        } else if let Some(upstream) = line.strip_prefix("# branch.upstream ") {
            status.upstream = Some(upstream.to_string());
        } else if let Some(counts) = line.strip_prefix("# branch.ab ") {
            for part in counts.split_whitespace() {
                if let Some(n) = part.strip_prefix('+') {
                    status.ahead = n.parse().unwrap_or(0);
                } else if let Some(n) = part.strip_prefix('-') {
                    status.behind = n.parse().unwrap_or(0);
                }
            }
        } else if line.starts_with("1 ") || line.starts_with("2 ") {
            status.modified += 1;
        } else if line.starts_with("u ") {
            status.conflicts += 1;
        } else if line.starts_with("? ") {
            status.untracked += 1;
        }
    }
    status
}

/// ¿El archivo parece guardar credenciales? Por nombre: `.env` y variantes, llaves y certificados.
fn is_secret_name(path: &str) -> bool {
    let name = path.trim_end_matches('/').rsplit('/').next().unwrap_or("").to_ascii_lowercase();
    if name == ".env" || name.starts_with(".env.") {
        return ![".example", ".sample", ".template", ".dist"].iter().any(|end| name.ends_with(end));
    }
    [".pem", ".key", ".pfx", ".p12"].iter().any(|end| name.ends_with(end))
        || ["id_rsa", "id_ed25519", "credentials.json"].contains(&name.as_str())
}

/// Archivos sin versionar (líneas `? ruta` del estado) que parecen credenciales.
fn loose_secrets(status_text: &str) -> Vec<String> {
    status_text
        .lines()
        .filter_map(|line| line.strip_prefix("? "))
        .filter(|path| is_secret_name(path))
        .map(str::to_string)
        .collect()
}

/// Comienzos de llaves de servicios conocidos (GitHub, Anthropic, OpenAI, Slack, GitLab).
const TOKEN_PREFIXES: [&str; 9] = [
    "ghp_", "gho_", "ghs_", "github_pat_", "sk-ant-", "sk-proj-", "xoxb-", "xoxp-", "glpat-",
];
/// Palabras que, seguidas de `=` o `:` y un valor con pinta de clave, delatan una credencial.
const SECRET_WORDS: [&str; 8] = [
    "password", "passwd", "contraseña", "secret", "api_key", "apikey", "api-key", "token",
];

/// ¿El texto parece traer una credencial pegada? Es una sospecha, no una certeza: busca llaves
/// privadas, llaves de servicios conocidos y cosas como `password = Abc123…`.
fn looks_like_secret(text: &str) -> bool {
    if text.contains("-----BEGIN") && text.contains("PRIVATE KEY") {
        return true;
    }
    let key_char = |c: char| c.is_ascii_alphanumeric() || c == '_' || c == '-';
    for prefix in TOKEN_PREFIXES {
        for (at, _) in text.match_indices(prefix) {
            if text[at + prefix.len()..].chars().take_while(|c| key_char(*c)).count() >= 20 {
                return true;
            }
        }
    }
    // Llave de acceso de AWS: AKIA y 16 letras mayúsculas o números.
    for (at, _) in text.match_indices("AKIA") {
        let tail: Vec<char> = text[at + 4..].chars().take(16).collect();
        if tail.len() == 16 && tail.iter().all(|c| c.is_ascii_uppercase() || c.is_ascii_digit()) {
            return true;
        }
    }
    text.lines().any(|line| {
        let lower = line.to_lowercase();
        SECRET_WORDS.iter().any(|word| {
            let Some(at) = lower.find(word) else { return false };
            let rest = &lower[at + word.len()..];
            // El `=` o `:` tiene que venir enseguida (deja pasar `_key`, comillas y espacios).
            let Some(sign) = rest.char_indices().take(8).find(|(_, c)| *c == '=' || *c == ':') else {
                return false;
            };
            let value: String = rest[sign.0 + 1..]
                .trim_start_matches([' ', '"', '\'', '`'])
                .chars()
                .take_while(|c| !c.is_whitespace() && !['"', '\'', '`', ','].contains(c))
                .collect();
            // Una clave real es larga y mezcla letras con números; una frase normal no.
            value.chars().count() >= 12
                && !value.starts_with("http")
                && value.chars().any(|c| c.is_ascii_digit())
                && value.chars().any(|c| c.is_ascii_alphabetic())
        })
    })
}

/// Archivos de `.planner/` cuyo texto parece traer credenciales (una nota con una clave pegada,
/// por ejemplo). Los reportes no se miran: nunca se respaldan en git.
fn planner_secrets(project_path: &str) -> Vec<String> {
    const MAX_FILES: usize = 3000;
    const MAX_BYTES: u64 = 2 * 1024 * 1024;
    let root = std::path::Path::new(project_path).join(".planner");
    let mut found = Vec::new();
    let mut seen = 0;
    let mut pending = vec![root.clone()];
    while let Some(dir) = pending.pop() {
        let Ok(entries) = std::fs::read_dir(&dir) else { continue };
        for entry in entries.flatten() {
            let path = entry.path();
            let Ok(kind) = entry.file_type() else { continue };
            if kind.is_dir() {
                if !(dir == root && entry.file_name() == "reportes") {
                    pending.push(path);
                }
                continue;
            }
            seen += 1;
            if seen > MAX_FILES || found.len() >= 20 {
                return found;
            }
            if entry.metadata().map(|m| m.len() > MAX_BYTES).unwrap_or(true) {
                continue;
            }
            // Un archivo que no es texto se salta, igual que uno que no se puede leer.
            let Ok(text) = std::fs::read_to_string(&path) else { continue };
            if looks_like_secret(&text) {
                let relative = path.strip_prefix(project_path).unwrap_or(&path);
                found.push(relative.to_string_lossy().replace('\\', "/").trim_start_matches('/').to_string());
            }
        }
    }
    found.sort();
    found
}

/// Archivos con cambios sin confirmar, de la misma salida de `git status --porcelain=v2`.
fn parse_changes(text: &str) -> Vec<GitChange> {
    // Tipo de cambio según las dos letras de estado (preparado y sin preparar).
    let kind_of = |xy: &str| {
        if xy.contains('D') {
            "borrado"
        } else if xy.contains('R') {
            "renombrado"
        } else if xy.contains('A') {
            "agregado"
        } else {
            "cambiado"
        }
    };
    text.lines()
        .filter_map(|line| {
            let (kind, path) = if let Some(path) = line.strip_prefix("? ") {
                ("nuevo", path)
            } else if line.starts_with("1 ") {
                let mut parts = line.splitn(9, ' ');
                (kind_of(parts.nth(1)?), parts.nth(6)?)
            } else if line.starts_with("2 ") {
                let mut parts = line.splitn(10, ' ');
                let xy = parts.nth(1)?;
                // Tras el nombre nuevo viene un tabulador y el nombre anterior.
                (kind_of(xy), parts.nth(7)?.split('\t').next()?)
            } else if line.starts_with("u ") {
                ("conflicto", line.splitn(11, ' ').nth(10)?)
            } else {
                return None;
            };
            Some(GitChange {
                path: path.to_string(),
                kind: kind.to_string(),
            })
        })
        .take(MAX_CHANGES)
        .collect()
}

/// Lee la salida de `git log` con los campos separados por `SEP`.
fn parse_commits(text: &str) -> Vec<GitCommit> {
    text.lines()
        .filter_map(|line| {
            let mut parts = line.splitn(4, SEP);
            Some(GitCommit {
                hash: parts.next()?.to_string(),
                author: parts.next()?.to_string(),
                date: parts.next()?.to_string(),
                subject: parts.next()?.to_string(),
            })
        })
        .collect()
}

/// Lee la salida de `git for-each-ref refs/heads`: nombre, fecha y asunto, ya ordenadas.
/// `merged` son las ramas cuyo contenido ya está en la rama abierta.
fn parse_branches(text: &str, current: &str, merged: &[&str]) -> Vec<GitBranch> {
    text.lines()
        .filter_map(|line| {
            let mut parts = line.splitn(3, SEP);
            let name = parts.next()?.to_string();
            if name.is_empty() {
                return None;
            }
            Some(GitBranch {
                date: parts.next()?.to_string(),
                subject: parts.next()?.to_string(),
                current: name == current,
                agent: name.starts_with("worktree-"),
                merged: merged.contains(&name.as_str()),
                ahead: 0,
                name,
            })
        })
        .take(MAX_BRANCHES)
        .collect()
}

/// Lee la salida JSON de `gh pr list`.
fn parse_pull_requests(text: &str) -> Vec<PullRequest> {
    let Ok(serde_json::Value::Array(items)) = serde_json::from_str(text) else {
        return Vec::new();
    };
    items
        .iter()
        .filter_map(|item| {
            let text_of = |key: &str| item.get(key).and_then(|v| v.as_str()).unwrap_or("").to_string();
            Some(PullRequest {
                number: item.get("number")?.as_u64()?,
                title: text_of("title"),
                author: item
                    .pointer("/author/login")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .to_string(),
                branch: text_of("headRefName"),
                draft: item.get("isDraft").and_then(|v| v.as_bool()).unwrap_or(false),
                url: text_of("url"),
            })
        })
        .collect()
}

/// Estado de git del proyecto. Todo sale del repositorio local: no toca la red.
#[tauri::command(async)]
pub fn git_overview(project_path: String) -> GitOverview {
    let path = project_path.as_str();
    if git(path, &["rev-parse", "--is-inside-work-tree"]).is_none() {
        return GitOverview::default();
    }
    let status_text = git(path, &["status", "--porcelain=v2", "--branch"]).unwrap_or_default();
    let status = parse_status(&status_text);
    let tracked = git(path, &["ls-files"]).unwrap_or_default();
    let planner_tracked = tracked.lines().any(|file| file.starts_with(".planner/"));
    let planner_versioned = crate::project::planner_versioned(path);
    let secrets_tracked: Vec<String> = tracked
        .lines()
        .filter(|file| is_secret_name(file))
        .take(20)
        .map(str::to_string)
        .collect();
    let commits = git(
        path,
        &[
            "log",
            "-n",
            MAX_COMMITS,
            "--date=format:%Y-%m-%d %H:%M",
            "--pretty=format:%h%x1f%an%x1f%ad%x1f%s",
        ],
    )
    .map(|text| parse_commits(&text))
    .unwrap_or_default();

    let merged_text = git(path, &["branch", "--merged", "HEAD", "--format=%(refname:short)"])
        .unwrap_or_default();
    let merged: Vec<&str> = merged_text.lines().map(str::trim).collect();
    let mut branches = git(
        path,
        &[
            "for-each-ref",
            "refs/heads",
            "--sort=-committerdate",
            "--format=%(refname:short)%1f%(committerdate:short)%1f%(subject)",
        ],
    )
    .map(|text| parse_branches(&text, &status.branch, &merged))
    .unwrap_or_default();
    for branch in branches.iter_mut().filter(|b| !b.merged && !b.current) {
        let range = format!("HEAD..{}", branch.name);
        branch.ahead = git(path, &["rev-list", "--count", &range])
            .and_then(|text| text.trim().parse().ok())
            .unwrap_or(0);
    }

    GitOverview {
        is_repo: true,
        status,
        changes: parse_changes(&status_text),
        commits,
        branches,
        planner_tracked,
        planner_versioned,
        planner_ignored: planner_versioned
            && !planner_tracked
            && git(path, &["check-ignore", "-q", ".planner/proyecto.json"]).is_some(),
        // Solo importa lo que acaba en git: con el respaldo apagado y nada confirmado, no se mira.
        planner_secrets: if planner_versioned || planner_tracked {
            planner_secrets(path)
        } else {
            Vec::new()
        },
        secrets_tracked,
        secrets_loose: loose_secrets(&status_text),
    }
}

/// Archivos que tocó un commit, como `M ruta` (letra de git: A agregado, M cambiado, D borrado).
#[tauri::command(async)]
pub fn git_commit_files(project_path: String, hash: String) -> Vec<String> {
    // El identificador viene del frontend: solo se acepta si son letras y números de un hash.
    if hash.len() < 4 || hash.len() > 40 || !hash.chars().all(|c| c.is_ascii_hexdigit()) {
        return Vec::new();
    }
    git(&project_path, &["show", "--name-status", "--format=", &hash])
        .map(|text| {
            text.lines()
                .filter(|line| !line.trim().is_empty())
                .take(MAX_CHANGES)
                .map(|line| line.replace('\t', " "))
                .collect()
        })
        .unwrap_or_default()
}

/// Consulta el remoto (`git fetch`, que no toca los archivos de trabajo) y devuelve cuántos
/// commits suyos faltan por traer a la rama abierta. `None` si no hay git, rama remota o red.
#[tauri::command(async)]
pub fn git_check_remote(project_path: String) -> Option<u32> {
    let path = project_path.as_str();
    // Sin rama remota que seguir no hay nada que consultar.
    git(path, &["rev-parse", "--abbrev-ref", "@{u}"])?;
    let mut fetch = Command::new("git");
    fetch
        .arg("-C")
        .arg(path)
        .args(["fetch", "--quiet"])
        // Sin ventana no se puede contestar: si pide usuario o contraseña, que falle y ya.
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GCM_INTERACTIVE", "never")
        .stdin(std::process::Stdio::null());
    hide_console(&mut fetch);
    if !fetch.output().ok()?.status.success() {
        return None;
    }
    git(path, &["rev-list", "--count", "HEAD..@{u}"])?.trim().parse().ok()
}

/// ¿Es una dirección web segura de abrir? Solo `https://`, sin espacios ni caracteres de control.
fn is_safe_url(url: &str) -> bool {
    url.starts_with("https://")
        && url.len() < 2000
        && !url.chars().any(|c| c.is_whitespace() || c.is_control() || c == '"')
}

/// Abre una dirección web en el navegador del sistema (p. ej. un PR).
#[tauri::command]
pub fn open_in_browser(url: String) -> Result<(), String> {
    if !is_safe_url(&url) {
        return Err("Dirección no válida".to_string());
    }
    // Sin pasar por `cmd`: la dirección va como argumento, no como texto de una orden.
    let mut command = Command::new("rundll32");
    command.args(["url.dll,FileProtocolHandler", &url]);
    hide_console(&mut command);
    command.spawn().map(|_| ()).map_err(|e| format!("No se pudo abrir el navegador: {e}"))
}

/// PR abiertos del proyecto, con la herramienta `gh` del usuario (consulta a GitHub).
#[tauri::command(async)]
pub fn git_pull_requests(project_path: String) -> PullRequests {
    let Some(gh) = find_in_path("gh.exe").or_else(|| find_in_path("gh")) else {
        return PullRequests::default();
    };
    let mut command = Command::new(gh);
    command.current_dir(&project_path).args([
        "pr",
        "list",
        "--limit",
        "20",
        "--json",
        "number,title,author,headRefName,isDraft,url",
    ]);
    hide_console(&mut command);
    match command.output() {
        Ok(output) if output.status.success() => PullRequests {
            available: true,
            list: parse_pull_requests(&String::from_utf8_lossy(&output.stdout)),
        },
        // Sin sesión en gh, sin remoto de GitHub o sin red: la sección no se muestra.
        _ => PullRequests::default(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_status_with_upstream_and_changes() {
        let text = "# branch.oid abc\n# branch.head main\n# branch.upstream origin/main\n# branch.ab +2 -1\n\
                    1 .M N... 100644 100644 100644 a b src/a.rs\n\
                    2 R. N... 100644 100644 100644 a b R100 c.rs\td.rs\n\
                    u UU N... 100644 100644 100644 100644 a b c e.rs\n\
                    ? nuevo.txt\n";
        let status = parse_status(text);
        assert_eq!(status.branch, "main");
        assert_eq!(status.upstream.as_deref(), Some("origin/main"));
        assert_eq!((status.ahead, status.behind), (2, 1));
        assert_eq!((status.modified, status.conflicts, status.untracked), (2, 1, 1));
    }

    #[test]
    fn spots_files_that_look_like_credentials() {
        for path in [".env", "api/.env.local", "llave.pem", "ssh/id_rsa", "x/credentials.json"] {
            assert!(is_secret_name(path), "{path}");
        }
        for path in [".env.example", "src/env.ts", "README.md", "keys/", "monkey.txt"] {
            assert!(!is_secret_name(path), "{path}");
        }
        assert_eq!(loose_secrets("# branch.head main\n? .env\n? nota.txt\n1 .M x .env.local\n"), vec![".env"]);
    }

    #[test]
    fn spots_text_that_looks_like_a_pasted_credential() {
        for text in [
            "-----BEGIN OPENSSH PRIVATE KEY-----\nb3BlbnNz\n-----END OPENSSH PRIVATE KEY-----",
            "usa este: ghp_abcdefghijklmnopqrstuvwxyz0123456789",
            "ANTHROPIC=sk-ant-api03-abcdefghijklmnopqrstuvwx",
            "aws AKIAIOSFODNN7EXAMPLE listo",
            "DB_PASSWORD=Sup3rSecreta2026!",
            "\"api_key\": \"a1b2c3d4e5f6g7h8\"",
            "contraseña: Verano2026Largo",
        ] {
            assert!(looks_like_secret(text), "{text}");
        }
        for text in [
            "Revisar el token: necesitamos renovarlo cada mes",
            "password: pendiente",
            "token: https://docs.ejemplo.com/auth2",
            "La llave AKIA no es completa",
            "ghp_corto",
            "# Tarea\nCambiar la contraseña del servidor el 2026-01-05",
            "{\"sessionId\":\"0b1c2d3e-4f5a-6b7c-8d9e-0f1a2b3c4d5e\"}",
        ] {
            assert!(!looks_like_secret(text), "{text}");
        }
    }

    #[test]
    fn scans_planner_files_but_not_reports() {
        let root = std::env::temp_dir().join(format!("planner-secrets-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(root.join(".planner/notas")).unwrap();
        std::fs::create_dir_all(root.join(".planner/reportes/diario")).unwrap();
        let key = "clave ghp_abcdefghijklmnopqrstuvwxyz0123456789";
        std::fs::write(root.join(".planner/notas/servidor.md"), key).unwrap();
        std::fs::write(root.join(".planner/notas/limpia.md"), "nada que esconder").unwrap();
        std::fs::write(root.join(".planner/reportes/diario/hoy.md"), key).unwrap();
        std::fs::write(root.join(".planner/notas/binario.bin"), [0xff_u8, 0xfe, 0x00]).unwrap();

        assert_eq!(planner_secrets(&root.to_string_lossy()), vec![".planner/notas/servidor.md"]);
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn lists_changed_files_with_their_kind() {
        let text = "# branch.head main\n\
                    1 .M N... 100644 100644 100644 a b src/con espacio.rs\n\
                    1 D. N... 100644 000000 000000 a b viejo.rs\n\
                    2 R. N... 100644 100644 100644 a b R100 nuevo.rs\tantes.rs\n\
                    u UU N... 100644 100644 100644 100644 a b c choque.rs\n\
                    ? suelto.txt\n";
        let got: Vec<(String, String)> = parse_changes(text).into_iter().map(|c| (c.kind, c.path)).collect();
        let want = [
            ("cambiado", "src/con espacio.rs"),
            ("borrado", "viejo.rs"),
            ("renombrado", "nuevo.rs"),
            ("conflicto", "choque.rs"),
            ("nuevo", "suelto.txt"),
        ];
        assert_eq!(got.len(), want.len());
        for ((kind, path), (want_kind, want_path)) in got.iter().zip(want) {
            assert_eq!((kind.as_str(), path.as_str()), (want_kind, want_path));
        }
    }

    #[test]
    fn only_plain_https_addresses_are_opened() {
        assert!(is_safe_url("https://github.com/a/b/pull/7"));
        for bad in ["http://x", "file:///c:/x", "https://x y", "https://x\"&calc", "calc.exe"] {
            assert!(!is_safe_url(bad), "{bad}");
        }
    }

    #[test]
    fn detached_head_has_no_branch() {
        let status = parse_status("# branch.oid abc\n# branch.head (detached)\n");
        assert_eq!(status.branch, "");
        assert_eq!(status.upstream, None);
    }

    #[test]
    fn reads_commits_and_skips_bad_lines() {
        let text = format!("a1b2c3d{SEP}Ana{SEP}2026-12-01 10:30{SEP}Arreglar: cosa\nlinea rota\n");
        let commits = parse_commits(&text);
        assert_eq!(commits.len(), 1);
        assert_eq!(commits[0].author, "Ana");
        assert_eq!(commits[0].subject, "Arreglar: cosa");
    }

    #[test]
    fn marks_current_agent_and_merged_branches() {
        let text = format!(
            "main{SEP}2026-12-03{SEP}Uno\nworktree-brakt-1a2b{SEP}2026-12-02{SEP}Dos\nvieja{SEP}2026-11-01{SEP}Tres\n"
        );
        let branches = parse_branches(&text, "main", &["main", "vieja"]);
        assert_eq!(branches.len(), 3);
        assert!(branches[0].current && branches[0].merged && !branches[0].agent);
        assert!(branches[1].agent && !branches[1].merged && !branches[1].current);
        assert!(branches[2].merged);
    }

    #[test]
    fn reads_pull_requests() {
        let text = r#"[{"number":7,"title":"Algo","author":{"login":"ana"},"headRefName":"rama","isDraft":true,"url":"https://x/7"}]"#;
        let list = parse_pull_requests(text);
        assert_eq!(list.len(), 1);
        assert_eq!((list[0].number, list[0].author.as_str(), list[0].draft), (7, "ana", true));
        assert!(parse_pull_requests("no es json").is_empty());
    }
}
