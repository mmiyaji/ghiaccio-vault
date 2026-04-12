use std::path::PathBuf;

use ghiaccio_core::domain::{
    AssetArea, OrganizationActionKind, OrganizationPreset, OrganizationPresetId, ScanMode,
    StorageAvailability, StorageRole, StorageRoot, StorageRootId, StorageType, WatchFolder,
    WatchFolderId,
};
use ghiaccio_db::{DatabaseLocation, PresetRepository, SqliteDatabase, StorageRepository};
use serde::Serialize;
use tauri::Manager;

#[tauri::command]
fn app_summary() -> String {
    format!("Desktop shell is ready. First area: {:?}", AssetArea::Inbox)
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct BootstrapState {
    database_path: String,
    inbox_model: String,
    status: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct DashboardWatchSource {
    name: String,
    path: String,
    mode: String,
    status: String,
    assets: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct DashboardStorageTarget {
    name: String,
    note: String,
    path: String,
    policy: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct DashboardPreset {
    name: String,
    action: String,
    result: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct DashboardData {
    watch_sources: Vec<DashboardWatchSource>,
    storage_targets: Vec<DashboardStorageTarget>,
    presets: Vec<DashboardPreset>,
    scene_frames: Vec<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct StorageRootRow {
    name: String,
    role: String,
    storage_type: String,
    availability: String,
    writable: bool,
    path: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct WatchFolderRow {
    name: String,
    storage_root_name: String,
    area: String,
    scan_mode: String,
    enabled: bool,
    path: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct PresetRow {
    name: String,
    action: String,
    target: String,
    favorite_target: Option<String>,
    path_template: String,
    tags: Vec<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct StorageConfigurationData {
    storage_roots: Vec<StorageRootRow>,
    watch_folders: Vec<WatchFolderRow>,
    presets: Vec<PresetRow>,
}

fn app_database(app: &tauri::AppHandle) -> Result<(SqliteDatabase, PathBuf), String> {
    let app_data_dir = app
        .path()
        .app_data_dir()
        .map_err(|error| format!("failed to resolve app data dir: {error}"))?;

    std::fs::create_dir_all(&app_data_dir).map_err(|error| {
        format!(
            "failed to create app data dir {}: {error}",
            app_data_dir.display()
        )
    })?;

    let database_path = app_data_dir.join("ghiaccio-vault.sqlite3");
    let location = DatabaseLocation::new(database_path.clone());
    let database = SqliteDatabase::open(&location)
        .map_err(|error| format!("failed to initialize sqlite database: {error}"))?;

    Ok((database, database_path))
}

fn seed_dashboard_defaults(database: &SqliteDatabase) -> Result<(), String> {
    if !database
        .list_storage_roots()
        .map_err(|error| format!("failed to list storage roots: {error}"))?
        .is_empty()
    {
        return Ok(());
    }

    let roots = vec![
        StorageRoot {
            id: StorageRootId("root-nas-inbox".into()),
            name: "NAS Incoming".into(),
            root_path: PathBuf::from(r"\\nas\videos"),
            storage_type: StorageType::Network,
            role: StorageRole::InboxSource,
            availability: StorageAvailability::Online,
            writable: true,
        },
        StorageRoot {
            id: StorageRootId("root-capture-ssd".into()),
            name: "Capture SSD".into(),
            root_path: PathBuf::from(r"D:\capture"),
            storage_type: StorageType::Local,
            role: StorageRole::InboxSource,
            availability: StorageAvailability::Online,
            writable: true,
        },
        StorageRoot {
            id: StorageRootId("root-archive-usb".into()),
            name: "Archive USB".into(),
            root_path: PathBuf::from(r"F:\camera-dump"),
            storage_type: StorageType::External,
            role: StorageRole::InboxSource,
            availability: StorageAvailability::Unknown,
            writable: true,
        },
        StorageRoot {
            id: StorageRootId("root-library".into()),
            name: "Library".into(),
            root_path: PathBuf::from(r"E:\vault\library"),
            storage_type: StorageType::Local,
            role: StorageRole::Library,
            availability: StorageAvailability::Online,
            writable: true,
        },
        StorageRoot {
            id: StorageRootId("root-favorites".into()),
            name: "Favorites Mirror".into(),
            root_path: PathBuf::from(r"G:\vault-favorites"),
            storage_type: StorageType::External,
            role: StorageRole::FavoritesBackup,
            availability: StorageAvailability::Online,
            writable: true,
        },
    ];

    for root in &roots {
        database
            .save_storage_root(root)
            .map_err(|error| format!("failed to seed storage root {}: {error}", root.name))?;
    }

    let watch_folders = vec![
        WatchFolder {
            id: WatchFolderId("watch-nas-incoming".into()),
            storage_root_id: StorageRootId("root-nas-inbox".into()),
            path: PathBuf::from(r"\\nas\videos\incoming"),
            area: AssetArea::Inbox,
            scan_mode: ScanMode::Scheduled,
            enabled: true,
        },
        WatchFolder {
            id: WatchFolderId("watch-capture-drop".into()),
            storage_root_id: StorageRootId("root-capture-ssd".into()),
            path: PathBuf::from(r"D:\capture\drop"),
            area: AssetArea::Inbox,
            scan_mode: ScanMode::Watch,
            enabled: true,
        },
        WatchFolder {
            id: WatchFolderId("watch-archive-manual".into()),
            storage_root_id: StorageRootId("root-archive-usb".into()),
            path: PathBuf::from(r"F:\camera-dump\import"),
            area: AssetArea::Inbox,
            scan_mode: ScanMode::Manual,
            enabled: true,
        },
    ];

    for watch_folder in &watch_folders {
        database.save_watch_folder(watch_folder).map_err(|error| {
            format!(
                "failed to seed watch folder {}: {error}",
                watch_folder.path.display()
            )
        })?;
    }

    let presets = vec![
        OrganizationPreset {
            id: OrganizationPresetId("preset-by-shot-date".into()),
            name: "撮影日で整理".into(),
            target_storage_root_id: StorageRootId("root-library".into()),
            target_path_template: "{yyyy}/{mm}/{dd}".into(),
            default_tags: vec!["sorted".into(), "date-based".into()],
            naming_pattern: None,
            action: OrganizationActionKind::Move,
            favorite_target_storage_root_id: None,
            favorite_copy_enabled: false,
        },
        OrganizationPreset {
            id: OrganizationPresetId("preset-favorite-copy".into()),
            name: "お気に入りを別保管".into(),
            target_storage_root_id: StorageRootId("root-library".into()),
            target_path_template: "{category}/{yyyy}/{mm}".into(),
            default_tags: vec!["favorite-review".into()],
            naming_pattern: None,
            action: OrganizationActionKind::Move,
            favorite_target_storage_root_id: Some(StorageRootId("root-favorites".into())),
            favorite_copy_enabled: true,
        },
        OrganizationPreset {
            id: OrganizationPresetId("preset-hold-review".into()),
            name: "保留レビュー".into(),
            target_storage_root_id: StorageRootId("root-library".into()),
            target_path_template: "deferred/{yyyy}/{mm}".into(),
            default_tags: vec!["deferred".into()],
            naming_pattern: None,
            action: OrganizationActionKind::Copy,
            favorite_target_storage_root_id: None,
            favorite_copy_enabled: false,
        },
    ];

    for preset in &presets {
        database
            .save_preset(preset)
            .map_err(|error| format!("failed to seed preset {}: {error}", preset.name))?;
    }

    Ok(())
}

fn scan_mode_label(scan_mode: ScanMode) -> &'static str {
    match scan_mode {
        ScanMode::Watch => "ファイル監視",
        ScanMode::Scheduled => "定期スキャン",
        ScanMode::Manual => "手動",
    }
}

fn storage_status_label(availability: StorageAvailability) -> &'static str {
    match availability {
        StorageAvailability::Online => "Online",
        StorageAvailability::Offline => "Offline",
        StorageAvailability::Unknown => "要確認",
    }
}

fn storage_role_note(role: StorageRole) -> &'static str {
    match role {
        StorageRole::InboxSource => "未整理ソース",
        StorageRole::Library => "整理先ライブラリ",
        StorageRole::FavoritesBackup => "お気に入り退避先",
        StorageRole::Archive => "長期保管",
    }
}

fn storage_policy_label(role: StorageRole) -> &'static str {
    match role {
        StorageRole::InboxSource => "受け入れ専用",
        StorageRole::Library => "移動",
        StorageRole::FavoritesBackup => "コピー",
        StorageRole::Archive => "保管",
    }
}

fn preset_action_label(action: OrganizationActionKind, favorite_copy_enabled: bool) -> String {
    match (action, favorite_copy_enabled) {
        (OrganizationActionKind::Move, true) => "Move + Copy".into(),
        (OrganizationActionKind::Move, false) => "Move".into(),
        (OrganizationActionKind::Copy, true) => "Copy + Mirror".into(),
        (OrganizationActionKind::Copy, false) => "Copy".into(),
    }
}

fn asset_area_label(area: AssetArea) -> &'static str {
    match area {
        AssetArea::Inbox => "Inbox",
        AssetArea::Organized => "Organized",
    }
}

fn storage_type_label(storage_type: StorageType) -> &'static str {
    match storage_type {
        StorageType::Local => "Local",
        StorageType::External => "External",
        StorageType::Network => "Network",
    }
}

fn storage_root_name<'a>(storage_roots: &'a [StorageRoot], id: &StorageRootId) -> &'a str {
    storage_roots
        .iter()
        .find(|root| root.id == *id)
        .map(|root| root.name.as_str())
        .unwrap_or("Unknown")
}

#[tauri::command]
fn bootstrap_storage_state(app: tauri::AppHandle) -> Result<BootstrapState, String> {
    let (database, database_path) = app_database(&app)?;
    seed_dashboard_defaults(&database)?;

    Ok(BootstrapState {
        database_path: database_path.display().to_string(),
        inbox_model: "Logical inbox backed by many watch folders".into(),
        status: "SQLite ready".into(),
    })
}

#[tauri::command]
fn dashboard_data(app: tauri::AppHandle) -> Result<DashboardData, String> {
    let (database, _database_path) = app_database(&app)?;
    seed_dashboard_defaults(&database)?;

    let storage_roots = database
        .list_storage_roots()
        .map_err(|error| format!("failed to load storage roots: {error}"))?;
    let watch_folders = database
        .list_watch_folders()
        .map_err(|error| format!("failed to load watch folders: {error}"))?;
    let presets = database
        .list_presets()
        .map_err(|error| format!("failed to load presets: {error}"))?;

    let watch_sources = watch_folders
        .into_iter()
        .map(|watch_folder| {
            let root = storage_roots
                .iter()
                .find(|root| root.id == watch_folder.storage_root_id);

            DashboardWatchSource {
                name: root
                    .map(|storage_root| storage_root.name.clone())
                    .unwrap_or_else(|| watch_folder.id.0.clone()),
                path: watch_folder.path.display().to_string(),
                mode: scan_mode_label(watch_folder.scan_mode).into(),
                status: root
                    .map(|storage_root| storage_status_label(storage_root.availability).into())
                    .unwrap_or_else(|| "未登録".into()),
                assets: if watch_folder.enabled {
                    "初回スキャン待ち".into()
                } else {
                    "無効".into()
                },
            }
        })
        .collect();

    let storage_targets = storage_roots
        .into_iter()
        .filter(|storage_root| {
            matches!(
                storage_root.role,
                StorageRole::Library | StorageRole::FavoritesBackup | StorageRole::Archive
            )
        })
        .map(|storage_root| DashboardStorageTarget {
            name: storage_root.name,
            note: storage_role_note(storage_root.role).into(),
            path: storage_root.root_path.display().to_string(),
            policy: storage_policy_label(storage_root.role).into(),
        })
        .collect();

    let presets = presets
        .into_iter()
        .map(|preset| DashboardPreset {
            name: preset.name,
            action: preset_action_label(preset.action, preset.favorite_copy_enabled),
            result: if preset.favorite_copy_enabled {
                format!(
                    "{} -> {} + favorite copy",
                    preset.target_storage_root_id.0, preset.target_path_template
                )
            } else {
                format!(
                    "{} -> {}",
                    preset.target_storage_root_id.0, preset.target_path_template
                )
            },
        })
        .collect();

    Ok(DashboardData {
        watch_sources,
        storage_targets,
        presets,
        scene_frames: vec![
            "00:24".into(),
            "00:48".into(),
            "01:12".into(),
            "01:36".into(),
            "02:00".into(),
            "02:24".into(),
        ],
    })
}

#[tauri::command]
fn storage_configuration(app: tauri::AppHandle) -> Result<StorageConfigurationData, String> {
    let (database, _database_path) = app_database(&app)?;
    seed_dashboard_defaults(&database)?;

    let storage_roots = database
        .list_storage_roots()
        .map_err(|error| format!("failed to load storage roots: {error}"))?;
    let watch_folders = database
        .list_watch_folders()
        .map_err(|error| format!("failed to load watch folders: {error}"))?;
    let presets = database
        .list_presets()
        .map_err(|error| format!("failed to load presets: {error}"))?;

    let storage_root_rows = storage_roots
        .iter()
        .map(|root| StorageRootRow {
            name: root.name.clone(),
            role: storage_role_note(root.role).into(),
            storage_type: storage_type_label(root.storage_type).into(),
            availability: storage_status_label(root.availability).into(),
            writable: root.writable,
            path: root.root_path.display().to_string(),
        })
        .collect();

    let watch_folder_rows = watch_folders
        .iter()
        .map(|watch_folder| WatchFolderRow {
            name: watch_folder.id.0.clone(),
            storage_root_name: storage_root_name(&storage_roots, &watch_folder.storage_root_id)
                .into(),
            area: asset_area_label(watch_folder.area).into(),
            scan_mode: scan_mode_label(watch_folder.scan_mode).into(),
            enabled: watch_folder.enabled,
            path: watch_folder.path.display().to_string(),
        })
        .collect();

    let preset_rows = presets
        .iter()
        .map(|preset| PresetRow {
            name: preset.name.clone(),
            action: preset_action_label(preset.action, preset.favorite_copy_enabled),
            target: storage_root_name(&storage_roots, &preset.target_storage_root_id).into(),
            favorite_target: preset
                .favorite_target_storage_root_id
                .as_ref()
                .map(|id| storage_root_name(&storage_roots, id).to_string()),
            path_template: preset.target_path_template.clone(),
            tags: preset.default_tags.clone(),
        })
        .collect();

    Ok(StorageConfigurationData {
        storage_roots: storage_root_rows,
        watch_folders: watch_folder_rows,
        presets: preset_rows,
    })
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            app_summary,
            bootstrap_storage_state,
            dashboard_data,
            storage_configuration
        ])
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
