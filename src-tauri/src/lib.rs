mod alerts;
mod claude_md;
mod claude_projects;
mod config;
mod conversations;
mod docs;
mod hooks;
mod milestones;
mod overview;
mod project;
mod pty;
mod reports;
mod search;
mod sessions;
mod tasks;
mod time;
mod tray;
mod watcher;

use tauri::{Manager, WindowEvent};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};

/// Registra el atajo global de captura rápida que esté en la configuración.
/// Si el atajo es inválido o ya lo usa otro programa, la app sigue sin él.
fn register_quick_capture(app: &tauri::AppHandle) {
    let shortcut = config::load_config()
        .map(|c| c.shortcuts.quick_capture)
        .unwrap_or_default();
    if shortcut.trim().is_empty() {
        return;
    }
    let result = app
        .global_shortcut()
        .on_shortcut(shortcut.as_str(), |app, _shortcut, event| {
            if event.state() == ShortcutState::Pressed {
                tray::show_capture(app);
            }
        });
    if let Err(error) = result {
        eprintln!("No se pudo registrar el atajo de captura rápida ({shortcut}): {error}");
    }
}

pub fn run() {
    tauri::Builder::default()
        // Una sola copia de la app: abrirla otra vez trae al frente la que ya corre
        // (útil cuando está escondida en la bandeja). Debe registrarse antes que los demás plugins.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            tray::show_main(app);
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .manage(watcher::WatcherState::default())
        .manage(pty::PtyState::default())
        .setup(|app| {
            let handle = app.handle().clone();
            tray::build(&handle)?;
            register_quick_capture(&handle);
            // Tareas de fondo: reportes programados, avisos de vencimiento y avisos de Claude Code.
            reports::start_scheduler(handle.clone());
            alerts::start(handle.clone());
            hooks::start_signal_poller(handle);
            Ok(())
        })
        .on_window_event(|window, event| {
            let WindowEvent::CloseRequested { api, .. } = event else {
                return;
            };
            // La captura rápida nunca se destruye: solo se esconde hasta el siguiente atajo.
            if window.label() != "main" {
                api.prevent_close();
                let _ = window.hide();
                return;
            }
            let close_to_tray = config::load_config()
                .map(|c| c.close_to_tray)
                .unwrap_or(false);
            if !close_to_tray {
                // Comportamiento normal: la X cierra la app entera. Hay que salir de forma
                // explícita porque la ventana oculta de captura la mantendría viva.
                window.app_handle().exit(0);
                return;
            }
            // Opción "esconder en la bandeja": la app sigue corriendo (terminales, cronómetro, reportes).
            api.prevent_close();
            let _ = window.hide();
            // Avisar una sola vez por ejecución, para que no parezca que la app se cerró.
            static NOTIFIED: std::sync::Once = std::sync::Once::new();
            let app = window.app_handle().clone();
            NOTIFIED.call_once(|| {
                alerts::notify(
                    &app,
                    "Planner sigue abierto",
                    "Está en la bandeja, junto al reloj. Clic en el ícono para abrirlo; clic derecho → Salir para cerrarlo.",
                );
            });
        })
        .invoke_handler(tauri::generate_handler![
            config::load_config,
            config::save_config,
            claude_projects::detect_claude_projects,
            project::project_info,
            project::init_planner,
            tasks::list_tasks,
            tasks::save_task,
            tasks::delete_task,
            milestones::list_milestones,
            milestones::save_milestones,
            overview::projects_snapshot,
            overview::projects_time,
            time::list_time_months,
            time::list_time,
            time::add_time,
            time::update_time,
            time::delete_time,
            time::get_timer,
            time::start_timer,
            time::stop_timer,
            reports::generate_report,
            reports::list_reports,
            reports::read_report,
            sessions::list_sessions,
            sessions::session_activity,
            conversations::list_conversations,
            conversations::save_conversation,
            docs::list_docs,
            docs::read_doc,
            docs::write_doc,
            docs::delete_doc,
            docs::read_external_text,
            pty::pty_spawn,
            pty::pty_write,
            pty::pty_resize,
            pty::pty_kill,
            search::search_index,
            claude_md::claude_md_status,
            claude_md::configure_claude_md,
            hooks::hooks_status,
            hooks::install_hooks,
            hooks::uninstall_hooks,
            tray::hide_capture,
            tray::focus_main,
            watcher::watch_project
        ])
        .run(tauri::generate_context!())
        .expect("error al iniciar la aplicación Planner");
}
