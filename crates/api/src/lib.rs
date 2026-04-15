use std::env;
use std::fs;
use std::io::SeekFrom;
use std::net::SocketAddr;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};
use std::collections::{HashMap, HashSet};

use anyhow::Context;
use argon2::{
    Argon2, PasswordHash, PasswordHasher, PasswordVerifier,
    password_hash::SaltString,
};
use axum::body::Body;
use axum::extract::{Path as AxumPath, Query, State};
use axum::http::{HeaderMap, HeaderValue, StatusCode, header};
use axum::response::{IntoResponse, Response};
use axum::routing::{delete, get, post, put};
use axum::{Json, Router};
use chrono::{Local, TimeZone};
use ghiaccio_core::domain::{
    AssetArea, AssetInstance, AssetInstanceKind, AssetInstanceStatus, MediaEnrichmentJobStatus,
    OrganizationActionKind, OrganizationJob, OrganizationJobId, OrganizationJobStatus,
    OrganizationPreset, OrganizationPresetId, RetentionClass, ReviewStatus, ScanMode,
    ScanSessionStatus, StorageAvailability, StorageRole, StorageRootId, StorageType,
    ThumbnailKind, ThumbnailSource, VideoAsset, VideoAssetId, VideoMetadata, WatchFolder,
    WatchFolderId,
};
use ghiaccio_db::{
    AssetInstanceRepository, AssetRepository, DatabaseLocation, JobRepository,
    MediaEnrichmentRepository, PresetRepository, ScanSessionRepository, SettingsRepository,
    SqliteDatabase, StorageRepository, ThumbnailRepository,
};
use ghiaccio_organizer::{plan_destination_relative_path, plan_organization};
use rusqlite::params_from_iter;
use rand::rngs::OsRng;
use serde::{Deserialize, Serialize};
use serde_json::json;
use tokio::io::{AsyncReadExt, AsyncSeekExt};
use tokio_util::io::ReaderStream;
use tower_http::cors::{Any, CorsLayer};

const API_VERSION: &str = "v1";

#[derive(Clone)]
pub struct ApiServerConfig {
    pub app_data_dir: PathBuf,
    pub bind_addr: SocketAddr,
    pub desktop_worker_executable: PathBuf,
}

#[derive(Clone)]
struct ApiState {
    app_root_dir: PathBuf,
    current_profile_id: Arc<Mutex<String>>,
    unlocked_profile_ids: Arc<Mutex<HashSet<String>>>,
    profile_unlock_failures: Arc<Mutex<HashMap<String, ProfileUnlockFailureState>>>,
    operation_lock: Arc<Mutex<Option<OperationLockState>>>,
    desktop_worker_executable: PathBuf,
    scan_active: Arc<AtomicBool>,
    media_active: Arc<AtomicBool>,
    organization_active: Arc<AtomicBool>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ProfilesFile {
    current_profile_id: String,
    profiles: Vec<ProfileRecord>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ProfileRecord {
    id: String,
    label: String,
    #[serde(default)]
    locked: bool,
    #[serde(default)]
    passcode_hash: Option<String>,
    created_at_epoch_ms: u64,
    last_opened_at_epoch_ms: Option<u64>,
}

#[derive(Debug, Clone)]
struct OperationLockState {
    kind: String,
    message: String,
    started_at_epoch_ms: u64,
}

#[derive(Debug, Clone, Default)]
struct ProfileUnlockFailureState {
    failed_attempts: u32,
    blocked_until_epoch_ms: u64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HealthResponse {
    status: &'static str,
    api_version: &'static str,
    app_data_dir: String,
    current_profile_id: String,
    desktop_worker_executable: String,
    desktop_worker_available: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VersionResponse {
    api_version: &'static str,
    app_version: &'static str,
    db_schema_version: Option<String>,
    build_commit: Option<&'static str>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DashboardResponse {
    storage_root_count: usize,
    watch_folder_count: usize,
    inbox_asset_count: usize,
    review_asset_count: usize,
    organization_summary: JobQueueSummaryResponse,
    scan_summary: ScanSummaryResponse,
    media_summary: MediaSummaryResponse,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct JobQueueSummaryResponse {
    queued: usize,
    running: usize,
    failed: usize,
    succeeded: usize,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanSummaryResponse {
    status: String,
    files_scanned: u64,
    discovered_assets: u64,
    changed_assets: u64,
    unchanged_assets: u64,
    missing_assets: u64,
    enqueued_media_jobs: u64,
    started_at: Option<String>,
    completed_at: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaSummaryResponse {
    queued: usize,
    running: usize,
    failed: usize,
    succeeded: usize,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InboxResponse {
    total: usize,
    limit: usize,
    offset: usize,
    assets: Vec<AssetListItemResponse>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AssetListItemResponse {
    id: String,
    title: String,
    series_name: Option<String>,
    path: String,
    duration: String,
    primary_thumbnail_url: Option<String>,
    preview_thumbnail_urls: Vec<String>,
    source_name: Option<String>,
    duplicate_count: usize,
    rating: Option<u8>,
    tags: Vec<String>,
    imported_at: String,
    review_status: String,
    metadata_status: String,
    thumbnail_status: String,
    media_health_status: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct JobsResponse {
    organization_jobs: Vec<JobSummaryResponse>,
    media_jobs: Vec<JobSummaryResponse>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StorageConfigurationResponse {
    storage_roots: Vec<StorageRootResponse>,
    watch_folders: Vec<WatchFolderResponse>,
    presets: Vec<PresetResponse>,
    runtime_settings: RuntimeSettingsResponse,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StorageRootResponse {
    id: String,
    name: String,
    role: String,
    storage_type: String,
    availability: String,
    writable: bool,
    path: String,
    dependent_watch_folder_count: usize,
    dependent_preset_count: usize,
    dependent_asset_instance_count: usize,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WatchFolderResponse {
    id: String,
    storage_root_id: String,
    storage_root_name: Option<String>,
    area: String,
    scan_mode: String,
    enabled: bool,
    path: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FolderTreeNodeResponse {
    name: String,
    full_path: String,
    relative_path: String,
    has_children: bool,
    children: Vec<FolderTreeNodeResponse>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PresetResponse {
    id: String,
    name: String,
    action: String,
    target_storage_root_id: String,
    target_storage_root_name: Option<String>,
    favorite_target_storage_root_id: Option<String>,
    favorite_target_storage_root_name: Option<String>,
    path_template: String,
    tags: Vec<String>,
    favorite_copy_enabled: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RuntimeSettingsResponse {
    scan_concurrency: usize,
    media_concurrency: usize,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReviewQueueResponse {
    total: usize,
    limit: usize,
    offset: usize,
    assets: Vec<AssetListItemResponse>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AssetDetailResponse {
    asset_id: String,
    title: String,
    series_name: Option<String>,
    path: String,
    video_url: Option<String>,
    primary_thumbnail_url: Option<String>,
    source_name: Option<String>,
    duplicate_count: usize,
    duplicate_paths: Vec<String>,
    rating: Option<u8>,
    tags: Vec<String>,
    file_size_bytes: Option<u64>,
    imported_at: String,
    duration: String,
    resolution: String,
    review_status: String,
    metadata_status: String,
    thumbnail_status: String,
    media_health_status: String,
    media_available: bool,
    media_error: Option<String>,
    scene_thumbnails: Vec<SceneThumbnailResponse>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SceneThumbnailResponse {
    id: String,
    image_url: String,
    time_ms: Option<u64>,
    is_primary: bool,
    pinned: bool,
    source: String,
    generated_at_epoch_ms: u64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct JobSummaryResponse {
    id: String,
    asset_id: Option<String>,
    preset_id: Option<String>,
    action: Option<String>,
    source_path: Option<String>,
    destination_path: Option<String>,
    status: String,
    requested_at_epoch_ms: u64,
    started_at_epoch_ms: Option<u64>,
    completed_at_epoch_ms: Option<u64>,
    error_message: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OperationResponse {
    accepted: bool,
    message: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TagSuggestionsResponse {
    tags: Vec<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProfilesResponse {
    current_profile_id: String,
    profiles: Vec<ProfileSummaryResponse>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProfileCopyEstimateResponse {
    source_profile_id: String,
    asset_count: u64,
    database_size_bytes: u64,
    thumbnail_size_bytes: u64,
    total_copy_size_bytes: u64,
    estimated_duration_seconds: u64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OperationLockResponse {
    active: bool,
    kind: Option<String>,
    message: Option<String>,
    started_at_epoch_ms: Option<u64>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProfileSummaryResponse {
    id: String,
    label: String,
    locked: bool,
    unlock_required: bool,
    app_data_dir: String,
    created_at_epoch_ms: u64,
    last_opened_at_epoch_ms: Option<u64>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ApplyReviewDecisionRequest {
    preset_id: String,
    primary_thumbnail_id: Option<String>,
    #[serde(default)]
    tags: Vec<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct GenerateThumbnailAtRequest {
    time_seconds: u64,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct UpdateRatingRequest {
    rating: Option<u8>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct BulkTagUpdateRequest {
    asset_ids: Vec<String>,
    tags: Vec<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct CreateProfileRequest {
    id: Option<String>,
    label: String,
    copy_from_profile_id: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SetProfileLockRequest {
    passcode: String,
    current_passcode: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ProfileCopyEstimateRequest {
    source_profile_id: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SwitchProfileRequest {
    profile_id: String,
    passcode: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RemoveProfileLockRequest {
    current_passcode: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ListQuery {
    limit: Option<usize>,
    offset: Option<usize>,
    search: Option<String>,
    sort: Option<String>,
    random_seed: Option<u64>,
    source_name: Option<String>,
    review_status: Option<String>,
    metadata_status: Option<String>,
    thumbnail_status: Option<String>,
    media_health_status: Option<String>,
    tag: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SaveStorageRootRequest {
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
struct FolderTreeQuery {
    relative_path: Option<String>,
    max_depth: Option<usize>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SaveFolderSelectionRequest {
    include_root: bool,
    selected_relative_paths: Vec<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SavePresetRequest {
    id: Option<String>,
    name: String,
    action: String,
    target_storage_root_id: String,
    favorite_target_storage_root_id: Option<String>,
    favorite_copy_enabled: bool,
    path_template: String,
    tags: Vec<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SaveRuntimeSettingsRequest {
    scan_concurrency: usize,
    media_concurrency: usize,
}

#[derive(Debug)]
struct ApiError {
    status: StatusCode,
    message: String,
}

impl ApiError {
    fn internal(error: impl Into<String>) -> Self {
        Self {
            status: StatusCode::INTERNAL_SERVER_ERROR,
            message: error.into(),
        }
    }

    fn conflict(message: impl Into<String>) -> Self {
        Self {
            status: StatusCode::CONFLICT,
            message: message.into(),
        }
    }

    fn bad_request(message: impl Into<String>) -> Self {
        Self {
            status: StatusCode::BAD_REQUEST,
            message: message.into(),
        }
    }
}

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        let body = Json(serde_json::json!({ "error": self.message }));
        (self.status, body).into_response()
    }
}

pub async fn run_server(config: ApiServerConfig) -> anyhow::Result<()> {
    let profiles = prepare_profiles(&config.app_data_dir)?;
    let current_profile_dir = profile_app_data_dir(&config.app_data_dir, &profiles.current_profile_id);
    recover_stale_background_jobs(&current_profile_dir)?;

    let state = ApiState {
        app_root_dir: config.app_data_dir,
        current_profile_id: Arc::new(Mutex::new(profiles.current_profile_id)),
        unlocked_profile_ids: Arc::new(Mutex::new(HashSet::new())),
        profile_unlock_failures: Arc::new(Mutex::new(HashMap::new())),
        operation_lock: Arc::new(Mutex::new(None)),
        desktop_worker_executable: config.desktop_worker_executable,
        scan_active: Arc::new(AtomicBool::new(false)),
        media_active: Arc::new(AtomicBool::new(false)),
        organization_active: Arc::new(AtomicBool::new(false)),
    };

    let router = Router::new()
        .route("/health", get(health))
        .route("/version", get(version))
        .route("/api/v1/dashboard", get(dashboard))
        .route("/api/v1/inbox", get(inbox))
        .route("/api/v1/jobs", get(jobs))
        .route("/api/v1/operation-lock", get(operation_lock))
        .route("/api/v1/profiles", get(list_profiles).post(create_profile))
        .route("/api/v1/profiles/copy-estimate", post(estimate_profile_copy))
        .route("/api/v1/profiles/switch", post(switch_profile))
        .route("/api/v1/profiles/{profile_id}/lock", post(set_profile_lock).delete(remove_profile_lock))
        .route("/api/v1/storage", get(storage_configuration))
        .route("/api/v1/tags", get(list_tags))
        .route("/api/v1/runtime-settings", post(save_runtime_settings))
        .route("/api/v1/storage-roots", post(save_storage_root))
        .route("/api/v1/storage-roots/{storage_root_id}", delete(delete_storage_root))
        .route("/api/v1/storage-roots/{storage_root_id}/folder-tree", get(storage_root_folder_tree))
        .route(
            "/api/v1/storage-roots/{storage_root_id}/folder-selection",
            post(save_storage_root_folder_selection),
        )
        .route("/api/v1/presets", post(save_preset))
        .route("/api/v1/presets/{preset_id}", put(update_preset).delete(delete_preset))
        .route("/api/v1/review-queue", get(review_queue))
        .route("/api/v1/assets/{asset_id}", get(asset_detail).delete(delete_asset))
        .route("/api/v1/assets/{asset_id}/video", get(asset_video))
        .route("/api/v1/assets/{asset_id}/primary-thumbnail", get(primary_thumbnail))
        .route("/api/v1/assets/{asset_id}/thumbnails/{thumbnail_id}", get(asset_thumbnail))
        .route(
            "/api/v1/assets/{asset_id}/thumbnails/{thumbnail_id}/primary",
            post(select_primary_thumbnail),
        )
        .route(
            "/api/v1/assets/{asset_id}/thumbnails/{thumbnail_id}/pin",
            post(toggle_thumbnail_pin),
        )
        .route(
            "/api/v1/assets/{asset_id}/thumbnails/regenerate",
            post(regenerate_non_primary_thumbnails),
        )
        .route(
            "/api/v1/assets/{asset_id}/thumbnails/current",
            post(generate_thumbnail_at_current),
        )
        .route("/api/v1/assets/{asset_id}/rating", post(update_asset_rating))
        .route("/api/v1/assets/bulk-tags", post(update_asset_tags_bulk))
        .route("/api/v1/review-queue/{asset_id}/apply", post(apply_review_decision))
        .route("/api/v1/review-queue/{asset_id}/defer", post(defer_review_asset))
        .route("/api/v1/scan-jobs", post(start_scan_job))
        .route("/api/v1/organization-jobs/process-queue", post(start_organization_job))
        .route("/api/v1/organization-jobs/retry-failed", post(retry_failed_organization_jobs))
        .route("/api/v1/organization-jobs/{job_id}/retry", post(retry_organization_job))
        .route("/api/v1/media-jobs/process-queue", post(start_media_job))
        .route("/api/v1/media-jobs/retry-failed", post(retry_failed_media_jobs))
        .route("/api/v1/media-jobs/{job_id}/retry", post(retry_media_job))
        .layer(CorsLayer::new().allow_origin(Any).allow_methods(Any).allow_headers(Any))
        .with_state(state);

    let listener = tokio::net::TcpListener::bind(config.bind_addr)
        .await
        .with_context(|| format!("failed to bind API server on {}", config.bind_addr))?;
    axum::serve(listener, router)
        .await
        .context("API server stopped unexpectedly")
}

fn recover_stale_background_jobs(app_data_dir: &Path) -> anyhow::Result<()> {
    let database = SqliteDatabase::open(&DatabaseLocation::new(database_path(app_data_dir)))
        .context("failed to open database for stale job recovery")?;

    let recovered_media = recover_stale_media_jobs(&database)
        .context("failed to recover stale media jobs")?;
    let recovered_organization = recover_stale_organization_jobs(&database)
        .context("failed to recover stale organization jobs")?;
    let recovered_scans = recover_stale_scan_sessions(&database)
        .context("failed to recover stale scan sessions")?;

    if recovered_media > 0 || recovered_organization > 0 || recovered_scans > 0 {
        eprintln!(
            "Recovered stale jobs: media={recovered_media}, organization={recovered_organization}, scans={recovered_scans}"
        );
    }

    Ok(())
}

fn recover_stale_media_jobs(database: &SqliteDatabase) -> anyhow::Result<usize> {
    let mut recovered = 0usize;
    for mut job in database.list_all_media_enrichment_jobs()? {
        if job.status != MediaEnrichmentJobStatus::Running {
            continue;
        }
        job.status = MediaEnrichmentJobStatus::Queued;
        job.started_at_epoch_ms = None;
        job.completed_at_epoch_ms = None;
        job.error_message = None;
        database.upsert_media_enrichment_job(&job)?;
        recovered += 1;
    }
    Ok(recovered)
}

fn recover_stale_organization_jobs(database: &SqliteDatabase) -> anyhow::Result<usize> {
    let mut recovered = 0usize;
    for mut job in database.list_pending_jobs()? {
        if job.status != OrganizationJobStatus::Running {
            continue;
        }
        job.status = OrganizationJobStatus::Queued;
        job.completed_at_epoch_ms = None;
        job.error_message = None;
        database.enqueue_job(&job)?;
        recovered += 1;
    }
    Ok(recovered)
}

fn recover_stale_scan_sessions(database: &SqliteDatabase) -> anyhow::Result<usize> {
    let Some(mut session) = database.latest_scan_session()? else {
        return Ok(0);
    };
    if session.status != ScanSessionStatus::Running {
        return Ok(0);
    }
    session.status = ScanSessionStatus::Failed;
    session.completed_at_epoch_ms = Some(now_epoch_ms());
    session.error_message = Some("Scan worker ended unexpectedly; session was recovered on API startup.".into());
    database.upsert_scan_session(&session)?;
    Ok(1)
}

pub fn parse_config_from_env_and_args() -> anyhow::Result<ApiServerConfig> {
    let mut host = env::var("GHIACCIO_API_HOST").unwrap_or_else(|_| "127.0.0.1".into());
    let mut port = env::var("GHIACCIO_API_PORT")
        .ok()
        .and_then(|value| value.parse::<u16>().ok())
        .unwrap_or(43121);
    let mut app_data_dir = default_app_data_dir()?;

    let mut args = env::args().skip(1);
    while let Some(arg) = args.next() {
        match arg.as_str() {
            "--host" => {
                let Some(value) = args.next() else {
                    return Err(anyhow::anyhow!("missing value for --host"));
                };
                host = value;
            }
            "--port" => {
                let Some(value) = args.next() else {
                    return Err(anyhow::anyhow!("missing value for --port"));
                };
                port = value
                    .parse::<u16>()
                    .with_context(|| format!("invalid port: {value}"))?;
            }
            "--app-data-dir" => {
                let Some(value) = args.next() else {
                    return Err(anyhow::anyhow!("missing value for --app-data-dir"));
                };
                app_data_dir = PathBuf::from(value);
            }
            _ => {}
        }
    }

    Ok(ApiServerConfig {
        app_data_dir,
        bind_addr: format!("{host}:{port}")
            .parse()
            .with_context(|| format!("invalid bind address: {host}:{port}"))?,
        desktop_worker_executable: resolve_desktop_worker_executable()?,
    })
}

fn default_app_data_dir() -> anyhow::Result<PathBuf> {
    let appdata = env::var("APPDATA").context("APPDATA is not set")?;
    Ok(PathBuf::from(appdata).join("com.ghiaccio.vault"))
}

fn profiles_metadata_path(app_root_dir: &Path) -> PathBuf {
    app_root_dir.join("profiles.json")
}

fn profiles_root_dir(app_root_dir: &Path) -> PathBuf {
    app_root_dir.join("profiles")
}

fn profile_app_data_dir(app_root_dir: &Path, profile_id: &str) -> PathBuf {
    profiles_root_dir(app_root_dir).join(profile_id)
}

fn sanitize_profile_id(value: &str) -> String {
    let mut normalized = value
        .trim()
        .to_ascii_lowercase()
        .chars()
        .map(|ch| if ch.is_ascii_alphanumeric() { ch } else { '-' })
        .collect::<String>();
    while normalized.contains("--") {
        normalized = normalized.replace("--", "-");
    }
    normalized.trim_matches('-').to_string()
}

fn default_profile_record() -> anyhow::Result<ProfileRecord> {
    Ok(ProfileRecord {
        id: "default".into(),
        label: "Default".into(),
        locked: false,
        passcode_hash: None,
        created_at_epoch_ms: now_epoch_ms(),
        last_opened_at_epoch_ms: None,
    })
}

fn migrate_legacy_root_to_default_profile(app_root_dir: &Path) -> anyhow::Result<()> {
    fs::create_dir_all(profiles_root_dir(app_root_dir))
        .with_context(|| format!("failed to create profiles dir {}", profiles_root_dir(app_root_dir).display()))?;
    let default_dir = profile_app_data_dir(app_root_dir, "default");
    fs::create_dir_all(&default_dir)
        .with_context(|| format!("failed to create default profile dir {}", default_dir.display()))?;

    let migration_targets = [
        ("ghiaccio-vault.sqlite3", true),
        ("vault.db", true),
        ("ghiaccio.db", true),
        ("thumbnails", false),
        ("third-party", false),
        ("demo", false),
    ];

    for (name, is_file) in migration_targets {
        let source = app_root_dir.join(name);
        let destination = default_dir.join(name);
        if !source.exists() || destination.exists() {
            continue;
        }
        if is_file {
            fs::rename(&source, &destination).or_else(|_| {
                fs::copy(&source, &destination)
                    .map(|_| ())
                    .and_then(|_| fs::remove_file(&source))
            })
            .with_context(|| format!("failed to migrate {} to default profile", source.display()))?;
        } else {
            fs::rename(&source, &destination).or_else(|_| {
                fs::create_dir_all(&destination)?;
                for entry in fs::read_dir(&source)? {
                    let entry = entry?;
                    let target = destination.join(entry.file_name());
                    fs::rename(entry.path(), target)?;
                }
                fs::remove_dir_all(&source)
            })
            .with_context(|| format!("failed to migrate {} to default profile", source.display()))?;
        }
    }

    Ok(())
}

fn load_profiles_file(app_root_dir: &Path) -> anyhow::Result<Option<ProfilesFile>> {
    let path = profiles_metadata_path(app_root_dir);
    if !path.exists() {
        return Ok(None);
    }
    let raw = fs::read_to_string(&path)
        .with_context(|| format!("failed to read profiles metadata {}", path.display()))?;
    let parsed = serde_json::from_str::<ProfilesFile>(&raw)
        .with_context(|| format!("failed to parse profiles metadata {}", path.display()))?;
    Ok(Some(parsed))
}

fn write_profiles_file(app_root_dir: &Path, profiles: &ProfilesFile) -> anyhow::Result<()> {
    let path = profiles_metadata_path(app_root_dir);
    let raw = serde_json::to_string_pretty(profiles).context("failed to serialize profiles metadata")?;
    fs::write(&path, raw).with_context(|| format!("failed to write profiles metadata {}", path.display()))
}

fn prepare_profiles(app_root_dir: &Path) -> anyhow::Result<ProfilesFile> {
    fs::create_dir_all(app_root_dir)
        .with_context(|| format!("failed to create app root dir {}", app_root_dir.display()))?;
    migrate_legacy_root_to_default_profile(app_root_dir)?;

    let mut profiles = load_profiles_file(app_root_dir)?.unwrap_or(ProfilesFile {
        current_profile_id: "default".into(),
        profiles: vec![default_profile_record()?],
    });

    if !profiles.profiles.iter().any(|profile| profile.id == "default") {
        profiles.profiles.insert(0, default_profile_record()?);
    }

    for profile in &mut profiles.profiles {
        if profile.passcode_hash.as_deref().is_none_or(|value| value.trim().is_empty()) {
            profile.passcode_hash = None;
            profile.locked = false;
        }
    }

    if !profiles
        .profiles
        .iter()
        .any(|profile| profile.id == profiles.current_profile_id)
    {
        profiles.current_profile_id = "default".into();
    }

    for profile in &profiles.profiles {
        fs::create_dir_all(profile_app_data_dir(app_root_dir, &profile.id)).with_context(|| {
            format!("failed to create profile dir {}", profile_app_data_dir(app_root_dir, &profile.id).display())
        })?;
    }

    write_profiles_file(app_root_dir, &profiles)?;
    Ok(profiles)
}

fn current_profile_id(state: &ApiState) -> String {
    state
        .current_profile_id
        .lock()
        .expect("profile mutex poisoned")
        .clone()
}

fn profile_unlock_required(profile: &ProfileRecord) -> bool {
    profile.locked && profile.passcode_hash.as_deref().is_some_and(|value| !value.trim().is_empty())
}

fn hash_profile_passcode(passcode: &str) -> anyhow::Result<String> {
    let salt = SaltString::generate(&mut OsRng);
    Argon2::default()
        .hash_password(passcode.as_bytes(), &salt)
        .map(|hash| hash.to_string())
        .map_err(|error| anyhow::anyhow!("failed to hash profile passcode: {error}"))
}

fn verify_profile_passcode(passcode_hash: &str, passcode: &str) -> bool {
    let Ok(parsed) = PasswordHash::new(passcode_hash) else {
        return false;
    };
    Argon2::default()
        .verify_password(passcode.as_bytes(), &parsed)
        .is_ok()
}

fn clear_profile_unlock(state: &ApiState, profile_id: &str) {
    state
        .unlocked_profile_ids
        .lock()
        .expect("unlock state mutex poisoned")
        .remove(profile_id);
}

fn mark_profile_unlocked(state: &ApiState, profile_id: &str) {
    state
        .unlocked_profile_ids
        .lock()
        .expect("unlock state mutex poisoned")
        .insert(profile_id.to_string());
}

fn profile_is_unlocked(state: &ApiState, profile_id: &str) -> bool {
    state
        .unlocked_profile_ids
        .lock()
        .expect("unlock state mutex poisoned")
        .contains(profile_id)
}

fn register_unlock_failure(state: &ApiState, profile_id: &str) -> u64 {
    let now = now_epoch_ms();
    let mut failures = state
        .profile_unlock_failures
        .lock()
        .expect("unlock failure mutex poisoned");
    let entry = failures.entry(profile_id.to_string()).or_default();
    entry.failed_attempts = entry.failed_attempts.saturating_add(1);
    let exponent = entry.failed_attempts.saturating_sub(1).min(5);
    let delay_seconds = 2_u64.saturating_pow(exponent);
    entry.blocked_until_epoch_ms = now.saturating_add(delay_seconds.saturating_mul(1000));
    delay_seconds
}

fn clear_unlock_failures(state: &ApiState, profile_id: &str) {
    state
        .profile_unlock_failures
        .lock()
        .expect("unlock failure mutex poisoned")
        .remove(profile_id);
}

fn check_unlock_throttle(state: &ApiState, profile_id: &str) -> Result<(), ApiError> {
    let now = now_epoch_ms();
    let failures = state
        .profile_unlock_failures
        .lock()
        .expect("unlock failure mutex poisoned");
    let Some(entry) = failures.get(profile_id) else {
        return Ok(());
    };
    if entry.blocked_until_epoch_ms <= now {
        return Ok(());
    }
    let remaining_seconds = ((entry.blocked_until_epoch_ms - now) / 1000).max(1);
    Err(ApiError {
        status: StatusCode::TOO_MANY_REQUESTS,
        message: format!("too many failed passcode attempts, retry in {remaining_seconds}s"),
    })
}

fn current_app_data_dir(state: &ApiState) -> PathBuf {
    profile_app_data_dir(&state.app_root_dir, &current_profile_id(state))
}

fn resolve_thumbnail_path(state: &ApiState, original: &Path) -> PathBuf {
    if original.exists() {
        return original.to_path_buf();
    }

    let legacy_thumbnails_dir = state.app_root_dir.join("thumbnails");
    if let Ok(relative) = original.strip_prefix(&legacy_thumbnails_dir) {
        let candidate = current_app_data_dir(state).join("thumbnails").join(relative);
        if candidate.exists() {
            return candidate;
        }
    }

    original.to_path_buf()
}

fn directory_size(path: &Path) -> anyhow::Result<u64> {
    if !path.exists() {
        return Ok(0);
    }
    let mut total = 0_u64;
    for entry in fs::read_dir(path).with_context(|| format!("failed to read {}", path.display()))? {
        let entry = entry.with_context(|| format!("failed to inspect {}", path.display()))?;
        let entry_path = entry.path();
        let metadata = entry
            .metadata()
            .with_context(|| format!("failed to stat {}", entry_path.display()))?;
        if metadata.is_dir() {
            total = total.saturating_add(directory_size(&entry_path)?);
        } else {
            total = total.saturating_add(metadata.len());
        }
    }
    Ok(total)
}

fn copy_dir_recursive(source: &Path, target: &Path) -> anyhow::Result<()> {
    fs::create_dir_all(target).with_context(|| format!("failed to create {}", target.display()))?;
    for entry in fs::read_dir(source).with_context(|| format!("failed to read {}", source.display()))? {
        let entry = entry.with_context(|| format!("failed to inspect {}", source.display()))?;
        let source_path = entry.path();
        let target_path = target.join(entry.file_name());
        let metadata = entry
            .metadata()
            .with_context(|| format!("failed to stat {}", source_path.display()))?;
        if metadata.is_dir() {
            copy_dir_recursive(&source_path, &target_path)?;
        } else {
            if let Some(parent) = target_path.parent() {
                fs::create_dir_all(parent)
                    .with_context(|| format!("failed to create {}", parent.display()))?;
            }
            fs::copy(&source_path, &target_path).with_context(|| {
                format!(
                    "failed to copy {} to {}",
                    source_path.display(),
                    target_path.display()
                )
            })?;
        }
    }
    Ok(())
}

fn profile_asset_count(profile_dir: &Path) -> Result<u64, ApiError> {
    let db_path = profile_dir.join("ghiaccio-vault.sqlite3");
    if !db_path.exists() {
        return Ok(0);
    }
    let database = open_database(profile_dir)?;
    database
        .connection()
        .query_row(
            "SELECT COUNT(*) FROM assets WHERE deleted_at_epoch_ms IS NULL",
            [],
            |row| row.get::<_, u64>(0),
        )
        .map_err(|error| ApiError::internal(format!("failed to count assets in {}: {error}", profile_dir.display())))
}

fn estimate_profile_copy_internal(
    app_root_dir: &Path,
    source_profile_id: &str,
) -> Result<ProfileCopyEstimateResponse, ApiError> {
    let source_dir = profile_app_data_dir(app_root_dir, source_profile_id);
    if !source_dir.exists() {
        return Err(ApiError::bad_request(format!("profile not found: {source_profile_id}")));
    }
    let database_size_bytes = fs::metadata(source_dir.join("ghiaccio-vault.sqlite3"))
        .map(|metadata| metadata.len())
        .unwrap_or(0);
    let thumbnail_size_bytes = directory_size(&source_dir.join("thumbnails"))
        .map_err(|error| ApiError::internal(format!("failed to size thumbnails: {error}")))?;
    let total_copy_size_bytes =
        directory_size(&source_dir).map_err(|error| ApiError::internal(format!("failed to size profile: {error}")))?;
    let estimated_duration_seconds = if total_copy_size_bytes == 0 {
        0
    } else {
        total_copy_size_bytes.div_ceil(120 * 1024 * 1024).max(1)
    };

    Ok(ProfileCopyEstimateResponse {
        source_profile_id: source_profile_id.to_string(),
        asset_count: profile_asset_count(&source_dir)?,
        database_size_bytes,
        thumbnail_size_bytes,
        total_copy_size_bytes,
        estimated_duration_seconds,
    })
}

struct OperationGuard {
    operation_lock: Arc<Mutex<Option<OperationLockState>>>,
}

impl Drop for OperationGuard {
    fn drop(&mut self) {
        *self.operation_lock.lock().expect("operation lock mutex poisoned") = None;
    }
}

fn acquire_operation_lock(state: &ApiState, kind: &str, message: &str) -> Result<OperationGuard, ApiError> {
    let mut lock = state.operation_lock.lock().expect("operation lock mutex poisoned");
    if let Some(active) = lock.as_ref() {
        return Err(ApiError::conflict(format!(
            "{} already in progress: {}",
            active.kind, active.message
        )));
    }
    *lock = Some(OperationLockState {
        kind: kind.to_string(),
        message: message.to_string(),
        started_at_epoch_ms: now_epoch_ms(),
    });
    drop(lock);
    Ok(OperationGuard {
        operation_lock: Arc::clone(&state.operation_lock),
    })
}

fn resolve_desktop_worker_executable() -> anyhow::Result<PathBuf> {
    if let Ok(value) = env::var("GHIACCIO_DESKTOP_WORKER_EXE") {
        return Ok(PathBuf::from(value));
    }

    let current_exe = env::current_exe().context("failed to resolve current executable")?;
    let file_name = if cfg!(windows) {
        "ghiaccio-desktop.exe"
    } else {
        "ghiaccio-desktop"
    };
    let current_dir = current_exe
        .parent()
        .context("API executable has no parent directory")?;

    let sibling_candidate = current_dir.join(file_name);
    if sibling_candidate.exists() {
        return Ok(sibling_candidate);
    }

    if let Some(workspace_root) = current_dir.parent().and_then(Path::parent) {
        let profile_dir = current_dir
            .file_name()
            .and_then(|value| value.to_str())
            .unwrap_or("debug");
        let target_candidate = workspace_root.join("target").join(profile_dir).join(file_name);
        if target_candidate.exists() {
            return Ok(target_candidate);
        }

        let debug_candidate = workspace_root.join("target").join("debug").join(file_name);
        if debug_candidate.exists() {
            return Ok(debug_candidate);
        }

        let release_candidate = workspace_root.join("target").join("release").join(file_name);
        if release_candidate.exists() {
            return Ok(release_candidate);
        }
    }

    Ok(sibling_candidate)
}

fn database_path(app_data_dir: &Path) -> PathBuf {
    app_data_dir.join("ghiaccio-vault.sqlite3")
}

fn open_database(app_data_dir: &Path) -> Result<SqliteDatabase, ApiError> {
    std::fs::create_dir_all(app_data_dir)
        .map_err(|error| ApiError::internal(format!("failed to create app data dir: {error}")))?;
    SqliteDatabase::open(&DatabaseLocation::new(database_path(app_data_dir)))
        .map_err(|error| ApiError::internal(format!("failed to open sqlite database: {error}")))
}

fn open_database_for_state(state: &ApiState) -> Result<SqliteDatabase, ApiError> {
    let profiles = load_profiles_from_state(state)?;
    let current_profile = current_profile_id(state);
    if profiles
        .profiles
        .iter()
        .find(|profile| profile.id == current_profile)
        .is_some_and(|profile| profile_unlock_required(profile) && !profile_is_unlocked(state, &profile.id))
    {
        return Err(ApiError {
            status: StatusCode::LOCKED,
            message: "current profile is locked; unlock it from the Profiles tab".into(),
        });
    }
    open_database(&current_app_data_dir(state))
}

async fn health(State(state): State<ApiState>) -> Json<HealthResponse> {
    let app_data_dir = current_app_data_dir(&state);
    Json(HealthResponse {
        status: "ok",
        api_version: API_VERSION,
        app_data_dir: app_data_dir.to_string_lossy().to_string(),
        current_profile_id: current_profile_id(&state),
        desktop_worker_executable: state.desktop_worker_executable.to_string_lossy().to_string(),
        desktop_worker_available: state.desktop_worker_executable.exists(),
    })
}

fn load_profiles_from_state(state: &ApiState) -> Result<ProfilesFile, ApiError> {
    prepare_profiles(&state.app_root_dir)
        .map_err(|error| ApiError::internal(format!("failed to load profiles: {error}")))
}

fn profile_summary(app_root_dir: &Path, profile: &ProfileRecord) -> ProfileSummaryResponse {
    ProfileSummaryResponse {
        id: profile.id.clone(),
        label: profile.label.clone(),
        locked: profile_unlock_required(profile),
        unlock_required: profile_unlock_required(profile),
        app_data_dir: profile_app_data_dir(app_root_dir, &profile.id).to_string_lossy().to_string(),
        created_at_epoch_ms: profile.created_at_epoch_ms,
        last_opened_at_epoch_ms: profile.last_opened_at_epoch_ms,
    }
}

async fn operation_lock(State(state): State<ApiState>) -> Json<OperationLockResponse> {
    let lock = state.operation_lock.lock().expect("operation lock mutex poisoned");
    if let Some(active) = lock.as_ref() {
        Json(OperationLockResponse {
            active: true,
            kind: Some(active.kind.clone()),
            message: Some(active.message.clone()),
            started_at_epoch_ms: Some(active.started_at_epoch_ms),
        })
    } else {
        Json(OperationLockResponse {
            active: false,
            kind: None,
            message: None,
            started_at_epoch_ms: None,
        })
    }
}

async fn list_profiles(State(state): State<ApiState>) -> Result<Json<ProfilesResponse>, ApiError> {
    let profiles = load_profiles_from_state(&state)?;
    Ok(Json(ProfilesResponse {
        current_profile_id: profiles.current_profile_id.clone(),
        profiles: profiles
            .profiles
            .iter()
            .map(|profile| profile_summary(&state.app_root_dir, profile))
            .collect(),
    }))
}

async fn estimate_profile_copy(
    State(state): State<ApiState>,
    Json(input): Json<ProfileCopyEstimateRequest>,
) -> Result<Json<ProfileCopyEstimateResponse>, ApiError> {
    let profiles = load_profiles_from_state(&state)?;
    let Some(profile) = profiles
        .profiles
        .iter()
        .find(|profile| profile.id == input.source_profile_id.trim()) else {
        return Err(ApiError::bad_request(format!("profile not found: {}", input.source_profile_id.trim())));
    };
    if profile_unlock_required(profile) && !profile_is_unlocked(&state, &profile.id) {
        return Err(ApiError {
            status: StatusCode::LOCKED,
            message: format!("profile is locked: {}", profile.id),
        });
    }
    Ok(Json(estimate_profile_copy_internal(
        &state.app_root_dir,
        input.source_profile_id.trim(),
    )?))
}

async fn create_profile(
    State(state): State<ApiState>,
    Json(input): Json<CreateProfileRequest>,
) -> Result<(StatusCode, Json<ProfilesResponse>), ApiError> {
    let label = input.label.trim();
    if label.is_empty() {
        return Err(ApiError::bad_request("profile label is required"));
    }

    let mut profiles = load_profiles_from_state(&state)?;
    let requested_id = input.id.as_deref().unwrap_or(label);
    let profile_id = sanitize_profile_id(requested_id);
    if profile_id.is_empty() {
        return Err(ApiError::bad_request("profile id resolved to an empty value"));
    }
    if profiles.profiles.iter().any(|profile| profile.id == profile_id) {
        return Err(ApiError::conflict(format!("profile already exists: {profile_id}")));
    }
    let target_dir = profile_app_data_dir(&state.app_root_dir, &profile_id);
    if target_dir.exists()
        && fs::read_dir(&target_dir)
            .map_err(|error| ApiError::internal(format!("failed to inspect profile dir: {error}")))?
            .next()
            .is_some()
    {
        return Err(ApiError::conflict(format!(
            "profile directory already exists and is not empty: {}",
            target_dir.display()
        )));
    }
    if let Some(source_profile_id) = input.copy_from_profile_id.as_deref() {
        let source_profile_id = source_profile_id.trim();
        if source_profile_id.is_empty() {
            return Err(ApiError::bad_request("copy source profile is required"));
        }
        if source_profile_id == profile_id {
            return Err(ApiError::bad_request("copy source and destination profile must differ"));
        }
        let Some(source_profile) = profiles.profiles.iter().find(|profile| profile.id == source_profile_id) else {
            return Err(ApiError::bad_request(format!("profile not found: {source_profile_id}")));
        };
        if profile_unlock_required(source_profile) && !profile_is_unlocked(&state, &source_profile.id) {
            return Err(ApiError {
                status: StatusCode::LOCKED,
                message: format!("profile is locked: {}", source_profile.id),
            });
        }
        let _guard = acquire_operation_lock(
            &state,
            "profile-copy",
            &format!("Copying profile {source_profile_id} to {profile_id}"),
        )?;
        let source_dir = profile_app_data_dir(&state.app_root_dir, source_profile_id);
        if let Err(error) = copy_dir_recursive(&source_dir, &target_dir) {
            let _ = fs::remove_dir_all(&target_dir);
            return Err(ApiError::internal(format!("failed to copy profile data: {error}")));
        }
    } else {
        fs::create_dir_all(&target_dir)
            .map_err(|error| ApiError::internal(format!("failed to create profile dir: {error}")))?;
    }

    let now = now_epoch_ms();
    profiles.profiles.push(ProfileRecord {
        id: profile_id.clone(),
        label: label.into(),
        locked: false,
        passcode_hash: None,
        created_at_epoch_ms: now,
        last_opened_at_epoch_ms: None,
    });
    write_profiles_file(&state.app_root_dir, &profiles)
        .map_err(|error| ApiError::internal(format!("failed to save profiles: {error}")))?;

    Ok((
        StatusCode::CREATED,
        Json(ProfilesResponse {
            current_profile_id: profiles.current_profile_id.clone(),
            profiles: profiles
                .profiles
                .iter()
                .map(|profile| profile_summary(&state.app_root_dir, profile))
                .collect(),
        }),
    ))
}

async fn switch_profile(
    State(state): State<ApiState>,
    Json(input): Json<SwitchProfileRequest>,
) -> Result<(StatusCode, Json<OperationResponse>), ApiError> {
    let mut profiles = load_profiles_from_state(&state)?;
    let Some(profile) = profiles
        .profiles
        .iter_mut()
        .find(|profile| profile.id == input.profile_id) else {
        return Err(ApiError::bad_request(format!("profile not found: {}", input.profile_id)));
    };
    if profile_unlock_required(profile) {
        check_unlock_throttle(&state, &profile.id)?;
        let Some(passcode) = input.passcode.as_deref() else {
            return Err(ApiError {
                status: StatusCode::LOCKED,
                message: format!("profile is locked: {}", profile.id),
            });
        };
        let Some(passcode_hash) = profile.passcode_hash.as_deref() else {
            return Err(ApiError {
                status: StatusCode::LOCKED,
                message: format!("profile is locked: {}", profile.id),
            });
        };
        if !verify_profile_passcode(passcode_hash, passcode) {
            let delay_seconds = register_unlock_failure(&state, &profile.id);
            return Err(ApiError {
                status: StatusCode::FORBIDDEN,
                message: format!("incorrect passcode; retry in {delay_seconds}s"),
            });
        }
        clear_unlock_failures(&state, &profile.id);
        mark_profile_unlocked(&state, &profile.id);
    }

    let now = now_epoch_ms();
    let previous_profile_id = profiles.current_profile_id.clone();
    profile.last_opened_at_epoch_ms = Some(now);
    let profile_id = profile.id.clone();
    let profile_label = profile.label.clone();
    profiles.current_profile_id = profile_id.clone();
    write_profiles_file(&state.app_root_dir, &profiles)
        .map_err(|error| ApiError::internal(format!("failed to save profiles: {error}")))?;
    clear_profile_unlock(&state, &previous_profile_id);
    *state
        .current_profile_id
        .lock()
        .expect("profile mutex poisoned") = profile_id.clone();
    fs::create_dir_all(profile_app_data_dir(&state.app_root_dir, &profile_id))
        .map_err(|error| ApiError::internal(format!("failed to ensure profile dir: {error}")))?;

    Ok((
        StatusCode::OK,
        Json(OperationResponse {
            accepted: true,
            message: format!("Switched to profile {profile_label}"),
        }),
    ))
}

async fn set_profile_lock(
    State(state): State<ApiState>,
    AxumPath(profile_id): AxumPath<String>,
    Json(input): Json<SetProfileLockRequest>,
) -> Result<(StatusCode, Json<ProfilesResponse>), ApiError> {
    let passcode = input.passcode.trim();
    if passcode.len() < 4 {
        return Err(ApiError::bad_request("passcode must be at least 4 characters"));
    }

    let mut profiles = load_profiles_from_state(&state)?;
    let Some(profile) = profiles.profiles.iter_mut().find(|profile| profile.id == profile_id) else {
        return Err(ApiError::bad_request(format!("profile not found: {profile_id}")));
    };

    if profile_unlock_required(profile) {
        let Some(current_passcode) = input.current_passcode.as_deref() else {
            return Err(ApiError::bad_request("current passcode is required to change this lock"));
        };
        let Some(passcode_hash) = profile.passcode_hash.as_deref() else {
            return Err(ApiError::conflict("profile lock metadata is incomplete"));
        };
        if !verify_profile_passcode(passcode_hash, current_passcode) {
            return Err(ApiError {
                status: StatusCode::FORBIDDEN,
                message: "current passcode is incorrect".into(),
            });
        }
    }

    profile.passcode_hash = Some(
        hash_profile_passcode(passcode)
            .map_err(|error| ApiError::internal(format!("failed to hash passcode: {error}")))?,
    );
    profile.locked = true;
    let target_profile_id = profile.id.clone();
    write_profiles_file(&state.app_root_dir, &profiles)
        .map_err(|error| ApiError::internal(format!("failed to save profiles: {error}")))?;
    if current_profile_id(&state) == target_profile_id {
        mark_profile_unlocked(&state, &target_profile_id);
    } else {
        clear_profile_unlock(&state, &target_profile_id);
    }
    clear_unlock_failures(&state, &target_profile_id);

    Ok((
        StatusCode::OK,
        Json(ProfilesResponse {
            current_profile_id: profiles.current_profile_id.clone(),
            profiles: profiles
                .profiles
                .iter()
                .map(|profile| profile_summary(&state.app_root_dir, profile))
                .collect(),
        }),
    ))
}

async fn remove_profile_lock(
    State(state): State<ApiState>,
    AxumPath(profile_id): AxumPath<String>,
    Json(input): Json<RemoveProfileLockRequest>,
) -> Result<(StatusCode, Json<ProfilesResponse>), ApiError> {
    let current_passcode = input.current_passcode.trim();
    if current_passcode.is_empty() {
        return Err(ApiError::bad_request("current passcode is required"));
    }

    let mut profiles = load_profiles_from_state(&state)?;
    let Some(profile) = profiles.profiles.iter_mut().find(|profile| profile.id == profile_id) else {
        return Err(ApiError::bad_request(format!("profile not found: {profile_id}")));
    };
    let Some(passcode_hash) = profile.passcode_hash.as_deref() else {
        return Err(ApiError::bad_request("profile is not locked"));
    };
    if !verify_profile_passcode(passcode_hash, current_passcode) {
        return Err(ApiError {
            status: StatusCode::FORBIDDEN,
            message: "current passcode is incorrect".into(),
        });
    }

    profile.locked = false;
    profile.passcode_hash = None;
    let target_profile_id = profile.id.clone();
    write_profiles_file(&state.app_root_dir, &profiles)
        .map_err(|error| ApiError::internal(format!("failed to save profiles: {error}")))?;
    clear_profile_unlock(&state, &target_profile_id);
    clear_unlock_failures(&state, &target_profile_id);

    Ok((
        StatusCode::OK,
        Json(ProfilesResponse {
            current_profile_id: profiles.current_profile_id.clone(),
            profiles: profiles
                .profiles
                .iter()
                .map(|profile| profile_summary(&state.app_root_dir, profile))
                .collect(),
        }),
    ))
}

async fn version(State(state): State<ApiState>) -> Result<Json<VersionResponse>, ApiError> {
    let database = open_database_for_state(&state)?;
    let db_schema_version = database
        .connection()
        .query_row(
            "SELECT version FROM schema_migrations ORDER BY applied_at_epoch_ms DESC, version DESC LIMIT 1",
            [],
            |row| row.get::<_, String>(0),
        )
        .ok();

    Ok(Json(VersionResponse {
        api_version: API_VERSION,
        app_version: env!("CARGO_PKG_VERSION"),
        db_schema_version,
        build_commit: option_env!("GIT_COMMIT_HASH"),
    }))
}

async fn dashboard(State(state): State<ApiState>) -> Result<Json<DashboardResponse>, ApiError> {
    let database = open_database_for_state(&state)?;
    let storage_roots = database
        .list_storage_roots()
        .map_err(|error| ApiError::internal(format!("failed to load storage roots: {error}")))?;
    let watch_folders = database
        .list_watch_folders()
        .map_err(|error| ApiError::internal(format!("failed to load watch folders: {error}")))?;
    let assets = database
        .list_inbox_assets()
        .map_err(|error| ApiError::internal(format!("failed to load inbox assets: {error}")))?;
    let latest_scan = database
        .latest_scan_session()
        .map_err(|error| ApiError::internal(format!("failed to load latest scan session: {error}")))?;
    let media_jobs = database
        .list_all_media_enrichment_jobs()
        .map_err(|error| ApiError::internal(format!("failed to load media jobs: {error}")))?;
    let organization_jobs = database
        .list_all_jobs()
        .map_err(|error| ApiError::internal(format!("failed to load organization jobs: {error}")))?;

    let review_asset_count = assets
        .iter()
        .filter(|asset| asset.review_status == ReviewStatus::New)
        .count();
    let scan_summary = latest_scan
        .map(|scan| ScanSummaryResponse {
            status: format!("{:?}", scan.status),
            files_scanned: scan.files_scanned,
            discovered_assets: scan.discovered_assets,
            changed_assets: scan.changed_assets,
            unchanged_assets: scan.unchanged_assets,
            missing_assets: scan.missing_assets,
            enqueued_media_jobs: scan.enqueued_media_jobs,
            started_at: format_epoch_ms(Some(scan.started_at_epoch_ms)),
            completed_at: format_epoch_ms(scan.completed_at_epoch_ms),
        })
        .unwrap_or(ScanSummaryResponse {
            status: "Idle".into(),
            files_scanned: 0,
            discovered_assets: 0,
            changed_assets: 0,
            unchanged_assets: 0,
            missing_assets: 0,
            enqueued_media_jobs: 0,
            started_at: None,
            completed_at: None,
        });
    let organization_summary = JobQueueSummaryResponse {
        queued: organization_jobs
            .iter()
            .filter(|job| job.status == OrganizationJobStatus::Queued)
            .count(),
        running: organization_jobs
            .iter()
            .filter(|job| job.status == OrganizationJobStatus::Running)
            .count(),
        failed: organization_jobs
            .iter()
            .filter(|job| job.status == OrganizationJobStatus::Failed)
            .count(),
        succeeded: organization_jobs
            .iter()
            .filter(|job| job.status == OrganizationJobStatus::Succeeded)
            .count(),
    };
    let media_summary = MediaSummaryResponse {
        queued: media_jobs
            .iter()
            .filter(|job| job.status == MediaEnrichmentJobStatus::Queued)
            .count(),
        running: media_jobs
            .iter()
            .filter(|job| job.status == MediaEnrichmentJobStatus::Running)
            .count(),
        failed: media_jobs
            .iter()
            .filter(|job| job.status == MediaEnrichmentJobStatus::Failed)
            .count(),
        succeeded: media_jobs
            .iter()
            .filter(|job| job.status == MediaEnrichmentJobStatus::Succeeded)
            .count(),
    };

    Ok(Json(DashboardResponse {
        storage_root_count: storage_roots.len(),
        watch_folder_count: watch_folders.len(),
        inbox_asset_count: assets.len(),
        review_asset_count,
        organization_summary,
        scan_summary,
        media_summary,
    }))
}

async fn inbox(
    State(state): State<ApiState>,
    Query(query): Query<ListQuery>,
) -> Result<Json<InboxResponse>, ApiError> {
    let database = open_database_for_state(&state)?;
    let limit = query.limit.unwrap_or(50).clamp(1, 1000);
    let offset = query.offset.unwrap_or(0);
    let search = query.search.as_deref().map(str::trim).filter(|value| !value.is_empty());
    let (total, assets) =
        query_asset_list_rows(&database, AssetListScope::Inbox, limit, offset, &query, search)?;

    Ok(Json(InboxResponse {
        total,
        limit,
        offset: offset.min(total),
        assets,
    }))
}

async fn jobs(State(state): State<ApiState>) -> Result<Json<JobsResponse>, ApiError> {
    let database = open_database_for_state(&state)?;
    let organization_jobs = database
        .list_all_jobs()
        .map_err(|error| ApiError::internal(format!("failed to load organization jobs: {error}")))?
        .into_iter()
        .map(|job| JobSummaryResponse {
            id: job.id.0,
            asset_id: Some(job.asset_id.0),
            preset_id: job.preset_id.as_ref().map(|preset_id| preset_id.0.clone()),
            action: Some(format!("{:?}", job.action)),
            source_path: Some(job.source_path.to_string_lossy().to_string()),
            destination_path: Some(job.destination_path.to_string_lossy().to_string()),
            status: format!("{:?}", job.status),
            requested_at_epoch_ms: job.requested_at_epoch_ms,
            started_at_epoch_ms: None,
            completed_at_epoch_ms: job.completed_at_epoch_ms,
            error_message: job.error_message,
        })
        .collect();
    let media_jobs = database
        .list_all_media_enrichment_jobs()
        .map_err(|error| ApiError::internal(format!("failed to load media jobs: {error}")))?
        .into_iter()
        .map(|job| JobSummaryResponse {
            id: job.id.0,
            asset_id: Some(job.asset_id.0),
            preset_id: None,
            action: None,
            source_path: None,
            destination_path: None,
            status: format!("{:?}", job.status),
            requested_at_epoch_ms: job.requested_at_epoch_ms,
            started_at_epoch_ms: job.started_at_epoch_ms,
            completed_at_epoch_ms: job.completed_at_epoch_ms,
            error_message: job.error_message,
        })
        .collect();

    Ok(Json(JobsResponse {
        organization_jobs,
        media_jobs,
    }))
}

async fn storage_configuration(
    State(state): State<ApiState>,
) -> Result<Json<StorageConfigurationResponse>, ApiError> {
    let database = open_database_for_state(&state)?;
    let storage_roots = database
        .list_storage_roots()
        .map_err(|error| ApiError::internal(format!("failed to load storage roots: {error}")))?;
    let watch_folders = database
        .list_watch_folders()
        .map_err(|error| ApiError::internal(format!("failed to load watch folders: {error}")))?;
    let asset_instances = database
        .list_all_instances()
        .map_err(|error| ApiError::internal(format!("failed to load asset instances: {error}")))?;
    let presets = database
        .list_presets()
        .map_err(|error| ApiError::internal(format!("failed to load presets: {error}")))?;
    let runtime_settings = RuntimeSettingsResponse {
        scan_concurrency: database
            .get_setting("runtime.scan_concurrency")
            .map_err(|error| ApiError::internal(format!("failed to load runtime scan concurrency: {error}")))?
            .and_then(|value| value.parse::<usize>().ok())
            .unwrap_or(1)
            .clamp(1, 4),
        media_concurrency: database
            .get_setting("runtime.media_concurrency")
            .map_err(|error| ApiError::internal(format!("failed to load runtime media concurrency: {error}")))?
            .and_then(|value| value.parse::<usize>().ok())
            .unwrap_or(2)
            .clamp(1, 4),
    };

    Ok(Json(StorageConfigurationResponse {
        storage_roots: storage_roots
            .iter()
            .map(|root| StorageRootResponse {
                id: root.id.0.clone(),
                name: root.name.clone(),
                role: format!("{:?}", root.role),
                storage_type: format!("{:?}", root.storage_type),
                availability: format!("{:?}", root.availability),
                writable: root.writable,
                path: root.root_path.to_string_lossy().to_string(),
                dependent_watch_folder_count: watch_folders
                    .iter()
                    .filter(|folder| folder.storage_root_id == root.id)
                    .count(),
                dependent_preset_count: presets
                    .iter()
                    .filter(|preset| {
                        preset.target_storage_root_id == root.id
                            || preset.favorite_target_storage_root_id.as_ref() == Some(&root.id)
                    })
                    .count(),
                dependent_asset_instance_count: asset_instances
                    .iter()
                    .filter(|instance| instance.storage_root_id == root.id)
                    .count(),
            })
            .collect(),
        watch_folders: watch_folders
            .iter()
            .map(|folder| WatchFolderResponse {
                id: folder.id.0.clone(),
                storage_root_id: folder.storage_root_id.0.clone(),
                storage_root_name: storage_roots
                    .iter()
                    .find(|root| root.id == folder.storage_root_id)
                    .map(|root| root.name.clone()),
                area: format!("{:?}", folder.area),
                scan_mode: format!("{:?}", folder.scan_mode),
                enabled: folder.enabled,
                path: folder.path.to_string_lossy().to_string(),
            })
            .collect(),
        presets: presets
            .iter()
            .map(|preset| PresetResponse {
                id: preset.id.0.clone(),
                name: preset.name.clone(),
                action: format!("{:?}", preset.action),
                target_storage_root_id: preset.target_storage_root_id.0.clone(),
                target_storage_root_name: storage_roots
                    .iter()
                    .find(|root| root.id == preset.target_storage_root_id)
                    .map(|root| root.name.clone()),
                favorite_target_storage_root_id: preset
                    .favorite_target_storage_root_id
                    .as_ref()
                    .map(|id| id.0.clone()),
                favorite_target_storage_root_name: preset.favorite_target_storage_root_id.as_ref().and_then(
                    |target_id| {
                        storage_roots
                            .iter()
                            .find(|root| root.id == *target_id)
                            .map(|root| root.name.clone())
                    },
                ),
                path_template: preset.target_path_template.clone(),
                tags: preset.default_tags.clone(),
                favorite_copy_enabled: preset.favorite_copy_enabled,
            })
            .collect(),
        runtime_settings,
    }))
}

async fn list_tags(State(state): State<ApiState>) -> Result<Json<TagSuggestionsResponse>, ApiError> {
    let database = open_database_for_state(&state)?;
    let mut statement = database
        .connection()
        .prepare("SELECT DISTINCT tag FROM asset_tags ORDER BY tag COLLATE NOCASE ASC")
        .map_err(|error| ApiError::internal(format!("failed to prepare tag suggestion query: {error}")))?;
    let rows = statement
        .query_map([], |row| row.get::<_, String>(0))
        .map_err(|error| ApiError::internal(format!("failed to query tag suggestions: {error}")))?;
    let tags = rows
        .collect::<rusqlite::Result<Vec<_>>>()
        .map_err(|error| ApiError::internal(format!("failed to map tag suggestions: {error}")))?;
    Ok(Json(TagSuggestionsResponse { tags }))
}

async fn save_runtime_settings(
    State(state): State<ApiState>,
    Json(input): Json<SaveRuntimeSettingsRequest>,
) -> Result<(StatusCode, Json<OperationResponse>), ApiError> {
    let database = open_database_for_state(&state)?;
    let scan_concurrency = input.scan_concurrency.clamp(1, 4).to_string();
    let media_concurrency = input.media_concurrency.clamp(1, 4).to_string();
    database
        .upsert_setting(
            "runtime.scan_concurrency",
            Some(scan_concurrency.as_str()),
        )
        .map_err(|error| ApiError::internal(format!("failed to save runtime.scan_concurrency: {error}")))?;
    database
        .upsert_setting(
            "runtime.media_concurrency",
            Some(media_concurrency.as_str()),
        )
        .map_err(|error| ApiError::internal(format!("failed to save runtime.media_concurrency: {error}")))?;

    Ok((
        StatusCode::OK,
        Json(OperationResponse {
            accepted: true,
            message: "Saved runtime tuning".into(),
        }),
    ))
}

async fn save_storage_root(
    State(state): State<ApiState>,
    Json(input): Json<SaveStorageRootRequest>,
) -> Result<(StatusCode, Json<OperationResponse>), ApiError> {
    let database = open_database_for_state(&state)?;
    let existing = input
        .id
        .as_deref()
        .and_then(|id| find_storage_root(&database, id).ok());
    let storage_root = ghiaccio_core::domain::StorageRoot {
        id: StorageRootId(input.id.unwrap_or_else(|| make_id("root", &input.name))),
        name: input.name,
        root_path: PathBuf::from(input.path),
        storage_type: parse_storage_type(&input.storage_type)?,
        role: parse_storage_role(&input.role)?,
        availability: parse_storage_availability(&input.availability)?,
        writable: input.writable,
    };
    database
        .save_storage_root(&storage_root)
        .map_err(|error| ApiError::internal(format!("failed to save storage root: {error}")))?;

    if let Some(previous) = existing {
        if previous.root_path != storage_root.root_path {
            let watch_folders = database
                .list_watch_folders()
                .map_err(|error| ApiError::internal(format!("failed to load watch folders: {error}")))?;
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
                database
                    .save_watch_folder(&watch_folder)
                    .map_err(|error| ApiError::internal(format!("failed to update watch folder path: {error}")))?;
            }
        }
    }

    Ok((
        StatusCode::OK,
        Json(OperationResponse {
            accepted: true,
            message: format!("Saved storage root {}", storage_root.name),
        }),
    ))
}

async fn delete_storage_root(
    State(state): State<ApiState>,
    AxumPath(storage_root_id): AxumPath<String>,
) -> Result<(StatusCode, Json<OperationResponse>), ApiError> {
    let database = open_database_for_state(&state)?;
    let storage_root = find_storage_root(&database, &storage_root_id)?;

    let dependent_watch_folders = database
        .list_watch_folders()
        .map_err(|error| ApiError::internal(format!("failed to load watch folders: {error}")))?
        .into_iter()
        .filter(|folder| folder.storage_root_id == storage_root.id)
        .count();
    if dependent_watch_folders > 0 {
        return Err(ApiError::bad_request(format!(
            "storage root {} is still used by {} watch folder(s)",
            storage_root.name, dependent_watch_folders
        )));
    }

    let dependent_presets = database
        .list_presets()
        .map_err(|error| ApiError::internal(format!("failed to load presets: {error}")))?
        .into_iter()
        .filter(|preset| {
            preset.target_storage_root_id == storage_root.id
                || preset.favorite_target_storage_root_id.as_ref() == Some(&storage_root.id)
        })
        .count();
    if dependent_presets > 0 {
        return Err(ApiError::bad_request(format!(
            "storage root {} is still used by {} preset(s)",
            storage_root.name, dependent_presets
        )));
    }

    let dependent_instances = database
        .list_all_instances()
        .map_err(|error| ApiError::internal(format!("failed to load asset instances: {error}")))?
        .into_iter()
        .filter(|instance| instance.storage_root_id == storage_root.id)
        .count();
    if dependent_instances > 0 {
        return Err(ApiError::bad_request(format!(
            "storage root {} is still referenced by {} asset instance(s)",
            storage_root.name, dependent_instances
        )));
    }

    database
        .delete_storage_root(&storage_root.id)
        .map_err(|error| ApiError::internal(format!("failed to delete storage root: {error}")))?;
    Ok((
        StatusCode::OK,
        Json(OperationResponse {
            accepted: true,
            message: format!("Deleted storage root {}", storage_root.name),
        }),
    ))
}

async fn storage_root_folder_tree(
    State(state): State<ApiState>,
    AxumPath(storage_root_id): AxumPath<String>,
    Query(query): Query<FolderTreeQuery>,
) -> Result<Json<Vec<FolderTreeNodeResponse>>, ApiError> {
    let database = open_database_for_state(&state)?;
    let storage_root = find_storage_root(&database, &storage_root_id)?;
    let relative_path = query
        .relative_path
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty() && *value != ".");
    let start_path = relative_path
        .map(|value| storage_root.root_path.join(value))
        .unwrap_or_else(|| storage_root.root_path.clone());
    if !start_path.exists() {
        return Ok(Json(Vec::new()));
    }
    let max_depth = query.max_depth.unwrap_or(2).max(1);
    Ok(Json(collect_directory_tree(
        &storage_root.root_path,
        &start_path,
        1,
        max_depth,
    )))
}

async fn save_storage_root_folder_selection(
    State(state): State<ApiState>,
    AxumPath(storage_root_id): AxumPath<String>,
    Json(input): Json<SaveFolderSelectionRequest>,
) -> Result<(StatusCode, Json<OperationResponse>), ApiError> {
    let database = open_database_for_state(&state)?;
    let storage_root = find_storage_root(&database, &storage_root_id)?;
    let existing_watch_folders = database
        .list_watch_folders()
        .map_err(|error| ApiError::internal(format!("failed to load watch folders: {error}")))?;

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
            database
                .delete_watch_folder(&folder.id)
                .map_err(|error| ApiError::internal(format!("failed to delete watch folder: {error}")))?;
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
        database
            .save_watch_folder(&watch_folder)
            .map_err(|error| ApiError::internal(format!("failed to save watch folder selection: {error}")))?;
    }

    Ok((
        StatusCode::OK,
        Json(OperationResponse {
            accepted: true,
            message: format!("Saved folder selection for {}", storage_root.name),
        }),
    ))
}

async fn save_preset(
    State(state): State<ApiState>,
    Json(input): Json<SavePresetRequest>,
) -> Result<(StatusCode, Json<OperationResponse>), ApiError> {
    save_preset_internal(state, None, input)
}

async fn update_preset(
    State(state): State<ApiState>,
    AxumPath(preset_id): AxumPath<String>,
    Json(input): Json<SavePresetRequest>,
) -> Result<(StatusCode, Json<OperationResponse>), ApiError> {
    save_preset_internal(state, Some(preset_id), input)
}

fn save_preset_internal(
    state: ApiState,
    preset_id: Option<String>,
    input: SavePresetRequest,
) -> Result<(StatusCode, Json<OperationResponse>), ApiError> {
    let database = open_database_for_state(&state)?;
    let preset = OrganizationPreset {
        id: OrganizationPresetId(
            preset_id
                .or(input.id)
                .unwrap_or_else(|| make_id("preset", &input.name)),
        ),
        name: input.name,
        target_storage_root_id: StorageRootId(input.target_storage_root_id),
        target_path_template: input.path_template,
        default_tags: input.tags,
        naming_pattern: None,
        action: parse_action(&input.action)?,
        favorite_target_storage_root_id: input.favorite_target_storage_root_id.map(StorageRootId),
        favorite_copy_enabled: input.favorite_copy_enabled,
    };
    database
        .save_preset(&preset)
        .map_err(|error| ApiError::internal(format!("failed to save preset: {error}")))?;
    Ok((
        StatusCode::OK,
        Json(OperationResponse {
            accepted: true,
            message: format!("Saved preset {}", preset.name),
        }),
    ))
}

async fn delete_preset(
    State(state): State<ApiState>,
    AxumPath(preset_id): AxumPath<String>,
) -> Result<(StatusCode, Json<OperationResponse>), ApiError> {
    let database = open_database_for_state(&state)?;
    let preset = find_preset(&database, &preset_id)?;
    database
        .delete_preset(&preset.id)
        .map_err(|error| ApiError::internal(format!("failed to delete preset: {error}")))?;
    Ok((
        StatusCode::OK,
        Json(OperationResponse {
            accepted: true,
            message: format!("Deleted preset {}", preset.name),
        }),
    ))
}

async fn review_queue(
    State(state): State<ApiState>,
    Query(query): Query<ListQuery>,
) -> Result<Json<ReviewQueueResponse>, ApiError> {
    let database = open_database_for_state(&state)?;
    let limit = query.limit.unwrap_or(50).clamp(1, 1000);
    let offset = query.offset.unwrap_or(0);
    let search = query.search.as_deref().map(str::trim).filter(|value| !value.is_empty());
    let (total, assets) =
        query_asset_list_rows(&database, AssetListScope::ReviewQueue, limit, offset, &query, search)?;
    Ok(Json(ReviewQueueResponse {
        total,
        limit,
        offset: offset.min(total),
        assets,
    }))
}

async fn asset_detail(
    State(state): State<ApiState>,
    AxumPath(asset_id): AxumPath<String>,
) -> Result<Json<AssetDetailResponse>, ApiError> {
    let database = open_database_for_state(&state)?;
    let asset_key = ghiaccio_core::domain::VideoAssetId(asset_id.clone());
    let asset = database
        .get_asset(&asset_key)
        .map_err(|error| ApiError::internal(format!("failed to load asset: {error}")))?
        .ok_or_else(|| ApiError {
            status: StatusCode::NOT_FOUND,
            message: format!("asset was not found: {asset_id}"),
        })?;
    if asset.deleted_at_epoch_ms.is_some() {
        return Err(ApiError {
            status: StatusCode::NOT_FOUND,
            message: format!("asset was deleted: {asset_id}"),
        });
    }
    let storage_roots = database
        .list_storage_roots()
        .map_err(|error| ApiError::internal(format!("failed to load storage roots: {error}")))?;
    let instances = database
        .list_instances_for_asset(&asset_key)
        .map_err(|error| ApiError::internal(format!("failed to load instances: {error}")))?;
    let detail = build_asset_detail(&database, &asset, &instances, &storage_roots)?;

    let thumbnails = database
        .list_thumbnails_for_asset(&asset_key)
        .map_err(|error| ApiError::internal(format!("failed to load thumbnails: {error}")))?;
    Ok(Json(AssetDetailResponse {
        asset_id: asset_id.clone(),
        title: detail.title,
        series_name: detail.series_name,
        path: detail.path,
        video_url: detail.video_url,
        primary_thumbnail_url: detail.primary_thumbnail_url,
        source_name: detail.source_name,
        duplicate_count: detail.duplicate_count,
        duplicate_paths: detail.duplicate_paths,
        rating: detail.rating,
        tags: asset.tags.clone(),
        file_size_bytes: detail.file_size_bytes,
        imported_at: detail.imported_at,
        duration: detail.duration,
        resolution: detail.resolution,
        review_status: detail.review_status,
        metadata_status: detail.metadata_status,
        thumbnail_status: detail.thumbnail_status,
        media_health_status: detail.media_health_status,
        media_available: detail.media_available,
        media_error: detail.media_error,
        scene_thumbnails: thumbnails
            .into_iter()
            .map(|thumbnail| SceneThumbnailResponse {
                id: thumbnail.id.clone(),
                image_url: format!("/api/v1/assets/{asset_id}/thumbnails/{}", thumbnail.id),
                time_ms: thumbnail.time_ms,
                is_primary: thumbnail.kind == ThumbnailKind::Primary,
                pinned: thumbnail.pinned,
                source: thumbnail_source_label(thumbnail.source).into(),
                generated_at_epoch_ms: thumbnail.generated_at_epoch_ms,
            })
            .collect(),
    }))
}

async fn delete_asset(
    State(state): State<ApiState>,
    AxumPath(asset_id): AxumPath<String>,
) -> Result<(StatusCode, Json<OperationResponse>), ApiError> {
    let database = open_database_for_state(&state)?;
    let result = delete_asset_internal(&database, &asset_id)?;
    Ok((StatusCode::OK, Json(result)))
}

async fn primary_thumbnail(
    State(state): State<ApiState>,
    AxumPath(asset_id): AxumPath<String>,
) -> Result<Response, ApiError> {
    let database = open_database_for_state(&state)?;
    let asset = database
        .get_asset(&ghiaccio_core::domain::VideoAssetId(asset_id.clone()))
        .map_err(|error| ApiError::internal(format!("failed to load asset: {error}")))?
        .ok_or_else(|| ApiError {
            status: StatusCode::NOT_FOUND,
            message: format!("asset was not found: {asset_id}"),
        })?;

    let mut candidate_paths = Vec::new();
    if let Some(path) = asset.primary_thumbnail_id {
        candidate_paths.push(PathBuf::from(path));
    }
    let thumbnails = database
        .list_thumbnails_for_asset(&ghiaccio_core::domain::VideoAssetId(asset_id.clone()))
        .map_err(|error| ApiError::internal(format!("failed to load thumbnails: {error}")))?;
    if let Some(primary) = thumbnails
        .into_iter()
        .find(|thumbnail| matches!(thumbnail.kind, ghiaccio_core::domain::ThumbnailKind::Primary))
    {
        candidate_paths.push(primary.path);
    }

    let thumbnail_path = candidate_paths
        .into_iter()
        .map(|path| resolve_thumbnail_path(&state, &path))
        .find(|path| path.exists())
        .ok_or_else(|| ApiError {
            status: StatusCode::NOT_FOUND,
            message: format!("primary thumbnail was not found for asset: {asset_id}"),
        })?;
    let bytes = std::fs::read(&thumbnail_path)
        .map_err(|error| ApiError::internal(format!("failed to read thumbnail: {error}")))?;

    let mut headers = HeaderMap::new();
    headers.insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static(content_type_for_path(&thumbnail_path)),
    );
    headers.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    Ok((headers, Body::from(bytes)).into_response())
}

async fn asset_video(
    State(state): State<ApiState>,
    AxumPath(asset_id): AxumPath<String>,
    headers: HeaderMap,
) -> Result<Response, ApiError> {
    let database = open_database_for_state(&state)?;
    let asset_key = ghiaccio_core::domain::VideoAssetId(asset_id.clone());
    database
        .get_asset(&asset_key)
        .map_err(|error| ApiError::internal(format!("failed to load asset: {error}")))?
        .ok_or_else(|| ApiError {
            status: StatusCode::NOT_FOUND,
            message: format!("asset was not found: {asset_id}"),
        })?;

    let instances = database
        .list_instances_for_asset(&asset_key)
        .map_err(|error| ApiError::internal(format!("failed to load asset instances: {error}")))?;
    let media_path = choose_asset_media_path(&instances).ok_or_else(|| ApiError {
        status: StatusCode::NOT_FOUND,
        message: format!("media file was not found for asset: {asset_id}"),
    })?;

    let metadata = tokio::fs::metadata(&media_path)
        .await
        .map_err(|error| api_error_for_media_access("read media metadata", &error))?;
    let file_len = metadata.len();

    let mut response_headers = HeaderMap::new();
    response_headers.insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static(content_type_for_path(&media_path)),
    );
    response_headers.insert(header::ACCEPT_RANGES, HeaderValue::from_static("bytes"));
    response_headers.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));

    if let Some(range_header) = headers.get(header::RANGE).and_then(|value| value.to_str().ok()) {
        if let Some((start, end)) = parse_byte_range(range_header, file_len) {
            let length = end.saturating_sub(start).saturating_add(1);
            let mut file = tokio::fs::File::open(&media_path)
                .await
                .map_err(|error| api_error_for_media_access("open media file", &error))?;
            file.seek(SeekFrom::Start(start))
                .await
                .map_err(|error| ApiError::internal(format!("failed to seek media file: {error}")))?;
            let stream = ReaderStream::new(file.take(length));

            let content_range = format!("bytes {start}-{end}/{file_len}");
            response_headers.insert(
                header::CONTENT_RANGE,
                HeaderValue::from_str(&content_range)
                    .map_err(|error| ApiError::internal(format!("failed to set content-range: {error}")))?,
            );
            response_headers.insert(
                header::CONTENT_LENGTH,
                HeaderValue::from_str(&length.to_string())
                    .map_err(|error| ApiError::internal(format!("failed to set content-length: {error}")))?,
            );
            return Ok((
                StatusCode::PARTIAL_CONTENT,
                response_headers,
                Body::from_stream(stream),
            )
                .into_response());
        }
    }

    let file = tokio::fs::File::open(&media_path)
        .await
        .map_err(|error| api_error_for_media_access("open media file", &error))?;
    let stream = ReaderStream::new(file);
    response_headers.insert(
        header::CONTENT_LENGTH,
        HeaderValue::from_str(&file_len.to_string())
            .map_err(|error| ApiError::internal(format!("failed to set content-length: {error}")))?,
    );
    Ok((StatusCode::OK, response_headers, Body::from_stream(stream)).into_response())
}

async fn asset_thumbnail(
    State(state): State<ApiState>,
    AxumPath((asset_id, thumbnail_id)): AxumPath<(String, String)>,
) -> Result<Response, ApiError> {
    let database = open_database_for_state(&state)?;
    let thumbnails = database
        .list_thumbnails_for_asset(&ghiaccio_core::domain::VideoAssetId(asset_id.clone()))
        .map_err(|error| ApiError::internal(format!("failed to load thumbnails: {error}")))?;
    let thumbnail = thumbnails
        .into_iter()
        .find(|item| item.id == thumbnail_id)
        .ok_or_else(|| ApiError {
            status: StatusCode::NOT_FOUND,
            message: format!("thumbnail was not found: {thumbnail_id}"),
        })?;
    let thumbnail_path = resolve_thumbnail_path(&state, &thumbnail.path);
    let bytes = std::fs::read(&thumbnail_path)
        .map_err(|error| ApiError::internal(format!("failed to read thumbnail: {error}")))?;
    let mut headers = HeaderMap::new();
    headers.insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static(content_type_for_path(&thumbnail_path)),
    );
    headers.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    Ok((headers, Body::from(bytes)).into_response())
}

async fn select_primary_thumbnail(
    State(state): State<ApiState>,
    AxumPath((asset_id, thumbnail_id)): AxumPath<(String, String)>,
) -> Result<(StatusCode, Json<OperationResponse>), ApiError> {
    let database = open_database_for_state(&state)?;
    let result = select_primary_thumbnail_internal(&database, &asset_id, &thumbnail_id)?;
    Ok((StatusCode::OK, Json(result)))
}

async fn toggle_thumbnail_pin(
    State(state): State<ApiState>,
    AxumPath((asset_id, thumbnail_id)): AxumPath<(String, String)>,
) -> Result<(StatusCode, Json<OperationResponse>), ApiError> {
    let database = open_database_for_state(&state)?;
    let result = toggle_thumbnail_pin_internal(&database, &asset_id, &thumbnail_id)?;
    Ok((StatusCode::OK, Json(result)))
}

async fn regenerate_non_primary_thumbnails(
    State(state): State<ApiState>,
    AxumPath(asset_id): AxumPath<String>,
) -> Result<(StatusCode, Json<OperationResponse>), ApiError> {
    let database = open_database_for_state(&state)?;
    let _ = find_asset(&database, &asset_id)?;
    if !state.desktop_worker_executable.exists() {
        return Err(ApiError::internal(format!(
            "desktop worker executable was not found at {}",
            state.desktop_worker_executable.display()
        )));
    }

    let executable = state.desktop_worker_executable.clone();
    let app_data_dir = current_app_data_dir(&state);
    let asset_id_for_worker = asset_id.clone();

    tokio::task::spawn_blocking(move || {
        let output = Command::new(&executable)
            .args([
                "--worker-mode",
                "regenerate-thumbnails",
                "--app-data-dir",
                &app_data_dir.to_string_lossy(),
                "--asset-id",
                &asset_id_for_worker,
            ])
            .output()
            .map_err(|error| format!("failed to start regenerate-thumbnails worker: {error}"))?;
        if output.status.success() {
            Ok(())
        } else {
            let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
            let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
            let detail = if !stderr.is_empty() { stderr } else { stdout };
            Err(format!(
                "thumbnail regeneration worker exited with {}{}",
                output.status,
                if detail.is_empty() {
                    String::new()
                } else {
                    format!(": {detail}")
                }
            ))
        }
    })
    .await
    .map_err(|error| ApiError::internal(format!("thumbnail regeneration task failed: {error}")))?
    .map_err(ApiError::internal)?;

    Ok((
        StatusCode::OK,
        Json(OperationResponse {
            accepted: true,
            message: format!("Regenerated non-primary thumbnails for {asset_id}"),
        }),
    ))
}

async fn generate_thumbnail_at_current(
    State(state): State<ApiState>,
    AxumPath(asset_id): AxumPath<String>,
    Json(input): Json<GenerateThumbnailAtRequest>,
) -> Result<(StatusCode, Json<OperationResponse>), ApiError> {
    let database = open_database_for_state(&state)?;
    let _ = find_asset(&database, &asset_id)?;
    if !state.desktop_worker_executable.exists() {
        return Err(ApiError::internal(format!(
            "desktop worker executable was not found at {}",
            state.desktop_worker_executable.display()
        )));
    }

    let executable = state.desktop_worker_executable.clone();
    let app_data_dir = current_app_data_dir(&state);
    let asset_id_for_worker = asset_id.clone();
    let time_seconds = input.time_seconds;

    tokio::task::spawn_blocking(move || {
        let output = Command::new(&executable)
            .args([
                "--worker-mode",
                "thumbnail-at",
                "--app-data-dir",
                &app_data_dir.to_string_lossy(),
                "--asset-id",
                &asset_id_for_worker,
                "--time-seconds",
                &time_seconds.to_string(),
            ])
            .output()
            .map_err(|error| format!("failed to start thumbnail-at worker: {error}"))?;
        if output.status.success() {
            Ok(())
        } else {
            let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
            let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
            let detail = if !stderr.is_empty() { stderr } else { stdout };
            Err(format!(
                "thumbnail-at worker exited with {}{}",
                output.status,
                if detail.is_empty() {
                    String::new()
                } else {
                    format!(": {detail}")
                }
            ))
        }
    })
    .await
    .map_err(|error| ApiError::internal(format!("thumbnail-at task failed: {error}")))?
    .map_err(ApiError::internal)?;

    Ok((
        StatusCode::OK,
        Json(OperationResponse {
            accepted: true,
            message: format!("Generated thumbnail at {}s for {asset_id}", time_seconds),
        }),
    ))
}

async fn update_asset_rating(
    State(state): State<ApiState>,
    AxumPath(asset_id): AxumPath<String>,
    Json(input): Json<UpdateRatingRequest>,
) -> Result<(StatusCode, Json<OperationResponse>), ApiError> {
    let database = open_database_for_state(&state)?;
    let result = update_asset_rating_internal(&database, &asset_id, input.rating)?;
    Ok((StatusCode::OK, Json(result)))
}

async fn update_asset_tags_bulk(
    State(state): State<ApiState>,
    Json(input): Json<BulkTagUpdateRequest>,
) -> Result<(StatusCode, Json<OperationResponse>), ApiError> {
    let database = open_database_for_state(&state)?;
    let mut tags = input
        .tags
        .into_iter()
        .map(|tag| tag.trim().to_string())
        .filter(|tag| !tag.is_empty())
        .collect::<Vec<_>>();
    tags.sort();
    tags.dedup();
    if tags.is_empty() {
        return Err(ApiError::bad_request("at least one tag is required"));
    }
    if input.asset_ids.is_empty() {
        return Err(ApiError::bad_request("at least one asset is required"));
    }

    let mut updated = 0usize;
    for asset_id in input.asset_ids {
        let mut asset = find_asset(&database, &asset_id)?;
        let original_len = asset.tags.len();
        for tag in &tags {
            if !asset.tags.iter().any(|existing| existing.eq_ignore_ascii_case(tag)) {
                asset.tags.push(tag.clone());
            }
        }
        asset.tags.sort();
        asset.tags.dedup();
        if asset.tags.len() != original_len {
            database
                .upsert_asset(&asset)
                .map_err(|error| ApiError::internal(format!("failed to save bulk tags: {error}")))?;
        }
        updated += 1;
    }

    Ok((
        StatusCode::OK,
        Json(OperationResponse {
            accepted: true,
            message: format!("Added {} tag(s) to {} asset(s)", tags.len(), updated),
        }),
    ))
}

async fn apply_review_decision(
    State(state): State<ApiState>,
    AxumPath(asset_id): AxumPath<String>,
    Json(input): Json<ApplyReviewDecisionRequest>,
) -> Result<(StatusCode, Json<OperationResponse>), ApiError> {
    let database = open_database_for_state(&state)?;
    let result = apply_review_decision_internal(&database, &asset_id, input)?;
    Ok((StatusCode::OK, Json(result)))
}

async fn defer_review_asset(
    State(state): State<ApiState>,
    AxumPath(asset_id): AxumPath<String>,
) -> Result<(StatusCode, Json<OperationResponse>), ApiError> {
    let database = open_database_for_state(&state)?;
    let result = defer_review_asset_internal(&database, &asset_id)?;
    Ok((StatusCode::OK, Json(result)))
}

async fn start_scan_job(
    State(state): State<ApiState>,
) -> Result<(StatusCode, Json<OperationResponse>), ApiError> {
    if state.scan_active.swap(true, Ordering::SeqCst) {
        return Err(ApiError::conflict("scan worker is already starting"));
    }

    let database = open_database_for_state(&state)?;
    recover_stale_scan_sessions(&database)
        .map_err(|error| ApiError::internal(format!("failed to recover stale scan sessions: {error}")))?;
    let watch_folders = database
        .list_watch_folders()
        .map_err(|error| ApiError::internal(format!("failed to load watch folders: {error}")))?;
    if watch_folders.is_empty() {
        state.scan_active.store(false, Ordering::SeqCst);
        return Err(ApiError::bad_request("no watch folders are configured"));
    }
    if matches!(
        database
            .latest_scan_session()
            .map_err(|error| ApiError::internal(format!("failed to load latest scan session: {error}")))?,
        Some(session) if session.status == ScanSessionStatus::Running
    ) {
        state.scan_active.store(false, Ordering::SeqCst);
        return Err(ApiError::conflict("scan session is already running"));
    }

    spawn_worker(&state, "scan", Arc::clone(&state.scan_active))?;
    Ok((
        StatusCode::ACCEPTED,
        Json(OperationResponse {
            accepted: true,
            message: "Started scan worker".into(),
        }),
    ))
}

async fn start_media_job(
    State(state): State<ApiState>,
) -> Result<(StatusCode, Json<OperationResponse>), ApiError> {
    if state.media_active.swap(true, Ordering::SeqCst) {
        return Err(ApiError::conflict("media worker is already starting"));
    }

    let database = open_database_for_state(&state)?;
    recover_stale_media_jobs(&database)
        .map_err(|error| ApiError::internal(format!("failed to recover stale media jobs: {error}")))?;
    let pending_jobs = database
        .list_pending_media_enrichment_jobs()
        .map_err(|error| ApiError::internal(format!("failed to load media jobs: {error}")))?;
    if pending_jobs.is_empty() {
        state.media_active.store(false, Ordering::SeqCst);
        return Err(ApiError::bad_request("no queued media jobs"));
    }
    if pending_jobs
        .iter()
        .any(|job| job.status == MediaEnrichmentJobStatus::Running)
    {
        state.media_active.store(false, Ordering::SeqCst);
        return Err(ApiError::conflict("media enrichment is already running"));
    }

    spawn_worker(&state, "media", Arc::clone(&state.media_active))?;
    Ok((
        StatusCode::ACCEPTED,
        Json(OperationResponse {
            accepted: true,
            message: "Started media worker".into(),
        }),
    ))
}

async fn start_organization_job(
    State(state): State<ApiState>,
) -> Result<(StatusCode, Json<OperationResponse>), ApiError> {
    if state.organization_active.swap(true, Ordering::SeqCst) {
        return Err(ApiError::conflict("organization worker is already starting"));
    }

    let database = open_database_for_state(&state)?;
    recover_stale_organization_jobs(&database)
        .map_err(|error| ApiError::internal(format!("failed to recover stale organization jobs: {error}")))?;
    let pending_jobs = database
        .list_pending_jobs()
        .map_err(|error| ApiError::internal(format!("failed to load organization jobs: {error}")))?;
    if pending_jobs.is_empty() {
        state.organization_active.store(false, Ordering::SeqCst);
        return Err(ApiError::bad_request("no queued organization jobs"));
    }
    if pending_jobs
        .iter()
        .any(|job| job.status == OrganizationJobStatus::Running)
    {
        state.organization_active.store(false, Ordering::SeqCst);
        return Err(ApiError::conflict("organization queue is already running"));
    }

    spawn_worker(&state, "organization", Arc::clone(&state.organization_active))?;
    Ok((
        StatusCode::ACCEPTED,
        Json(OperationResponse {
            accepted: true,
            message: "Started organization worker".into(),
        }),
    ))
}

async fn retry_failed_organization_jobs(
    State(state): State<ApiState>,
) -> Result<(StatusCode, Json<OperationResponse>), ApiError> {
    let database = open_database_for_state(&state)?;
    let retried = retry_failed_organization_jobs_internal(&database, None)?;
    Ok((
        StatusCode::OK,
        Json(OperationResponse {
            accepted: true,
            message: format!("Queued {retried} failed sorting job(s) for retry"),
        }),
    ))
}

async fn retry_organization_job(
    State(state): State<ApiState>,
    AxumPath(job_id): AxumPath<String>,
) -> Result<(StatusCode, Json<OperationResponse>), ApiError> {
    let database = open_database_for_state(&state)?;
    let retried = retry_failed_organization_jobs_internal(&database, Some(job_id.as_str()))?;
    Ok((
        StatusCode::OK,
        Json(OperationResponse {
            accepted: true,
            message: format!("Queued {retried} sorting job(s) for retry"),
        }),
    ))
}

async fn retry_failed_media_jobs(
    State(state): State<ApiState>,
) -> Result<(StatusCode, Json<OperationResponse>), ApiError> {
    let database = open_database_for_state(&state)?;
    let retried = retry_failed_media_jobs_internal(&database, None)?;
    Ok((
        StatusCode::OK,
        Json(OperationResponse {
            accepted: true,
            message: format!("Queued {retried} failed media job(s) for retry"),
        }),
    ))
}

async fn retry_media_job(
    State(state): State<ApiState>,
    AxumPath(job_id): AxumPath<String>,
) -> Result<(StatusCode, Json<OperationResponse>), ApiError> {
    let database = open_database_for_state(&state)?;
    let retried = retry_failed_media_jobs_internal(&database, Some(job_id.as_str()))?;
    Ok((
        StatusCode::OK,
        Json(OperationResponse {
            accepted: true,
            message: format!("Queued {retried} media job(s) for retry"),
        }),
    ))
}

fn spawn_worker(
    state: &ApiState,
    mode: &'static str,
    active_flag: Arc<AtomicBool>,
) -> Result<(), ApiError> {
    if !state.desktop_worker_executable.exists() {
        active_flag.store(false, Ordering::SeqCst);
        return Err(ApiError::internal(format!(
            "desktop worker executable was not found at {}",
            state.desktop_worker_executable.display()
        )));
    }

    let app_data_dir = current_app_data_dir(state);
    let mut child = Command::new(&state.desktop_worker_executable)
        .args([
            "--worker-mode",
            mode,
            "--app-data-dir",
            &app_data_dir.to_string_lossy(),
        ])
        .spawn()
        .map_err(|error| ApiError::internal(format!("failed to start {mode} worker: {error}")))?;

    tokio::spawn(async move {
        let _ = child.wait();
        active_flag.store(false, Ordering::SeqCst);
    });

    Ok(())
}

fn find_asset(database: &SqliteDatabase, asset_id: &str) -> Result<VideoAsset, ApiError> {
    let asset = database
        .get_asset(&VideoAssetId(asset_id.into()))
        .map_err(|error| ApiError::internal(format!("failed to load asset {asset_id}: {error}")))?
        .ok_or_else(|| ApiError::bad_request(format!("asset not found: {asset_id}")))?;
    if asset.deleted_at_epoch_ms.is_some() {
        return Err(ApiError::bad_request(format!("asset was deleted: {asset_id}")));
    }
    Ok(asset)
}

fn delete_asset_internal(database: &SqliteDatabase, asset_id: &str) -> Result<OperationResponse, ApiError> {
    let asset_key = VideoAssetId(asset_id.into());
    let existing = database
        .get_asset(&asset_key)
        .map_err(|error| ApiError::internal(format!("failed to load asset {asset_id}: {error}")))?;
    let Some(asset) = existing else {
        return Err(ApiError::bad_request(format!("asset not found: {asset_id}")));
    };
    if asset.deleted_at_epoch_ms.is_some() {
        return Ok(OperationResponse {
            accepted: true,
            message: "Asset was already deleted".into(),
        });
    }

    let deleted = database
        .soft_delete_asset(&asset_key)
        .map_err(|error| ApiError::internal(format!("failed to delete asset {asset_id}: {error}")))?;
    if !deleted {
        return Err(ApiError::internal(format!(
            "asset {asset_id} could not be deleted because it changed during the request"
        )));
    }

    Ok(OperationResponse {
        accepted: true,
        message: "Asset deleted".into(),
    })
}

fn find_preset(database: &SqliteDatabase, preset_id: &str) -> Result<OrganizationPreset, ApiError> {
    database
        .list_presets()
        .map_err(|error| ApiError::internal(format!("failed to load presets: {error}")))?
        .into_iter()
        .find(|preset| preset.id.0 == preset_id)
        .ok_or_else(|| ApiError::bad_request(format!("preset not found: {preset_id}")))
}

fn find_storage_root(
    database: &SqliteDatabase,
    storage_root_id: &str,
) -> Result<ghiaccio_core::domain::StorageRoot, ApiError> {
    database
        .list_storage_roots()
        .map_err(|error| ApiError::internal(format!("failed to load storage roots: {error}")))?
        .into_iter()
        .find(|root| root.id.0 == storage_root_id)
        .ok_or_else(|| ApiError::bad_request(format!("storage root not found: {storage_root_id}")))
}

fn select_primary_thumbnail_internal(
    database: &SqliteDatabase,
    asset_id: &str,
    thumbnail_id: &str,
) -> Result<OperationResponse, ApiError> {
    let mut asset = find_asset(database, asset_id)?;
    let mut thumbnails = database
        .list_thumbnails_for_asset(&asset.id)
        .map_err(|error| ApiError::internal(format!("failed to load thumbnails: {error}")))?;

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
        return Err(ApiError::bad_request(format!("thumbnail not found: {thumbnail_id}")));
    };

    database
        .replace_thumbnails(&asset.id, &thumbnails)
        .map_err(|error| ApiError::internal(format!("failed to update thumbnails: {error}")))?;
    asset.primary_thumbnail_id = Some(selected_path);
    asset.thumbnail_status = ghiaccio_core::domain::ThumbnailStatus::Ready;
    database
        .upsert_asset(&asset)
        .map_err(|error| ApiError::internal(format!("failed to update asset primary thumbnail: {error}")))?;

    Ok(OperationResponse {
        accepted: true,
        message: "Updated primary thumbnail".into(),
    })
}

fn toggle_thumbnail_pin_internal(
    database: &SqliteDatabase,
    asset_id: &str,
    thumbnail_id: &str,
) -> Result<OperationResponse, ApiError> {
    let asset = find_asset(database, asset_id)?;
    let mut thumbnails = database
        .list_thumbnails_for_asset(&asset.id)
        .map_err(|error| ApiError::internal(format!("failed to load thumbnails: {error}")))?;

    let target = thumbnails
        .iter_mut()
        .find(|thumbnail| thumbnail.id == thumbnail_id)
        .ok_or_else(|| ApiError::bad_request(format!("thumbnail not found: {thumbnail_id}")))?;

    if target.kind == ThumbnailKind::Primary {
        return Err(ApiError::bad_request("primary thumbnail cannot be pinned"));
    }

    target.pinned = !target.pinned;
    let pinned = target.pinned;

    database
        .replace_thumbnails(&asset.id, &thumbnails)
        .map_err(|error| ApiError::internal(format!("failed to save thumbnail pins: {error}")))?;

    Ok(OperationResponse {
        accepted: true,
        message: if pinned {
            "Pinned thumbnail".into()
        } else {
            "Unpinned thumbnail".into()
        },
    })
}

fn update_asset_rating_internal(
    database: &SqliteDatabase,
    asset_id: &str,
    rating: Option<u8>,
) -> Result<OperationResponse, ApiError> {
    if rating.is_some_and(|value| !(1..=5).contains(&value)) {
        return Err(ApiError::bad_request("rating must be between 1 and 5"));
    }

    let mut asset = find_asset(database, asset_id)?;
    asset.rating = rating;
    database
        .upsert_asset(&asset)
        .map_err(|error| ApiError::internal(format!("failed to update asset rating: {error}")))?;

    Ok(OperationResponse {
        accepted: true,
        message: match rating {
            Some(value) => format!("Updated rating to {value}"),
            None => "Cleared rating".into(),
        },
    })
}

fn queue_jobs_for_asset(
    database: &SqliteDatabase,
    asset_id: &str,
    preset_id: &str,
) -> Result<usize, ApiError> {
    let mut asset = find_asset(database, asset_id)?;
    let preset = find_preset(database, preset_id)?;
    let instances = database
        .list_instances_for_asset(&asset.id)
        .map_err(|error| ApiError::internal(format!("failed to load asset instances: {error}")))?;
    let source_instance = instances
        .iter()
        .find(|instance| instance.kind == AssetInstanceKind::Primary)
        .or_else(|| instances.first())
        .cloned()
        .ok_or_else(|| ApiError::bad_request(format!("no source instance found for asset: {asset_id}")))?;

    let requested_at = now_epoch_ms();
    let target_root = find_storage_root(database, &preset.target_storage_root_id.0)?;
    let primary_job = plan_organization(
        &asset,
        &source_instance,
        &preset,
        target_root.root_path.clone(),
        requested_at,
    )
    .map_err(|error| ApiError::internal(format!("failed to plan organization job: {error}")))?;

    database
        .enqueue_job(&primary_job)
        .map_err(|error| ApiError::internal(format!("failed to enqueue organization job: {error}")))?;
    database
        .record_history_event(
            &asset.id,
            "job_queued",
            Some(&json!({ "jobId": primary_job.id.0, "presetId": preset.id.0 }).to_string()),
        )
        .map_err(|error| ApiError::internal(format!("failed to record asset history: {error}")))?;

    let mut enqueued = 1;

    if preset.favorite_copy_enabled {
        if let Some(favorite_root_id) = &preset.favorite_target_storage_root_id {
            let favorite_root = find_storage_root(database, &favorite_root_id.0)?;
            let relative_path = plan_destination_relative_path(&asset, &source_instance, &preset)
                .map_err(|error| ApiError::internal(format!("failed to build favorite relative path: {error}")))?;
            let favorite_job = OrganizationJob {
                id: OrganizationJobId(format!("job-{}-favorite", requested_at)),
                asset_id: asset.id.clone(),
                preset_id: Some(preset.id.clone()),
                status: OrganizationJobStatus::Queued,
                action: ghiaccio_core::domain::OrganizationActionKind::Copy,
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
                .map_err(|error| ApiError::internal(format!("failed to enqueue favorite copy job: {error}")))?;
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
        .map_err(|error| ApiError::internal(format!("failed to update asset after queueing: {error}")))?;

    Ok(enqueued)
}

fn apply_review_decision_internal(
    database: &SqliteDatabase,
    asset_id: &str,
    input: ApplyReviewDecisionRequest,
) -> Result<OperationResponse, ApiError> {
    if let Some(primary_thumbnail_id) = input.primary_thumbnail_id.as_deref() {
        select_primary_thumbnail_internal(database, asset_id, primary_thumbnail_id)?;
    }

    let mut asset = find_asset(database, asset_id)?;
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
        .map_err(|error| ApiError::internal(format!("failed to update asset tags before queueing: {error}")))?;

    let queued = queue_jobs_for_asset(database, asset_id, &input.preset_id)?;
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
        .map_err(|error| ApiError::internal(format!("failed to record review history: {error}")))?;

    Ok(OperationResponse {
        accepted: true,
        message: format!("Queued {queued} job(s) from review mode"),
    })
}

fn defer_review_asset_internal(
    database: &SqliteDatabase,
    asset_id: &str,
) -> Result<OperationResponse, ApiError> {
    let mut asset = find_asset(database, asset_id)?;
    asset.review_status = ReviewStatus::Deferred;
    database
        .upsert_asset(&asset)
        .map_err(|error| ApiError::internal(format!("failed to defer asset review: {error}")))?;
    database
        .record_history_event(
            &asset.id,
            "review_deferred",
            Some(&json!({ "assetId": asset_id }).to_string()),
        )
        .map_err(|error| ApiError::internal(format!("failed to record deferred review history: {error}")))?;

    Ok(OperationResponse {
        accepted: true,
        message: "Deferred review item".into(),
    })
}

fn retry_failed_organization_jobs_internal(
    database: &SqliteDatabase,
    job_id: Option<&str>,
) -> Result<usize, ApiError> {
    let mut jobs = database
        .list_all_jobs()
        .map_err(|error| ApiError::internal(format!("failed to load organization jobs: {error}")))?;
    let mut retried = 0usize;
    let now = now_epoch_ms();

    for job in &mut jobs {
        if job.status != OrganizationJobStatus::Failed {
            continue;
        }
        if let Some(target_job_id) = job_id {
            if job.id.0 != target_job_id {
                continue;
            }
        }
        job.status = OrganizationJobStatus::Queued;
        job.requested_at_epoch_ms = now + retried as u64;
        job.completed_at_epoch_ms = None;
        job.error_message = None;
        database
            .enqueue_job(job)
            .map_err(|error| ApiError::internal(format!("failed to queue organization retry: {error}")))?;
        retried += 1;
    }

    if retried == 0 {
        return Err(ApiError::bad_request("no failed sorting jobs matched for retry"));
    }
    Ok(retried)
}

fn retry_failed_media_jobs_internal(
    database: &SqliteDatabase,
    job_id: Option<&str>,
) -> Result<usize, ApiError> {
    let mut jobs = database
        .list_all_media_enrichment_jobs()
        .map_err(|error| ApiError::internal(format!("failed to load media jobs: {error}")))?;
    let mut retried = 0usize;
    let now = now_epoch_ms();

    for job in &mut jobs {
        if job.status != MediaEnrichmentJobStatus::Failed {
            continue;
        }
        if let Some(target_job_id) = job_id {
            if job.id.0 != target_job_id {
                continue;
            }
        }
        job.status = MediaEnrichmentJobStatus::Queued;
        job.requested_at_epoch_ms = now + retried as u64;
        job.started_at_epoch_ms = None;
        job.completed_at_epoch_ms = None;
        job.error_message = None;
        database
            .upsert_media_enrichment_job(job)
            .map_err(|error| ApiError::internal(format!("failed to queue media retry: {error}")))?;
        retried += 1;
    }

    if retried == 0 {
        return Err(ApiError::bad_request("no failed media jobs matched for retry"));
    }
    Ok(retried)
}

struct AssetSummaryView {
    title: String,
    series_name: Option<String>,
    path: String,
    video_url: Option<String>,
    primary_thumbnail_url: Option<String>,
    source_name: Option<String>,
    duplicate_count: usize,
    duplicate_paths: Vec<String>,
    rating: Option<u8>,
    file_size_bytes: Option<u64>,
    imported_at: String,
    duration: String,
    resolution: String,
    review_status: String,
    metadata_status: String,
    thumbnail_status: String,
    media_health_status: String,
    media_available: bool,
    media_error: Option<String>,
}

fn versioned_primary_thumbnail_url(
    database: &SqliteDatabase,
    asset_id: &VideoAssetId,
    primary_thumbnail_id: Option<&str>,
) -> Result<Option<String>, ApiError> {
    let Some(primary_thumbnail_id) = primary_thumbnail_id else {
        return Ok(None);
    };
    let thumbnails = database
        .list_thumbnails_for_asset(asset_id)
        .map_err(|error| ApiError::internal(format!("failed to load thumbnails for {}: {error}", asset_id.0)))?;
    let version = thumbnails
        .iter()
        .find(|thumbnail| thumbnail.id == primary_thumbnail_id)
        .map(|thumbnail| thumbnail.generated_at_epoch_ms)
        .unwrap_or(0);
    Ok(Some(format!(
        "/api/v1/assets/{}/primary-thumbnail?v={version}",
        asset_id.0
    )))
}

fn build_asset_detail(
    database: &SqliteDatabase,
    asset: &VideoAsset,
    instances: &[AssetInstance],
    storage_roots: &[ghiaccio_core::domain::StorageRoot],
) -> Result<AssetSummaryView, ApiError> {
    let asset_id = asset.id.0.clone();
    let preferred_instance = preferred_instance(instances);
    let title = preferred_instance
        .and_then(|instance| {
            instance
                .path
                .file_name()
                .and_then(|value| value.to_str())
                .map(ToOwned::to_owned)
        })
        .unwrap_or_else(|| asset.id.0.clone());
    let series_name = infer_series_name(&title);
    let path = preferred_instance
        .map(|instance| instance.path.to_string_lossy().to_string())
        .unwrap_or_default();
    let source_name = preferred_instance.and_then(|instance| {
        storage_roots
            .iter()
            .find(|root| root.id == instance.storage_root_id)
            .map(|root| root.name.clone())
    });
    let media_path = choose_asset_media_path(instances);
    let media_error = media_path
        .as_ref()
        .and_then(|path| std::fs::metadata(path).err())
        .map(|error| describe_media_access_error(&error));
    let media_available = media_error.is_none() && media_path.is_some();
    let duplicate_count = duplicate_count_for_instances(database, &asset.id, instances)?;
    let duplicate_paths = duplicate_paths_for_instances(database, &asset.id, instances)?;
    let asset_key = VideoAssetId(asset_id.clone());

    Ok(AssetSummaryView {
        title,
        series_name,
        path,
        video_url: preferred_instance.map(|_| format!("/api/v1/assets/{asset_id}/video")),
        primary_thumbnail_url: versioned_primary_thumbnail_url(
            database,
            &asset_key,
            asset.primary_thumbnail_id.as_deref(),
        )?,
        source_name,
        duplicate_count,
        duplicate_paths,
        rating: asset.rating,
        file_size_bytes: preferred_instance.map(|instance| instance.file_size_bytes),
        imported_at: format_epoch_ms(Some(asset.imported_at_epoch_ms)).unwrap_or_else(|| "-".into()),
        duration: format_duration(&asset.metadata),
        resolution: format_resolution(&asset.metadata),
        review_status: format!("{:?}", asset.review_status),
        metadata_status: format!("{:?}", asset.metadata_status),
        thumbnail_status: format!("{:?}", asset.thumbnail_status),
        media_health_status: format!("{:?}", asset.media_health_status),
        media_available,
        media_error,
    })
}

#[derive(Clone, Copy)]
enum AssetListScope {
    Inbox,
    ReviewQueue,
}

struct AssetListSqlRow {
    id: String,
    path: Option<String>,
    duration: String,
    source_name: Option<String>,
    duplicate_count: usize,
    rating: Option<u8>,
    imported_at_epoch_ms: u64,
    review_status: String,
    metadata_status: String,
    thumbnail_status: String,
    media_health_status: String,
    primary_thumbnail_id: Option<String>,
}

fn seeded_random_order_key(asset_id: &str, imported_at_epoch_ms: u64, seed: u64) -> u64 {
    let mut hash = seed
        .wrapping_mul(0x9E37_79B9_7F4A_7C15)
        .wrapping_add(imported_at_epoch_ms.rotate_left(17));
    for byte in asset_id.as_bytes() {
        hash ^= u64::from(*byte).wrapping_add(0x9E37_79B9);
        hash = hash.rotate_left(13).wrapping_mul(0xBF58_476D_1CE4_E5B9);
    }
    hash ^ imported_at_epoch_ms.wrapping_mul(0x94D0_49BB_1331_11EB)
}

fn query_asset_list_rows(
    database: &SqliteDatabase,
    scope: AssetListScope,
    limit: usize,
    offset: usize,
    query: &ListQuery,
    search: Option<&str>,
) -> Result<(usize, Vec<AssetListItemResponse>), ApiError> {
    let mut where_clauses = vec!["a.area = ?1".to_string(), "a.deleted_at_epoch_ms IS NULL".to_string()];
    let mut params: Vec<String> = vec!["Inbox".to_string()];

    if matches!(scope, AssetListScope::ReviewQueue) {
        where_clauses.push("a.review_status = ?2".to_string());
        where_clauses.push("a.media_health_status = ?3".to_string());
        params.push("New".to_string());
        params.push("Healthy".to_string());
    }

    if let Some(search) = search.map(str::trim).filter(|value| !value.is_empty()) {
        let search_start = params.len() + 1;
        if let Some(prefix_term) = search.strip_prefix('^').map(str::trim).filter(|value| !value.is_empty()) {
            where_clauses.push(format!(
                "EXISTS (
                    SELECT 1
                    FROM asset_instances ai_search
                    WHERE ai_search.asset_id = a.id
                      AND (
                        LOWER(COALESCE(ai_search.path, '')) LIKE ?{search_start}
                        OR LOWER(COALESCE(ai_search.path, '')) LIKE ?{}
                      )
                )",
                search_start + 1
            ));
            params.push(format!("%\\{}%", prefix_term.to_ascii_lowercase()));
            params.push(format!("%/{}%", prefix_term.to_ascii_lowercase()));
        } else {
            let placeholder = format!("%{}%", search.to_ascii_lowercase());
            where_clauses.push(format!(
                "(LOWER(COALESCE(pi.path, '')) LIKE ?{search_start} OR LOWER(COALESCE(sr.name, '')) LIKE ?{} )",
                search_start + 1
            ));
            params.push(placeholder.clone());
            params.push(placeholder);
        }
    }

    if let Some(source_name) = query.source_name.as_deref().map(str::trim).filter(|value| !value.is_empty()) {
        let next_index = params.len() + 1;
        where_clauses.push(format!("LOWER(COALESCE(sr.name, '')) = ?{next_index}"));
        params.push(source_name.to_ascii_lowercase());
    }

    if let Some(review_status) = query.review_status.as_deref().map(str::trim).filter(|value| !value.is_empty()) {
        let next_index = params.len() + 1;
        where_clauses.push(format!("a.review_status = ?{next_index}"));
        params.push(review_status.to_string());
    }

    if let Some(metadata_status) = query
        .metadata_status
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
    {
        let next_index = params.len() + 1;
        where_clauses.push(format!("a.metadata_status = ?{next_index}"));
        params.push(metadata_status.to_string());
    }

    if let Some(thumbnail_status) = query
        .thumbnail_status
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
    {
        let next_index = params.len() + 1;
        where_clauses.push(format!("a.thumbnail_status = ?{next_index}"));
        params.push(thumbnail_status.to_string());
    }

    if let Some(media_health_status) = query
        .media_health_status
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
    {
        let next_index = params.len() + 1;
        where_clauses.push(format!("a.media_health_status = ?{next_index}"));
        params.push(media_health_status.to_string());
    }

    if let Some(tag) = query.tag.as_deref().map(str::trim).filter(|value| !value.is_empty()) {
        let next_index = params.len() + 1;
        where_clauses.push(format!(
            "EXISTS (SELECT 1 FROM asset_tags at WHERE at.asset_id = a.id AND LOWER(at.tag) = ?{next_index})"
        ));
        params.push(tag.to_ascii_lowercase());
    }

    let where_sql = where_clauses.join(" AND ");
    let use_seeded_random = matches!(query.sort.as_deref(), Some("random")) && query.random_seed.is_some();
    let order_sql = match query.sort.as_deref() {
        Some("importedAtAsc") => "a.imported_at_epoch_ms ASC, a.id ASC",
        Some("random") => "a.id ASC",
        Some("ratingDesc") => "COALESCE(a.rating, 0) DESC, a.imported_at_epoch_ms DESC, a.id DESC",
        Some("ratingAsc") => "COALESCE(a.rating, 0) ASC, a.imported_at_epoch_ms DESC, a.id DESC",
        Some("fileSizeDesc") => "COALESCE(pi.file_size_bytes, 0) DESC, a.imported_at_epoch_ms DESC, a.id DESC",
        Some("fileSizeAsc") => "COALESCE(pi.file_size_bytes, 0) ASC, a.imported_at_epoch_ms DESC, a.id DESC",
        Some("titleAsc") => "LOWER(COALESCE(pi.path, '')) ASC, a.id ASC",
        Some("titleDesc") => "LOWER(COALESCE(pi.path, '')) DESC, a.id DESC",
        _ => "a.imported_at_epoch_ms DESC, a.id DESC",
    };
    let preferred_instance_cte = "
        WITH preferred_instances AS (
            SELECT * FROM (
                SELECT
                    ai.asset_id,
                    ai.path,
                    ai.storage_root_id,
                    ai.file_size_bytes,
                    ai.content_signature,
                    ROW_NUMBER() OVER (
                        PARTITION BY ai.asset_id
                        ORDER BY CASE WHEN ai.status = 'Present' THEN 0 ELSE 1 END, ai.created_at_epoch_ms ASC
                    ) AS row_rank
                FROM asset_instances ai
            )
            WHERE row_rank = 1
        ),
        duplicate_signatures AS (
            SELECT
                ai.content_signature,
                COUNT(DISTINCT ai.asset_id) AS duplicate_count
            FROM asset_instances ai
            WHERE ai.content_signature IS NOT NULL
              AND ai.status = 'Present'
            GROUP BY ai.content_signature
        )
    ";

    let count_sql = format!(
        "{preferred_instance_cte}
        SELECT COUNT(*)
        FROM assets a
        LEFT JOIN preferred_instances pi ON pi.asset_id = a.id
        LEFT JOIN storage_roots sr ON sr.id = pi.storage_root_id
        WHERE {where_sql}"
    );
    let total: usize = database
        .connection()
        .query_row(&count_sql, params_from_iter(params.iter()), |row| row.get(0))
        .map_err(|error| ApiError::internal(format!("failed to count asset rows: {error}")))?;

    let page_sql = format!(
        "{preferred_instance_cte}
        SELECT
            a.id,
            pi.path,
            CASE
                WHEN a.metadata_json IS NULL OR a.metadata_json = '' THEN '--:--'
                ELSE
                    printf(
                        '%02d:%02d:%02d',
                        CAST(json_extract(a.metadata_json, '$.duration_ms') / 1000 / 3600 AS INTEGER),
                        CAST((json_extract(a.metadata_json, '$.duration_ms') / 1000 % 3600) / 60 AS INTEGER),
                        CAST(json_extract(a.metadata_json, '$.duration_ms') / 1000 % 60 AS INTEGER)
                    )
            END AS duration,
            sr.name AS source_name,
            COALESCE(ds.duplicate_count, 1) AS duplicate_count,
            a.rating,
            a.imported_at_epoch_ms,
            a.review_status,
            a.metadata_status,
            a.thumbnail_status,
            a.media_health_status,
            a.primary_thumbnail_id
        FROM assets a
        LEFT JOIN preferred_instances pi ON pi.asset_id = a.id
        LEFT JOIN storage_roots sr ON sr.id = pi.storage_root_id
        LEFT JOIN duplicate_signatures ds ON ds.content_signature = pi.content_signature
        WHERE {where_sql}
        ORDER BY {order_sql}"
    );

    let mut statement = database
        .connection()
        .prepare(&page_sql)
        .map_err(|error| ApiError::internal(format!("failed to prepare asset list query: {error}")))?;
    let rows = statement
        .query_map(params_from_iter(params.iter()), |row| {
            Ok(AssetListSqlRow {
                id: row.get("id")?,
                path: row.get("path")?,
                duration: row.get("duration")?,
                source_name: row.get("source_name")?,
                duplicate_count: row.get("duplicate_count")?,
                rating: row.get("rating")?,
                imported_at_epoch_ms: row.get("imported_at_epoch_ms")?,
                review_status: row.get("review_status")?,
                metadata_status: row.get("metadata_status")?,
                thumbnail_status: row.get("thumbnail_status")?,
                media_health_status: row.get("media_health_status")?,
                primary_thumbnail_id: row.get("primary_thumbnail_id")?,
            })
        })
        .map_err(|error| ApiError::internal(format!("failed to query asset list rows: {error}")))?;

    let rows = rows
        .collect::<rusqlite::Result<Vec<_>>>()
        .map_err(|error| ApiError::internal(format!("failed to map asset list rows: {error}")))?;
    let rows = if let Some(seed) = query.random_seed.filter(|_| use_seeded_random) {
        let mut rows = rows;
        rows.sort_by(|left, right| {
            seeded_random_order_key(&left.id, left.imported_at_epoch_ms, seed)
                .cmp(&seeded_random_order_key(&right.id, right.imported_at_epoch_ms, seed))
                .then_with(|| left.id.cmp(&right.id))
        });
        rows
    } else {
        rows
    };
    let rows = rows
        .into_iter()
        .skip(offset.min(total))
        .take(limit)
        .collect::<Vec<_>>();
    let tag_map = load_tags_for_asset_ids(
        database,
        &rows.iter().map(|row| row.id.as_str()).collect::<Vec<_>>(),
    )?;
    let assets = rows
        .into_iter()
        .map(|row| asset_list_item_from_sql_row(database, row, &tag_map))
        .collect::<Result<Vec<_>, _>>()?;

    Ok((total, assets))
}

fn asset_list_item_from_sql_row(
    database: &SqliteDatabase,
    row: AssetListSqlRow,
    tag_map: &std::collections::HashMap<String, Vec<String>>,
) -> Result<AssetListItemResponse, ApiError> {
    let title = row
        .path
        .as_deref()
        .and_then(|path| Path::new(path).file_name())
        .and_then(|value| value.to_str())
        .map(ToOwned::to_owned)
        .unwrap_or_else(|| row.id.clone());
    let series_name = infer_series_name(&title);
    let path = row.path.unwrap_or_default();
    let asset_id = row.id;
    let preview_thumbnail_urls = database
        .list_thumbnails_for_asset(&VideoAssetId(asset_id.clone()))
        .map_err(|error| ApiError::internal(format!("failed to load preview thumbnails for {asset_id}: {error}")))?
        .into_iter()
        .take(6)
        .map(|thumbnail| format!("/api/v1/assets/{asset_id}/thumbnails/{}", thumbnail.id))
        .collect::<Vec<_>>();

    Ok(AssetListItemResponse {
        id: asset_id.clone(),
        title,
        series_name,
        path,
        duration: row.duration,
        primary_thumbnail_url: versioned_primary_thumbnail_url(
            database,
            &VideoAssetId(asset_id.clone()),
            row.primary_thumbnail_id.as_deref(),
        )?,
        preview_thumbnail_urls,
        source_name: row.source_name,
        duplicate_count: row.duplicate_count.saturating_sub(1),
        rating: row.rating,
        tags: tag_map.get(&asset_id).cloned().unwrap_or_default(),
        imported_at: format_epoch_ms(Some(row.imported_at_epoch_ms)).unwrap_or_else(|| "-".into()),
        review_status: row.review_status,
        metadata_status: row.metadata_status,
        thumbnail_status: row.thumbnail_status,
        media_health_status: row.media_health_status,
    })
}

fn infer_series_name(title: &str) -> Option<String> {
    let stem = title.rsplit_once('.').map(|(value, _)| value).unwrap_or(title).trim();
    if stem.is_empty() {
        return None;
    }
    let mut candidate = stem.replace('_', " ").trim().to_string();
    while matches!(candidate.chars().last(), Some(')' | ']' | '}')) {
        let open_index = candidate
            .rfind('(')
            .into_iter()
            .chain(candidate.rfind('['))
            .chain(candidate.rfind('{'))
            .max();
        if let Some(open_index) = open_index {
            if candidate[open_index..].chars().any(|ch| ch.is_ascii_digit()) {
                candidate.truncate(open_index);
                candidate = candidate.trim().to_string();
                continue;
            }
        }
        break;
    }
    for separator in [" #", " ep", " EP", " part ", " Part ", " 第"] {
        if let Some(index) = candidate.find(separator) {
            candidate.truncate(index);
            candidate = candidate.trim().to_string();
        }
    }
    while candidate
        .chars()
        .last()
        .is_some_and(|ch| ch.is_ascii_digit() || matches!(ch, '-' | '_' | ' '))
    {
        candidate.pop();
        candidate = candidate.trim_end().to_string();
    }
    if candidate.len() < 4 || candidate.eq_ignore_ascii_case(stem) && !candidate.contains(' ') {
        return None;
    }
    Some(candidate)
}

fn duplicate_count_for_instances(
    database: &SqliteDatabase,
    asset_id: &VideoAssetId,
    instances: &[AssetInstance],
) -> Result<usize, ApiError> {
    let Some(signature) = preferred_instance(instances).and_then(|instance| instance.content_signature.as_deref()) else {
        return Ok(0);
    };
    let total: usize = database
        .connection()
        .query_row(
            "SELECT COUNT(DISTINCT asset_id) FROM asset_instances WHERE content_signature = ?1 AND status = 'Present'",
            [signature],
            |row| row.get(0),
        )
        .map_err(|error| ApiError::internal(format!("failed to count duplicate assets for {}: {error}", asset_id.0)))?;
    Ok(total.saturating_sub(1))
}

fn duplicate_paths_for_instances(
    database: &SqliteDatabase,
    asset_id: &VideoAssetId,
    instances: &[AssetInstance],
) -> Result<Vec<String>, ApiError> {
    let Some(signature) = preferred_instance(instances).and_then(|instance| instance.content_signature.as_deref()) else {
        return Ok(Vec::new());
    };

    let mut statement = database
        .connection()
        .prepare(
            "SELECT DISTINCT path
             FROM asset_instances
             WHERE content_signature = ?1
               AND status = 'Present'
               AND asset_id <> ?2
             ORDER BY path ASC",
        )
        .map_err(|error| {
            ApiError::internal(format!(
                "failed to prepare duplicate paths query for {}: {error}",
                asset_id.0
            ))
        })?;

    let rows = statement
        .query_map([signature, asset_id.0.as_str()], |row| row.get::<_, String>(0))
        .map_err(|error| {
            ApiError::internal(format!(
                "failed to query duplicate paths for {}: {error}",
                asset_id.0
            ))
        })?;

    rows.collect::<rusqlite::Result<Vec<_>>>().map_err(|error| {
        ApiError::internal(format!(
            "failed to map duplicate paths for {}: {error}",
            asset_id.0
        ))
    })
}

fn load_tags_for_asset_ids(
    database: &SqliteDatabase,
    asset_ids: &[&str],
) -> Result<std::collections::HashMap<String, Vec<String>>, ApiError> {
    let mut tags_by_asset = std::collections::HashMap::<String, Vec<String>>::new();
    if asset_ids.is_empty() {
        return Ok(tags_by_asset);
    }

    let placeholders = (0..asset_ids.len())
        .map(|index| format!("?{}", index + 1))
        .collect::<Vec<_>>()
        .join(", ");
    let sql =
        format!("SELECT asset_id, tag FROM asset_tags WHERE asset_id IN ({placeholders}) ORDER BY asset_id, tag");
    let mut statement = database
        .connection()
        .prepare(&sql)
        .map_err(|error| ApiError::internal(format!("failed to prepare asset tag query: {error}")))?;
    let rows = statement
        .query_map(params_from_iter(asset_ids.iter()), |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
        })
        .map_err(|error| ApiError::internal(format!("failed to query asset tags: {error}")))?;
    for row in rows {
        let (asset_id, tag) =
            row.map_err(|error| ApiError::internal(format!("failed to map asset tags: {error}")))?;
        tags_by_asset.entry(asset_id).or_default().push(tag);
    }
    Ok(tags_by_asset)
}

fn preferred_instance(instances: &[AssetInstance]) -> Option<&AssetInstance> {
    instances
        .iter()
        .find(|instance| matches!(instance.status, AssetInstanceStatus::Present))
        .or_else(|| instances.first())
}

fn thumbnail_source_label(source: ThumbnailSource) -> &'static str {
    match source {
        ThumbnailSource::Auto => "Auto",
        ThumbnailSource::UserSelected => "UserSelected",
    }
}

fn content_type_for_path(path: &Path) -> &'static str {
    match path
        .extension()
        .and_then(|value| value.to_str())
        .map(|value| value.to_ascii_lowercase())
        .as_deref()
    {
        Some("jpg" | "jpeg") => "image/jpeg",
        Some("png") => "image/png",
        Some("webp") => "image/webp",
        Some("gif") => "image/gif",
        Some("mp4" | "m4v" | "mp4v") => "video/mp4",
        Some("webm") => "video/webm",
        Some("mov" | "qt") => "video/quicktime",
        Some("mkv") => "video/x-matroska",
        Some("avi") => "video/x-msvideo",
        Some("wmv" | "asf") => "video/x-ms-wmv",
        Some("flv") => "video/x-flv",
        Some("mpeg" | "mpg" | "mpe" | "m1v" | "m2v" | "mpv" | "mpv2" | "ts" | "mts" | "m2ts") => "video/mpeg",
        _ => "application/octet-stream",
    }
}

fn slugify(value: &str) -> String {
    let mut slug = String::with_capacity(value.len());
    let mut previous_was_dash = false;
    for ch in value.chars() {
        let lowered = ch.to_ascii_lowercase();
        if lowered.is_ascii_alphanumeric() {
            slug.push(lowered);
            previous_was_dash = false;
            continue;
        }
        if !previous_was_dash {
            slug.push('-');
            previous_was_dash = true;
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

fn collect_directory_tree(
    root_path: &Path,
    current_path: &Path,
    depth: usize,
    max_depth: usize,
) -> Vec<FolderTreeNodeResponse> {
    let entries = match std::fs::read_dir(current_path) {
        Ok(entries) => entries,
        Err(_) => return Vec::new(),
    };

    let mut nodes = entries
        .filter_map(Result::ok)
        .filter_map(|entry| {
            let path = entry.path();
            let metadata = entry.metadata().ok()?;
            if !metadata.is_dir() {
                return None;
            }
            let name = entry.file_name().to_string_lossy().to_string();
            let relative_path = path
                .strip_prefix(root_path)
                .ok()
                .map(|value| value.to_string_lossy().replace('\\', "/"))
                .unwrap_or_default();
            let children = if depth < max_depth {
                collect_directory_tree(root_path, &path, depth + 1, max_depth)
            } else {
                Vec::new()
            };
            let has_children = !children.is_empty()
                || std::fs::read_dir(&path)
                    .ok()
                    .map(|inner| inner.filter_map(Result::ok).any(|child| child.path().is_dir()))
                    .unwrap_or(false);
            Some(FolderTreeNodeResponse {
                name,
                full_path: path.to_string_lossy().to_string(),
                relative_path,
                has_children,
                children,
            })
        })
        .collect::<Vec<_>>();
    nodes.sort_by(|left, right| left.relative_path.cmp(&right.relative_path));
    nodes
}

fn parse_storage_type(value: &str) -> Result<StorageType, ApiError> {
    match value {
        "Local" => Ok(StorageType::Local),
        "External" => Ok(StorageType::External),
        "Network" => Ok(StorageType::Network),
        other => Err(ApiError::bad_request(format!("unsupported storage type: {other}"))),
    }
}

fn parse_storage_role(value: &str) -> Result<StorageRole, ApiError> {
    match value {
        "InboxSource" => Ok(StorageRole::InboxSource),
        "Library" => Ok(StorageRole::Library),
        "FavoritesBackup" => Ok(StorageRole::FavoritesBackup),
        "Archive" => Ok(StorageRole::Archive),
        other => Err(ApiError::bad_request(format!("unsupported storage role: {other}"))),
    }
}

fn parse_storage_availability(value: &str) -> Result<StorageAvailability, ApiError> {
    match value {
        "Online" => Ok(StorageAvailability::Online),
        "Offline" => Ok(StorageAvailability::Offline),
        "Unknown" => Ok(StorageAvailability::Unknown),
        other => Err(ApiError::bad_request(format!("unsupported storage availability: {other}"))),
    }
}

fn parse_action(value: &str) -> Result<OrganizationActionKind, ApiError> {
    match value {
        "Move" => Ok(OrganizationActionKind::Move),
        "Copy" => Ok(OrganizationActionKind::Copy),
        other => Err(ApiError::bad_request(format!("unsupported action: {other}"))),
    }
}

fn choose_asset_media_path(instances: &[AssetInstance]) -> Option<PathBuf> {
    instances
        .iter()
        .find(|instance| matches!(instance.status, AssetInstanceStatus::Present))
        .or_else(|| instances.first())
        .map(|instance| instance.path.clone())
}

fn describe_media_access_error(error: &std::io::Error) -> String {
    match error.kind() {
        std::io::ErrorKind::NotFound => "File unavailable".into(),
        std::io::ErrorKind::PermissionDenied => "Access denied while reading media file".into(),
        _ => format!("Media file is unavailable: {error}"),
    }
}

fn api_error_for_media_access(action: &str, error: &std::io::Error) -> ApiError {
    let status = match error.kind() {
        std::io::ErrorKind::NotFound => StatusCode::NOT_FOUND,
        std::io::ErrorKind::PermissionDenied => StatusCode::FORBIDDEN,
        _ => StatusCode::SERVICE_UNAVAILABLE,
    };
    ApiError {
        status,
        message: format!("failed to {action}: {}", describe_media_access_error(error)),
    }
}

fn parse_byte_range(value: &str, file_len: u64) -> Option<(u64, u64)> {
    if file_len == 0 {
        return None;
    }
    let value = value.strip_prefix("bytes=")?;
    let (start_raw, end_raw) = value.split_once('-')?;

    if start_raw.is_empty() {
        let suffix_len = end_raw.parse::<u64>().ok()?;
        if suffix_len == 0 {
            return None;
        }
        let clamped = suffix_len.min(file_len);
        return Some((file_len - clamped, file_len - 1));
    }

    let start = start_raw.parse::<u64>().ok()?;
    if start >= file_len {
        return None;
    }
    let end = if end_raw.is_empty() {
        file_len - 1
    } else {
        end_raw.parse::<u64>().ok()?.min(file_len - 1)
    };
    if start > end {
        return None;
    }
    Some((start, end))
}

fn format_duration(metadata: &Option<VideoMetadata>) -> String {
    let duration_ms = metadata.as_ref().and_then(|value| value.duration_ms);
    let Some(duration_ms) = duration_ms else {
        return "Unknown".into();
    };
    let total_seconds = duration_ms / 1000;
    let hours = total_seconds / 3600;
    let minutes = (total_seconds % 3600) / 60;
    let seconds = total_seconds % 60;
    format!("{hours:02}:{minutes:02}:{seconds:02}")
}

fn format_resolution(metadata: &Option<VideoMetadata>) -> String {
    metadata
        .as_ref()
        .and_then(|metadata| metadata.width.zip(metadata.height))
        .map(|(width, height)| format!("{width}x{height}"))
        .unwrap_or_else(|| "Unknown".into())
}

fn format_epoch_ms(value: Option<u64>) -> Option<String> {
    value.and_then(|epoch_ms| {
        Local
            .timestamp_millis_opt(epoch_ms as i64)
            .single()
            .map(|dt| dt.format("%Y-%m-%d %H:%M:%S").to_string())
    })
}

#[allow(dead_code)]
fn now_epoch_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|value| value.as_millis() as u64)
        .unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::{
        hash_profile_passcode, prepare_profiles, profile_app_data_dir, profile_summary,
        profiles_metadata_path, verify_profile_passcode,
    };
    use std::fs;
    use std::path::PathBuf;

    fn unique_temp_dir(name: &str) -> PathBuf {
        let root = std::env::temp_dir().join(format!("ghiaccio-api-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        root
    }

    #[test]
    fn prepare_profiles_creates_default_profile_metadata() {
        let root = unique_temp_dir("profiles-default");
        fs::create_dir_all(&root).unwrap();

        let profiles = prepare_profiles(&root).unwrap();
        assert_eq!(profiles.current_profile_id, "default");
        assert!(profiles.profiles.iter().any(|profile| profile.id == "default"));
        assert!(profiles_metadata_path(&root).exists());
        assert!(profile_app_data_dir(&root, "default").exists());

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn prepare_profiles_migrates_legacy_database_into_default_profile() {
        let root = unique_temp_dir("profiles-migrate");
        fs::create_dir_all(&root).unwrap();
        fs::write(root.join("ghiaccio-vault.sqlite3"), b"legacy-db").unwrap();

        let profiles = prepare_profiles(&root).unwrap();
        assert_eq!(profiles.current_profile_id, "default");
        assert!(!root.join("ghiaccio-vault.sqlite3").exists());
        assert_eq!(
            fs::read(profile_app_data_dir(&root, "default").join("ghiaccio-vault.sqlite3")).unwrap(),
            b"legacy-db"
        );

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn profile_passcode_hash_round_trip_verifies() {
        let hash = hash_profile_passcode("1234").unwrap();
        assert!(verify_profile_passcode(&hash, "1234"));
        assert!(!verify_profile_passcode(&hash, "9999"));
    }

    #[test]
    fn profile_summary_marks_unlock_required_when_hash_exists() {
        let root = unique_temp_dir("profiles-summary");
        fs::create_dir_all(&root).unwrap();
        let mut profiles = prepare_profiles(&root).unwrap();
        let profile = profiles.profiles.iter_mut().find(|profile| profile.id == "default").unwrap();
        profile.locked = true;
        profile.passcode_hash = Some(hash_profile_passcode("5678").unwrap());

        let summary = profile_summary(&root, profile);
        assert!(summary.locked);
        assert!(summary.unlock_required);

        let _ = fs::remove_dir_all(&root);
    }
}
