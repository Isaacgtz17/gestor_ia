mod claude_projects;
mod config;
mod milestones;
mod overview;
mod project;
mod tasks;
mod watcher;

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(watcher::WatcherState::default())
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
            watcher::watch_project
        ])
        .run(tauri::generate_context!())
        .expect("error al iniciar la aplicación Planner");
}
