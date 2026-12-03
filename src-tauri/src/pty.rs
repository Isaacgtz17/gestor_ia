//! Terminales integradas: cada una es un proceso `claude` corriendo en un PTY
//! (ConPTY en Windows). La salida viaja al frontend con el evento `pty-output`
//! y el fin del proceso con `pty-exit`.

use portable_pty::{native_pty_system, Child, ChildKiller, CommandBuilder, MasterPty, PtySize};
use serde::Serialize;
use std::collections::HashMap;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;
use tauri::{AppHandle, Emitter, State};

struct PtySession {
    master: Box<dyn MasterPty + Send>,
    writer: Box<dyn Write + Send>,
    killer: Box<dyn ChildKiller + Send + Sync>,
}

/// Terminales abiertas, por id.
#[derive(Default)]
pub struct PtyState(Arc<Mutex<HashMap<String, PtySession>>>);

#[derive(Clone, Serialize)]
struct PtyOutput {
    id: String,
    data: String,
}

fn pty_size(cols: u16, rows: u16) -> PtySize {
    PtySize {
        rows: rows.max(2),
        cols: cols.max(2),
        pixel_width: 0,
        pixel_height: 0,
    }
}

/// Busca un ejecutable en las carpetas del PATH.
pub fn find_in_path(file_name: &str) -> Option<PathBuf> {
    let path = std::env::var_os("PATH")?;
    std::env::split_paths(&path)
        .map(|dir| dir.join(file_name))
        .find(|candidate| candidate.is_file())
}

/// Quita los caracteres que `cmd.exe` interpreta de forma especial.
fn sanitize_for_cmd(arg: &str) -> String {
    arg.chars()
        .map(|c| if c == '\r' || c == '\n' { ' ' } else { c })
        .filter(|c| !matches!(c, '"' | '%' | '^' | '&' | '|' | '<' | '>'))
        .collect()
}

/// Comando para lanzar Claude Code: `claude.exe` si está en el PATH; si no, a través
/// de `cmd /c claude ...` (así funciona la instalación con npm, que es `claude.cmd`).
fn claude_command(args: &[String]) -> CommandBuilder {
    if let Some(exe) = find_in_path("claude.exe") {
        let mut cmd = CommandBuilder::new(exe);
        cmd.args(args);
        return cmd;
    }
    let mut cmd = CommandBuilder::new("cmd.exe");
    cmd.arg("/c");
    cmd.arg("claude");
    cmd.args(args.iter().map(|a| sanitize_for_cmd(a)));
    cmd
}

/// Separa del búfer el texto UTF-8 completo. Si un carácter quedó cortado entre
/// dos lecturas, sus bytes se dejan en el búfer para la siguiente.
fn take_valid_utf8(pending: &mut Vec<u8>) -> String {
    let mut out = String::new();
    loop {
        match std::str::from_utf8(pending) {
            Ok(text) => {
                out.push_str(text);
                pending.clear();
                return out;
            }
            Err(error) => {
                let valid = error.valid_up_to();
                out.push_str(&String::from_utf8_lossy(&pending[..valid]));
                match error.error_len() {
                    // Carácter incompleto al final: esperar más bytes.
                    None => {
                        pending.drain(..valid);
                        return out;
                    }
                    // Bytes inválidos: se reemplazan y se sigue.
                    Some(len) => {
                        out.push('\u{fffd}');
                        pending.drain(..valid + len);
                    }
                }
            }
        }
    }
}

struct OpenPty {
    master: Box<dyn MasterPty + Send>,
    child: Box<dyn Child + Send + Sync>,
    reader: Box<dyn Read + Send>,
    writer: Box<dyn Write + Send>,
}

fn open_pty(mut cmd: CommandBuilder, cwd: &Path, pane: &str, cols: u16, rows: u16) -> Result<OpenPty, String> {
    let pair = native_pty_system()
        .openpty(pty_size(cols, rows))
        .map_err(|e| format!("No se pudo abrir el PTY: {e}"))?;
    cmd.cwd(cwd);
    // Si la app se lanzó desde una sesión de Claude Code, que la nueva no lo herede.
    // Si no, Claude se cree "sesión hija": no guarda la conversación y no se puede reanudar.
    for name in [
        "CLAUDECODE",
        "CLAUDE_PID",
        "CLAUDE_CODE_ENTRYPOINT",
        "CLAUDE_CODE_CHILD_SESSION",
        "CLAUDE_CODE_CHILD_NOTES_DIR",
        "CLAUDE_CODE_MESSAGING_SOCKET",
        "CLAUDE_CODE_MESSAGING_TOKEN",
        "CLAUDE_CODE_SESSION_ATTENDED",
        "CLAUDE_CODE_SESSION_ID",
    ] {
        cmd.env_remove(name);
    }
    // Colores: la terminal de la app (xterm.js) admite color completo. Se quita lo que
    // los apagaría o haría creer al programa que está en otra terminal.
    for name in ["NO_COLOR", "TERM_PROGRAM", "TERM_PROGRAM_VERSION"] {
        cmd.env_remove(name);
    }
    // Para que los avisos de un Claude que corra aquí dentro digan de qué panel vienen.
    cmd.env("BRAKT_PANE", pane);
    cmd.env("TERM", "xterm-256color");
    cmd.env("COLORTERM", "truecolor");
    let child = pair
        .slave
        .spawn_command(cmd)
        .map_err(|e| format!("No se pudo iniciar el proceso: {e}"))?;
    drop(pair.slave);
    let reader = pair
        .master
        .try_clone_reader()
        .map_err(|e| format!("No se pudo leer del PTY: {e}"))?;
    let writer = pair
        .master
        .take_writer()
        .map_err(|e| format!("No se pudo escribir al PTY: {e}"))?;
    Ok(OpenPty {
        master: pair.master,
        child,
        reader,
        writer,
    })
}

/// Shell para las terminales normales: PowerShell 7 si está instalado; si no, Windows PowerShell.
///
/// Dentro de la terminal, `claude` queda envuelto en una función que le agrega los avisos de la
/// app (`--settings`). Así un Claude escrito a mano también cuenta como agente: muestra su
/// estado y se reanuda al reabrir la app.
///
/// Con `claude_args`, la terminal arranca ya dentro de `claude <args>` (para reanudar la sesión
/// que tenía al cerrar la app); al salir de Claude queda la terminal normal.
fn shell_command(claude_args: &[String]) -> CommandBuilder {
    let shell = find_in_path("pwsh.exe").unwrap_or_else(|| PathBuf::from("powershell.exe"));
    let mut cmd = CommandBuilder::new(shell);
    cmd.arg("-NoLogo");
    let settings = crate::hooks::agent_settings_file().ok();
    let script = shell_startup(settings.as_deref(), claude_args);
    if !script.is_empty() {
        cmd.arg("-NoExit");
        cmd.arg("-Command");
        cmd.arg(script);
    }
    cmd
}

/// Lo que PowerShell ejecuta al abrir: define el envoltorio de `claude` y, si se pide, lo lanza.
fn shell_startup(settings: Option<&str>, claude_args: &[String]) -> String {
    let mut parts = Vec::new();
    if let Some(settings) = settings {
        parts.push(claude_wrapper(settings));
    }
    if !claude_args.is_empty() {
        let quoted: Vec<String> = claude_args
            .iter()
            .map(|arg| format!("'{}'", arg.replace('\'', "''")))
            .collect();
        parts.push(format!("claude {}", quoted.join(" ")));
    }
    parts.join("; ")
}

/// Función de PowerShell que llama al `claude` real con los avisos de la app.
fn claude_wrapper(settings: &str) -> String {
    let settings = settings.replace('\'', "''");
    format!(
        "function claude {{ $real = Get-Command claude -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1; \
         if (-not $real) {{ Write-Error 'No se encontró claude en el PATH'; return }}; \
         & $real.Source --settings '{settings}' @args }}"
    )
}

/// Abre una terminal. `kind` = "claude" lanza `claude <args>`; "shell" abre PowerShell
/// (para correr comandos, ssh, git, etc.). `cwd` es la carpeta del proyecto, o la
/// carpeta del usuario si no se indica.
#[tauri::command]
pub fn pty_spawn(
    app: AppHandle,
    state: State<PtyState>,
    id: String,
    kind: String,
    cwd: Option<String>,
    args: Vec<String>,
    cols: u16,
    rows: u16,
) -> Result<(), String> {
    let cwd = match cwd {
        Some(cwd) => PathBuf::from(cwd),
        None => PathBuf::from(
            std::env::var_os("USERPROFILE").ok_or("No se encontró la carpeta del usuario")?,
        ),
    };
    let cwd_path = cwd.as_path();
    if !cwd_path.is_dir() {
        return Err(format!("La carpeta no existe: {}", cwd.display()));
    }
    let command = match kind.as_str() {
        "claude" => {
            // Los agentes abiertos desde la app avisan su estado (trabajando, espera, terminó)
            // sin tener que instalar nada en el proyecto. Si falla, se abre igual, sin avisos.
            let mut full = Vec::new();
            if let Ok(path) = crate::hooks::agent_settings_file() {
                full.push("--settings".to_string());
                full.push(path);
            }
            full.extend(args);
            claude_command(&full)
        }
        "shell" => shell_command(&args),
        other => return Err(format!("Tipo de terminal desconocido: {other}")),
    };
    let OpenPty {
        master,
        mut child,
        mut reader,
        writer,
    } = open_pty(command, cwd_path, &id, cols, rows)?;

    let killer = child.clone_killer();
    state.0.lock().map_err(|e| e.to_string())?.insert(
        id.clone(),
        PtySession {
            master,
            writer,
            killer,
        },
    );

    // Hilo lector: reenvía la salida del proceso al frontend.
    let output_app = app.clone();
    let output_id = id.clone();
    thread::spawn(move || {
        let mut buffer = [0u8; 8192];
        let mut pending: Vec<u8> = Vec::new();
        loop {
            match reader.read(&mut buffer) {
                Ok(0) | Err(_) => break,
                Ok(n) => {
                    pending.extend_from_slice(&buffer[..n]);
                    let data = take_valid_utf8(&mut pending);
                    if !data.is_empty() {
                        let payload = PtyOutput {
                            id: output_id.clone(),
                            data,
                        };
                        let _ = output_app.emit("pty-output", payload);
                    }
                }
            }
        }
    });

    // Hilo de espera: avisa cuando el proceso termina y libera el PTY.
    let sessions = state.0.clone();
    thread::spawn(move || {
        let _ = child.wait();
        // Pequeña espera para que el lector alcance a enviar la última salida.
        thread::sleep(Duration::from_millis(200));
        // La sesión se saca del mapa con el candado y se suelta ya sin él:
        // cerrar un ConPTY puede tardar y no debe bloquear a las demás terminales.
        let finished = sessions.lock().ok().and_then(|mut map| map.remove(&id));
        let _ = app.emit("pty-exit", id);
        drop(finished);
    });

    Ok(())
}

/// Envía al proceso lo que el usuario escribe.
#[tauri::command]
pub fn pty_write(state: State<PtyState>, id: String, data: String) -> Result<(), String> {
    let mut map = state.0.lock().map_err(|e| e.to_string())?;
    // Si la terminal ya terminó, escribir no es un error.
    let Some(session) = map.get_mut(&id) else {
        return Ok(());
    };
    session
        .writer
        .write_all(data.as_bytes())
        .and_then(|_| session.writer.flush())
        .map_err(|e| format!("No se pudo escribir a la terminal: {e}"))
}

#[tauri::command]
pub fn pty_resize(state: State<PtyState>, id: String, cols: u16, rows: u16) -> Result<(), String> {
    let map = state.0.lock().map_err(|e| e.to_string())?;
    let Some(session) = map.get(&id) else {
        return Ok(());
    };
    session
        .master
        .resize(pty_size(cols, rows))
        .map_err(|e| format!("No se pudo redimensionar la terminal: {e}"))
}

/// Termina el proceso de una terminal (al cerrar su pestaña).
#[tauri::command]
pub fn pty_kill(state: State<PtyState>, id: String) -> Result<(), String> {
    let session = state.0.lock().map_err(|e| e.to_string())?.remove(&id);
    if let Some(mut session) = session {
        // En un hilo aparte: matar el proceso y cerrar el ConPTY puede tardar,
        // y no debe congelar la interfaz.
        thread::spawn(move || {
            let _ = session.killer.kill();
            drop(session);
        });
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_split_utf8_for_next_read() {
        let bytes = "añ".as_bytes(); // 'ñ' ocupa 2 bytes
        let mut pending = bytes[..2].to_vec();
        assert_eq!(take_valid_utf8(&mut pending), "a");
        pending.push(bytes[2]);
        assert_eq!(take_valid_utf8(&mut pending), "ñ");
        assert!(pending.is_empty());
    }

    #[test]
    fn strips_cmd_special_characters() {
        assert_eq!(sanitize_for_cmd("lee \"a\" & borra\n%TODO%"), "lee a  borra TODO");
    }


    #[test]
    fn shell_startup_wraps_and_resumes_claude() {
        assert_eq!(shell_startup(None, &[]), "");
        let args = vec!["--resume".to_string(), "abc-123".to_string()];
        assert_eq!(shell_startup(None, &args), "claude '--resume' 'abc-123'");
        let script = shell_startup(Some(r"C:\it's\s.json"), &args);
        assert!(script.starts_with("function claude {"));
        assert!(script.contains(r"--settings 'C:\it''s\s.json' @args"));
        assert!(script.ends_with("; claude '--resume' 'abc-123'"));
    }
}
