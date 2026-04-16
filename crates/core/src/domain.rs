use std::path::PathBuf;

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum AssetArea {
    Inbox,
    Organized,
}

#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub struct VideoAssetId(pub String);

#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub struct AssetInstanceId(pub String);

#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub struct StorageRootId(pub String);

#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub struct WatchFolderId(pub String);

#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub struct OrganizationPresetId(pub String);

#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub struct OrganizationJobId(pub String);

#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub struct ScanSessionId(pub String);

#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub struct MediaEnrichmentJobId(pub String);

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum MetadataStatus {
    Missing,
    Queued,
    Ready,
    Failed,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum ThumbnailStatus {
    Missing,
    Queued,
    Ready,
    Failed,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum OrganizationJobStatus {
    Queued,
    Running,
    Succeeded,
    Failed,
    Cancelled,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum OrganizationActionKind {
    Move,
    Copy,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum ScanSessionStatus {
    Running,
    Completed,
    Cancelled,
    Failed,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum MediaEnrichmentJobKind {
    HydrateAsset,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum MediaEnrichmentJobStatus {
    Queued,
    Running,
    Succeeded,
    Failed,
    Cancelled,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum ReviewStatus {
    New,
    Triaged,
    Deferred,
    Organized,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum StorageType {
    Local,
    External,
    Network,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum StorageRole {
    InboxSource,
    Library,
    FavoritesBackup,
    Archive,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum StorageAvailability {
    Online,
    Offline,
    Unknown,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum ScanMode {
    Watch,
    Scheduled,
    Manual,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum AssetInstanceKind {
    Primary,
    Backup,
    FavoriteCopy,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum AssetInstanceStatus {
    Present,
    Missing,
    Stale,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum RetentionClass {
    Normal,
    Favorite,
    Archive,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum MediaHealthStatus {
    Healthy,
    Unreadable,
    ProbeFailed,
    ThumbnailFailed,
    SuspectedCorrupt,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct VideoMetadata {
    pub duration_ms: Option<u64>,
    pub width: Option<u32>,
    pub height: Option<u32>,
    pub video_codec: Option<String>,
    pub audio_codec: Option<String>,
    pub container_format: Option<String>,
    pub bitrate: Option<u64>,
    pub raw_probe_json: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ThumbnailArtifact {
    pub id: String,
    pub path: PathBuf,
    pub kind: ThumbnailKind,
    pub time_ms: Option<u64>,
    pub source: ThumbnailSource,
    pub pinned: bool,
    pub width: Option<u32>,
    pub height: Option<u32>,
    pub score: Option<u32>,
    pub generated_at_epoch_ms: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub enum ThumbnailKind {
    Primary,
    Scene,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum ThumbnailSource {
    Auto,
    UserSelected,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct StorageRoot {
    pub id: StorageRootId,
    pub name: String,
    pub root_path: PathBuf,
    pub storage_type: StorageType,
    pub role: StorageRole,
    pub availability: StorageAvailability,
    pub writable: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct WatchFolder {
    pub id: WatchFolderId,
    pub storage_root_id: StorageRootId,
    pub path: PathBuf,
    pub area: AssetArea,
    pub scan_mode: ScanMode,
    pub enabled: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AssetInstance {
    pub id: AssetInstanceId,
    pub asset_id: VideoAssetId,
    pub storage_root_id: StorageRootId,
    pub watch_folder_id: Option<WatchFolderId>,
    pub path: PathBuf,
    pub file_size_bytes: u64,
    pub kind: AssetInstanceKind,
    pub status: AssetInstanceStatus,
    pub discovered_at_epoch_ms: u64,
    pub created_at_epoch_ms: u64,
    pub modified_at_epoch_ms: Option<u64>,
    pub content_signature: Option<String>,
    pub last_seen_scan_session_id: Option<ScanSessionId>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct VideoAsset {
    pub id: VideoAssetId,
    pub area: AssetArea,
    pub review_status: ReviewStatus,
    pub retention_class: RetentionClass,
    pub imported_at_epoch_ms: u64,
    pub play_count: u64,
    pub last_played_at_epoch_ms: Option<u64>,
    pub last_reviewed_at_epoch_ms: Option<u64>,
    pub metadata_status: MetadataStatus,
    pub thumbnail_status: ThumbnailStatus,
    pub media_health_status: MediaHealthStatus,
    pub media_health_note: Option<String>,
    pub metadata: Option<VideoMetadata>,
    pub primary_thumbnail_id: Option<String>,
    pub tags: Vec<String>,
    pub rating: Option<u8>,
    pub comment: Option<String>,
    pub deleted_at_epoch_ms: Option<u64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct OrganizationPreset {
    pub id: OrganizationPresetId,
    pub name: String,
    pub target_storage_root_id: StorageRootId,
    pub target_path_template: String,
    pub default_tags: Vec<String>,
    pub naming_pattern: Option<String>,
    pub action: OrganizationActionKind,
    pub favorite_target_storage_root_id: Option<StorageRootId>,
    pub favorite_copy_enabled: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct OrganizationJob {
    pub id: OrganizationJobId,
    pub asset_id: VideoAssetId,
    pub preset_id: Option<OrganizationPresetId>,
    pub status: OrganizationJobStatus,
    pub action: OrganizationActionKind,
    pub source_path: PathBuf,
    pub destination_path: PathBuf,
    pub source_storage_root_id: Option<StorageRootId>,
    pub destination_storage_root_id: Option<StorageRootId>,
    pub requested_at_epoch_ms: u64,
    pub completed_at_epoch_ms: Option<u64>,
    pub error_message: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ScanSession {
    pub id: ScanSessionId,
    pub watch_folder_id: Option<WatchFolderId>,
    pub status: ScanSessionStatus,
    pub started_at_epoch_ms: u64,
    pub completed_at_epoch_ms: Option<u64>,
    pub directories_scanned: u64,
    pub files_scanned: u64,
    pub discovered_assets: u64,
    pub changed_assets: u64,
    pub unchanged_assets: u64,
    pub missing_assets: u64,
    pub enqueued_media_jobs: u64,
    pub error_message: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct MediaEnrichmentJob {
    pub id: MediaEnrichmentJobId,
    pub asset_id: VideoAssetId,
    pub scan_session_id: Option<ScanSessionId>,
    pub kind: MediaEnrichmentJobKind,
    pub status: MediaEnrichmentJobStatus,
    pub priority: i32,
    pub requested_at_epoch_ms: u64,
    pub started_at_epoch_ms: Option<u64>,
    pub completed_at_epoch_ms: Option<u64>,
    pub error_message: Option<String>,
}
