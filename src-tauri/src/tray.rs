//! Ícono en la bandeja del sistema y manejo de las ventanas (principal y captura rápida).

use crate::time;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager};

const TRAY_ID: &str = "planner";

/// Muestra y enfoca la ventana principal (aunque estuviera oculta en la bandeja o minimizada).
pub fn show_main(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

/// Muestra la ventanita de captura rápida y le avisa para que recargue sus datos.
pub fn show_capture(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("capture") {
        let _ = window.center();
        let _ = window.show();
        let _ = window.set_focus();
        let _ = app.emit_to("capture", "capture-shown", ());
    }
}

/// Cierra (oculta) la captura rápida. La llama su propia ventana al guardar o cancelar.
#[tauri::command]
pub fn hide_capture(app: AppHandle) {
    if let Some(window) = app.get_webview_window("capture") {
        let _ = window.hide();
    }
}

/// Abre la ventana principal desde otra ventana (por ejemplo, tras una captura).
#[tauri::command]
pub fn focus_main(app: AppHandle) {
    show_main(&app);
}

/// Actualiza el texto que aparece al pasar el cursor por el ícono: muestra el cronómetro en marcha.
pub fn refresh_tooltip(app: &AppHandle) {
    let text = match time::get_timer() {
        Some(timer) => format!(
            "Planner — cronómetro: {} {} (desde {})",
            timer.tarea,
            timer.titulo,
            timer.inicio.get(11..16).unwrap_or("")
        ),
        None => "Planner".to_string(),
    };
    if let Some(tray) = app.tray_by_id(TRAY_ID) {
        let _ = tray.set_tooltip(Some(text));
    }
}

/// Crea el ícono de la bandeja con su menú.
pub fn build(app: &AppHandle) -> tauri::Result<()> {
    let open = MenuItem::with_id(app, "open", "Abrir Planner", true, None::<&str>)?;
    let capture = MenuItem::with_id(app, "capture", "Captura rápida", true, None::<&str>)?;
    let stop = MenuItem::with_id(app, "stop_timer", "Detener cronómetro", true, None::<&str>)?;
    let separator = PredefinedMenuItem::separator(app)?;
    let quit = MenuItem::with_id(app, "quit", "Salir", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&open, &capture, &stop, &separator, &quit])?;

    let mut builder = TrayIconBuilder::with_id(TRAY_ID)
        .tooltip("Planner")
        .menu(&menu)
        // Clic izquierdo abre la app; el menú sale con clic derecho.
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "open" => show_main(app),
            "capture" => show_capture(app),
            "stop_timer" => {
                let _ = time::stop_timer(app.clone(), false);
            }
            // Salir de verdad: cerrar la ventana solo la manda a la bandeja.
            "quit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                show_main(tray.app_handle());
            }
        });
    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }
    builder.build(app)?;
    refresh_tooltip(app);
    Ok(())
}
