use std::collections::HashSet;
use std::env;
use std::fs;
use std::io::{self, Read, Seek};
use std::net::TcpListener;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};
#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

use axum::{
    body::{to_bytes, Body},
    middleware,
    extract::{Request, State},
    http::{header, HeaderValue, StatusCode},
    response::Response,
    routing::any,
    Router,
};
use chrono::{Local, TimeZone};
use ghiaccio_core::domain::{
    AssetArea, AssetInstance, AssetInstanceId, AssetInstanceKind, AssetInstanceStatus,
    MediaEnrichmentJob, MediaEnrichmentJobId, MediaEnrichmentJobKind,
    MediaEnrichmentJobStatus, MetadataStatus, OrganizationActionKind, OrganizationJob,
    OrganizationJobId, OrganizationJobStatus, OrganizationPreset, OrganizationPresetId,
    RetentionClass, ReviewStatus, ScanMode, ScanSession, ScanSessionId, ScanSessionStatus,
    StorageAvailability, StorageRole, StorageRoot, StorageRootId, StorageType, ThumbnailArtifact,
    ThumbnailKind, ThumbnailSource, ThumbnailStatus, VideoAsset, VideoAssetId, VideoMetadata,
    WatchFolder, WatchFolderId,
    MediaHealthStatus,
};
use ghiaccio_db::{
    AssetInstanceRepository, AssetRepository, DatabaseLocation, JobRepository,
    MediaEnrichmentRepository, PresetRepository, ScanSessionRepository, SettingsRepository,
    SqliteDatabase, StorageRepository, ThumbnailRepository,
};
use ghiaccio_media::{FfmpegInspector, FfmpegPaths, MediaInspector, ProbeRequest, ThumbnailRequest};
use ghiaccio_organizer::{plan_destination_relative_path, plan_organization};
use rand::RngCore;
use rand::rngs::OsRng;
use serde::{Deserialize, Serialize};
use serde_json::json;
use tauri::Manager;
use tauri::Emitter;
use tower_http::services::{ServeDir, ServeFile};
use zip::ZipArchive;

const FFMPEG_RELEASE_API_URL: &str = "https://api.github.com/repos/BtbN/FFmpeg-Builds/releases/latest";
const FFMPEG_USER_AGENT: &str = "ghiaccio-vault/0.1";
#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

#[tauri::command]
fn app_summary() -> String {
    format!("Desktop shell is ready. First area: {:?}", AssetArea::Inbox)
}

#[tauri::command]
fn desktop_service_configuration(app: tauri::AppHandle) -> Result<DesktopServiceConfig, String> {
    load_desktop_service_config(&app)
}

#[tauri::command]
fn desktop_service_status(app: tauri::AppHandle) -> Result<DesktopServiceStatus, String> {
    current_service_status(&app)
}

#[tauri::command]
fn save_desktop_service_configuration(
    app: tauri::AppHandle,
    input: DesktopServiceConfig,
) -> Result<OperationResult, String> {
    let config = DesktopServiceConfig {
        api_port: input.api_port.clamp(1024, 65535),
        web_port: input.web_port.clamp(1024, 65535),
        allow_lan_access: input.allow_lan_access,
        auto_launch_at_login: input.auto_launch_at_login,
        start_hidden_on_launch: input.start_hidden_on_launch,
    };
    save_desktop_service_config_to_disk(&app, &config)?;
    set_windows_auto_launch(config.auto_launch_at_login, config.start_hidden_on_launch)?;
    emit_service_status(&app);
    Ok(OperationResult {
        message: "Saved desktop controller settings".into(),
    })
}

#[tauri::command]
fn start_desktop_service(app: tauri::AppHandle) -> Result<OperationResult, String> {
    let api_result = match start_api_service_internal(&app) {
        Ok(result) => result,
        Err(error) => {
            set_last_controller_error(&app, &error);
            return Err(error);
        }
    };
    let web_result = match start_web_server_internal(&app) {
        Ok(result) => result,
        Err(error) => {
            set_last_controller_error(&app, &error);
            let _ = stop_api_service_internal(&app);
            return Err(error);
        }
    };
    Ok(OperationResult {
        message: format!("{}; {}", api_result.message, web_result.message),
    })
}

#[tauri::command]
fn stop_desktop_service(app: tauri::AppHandle) -> Result<OperationResult, String> {
    let api_result = stop_api_service_internal(&app).map_err(|error| {
        set_last_controller_error(&app, &error);
        error
    })?;
    let web_result = stop_web_server_internal(&app).map_err(|error| {
        set_last_controller_error(&app, &error);
        error
    })?;
    Ok(OperationResult {
        message: format!("{}; {}", api_result.message, web_result.message),
    })
}

#[tauri::command]
fn restart_desktop_service(app: tauri::AppHandle) -> Result<OperationResult, String> {
    let _ = stop_api_service_internal(&app);
    let _ = stop_web_server_internal(&app);
    let api_result = start_api_service_internal(&app).map_err(|error| {
        set_last_controller_error(&app, &error);
        error
    })?;
    let web_result = start_web_server_internal(&app).map_err(|error| {
        set_last_controller_error(&app, &error);
        error
    })?;
    Ok(OperationResult {
        message: format!("{}; {}", api_result.message, web_result.message),
    })
}

#[tauri::command]
fn open_desktop_service_browser(app: tauri::AppHandle) -> Result<OperationResult, String> {
    let config = load_desktop_service_config(&app)?;
    let url = format!("http://127.0.0.1:{}", config.web_port);
    if cfg!(target_os = "windows") {
        let mut command = Command::new("cmd");
        command.args(["/C", "start", "", &url]);
        hide_command_window(&mut command);
        command.spawn().map_err(|error| {
            let message = format!("failed to open browser: {error}");
            set_last_controller_error(&app, &message);
            message
        })?;
    } else {
        return Err("open browser is currently implemented for Windows only".into());
    }

    append_controller_log(&app, "INFO", format!("Opened browser at {url}"));
    Ok(OperationResult {
        message: format!("Opened browser at {url}"),
    })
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
    note: Option<String>,
    assets: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct DashboardStorageTarget {
    id: String,
    name: String,
    note: String,
    path: String,
    policy: String,
    status: String,
    status_note: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct DashboardPreset {
    id: String,
    name: String,
    action: String,
    result: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct DashboardJobSummary {
    queued: usize,
    running: usize,
    failed: usize,
    succeeded: usize,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct DashboardData {
    watch_sources: Vec<DashboardWatchSource>,
    storage_targets: Vec<DashboardStorageTarget>,
    presets: Vec<DashboardPreset>,
    scene_frames: Vec<String>,
    job_summary: DashboardJobSummary,
    scan_summary: DashboardScanSummary,
    media_summary: DashboardMediaSummary,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct DashboardScanSummary {
    status: String,
    files_scanned: u64,
    discovered_assets: u64,
    changed_assets: u64,
    unchanged_assets: u64,
    missing_assets: u64,
    enqueued_media_jobs: u64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct DashboardMediaSummary {
    queued: usize,
    running: usize,
    failed: usize,
    succeeded: usize,
    estimated_remaining_seconds: Option<u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct DesktopServiceConfig {
    api_port: u16,
    web_port: u16,
    allow_lan_access: bool,
    auto_launch_at_login: bool,
    start_hidden_on_launch: bool,
}

impl Default for DesktopServiceConfig {
    fn default() -> Self {
        Self {
            api_port: 43134,
            web_port: 1435,
            allow_lan_access: false,
            auto_launch_at_login: false,
            start_hidden_on_launch: true,
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct DesktopServiceStatus {
    running: bool,
    pid: Option<u32>,
    api_port: u16,
    api_url: String,
    health_ok: bool,
    web_running: bool,
    web_port: u16,
    web_url: String,
    web_health_ok: bool,
    allow_lan_access: bool,
    last_error: Option<String>,
    log_path: String,
    binary_path: Option<String>,
    web_root_path: Option<String>,
    auto_launch_at_login: bool,
    start_hidden_on_launch: bool,
}

#[derive(Clone)]
struct WebProxyState {
    api_port: u16,
    index_html_path: PathBuf,
    api_token: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct DesktopServiceConfigFile {
    api_port: u16,
    web_port: u16,
    allow_lan_access: bool,
    auto_launch_at_login: bool,
    start_hidden_on_launch: bool,
}

impl Default for DesktopServiceConfigFile {
    fn default() -> Self {
        let config = DesktopServiceConfig::default();
        Self {
            api_port: config.api_port,
            web_port: config.web_port,
            allow_lan_access: config.allow_lan_access,
            auto_launch_at_login: config.auto_launch_at_login,
            start_hidden_on_launch: config.start_hidden_on_launch,
        }
    }
}

impl From<DesktopServiceConfigFile> for DesktopServiceConfig {
    fn from(value: DesktopServiceConfigFile) -> Self {
        Self {
            api_port: value.api_port,
            web_port: value.web_port,
            allow_lan_access: value.allow_lan_access,
            auto_launch_at_login: value.auto_launch_at_login,
            start_hidden_on_launch: value.start_hidden_on_launch,
        }
    }
}

fn desktop_bind_host(config: &DesktopServiceConfig) -> &'static str {
    if config.allow_lan_access {
        "0.0.0.0"
    } else {
        "127.0.0.1"
    }
}

fn desktop_local_url(port: u16) -> String {
    format!("http://127.0.0.1:{port}")
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct StorageRootRow {
    id: String,
    name: String,
    role_key: String,
    role: String,
    storage_type: String,
    availability: String,
    effective_availability: String,
    availability_note: Option<String>,
    writable: bool,
    path: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct WatchFolderRow {
    id: String,
    storage_root_id: String,
    storage_root_name: String,
    area: String,
    scan_mode: String,
    enabled: bool,
    effective_availability: String,
    availability_note: Option<String>,
    path: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct PresetRow {
    id: String,
    name: String,
    action: String,
    target_storage_root_id: String,
    target: String,
    favorite_target_storage_root_id: Option<String>,
    favorite_target: Option<String>,
    path_template: String,
    tags: Vec<String>,
    favorite_copy_enabled: bool,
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
struct FolderTreeNode {
    name: String,
    full_path: String,
    relative_path: String,
    has_children: bool,
    children_loaded: bool,
    children: Vec<FolderTreeNode>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct InboxAssetRow {
    id: String,
    title: String,
    source_name: String,
    source_detail: String,
    source_key: String,
    path: String,
    file_available: bool,
    thumbnail_path: Option<String>,
    duration: String,
    imported_at_epoch_ms: Option<u64>,
    imported_at: String,
    file_timestamp_epoch_ms: Option<u64>,
    file_timestamp: String,
    resolution: String,
    media_health_status: String,
    media_health_note: Option<String>,
    review_status_key: String,
    review_status: String,
    tags: Vec<String>,
    retention_class: String,
    scene_label: String,
    summary: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct SceneThumbnailRow {
    id: String,
    path: String,
    time_ms: Option<u64>,
    is_primary: bool,
    pinned: bool,
    source: String,
    generated_at_epoch_ms: u64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct AssetDetailData {
    asset_id: String,
    scene_thumbnails: Vec<SceneThumbnailRow>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct InboxOverviewData {
    assets: Vec<InboxAssetRow>,
    presets: Vec<DashboardPreset>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct InboxPageData {
    assets: Vec<InboxAssetRow>,
    presets: Vec<DashboardPreset>,
    available_sources: Vec<InboxSourceOption>,
    total: usize,
    offset: usize,
    limit: usize,
    has_more: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct ReviewQueueData {
    assets: Vec<InboxAssetRow>,
    presets: Vec<DashboardPreset>,
    total: usize,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct InboxSourceOption {
    key: String,
    label: String,
    count: usize,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct OperationResult {
    message: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct JobExecutionResult {
    processed: usize,
    succeeded: usize,
    failed: usize,
    message: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct CreateStorageRootInput {
    id: Option<String>,
    name: String,
    path: String,
    storage_type: String,
    role: String,
    availability: String,
    writable: bool,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct CreateWatchFolderInput {
    id: Option<String>,
    name: String,
    storage_root_id: String,
    path: String,
    area: String,
    scan_mode: String,
    enabled: bool,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct DeleteStorageRootInput {
    id: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct DeleteWatchFolderInput {
    id: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct StorageRootFolderTreeInput {
    storage_root_id: String,
    relative_path: Option<String>,
    max_depth: Option<usize>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SaveStorageRootFolderSelectionInput {
    storage_root_id: String,
    include_root: bool,
    selected_relative_paths: Vec<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct CreatePresetInput {
    name: String,
    target_storage_root_id: String,
    target_path_template: String,
    action: String,
    favorite_target_storage_root_id: Option<String>,
    favorite_copy_enabled: bool,
    default_tags: Vec<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct QueueOrganizationInput {
    asset_id: String,
    preset_id: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RegenerateAssetInput {
    asset_id: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct OpenInExternalPlayerInput {
    asset_id: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct AssetDetailInput {
    asset_id: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SelectPrimaryThumbnailInput {
    asset_id: String,
    thumbnail_id: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct GenerateThumbnailAtInput {
    asset_id: String,
    time_seconds: u64,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ToggleThumbnailPinInput {
    asset_id: String,
    thumbnail_id: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RegenerateNonPrimaryThumbnailsInput {
    asset_id: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RegenerateAssetsInput {
    asset_ids: Vec<String>,
}

#[derive(Debug, Serialize, Deserialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
struct MediaToolsConfig {
    ffmpeg_path: String,
    ffprobe_path: String,
    ffmpeg_version: Option<String>,
    ffprobe_version: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
struct ScanFilterConfig {
    ignore_dotfiles: bool,
    min_file_size_mb: u64,
    ignored_name_prefixes: String,
}

#[derive(Debug, Clone, Copy)]
struct RuntimeTuningConfig {
    scan_concurrency: usize,
    media_concurrency: usize,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SaveMediaToolsInput {
    ffmpeg_path: String,
    ffprobe_path: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SaveScanFilterInput {
    ignore_dotfiles: bool,
    min_file_size_mb: u64,
    ignored_name_prefixes: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct InboxPageInput {
    offset: usize,
    limit: usize,
    sort_key: String,
    sort_direction: Option<String>,
    source_filter: Option<String>,
    review_filter: Option<String>,
    health_filter: Option<String>,
    search_query: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ApplyReviewDecisionInput {
    asset_id: String,
    preset_id: String,
    tags: Vec<String>,
    primary_thumbnail_id: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct DeferReviewAssetInput {
    asset_id: String,
}

#[derive(Debug, Deserialize)]
struct GithubRelease {
    assets: Vec<GithubAsset>,
}

#[derive(Debug, Deserialize)]
struct GithubAsset {
    name: String,
    browser_download_url: String,
}

struct AppContext {
    database: SqliteDatabase,
    app_data_dir: PathBuf,
    database_path: PathBuf,
}

#[derive(Default)]
struct DownloadState {
    media_tools_active: AtomicBool,
    cancel_media_tools: AtomicBool,
    scan_active: AtomicBool,
    media_queue_active: AtomicBool,
}

#[derive(Default)]
struct ServiceControllerState {
    child: Mutex<Option<std::process::Child>>,
    web_shutdown: Mutex<Option<tokio::sync::oneshot::Sender<()>>>,
    last_error: Mutex<Option<String>>,
    quitting: AtomicBool,
}

struct TrayMenuState {
    api_status_item: tauri::menu::MenuItem<tauri::Wry>,
    web_status_item: tauri::menu::MenuItem<tauri::Wry>,
    open_browser_item: tauri::menu::MenuItem<tauri::Wry>,
    start_item: tauri::menu::MenuItem<tauri::Wry>,
    restart_item: tauri::menu::MenuItem<tauri::Wry>,
    stop_item: tauri::menu::MenuItem<tauri::Wry>,
}

enum WorkerMode {
    Scan,
    Media,
    Organization,
    RegenerateThumbnails { asset_id: String },
    GenerateThumbnailAt { asset_id: String, time_seconds: u64 },
}

fn parse_worker_mode_args() -> Result<Option<(WorkerMode, PathBuf)>, String> {
    let mut worker_mode = None;
    let mut app_data_dir = None;
    let mut asset_id = None;
    let mut time_seconds = None;
    let mut args = env::args().skip(1);

    while let Some(arg) = args.next() {
        match arg.as_str() {
            "--worker-mode" => {
                let Some(value) = args.next() else {
                    return Err("missing value for --worker-mode".into());
                };
                worker_mode = Some(match value.as_str() {
                    "scan" => WorkerMode::Scan,
                    "media" => WorkerMode::Media,
                    "organization" => WorkerMode::Organization,
                    "regenerate-thumbnails" => WorkerMode::RegenerateThumbnails {
                        asset_id: String::new(),
                    },
                    "thumbnail-at" => WorkerMode::GenerateThumbnailAt {
                        asset_id: String::new(),
                        time_seconds: 0,
                    },
                    _ => return Err(format!("unsupported worker mode: {value}")),
                });
            }
            "--app-data-dir" => {
                let Some(value) = args.next() else {
                    return Err("missing value for --app-data-dir".into());
                };
                app_data_dir = Some(PathBuf::from(value));
            }
            "--asset-id" => {
                let Some(value) = args.next() else {
                    return Err("missing value for --asset-id".into());
                };
                asset_id = Some(value);
            }
            "--time-seconds" => {
                let Some(value) = args.next() else {
                    return Err("missing value for --time-seconds".into());
                };
                let parsed = value
                    .parse::<u64>()
                    .map_err(|error| format!("invalid --time-seconds: {error}"))?;
                time_seconds = Some(parsed);
            }
            _ => {}
        }
    }

    let worker_mode = match worker_mode {
        Some(WorkerMode::RegenerateThumbnails { .. }) => {
            let Some(asset_id) = asset_id else {
                return Err("missing --asset-id for regenerate-thumbnails mode".into());
            };
            Some(WorkerMode::RegenerateThumbnails { asset_id })
        }
        Some(WorkerMode::GenerateThumbnailAt { .. }) => {
            let Some(asset_id) = asset_id else {
                return Err("missing --asset-id for thumbnail-at mode".into());
            };
            let Some(time_seconds) = time_seconds else {
                return Err("missing --time-seconds for thumbnail-at mode".into());
            };
            Some(WorkerMode::GenerateThumbnailAt {
                asset_id,
                time_seconds,
            })
        }
        other => other,
    };

    match (worker_mode, app_data_dir) {
        (Some(mode), Some(dir)) => Ok(Some((mode, dir))),
        (None, None) => Ok(None),
        (Some(_), None) => Err("missing --app-data-dir for worker mode".into()),
        (None, Some(_)) => Err("missing --worker-mode".into()),
    }
}

fn should_start_hidden() -> bool {
    env::args().any(|arg| arg == "--start-hidden")
}

fn controller_settings_path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let app_data_dir = app
        .path()
        .app_data_dir()
        .map_err(|error| format!("failed to resolve app data dir: {error}"))?;
    fs::create_dir_all(&app_data_dir)
        .map_err(|error| format!("failed to create app data dir {}: {error}", app_data_dir.display()))?;
    Ok(app_data_dir.join("desktop-controller.json"))
}

fn controller_api_token_path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let app_data_dir = app
        .path()
        .app_data_dir()
        .map_err(|error| format!("failed to resolve app data dir: {error}"))?;
    fs::create_dir_all(&app_data_dir)
        .map_err(|error| format!("failed to create app data dir {}: {error}", app_data_dir.display()))?;
    Ok(app_data_dir.join("desktop-controller-api.token"))
}

fn generate_api_token() -> String {
    let mut bytes = [0u8; 32];
    OsRng.fill_bytes(&mut bytes);
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
}

fn load_or_create_controller_api_token(app: &tauri::AppHandle) -> Result<String, String> {
    let path = controller_api_token_path(app)?;
    if let Ok(raw) = fs::read_to_string(&path) {
        let token = raw.trim();
        if !token.is_empty() {
            return Ok(token.to_string());
        }
    }
    let token = generate_api_token();
    fs::write(&path, &token)
        .map_err(|error| format!("failed to write API token {}: {error}", path.display()))?;
    Ok(token)
}

fn controller_log_path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let app_data_dir = app
        .path()
        .app_data_dir()
        .map_err(|error| format!("failed to resolve app data dir: {error}"))?;
    fs::create_dir_all(&app_data_dir)
        .map_err(|error| format!("failed to create app data dir {}: {error}", app_data_dir.display()))?;
    Ok(app_data_dir.join("desktop-controller.log"))
}

fn append_controller_log(app: &tauri::AppHandle, level: &str, message: impl AsRef<str>) {
    let Ok(path) = controller_log_path(app) else {
        return;
    };
    let timestamp = Local::now().format("%Y-%m-%d %H:%M:%S").to_string();
    let line = format!("[{timestamp}] [{level}] {}\n", message.as_ref());
    let _ = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(path)
        .and_then(|mut file| std::io::Write::write_all(&mut file, line.as_bytes()));
}

fn set_last_controller_error(app: &tauri::AppHandle, message: impl Into<String>) {
    let message = message.into();
    if let Ok(mut guard) = app.state::<ServiceControllerState>().last_error.lock() {
        *guard = Some(message.clone());
    }
    append_controller_log(app, "ERROR", &message);
}

fn clear_last_controller_error(app: &tauri::AppHandle) {
    if let Ok(mut guard) = app.state::<ServiceControllerState>().last_error.lock() {
        *guard = None;
    }
}

#[cfg(target_os = "windows")]
fn hide_command_window(command: &mut Command) {
    command.creation_flags(CREATE_NO_WINDOW);
}

#[cfg(not(target_os = "windows"))]
fn hide_command_window(_command: &mut Command) {}

fn load_desktop_service_config(app: &tauri::AppHandle) -> Result<DesktopServiceConfig, String> {
    let path = controller_settings_path(app)?;
    if !path.exists() {
        return Ok(DesktopServiceConfig::default());
    }
    let raw = fs::read_to_string(&path)
        .map_err(|error| format!("failed to read desktop controller settings {}: {error}", path.display()))?;
    serde_json::from_str::<DesktopServiceConfigFile>(&raw)
        .map(Into::into)
        .map_err(|error| format!("failed to parse desktop controller settings {}: {error}", path.display()))
}

fn save_desktop_service_config_to_disk(
    app: &tauri::AppHandle,
    config: &DesktopServiceConfig,
) -> Result<(), String> {
    let path = controller_settings_path(app)?;
    let payload = serde_json::to_string_pretty(config)
        .map_err(|error| format!("failed to serialize desktop controller settings: {error}"))?;
    fs::write(&path, payload)
        .map_err(|error| format!("failed to write desktop controller settings {}: {error}", path.display()))
}

fn current_desktop_command(enable_hidden_flag: bool) -> Result<String, String> {
    let exe = env::current_exe().map_err(|error| format!("failed to resolve current exe: {error}"))?;
    let mut command = format!("\"{}\"", exe.display());
    if enable_hidden_flag {
        command.push_str(" --start-hidden");
    }
    Ok(command)
}

fn set_windows_auto_launch(enable: bool, start_hidden: bool) -> Result<(), String> {
    if !cfg!(target_os = "windows") {
        return Ok(());
    }

    let value_name = "GhiaccioVaultController";
    if enable {
        let value = current_desktop_command(start_hidden)?;
        let status = Command::new("reg")
            .args([
                "add",
                r"HKCU\Software\Microsoft\Windows\CurrentVersion\Run",
                "/v",
                value_name,
                "/t",
                "REG_SZ",
                "/d",
                &value,
                "/f",
            ])
            .status()
            .map_err(|error| format!("failed to configure Windows auto launch: {error}"))?;
        if !status.success() {
            return Err("failed to configure Windows auto launch".into());
        }
    } else {
        let status = Command::new("reg")
            .args([
                "delete",
                r"HKCU\Software\Microsoft\Windows\CurrentVersion\Run",
                "/v",
                value_name,
                "/f",
            ])
            .status()
            .map_err(|error| format!("failed to remove Windows auto launch: {error}"))?;
        if !status.success() {
            return Ok(());
        }
    }
    Ok(())
}

fn resolve_api_executable_path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let mut candidates = Vec::<PathBuf>::new();
    if let Ok(current_exe) = env::current_exe() {
        if let Some(dir) = current_exe.parent() {
            candidates.push(dir.join("ghiaccio-api.exe"));
            candidates.push(dir.join("resources").join("ghiaccio-api.exe"));
        }
    }
    if let Ok(resource_dir) = app.path().resource_dir() {
        candidates.push(
            resource_dir
                .join("bundle-resources")
                .join("api")
                .join("ghiaccio-api.exe"),
        );
        candidates.push(resource_dir.join("ghiaccio-api.exe"));
    }
    if let Ok(current_dir) = env::current_dir() {
        candidates.push(current_dir.join("run").join("ghiaccio-api.exe"));
        candidates.push(current_dir.join("ghiaccio-api.exe"));
    }

    candidates
        .into_iter()
        .find(|candidate| candidate.exists())
        .or_else(|| {
            app.path()
                .resource_dir()
                .ok()
                .and_then(|resource_dir| find_file_recursively(&resource_dir, "ghiaccio-api.exe", 6))
        })
        .ok_or_else(|| "failed to locate ghiaccio-api.exe for desktop controller".to_string())
}

fn resolve_web_dist_path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let mut candidates = Vec::<PathBuf>::new();
    if let Ok(current_dir) = env::current_dir() {
        candidates.push(current_dir.join("apps").join("web").join("dist"));
        candidates.push(current_dir.join("dist"));
    }
    if let Ok(resource_dir) = app.path().resource_dir() {
        candidates.push(
            resource_dir
                .join("bundle-resources")
                .join("web")
                .join("dist"),
        );
        candidates.push(resource_dir.join("dist"));
        candidates.push(resource_dir.join("resources").join("dist"));
    }
    if let Ok(current_exe) = env::current_exe() {
        if let Some(dir) = current_exe.parent() {
            candidates.push(dir.join("resources").join("dist"));
            candidates.push(dir.join("dist"));
        }
    }

    candidates
        .into_iter()
        .find(|candidate| candidate.join("index.html").exists())
        .or_else(|| {
            app.path()
                .resource_dir()
                .ok()
                .and_then(|resource_dir| find_directory_with_file_recursively(&resource_dir, "index.html", 6))
        })
        .ok_or_else(|| "failed to locate bundled web dist for desktop controller".to_string())
}

fn find_file_recursively(root: &Path, file_name: &str, depth: usize) -> Option<PathBuf> {
    if depth == 0 {
        return None;
    }
    let entries = fs::read_dir(root).ok()?;
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_file()
            && path
                .file_name()
                .and_then(|name| name.to_str())
                .is_some_and(|name| name.eq_ignore_ascii_case(file_name))
        {
            return Some(path);
        }
        if path.is_dir() {
            if let Some(found) = find_file_recursively(&path, file_name, depth - 1) {
                return Some(found);
            }
        }
    }
    None
}

fn find_directory_with_file_recursively(root: &Path, file_name: &str, depth: usize) -> Option<PathBuf> {
    if depth == 0 {
        return None;
    }
    if root.join(file_name).exists() {
        return Some(root.to_path_buf());
    }
    let entries = fs::read_dir(root).ok()?;
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_dir() {
            if let Some(found) = find_directory_with_file_recursively(&path, file_name, depth - 1) {
                return Some(found);
            }
        }
    }
    None
}

async fn proxy_api_request(
    State(state): State<WebProxyState>,
    request: Request<Body>,
) -> Result<Response<Body>, StatusCode> {
    let (parts, body) = request.into_parts();
    let path_and_query = parts
        .uri
        .path_and_query()
        .map(|value| value.as_str())
        .unwrap_or("/");
    let target_url = format!("{}{}", desktop_local_url(state.api_port), path_and_query);

    let client = reqwest::Client::builder()
        .build()
        .map_err(|_| StatusCode::BAD_GATEWAY)?;
    let method = reqwest::Method::from_bytes(parts.method.as_str().as_bytes())
        .map_err(|_| StatusCode::BAD_GATEWAY)?;
    let body_bytes = to_bytes(body, usize::MAX)
        .await
        .map_err(|_| StatusCode::BAD_GATEWAY)?;

    let mut upstream = client.request(method, target_url);
    for (name, value) in parts.headers.iter() {
        if name.as_str().eq_ignore_ascii_case("host")
            || name.as_str().eq_ignore_ascii_case("authorization")
            || name.as_str().eq_ignore_ascii_case("x-ghiaccio-api-token")
        {
            continue;
        }
        upstream = upstream.header(name, value);
    }
    let upstream_response = upstream
        .bearer_auth(&state.api_token)
        .body(body_bytes)
        .send()
        .await
        .map_err(|_| StatusCode::BAD_GATEWAY)?;

    let status = upstream_response.status();
    let headers = upstream_response.headers().clone();
    let response_stream = upstream_response.bytes_stream();

    let mut response = Response::builder().status(status);
    if let Some(header_map) = response.headers_mut() {
        for (name, value) in headers.iter() {
            if name.as_str().eq_ignore_ascii_case("transfer-encoding") {
                continue;
            }
            header_map.insert(name, value.clone());
        }
    }

    response
        .body(Body::from_stream(response_stream))
        .map_err(|_| StatusCode::BAD_GATEWAY)
}

async fn desktop_runtime_config_js(
    State(_state): State<WebProxyState>,
    request: Request,
) -> Result<Response<Body>, StatusCode> {
    let host = request
        .headers()
        .get(header::HOST)
        .and_then(|value| value.to_str().ok())
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .unwrap_or("127.0.0.1");
    let api_base_url = format!("http://{host}");
    let payload = format!(
        "window.__GHIACCIO_API_BASE_URL__ = {};",
        serde_json::to_string(&api_base_url).map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?
    );
    Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, "application/javascript; charset=utf-8")
        .body(Body::from(payload))
        .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)
}

async fn desktop_index_html(
    State(state): State<WebProxyState>,
) -> Result<Response<Body>, StatusCode> {
    let original = tokio::fs::read_to_string(&state.index_html_path)
        .await
        .map_err(|_| StatusCode::NOT_FOUND)?;
    let injected = if original.contains("/desktop-runtime-config.js") {
        original
    } else if let Some(script_index) = original.find("<script type=\"module\"") {
        let mut html = String::with_capacity(original.len() + 64);
        html.push_str(&original[..script_index]);
        html.push_str("    <script src=\"/desktop-runtime-config.js\"></script>\n");
        html.push_str(&original[script_index..]);
        html
    } else if let Some(head_end) = original.find("</head>") {
        let mut html = String::with_capacity(original.len() + 64);
        html.push_str(&original[..head_end]);
        html.push_str("    <script src=\"/desktop-runtime-config.js\"></script>\n");
        html.push_str(&original[head_end..]);
        html
    } else {
        original
    };

    Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, "text/html; charset=utf-8")
        .body(Body::from(injected))
        .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)
}

async fn apply_desktop_cache_headers(mut response: Response) -> Response {
    let headers = response.headers_mut();
    headers.insert(
        header::CACHE_CONTROL,
        HeaderValue::from_static("no-store, no-cache, must-revalidate, max-age=0"),
    );
    headers.insert(header::PRAGMA, HeaderValue::from_static("no-cache"));
    headers.insert(header::EXPIRES, HeaderValue::from_static("0"));
    response
}

fn start_web_server_internal(app: &tauri::AppHandle) -> Result<OperationResult, String> {
    let config = load_desktop_service_config(app)?;
    let state = app.state::<ServiceControllerState>();

    if state
        .web_shutdown
        .lock()
        .map_err(|_| "failed to lock web service controller state")?
        .is_some()
    {
        return Ok(OperationResult {
            message: format!("Web server already running on port {}", config.web_port),
        });
    }

    let web_root = resolve_web_dist_path(app)?;
    let api_token = load_or_create_controller_api_token(app)?;
    let bind_host = desktop_bind_host(&config);
    let std_listener = TcpListener::bind((bind_host, config.web_port))
        .map_err(|error| format!("failed to bind web server on {bind_host}:{}: {error}", config.web_port))?;
    std_listener
        .set_nonblocking(true)
        .map_err(|error| format!("failed to set nonblocking web listener: {error}"))?;

    let index_file = web_root.join("index.html");
    let router = Router::new()
        .route("/", any(desktop_index_html))
        .route("/index.html", any(desktop_index_html))
        .route("/desktop-runtime-config.js", any(desktop_runtime_config_js))
        .route("/health", any(proxy_api_request))
        .route("/version", any(proxy_api_request))
        .route("/api/{*path}", any(proxy_api_request))
        .with_state(WebProxyState {
            api_port: config.api_port,
            index_html_path: index_file.clone(),
            api_token,
        })
        .fallback_service(
            ServeDir::new(&web_root)
                .not_found_service(ServeFile::new(index_file)),
        )
        .layer(middleware::map_response(apply_desktop_cache_headers));
    let (shutdown_tx, shutdown_rx) = tokio::sync::oneshot::channel::<()>();
    let app_handle = app.clone();
    tauri::async_runtime::spawn(async move {
        let listener = match tokio::net::TcpListener::from_std(std_listener) {
            Ok(listener) => listener,
            Err(error) => {
                append_controller_log(
                    &app_handle,
                    "ERROR",
                    format!("failed to create web listener inside runtime: {error}"),
                );
                return;
            }
        };
        let _ = axum::serve(listener, router)
            .with_graceful_shutdown(async {
                let _ = shutdown_rx.await;
            })
            .await;
        emit_service_status(&app_handle);
    });

    *state
        .web_shutdown
        .lock()
        .map_err(|_| "failed to lock web service controller state")? = Some(shutdown_tx);
    append_controller_log(
        app,
        "INFO",
        format!(
            "Started web server on {} ({bind_host}) using {}",
            config.web_port,
            web_root.display()
        ),
    );
    emit_service_status(app);
    Ok(OperationResult {
        message: format!("Started web server on port {}", config.web_port),
    })
}

fn stop_web_server_internal(app: &tauri::AppHandle) -> Result<OperationResult, String> {
    let state = app.state::<ServiceControllerState>();
    let mut guard = state
        .web_shutdown
        .lock()
        .map_err(|_| "failed to lock web service controller state")?;
    let Some(shutdown) = guard.take() else {
        return Ok(OperationResult {
            message: "Web server is not running".into(),
        });
    };
    let _ = shutdown.send(());
    append_controller_log(app, "INFO", "Stopped web server");
    drop(guard);
    emit_service_status(app);
    Ok(OperationResult {
        message: "Stopped web server".into(),
    })
}

fn current_service_status(app: &tauri::AppHandle) -> Result<DesktopServiceStatus, String> {
    let config = load_desktop_service_config(app)?;
    let state = app.state::<ServiceControllerState>();

    let mut child_guard = state.child.lock().map_err(|_| "failed to lock service controller state")?;
    let mut running = false;
    let mut pid = None;
    if let Some(child) = child_guard.as_mut() {
        match child.try_wait() {
            Ok(Some(status)) => {
                *state
                    .last_error
                    .lock()
                    .map_err(|_| "failed to lock service controller error state")? =
                    Some(format!("API exited with status {status}"));
                *child_guard = None;
            }
            Ok(None) => {
                running = true;
                pid = Some(child.id());
            }
            Err(error) => {
                *state
                    .last_error
                    .lock()
                    .map_err(|_| "failed to lock service controller error state")? =
                    Some(format!("failed to inspect API process: {error}"));
                *child_guard = None;
            }
        }
    }

    let api_url = format!("http://127.0.0.1:{}", config.api_port);
    let api_token = load_or_create_controller_api_token(app)?;
    let health_ok = reqwest::blocking::Client::builder()
        .timeout(std::time::Duration::from_millis(800))
        .build()
        .ok()
        .and_then(|client| {
            client
                .get(format!("{api_url}/health"))
                .bearer_auth(&api_token)
                .send()
                .ok()
        })
        .map(|response| response.status().is_success())
        .unwrap_or(false);
    let web_url = format!("http://127.0.0.1:{}", config.web_port);
    let tracked_web_running = state
        .web_shutdown
        .lock()
        .map_err(|_| "failed to lock web service controller state")?
        .is_some();
    let web_health_ok = reqwest::blocking::Client::builder()
        .timeout(std::time::Duration::from_millis(800))
        .build()
        .ok()
        .and_then(|client| client.get(&web_url).send().ok())
        .map(|response| response.status().is_success())
        .unwrap_or(false);
    if !running && health_ok {
        running = true;
    }
    let web_running = tracked_web_running || web_health_ok;

    let last_error = state
        .last_error
        .lock()
        .map_err(|_| "failed to lock service controller error state")?
        .clone();
    let log_path = controller_log_path(app)
        .map(|path| path.to_string_lossy().to_string())
        .unwrap_or_else(|_| "unavailable".into());
    let binary_path = resolve_api_executable_path(app)
        .ok()
        .map(|path| path.to_string_lossy().to_string());
    let web_root_path = resolve_web_dist_path(app)
        .ok()
        .map(|path| path.to_string_lossy().to_string());

    Ok(DesktopServiceStatus {
        running,
        pid,
        api_port: config.api_port,
        api_url,
        health_ok,
        web_running,
        web_port: config.web_port,
        web_url,
        web_health_ok,
        allow_lan_access: config.allow_lan_access,
        last_error,
        log_path,
        binary_path,
        web_root_path,
        auto_launch_at_login: config.auto_launch_at_login,
        start_hidden_on_launch: config.start_hidden_on_launch,
    })
}

fn emit_service_status(app: &tauri::AppHandle) {
    if let Ok(status) = current_service_status(app) {
        let _ = app.emit("desktop-service-status", &status);
        if let Some(tray) = app.tray_by_id("service-tray") {
            let tooltip = if status.running || status.web_running {
                format!(
                    "API {} | Web {}",
                    if status.running { &status.api_url } else { "stopped" },
                    if status.web_running { &status.web_url } else { "stopped" }
                )
            } else {
                format!(
                    "Ghiaccio Vault services stopped (API {}, Web {})",
                    status.api_port, status.web_port
                )
            };
            let _ = tray.set_tooltip(Some(tooltip));
        }
        if let Some(menu) = app.try_state::<TrayMenuState>() {
            let api_label = if status.running {
                format!("API: Running on {}", status.api_port)
            } else {
                format!("API: Stopped ({})", status.api_port)
            };
            let web_label = if status.web_running {
                format!("Web: Running on {}", status.web_port)
            } else {
                format!("Web: Stopped ({})", status.web_port)
            };
            let any_running = status.running || status.web_running;
            let _ = menu.api_status_item.set_text(api_label);
            let _ = menu.web_status_item.set_text(web_label);
            let _ = menu.open_browser_item.set_enabled(status.web_running || status.web_health_ok);
            let _ = menu.start_item.set_enabled(!any_running);
            let _ = menu.restart_item.set_enabled(any_running);
            let _ = menu.stop_item.set_enabled(any_running);
        }
    }
}

fn start_api_service_internal(app: &tauri::AppHandle) -> Result<OperationResult, String> {
    let config = load_desktop_service_config(app)?;
    let state = app.state::<ServiceControllerState>();

    {
        let mut child_guard = state.child.lock().map_err(|_| "failed to lock service controller state")?;
        if let Some(child) = child_guard.as_mut() {
            if child.try_wait().map_err(|error| format!("failed to inspect API process: {error}"))?.is_none() {
                return Ok(OperationResult {
                    message: format!("API already running on port {}", config.api_port),
                });
            }
            *child_guard = None;
        }
    }

    let api_exe = resolve_api_executable_path(app)?;
    let api_token = load_or_create_controller_api_token(app)?;
    let working_dir = api_exe
        .parent()
        .map(Path::to_path_buf)
        .unwrap_or_else(|| PathBuf::from("."));
    let mut command = Command::new(&api_exe);
    command
        .arg("--host")
        .arg(desktop_bind_host(&config))
        .arg("--port")
        .arg(config.api_port.to_string())
        .current_dir(working_dir)
        .env("GHIACCIO_API_TOKEN", &api_token)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    hide_command_window(&mut command);
    let child = command
        .spawn()
        .map_err(|error| format!("failed to start API service {}: {error}", api_exe.display()))?;

    let pid = child.id();
    *state.child.lock().map_err(|_| "failed to lock service controller state")? = Some(child);
    clear_last_controller_error(app);
    append_controller_log(
        app,
        "INFO",
        format!(
            "Started API service on {} ({}) using {} (pid {pid})",
            config.api_port,
            desktop_bind_host(&config),
            api_exe.display()
        ),
    );
    emit_service_status(app);

    Ok(OperationResult {
        message: format!("Started API service on port {} (pid {pid})", config.api_port),
    })
}

fn stop_api_service_internal(app: &tauri::AppHandle) -> Result<OperationResult, String> {
    let state = app.state::<ServiceControllerState>();
    let mut child_guard = state.child.lock().map_err(|_| "failed to lock service controller state")?;
    let Some(mut child) = child_guard.take() else {
        return Ok(OperationResult {
            message: "API service is not running".into(),
        });
    };

    child
        .kill()
        .map_err(|error| format!("failed to stop API service: {error}"))?;
    let _ = child.wait();
    clear_last_controller_error(app);
    append_controller_log(app, "INFO", "Stopped API service");
    drop(child_guard);
    emit_service_status(app);

    Ok(OperationResult {
        message: "Stopped API service".into(),
    })
}

struct DemoPaths {
    nas_root: PathBuf,
    capture_root: PathBuf,
    archive_root: PathBuf,
    library_root: PathBuf,
    favorites_root: PathBuf,
    nas_watch: PathBuf,
    capture_watch: PathBuf,
    archive_watch: PathBuf,
}

fn now_epoch_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|value| value.as_millis() as u64)
        .unwrap_or(0)
}

fn slugify(value: &str) -> String {
    let mut slug = String::new();
    let mut last_dash = false;

    for character in value.chars() {
        let lower = character.to_ascii_lowercase();
        if lower.is_ascii_alphanumeric() {
            slug.push(lower);
            last_dash = false;
        } else if !last_dash {
            slug.push('-');
            last_dash = true;
        }
    }

    slug.trim_matches('-').to_string()
}

fn make_id(prefix: &str, value: &str) -> String {
    let slug = slugify(value);
    let suffix = if slug.is_empty() {
        now_epoch_ms().to_string()
    } else {
        slug
    };
    format!("{prefix}-{suffix}")
}

fn relative_label_from_root(root_path: &Path, target_path: &Path) -> String {
    target_path
        .strip_prefix(root_path)
        .ok()
        .map(|value| value.to_string_lossy().replace('\\', "/"))
        .filter(|value| !value.is_empty())
        .unwrap_or_else(|| ".".into())
}

fn parse_storage_type(value: &str) -> Result<StorageType, String> {
    match value {
        "Local" => Ok(StorageType::Local),
        "External" => Ok(StorageType::External),
        "Network" => Ok(StorageType::Network),
        other => Err(format!("unsupported storage type: {other}")),
    }
}

fn parse_storage_role(value: &str) -> Result<StorageRole, String> {
    match value {
        "InboxSource" => Ok(StorageRole::InboxSource),
        "Library" => Ok(StorageRole::Library),
        "FavoritesBackup" => Ok(StorageRole::FavoritesBackup),
        "Archive" => Ok(StorageRole::Archive),
        other => Err(format!("unsupported storage role: {other}")),
    }
}

fn parse_storage_availability(value: &str) -> Result<StorageAvailability, String> {
    match value {
        "Online" => Ok(StorageAvailability::Online),
        "Offline" => Ok(StorageAvailability::Offline),
        "Unknown" => Ok(StorageAvailability::Unknown),
        other => Err(format!("unsupported storage availability: {other}")),
    }
}

fn parse_asset_area(value: &str) -> Result<AssetArea, String> {
    match value {
        "Inbox" => Ok(AssetArea::Inbox),
        "Organized" => Ok(AssetArea::Organized),
        other => Err(format!("unsupported asset area: {other}")),
    }
}

fn parse_scan_mode(value: &str) -> Result<ScanMode, String> {
    match value {
        "Watch" => Ok(ScanMode::Watch),
        "Scheduled" => Ok(ScanMode::Scheduled),
        "Manual" => Ok(ScanMode::Manual),
        other => Err(format!("unsupported scan mode: {other}")),
    }
}

fn parse_action(value: &str) -> Result<OrganizationActionKind, String> {
    match value {
        "Move" => Ok(OrganizationActionKind::Move),
        "Copy" => Ok(OrganizationActionKind::Copy),
        other => Err(format!("unsupported action: {other}")),
    }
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

fn live_availability(
    storage_type: StorageType,
    configured: StorageAvailability,
    path: &Path,
) -> (&'static str, Option<String>) {
    if matches!(configured, StorageAvailability::Offline) {
        return ("Offline", Some("設定上オフラインです".into()));
    }

    if path.exists() {
        return ("Online", None);
    }

    let note = match storage_type {
        StorageType::External => {
            "外付けストレージが見つかりません。ドライブレターまたはボリューム名が変わった可能性があります。"
        }
        StorageType::Network => "NAS または共有パスに接続できません。",
        StorageType::Local => "設定されたパスが見つかりません。",
    };
    ("Disconnected", Some(note.into()))
}

fn storage_root_availability_map(
    storage_roots: &[StorageRoot],
) -> std::collections::HashMap<String, bool> {
    storage_roots
        .iter()
        .map(|root| {
            let (status, _) = live_availability(root.storage_type, root.availability, &root.root_path);
            (root.id.0.clone(), status == "Online")
        })
        .collect()
}

fn storage_role_label(role: StorageRole) -> &'static str {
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

fn storage_type_label(storage_type: StorageType) -> &'static str {
    match storage_type {
        StorageType::Local => "Local",
        StorageType::External => "External",
        StorageType::Network => "Network",
    }
}

fn review_status_label(review_status: ReviewStatus) -> &'static str {
    match review_status {
        ReviewStatus::New => "未確認",
        ReviewStatus::Triaged => "振り分け済み",
        ReviewStatus::Deferred => "保留",
        ReviewStatus::Organized => "整理済み",
    }
}

fn retention_label(retention_class: RetentionClass) -> &'static str {
    match retention_class {
        RetentionClass::Normal => "通常",
        RetentionClass::Favorite => "お気に入り",
        RetentionClass::Archive => "保管",
    }
}

fn media_health_label(media_health_status: MediaHealthStatus) -> &'static str {
    match media_health_status {
        MediaHealthStatus::Healthy => "Healthy",
        MediaHealthStatus::Unreadable => "Unreadable",
        MediaHealthStatus::ProbeFailed => "ProbeFailed",
        MediaHealthStatus::ThumbnailFailed => "ThumbnailFailed",
        MediaHealthStatus::SuspectedCorrupt => "SuspectedCorrupt",
    }
}

fn asset_area_label(area: AssetArea) -> &'static str {
    match area {
        AssetArea::Inbox => "Inbox",
        AssetArea::Organized => "Organized",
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

fn format_duration(duration_ms: Option<u64>) -> String {
    let total_seconds = duration_ms.unwrap_or(0) / 1000;
    let minutes = total_seconds / 60;
    let seconds = total_seconds % 60;
    format!("{minutes:02}:{seconds:02}")
}

fn format_epoch_ms(epoch_ms: Option<u64>) -> String {
    epoch_ms
        .and_then(|value| Local.timestamp_millis_opt(value as i64).single())
        .map(|value| value.format("%Y-%m-%d %H:%M").to_string())
        .unwrap_or_else(|| "未取得".into())
}

fn duration_to_seconds(value: &str) -> u64 {
    let mut parts = value.split(':');
    let minutes = parts
        .next()
        .and_then(|part| part.parse::<u64>().ok())
        .unwrap_or(0);
    let seconds = parts
        .next()
        .and_then(|part| part.parse::<u64>().ok())
        .unwrap_or(0);
    (minutes * 60) + seconds
}

fn format_resolution(metadata: &Option<VideoMetadata>) -> String {
    metadata
        .as_ref()
        .and_then(|metadata| metadata.width.zip(metadata.height))
        .map(|(width, height)| format!("{width}×{height}"))
        .unwrap_or_else(|| "未解析".into())
}

fn instance_title(path: &Path, fallback: &str) -> String {
    path.file_name()
        .and_then(|value| value.to_str())
        .map(ToOwned::to_owned)
        .unwrap_or_else(|| fallback.to_string())
}

fn app_context(app: &tauri::AppHandle) -> Result<AppContext, String> {
    let app_data_dir = app
        .path()
        .app_data_dir()
        .map_err(|error| format!("failed to resolve app data dir: {error}"))?;

    app_context_from_dir(app_data_dir)
}

fn app_context_from_dir(app_data_dir: PathBuf) -> Result<AppContext, String> {

    fs::create_dir_all(&app_data_dir).map_err(|error| {
        format!(
            "failed to create app data dir {}: {error}",
            app_data_dir.display()
        )
    })?;

    let database_path = app_data_dir.join("ghiaccio-vault.sqlite3");
    let database = SqliteDatabase::open(&DatabaseLocation::new(database_path.clone()))
        .map_err(|error| format!("failed to initialize sqlite database: {error}"))?;

    Ok(AppContext {
        database,
        app_data_dir,
        database_path,
    })
}

fn demo_paths(app_data_dir: &Path) -> DemoPaths {
    let demo_root = app_data_dir.join("demo");
    let nas_root = demo_root.join("nas-videos");
    let capture_root = demo_root.join("capture-ssd");
    let archive_root = demo_root.join("archive-usb");
    let library_root = demo_root.join("library");
    let favorites_root = demo_root.join("favorites");

    DemoPaths {
        nas_watch: nas_root.join("incoming"),
        capture_watch: capture_root.join("drop"),
        archive_watch: archive_root.join("import"),
        nas_root,
        capture_root,
        archive_root,
        library_root,
        favorites_root,
    }
}

fn ensure_demo_file(path: &Path, label: &str) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|error| {
            format!(
                "failed to create demo directory {}: {error}",
                parent.display()
            )
        })?;
    }

    if !path.exists() {
        fs::write(path, format!("demo payload for {label}\n"))
            .map_err(|error| format!("failed to create demo file {}: {error}", path.display()))?;
    }

    Ok(())
}

fn seed_demo_state(database: &SqliteDatabase, app_data_dir: &Path) -> Result<(), String> {
    let has_existing_roots = !database
        .list_storage_roots()
        .map_err(|error| format!("failed to inspect storage roots before seeding: {error}"))?
        .is_empty();
    if has_existing_roots {
        return Ok(());
    }

    let paths = demo_paths(app_data_dir);
    for directory in [
        &paths.nas_watch,
        &paths.capture_watch,
        &paths.archive_watch,
        &paths.library_root,
        &paths.favorites_root,
    ] {
        fs::create_dir_all(directory).map_err(|error| {
            format!(
                "failed to create demo directory {}: {error}",
                directory.display()
            )
        })?;
    }

    let storage_roots = vec![
        StorageRoot {
            id: StorageRootId("root-nas-inbox".into()),
            name: "NAS Incoming".into(),
            root_path: paths.nas_root.clone(),
            storage_type: StorageType::Network,
            role: StorageRole::InboxSource,
            availability: StorageAvailability::Online,
            writable: true,
        },
        StorageRoot {
            id: StorageRootId("root-capture-ssd".into()),
            name: "Capture SSD".into(),
            root_path: paths.capture_root.clone(),
            storage_type: StorageType::Local,
            role: StorageRole::InboxSource,
            availability: StorageAvailability::Online,
            writable: true,
        },
        StorageRoot {
            id: StorageRootId("root-archive-usb".into()),
            name: "Archive USB".into(),
            root_path: paths.archive_root.clone(),
            storage_type: StorageType::External,
            role: StorageRole::InboxSource,
            availability: StorageAvailability::Unknown,
            writable: true,
        },
        StorageRoot {
            id: StorageRootId("root-library".into()),
            name: "Library".into(),
            root_path: paths.library_root.clone(),
            storage_type: StorageType::Local,
            role: StorageRole::Library,
            availability: StorageAvailability::Online,
            writable: true,
        },
        StorageRoot {
            id: StorageRootId("root-favorites".into()),
            name: "Favorites Mirror".into(),
            root_path: paths.favorites_root.clone(),
            storage_type: StorageType::External,
            role: StorageRole::FavoritesBackup,
            availability: StorageAvailability::Online,
            writable: true,
        },
    ];

    for storage_root in &storage_roots {
        database.save_storage_root(storage_root).map_err(|error| {
            format!("failed to save storage root {}: {error}", storage_root.name)
        })?;
    }

    let watch_folders = vec![
        WatchFolder {
            id: WatchFolderId("watch-nas-incoming".into()),
            storage_root_id: StorageRootId("root-nas-inbox".into()),
            path: paths.nas_watch.clone(),
            area: AssetArea::Inbox,
            scan_mode: ScanMode::Scheduled,
            enabled: true,
        },
        WatchFolder {
            id: WatchFolderId("watch-capture-drop".into()),
            storage_root_id: StorageRootId("root-capture-ssd".into()),
            path: paths.capture_watch.clone(),
            area: AssetArea::Inbox,
            scan_mode: ScanMode::Watch,
            enabled: true,
        },
        WatchFolder {
            id: WatchFolderId("watch-archive-manual".into()),
            storage_root_id: StorageRootId("root-archive-usb".into()),
            path: paths.archive_watch.clone(),
            area: AssetArea::Inbox,
            scan_mode: ScanMode::Manual,
            enabled: true,
        },
    ];

    for watch_folder in &watch_folders {
        database.save_watch_folder(watch_folder).map_err(|error| {
            format!("failed to save watch folder {}: {error}", watch_folder.id.0)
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
            .map_err(|error| format!("failed to save preset {}: {error}", preset.name))?;
    }

    let sample_data = vec![
        (
            paths.nas_watch.join("family").join("clip-001.mp4"),
            VideoAsset {
                id: VideoAssetId("asset-sample-001".into()),
                area: AssetArea::Inbox,
                review_status: ReviewStatus::New,
                retention_class: RetentionClass::Normal,
                imported_at_epoch_ms: 1_744_292_400_000,
                play_count: 0,
                last_played_at_epoch_ms: None,
                last_reviewed_at_epoch_ms: None,
                metadata_status: MetadataStatus::Ready,
                thumbnail_status: ThumbnailStatus::Ready,
                media_health_status: MediaHealthStatus::Healthy,
                media_health_note: None,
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
                tags: vec!["family".into(), "camera".into()],
                rating: None,
                comment: Some("holiday inbox sample".into()),
                deleted_at_epoch_ms: None,
            },
            AssetInstance {
                id: AssetInstanceId("instance-sample-001".into()),
                asset_id: VideoAssetId("asset-sample-001".into()),
                storage_root_id: StorageRootId("root-nas-inbox".into()),
                watch_folder_id: Some(WatchFolderId("watch-nas-incoming".into())),
                path: paths.nas_watch.join("family").join("clip-001.mp4"),
                file_size_bytes: 154_000_000,
                kind: AssetInstanceKind::Primary,
                status: AssetInstanceStatus::Present,
                discovered_at_epoch_ms: 1_744_292_400_000,
                created_at_epoch_ms: 1_744_292_400_000,
                modified_at_epoch_ms: Some(1_744_292_400_000),
                content_signature: Some("fp1:154000000:sample:1048576:00f68e0999f5c0fd:1af8458318a4eaf9:7a4c6f5316379489".into()),
                last_seen_scan_session_id: None,
            },
        ),
        (
            paths.capture_watch.join("trip").join("favorite-cut.mov"),
            VideoAsset {
                id: VideoAssetId("asset-sample-002".into()),
                area: AssetArea::Inbox,
                review_status: ReviewStatus::Deferred,
                retention_class: RetentionClass::Favorite,
                imported_at_epoch_ms: 1_744_295_100_000,
                play_count: 0,
                last_played_at_epoch_ms: None,
                last_reviewed_at_epoch_ms: Some(1_744_295_900_000),
                metadata_status: MetadataStatus::Ready,
                thumbnail_status: ThumbnailStatus::Ready,
                media_health_status: MediaHealthStatus::Healthy,
                media_health_note: None,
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
                deleted_at_epoch_ms: None,
            },
            AssetInstance {
                id: AssetInstanceId("instance-sample-002".into()),
                asset_id: VideoAssetId("asset-sample-002".into()),
                storage_root_id: StorageRootId("root-capture-ssd".into()),
                watch_folder_id: Some(WatchFolderId("watch-capture-drop".into())),
                path: paths.capture_watch.join("trip").join("favorite-cut.mov"),
                file_size_bytes: 460_000_000,
                kind: AssetInstanceKind::Primary,
                status: AssetInstanceStatus::Present,
                discovered_at_epoch_ms: 1_744_295_100_000,
                created_at_epoch_ms: 1_744_295_100_000,
                modified_at_epoch_ms: Some(1_744_295_100_000),
                content_signature: Some("fp1:460000000:sample:1048576:2ce667922b2ca983:e8f2317f4ddd1251:413b0f5319a7098e".into()),
                last_seen_scan_session_id: None,
            },
        ),
        (
            paths.archive_watch.join("session-003.mxf"),
            VideoAsset {
                id: VideoAssetId("asset-sample-003".into()),
                area: AssetArea::Inbox,
                review_status: ReviewStatus::Triaged,
                retention_class: RetentionClass::Normal,
                imported_at_epoch_ms: 1_744_300_500_000,
                play_count: 0,
                last_played_at_epoch_ms: None,
                last_reviewed_at_epoch_ms: Some(1_744_301_000_000),
                metadata_status: MetadataStatus::Ready,
                thumbnail_status: ThumbnailStatus::Queued,
                media_health_status: MediaHealthStatus::Healthy,
                media_health_note: None,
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
                deleted_at_epoch_ms: None,
            },
            AssetInstance {
                id: AssetInstanceId("instance-sample-003".into()),
                asset_id: VideoAssetId("asset-sample-003".into()),
                storage_root_id: StorageRootId("root-archive-usb".into()),
                watch_folder_id: Some(WatchFolderId("watch-archive-manual".into())),
                path: paths.archive_watch.join("session-003.mxf"),
                file_size_bytes: 1_800_000_000,
                kind: AssetInstanceKind::Primary,
                status: AssetInstanceStatus::Present,
                discovered_at_epoch_ms: 1_744_300_500_000,
                created_at_epoch_ms: 1_744_300_500_000,
                modified_at_epoch_ms: Some(1_744_300_500_000),
                content_signature: Some("fp1:1800000000:sample:1048576:08e345ee9d27b703:d0dc6505277f1d54:9b7dd64d9c28235d".into()),
                last_seen_scan_session_id: None,
            },
        ),
    ];

    for (path, asset, instance) in sample_data {
        ensure_demo_file(&path, &asset.id.0)?;
        database
            .upsert_asset(&asset)
            .map_err(|error| format!("failed to upsert asset {}: {error}", asset.id.0))?;
        database.upsert_instance(&instance).map_err(|error| {
            format!("failed to upsert asset instance {}: {error}", instance.id.0)
        })?;
    }

    Ok(())
}

fn ensure_ready(app: &tauri::AppHandle) -> Result<AppContext, String> {
    let context = app_context(app)?;
    seed_demo_state(&context.database, &context.app_data_dir)?;
    Ok(context)
}

fn ensure_ready_from_dir(app_data_dir: PathBuf) -> Result<AppContext, String> {
    let context = app_context_from_dir(app_data_dir)?;
    seed_demo_state(&context.database, &context.app_data_dir)?;
    Ok(context)
}

fn run_worker_mode(mode: WorkerMode, app_data_dir: PathBuf) -> Result<(), String> {
    let context = ensure_ready_from_dir(app_data_dir)?;
    match mode {
        WorkerMode::Scan => {
            scan_all_watch_folders_internal(&context.database, &context.app_data_dir)?;
        }
        WorkerMode::Media => {
            process_media_enrichment_queue_internal(&context.database, &context.app_data_dir)?;
        }
        WorkerMode::Organization => {
            run_pending_jobs_internal(&context.database)?;
        }
        WorkerMode::RegenerateThumbnails { asset_id } => {
            regenerate_non_primary_thumbnails_random_internal(
                &context.database,
                &context.app_data_dir,
                &asset_id,
            )?;
        }
        WorkerMode::GenerateThumbnailAt {
            asset_id,
            time_seconds,
        } => {
            generate_thumbnail_at_internal(
                &context.database,
                &context.app_data_dir,
                &asset_id,
                time_seconds,
            )?;
        }
    }
    Ok(())
}

fn spawn_worker_process(
    app: &tauri::AppHandle,
    mode: WorkerMode,
    active_flag: &'static str,
) -> Result<OperationResult, String> {
    let app_data_dir = app
        .path()
        .app_data_dir()
        .map_err(|error| format!("failed to resolve app data dir: {error}"))?;
    let executable_path =
        env::current_exe().map_err(|error| format!("failed to resolve current executable: {error}"))?;

    let mode_arg = match mode {
        WorkerMode::Scan => "scan",
        WorkerMode::Media => "media",
        WorkerMode::Organization => "organization",
        WorkerMode::RegenerateThumbnails { .. } => "regenerate-thumbnails",
        WorkerMode::GenerateThumbnailAt { .. } => "thumbnail-at",
    };

    let mut child = Command::new(executable_path)
        .args([
            "--worker-mode",
            mode_arg,
            "--app-data-dir",
            &app_data_dir.to_string_lossy(),
        ])
        .args(match &mode {
            WorkerMode::RegenerateThumbnails { asset_id } => vec!["--asset-id".into(), asset_id.clone()],
            WorkerMode::GenerateThumbnailAt {
                asset_id,
                time_seconds,
            } => vec![
                "--asset-id".into(),
                asset_id.clone(),
                "--time-seconds".into(),
                time_seconds.to_string(),
            ],
            _ => Vec::new(),
        })
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|error| format!("failed to start {mode_arg} worker: {error}"))?;

    let app_handle = app.clone();
    std::thread::spawn(move || {
        let _ = child.wait();
        let state = app_handle.state::<DownloadState>();
        match active_flag {
            "scan" => state.scan_active.store(false, Ordering::SeqCst),
            "media" => state.media_queue_active.store(false, Ordering::SeqCst),
            _ => {}
        }
    });

    Ok(OperationResult {
        message: match mode {
            WorkerMode::Scan => "Started scan".into(),
            WorkerMode::Media => "Started media processing".into(),
            WorkerMode::Organization => "Started organization processing".into(),
            WorkerMode::RegenerateThumbnails { .. } => "Started thumbnail regeneration".into(),
            WorkerMode::GenerateThumbnailAt { .. } => {
                "Started thumbnail generation at current time".into()
            }
        },
    })
}

fn detect_media_tool_version(path: &str) -> Option<String> {
    let trimmed = path.trim();
    if trimmed.is_empty() {
        return None;
    }

    let output = std::process::Command::new(trimmed)
        .arg("-version")
        .stdin(Stdio::null())
        .output()
        .ok()?;

    let stdout = String::from_utf8_lossy(&output.stdout);
    let stderr = String::from_utf8_lossy(&output.stderr);
    stdout
        .lines()
        .chain(stderr.lines())
        .map(str::trim)
        .find(|line| !line.is_empty())
        .map(|line| line.to_string())
}

fn read_media_tools_config(database: &SqliteDatabase) -> Result<MediaToolsConfig, String> {
    let ffmpeg_path = database
        .get_setting("media.ffmpeg_path")
        .map_err(|error| format!("failed to load ffmpeg setting: {error}"))?
        .unwrap_or_default();
    let ffprobe_path = database
        .get_setting("media.ffprobe_path")
        .map_err(|error| format!("failed to load ffprobe setting: {error}"))?
        .unwrap_or_default();

    Ok(MediaToolsConfig {
        ffmpeg_path: ffmpeg_path.clone(),
        ffprobe_path: ffprobe_path.clone(),
        ffmpeg_version: detect_media_tool_version(&ffmpeg_path),
        ffprobe_version: detect_media_tool_version(&ffprobe_path),
    })
}

fn read_scan_filter_config(database: &SqliteDatabase) -> Result<ScanFilterConfig, String> {
    let ignore_dotfiles = database
        .get_setting("scan.ignore_dotfiles")
        .map_err(|error| format!("failed to load scan.ignore_dotfiles: {error}"))?
        .map(|value| value == "true")
        .unwrap_or(true);
    let min_file_size_mb = database
        .get_setting("scan.min_file_size_mb")
        .map_err(|error| format!("failed to load scan.min_file_size_mb: {error}"))?
        .and_then(|value| value.parse::<u64>().ok())
        .unwrap_or(0);
    let ignored_name_prefixes = database
        .get_setting("scan.ignored_name_prefixes")
        .map_err(|error| format!("failed to load scan.ignored_name_prefixes: {error}"))?
        .unwrap_or_else(|| "._, ~$".into());

    Ok(ScanFilterConfig {
        ignore_dotfiles,
        min_file_size_mb,
        ignored_name_prefixes,
    })
}

fn read_runtime_tuning_config(database: &SqliteDatabase) -> Result<RuntimeTuningConfig, String> {
    let scan_concurrency = database
        .get_setting("runtime.scan_concurrency")
        .map_err(|error| format!("failed to load runtime.scan_concurrency: {error}"))?
        .and_then(|value| value.parse::<usize>().ok())
        .unwrap_or(1)
        .clamp(1, 4);
    let media_concurrency = database
        .get_setting("runtime.media_concurrency")
        .map_err(|error| format!("failed to load runtime.media_concurrency: {error}"))?
        .and_then(|value| value.parse::<usize>().ok())
        .unwrap_or(2)
        .clamp(1, 4);

    Ok(RuntimeTuningConfig {
        scan_concurrency,
        media_concurrency,
    })
}

fn open_worker_database(app_data_dir: &Path) -> Result<SqliteDatabase, String> {
    let database_path = app_data_dir.join("ghiaccio-vault.sqlite3");
    SqliteDatabase::open(&DatabaseLocation::new(database_path))
        .map_err(|error| format!("failed to open sqlite database: {error}"))
}

fn media_inspector_from_settings(database: &SqliteDatabase) -> Result<FfmpegInspector, String> {
    let config = read_media_tools_config(database)?;
    Ok(FfmpegInspector::new(FfmpegPaths {
        ffmpeg_path: (!config.ffmpeg_path.trim().is_empty()).then(|| PathBuf::from(config.ffmpeg_path)),
        ffprobe_path: (!config.ffprobe_path.trim().is_empty()).then(|| PathBuf::from(config.ffprobe_path)),
    }))
}

fn resolve_media_tool_path(app_data_dir: &Path, configured_path: &str) -> Option<PathBuf> {
    let trimmed = configured_path.trim();
    if trimmed.is_empty() {
        return None;
    }

    let configured = PathBuf::from(trimmed);
    if configured.exists() {
        return Some(configured);
    }

    let components = configured
        .components()
        .map(|component| component.as_os_str().to_string_lossy().to_string())
        .collect::<Vec<_>>();
    let third_party_index = components
        .iter()
        .position(|component| component.eq_ignore_ascii_case("third-party"))?;

    let mut rebased = app_data_dir.join("third-party");
    for component in components.iter().skip(third_party_index + 1) {
        rebased.push(component);
    }

    rebased.exists().then_some(rebased)
}

fn media_inspector_from_settings_for_dir(
    database: &SqliteDatabase,
    app_data_dir: &Path,
) -> Result<FfmpegInspector, String> {
    let config = read_media_tools_config(database)?;
    Ok(FfmpegInspector::new(FfmpegPaths {
        ffmpeg_path: resolve_media_tool_path(app_data_dir, &config.ffmpeg_path),
        ffprobe_path: resolve_media_tool_path(app_data_dir, &config.ffprobe_path),
    }))
}

fn persist_media_tool_paths(
    database: &SqliteDatabase,
    ffmpeg_path: &Path,
    ffprobe_path: &Path,
) -> Result<(), String> {
    database
        .upsert_setting(
            "media.ffmpeg_path",
            ffmpeg_path.to_str(),
        )
        .map_err(|error| format!("failed to save ffmpeg path: {error}"))?;
    database
        .upsert_setting(
            "media.ffprobe_path",
            ffprobe_path.to_str(),
        )
        .map_err(|error| format!("failed to save ffprobe path: {error}"))?;
    Ok(())
}

fn find_ffmpeg_asset_download_url() -> Result<String, String> {
    let client = reqwest::blocking::Client::builder()
        .user_agent(FFMPEG_USER_AGENT)
        .build()
        .map_err(|error| format!("failed to build download client: {error}"))?;
    let release = client
        .get(FFMPEG_RELEASE_API_URL)
        .send()
        .and_then(|response| response.error_for_status())
        .map_err(|error| format!("failed to query FFmpeg release metadata: {error}"))?
        .json::<GithubRelease>()
        .map_err(|error| format!("failed to parse FFmpeg release metadata: {error}"))?;

    let preferred = release.assets.iter().find(|asset| {
        asset.name.contains("win64-lgpl")
            && asset.name.ends_with(".zip")
            && !asset.name.contains("shared")
    });
    let fallback = release.assets.iter().find(|asset| {
        asset.name.contains("win64-lgpl") && asset.name.ends_with(".zip")
    });

    preferred
        .or(fallback)
        .map(|asset| asset.browser_download_url.clone())
        .ok_or_else(|| "could not find a Windows ffmpeg zip asset in the latest release".into())
}

fn ensure_not_cancelled(state: &DownloadState) -> Result<(), String> {
    if state.cancel_media_tools.load(Ordering::SeqCst) {
        return Err("download canceled".into());
    }
    Ok(())
}

fn download_file(url: &str, destination: &Path, state: &DownloadState) -> Result<(), String> {
    let client = reqwest::blocking::Client::builder()
        .user_agent(FFMPEG_USER_AGENT)
        .build()
        .map_err(|error| format!("failed to build download client: {error}"))?;
    let mut response = client
        .get(url)
        .send()
        .and_then(|response| response.error_for_status())
        .map_err(|error| format!("failed to download {url}: {error}"))?;

    if let Some(parent) = destination.parent() {
        fs::create_dir_all(parent).map_err(|error| {
            format!(
                "failed to create download directory {}: {error}",
                parent.display()
            )
        })?;
    }

    let mut file = fs::File::create(destination)
        .map_err(|error| format!("failed to create {}: {error}", destination.display()))?;
    let mut buffer = [0_u8; 64 * 1024];
    loop {
        ensure_not_cancelled(state)?;
        let read = io::Read::read(&mut response, &mut buffer)
            .map_err(|error| format!("failed to read download stream: {error}"))?;
        if read == 0 {
            break;
        }
        io::Write::write_all(&mut file, &buffer[..read])
            .map_err(|error| format!("failed to write {}: {error}", destination.display()))?;
    }
    Ok(())
}

fn extract_zip_file(zip_path: &Path, destination: &Path, state: &DownloadState) -> Result<(), String> {
    if destination.exists() {
        fs::remove_dir_all(destination).map_err(|error| {
            format!(
                "failed to reset install directory {}: {error}",
                destination.display()
            )
        })?;
    }
    fs::create_dir_all(destination).map_err(|error| {
        format!(
            "failed to create install directory {}: {error}",
            destination.display()
        )
    })?;

    let file = fs::File::open(zip_path)
        .map_err(|error| format!("failed to open {}: {error}", zip_path.display()))?;
    let mut archive =
        ZipArchive::new(file).map_err(|error| format!("failed to read zip archive: {error}"))?;

    for index in 0..archive.len() {
        ensure_not_cancelled(state)?;
        let mut entry = archive
            .by_index(index)
            .map_err(|error| format!("failed to read zip entry {index}: {error}"))?;
        let Some(relative_path) = entry.enclosed_name().map(PathBuf::from) else {
            continue;
        };
        let output_path = destination.join(relative_path);

        if entry.is_dir() {
            fs::create_dir_all(&output_path).map_err(|error| {
                format!("failed to create {}: {error}", output_path.display())
            })?;
            continue;
        }

        if let Some(parent) = output_path.parent() {
            fs::create_dir_all(parent).map_err(|error| {
                format!("failed to create {}: {error}", parent.display())
            })?;
        }

        let mut output = fs::File::create(&output_path)
            .map_err(|error| format!("failed to create {}: {error}", output_path.display()))?;
        let mut buffer = [0_u8; 64 * 1024];
        loop {
            ensure_not_cancelled(state)?;
            let read = io::Read::read(&mut entry, &mut buffer)
                .map_err(|error| format!("failed to read zip entry {}: {error}", output_path.display()))?;
            if read == 0 {
                break;
            }
            io::Write::write_all(&mut output, &buffer[..read])
                .map_err(|error| format!("failed to extract {}: {error}", output_path.display()))?;
        }
    }

    Ok(())
}

fn find_file_recursive(root: &Path, file_name: &str) -> Result<Option<PathBuf>, String> {
    let entries = fs::read_dir(root)
        .map_err(|error| format!("failed to list {}: {error}", root.display()))?;
    for entry in entries {
        let entry = entry.map_err(|error| format!("failed to read directory entry: {error}"))?;
        let path = entry.path();
        if path.is_dir() {
            if let Some(found) = find_file_recursive(&path, file_name)? {
                return Ok(Some(found));
            }
            continue;
        }
        if path
            .file_name()
            .and_then(|value| value.to_str())
            .is_some_and(|value| value.eq_ignore_ascii_case(file_name))
        {
            return Ok(Some(path));
        }
    }
    Ok(None)
}

fn download_media_tools_internal(
    database: &SqliteDatabase,
    app_data_dir: &Path,
    state: &DownloadState,
) -> Result<OperationResult, String> {
    let download_url = find_ffmpeg_asset_download_url()?;
    let tools_root = app_data_dir.join("third-party").join("ffmpeg");
    let archive_path = tools_root.join("downloads").join("ffmpeg-win64.zip");
    let install_dir = tools_root.join("current");

    download_file(&download_url, &archive_path, state)?;
    extract_zip_file(&archive_path, &install_dir, state)?;

    let ffmpeg_path = find_file_recursive(&install_dir, "ffmpeg.exe")?
        .ok_or_else(|| "downloaded archive did not contain ffmpeg.exe".to_string())?;
    let ffprobe_path = find_file_recursive(&install_dir, "ffprobe.exe")?
        .ok_or_else(|| "downloaded archive did not contain ffprobe.exe".to_string())?;

    persist_media_tool_paths(database, &ffmpeg_path, &ffprobe_path)?;

    Ok(OperationResult {
        message: format!("Downloaded FFmpeg tools to {}", install_dir.display()),
    })
}

fn is_video_file(path: &Path) -> bool {
    matches!(
        path.extension()
            .and_then(|value| value.to_str())
            .map(|value| value.to_ascii_lowercase())
            .as_deref(),
        Some(
            "mp4"
                | "m4v"
                | "mp4v"
                | "mov"
                | "qt"
                | "mxf"
                | "mkv"
                | "avi"
                | "wmv"
                | "asf"
                | "mts"
                | "m2ts"
                | "ts"
                | "mpeg"
                | "mpg"
                | "mpe"
                | "m1v"
                | "m2v"
                | "mpv"
                | "mpv2"
                | "3gp"
                | "3gpp"
                | "3g2"
                | "3gp2"
                | "webm"
                | "flv"
                | "f4v"
        )
    )
}

fn should_skip_video_file(
    path: &Path,
    file_size_bytes: u64,
    config: &ScanFilterConfig,
) -> bool {
    let file_name = path.file_name().and_then(|value| value.to_str()).unwrap_or_default();
    if config.ignore_dotfiles && file_name.starts_with('.') {
        return true;
    }

    let ignored_prefixes = config
        .ignored_name_prefixes
        .split(',')
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .collect::<Vec<_>>();
    if ignored_prefixes
        .iter()
        .any(|prefix| file_name.starts_with(prefix))
    {
        return true;
    }

    let min_size_bytes = config.min_file_size_mb.saturating_mul(1024 * 1024);
    file_size_bytes < min_size_bytes
}

fn collect_video_files(
    root: &Path,
    files: &mut Vec<PathBuf>,
    config: &ScanFilterConfig,
) -> Result<(), String> {
    let entries = fs::read_dir(root)
        .map_err(|error| format!("failed to read directory {}: {error}", root.display()))?;

    for entry in entries {
        let entry = entry.map_err(|error| format!("failed to read directory entry: {error}"))?;
        let path = entry.path();
        let file_type = entry
            .file_type()
            .map_err(|error| format!("failed to inspect directory entry {}: {error}", path.display()))?;
        if file_type.is_symlink() {
            continue;
        }
        if file_type.is_dir() {
            collect_video_files(&path, files, config)?;
        } else if file_type.is_file() && is_video_file(&path) {
            let metadata = entry
                .metadata()
                .map_err(|error| format!("failed to inspect file {}: {error}", path.display()))?;
            if should_skip_video_file(&path, metadata.len(), config) {
                continue;
            }
            files.push(path);
        }
    }

    Ok(())
}

fn scene_thumbnail_positions(duration_ms: Option<u64>, count: usize) -> Vec<u64> {
    let duration_ms = duration_ms.unwrap_or(0);
    if duration_ms > 0 {
        let plan = FfmpegInspector::plan_scene_thumbnails(duration_ms, count);
        if !plan.positions_ms.is_empty() {
            return plan.positions_ms;
        }
    }

    (0..count)
        .map(|index| 1_000 + (index as u64 * 2_000))
        .collect()
}

fn scene_positions_excluding_primary(
    duration_ms: Option<u64>,
    count: usize,
    primary_position_ms: u64,
) -> Vec<u64> {
    let max_duration = duration_ms.unwrap_or(0).max(primary_position_ms + 5_000);
    let mut positions = FfmpegInspector::plan_scene_thumbnails(max_duration, count + 4).positions_ms;
    positions.retain(|position| position.abs_diff(primary_position_ms) >= 4_000);
    positions.sort_unstable();
    positions.truncate(count);

    if positions.len() >= count {
        return positions;
    }

    let mut fallback = vec![
        primary_position_ms.saturating_sub(20_000),
        primary_position_ms.saturating_sub(10_000),
        primary_position_ms + 10_000,
        primary_position_ms + 20_000,
        primary_position_ms + 30_000,
    ];
    fallback.retain(|position| *position > 0 && position.abs_diff(primary_position_ms) >= 4_000);

    for candidate in fallback {
        if positions.iter().any(|position| position.abs_diff(candidate) < 4_000) {
            continue;
        }
        positions.push(candidate);
        if positions.len() >= count {
            break;
        }
    }

    positions.sort_unstable();
    positions.truncate(count);
    positions
}

fn pseudo_random_positions(
    duration_ms: Option<u64>,
    count: usize,
    excluded_positions_ms: &[u64],
) -> Vec<u64> {
    let max_duration = duration_ms.unwrap_or(0).max(30_000);
    let start = 2_000u64;
    let end = max_duration.saturating_sub(2_000).max(start + 1);
    let span = end.saturating_sub(start).max(1);
    let mut seed = now_epoch_ms()
        .wrapping_mul(6364136223846793005)
        .wrapping_add(1442695040888963407);
    let mut positions = Vec::new();

    let mut attempts = 0usize;
    while positions.len() < count && attempts < 10_000 {
        attempts += 1;
        seed = seed
            .wrapping_mul(2862933555777941757)
            .wrapping_add(3037000493);
        let candidate = start + (seed % span);
        let min_excluded_gap_ms = if attempts < 5_000 { 8_000 } else { 4_000 };
        let too_close_to_excluded = excluded_positions_ms
            .iter()
            .any(|position| position.abs_diff(candidate) < min_excluded_gap_ms);
        let too_close_to_existing = positions
            .iter()
            .any(|position: &u64| position.abs_diff(candidate) < 6_000);

        if too_close_to_excluded || too_close_to_existing {
            continue;
        }
        positions.push(candidate);
    }

    while positions.len() < count {
        seed = seed
            .wrapping_mul(2862933555777941757)
            .wrapping_add(3037000493);
        let candidate = start + (seed % span);
        if positions
            .iter()
            .any(|position: &u64| position.abs_diff(candidate) < 3_000)
        {
            continue;
        }
        positions.push(candidate);
    }

    positions.sort_unstable();
    positions
}

fn generate_thumbnail_set(
    inspector: &FfmpegInspector,
    app_data_dir: &Path,
    asset_id: &VideoAssetId,
    video_path: &Path,
    metadata: &Option<VideoMetadata>,
    preferred_primary_position_ms: Option<u64>,
) -> (Vec<ThumbnailArtifact>, Option<String>, ThumbnailStatus) {
    let thumbnail_dir = app_data_dir.join("thumbnails").join(&asset_id.0);
    if let Err(_error) = fs::create_dir_all(&thumbnail_dir) {
        return (Vec::new(), None, ThumbnailStatus::Failed);
    }

    let mut thumbnails = Vec::new();
    let duration_ms = metadata.as_ref().and_then(|value| value.duration_ms);
    let primary_position_ms = preferred_primary_position_ms.unwrap_or_else(|| {
        scene_thumbnail_positions(duration_ms, 5)
            .get(2)
            .copied()
            .unwrap_or(1_000)
    });
    let primary_output_path = thumbnail_dir.join("primary.png");
    let primary_request = ThumbnailRequest {
        input_path: video_path.to_path_buf(),
        output_path: primary_output_path.clone(),
        position_ms: Some(primary_position_ms),
    };

        if let Ok(mut artifact) = inspector.create_thumbnail(&primary_request) {
            artifact.id = format!("{}:primary", asset_id.0);
            artifact.kind = ThumbnailKind::Primary;
            artifact.source = ThumbnailSource::Auto;
            artifact.pinned = false;
            artifact.generated_at_epoch_ms = now_epoch_ms();
            thumbnails.push(artifact);
        }

    let positions_ms = scene_positions_excluding_primary(duration_ms, 4, primary_position_ms);
    for (index, position_ms) in positions_ms.into_iter().enumerate() {
        let output_path = thumbnail_dir.join(format!("scene-{:02}.png", index + 1));
        let request = ThumbnailRequest {
            input_path: video_path.to_path_buf(),
            output_path: output_path.clone(),
            position_ms: Some(position_ms),
        };

        if let Ok(mut artifact) = inspector.create_thumbnail(&request) {
            artifact.id = format!("{}:scene:{:02}", asset_id.0, index + 1);
            artifact.kind = ThumbnailKind::Scene;
            artifact.source = ThumbnailSource::Auto;
            artifact.pinned = false;
            artifact.generated_at_epoch_ms = now_epoch_ms();
            thumbnails.push(artifact);
        }
    }

    let primary_thumbnail_id = thumbnails
        .iter()
        .find(|thumbnail| thumbnail.kind == ThumbnailKind::Primary)
        .map(|thumbnail| thumbnail.path.to_string_lossy().to_string());
    let status = if primary_thumbnail_id.is_some() {
        ThumbnailStatus::Ready
    } else {
        ThumbnailStatus::Failed
    };

    (thumbnails, primary_thumbnail_id, status)
}

fn rebuild_non_primary_thumbnail_set(
    inspector: &FfmpegInspector,
    thumbnail_dir: &Path,
    asset_id: &VideoAssetId,
    video_path: &Path,
    duration_ms: Option<u64>,
    excluded_positions_ms: &[u64],
    primary_thumbnail: ThumbnailArtifact,
    slot_numbers: &[usize],
) -> Result<Vec<ThumbnailArtifact>, String> {
    let random_positions = pseudo_random_positions(duration_ms, slot_numbers.len(), excluded_positions_ms);
    let mut thumbnails = Vec::with_capacity(1 + random_positions.len());
    thumbnails.push(primary_thumbnail);

    for (slot_number, position_ms) in slot_numbers
        .iter()
        .copied()
        .zip(random_positions.into_iter())
    {
        let output_path = thumbnail_dir.join(format!("scene-random-slot-{:02}.png", slot_number));
        let request = ThumbnailRequest {
            input_path: video_path.to_path_buf(),
            output_path: output_path.clone(),
            position_ms: Some(position_ms),
        };
        let mut generated = inspector
            .create_thumbnail(&request)
            .map_err(|error| format!("failed to regenerate thumbnail: {error}"))?;
        generated.id = format!("{}:scene-alt:{:02}", asset_id.0, slot_number);
        generated.kind = ThumbnailKind::Scene;
        generated.time_ms = Some(position_ms);
        generated.source = ThumbnailSource::Auto;
        generated.pinned = false;
        generated.generated_at_epoch_ms = now_epoch_ms();
        thumbnails.push(generated);
    }

    Ok(thumbnails)
}

fn save_generated_thumbnails(
    database: &SqliteDatabase,
    asset_id: &VideoAssetId,
    thumbnails: &[ThumbnailArtifact],
) -> Result<(), String> {
    database
        .replace_thumbnails(asset_id, thumbnails)
        .map_err(|error| format!("failed to save thumbnails: {error}"))
}

fn parse_scene_alt_slot(asset_id: &VideoAssetId, thumbnail_id: &str) -> Option<usize> {
    thumbnail_id
        .strip_prefix(&format!("{}:scene-alt:", asset_id.0))
        .and_then(|value| value.parse::<usize>().ok())
}

fn available_scene_alt_slots(
    asset_id: &VideoAssetId,
    preserved_thumbnails: &[ThumbnailArtifact],
    desired_count: usize,
) -> Vec<usize> {
    let occupied_slots = preserved_thumbnails
        .iter()
        .filter_map(|thumbnail| parse_scene_alt_slot(asset_id, &thumbnail.id))
        .collect::<std::collections::HashSet<_>>();
    let mut slots = Vec::with_capacity(desired_count);
    let mut next_slot = 1usize;
    while slots.len() < desired_count {
        if !occupied_slots.contains(&next_slot) {
            slots.push(next_slot);
        }
        next_slot += 1;
    }
    slots
}

fn split_primary_thumbnail(
    thumbnails: Vec<ThumbnailArtifact>,
) -> (Option<ThumbnailArtifact>, Vec<ThumbnailArtifact>) {
    let mut primary_thumbnail = None;
    let mut remaining = Vec::with_capacity(thumbnails.len().saturating_sub(1));
    for thumbnail in thumbnails {
        if primary_thumbnail.is_none() && thumbnail.kind == ThumbnailKind::Primary {
            primary_thumbnail = Some(thumbnail);
        } else {
            remaining.push(thumbnail);
        }
    }
    (primary_thumbnail, remaining)
}

fn modified_epoch_ms(metadata: &fs::Metadata) -> Option<u64> {
    metadata
        .modified()
        .ok()
        .and_then(|value| value.duration_since(UNIX_EPOCH).ok())
        .map(|value| value.as_millis() as u64)
}

const FULL_FINGERPRINT_LIMIT_BYTES: u64 = 8 * 1024 * 1024;
const MAX_SIGNATURE_SAMPLE_BYTES: usize = 1024 * 1024;
const FNV1A_OFFSET_BASIS: u64 = 0xcbf29ce484222325;
const FNV1A_PRIME: u64 = 0x100000001b3;

fn hash_bytes(bytes: &[u8]) -> u64 {
    let mut hash = FNV1A_OFFSET_BASIS;
    for byte in bytes {
        hash ^= u64::from(*byte);
        hash = hash.wrapping_mul(FNV1A_PRIME);
    }
    hash
}

fn read_signature_chunk(file: &mut fs::File, offset: u64, length: usize) -> Result<Vec<u8>, String> {
    file.seek(io::SeekFrom::Start(offset))
        .map_err(|error| format!("failed to seek while fingerprinting: {error}"))?;
    let mut buffer = vec![0; length];
    file.read_exact(&mut buffer)
        .map_err(|error| format!("failed to read fingerprint chunk: {error}"))?;
    Ok(buffer)
}

fn content_signature(file_path: &Path, file_size_bytes: u64) -> Result<String, String> {
    let mut file = fs::File::open(file_path).map_err(|error| {
        format!(
            "failed to open {} for fingerprinting: {error}",
            file_path.display()
        )
    })?;

    if file_size_bytes <= FULL_FINGERPRINT_LIMIT_BYTES {
        let mut bytes = Vec::with_capacity(file_size_bytes as usize);
        file.read_to_end(&mut bytes).map_err(|error| {
            format!(
                "failed to read {} for fingerprinting: {error}",
                file_path.display()
            )
        })?;
        return Ok(format!(
            "fp1:{file_size_bytes}:full:{:016x}",
            hash_bytes(&bytes)
        ));
    }

    let sample_len = usize::try_from((file_size_bytes / 4).max(1))
        .unwrap_or(MAX_SIGNATURE_SAMPLE_BYTES)
        .min(MAX_SIGNATURE_SAMPLE_BYTES);
    let sample_len_u64 = sample_len as u64;
    let mid_offset = (file_size_bytes / 2).saturating_sub(sample_len_u64 / 2);
    let tail_offset = file_size_bytes.saturating_sub(sample_len_u64);

    let head = read_signature_chunk(&mut file, 0, sample_len)?;
    let middle = read_signature_chunk(&mut file, mid_offset, sample_len)?;
    let tail = read_signature_chunk(&mut file, tail_offset, sample_len)?;

    Ok(format!(
        "fp1:{file_size_bytes}:sample:{sample_len}:{:016x}:{:016x}:{:016x}",
        hash_bytes(&head),
        hash_bytes(&middle),
        hash_bytes(&tail)
    ))
}

fn is_fp1_signature(signature: Option<&str>) -> bool {
    signature.is_some_and(|value| value.starts_with("fp1:"))
}

fn queue_media_enrichment_job(
    database: &SqliteDatabase,
    asset_id: &VideoAssetId,
    scan_session_id: &ScanSessionId,
    priority: i32,
) -> Result<(), String> {
    let job_id = format!("media-{}", asset_id.0);
    let is_excluded = database
        .list_all_media_enrichment_jobs()
        .map_err(|error| format!("failed to load media enrichment jobs: {error}"))?
        .into_iter()
        .any(|job| job.id.0 == job_id && job.status == MediaEnrichmentJobStatus::Cancelled);
    if is_excluded {
        return Ok(());
    }

    let job = MediaEnrichmentJob {
        id: MediaEnrichmentJobId(job_id),
        asset_id: asset_id.clone(),
        scan_session_id: Some(scan_session_id.clone()),
        kind: MediaEnrichmentJobKind::HydrateAsset,
        status: MediaEnrichmentJobStatus::Queued,
        priority,
        requested_at_epoch_ms: now_epoch_ms(),
        started_at_epoch_ms: None,
        completed_at_epoch_ms: None,
        error_message: None,
    };
    database
        .upsert_media_enrichment_job(&job)
        .map_err(|error| format!("failed to enqueue media enrichment job: {error}"))
}

fn inventory_video_file(
    database: &SqliteDatabase,
    watch_folder: &WatchFolder,
    file_path: &Path,
    existing_instances_by_path: &std::collections::HashMap<PathBuf, AssetInstance>,
    scan_session_id: &ScanSessionId,
) -> Result<&'static str, String> {
    let storage_root = find_storage_root(database, &watch_folder.storage_root_id.0)?;
    let file_name = file_path
        .file_name()
        .and_then(|value| value.to_str())
        .unwrap_or("video");
    let file_stem = file_path
        .file_stem()
        .and_then(|value| value.to_str())
        .unwrap_or(file_name);
    let file_metadata = fs::metadata(file_path).map_err(|error| {
        format!(
            "failed to read metadata for {}: {error}",
            file_path.display()
        )
    })?;
    let modified_at_epoch_ms = modified_epoch_ms(&file_metadata);
    let file_size_bytes = file_metadata.len();

    if let Some(existing_instance) = existing_instances_by_path.get(file_path) {
        let previous_signature = existing_instance.content_signature.clone();
        let signature = if existing_instance.file_size_bytes == file_size_bytes
            && existing_instance.modified_at_epoch_ms == modified_at_epoch_ms
            && is_fp1_signature(previous_signature.as_deref())
        {
            previous_signature
                .clone()
                .expect("fp1 signature presence already checked")
        } else {
            content_signature(file_path, file_size_bytes)?
        };
        let mut instance = existing_instance.clone();
        instance.file_size_bytes = file_size_bytes;
        instance.modified_at_epoch_ms = modified_at_epoch_ms;
        instance.content_signature = Some(signature.clone());
        instance.last_seen_scan_session_id = Some(scan_session_id.clone());
        instance.status = AssetInstanceStatus::Present;
        database
            .upsert_instance(&instance)
            .map_err(|error| format!("failed to update existing asset instance: {error}"))?;

        let is_changed = previous_signature.as_deref() != Some(signature.as_str());

        let asset = find_asset(database, &existing_instance.asset_id.0)?;
        let thumbnail_count = database
            .list_thumbnails_for_asset(&asset.id)
            .map(|thumbnails| thumbnails.len())
            .unwrap_or(0);
        let needs_media = asset.metadata_status != MetadataStatus::Ready
            || asset.thumbnail_status != ThumbnailStatus::Ready
            || asset.primary_thumbnail_id.is_none()
            || thumbnail_count < 5;

        if is_changed {
            let mut asset = find_asset(database, &existing_instance.asset_id.0)?;
            asset.metadata_status = MetadataStatus::Queued;
            asset.thumbnail_status = ThumbnailStatus::Queued;
            database
                .upsert_asset(&asset)
                .map_err(|error| format!("failed to queue changed asset: {error}"))?;
            queue_media_enrichment_job(database, &asset.id, scan_session_id, 100)?;
            database
                .record_history_event(
                    &asset.id,
                    "asset_changed_detected",
                    Some(
                        &json!({
                            "watchFolderId": watch_folder.id.0,
                            "path": file_path.display().to_string(),
                            "signature": signature
                        })
                        .to_string(),
                    ),
                )
                .map_err(|error| format!("failed to record changed scan history: {error}"))?;
            return Ok("changed");
        }

        if needs_media {
            queue_media_enrichment_job(database, &asset.id, scan_session_id, 80)?;
            database
                .record_history_event(
                    &asset.id,
                    "asset_media_incomplete_detected",
                    Some(
                        &json!({
                            "watchFolderId": watch_folder.id.0,
                            "path": file_path.display().to_string(),
                            "thumbnailCount": thumbnail_count
                        })
                        .to_string(),
                    ),
                )
                .map_err(|error| format!("failed to record incomplete scan history: {error}"))?;
            return Ok("incomplete");
        }

        return Ok("unchanged");
    }

    let signature = content_signature(file_path, file_size_bytes)?;
    let asset_id = VideoAssetId(make_id("asset", &format!("{file_stem}-{}", now_epoch_ms())));

    let asset = VideoAsset {
        id: asset_id.clone(),
        area: AssetArea::Inbox,
        review_status: ReviewStatus::New,
        retention_class: RetentionClass::Normal,
        imported_at_epoch_ms: now_epoch_ms(),
        play_count: 0,
        last_played_at_epoch_ms: None,
        last_reviewed_at_epoch_ms: None,
        metadata_status: MetadataStatus::Queued,
        thumbnail_status: ThumbnailStatus::Queued,
        media_health_status: MediaHealthStatus::Healthy,
        media_health_note: None,
        metadata: None,
        primary_thumbnail_id: None,
        tags: vec![],
        rating: None,
        comment: Some(format!("Imported from {}", storage_root.name)),
        deleted_at_epoch_ms: None,
    };
    let instance = AssetInstance {
        id: AssetInstanceId(make_id("instance", &asset_id.0)),
        asset_id: asset_id.clone(),
        storage_root_id: watch_folder.storage_root_id.clone(),
        watch_folder_id: Some(watch_folder.id.clone()),
        path: file_path.to_path_buf(),
        file_size_bytes,
        kind: AssetInstanceKind::Primary,
        status: AssetInstanceStatus::Present,
        discovered_at_epoch_ms: now_epoch_ms(),
        created_at_epoch_ms: now_epoch_ms(),
        modified_at_epoch_ms,
        content_signature: Some(signature.clone()),
        last_seen_scan_session_id: Some(scan_session_id.clone()),
    };

    database
        .upsert_asset(&asset)
        .map_err(|error| format!("failed to save imported asset: {error}"))?;
    database
        .upsert_instance(&instance)
        .map_err(|error| format!("failed to save imported asset instance: {error}"))?;
    queue_media_enrichment_job(database, &asset.id, scan_session_id, 200)?;
    database
        .record_history_event(
            &asset_id,
            "asset_scanned",
            Some(
                &json!({
                    "watchFolderId": watch_folder.id.0,
                    "path": file_path.display().to_string()
                })
                .to_string(),
            ),
        )
        .map_err(|error| format!("failed to record scan history: {error}"))?;

    Ok("new")
}

fn scan_all_watch_folders_internal(
    database: &SqliteDatabase,
    _app_data_dir: &Path,
) -> Result<OperationResult, String> {
    const SCAN_PROGRESS_FLUSH_INTERVAL: u64 = 50;
    let scan_filter_config = read_scan_filter_config(database)?;
    let scan_session_id = ScanSessionId(format!("scan-{}", now_epoch_ms()));
    let mut session = ScanSession {
        id: scan_session_id.clone(),
        watch_folder_id: None,
        status: ScanSessionStatus::Running,
        started_at_epoch_ms: now_epoch_ms(),
        completed_at_epoch_ms: None,
        directories_scanned: 0,
        files_scanned: 0,
        discovered_assets: 0,
        changed_assets: 0,
        unchanged_assets: 0,
        missing_assets: 0,
        enqueued_media_jobs: 0,
        error_message: None,
    };
    database
        .upsert_scan_session(&session)
        .map_err(|error| format!("failed to create scan session: {error}"))?;
    let mut flushed_files_scanned = 0_u64;

    let flush_scan_progress = |database: &SqliteDatabase,
                               session: &ScanSession,
                               force: bool,
                               flushed_files_scanned: &mut u64|
     -> Result<(), String> {
        if !force && session.files_scanned.saturating_sub(*flushed_files_scanned) < SCAN_PROGRESS_FLUSH_INTERVAL {
            return Ok(());
        }
        database
            .upsert_scan_session(session)
            .map_err(|error| format!("failed to update scan progress: {error}"))?;
        *flushed_files_scanned = session.files_scanned;
        Ok(())
    };

    let watch_folders = database
        .list_watch_folders()
        .map_err(|error| format!("failed to load watch folders: {error}"))?;
    let storage_roots = database
        .list_storage_roots()
        .map_err(|error| format!("failed to load storage roots: {error}"))?;
    let existing_instances = database
        .list_all_instances()
        .map_err(|error| format!("failed to load existing instances: {error}"))?;
    let existing_instances_by_path = existing_instances
        .iter()
        .cloned()
        .map(|instance| (instance.path.clone(), instance))
        .collect::<std::collections::HashMap<_, _>>();
    let mut seen_paths = HashSet::new();

    let mut skipped_unavailable = 0_u64;

    for watch_folder in watch_folders
        .into_iter()
        .filter(|watch_folder| watch_folder.enabled && watch_folder.area == AssetArea::Inbox)
    {
        let Some(storage_root) = storage_roots
            .iter()
            .find(|root| root.id == watch_folder.storage_root_id)
        else {
            continue;
        };

        let (availability, _) = live_availability(
            storage_root.storage_type,
            storage_root.availability,
            &watch_folder.path,
        );
        if availability != "Online" {
            skipped_unavailable += 1;
            continue;
        }
        let mut files = Vec::new();
        collect_video_files(&watch_folder.path, &mut files, &scan_filter_config)?;
        for file_path in files {
            seen_paths.insert(file_path.clone());
            match inventory_video_file(
                database,
                &watch_folder,
                &file_path,
                &existing_instances_by_path,
                &scan_session_id,
            )? {
                "new" => {
                    session.discovered_assets += 1;
                    session.enqueued_media_jobs += 1;
                }
                "changed" => {
                    session.changed_assets += 1;
                    session.enqueued_media_jobs += 1;
                }
                "incomplete" => {
                    session.unchanged_assets += 1;
                    session.enqueued_media_jobs += 1;
                }
                _ => {
                    session.unchanged_assets += 1;
                }
            }
            session.files_scanned += 1;
            flush_scan_progress(database, &session, false, &mut flushed_files_scanned)?;
        }
        session.directories_scanned += 1;
        flush_scan_progress(database, &session, true, &mut flushed_files_scanned)?;
    }

    for instance in existing_instances {
        if instance.watch_folder_id.is_none() || seen_paths.contains(&instance.path) {
            continue;
        }
        let mut missing_instance = instance.clone();
        missing_instance.status = AssetInstanceStatus::Missing;
        missing_instance.last_seen_scan_session_id = Some(scan_session_id.clone());
        database
            .upsert_instance(&missing_instance)
            .map_err(|error| format!("failed to mark missing instance: {error}"))?;
        session.missing_assets += 1;
        flush_scan_progress(database, &session, false, &mut flushed_files_scanned)?;
    }

    session.status = ScanSessionStatus::Completed;
    session.completed_at_epoch_ms = Some(now_epoch_ms());
    database
        .upsert_scan_session(&session)
        .map_err(|error| format!("failed to finalize scan session: {error}"))?;

    Ok(OperationResult {
        message: format!(
            "Scanned {} files / new {} / changed {} / unchanged {} / missing {} / queued {} media job(s) / skipped unavailable {} source(s)",
            session.files_scanned,
            session.discovered_assets,
            session.changed_assets,
            session.unchanged_assets,
            session.missing_assets,
            session.enqueued_media_jobs,
            skipped_unavailable,
        ),
    })
}

fn primary_instance_for_asset(
    database: &SqliteDatabase,
    asset_id: &VideoAssetId,
) -> Result<AssetInstance, String> {
    let instances = database
        .list_instances_for_asset(asset_id)
        .map_err(|error| format!("failed to load asset instances: {error}"))?;

    if let Some(instance) = instances.iter().find(|instance| {
        instance.kind == AssetInstanceKind::Primary
            && instance.status == AssetInstanceStatus::Present
            && instance.path.exists()
    }) {
        return Ok(instance.clone());
    }

    if let Some(instance) = instances
        .iter()
        .find(|instance| instance.status == AssetInstanceStatus::Present && instance.path.exists())
    {
        return Ok(instance.clone());
    }

    if let Some(instance) = instances.iter().find(|instance| {
        instance.kind == AssetInstanceKind::Primary && instance.status == AssetInstanceStatus::Present
    }) {
        return Ok(instance.clone());
    }

    instances
        .into_iter()
        .find(|instance| instance.status == AssetInstanceStatus::Present)
        .ok_or_else(|| format!("no present file instance found for asset {}", asset_id.0))
}

fn open_in_external_player_internal(
    database: &SqliteDatabase,
    asset_id: &str,
) -> Result<OperationResult, String> {
    let primary_instance = primary_instance_for_asset(database, &VideoAssetId(asset_id.to_string()))?;
    let target_path = primary_instance.path;

    if !target_path.exists() {
        return Err(format!(
            "media file was not found at {}",
            target_path.to_string_lossy()
        ));
    }

    #[cfg(target_os = "windows")]
    {
        // PowerShell Start-Process handles Windows file associations and paths with spaces reliably.
        std::process::Command::new("powershell")
            .args([
                "-NoProfile",
                "-NonInteractive",
                "-ExecutionPolicy",
                "Bypass",
                "-Command",
                "Start-Process -LiteralPath $args[0]",
                &target_path.to_string_lossy(),
            ])
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|error| format!("failed to open external player: {error}"))?;
    }

    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(&target_path)
            .spawn()
            .map_err(|error| format!("failed to open external player: {error}"))?;
    }

    #[cfg(all(unix, not(target_os = "macos")))]
    {
        std::process::Command::new("xdg-open")
            .arg(&target_path)
            .spawn()
            .map_err(|error| format!("failed to open external player: {error}"))?;
    }

    Ok(OperationResult {
        message: format!(
            "Opened {} in the system player",
            target_path
                .file_name()
                .and_then(|value| value.to_str())
                .unwrap_or("media file")
        ),
    })
}

fn regenerate_asset_media_internal(
    database: &SqliteDatabase,
    app_data_dir: &Path,
    asset_id: &str,
) -> Result<OperationResult, String> {
    let inspector = media_inspector_from_settings_for_dir(database, app_data_dir)?;
    let mut asset = find_asset(database, asset_id)?;
    let primary_instance = primary_instance_for_asset(database, &asset.id)?;

    let probe_result = inspector.probe(&ProbeRequest {
        input_path: primary_instance.path.clone(),
    });
    let (metadata_status, metadata, media_health_status, media_health_note) = match probe_result {
        Ok(metadata) => (
            MetadataStatus::Ready,
            Some(metadata),
            MediaHealthStatus::Healthy,
            None,
        ),
        Err(error) => (
            MetadataStatus::Failed,
            None,
            MediaHealthStatus::ProbeFailed,
            Some(error.to_string()),
        ),
    };
    let preferred_primary_position_ms = database
        .list_thumbnails_for_asset(&asset.id)
        .ok()
        .and_then(|thumbnails| {
            thumbnails
                .into_iter()
                .find(|thumbnail| thumbnail.kind == ThumbnailKind::Primary)
                .and_then(|thumbnail| thumbnail.time_ms)
        });
    let (thumbnails, primary_thumbnail_id, thumbnail_status) = generate_thumbnail_set(
        &inspector,
        app_data_dir,
        &asset.id,
        &primary_instance.path,
        &metadata,
        preferred_primary_position_ms,
    );

    asset.metadata_status = metadata_status;
    asset.thumbnail_status = thumbnail_status;
    asset.media_health_status = if asset.metadata_status == MetadataStatus::Ready
        && asset.thumbnail_status == ThumbnailStatus::Ready
    {
        MediaHealthStatus::Healthy
    } else if asset.metadata_status != MetadataStatus::Ready {
        media_health_status
    } else if asset.thumbnail_status != ThumbnailStatus::Ready {
        MediaHealthStatus::ThumbnailFailed
    } else {
        MediaHealthStatus::SuspectedCorrupt
    };
    asset.media_health_note = if asset.media_health_status == MediaHealthStatus::Healthy {
        None
    } else if asset.metadata_status != MetadataStatus::Ready {
        media_health_note
    } else if asset.thumbnail_status != ThumbnailStatus::Ready {
        Some("failed to generate primary thumbnail".into())
    } else {
        Some("media requires review".into())
    };
    asset.metadata = metadata;
    asset.primary_thumbnail_id = primary_thumbnail_id;
    asset.last_reviewed_at_epoch_ms = Some(now_epoch_ms());

    database
        .upsert_asset(&asset)
        .map_err(|error| format!("failed to update asset media state: {error}"))?;
    save_generated_thumbnails(database, &asset.id, &thumbnails)?;
    database
        .record_history_event(
            &asset.id,
            "asset_media_regenerated",
            Some(
                &json!({
                    "path": primary_instance.path.display().to_string(),
                    "metadataStatus": format!("{:?}", asset.metadata_status),
                    "thumbnailStatus": format!("{:?}", asset.thumbnail_status)
                })
                .to_string(),
            ),
        )
        .map_err(|error| format!("failed to record media regeneration history: {error}"))?;

    Ok(OperationResult {
        message: format!("Regenerated media info for {}", asset.id.0),
    })
}

fn regenerate_missing_media_internal(
    database: &SqliteDatabase,
    app_data_dir: &Path,
) -> Result<OperationResult, String> {
    let queued_jobs = database
        .list_pending_media_enrichment_jobs()
        .map_err(|error| format!("failed to load media enrichment queue: {error}"))?;

    if !queued_jobs.is_empty() {
        return process_media_enrichment_queue_internal(database, app_data_dir);
    }

    let assets = database
        .list_inbox_assets()
        .map_err(|error| format!("failed to load inbox assets: {error}"))?;

    let target_asset_ids = assets
        .into_iter()
        .filter(|asset| {
            asset.thumbnail_status != ThumbnailStatus::Ready || asset.metadata_status != MetadataStatus::Ready
        })
        .map(|asset| asset.id.0)
        .collect::<Vec<_>>();

    let mut processed = 0usize;
    for asset_id in target_asset_ids {
        regenerate_asset_media_internal(database, app_data_dir, &asset_id)?;
        processed += 1;
    }

    Ok(OperationResult {
        message: if processed == 0 {
            "No assets needed media regeneration".into()
        } else {
            format!("Regenerated media info for {processed} asset(s)")
        },
    })
}

fn process_media_enrichment_queue_internal(
    database: &SqliteDatabase,
    app_data_dir: &Path,
) -> Result<OperationResult, String> {
    let runtime_tuning = read_runtime_tuning_config(database)?;
    let queued_jobs = database
        .list_pending_media_enrichment_jobs()
        .map_err(|error| format!("failed to load media enrichment queue: {error}"))?;

    if queued_jobs.is_empty() {
        return Ok(OperationResult {
            message: "No queued media jobs".into(),
        });
    }

    let mut processed = 0usize;
    let mut failed = 0usize;
    let mut jobs_by_worker = vec![Vec::new(); runtime_tuning.media_concurrency.min(queued_jobs.len()).max(1)];
    let worker_count = jobs_by_worker.len();
    for (index, job) in queued_jobs.into_iter().enumerate() {
        let worker_index = index % worker_count;
        jobs_by_worker[worker_index].push(job);
    }

    if jobs_by_worker.len() == 1 {
        for mut job in jobs_by_worker.into_iter().flatten() {
            job.status = MediaEnrichmentJobStatus::Running;
            job.started_at_epoch_ms = Some(now_epoch_ms());
            job.completed_at_epoch_ms = None;
            job.error_message = None;
            database
                .upsert_media_enrichment_job(&job)
                .map_err(|error| format!("failed to mark media job running: {error}"))?;
            match regenerate_asset_media_internal(database, app_data_dir, &job.asset_id.0) {
                Ok(_) => {
                    job.status = MediaEnrichmentJobStatus::Succeeded;
                    job.completed_at_epoch_ms = Some(now_epoch_ms());
                    job.error_message = None;
                    database
                        .upsert_media_enrichment_job(&job)
                        .map_err(|error| format!("failed to mark media job succeeded: {error}"))?;
                    processed += 1;
                }
                Err(error_message) => {
                    job.status = MediaEnrichmentJobStatus::Failed;
                    job.completed_at_epoch_ms = Some(now_epoch_ms());
                    job.error_message = Some(error_message);
                    database
                        .upsert_media_enrichment_job(&job)
                        .map_err(|error| format!("failed to mark media job failed: {error}"))?;
                    failed += 1;
                }
            }
        }
    } else {
        let app_data_dir = app_data_dir.to_path_buf();
        let handles = jobs_by_worker
            .into_iter()
            .map(|jobs| {
                let app_data_dir = app_data_dir.clone();
                std::thread::spawn(move || -> Result<(usize, usize), String> {
                    let database = open_worker_database(&app_data_dir)?;
                    let mut processed = 0usize;
                    let mut failed = 0usize;
                    for mut job in jobs {
                        job.status = MediaEnrichmentJobStatus::Running;
                        job.started_at_epoch_ms = Some(now_epoch_ms());
                        job.completed_at_epoch_ms = None;
                        job.error_message = None;
                        database
                            .upsert_media_enrichment_job(&job)
                            .map_err(|error| format!("failed to mark media job running: {error}"))?;
                        match regenerate_asset_media_internal(&database, &app_data_dir, &job.asset_id.0) {
                            Ok(_) => {
                                job.status = MediaEnrichmentJobStatus::Succeeded;
                                job.completed_at_epoch_ms = Some(now_epoch_ms());
                                job.error_message = None;
                                database
                                    .upsert_media_enrichment_job(&job)
                                    .map_err(|error| format!("failed to mark media job succeeded: {error}"))?;
                                processed += 1;
                            }
                            Err(error_message) => {
                                job.status = MediaEnrichmentJobStatus::Failed;
                                job.completed_at_epoch_ms = Some(now_epoch_ms());
                                job.error_message = Some(error_message);
                                database
                                    .upsert_media_enrichment_job(&job)
                                    .map_err(|error| format!("failed to mark media job failed: {error}"))?;
                                failed += 1;
                            }
                        }
                    }
                    Ok((processed, failed))
                })
            })
            .collect::<Vec<_>>();

        for handle in handles {
            let (worker_processed, worker_failed) = handle
                .join()
                .map_err(|_| "media worker thread panicked".to_string())??;
            processed += worker_processed;
            failed += worker_failed;
        }
    }

    Ok(OperationResult {
        message: format!(
            "Processed {processed} media job(s), failed {failed} (media concurrency {})",
            runtime_tuning.media_concurrency
        ),
    })
}

fn select_primary_thumbnail_internal(
    database: &SqliteDatabase,
    asset_id: &str,
    thumbnail_id: &str,
) -> Result<OperationResult, String> {
    let mut asset = find_asset(database, asset_id)?;
    let mut thumbnails = database
        .list_thumbnails_for_asset(&asset.id)
        .map_err(|error| format!("failed to load thumbnails: {error}"))?;

    let mut selected_path = None;
    for thumbnail in &mut thumbnails {
        if thumbnail.id == thumbnail_id {
            thumbnail.kind = ThumbnailKind::Primary;
            thumbnail.source = ThumbnailSource::UserSelected;
            selected_path = Some(thumbnail.path.to_string_lossy().to_string());
        } else {
            thumbnail.kind = ThumbnailKind::Scene;
        }
    }

    let Some(selected_path) = selected_path else {
        return Err(format!("thumbnail not found: {thumbnail_id}"));
    };

    database
        .replace_thumbnails(&asset.id, &thumbnails)
        .map_err(|error| format!("failed to update thumbnails: {error}"))?;
    asset.primary_thumbnail_id = Some(selected_path);
    asset.thumbnail_status = ThumbnailStatus::Ready;
    database
        .upsert_asset(&asset)
        .map_err(|error| format!("failed to update asset primary thumbnail: {error}"))?;

    Ok(OperationResult {
        message: "Updated primary thumbnail".into(),
    })
}

fn generate_thumbnail_at_internal(
    database: &SqliteDatabase,
    app_data_dir: &Path,
    asset_id: &str,
    time_seconds: u64,
) -> Result<OperationResult, String> {
    let inspector = media_inspector_from_settings_for_dir(database, app_data_dir)?;
    let asset = find_asset(database, asset_id)?;
    let primary_instance = primary_instance_for_asset(database, &asset.id)?;
    let thumbnail_dir = app_data_dir.join("thumbnails").join(&asset.id.0);
    fs::create_dir_all(&thumbnail_dir)
        .map_err(|error| format!("failed to create thumbnail dir: {error}"))?;

    let position_ms = time_seconds.saturating_mul(1000);
    let output_path = thumbnail_dir.join(format!("custom-{}.png", position_ms));
    let request = ThumbnailRequest {
        input_path: primary_instance.path.clone(),
        output_path: output_path.clone(),
        position_ms: Some(position_ms),
    };

    let mut artifact = inspector
        .create_thumbnail(&request)
        .map_err(|error| format!("failed to generate thumbnail: {error}"))?;
    artifact.id = format!("{}:custom:{}", asset.id.0, position_ms);
    artifact.kind = ThumbnailKind::Scene;
    artifact.source = ThumbnailSource::UserSelected;
    artifact.generated_at_epoch_ms = now_epoch_ms();

    database
        .upsert_thumbnail(&asset.id, &artifact)
        .map_err(|error| format!("failed to save generated thumbnail: {error}"))?;
    database
        .record_history_event(
            &asset.id,
            "asset_thumbnail_generated_at",
            Some(&json!({ "timeSeconds": time_seconds, "thumbnailId": artifact.id }).to_string()),
        )
        .map_err(|error| format!("failed to record thumbnail generation history: {error}"))?;

    Ok(OperationResult {
        message: format!("Generated thumbnail at {time_seconds}s"),
    })
}

fn toggle_thumbnail_pin_internal(
    database: &SqliteDatabase,
    asset_id: &str,
    thumbnail_id: &str,
) -> Result<OperationResult, String> {
    let asset = find_asset(database, asset_id)?;
    let mut thumbnails = database
        .list_thumbnails_for_asset(&asset.id)
        .map_err(|error| format!("failed to load thumbnails: {error}"))?;

    let target = thumbnails
        .iter_mut()
        .find(|thumbnail| thumbnail.id == thumbnail_id)
        .ok_or_else(|| format!("thumbnail not found: {thumbnail_id}"))?;

    if target.kind == ThumbnailKind::Primary {
        return Err("primary thumbnail cannot be pinned".into());
    }

    target.pinned = !target.pinned;
    let pinned = target.pinned;

    database
        .replace_thumbnails(&asset.id, &thumbnails)
        .map_err(|error| format!("failed to save thumbnail pins: {error}"))?;

    Ok(OperationResult {
        message: if pinned {
            "Pinned thumbnail".into()
        } else {
            "Unpinned thumbnail".into()
        },
    })
}

fn regenerate_non_primary_thumbnails_random_internal(
    database: &SqliteDatabase,
    app_data_dir: &Path,
    asset_id: &str,
) -> Result<OperationResult, String> {
    let inspector = media_inspector_from_settings_for_dir(database, app_data_dir)?;
    let asset = find_asset(database, asset_id)?;
    let primary_instance = primary_instance_for_asset(database, &asset.id)?;
    let thumbnails = database
        .list_thumbnails_for_asset(&asset.id)
        .map_err(|error| format!("failed to load thumbnails: {error}"))?;
    let (primary_thumbnail, thumbnails) = split_primary_thumbnail(thumbnails);
    let Some(primary_thumbnail) = primary_thumbnail else {
        return regenerate_asset_media_internal(database, app_data_dir, asset_id);
    };
    let primary_position_ms = primary_thumbnail.time_ms;
    let previous_non_primary_positions = thumbnails
        .iter()
        .filter(|thumbnail| thumbnail.kind == ThumbnailKind::Scene)
        .filter_map(|thumbnail| thumbnail.time_ms)
        .collect::<Vec<_>>();
    let pinned_non_primary = thumbnails
        .into_iter()
        .filter(|thumbnail| thumbnail.kind == ThumbnailKind::Scene && thumbnail.pinned)
        .collect::<Vec<_>>();
    let thumbnail_dir = app_data_dir.join("thumbnails").join(&asset.id.0);
    fs::create_dir_all(&thumbnail_dir)
        .map_err(|error| format!("failed to create thumbnail dir: {error}"))?;
    let non_primary_target_count = 4usize;
    let generated_count = non_primary_target_count.saturating_sub(pinned_non_primary.len());
    let mut preserved_thumbnails = pinned_non_primary.clone();
    preserved_thumbnails.push(primary_thumbnail.clone());
    let available_slots = available_scene_alt_slots(&asset.id, &preserved_thumbnails, generated_count);
    let mut excluded_positions = previous_non_primary_positions;
    if let Some(primary_position_ms) = primary_position_ms {
        excluded_positions.push(primary_position_ms);
    }
    let mut thumbnails = rebuild_non_primary_thumbnail_set(
        &inspector,
        &thumbnail_dir,
        &asset.id,
        &primary_instance.path,
        asset.metadata.as_ref().and_then(|value| value.duration_ms),
        &excluded_positions,
        primary_thumbnail,
        &available_slots,
    )?;
    thumbnails.extend(pinned_non_primary);
    thumbnails.sort_by(|left, right| {
        if left.kind != right.kind {
            return if left.kind == ThumbnailKind::Primary {
                std::cmp::Ordering::Less
            } else {
                std::cmp::Ordering::Greater
            };
        }
        left.time_ms.cmp(&right.time_ms).then_with(|| left.id.cmp(&right.id))
    });

    database
        .replace_thumbnails(&asset.id, &thumbnails)
        .map_err(|error| format!("failed to save regenerated thumbnails: {error}"))?;
    database
        .record_history_event(
            &asset.id,
            "asset_non_primary_thumbnails_regenerated",
            Some(&json!({ "count": thumbnails.len().saturating_sub(1) }).to_string()),
        )
        .map_err(|error| format!("failed to record thumbnail regeneration history: {error}"))?;

    Ok(OperationResult {
        message: format!(
            "Regenerated non-primary thumbnails ({})",
            thumbnails.len().saturating_sub(1)
        ),
    })
}

#[cfg(test)]
mod tests {
    use super::{
        available_scene_alt_slots, content_signature, is_fp1_signature, parse_scene_alt_slot,
        split_primary_thumbnail, FULL_FINGERPRINT_LIMIT_BYTES,
    };
    use ghiaccio_core::domain::{
        ThumbnailArtifact, ThumbnailKind, ThumbnailSource, VideoAssetId,
    };
    use std::fs;
    use std::io::{Seek, Write};
    use std::path::PathBuf;
    use std::sync::atomic::{AtomicU64, Ordering};
    use std::thread;
    use std::time::Duration;

    static TEST_DIR_COUNTER: AtomicU64 = AtomicU64::new(0);

    fn scene_thumbnail(asset_id: &VideoAssetId, slot: usize) -> ThumbnailArtifact {
        ThumbnailArtifact {
            id: format!("{}:scene-alt:{:02}", asset_id.0, slot),
            path: PathBuf::from(format!("scene-random-slot-{slot:02}.png")),
            kind: ThumbnailKind::Scene,
            time_ms: Some(slot as u64 * 1_000),
            source: ThumbnailSource::Auto,
            pinned: true,
            width: Some(320),
            height: Some(180),
            score: None,
            generated_at_epoch_ms: 1,
        }
    }

    fn unique_temp_dir(prefix: &str) -> PathBuf {
        let suffix = TEST_DIR_COUNTER.fetch_add(1, Ordering::Relaxed);
        let path = std::env::temp_dir().join(format!(
            "ghiaccio-vault-{prefix}-{}-{suffix}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&path);
        fs::create_dir_all(&path).unwrap();
        path
    }

    #[test]
    fn parse_scene_alt_slot_reads_suffix() {
        let asset_id = VideoAssetId("asset-1".into());
        assert_eq!(
            parse_scene_alt_slot(&asset_id, "asset-1:scene-alt:03"),
            Some(3)
        );
        assert_eq!(parse_scene_alt_slot(&asset_id, "asset-1:scene:03"), None);
    }

    #[test]
    fn available_scene_alt_slots_skip_preserved_slots() {
        let asset_id = VideoAssetId("asset-1".into());
        let preserved = vec![scene_thumbnail(&asset_id, 1), scene_thumbnail(&asset_id, 3)];
        assert_eq!(available_scene_alt_slots(&asset_id, &preserved, 3), vec![2, 4, 5]);
    }

    #[test]
    fn available_scene_alt_slots_skip_primary_promoted_from_scene_alt() {
        let asset_id = VideoAssetId("asset-1".into());
        let mut promoted_primary = scene_thumbnail(&asset_id, 1);
        promoted_primary.kind = ThumbnailKind::Primary;
        let preserved = vec![promoted_primary, scene_thumbnail(&asset_id, 3)];
        assert_eq!(available_scene_alt_slots(&asset_id, &preserved, 3), vec![2, 4, 5]);
    }

    #[test]
    fn split_primary_thumbnail_preserves_non_primary_entries() {
        let asset_id = VideoAssetId("asset-1".into());
        let mut primary = scene_thumbnail(&asset_id, 9);
        primary.kind = ThumbnailKind::Primary;
        let pinned_scene = scene_thumbnail(&asset_id, 1);
        let regular_scene = scene_thumbnail(&asset_id, 2);
        let (found_primary, remaining) =
            split_primary_thumbnail(vec![pinned_scene.clone(), primary.clone(), regular_scene.clone()]);
        assert_eq!(found_primary.as_ref().map(|thumbnail| thumbnail.id.as_str()), Some(primary.id.as_str()));
        assert_eq!(remaining.len(), 2);
        assert!(remaining.iter().any(|thumbnail| thumbnail.id == pinned_scene.id));
        assert!(remaining.iter().any(|thumbnail| thumbnail.id == regular_scene.id));
    }

    #[test]
    fn full_fingerprint_changes_when_small_file_bytes_change() {
        let root = unique_temp_dir("fingerprint-small");
        let file_path = root.join("clip.bin");
        fs::write(&file_path, b"abcdef").unwrap();

        let first = content_signature(&file_path, fs::metadata(&file_path).unwrap().len()).unwrap();
        fs::write(&file_path, b"abcdeg").unwrap();
        let second = content_signature(&file_path, fs::metadata(&file_path).unwrap().len()).unwrap();

        assert_ne!(first, second);
        assert!(first.starts_with("fp1:6:full:"));
        assert!(second.starts_with("fp1:6:full:"));

        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn sampled_fingerprint_changes_when_sampled_region_changes() {
        let root = unique_temp_dir("fingerprint-large");
        let file_path = root.join("clip.bin");
        let file_len = FULL_FINGERPRINT_LIMIT_BYTES + 1024;
        let mut bytes = vec![0u8; file_len as usize];
        let mid_index = (file_len / 2) as usize;
        bytes[mid_index] = 7;
        fs::write(&file_path, &bytes).unwrap();

        let first = content_signature(&file_path, file_len).unwrap();
        bytes[mid_index] = 8;
        fs::write(&file_path, &bytes).unwrap();
        let second = content_signature(&file_path, file_len).unwrap();

        assert_ne!(first, second);
        assert!(first.starts_with("fp1:8389632:sample:"));
        assert!(second.starts_with("fp1:8389632:sample:"));

        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn fingerprint_matches_for_identical_bytes_in_different_paths() {
        let root = unique_temp_dir("fingerprint-paths");
        let first_path = root.join("clip-a.bin");
        let second_path = root.join("clip-b.bin");
        let bytes = b"same bytes every time";
        fs::write(&first_path, bytes).unwrap();
        fs::write(&second_path, bytes).unwrap();

        let first = content_signature(&first_path, fs::metadata(&first_path).unwrap().len()).unwrap();
        let second =
            content_signature(&second_path, fs::metadata(&second_path).unwrap().len()).unwrap();

        assert_eq!(first, second);

        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn fingerprint_ignores_mtime_only_changes() {
        let root = unique_temp_dir("fingerprint-mtime");
        let file_path = root.join("clip.bin");
        fs::write(&file_path, b"stable bytes").unwrap();

        let first = content_signature(&file_path, fs::metadata(&file_path).unwrap().len()).unwrap();
        thread::sleep(Duration::from_millis(20));
        let mut file = fs::OpenOptions::new().write(true).open(&file_path).unwrap();
        file.seek(std::io::SeekFrom::Start(0)).unwrap();
        file.write_all(b"stable bytes").unwrap();
        file.flush().unwrap();

        let second = content_signature(&file_path, fs::metadata(&file_path).unwrap().len()).unwrap();
        assert_eq!(first, second);

        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn fp1_signature_detection_is_prefix_based() {
        assert!(is_fp1_signature(Some("fp1:123:full:abcd")));
        assert!(!is_fp1_signature(Some("123:1775991545329")));
        assert!(!is_fp1_signature(None));
    }
}

fn regenerate_assets_media_internal(
    database: &SqliteDatabase,
    app_data_dir: &Path,
    asset_ids: &[String],
) -> Result<OperationResult, String> {
    let mut processed = 0usize;

    for asset_id in asset_ids {
        regenerate_asset_media_internal(database, app_data_dir, asset_id)?;
        processed += 1;
    }

    Ok(OperationResult {
        message: if processed == 0 {
            "No assets selected".into()
        } else {
            format!("Regenerated media info for {processed} asset(s)")
        },
    })
}

fn storage_root_name<'a>(storage_roots: &'a [StorageRoot], id: &StorageRootId) -> &'a str {
    storage_roots
        .iter()
        .find(|root| root.id == *id)
        .map(|root| root.name.as_str())
        .unwrap_or("Unknown")
}

fn watch_folder_display_name(watch_folder: &WatchFolder) -> String {
    watch_folder
        .path
        .file_name()
        .and_then(|value| value.to_str())
        .filter(|value| !value.is_empty())
        .map(ToOwned::to_owned)
        .unwrap_or_else(|| watch_folder.path.display().to_string())
}

fn is_resolvable_thumbnail_reference(value: &str) -> bool {
    value.starts_with("data:")
        || value.starts_with("http://")
        || value.starts_with("https://")
        || value.starts_with('/')
        || value.contains(":\\")
}

fn collect_job_summary(database: &SqliteDatabase) -> Result<DashboardJobSummary, String> {
    let jobs = database
        .list_all_jobs()
        .map_err(|error| format!("failed to load jobs: {error}"))?;

    let mut summary = DashboardJobSummary {
        queued: 0,
        running: 0,
        failed: 0,
        succeeded: 0,
    };

    for job in jobs {
        match job.status {
            OrganizationJobStatus::Queued => summary.queued += 1,
            OrganizationJobStatus::Running => summary.running += 1,
            OrganizationJobStatus::Failed => summary.failed += 1,
            OrganizationJobStatus::Succeeded => summary.succeeded += 1,
            OrganizationJobStatus::Cancelled => {}
        }
    }

    Ok(summary)
}

fn collect_scan_summary(database: &SqliteDatabase) -> Result<DashboardScanSummary, String> {
    let session = database
        .latest_scan_session()
        .map_err(|error| format!("failed to load latest scan session: {error}"))?;

    Ok(match session {
        Some(session) => DashboardScanSummary {
            status: format!("{:?}", session.status),
            files_scanned: session.files_scanned,
            discovered_assets: session.discovered_assets,
            changed_assets: session.changed_assets,
            unchanged_assets: session.unchanged_assets,
            missing_assets: session.missing_assets,
            enqueued_media_jobs: session.enqueued_media_jobs,
        },
        None => DashboardScanSummary {
            status: "Idle".into(),
            files_scanned: 0,
            discovered_assets: 0,
            changed_assets: 0,
            unchanged_assets: 0,
            missing_assets: 0,
            enqueued_media_jobs: 0,
        },
    })
}

fn collect_media_summary(database: &SqliteDatabase) -> Result<DashboardMediaSummary, String> {
    let jobs = database
        .list_all_media_enrichment_jobs()
        .map_err(|error| format!("failed to load media enrichment jobs: {error}"))?;

    let mut queued = 0usize;
    let mut running = 0usize;
    let mut failed = 0usize;
    let mut succeeded = 0usize;
    let mut completed_durations = Vec::new();

    for job in jobs {
        match job.status {
            MediaEnrichmentJobStatus::Queued => queued += 1,
            MediaEnrichmentJobStatus::Running => running += 1,
            MediaEnrichmentJobStatus::Failed => failed += 1,
            MediaEnrichmentJobStatus::Succeeded => {
                succeeded += 1;
                if let (Some(started), Some(completed)) =
                    (job.started_at_epoch_ms, job.completed_at_epoch_ms)
                {
                    if completed > started {
                        completed_durations.push(completed - started);
                    }
                }
            }
            MediaEnrichmentJobStatus::Cancelled => {}
        }
    }

    let average_ms = if completed_durations.is_empty() {
        12_000u64
    } else {
        completed_durations.iter().sum::<u64>() / completed_durations.len() as u64
    };
    let estimated_remaining_seconds = if queued + running == 0 {
        Some(0)
    } else {
        Some(((queued + running) as u64 * average_ms) / 1000)
    };

    Ok(DashboardMediaSummary {
        queued,
        running,
        failed,
        succeeded,
        estimated_remaining_seconds,
    })
}

fn load_dashboard_data(database: &SqliteDatabase) -> Result<DashboardData, String> {
    let storage_roots = database
        .list_storage_roots()
        .map_err(|error| format!("failed to load storage roots: {error}"))?;
    let watch_folders = database
        .list_watch_folders()
        .map_err(|error| format!("failed to load watch folders: {error}"))?;
    let presets = database
        .list_presets()
        .map_err(|error| format!("failed to load presets: {error}"))?;

    Ok(DashboardData {
        watch_sources: watch_folders
            .into_iter()
            .map(|watch_folder| {
                let root = storage_roots
                    .iter()
                    .find(|root| root.id == watch_folder.storage_root_id);
                let (status, note) = root
                    .map(|storage_root| {
                        live_availability(
                            storage_root.storage_type,
                            storage_root.availability,
                            &watch_folder.path,
                        )
                    })
                    .unwrap_or(("Unknown", Some("保管場所が見つかりません".into())));
                DashboardWatchSource {
                    name: root
                        .map(|storage_root| storage_root.name.clone())
                        .unwrap_or_else(|| watch_folder.id.0.clone()),
                    path: watch_folder.path.display().to_string(),
                    mode: scan_mode_label(watch_folder.scan_mode).into(),
                    status: status.into(),
                    note,
                    assets: if watch_folder.enabled {
                        "初回スキャン待ち".into()
                    } else {
                        "無効".into()
                    },
                }
            })
            .collect(),
        storage_targets: storage_roots
            .iter()
            .filter(|root| {
                matches!(
                    root.role,
                    StorageRole::Library | StorageRole::FavoritesBackup | StorageRole::Archive
                )
            })
            .map(|root| {
                let (status, status_note) =
                    live_availability(root.storage_type, root.availability, &root.root_path);
                DashboardStorageTarget {
                    id: root.id.0.clone(),
                    name: root.name.clone(),
                    note: storage_role_label(root.role).into(),
                    path: root.root_path.display().to_string(),
                    policy: storage_policy_label(root.role).into(),
                    status: status.into(),
                    status_note,
                }
            })
            .collect(),
        presets: presets
            .iter()
            .map(|preset| DashboardPreset {
                id: preset.id.0.clone(),
                name: preset.name.clone(),
                action: preset_action_label(preset.action, preset.favorite_copy_enabled),
                result: preset.target_path_template.clone(),
            })
            .collect(),
        scene_frames: vec![
            "00:24".into(),
            "00:48".into(),
            "01:12".into(),
            "01:36".into(),
            "02:00".into(),
            "02:24".into(),
        ],
        job_summary: collect_job_summary(database)?,
        scan_summary: collect_scan_summary(database)?,
        media_summary: collect_media_summary(database)?,
    })
}

fn load_storage_configuration(
    database: &SqliteDatabase,
) -> Result<StorageConfigurationData, String> {
    let storage_roots = database
        .list_storage_roots()
        .map_err(|error| format!("failed to load storage roots: {error}"))?;
    let watch_folders = database
        .list_watch_folders()
        .map_err(|error| format!("failed to load watch folders: {error}"))?;
    let presets = database
        .list_presets()
        .map_err(|error| format!("failed to load presets: {error}"))?;

    Ok(StorageConfigurationData {
        storage_roots: storage_roots
            .iter()
            .map(|root| {
                let (effective_availability, availability_note) =
                    live_availability(root.storage_type, root.availability, &root.root_path);
                StorageRootRow {
                    id: root.id.0.clone(),
                    name: root.name.clone(),
                    role_key: format!("{:?}", root.role),
                    role: storage_role_label(root.role).into(),
                    storage_type: storage_type_label(root.storage_type).into(),
                    availability: storage_status_label(root.availability).into(),
                    effective_availability: effective_availability.into(),
                    availability_note,
                    writable: root.writable,
                    path: root.root_path.display().to_string(),
                }
            })
            .collect(),
        watch_folders: watch_folders
            .iter()
            .map(|folder| {
                let root = storage_roots.iter().find(|root| root.id == folder.storage_root_id);
                let (effective_availability, availability_note) = root
                    .map(|root| live_availability(root.storage_type, root.availability, &folder.path))
                    .map(|(status, note)| (status.to_string(), note))
                    .unwrap_or(("Unknown".into(), Some("保管場所が見つかりません".into())));
                WatchFolderRow {
                    id: folder.id.0.clone(),
                    storage_root_id: folder.storage_root_id.0.clone(),
                    storage_root_name: storage_root_name(&storage_roots, &folder.storage_root_id)
                        .into(),
                    area: asset_area_label(folder.area).into(),
                    scan_mode: scan_mode_label(folder.scan_mode).into(),
                    enabled: folder.enabled,
                    effective_availability,
                    availability_note,
                    path: folder.path.display().to_string(),
                }
            })
            .collect(),
        presets: presets
            .iter()
            .map(|preset| PresetRow {
                id: preset.id.0.clone(),
                name: preset.name.clone(),
                action: preset_action_label(preset.action, preset.favorite_copy_enabled),
                target_storage_root_id: preset.target_storage_root_id.0.clone(),
                target: storage_root_name(&storage_roots, &preset.target_storage_root_id).into(),
                favorite_target_storage_root_id: preset
                    .favorite_target_storage_root_id
                    .as_ref()
                    .map(|value| value.0.clone()),
                favorite_target: preset
                    .favorite_target_storage_root_id
                    .as_ref()
                    .map(|value| storage_root_name(&storage_roots, value).to_string()),
                path_template: preset.target_path_template.clone(),
                tags: preset.default_tags.clone(),
                favorite_copy_enabled: preset.favorite_copy_enabled,
            })
            .collect(),
    })
}

fn build_inbox_row(
    database: &SqliteDatabase,
    storage_roots: &[StorageRoot],
    storage_root_availability: &std::collections::HashMap<String, bool>,
    watch_folders: &[WatchFolder],
    asset: VideoAsset,
) -> Result<InboxAssetRow, String> {
    let instances = database
        .list_instances_for_asset(&asset.id)
        .map_err(|error| format!("failed to load asset instances: {error}"))?;
    let instance = instances
        .iter()
        .find(|instance| instance.kind == AssetInstanceKind::Primary)
        .or_else(|| instances.first());

    let (source_name, source_detail, source_key, path, title, file_timestamp_epoch_ms, file_available) = if let Some(instance) = instance {
        let watch_folder = instance
            .watch_folder_id
            .as_ref()
            .and_then(|watch_folder_id| watch_folders.iter().find(|folder| folder.id == *watch_folder_id));
        let detail = watch_folder
            .map(watch_folder_display_name)
            .unwrap_or_else(|| instance.path.parent().map(|value| value.display().to_string()).unwrap_or_default());
        let key = watch_folder
            .map(|folder| folder.id.0.clone())
            .unwrap_or_else(|| instance.storage_root_id.0.clone());
        (
            storage_root_name(storage_roots, &instance.storage_root_id).to_string(),
            detail,
            key,
            instance.path.display().to_string(),
            instance_title(&instance.path, &asset.id.0),
            instance.modified_at_epoch_ms.or(Some(instance.created_at_epoch_ms)),
            storage_root_availability
                .get(&instance.storage_root_id.0)
                .copied()
                .unwrap_or(true),
        )
    } else {
        (
            "Unknown".into(),
            String::new(),
            "unknown".into(),
            String::new(),
            asset.id.0.clone(),
            None,
            false,
        )
    };

    let media_health_status = if file_available {
        media_health_label(asset.media_health_status).to_string()
    } else {
        "MissingFile".into()
    };
    let media_health_note = if file_available {
        asset.media_health_note.clone()
    } else if path.is_empty() {
        Some("再生元ファイルの参照が見つかりません。".into())
    } else {
        Some(format!("再生元ファイルが見つかりません: {path}"))
    };

    Ok(InboxAssetRow {
        id: asset.id.0,
        title,
        source_name,
        source_detail,
        source_key,
        path,
        file_available,
        thumbnail_path: asset
            .primary_thumbnail_id
            .clone()
            .filter(|value| is_resolvable_thumbnail_reference(value)),
        duration: format_duration(asset.metadata.as_ref().and_then(|meta| meta.duration_ms)),
        imported_at_epoch_ms: Some(asset.imported_at_epoch_ms),
        imported_at: format_epoch_ms(Some(asset.imported_at_epoch_ms)),
        file_timestamp_epoch_ms,
        file_timestamp: format_epoch_ms(file_timestamp_epoch_ms),
        resolution: format_resolution(&asset.metadata),
        media_health_status,
        media_health_note,
        review_status_key: format!("{:?}", asset.review_status),
        review_status: review_status_label(asset.review_status).into(),
        tags: asset.tags.clone(),
        retention_class: retention_label(asset.retention_class).into(),
        scene_label: if asset.thumbnail_status == ThumbnailStatus::Ready {
            "6 scene frames".into()
        } else {
            "scene planning pending".into()
        },
        summary: asset.comment.unwrap_or_else(|| "No notes".into()),
    })
}

fn sort_inbox_rows(assets: &mut [InboxAssetRow], sort_key: &str, sort_direction: &str) {
    assets.sort_by(|left, right| match sort_key {
        "source" => left
            .source_name
            .cmp(&right.source_name)
            .then_with(|| left.source_detail.cmp(&right.source_detail))
            .then_with(|| left.title.cmp(&right.title)),
        "duration" => duration_to_seconds(&left.duration)
            .cmp(&duration_to_seconds(&right.duration))
            .then_with(|| left.title.cmp(&right.title)),
        "review" => left
            .review_status
            .cmp(&right.review_status)
            .then_with(|| left.title.cmp(&right.title)),
        "importedAt" => left
            .imported_at_epoch_ms
            .cmp(&right.imported_at_epoch_ms)
            .then_with(|| left.title.cmp(&right.title)),
        "fileTimestamp" => left
            .file_timestamp_epoch_ms
            .cmp(&right.file_timestamp_epoch_ms)
            .then_with(|| left.title.cmp(&right.title)),
        _ => left.title.cmp(&right.title),
    });
    if sort_direction == "desc" {
        assets.reverse();
    }
}

fn collect_inbox_sources(rows: &[InboxAssetRow]) -> Vec<InboxSourceOption> {
    let mut counts = std::collections::BTreeMap::<String, (String, usize)>::new();
    for row in rows {
        let label = if row.source_detail.is_empty() {
            row.source_name.clone()
        } else {
            format!("{} / {}", row.source_name, row.source_detail)
        };
        let entry = counts.entry(row.source_key.clone()).or_insert((label, 0));
        entry.1 += 1;
    }

    counts
        .into_iter()
        .map(|(key, (label, count))| InboxSourceOption { key, label, count })
        .collect()
}

fn inbox_presets(database: &SqliteDatabase) -> Result<Vec<DashboardPreset>, String> {
    let presets = database
        .list_presets()
        .map_err(|error| format!("failed to load presets: {error}"))?;

    Ok(presets
        .into_iter()
        .map(|preset| DashboardPreset {
            id: preset.id.0,
            name: preset.name,
            action: preset_action_label(preset.action, preset.favorite_copy_enabled),
            result: preset.target_path_template,
        })
        .collect())
}

fn load_inbox_overview(database: &SqliteDatabase) -> Result<InboxOverviewData, String> {
    let page = load_inbox_page(
        database,
        0,
        usize::MAX / 4,
        "title",
        "asc",
        None,
        None,
        Some("all"),
        None,
    )?;

    Ok(InboxOverviewData {
        assets: page.assets,
        presets: page.presets,
    })
}

fn load_review_queue(database: &SqliteDatabase) -> Result<ReviewQueueData, String> {
    let storage_roots = database
        .list_storage_roots()
        .map_err(|error| format!("failed to load storage roots: {error}"))?;
    let storage_root_availability = storage_root_availability_map(&storage_roots);
    let watch_folders = database
        .list_watch_folders()
        .map_err(|error| format!("failed to load watch folders: {error}"))?;
    let assets = database
        .list_inbox_assets()
        .map_err(|error| format!("failed to load inbox assets: {error}"))?;
    let mut rows = assets
        .into_iter()
        .map(|asset| {
            build_inbox_row(
                database,
                &storage_roots,
                &storage_root_availability,
                &watch_folders,
                asset,
            )
        })
        .collect::<Result<Vec<_>, _>>()?;

    rows.retain(|row| row.review_status_key == "New" && row.media_health_status == "Healthy" && row.file_available);
    sort_inbox_rows(&mut rows, "fileTimestamp", "desc");

    Ok(ReviewQueueData {
        total: rows.len(),
        assets: rows,
        presets: inbox_presets(database)?,
    })
}

fn load_inbox_page(
    database: &SqliteDatabase,
    offset: usize,
    limit: usize,
    sort_key: &str,
    sort_direction: &str,
    source_filter: Option<&str>,
    review_filter: Option<&str>,
    health_filter: Option<&str>,
    search_query: Option<&str>,
) -> Result<InboxPageData, String> {
    let storage_roots = database
        .list_storage_roots()
        .map_err(|error| format!("failed to load storage roots: {error}"))?;
    let storage_root_availability = storage_root_availability_map(&storage_roots);
    let watch_folders = database
        .list_watch_folders()
        .map_err(|error| format!("failed to load watch folders: {error}"))?;
    let assets = database
        .list_inbox_assets()
        .map_err(|error| format!("failed to load inbox assets: {error}"))?;
    let mut rows = assets
        .into_iter()
        .map(|asset| {
            build_inbox_row(
                database,
                &storage_roots,
                &storage_root_availability,
                &watch_folders,
                asset,
            )
        })
        .collect::<Result<Vec<_>, _>>()?;
    let available_sources = collect_inbox_sources(&rows);
    if let Some(source_filter) = source_filter.filter(|value| !value.is_empty() && *value != "all") {
        rows.retain(|row| row.source_key == source_filter);
    }
    if let Some(review_filter) = review_filter.filter(|value| !value.is_empty() && *value != "all") {
        rows.retain(|row| row.review_status_key == review_filter);
    }
    match health_filter.unwrap_or("healthyOnly") {
        "healthyOnly" => rows.retain(|row| row.media_health_status == "Healthy"),
        "problemOnly" => rows.retain(|row| row.media_health_status != "Healthy"),
        _ => {}
    }
    if let Some(search_query) = search_query.map(str::trim).filter(|value| !value.is_empty()) {
        let query = search_query.to_lowercase();
        rows.retain(|row| {
            row.title.to_lowercase().contains(&query)
                || row.path.to_lowercase().contains(&query)
                || row.source_name.to_lowercase().contains(&query)
                || row.source_detail.to_lowercase().contains(&query)
                || row.media_health_status.to_lowercase().contains(&query)
                || row
                    .media_health_note
                    .as_ref()
                    .map(|value| value.to_lowercase().contains(&query))
                    .unwrap_or(false)
                || row.tags.iter().any(|tag| tag.to_lowercase().contains(&query))
        });
    }
    sort_inbox_rows(&mut rows, sort_key, sort_direction);
    let total = rows.len();
    let page_assets = rows
        .into_iter()
        .skip(offset)
        .take(limit)
        .collect::<Vec<_>>();

    Ok(InboxPageData {
        assets: page_assets,
        presets: inbox_presets(database)?,
        available_sources,
        total,
        offset,
        limit,
        has_more: offset.saturating_add(limit) < total,
    })
}

fn thumbnail_source_label(source: ThumbnailSource) -> &'static str {
    match source {
        ThumbnailSource::Auto => "Auto",
        ThumbnailSource::UserSelected => "UserSelected",
    }
}

fn load_asset_detail(database: &SqliteDatabase, asset_id: &str) -> Result<AssetDetailData, String> {
    let asset = find_asset(database, asset_id)?;
    let thumbnails = database
        .list_thumbnails_for_asset(&asset.id)
        .map_err(|error| format!("failed to load asset thumbnails: {error}"))?;

    Ok(AssetDetailData {
        asset_id: asset.id.0.clone(),
        scene_thumbnails: thumbnails
            .into_iter()
            .map(|thumbnail| SceneThumbnailRow {
                id: thumbnail.id,
                path: thumbnail.path.to_string_lossy().to_string(),
                time_ms: thumbnail.time_ms,
                is_primary: thumbnail.kind == ThumbnailKind::Primary,
                pinned: thumbnail.pinned,
                source: thumbnail_source_label(thumbnail.source).into(),
                generated_at_epoch_ms: thumbnail.generated_at_epoch_ms,
            })
            .collect(),
    })
}

fn unique_destination_path(destination: &Path) -> PathBuf {
    if !destination.exists() {
        return destination.to_path_buf();
    }

    let stem = destination
        .file_stem()
        .and_then(|value| value.to_str())
        .unwrap_or("file");
    let extension = destination
        .extension()
        .and_then(|value| value.to_str())
        .map(|value| format!(".{value}"))
        .unwrap_or_default();
    let parent = destination.parent().unwrap_or_else(|| Path::new("."));

    for index in 1..10_000 {
        let candidate = parent.join(format!("{stem}-{index:03}{extension}"));
        if !candidate.exists() {
            return candidate;
        }
    }

    destination.to_path_buf()
}

fn execute_file_operation(
    action: OrganizationActionKind,
    source: &Path,
    destination: &Path,
) -> Result<PathBuf, String> {
    if !source.exists() {
        return Err(format!("source does not exist: {}", source.display()));
    }

    if let Some(parent) = destination.parent() {
        fs::create_dir_all(parent).map_err(|error| {
            format!(
                "failed to create destination directory {}: {error}",
                parent.display()
            )
        })?;
    }

    let destination = unique_destination_path(destination);
    match action {
        OrganizationActionKind::Copy => {
            fs::copy(source, &destination).map_err(|error| {
                format!(
                    "failed to copy {} to {}: {error}",
                    source.display(),
                    destination.display()
                )
            })?;
        }
        OrganizationActionKind::Move => {
            fs::copy(source, &destination).map_err(|error| {
                format!(
                    "failed to move {} to {}: {error}",
                    source.display(),
                    destination.display()
                )
            })?;
            fs::remove_file(source).map_err(|error| {
                format!("failed to remove source {}: {error}", source.display())
            })?;
        }
    }

    Ok(destination)
}

fn find_asset(database: &SqliteDatabase, asset_id: &str) -> Result<VideoAsset, String> {
    database
        .get_asset(&VideoAssetId(asset_id.into()))
        .map_err(|error| format!("failed to load asset {asset_id}: {error}"))?
        .ok_or_else(|| format!("asset not found: {asset_id}"))
}

fn find_preset(database: &SqliteDatabase, preset_id: &str) -> Result<OrganizationPreset, String> {
    database
        .list_presets()
        .map_err(|error| format!("failed to load presets: {error}"))?
        .into_iter()
        .find(|preset| preset.id.0 == preset_id)
        .ok_or_else(|| format!("preset not found: {preset_id}"))
}

fn find_storage_root(
    database: &SqliteDatabase,
    storage_root_id: &str,
) -> Result<StorageRoot, String> {
    database
        .list_storage_roots()
        .map_err(|error| format!("failed to load storage roots: {error}"))?
        .into_iter()
        .find(|root| root.id.0 == storage_root_id)
        .ok_or_else(|| format!("storage root not found: {storage_root_id}"))
}

fn find_watch_folder(database: &SqliteDatabase, watch_folder_id: &str) -> Result<WatchFolder, String> {
    database
        .list_watch_folders()
        .map_err(|error| format!("failed to load watch folders: {error}"))?
        .into_iter()
        .find(|folder| folder.id.0 == watch_folder_id)
        .ok_or_else(|| format!("watch folder not found: {watch_folder_id}"))
}

fn collect_directory_tree(
    root_path: &Path,
    current_path: &Path,
    depth: usize,
    max_depth: usize,
) -> Vec<FolderTreeNode> {
    if depth > max_depth {
        return Vec::new();
    }

    let mut directories = fs::read_dir(current_path)
        .ok()
        .into_iter()
        .flatten()
        .filter_map(|entry| entry.ok())
        .filter_map(|entry| {
            let path = entry.path();
            let metadata = entry.metadata().ok()?;
            if metadata.is_dir() {
                Some(path)
            } else {
                None
            }
        })
        .collect::<Vec<_>>();

    directories.sort();

    directories
        .into_iter()
        .map(|path| {
            let has_children = fs::read_dir(&path)
                .ok()
                .into_iter()
                .flatten()
                .filter_map(|entry| entry.ok())
                .any(|entry| entry.path().is_dir());
            let children_loaded = depth < max_depth || !has_children;
            FolderTreeNode {
                name: path
                    .file_name()
                    .and_then(|value| value.to_str())
                    .unwrap_or("folder")
                    .to_string(),
                full_path: path.display().to_string(),
                relative_path: relative_label_from_root(root_path, &path),
                has_children,
                children_loaded,
                children: if depth < max_depth {
                    collect_directory_tree(root_path, &path, depth + 1, max_depth)
                } else {
                    Vec::new()
                },
            }
        })
        .collect()
}

fn queue_jobs_for_asset(
    database: &SqliteDatabase,
    asset_id: &str,
    preset_id: &str,
) -> Result<usize, String> {
    let mut asset = find_asset(database, asset_id)?;
    let preset = find_preset(database, preset_id)?;
    let instances = database
        .list_instances_for_asset(&asset.id)
        .map_err(|error| format!("failed to load asset instances: {error}"))?;
    let source_instance = instances
        .iter()
        .find(|instance| instance.kind == AssetInstanceKind::Primary)
        .or_else(|| instances.first())
        .cloned()
        .ok_or_else(|| format!("no source instance found for asset: {asset_id}"))?;

    let requested_at = now_epoch_ms();
    let target_root = find_storage_root(database, &preset.target_storage_root_id.0)?;
    let primary_job = plan_organization(
        &asset,
        &source_instance,
        &preset,
        target_root.root_path.clone(),
        requested_at,
    )
    .map_err(|error| format!("failed to plan organization job: {error}"))?;

    database
        .enqueue_job(&primary_job)
        .map_err(|error| format!("failed to enqueue organization job: {error}"))?;
    database
        .record_history_event(
            &asset.id,
            "job_queued",
            Some(&json!({ "jobId": primary_job.id.0, "presetId": preset.id.0 }).to_string()),
        )
        .map_err(|error| format!("failed to record asset history: {error}"))?;

    let mut enqueued = 1;

    if preset.favorite_copy_enabled {
        if let Some(favorite_root_id) = &preset.favorite_target_storage_root_id {
            let favorite_root = find_storage_root(database, &favorite_root_id.0)?;
            let relative_path =
                plan_destination_relative_path(&asset, &source_instance, &preset)
                    .map_err(|error| format!("failed to build favorite relative path: {error}"))?;
            let favorite_job = OrganizationJob {
                id: OrganizationJobId(format!("job-{}-favorite", requested_at)),
                asset_id: asset.id.clone(),
                preset_id: Some(preset.id.clone()),
                status: OrganizationJobStatus::Queued,
                action: OrganizationActionKind::Copy,
                source_path: source_instance.path.clone(),
                destination_path: favorite_root.root_path.join(relative_path),
                source_storage_root_id: Some(source_instance.storage_root_id.clone()),
                destination_storage_root_id: Some(favorite_root.id.clone()),
                requested_at_epoch_ms: requested_at + 1,
                completed_at_epoch_ms: None,
                error_message: None,
            };
            database
                .enqueue_job(&favorite_job)
                .map_err(|error| format!("failed to enqueue favorite copy job: {error}"))?;
            enqueued += 1;
            asset.retention_class = RetentionClass::Favorite;
        }
    }

    for tag in &preset.default_tags {
        if !asset.tags.contains(tag) {
            asset.tags.push(tag.clone());
        }
    }
    asset.review_status = ReviewStatus::Triaged;
    database
        .upsert_asset(&asset)
        .map_err(|error| format!("failed to update asset after queueing: {error}"))?;

    Ok(enqueued)
}

fn apply_review_decision_internal(
    database: &SqliteDatabase,
    input: ApplyReviewDecisionInput,
) -> Result<OperationResult, String> {
    if let Some(primary_thumbnail_id) = input.primary_thumbnail_id.as_deref() {
        select_primary_thumbnail_internal(database, &input.asset_id, primary_thumbnail_id)?;
    }

    let mut asset = find_asset(database, &input.asset_id)?;
    for tag in input.tags {
        let tag = tag.trim();
        if tag.is_empty() {
            continue;
        }

        if !asset.tags.iter().any(|existing| existing == tag) {
            asset.tags.push(tag.to_string());
        }
    }
    database
        .upsert_asset(&asset)
        .map_err(|error| format!("failed to update asset tags before queueing: {error}"))?;

    let queued = queue_jobs_for_asset(database, &input.asset_id, &input.preset_id)?;
    database
        .record_history_event(
            &asset.id,
            "review_decision_applied",
            Some(
                &json!({
                    "presetId": input.preset_id,
                    "tagCount": asset.tags.len(),
                    "primaryThumbnailId": input.primary_thumbnail_id,
                })
                .to_string(),
            ),
        )
        .map_err(|error| format!("failed to record review history: {error}"))?;

    Ok(OperationResult {
        message: format!("Queued {queued} job(s) from review mode"),
    })
}

fn defer_review_asset_internal(database: &SqliteDatabase, asset_id: &str) -> Result<OperationResult, String> {
    let mut asset = find_asset(database, asset_id)?;
    asset.review_status = ReviewStatus::Deferred;
    database
        .upsert_asset(&asset)
        .map_err(|error| format!("failed to defer asset review: {error}"))?;
    database
        .record_history_event(
            &asset.id,
            "review_deferred",
            Some(&json!({ "assetId": asset_id }).to_string()),
        )
        .map_err(|error| format!("failed to record deferred review history: {error}"))?;

    Ok(OperationResult {
        message: "Deferred review item".into(),
    })
}

fn run_pending_jobs_internal(database: &SqliteDatabase) -> Result<JobExecutionResult, String> {
    let pending_jobs = database
        .list_pending_jobs()
        .map_err(|error| format!("failed to load pending jobs: {error}"))?;

    let mut processed = 0;
    let mut succeeded = 0;
    let mut failed = 0;

    for mut job in pending_jobs {
        processed += 1;
        job.status = OrganizationJobStatus::Running;
        database
            .enqueue_job(&job)
            .map_err(|error| format!("failed to mark job running: {error}"))?;

        let execution = execute_file_operation(job.action, &job.source_path, &job.destination_path);
        let mut asset = find_asset(database, &job.asset_id.0)?;
        let instances = database
            .list_instances_for_asset(&asset.id)
            .map_err(|error| format!("failed to load asset instances: {error}"))?;

        match execution {
            Ok(final_destination) => {
                job.status = OrganizationJobStatus::Succeeded;
                job.completed_at_epoch_ms = Some(now_epoch_ms());
                job.destination_path = final_destination.clone();
                job.error_message = None;
                database
                    .enqueue_job(&job)
                    .map_err(|error| format!("failed to persist succeeded job: {error}"))?;

                if job.action == OrganizationActionKind::Move {
                    if let Some(mut instance) = instances
                        .into_iter()
                        .find(|instance| instance.path == job.source_path)
                    {
                        if let Some(destination_storage_root_id) = &job.destination_storage_root_id
                        {
                            instance.storage_root_id = destination_storage_root_id.clone();
                        }
                        instance.path = final_destination;
                        instance.watch_folder_id = None;
                        instance.kind = AssetInstanceKind::Primary;
                        instance.status = AssetInstanceStatus::Present;
                        database
                            .upsert_instance(&instance)
                            .map_err(|error| format!("failed to update moved instance: {error}"))?;
                    }
                    asset.area = AssetArea::Organized;
                    asset.review_status = ReviewStatus::Organized;
                } else {
                    let new_instance = AssetInstance {
                        id: AssetInstanceId(format!("instance-{}", job.id.0)),
                        asset_id: asset.id.clone(),
                        storage_root_id: job.destination_storage_root_id.clone().ok_or_else(
                            || "copy job missing destination storage root".to_string(),
                        )?,
                        watch_folder_id: None,
                        path: final_destination,
                        file_size_bytes: instances
                            .first()
                            .map(|instance| instance.file_size_bytes)
                            .unwrap_or(0),
                        kind: AssetInstanceKind::Backup,
                        status: AssetInstanceStatus::Present,
                        discovered_at_epoch_ms: now_epoch_ms(),
                        created_at_epoch_ms: now_epoch_ms(),
                        modified_at_epoch_ms: None,
                        content_signature: None,
                        last_seen_scan_session_id: None,
                    };
                    database
                        .upsert_instance(&new_instance)
                        .map_err(|error| format!("failed to create copied instance: {error}"))?;
                }

                database
                    .upsert_asset(&asset)
                    .map_err(|error| format!("failed to update asset after execution: {error}"))?;
                database
                    .record_history_event(
                        &asset.id,
                        "job_succeeded",
                        Some(&json!({ "jobId": job.id.0 }).to_string()),
                    )
                    .map_err(|error| format!("failed to record success history: {error}"))?;
                succeeded += 1;
            }
            Err(error_message) => {
                job.status = OrganizationJobStatus::Failed;
                job.completed_at_epoch_ms = Some(now_epoch_ms());
                job.error_message = Some(error_message.clone());
                database
                    .enqueue_job(&job)
                    .map_err(|error| format!("failed to persist failed job: {error}"))?;
                database
                    .record_history_event(
                        &asset.id,
                        "job_failed",
                        Some(&json!({ "jobId": job.id.0, "error": error_message }).to_string()),
                    )
                    .map_err(|error| format!("failed to record failure history: {error}"))?;
                failed += 1;
            }
        }
    }

    Ok(JobExecutionResult {
        processed,
        succeeded,
        failed,
        message: if processed == 0 {
            "No pending jobs".into()
        } else {
            format!("Processed {processed} jobs")
        },
    })
}

#[tauri::command]
fn bootstrap_storage_state(app: tauri::AppHandle) -> Result<BootstrapState, String> {
    let context = ensure_ready(&app)?;
    Ok(BootstrapState {
        database_path: context.database_path.display().to_string(),
        inbox_model: "Logical inbox backed by many watch folders".into(),
        status: "SQLite ready".into(),
    })
}

#[tauri::command]
fn dashboard_data(app: tauri::AppHandle) -> Result<DashboardData, String> {
    let context = ensure_ready(&app)?;
    load_dashboard_data(&context.database)
}

#[tauri::command]
fn storage_configuration(app: tauri::AppHandle) -> Result<StorageConfigurationData, String> {
    let context = ensure_ready(&app)?;
    load_storage_configuration(&context.database)
}

#[tauri::command]
fn media_tools_configuration(app: tauri::AppHandle) -> Result<MediaToolsConfig, String> {
    let context = ensure_ready(&app)?;
    read_media_tools_config(&context.database)
}

#[tauri::command]
fn scan_filter_configuration(app: tauri::AppHandle) -> Result<ScanFilterConfig, String> {
    let context = ensure_ready(&app)?;
    read_scan_filter_config(&context.database)
}

#[tauri::command]
fn inbox_overview(app: tauri::AppHandle) -> Result<InboxOverviewData, String> {
    let context = ensure_ready(&app)?;
    load_inbox_overview(&context.database)
}

#[tauri::command]
fn review_queue_data(app: tauri::AppHandle) -> Result<ReviewQueueData, String> {
    let context = ensure_ready(&app)?;
    load_review_queue(&context.database)
}

#[tauri::command]
fn inbox_assets_page(
    app: tauri::AppHandle,
    input: InboxPageInput,
) -> Result<InboxPageData, String> {
    let context = ensure_ready(&app)?;
    load_inbox_page(
        &context.database,
        input.offset,
        input.limit,
        &input.sort_key,
        input.sort_direction.as_deref().unwrap_or("asc"),
        input.source_filter.as_deref(),
        input.review_filter.as_deref(),
        input.health_filter.as_deref(),
        input.search_query.as_deref(),
    )
}

#[tauri::command]
fn open_in_external_player(
    app: tauri::AppHandle,
    input: OpenInExternalPlayerInput,
) -> Result<OperationResult, String> {
    let context = ensure_ready(&app)?;
    open_in_external_player_internal(&context.database, &input.asset_id)
}

#[tauri::command]
fn asset_detail(
    app: tauri::AppHandle,
    input: AssetDetailInput,
) -> Result<AssetDetailData, String> {
    let context = ensure_ready(&app)?;
    load_asset_detail(&context.database, &input.asset_id)
}

#[tauri::command]
fn add_storage_root(
    app: tauri::AppHandle,
    input: CreateStorageRootInput,
) -> Result<OperationResult, String> {
    let context = ensure_ready(&app)?;
    let existing_storage_root = input
        .id
        .as_ref()
        .and_then(|id| find_storage_root(&context.database, id).ok());
    let storage_root = StorageRoot {
        id: StorageRootId(input.id.unwrap_or_else(|| make_id("root", &input.name))),
        name: input.name,
        root_path: PathBuf::from(input.path),
        storage_type: parse_storage_type(&input.storage_type)?,
        role: parse_storage_role(&input.role)?,
        availability: parse_storage_availability(&input.availability)?,
        writable: input.writable,
    };
    context
        .database
        .save_storage_root(&storage_root)
        .map_err(|error| format!("failed to save storage root: {error}"))?;
    if let Some(previous) = existing_storage_root {
        if previous.root_path != storage_root.root_path {
            let watch_folders = context
                .database
                .list_watch_folders()
                .map_err(|error| format!("failed to load watch folders: {error}"))?;
            for mut watch_folder in watch_folders
                .into_iter()
                .filter(|folder| folder.storage_root_id == storage_root.id)
            {
                let next_path = watch_folder
                    .path
                    .strip_prefix(&previous.root_path)
                    .ok()
                    .map(|relative| storage_root.root_path.join(relative))
                    .unwrap_or_else(|| storage_root.root_path.clone());
                watch_folder.path = next_path;
                context
                    .database
                    .save_watch_folder(&watch_folder)
                    .map_err(|error| format!("failed to update watch folder path: {error}"))?;
            }
        }
    }
    Ok(OperationResult {
        message: format!("Saved storage root {}", storage_root.name),
    })
}

#[tauri::command]
fn add_watch_folder(
    app: tauri::AppHandle,
    input: CreateWatchFolderInput,
) -> Result<OperationResult, String> {
    let context = ensure_ready(&app)?;
    let watch_folder = WatchFolder {
        id: WatchFolderId(input.id.unwrap_or_else(|| make_id("watch", &input.name))),
        storage_root_id: StorageRootId(input.storage_root_id),
        path: PathBuf::from(input.path),
        area: parse_asset_area(&input.area)?,
        scan_mode: parse_scan_mode(&input.scan_mode)?,
        enabled: input.enabled,
    };
    context
        .database
        .save_watch_folder(&watch_folder)
        .map_err(|error| format!("failed to save watch folder: {error}"))?;
    Ok(OperationResult {
        message: format!("Saved watch folder {}", watch_folder.id.0),
    })
}

#[tauri::command]
fn delete_watch_folder(
    app: tauri::AppHandle,
    input: DeleteWatchFolderInput,
) -> Result<OperationResult, String> {
    let context = ensure_ready(&app)?;
    let folder = find_watch_folder(&context.database, &input.id)?;
    context
        .database
        .delete_watch_folder(&folder.id)
        .map_err(|error| format!("failed to delete watch folder: {error}"))?;
    Ok(OperationResult {
        message: format!("Deleted watch folder {}", folder.id.0),
    })
}

#[tauri::command]
fn delete_storage_root(
    app: tauri::AppHandle,
    input: DeleteStorageRootInput,
) -> Result<OperationResult, String> {
    let context = ensure_ready(&app)?;
    let storage_root = find_storage_root(&context.database, &input.id)?;

    let dependent_watch_folders = context
        .database
        .list_watch_folders()
        .map_err(|error| format!("failed to load watch folders: {error}"))?
        .into_iter()
        .filter(|folder| folder.storage_root_id == storage_root.id)
        .count();
    if dependent_watch_folders > 0 {
        return Err(format!(
            "storage root {} is still used by {} watch folder(s)",
            storage_root.name, dependent_watch_folders
        ));
    }

    let dependent_presets = context
        .database
        .list_presets()
        .map_err(|error| format!("failed to load presets: {error}"))?
        .into_iter()
        .filter(|preset| {
            preset.target_storage_root_id == storage_root.id
                || preset.favorite_target_storage_root_id.as_ref() == Some(&storage_root.id)
        })
        .count();
    if dependent_presets > 0 {
        return Err(format!(
            "storage root {} is still used by {} preset(s)",
            storage_root.name, dependent_presets
        ));
    }

    let dependent_instances = context
        .database
        .list_all_instances()
        .map_err(|error| format!("failed to load asset instances: {error}"))?
        .into_iter()
        .filter(|instance| instance.storage_root_id == storage_root.id)
        .count();
    if dependent_instances > 0 {
        return Err(format!(
            "storage root {} is still referenced by {} asset instance(s)",
            storage_root.name, dependent_instances
        ));
    }

    context
        .database
        .delete_storage_root(&storage_root.id)
        .map_err(|error| format!("failed to delete storage root: {error}"))?;
    Ok(OperationResult {
        message: format!("Deleted storage root {}", storage_root.name),
    })
}

#[tauri::command]
fn storage_root_folder_tree(
    app: tauri::AppHandle,
    input: StorageRootFolderTreeInput,
) -> Result<Vec<FolderTreeNode>, String> {
    let context = ensure_ready(&app)?;
    let storage_root = find_storage_root(&context.database, &input.storage_root_id)?;
    let relative_path = input
        .relative_path
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty() && *value != ".");
    let start_path = relative_path
        .map(|value| storage_root.root_path.join(value))
        .unwrap_or_else(|| storage_root.root_path.clone());
    if !start_path.exists() {
        return Ok(Vec::new());
    }
    let max_depth = input.max_depth.unwrap_or(2).max(1);
    Ok(collect_directory_tree(
        &storage_root.root_path,
        &start_path,
        1,
        max_depth,
    ))
}

#[tauri::command]
fn save_storage_root_folder_selection(
    app: tauri::AppHandle,
    input: SaveStorageRootFolderSelectionInput,
) -> Result<OperationResult, String> {
    let context = ensure_ready(&app)?;
    let storage_root = find_storage_root(&context.database, &input.storage_root_id)?;
    let existing_watch_folders = context
        .database
        .list_watch_folders()
        .map_err(|error| format!("failed to load watch folders: {error}"))?;

    let managed_watch_folders = existing_watch_folders
        .iter()
        .filter(|folder| folder.storage_root_id == storage_root.id && folder.area == AssetArea::Inbox)
        .cloned()
        .collect::<Vec<_>>();

    let desired_paths = if input.include_root {
        vec![storage_root.root_path.clone()]
    } else {
        input
            .selected_relative_paths
            .iter()
            .map(|relative| storage_root.root_path.join(relative))
            .collect::<Vec<_>>()
    };

    for folder in &managed_watch_folders {
        if !desired_paths.iter().any(|path| path == &folder.path) {
            context
                .database
                .delete_watch_folder(&folder.id)
                .map_err(|error| format!("failed to delete watch folder: {error}"))?;
        }
    }

    for path in desired_paths {
        let relative_label = relative_label_from_root(&storage_root.root_path, &path);
        let existing = existing_watch_folders
            .iter()
            .find(|folder| folder.path == path)
            .or_else(|| managed_watch_folders.iter().find(|folder| folder.path == path));
        let watch_folder = WatchFolder {
            id: existing
                .map(|folder| folder.id.clone())
                .unwrap_or_else(|| WatchFolderId(make_id("watch", &format!("{}-{relative_label}", storage_root.name)))),
            storage_root_id: storage_root.id.clone(),
            path,
            area: AssetArea::Inbox,
            scan_mode: ScanMode::Watch,
            enabled: true,
        };
        context
            .database
            .save_watch_folder(&watch_folder)
            .map_err(|error| format!("failed to save watch folder selection: {error}"))?;
    }

    Ok(OperationResult {
        message: format!("Saved folder selection for {}", storage_root.name),
    })
}

#[tauri::command]
fn add_preset(app: tauri::AppHandle, input: CreatePresetInput) -> Result<OperationResult, String> {
    let context = ensure_ready(&app)?;
    let preset = OrganizationPreset {
        id: OrganizationPresetId(make_id("preset", &input.name)),
        name: input.name,
        target_storage_root_id: StorageRootId(input.target_storage_root_id),
        target_path_template: input.target_path_template,
        default_tags: input.default_tags,
        naming_pattern: None,
        action: parse_action(&input.action)?,
        favorite_target_storage_root_id: input.favorite_target_storage_root_id.map(StorageRootId),
        favorite_copy_enabled: input.favorite_copy_enabled,
    };
    context
        .database
        .save_preset(&preset)
        .map_err(|error| format!("failed to save preset: {error}"))?;
    Ok(OperationResult {
        message: format!("Added preset {}", preset.name),
    })
}

#[tauri::command]
fn save_media_tools_configuration(
    app: tauri::AppHandle,
    input: SaveMediaToolsInput,
) -> Result<OperationResult, String> {
    let context = ensure_ready(&app)?;
    let ffmpeg_path = input.ffmpeg_path.trim();
    let ffprobe_path = input.ffprobe_path.trim();
    context
        .database
        .upsert_setting(
            "media.ffmpeg_path",
            if ffmpeg_path.is_empty() {
                None
            } else {
                Some(ffmpeg_path)
            },
        )
        .map_err(|error| format!("failed to save ffmpeg path: {error}"))?;
    context
        .database
        .upsert_setting(
            "media.ffprobe_path",
            if ffprobe_path.is_empty() {
                None
            } else {
                Some(ffprobe_path)
            },
        )
        .map_err(|error| format!("failed to save ffprobe path: {error}"))?;
    let ffmpeg_version = detect_media_tool_version(ffmpeg_path);
    let ffprobe_version = detect_media_tool_version(ffprobe_path);
    Ok(OperationResult {
        message: format!(
            "Saved media tool configuration / ffmpeg: {} / ffprobe: {}",
            ffmpeg_version.as_deref().unwrap_or("not detected"),
            ffprobe_version.as_deref().unwrap_or("not detected")
        ),
    })
}

#[tauri::command]
fn save_scan_filter_configuration(
    app: tauri::AppHandle,
    input: SaveScanFilterInput,
) -> Result<OperationResult, String> {
    let context = ensure_ready(&app)?;
    context
        .database
        .upsert_setting(
            "scan.ignore_dotfiles",
            Some(if input.ignore_dotfiles { "true" } else { "false" }),
        )
        .map_err(|error| format!("failed to save scan.ignore_dotfiles: {error}"))?;
    context
        .database
        .upsert_setting(
            "scan.min_file_size_mb",
            Some(&input.min_file_size_mb.to_string()),
        )
        .map_err(|error| format!("failed to save scan.min_file_size_mb: {error}"))?;
    context
        .database
        .upsert_setting(
            "scan.ignored_name_prefixes",
            Some(input.ignored_name_prefixes.trim()),
        )
        .map_err(|error| format!("failed to save scan.ignored_name_prefixes: {error}"))?;

    Ok(OperationResult {
        message: "Saved scan filters".into(),
    })
}

#[tauri::command]
async fn download_media_tools(app: tauri::AppHandle) -> Result<OperationResult, String> {
    let state = app.state::<DownloadState>();
    if state.media_tools_active.swap(true, Ordering::SeqCst) {
        return Err("media tool download is already running".into());
    }
    state.cancel_media_tools.store(false, Ordering::SeqCst);
    let app_data_dir = app
        .path()
        .app_data_dir()
        .map_err(|error| format!("failed to resolve app data dir: {error}"))?;
    let app_handle = app.clone();

    let result = tauri::async_runtime::spawn_blocking(move || {
        let context = ensure_ready_from_dir(app_data_dir)?;
        let state = app_handle.state::<DownloadState>();
        download_media_tools_internal(&context.database, &context.app_data_dir, &state)
    })
    .await
    .map_err(|error| format!("download task failed: {error}"))?;
    state.media_tools_active.store(false, Ordering::SeqCst);
    state.cancel_media_tools.store(false, Ordering::SeqCst);
    result
}

#[tauri::command]
fn cancel_media_tools_download(state: tauri::State<'_, DownloadState>) -> Result<OperationResult, String> {
    if !state.media_tools_active.load(Ordering::SeqCst) {
        return Ok(OperationResult {
            message: "No media tool download is running".into(),
        });
    }
    state.cancel_media_tools.store(true, Ordering::SeqCst);
    Ok(OperationResult {
        message: "Canceling FFmpeg download".into(),
    })
}

#[tauri::command]
async fn regenerate_asset_media(
    app: tauri::AppHandle,
    input: RegenerateAssetInput,
) -> Result<OperationResult, String> {
    let app_data_dir = app
        .path()
        .app_data_dir()
        .map_err(|error| format!("failed to resolve app data dir: {error}"))?;

    tauri::async_runtime::spawn_blocking(move || {
        let context = ensure_ready_from_dir(app_data_dir)?;
        regenerate_asset_media_internal(&context.database, &context.app_data_dir, &input.asset_id)
    })
    .await
    .map_err(|error| format!("media regeneration task failed: {error}"))?
}

#[tauri::command]
async fn regenerate_missing_media(app: tauri::AppHandle) -> Result<OperationResult, String> {
    let app_data_dir = app
        .path()
        .app_data_dir()
        .map_err(|error| format!("failed to resolve app data dir: {error}"))?;

    tauri::async_runtime::spawn_blocking(move || {
        let context = ensure_ready_from_dir(app_data_dir)?;
        regenerate_missing_media_internal(&context.database, &context.app_data_dir)
    })
    .await
    .map_err(|error| format!("bulk media regeneration task failed: {error}"))?
}

#[tauri::command]
async fn process_media_enrichment_queue(app: tauri::AppHandle) -> Result<OperationResult, String> {
    let state = app.state::<DownloadState>();
    if state.media_queue_active.swap(true, Ordering::SeqCst) {
        return Ok(OperationResult {
            message: "Media processing is already running".into(),
        });
    }

    let context = ensure_ready(&app).map_err(|error| {
        state.media_queue_active.store(false, Ordering::SeqCst);
        error
    })?;
    let pending_jobs = context
        .database
        .list_pending_media_enrichment_jobs()
        .map_err(|error| format!("failed to load media enrichment queue: {error}"))?;
    if pending_jobs
        .iter()
        .any(|job| job.status == MediaEnrichmentJobStatus::Running)
    {
        state.media_queue_active.store(false, Ordering::SeqCst);
        return Ok(OperationResult {
            message: "Media processing is already running".into(),
        });
    }
    if pending_jobs.is_empty() {
        state.media_queue_active.store(false, Ordering::SeqCst);
        return Ok(OperationResult {
            message: "No queued media jobs".into(),
        });
    }
    drop(context);

    match spawn_worker_process(&app, WorkerMode::Media, "media") {
        Ok(result) => Ok(result),
        Err(error) => {
            state.media_queue_active.store(false, Ordering::SeqCst);
            Err(error)
        }
    }
}

#[tauri::command]
async fn regenerate_assets_media(
    app: tauri::AppHandle,
    input: RegenerateAssetsInput,
) -> Result<OperationResult, String> {
    let app_data_dir = app
        .path()
        .app_data_dir()
        .map_err(|error| format!("failed to resolve app data dir: {error}"))?;

    tauri::async_runtime::spawn_blocking(move || {
        let context = ensure_ready_from_dir(app_data_dir)?;
        regenerate_assets_media_internal(&context.database, &context.app_data_dir, &input.asset_ids)
    })
    .await
    .map_err(|error| format!("media regeneration task failed: {error}"))?
}

#[tauri::command]
fn select_primary_thumbnail(
    app: tauri::AppHandle,
    input: SelectPrimaryThumbnailInput,
) -> Result<OperationResult, String> {
    let context = ensure_ready(&app)?;
    select_primary_thumbnail_internal(&context.database, &input.asset_id, &input.thumbnail_id)
}

#[tauri::command]
async fn generate_thumbnail_at(
    app: tauri::AppHandle,
    input: GenerateThumbnailAtInput,
) -> Result<OperationResult, String> {
    let app_data_dir = app
        .path()
        .app_data_dir()
        .map_err(|error| format!("failed to resolve app data dir: {error}"))?;

    tauri::async_runtime::spawn_blocking(move || {
        let context = ensure_ready_from_dir(app_data_dir)?;
        generate_thumbnail_at_internal(
            &context.database,
            &context.app_data_dir,
            &input.asset_id,
            input.time_seconds,
        )
    })
    .await
    .map_err(|error| format!("thumbnail generation task failed: {error}"))?
}

#[tauri::command]
async fn regenerate_non_primary_thumbnails_random(
    app: tauri::AppHandle,
    input: RegenerateNonPrimaryThumbnailsInput,
) -> Result<OperationResult, String> {
    let app_data_dir = app
        .path()
        .app_data_dir()
        .map_err(|error| format!("failed to resolve app data dir: {error}"))?;

    tauri::async_runtime::spawn_blocking(move || {
        let context = ensure_ready_from_dir(app_data_dir)?;
        regenerate_non_primary_thumbnails_random_internal(
            &context.database,
            &context.app_data_dir,
            &input.asset_id,
        )
    })
    .await
    .map_err(|error| format!("thumbnail regeneration task failed: {error}"))?
}

#[tauri::command]
fn toggle_thumbnail_pin(
    app: tauri::AppHandle,
    input: ToggleThumbnailPinInput,
) -> Result<OperationResult, String> {
    let context = ensure_ready(&app)?;
    toggle_thumbnail_pin_internal(&context.database, &input.asset_id, &input.thumbnail_id)
}

#[tauri::command]
async fn scan_all_watch_folders(app: tauri::AppHandle) -> Result<OperationResult, String> {
    let state = app.state::<DownloadState>();
    if state.scan_active.swap(true, Ordering::SeqCst) {
        return Ok(OperationResult {
            message: "Scan is already running".into(),
        });
    }
    let context = ensure_ready(&app).map_err(|error| {
        state.scan_active.store(false, Ordering::SeqCst);
        error
    })?;
    if matches!(
        context
            .database
            .latest_scan_session()
            .map_err(|error| format!("failed to load latest scan session: {error}"))?,
            Some(session) if session.status == ScanSessionStatus::Running
    ) {
        state.scan_active.store(false, Ordering::SeqCst);
        return Ok(OperationResult {
            message: "Scan is already running".into(),
        });
    }
    drop(context);

    match spawn_worker_process(&app, WorkerMode::Scan, "scan") {
        Ok(result) => Ok(result),
        Err(error) => {
            state.scan_active.store(false, Ordering::SeqCst);
            Err(error)
        }
    }
}

#[tauri::command]
fn queue_organization_for_asset(
    app: tauri::AppHandle,
    input: QueueOrganizationInput,
) -> Result<OperationResult, String> {
    let context = ensure_ready(&app)?;
    let queued = queue_jobs_for_asset(&context.database, &input.asset_id, &input.preset_id)?;
    Ok(OperationResult {
        message: format!("Queued {queued} job(s)"),
    })
}

#[tauri::command]
fn apply_review_decision(
    app: tauri::AppHandle,
    input: ApplyReviewDecisionInput,
) -> Result<OperationResult, String> {
    let context = ensure_ready(&app)?;
    apply_review_decision_internal(&context.database, input)
}

#[tauri::command]
fn defer_review_asset(
    app: tauri::AppHandle,
    input: DeferReviewAssetInput,
) -> Result<OperationResult, String> {
    let context = ensure_ready(&app)?;
    defer_review_asset_internal(&context.database, &input.asset_id)
}

#[tauri::command]
async fn run_pending_jobs(app: tauri::AppHandle) -> Result<JobExecutionResult, String> {
    let app_data_dir = app
        .path()
        .app_data_dir()
        .map_err(|error| format!("failed to resolve app data dir: {error}"))?;

    tauri::async_runtime::spawn_blocking(move || {
        let context = ensure_ready_from_dir(app_data_dir)?;
        run_pending_jobs_internal(&context.database)
    })
    .await
    .map_err(|error| format!("job task failed: {error}"))?
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let start_hidden = should_start_hidden();
    match parse_worker_mode_args() {
        Ok(Some((mode, app_data_dir))) => {
            let exit_code = match run_worker_mode(mode, app_data_dir) {
                Ok(()) => 0,
                Err(error) => {
                    eprintln!("{error}");
                    1
                }
            };
            std::process::exit(exit_code);
        }
        Ok(None) => {}
        Err(error) => {
            eprintln!("{error}");
            std::process::exit(1);
        }
    }

    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            app_summary,
            desktop_service_configuration,
            desktop_service_status,
            save_desktop_service_configuration,
            start_desktop_service,
            stop_desktop_service,
            restart_desktop_service,
            open_desktop_service_browser,
            bootstrap_storage_state,
            dashboard_data,
            storage_configuration,
            media_tools_configuration,
            scan_filter_configuration,
            inbox_overview,
            review_queue_data,
            inbox_assets_page,
            open_in_external_player,
            asset_detail,
            add_storage_root,
            add_watch_folder,
            delete_storage_root,
            delete_watch_folder,
            storage_root_folder_tree,
            save_storage_root_folder_selection,
            add_preset,
            save_media_tools_configuration,
            save_scan_filter_configuration,
            download_media_tools,
            cancel_media_tools_download,
            regenerate_asset_media,
            regenerate_assets_media,
            regenerate_missing_media,
            process_media_enrichment_queue,
            select_primary_thumbnail,
            generate_thumbnail_at,
            regenerate_non_primary_thumbnails_random,
            toggle_thumbnail_pin,
            scan_all_watch_folders,
            queue_organization_for_asset,
            apply_review_decision,
            defer_review_asset,
            run_pending_jobs
        ])
        .setup(move |app| {
            let app_handle = app.handle().clone();
            app.manage(DownloadState::default());
            app.manage(ServiceControllerState::default());
            std::panic::set_hook(Box::new({
                let app_handle = app_handle.clone();
                move |panic_info| {
                    append_controller_log(&app_handle, "PANIC", format!("{panic_info}"));
                }
            }));
            if cfg!(debug_assertions) {
                app.handle().plugin(
                    tauri_plugin_log::Builder::default()
                        .level(log::LevelFilter::Info)
                        .build(),
                )?;
            }

            let default_config = load_desktop_service_config(&app_handle).unwrap_or_default();
            let api_status_item = tauri::menu::MenuItem::with_id(
                app,
                "status-api",
                format!("API status: see tooltip ({})", default_config.api_port),
                false,
                None::<&str>,
            )?;
            let web_status_item = tauri::menu::MenuItem::with_id(
                app,
                "status-web",
                format!("Web status: see tooltip ({})", default_config.web_port),
                false,
                None::<&str>,
            )?;
            let show_item = tauri::menu::MenuItem::with_id(app, "show", "Open controller", true, None::<&str>)?;
            let open_browser_item =
                tauri::menu::MenuItem::with_id(app, "open-browser", "Open browser UI", false, None::<&str>)?;
            let start_item =
                tauri::menu::MenuItem::with_id(app, "start-api", "Start services", true, None::<&str>)?;
            let restart_item =
                tauri::menu::MenuItem::with_id(app, "restart-api", "Restart services", true, None::<&str>)?;
            let stop_item =
                tauri::menu::MenuItem::with_id(app, "stop-api", "Stop services", false, None::<&str>)?;
            let quit_item = tauri::menu::MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
            let menu = tauri::menu::Menu::with_items(
                app,
                &[
                    &api_status_item,
                    &web_status_item,
                    &show_item,
                    &open_browser_item,
                    &start_item,
                    &restart_item,
                    &stop_item,
                    &quit_item,
                ],
            )?;
            app.manage(TrayMenuState {
                api_status_item,
                web_status_item,
                open_browser_item,
                start_item,
                restart_item,
                stop_item,
            });

            let mut tray_builder = tauri::tray::TrayIconBuilder::with_id("service-tray")
                .menu(&menu)
                .tooltip("Ghiaccio Vault controller")
                .on_menu_event(|app, event| match event.id().as_ref() {
                    "show" => {
                        if let Some(window) = app.get_webview_window("main") {
                            let _ = window.show();
                            let _ = window.set_focus();
                        }
                    }
                    "open-browser" => {
                        if let Err(error) = open_desktop_service_browser(app.clone()) {
                            set_last_controller_error(app, error);
                        }
                    }
                    "start-api" => {
                        if let Err(error) = start_desktop_service(app.clone()) {
                            set_last_controller_error(app, error);
                        }
                    }
                    "restart-api" => {
                        if let Err(error) = restart_desktop_service(app.clone()) {
                            set_last_controller_error(app, error);
                        }
                    }
                    "stop-api" => {
                        if let Err(error) = stop_desktop_service(app.clone()) {
                            set_last_controller_error(app, error);
                        }
                    }
                    "quit" => {
                        app.state::<ServiceControllerState>()
                            .quitting
                            .store(true, Ordering::SeqCst);
                        let _ = stop_api_service_internal(app);
                        let _ = stop_web_server_internal(app);
                        app.exit(0);
                    }
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let tauri::tray::TrayIconEvent::Click {
                        button: tauri::tray::MouseButton::Left,
                        button_state: tauri::tray::MouseButtonState::Up,
                        ..
                    } = event
                    {
                        let app = tray.app_handle();
                        if let Some(window) = app.get_webview_window("main") {
                            let _ = window.show();
                            let _ = window.set_focus();
                        }
                    }
                });
            if let Some(icon) = app.default_window_icon().cloned() {
                tray_builder = tray_builder.icon(icon);
            }
            tray_builder.build(app)?;

            if let Some(window) = app.get_webview_window("main") {
                let handle = app.handle().clone();
                window.on_window_event(move |event| {
                    if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                        if handle
                            .state::<ServiceControllerState>()
                            .quitting
                            .load(Ordering::SeqCst)
                        {
                            return;
                        }
                        api.prevent_close();
                        let _ = handle.get_webview_window("main").map(|window| window.hide());
                    }
                });
                if start_hidden {
                    let _ = window.hide();
                }
            }

            if load_desktop_service_config(&app_handle)
                .map(|config| config.auto_launch_at_login)
                .unwrap_or(false)
            {
                let _ = start_desktop_service(app_handle.clone());
            }
            emit_service_status(&app_handle);
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
