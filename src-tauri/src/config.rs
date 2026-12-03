//! Configuración global de la app: `%APPDATA%\planner\config.json`.

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProjectEntry {
    pub path: String,
    pub name: String,
    /// "claude" (detectado en ~/.claude/projects) o "manual".
    #[serde(default = "default_source")]
    pub source: String,
    #[serde(default)]
    pub hidden: bool,
    /// Campos desconocidos: se conservan al guardar.
    #[serde(flatten)]
    pub extra: Map<String, Value>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct ReportsConfig {
    /// Generar reportes automáticamente (diario y semanal).
    pub enabled: bool,
    pub daily_time: String,
    pub weekly_day: String,
    /// Campo del formato original. Lo que manda ahora es `ai_mode`.
    pub ai_summary: bool,
    /// Resumen redactado con IA: "off" (nunca), "manual" (solo al pedirlo) o "auto" (en cada reporte).
    pub ai_mode: String,
    /// Modelo para el resumen: "haiku" (el más barato), "sonnet", "opus"…
    pub ai_model: String,
    pub work_days: Vec<String>,
    #[serde(flatten)]
    pub extra: Map<String, Value>,
}

impl Default for ReportsConfig {
    fn default() -> Self {
        Self {
            enabled: true,
            daily_time: "18:00".into(),
            weekly_day: "friday".into(),
            ai_summary: true,
            // Por defecto la IA solo se usa cuando el usuario lo pide: cero tokens sin su permiso.
            ai_mode: "manual".into(),
            ai_model: "haiku".into(),
            work_days: ["mon", "tue", "wed", "thu", "fri"]
                .iter()
                .map(|d| d.to_string())
                .collect(),
            extra: Map::new(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct ShortcutsConfig {
    pub quick_capture: String,
    pub search: String,
    #[serde(flatten)]
    pub extra: Map<String, Value>,
}

impl Default for ShortcutsConfig {
    fn default() -> Self {
        Self {
            quick_capture: crate::shortcuts::DEFAULT.into(),
            search: "Ctrl+K".into(),
            extra: Map::new(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct AppConfig {
    pub projects: Vec<ProjectEntry>,
    pub theme: String,
    pub reports: ReportsConfig,
    pub shortcuts: ShortcutsConfig,
    /// Al cerrar la ventana: `true` la esconde en la bandeja (la app sigue corriendo);
    /// `false` cierra la app, como cualquier programa.
    #[serde(rename = "closeToTray")]
    pub close_to_tray: bool,
    #[serde(flatten)]
    pub extra: Map<String, Value>,
}

impl Default for AppConfig {
    fn default() -> Self {
        Self {
            projects: Vec::new(),
            theme: "dark".into(),
            reports: ReportsConfig::default(),
            shortcuts: ShortcutsConfig::default(),
            close_to_tray: false,
            extra: Map::new(),
        }
    }
}

fn default_source() -> String {
    "manual".into()
}

/// Carpeta global de la app: `%APPDATA%\planner`.
pub fn app_dir() -> Result<PathBuf, String> {
    let appdata = std::env::var_os("APPDATA")
        .ok_or_else(|| "No se encontró la variable de entorno APPDATA".to_string())?;
    Ok(PathBuf::from(appdata).join("planner"))
}

fn config_path() -> Result<PathBuf, String> {
    Ok(app_dir()?.join("config.json"))
}

/// Escritura atómica: escribe a un archivo temporal en la misma carpeta y luego
/// lo renombra sobre el destino, para no dejar nunca un archivo a medias.
pub fn write_atomic(path: &Path, contents: &[u8]) -> Result<(), String> {
    let dir = path
        .parent()
        .ok_or_else(|| format!("Ruta sin carpeta padre: {}", path.display()))?;
    fs::create_dir_all(dir).map_err(|e| format!("No se pudo crear {}: {e}", dir.display()))?;

    let file_name = path
        .file_name()
        .ok_or_else(|| format!("Ruta sin nombre de archivo: {}", path.display()))?
        .to_string_lossy();
    let tmp_path = dir.join(format!(".{file_name}.tmp"));

    let result = (|| -> std::io::Result<()> {
        let mut file = fs::File::create(&tmp_path)?;
        file.write_all(contents)?;
        file.sync_all()?;
        // En Windows, rename reemplaza el destino si ya existe.
        fs::rename(&tmp_path, path)
    })();

    result.map_err(|e| {
        let _ = fs::remove_file(&tmp_path);
        format!("No se pudo escribir {}: {e}", path.display())
    })
}

fn write_config(path: &Path, config: &AppConfig) -> Result<(), String> {
    let json = serde_json::to_string_pretty(config)
        .map_err(|e| format!("No se pudo serializar la configuración: {e}"))?;
    write_atomic(path, json.as_bytes())
}

fn load_from(path: &Path) -> Result<AppConfig, String> {
    if !path.exists() {
        // Primera ejecución: crear el archivo con valores por defecto.
        let config = AppConfig::default();
        write_config(path, &config)?;
        return Ok(config);
    }

    let text =
        fs::read_to_string(path).map_err(|e| format!("No se pudo leer {}: {e}", path.display()))?;
    // Quitar el BOM por si el archivo se editó con un editor que lo agrega.
    let text = text.trim_start_matches('\u{feff}');

    match serde_json::from_str::<AppConfig>(text) {
        Ok(mut config) => {
            // El atajo original choca con la app de escritorio de Claude: se pasa al nuevo.
            if config.shortcuts.quick_capture == crate::shortcuts::OLD_DEFAULT {
                config.shortcuts.quick_capture = crate::shortcuts::DEFAULT.into();
            }
            Ok(config)
        }
        Err(_) => {
            // JSON dañado: se respalda y se arranca con valores por defecto.
            let backup = path.with_extension("json.bak");
            fs::copy(path, &backup)
                .map_err(|e| format!("No se pudo respaldar la configuración dañada: {e}"))?;
            let config = AppConfig::default();
            write_config(path, &config)?;
            Ok(config)
        }
    }
}

/// Lee la configuración global; la crea si no existe.
#[tauri::command]
pub fn load_config() -> Result<AppConfig, String> {
    load_from(&config_path()?)
}

/// Guarda la configuración global completa.
#[tauri::command]
pub fn save_config(config: AppConfig) -> Result<(), String> {
    write_config(&config_path()?, &config)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_file(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("planner-test-{}-{name}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        dir.join("config.json")
    }

    #[test]
    fn creates_defaults_when_missing() {
        let path = temp_file("defaults");
        let config = load_from(&path).unwrap();
        assert_eq!(config.theme, "dark");
        assert_eq!(config.reports.daily_time, "18:00");
        assert!(path.exists());
    }

    #[test]
    fn keeps_unknown_fields_and_fills_missing() {
        let path = temp_file("unknown");
        write_atomic(&path, br#"{"theme":"light","futuro":{"a":1}}"#).unwrap();
        let config = load_from(&path).unwrap();
        assert_eq!(config.theme, "light");
        assert_eq!(config.shortcuts.search, "Ctrl+K");

        write_config(&path, &config).unwrap();
        let saved: Value = serde_json::from_str(&fs::read_to_string(&path).unwrap()).unwrap();
        assert_eq!(saved["futuro"]["a"], 1);
        assert_eq!(saved["reports"]["dailyTime"], "18:00");
    }

    #[test]
    fn backs_up_corrupt_file() {
        let path = temp_file("corrupt");
        write_atomic(&path, b"{ esto no es json").unwrap();
        let config = load_from(&path).unwrap();
        assert_eq!(config.theme, "dark");
        assert!(path.with_extension("json.bak").exists());
    }
}
