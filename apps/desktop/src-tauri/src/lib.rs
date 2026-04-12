use ghiaccio_core::domain::AssetArea;
use ghiaccio_db::{DatabaseLocation, SqliteDatabase};
use serde::Serialize;
use tauri::Manager;

#[tauri::command]
fn app_summary() -> String {
  format!(
    "Desktop shell is ready. First area: {:?}",
    AssetArea::Inbox
  )
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct BootstrapState {
  database_path: String,
  inbox_model: String,
  status: String,
}

#[tauri::command]
fn bootstrap_storage_state(app: tauri::AppHandle) -> Result<BootstrapState, String> {
  let app_data_dir = app
    .path()
    .app_data_dir()
    .map_err(|error| format!("failed to resolve app data dir: {error}"))?;

  std::fs::create_dir_all(&app_data_dir)
    .map_err(|error| format!("failed to create app data dir {}: {error}", app_data_dir.display()))?;

  let database_path = app_data_dir.join("ghiaccio-vault.sqlite3");
  let location = DatabaseLocation::new(database_path.clone());
  SqliteDatabase::open(&location)
    .map_err(|error| format!("failed to initialize sqlite database: {error}"))?;

  Ok(BootstrapState {
    database_path: database_path.display().to_string(),
    inbox_model: "Logical inbox backed by many watch folders".into(),
    status: "SQLite ready".into(),
  })
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
  tauri::Builder::default()
    .invoke_handler(tauri::generate_handler![app_summary, bootstrap_storage_state])
    .setup(|app| {
      if cfg!(debug_assertions) {
        app.handle().plugin(
          tauri_plugin_log::Builder::default()
            .level(log::LevelFilter::Info)
            .build(),
        )?;
      }
      Ok(())
    })
    .run(tauri::generate_context!())
    .expect("error while running tauri application");
}
