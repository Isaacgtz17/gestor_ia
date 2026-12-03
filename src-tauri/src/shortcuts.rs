//! Atajo global de captura rápida. Windows solo permite un dueño por atajo: si otro
//! programa ya lo usa, el registro falla y se guarda el motivo para mostrarlo en Ajustes.

use crate::config::load_config;
use crate::tray;
use std::sync::Mutex;
use tauri::AppHandle;
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};

/// Atajo que traía la primera versión. Choca con la app de escritorio de Claude.
pub const OLD_DEFAULT: &str = "Ctrl+Alt+Space";
pub const DEFAULT: &str = "Ctrl+Alt+N";

/// Motivo por el que no se pudo registrar el atajo actual (`None` = registrado bien).
static LAST_ERROR: Mutex<Option<String>> = Mutex::new(None);

fn remember(error: Option<String>) {
    if let Ok(mut last) = LAST_ERROR.lock() {
        *last = error;
    }
}

/// Registra el atajo, quitando antes el que hubiera.
fn register(app: &AppHandle, shortcut: &str) -> Result<(), String> {
    let manager = app.global_shortcut();
    let _ = manager.unregister_all();
    let shortcut = shortcut.trim();
    if shortcut.is_empty() {
        return Ok(()); // sin atajo: la captura se abre solo con su botón
    }
    manager
        .on_shortcut(shortcut, |app, _shortcut, event| {
            if event.state() == ShortcutState::Pressed {
                tray::show_capture(app);
            }
        })
        .map_err(|e| {
            format!("No se pudo usar \"{shortcut}\": probablemente lo tiene otro programa, o no es una combinación válida. ({e})")
        })
}

/// Al arrancar: registra el atajo guardado en la configuración.
pub fn register_from_config(app: &AppHandle) {
    let shortcut = load_config()
        .map(|c| c.shortcuts.quick_capture)
        .unwrap_or_else(|_| DEFAULT.to_string());
    remember(register(app, &shortcut).err());
}

/// Cambia el atajo en caliente (desde Ajustes). Devuelve error si no se pudo registrar.
#[tauri::command]
pub fn set_quick_capture_shortcut(app: AppHandle, shortcut: String) -> Result<(), String> {
    let result = register(&app, &shortcut);
    remember(result.clone().err());
    result
}

/// Problema con el atajo actual, si lo hay.
#[tauri::command]
pub fn quick_capture_error() -> Option<String> {
    LAST_ERROR.lock().ok().and_then(|last| last.clone())
}

/// Abre la captura rápida desde un botón de la app.
#[tauri::command]
pub fn open_capture(app: AppHandle) {
    tray::show_capture(&app);
}
