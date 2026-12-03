//! Notificaciones del sistema: tareas que vencen hoy o mañana (una vez al día).

use crate::config::load_config;
use crate::tasks::{read_tasks, tasks_dir};
use chrono::{Duration, NaiveDate};
use tauri::AppHandle;
use tauri_plugin_notification::NotificationExt;

/// Muestra una notificación de Windows. Si falla (permisos, sistema), se ignora.
pub fn notify(app: &AppHandle, title: &str, body: &str) {
    let _ = app.notification().builder().title(title).body(body).show();
}

/// Cuenta las tareas sin terminar que vencen hoy y mañana en los proyectos visibles.
/// Devuelve también hasta tres títulos de las de hoy, para el texto del aviso.
fn due_tasks(today: NaiveDate) -> (usize, usize, Vec<String>) {
    let Ok(config) = load_config() else {
        return (0, 0, Vec::new());
    };
    let today_text = today.to_string();
    let tomorrow_text = (today + Duration::days(1)).to_string();
    let (mut due_today, mut due_tomorrow, mut titles) = (0, 0, Vec::new());
    for project in config.projects.iter().filter(|p| !p.hidden) {
        for task in read_tasks(&tasks_dir(&project.path)).tasks {
            if task.meta.estado == "hecha" {
                continue;
            }
            match task.meta.fin.as_deref() {
                Some(fin) if fin == today_text => {
                    due_today += 1;
                    if titles.len() < 3 {
                        titles.push(format!("{} ({})", task.meta.titulo, project.name));
                    }
                }
                Some(fin) if fin == tomorrow_text => due_tomorrow += 1,
                _ => {}
            }
        }
    }
    (due_today, due_tomorrow, titles)
}

fn due_message(due_today: usize, due_tomorrow: usize, titles: &[String]) -> Option<String> {
    if due_today == 0 && due_tomorrow == 0 {
        return None;
    }
    let mut parts = Vec::new();
    if due_today > 0 {
        parts.push(format!("Hoy vencen {due_today}: {}", titles.join(", ")));
    }
    if due_tomorrow > 0 {
        parts.push(format!("Mañana vencen {due_tomorrow}."));
    }
    Some(parts.join(" "))
}

/// Revisa de vez en cuando; avisa una sola vez por día (al abrir la app y al cambiar de día).
pub fn start(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        let mut notified: Option<NaiveDate> = None;
        loop {
            let today = chrono::Local::now().date_naive();
            if notified != Some(today) {
                notified = Some(today);
                let result = tauri::async_runtime::spawn_blocking(move || due_tasks(today)).await;
                if let Ok((due_today, due_tomorrow, titles)) = result {
                    if let Some(body) = due_message(due_today, due_tomorrow, &titles) {
                        notify(&app, "Planner — tareas por vencer", &body);
                    }
                }
            }
            tokio::time::sleep(std::time::Duration::from_secs(600)).await;
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn message_only_when_something_is_due() {
        assert!(due_message(0, 0, &[]).is_none());
        let today = due_message(2, 0, &["Login (app)".into(), "Pagos (app)".into()]).unwrap();
        assert_eq!(today, "Hoy vencen 2: Login (app), Pagos (app)");
        assert_eq!(due_message(0, 3, &[]).unwrap(), "Mañana vencen 3.");
    }
}
