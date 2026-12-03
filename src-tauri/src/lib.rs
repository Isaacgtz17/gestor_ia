mod claude_projects;
mod config;
mod conversations;
mod docs;
mod milestones;
mod overview;
mod project;
mod pty;
mod reports;
mod sessions;
mod tasks;
mod time;
mod watcher;

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(watcher::WatcherState::default())
        .manage(pty::PtyState::default())
        .setup(|app| {
            // Programador de reportes: revisa cada minuto si toca generar alguno.
            reports::start_scheduler(app.handle().clone());
            Ok(())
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
            watcher::watch_project
        ])
        .run(tauri::generate_context!())
        .expect("error al iniciar la aplicación Planner");
}
