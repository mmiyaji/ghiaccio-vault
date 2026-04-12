use std::path::PathBuf;

use ghiaccio_core::domain::{
    AssetArea, AssetInstance, AssetInstanceId, AssetInstanceKind, AssetInstanceStatus,
    MetadataStatus, OrganizationActionKind, OrganizationPreset, OrganizationPresetId,
    RetentionClass, ReviewStatus, ScanMode, StorageAvailability, StorageRole, StorageRoot,
    StorageRootId, StorageType, ThumbnailStatus, VideoAsset, VideoAssetId, VideoMetadata,
    WatchFolder, WatchFolderId,
};
use ghiaccio_db::{
    AssetInstanceRepository, AssetRepository, DatabaseLocation, PresetRepository, SqliteDatabase,
    StorageRepository,
};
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

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct InboxAssetRow {
    id: String,
    title: String,
    source_name: String,
    path: String,
    duration: String,
    resolution: String,
    review_status: String,
    tags: Vec<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct InboxOverviewData {
    assets: Vec<InboxAssetRow>,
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

fn seed_inbox_assets(database: &SqliteDatabase) -> Result<(), String> {
    if !database
        .list_inbox_assets()
        .map_err(|error| format!("failed to list inbox assets: {error}"))?
        .is_empty()
    {
        return Ok(());
    }

    let assets = vec![
        VideoAsset {
            id: VideoAssetId("asset-sample-001".into()),
            area: AssetArea::Inbox,
            review_status: ReviewStatus::New,
            retention_class: RetentionClass::Normal,
            imported_at_epoch_ms: 1_744_292_400_000,
            last_reviewed_at_epoch_ms: None,
            metadata_status: MetadataStatus::Ready,
            thumbnail_status: ThumbnailStatus::Ready,
            metadata: Some(VideoMetadata {
                duration_ms: Some(152_000),
                width: Some(1920),
                height: Some(1080),
                video_codec: Some("h264".into()),
                audio_codec: Some("aac".into()),
                container_format: Some("mp4".into()),
                bitrate: Some(8_500_000),
                raw_probe_json: None,
            }),
            primary_thumbnail_id: Some("thumb-sample-001".into()),
            tags: vec!["camera".into(), "family".into()],
            rating: None,
            comment: None,
        },
        VideoAsset {
            id: VideoAssetId("asset-sample-002".into()),
            area: AssetArea::Inbox,
            review_status: ReviewStatus::Deferred,
            retention_class: RetentionClass::Favorite,
            imported_at_epoch_ms: 1_744_295_100_000,
            last_reviewed_at_epoch_ms: Some(1_744_295_900_000),
            metadata_status: MetadataStatus::Ready,
            thumbnail_status: ThumbnailStatus::Ready,
            metadata: Some(VideoMetadata {
                duration_ms: Some(84_000),
                width: Some(3840),
                height: Some(2160),
                video_codec: Some("hevc".into()),
                audio_codec: Some("aac".into()),
                container_format: Some("mov".into()),
                bitrate: Some(22_000_000),
                raw_probe_json: None,
            }),
            primary_thumbnail_id: Some("thumb-sample-002".into()),
            tags: vec!["favorite".into(), "trip".into()],
            rating: Some(5),
            comment: Some("keep mirror copy".into()),
        },
        VideoAsset {
            id: VideoAssetId("asset-sample-003".into()),
            area: AssetArea::Inbox,
            review_status: ReviewStatus::Triaged,
            retention_class: RetentionClass::Normal,
            imported_at_epoch_ms: 1_744_300_500_000,
            last_reviewed_at_epoch_ms: Some(1_744_301_000_000),
            metadata_status: MetadataStatus::Ready,
            thumbnail_status: ThumbnailStatus::Queued,
            metadata: Some(VideoMetadata {
                duration_ms: Some(241_000),
                width: Some(1280),
                height: Some(720),
                video_codec: Some("h264".into()),
                audio_codec: Some("pcm_s16le".into()),
                container_format: Some("mxf".into()),
                bitrate: Some(50_000_000),
                raw_probe_json: None,
            }),
            primary_thumbnail_id: None,
            tags: vec!["capture".into()],
            rating: None,
            comment: Some("needs scene thumbnails".into()),
        },
    ];

    let instances = vec![
        AssetInstance {
            id: AssetInstanceId("instance-sample-001".into()),
            asset_id: VideoAssetId("asset-sample-001".into()),
            storage_root_id: StorageRootId("root-nas-inbox".into()),
            watch_folder_id: Some(WatchFolderId("watch-nas-incoming".into())),
            path: PathBuf::from(r"\\nas\videos\incoming\family\clip-001.mp4"),
            file_size_bytes: 154_000_000,
            kind: AssetInstanceKind::Primary,
            status: AssetInstanceStatus::Present,
            discovered_at_epoch_ms: 1_744_292_400_000,
            created_at_epoch_ms: 1_744_292_400_000,
        },
        AssetInstance {
            id: AssetInstanceId("instance-sample-002".into()),
            asset_id: VideoAssetId("asset-sample-002".into()),
            storage_root_id: StorageRootId("root-capture-ssd".into()),
            watch_folder_id: Some(WatchFolderId("watch-capture-drop".into())),
            path: PathBuf::from(r"D:\capture\drop\trip\favorite-cut.mov"),
            file_size_bytes: 460_000_000,
            kind: AssetInstanceKind::Primary,
            status: AssetInstanceStatus::Present,
            discovered_at_epoch_ms: 1_744_295_100_000,
            created_at_epoch_ms: 1_744_295_100_000,
        },
        AssetInstance {
            id: AssetInstanceId("instance-sample-003".into()),
            asset_id: VideoAssetId("asset-sample-003".into()),
            storage_root_id: StorageRootId("root-archive-usb".into()),
            watch_folder_id: Some(WatchFolderId("watch-archive-manual".into())),
            path: PathBuf::from(r"F:\camera-dump\import\session-003.mxf"),
            file_size_bytes: 1_800_000_000,
            kind: AssetInstanceKind::Primary,
            status: AssetInstanceStatus::Present,
            discovered_at_epoch_ms: 1_744_300_500_000,
            created_at_epoch_ms: 1_744_300_500_000,
        },
    ];

    for asset in &assets {
        database
            .upsert_asset(asset)
            .map_err(|error| format!("failed to seed asset {}: {error}", asset.id.0))?;
    }

    for instance in &instances {
        database
            .upsert_instance(instance)
            .map_err(|error| format!("failed to seed asset instance {}: {error}", instance.id.0))?;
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

fn review_status_label(status: ReviewStatus) -> &'static str {
    match status {
        ReviewStatus::New => "未確認",
        ReviewStatus::Triaged => "振り分け済み",
        ReviewStatus::Deferred => "保留",
        ReviewStatus::Organized => "整理済み",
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
    seed_inbox_assets(&database)?;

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
    seed_inbox_assets(&database)?;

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
    seed_inbox_assets(&database)?;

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

fn format_duration(duration_ms: Option<u64>) -> String {
    let total_seconds = duration_ms.unwrap_or(0) / 1000;
    let minutes = total_seconds / 60;
    let seconds = total_seconds % 60;
    format!("{minutes:02}:{seconds:02}")
}

fn format_resolution(metadata: &Option<VideoMetadata>) -> String {
    metadata
        .as_ref()
        .and_then(|metadata| metadata.width.zip(metadata.height))
        .map(|(width, height)| format!("{width}×{height}"))
        .unwrap_or_else(|| "未解析".into())
}

#[tauri::command]
fn inbox_overview(app: tauri::AppHandle) -> Result<InboxOverviewData, String> {
    let (database, _database_path) = app_database(&app)?;
    seed_dashboard_defaults(&database)?;
    seed_inbox_assets(&database)?;

    let storage_roots = database
        .list_storage_roots()
        .map_err(|error| format!("failed to load storage roots: {error}"))?;
    let assets = database
        .list_inbox_assets()
        .map_err(|error| format!("failed to load inbox assets: {error}"))?;

    let asset_rows = assets
        .into_iter()
        .map(|asset| {
            let instance = database
                .list_instances_for_asset(&asset.id)
                .map_err(|error| format!("failed to load asset instances: {error}"))?
                .into_iter()
                .next();

            let (source_name, path) = if let Some(instance) = instance {
                (
                    storage_root_name(&storage_roots, &instance.storage_root_id).to_string(),
                    instance.path.display().to_string(),
                )
            } else {
                ("Unknown".into(), String::new())
            };

            Ok::<InboxAssetRow, String>(InboxAssetRow {
                id: asset.id.0.clone(),
                title: instance_title(&path, &asset.id.0),
                source_name,
                path,
                duration: format_duration(
                    asset.metadata.as_ref().and_then(|meta| meta.duration_ms),
                ),
                resolution: format_resolution(&asset.metadata),
                review_status: review_status_label(asset.review_status).into(),
                tags: asset.tags.clone(),
            })
        })
        .collect::<Result<Vec<_>, _>>()?;

    Ok(InboxOverviewData { assets: asset_rows })
}

fn instance_title(path: &str, fallback: &str) -> String {
    PathBuf::from(path)
        .file_name()
        .and_then(|value| value.to_str())
        .map(ToOwned::to_owned)
        .unwrap_or_else(|| fallback.to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            app_summary,
            bootstrap_storage_state,
            dashboard_data,
            storage_configuration,
            inbox_overview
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
