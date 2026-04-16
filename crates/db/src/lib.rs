use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use anyhow::Context;
use ghiaccio_core::domain::{
    AssetArea, AssetInstance, AssetInstanceId, MediaEnrichmentJob, MediaEnrichmentJobId,
    OrganizationJob, OrganizationJobId, OrganizationJobStatus, OrganizationPreset,
    OrganizationPresetId, ScanSession, ScanSessionId, StorageRoot, StorageRootId,
    ThumbnailArtifact, VideoAsset, VideoAssetId, VideoMetadata, WatchFolder, WatchFolderId,
};
use rusqlite::{Connection, OptionalExtension, Row, params};
use serde::de::DeserializeOwned;

const INITIAL_MIGRATION_VERSION: &str = "0001_initial";
const INITIAL_MIGRATION_SQL: &str = include_str!("../migrations/0001_initial.sql");
const APP_SETTINGS_MIGRATION_VERSION: &str = "0002_app_settings";
const APP_SETTINGS_MIGRATION_SQL: &str = include_str!("../migrations/0002_app_settings.sql");
const SCAN_PIPELINE_MIGRATION_VERSION: &str = "0003_scan_pipeline";
const SCAN_PIPELINE_MIGRATION_SQL: &str = include_str!("../migrations/0003_scan_pipeline.sql");
const MEDIA_HEALTH_MIGRATION_VERSION: &str = "0004_media_health";
const MEDIA_HEALTH_MIGRATION_SQL: &str = include_str!("../migrations/0004_media_health.sql");
const THUMBNAIL_PINS_MIGRATION_VERSION: &str = "0005_thumbnail_pins";
const THUMBNAIL_PINS_MIGRATION_SQL: &str = include_str!("../migrations/0005_thumbnail_pins.sql");
const SOFT_DELETE_MIGRATION_VERSION: &str = "0006_soft_delete";
const SOFT_DELETE_MIGRATION_SQL: &str = include_str!("../migrations/0006_soft_delete.sql");
const PLAYBACK_STATS_MIGRATION_VERSION: &str = "0007_playback_stats";

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DatabaseLocation {
    pub path: PathBuf,
}

impl DatabaseLocation {
    pub fn new(path: impl Into<PathBuf>) -> Self {
        Self { path: path.into() }
    }

    pub fn as_path(&self) -> &Path {
        &self.path
    }
}

pub struct SqliteDatabase {
    connection: Connection,
}

impl SqliteDatabase {
    pub fn open(location: &DatabaseLocation) -> anyhow::Result<Self> {
        if let Some(parent) = location.as_path().parent() {
            std::fs::create_dir_all(parent).with_context(|| {
                format!("failed to create database directory {}", parent.display())
            })?;
        }

        let connection = Connection::open(location.as_path()).with_context(|| {
            format!(
                "failed to open sqlite database {}",
                location.as_path().display()
            )
        })?;

        Self::from_connection(connection)
    }

    pub fn open_in_memory() -> anyhow::Result<Self> {
        let connection = Connection::open_in_memory().context("failed to open in-memory sqlite")?;
        Self::from_connection(connection)
    }

    fn from_connection(connection: Connection) -> anyhow::Result<Self> {
        connection
            .pragma_update(None, "foreign_keys", "ON")
            .context("failed to enable foreign keys")?;

        let database = Self { connection };
        database.apply_migrations()?;
        Ok(database)
    }

    pub fn connection(&self) -> &Connection {
        &self.connection
    }

    pub fn apply_migrations(&self) -> anyhow::Result<()> {
        self.apply_migration(INITIAL_MIGRATION_VERSION, INITIAL_MIGRATION_SQL)
            .context("failed to apply initial migration")?;
        self.apply_migration(APP_SETTINGS_MIGRATION_VERSION, APP_SETTINGS_MIGRATION_SQL)
            .context("failed to apply app settings migration")?;
        self.apply_migration(SCAN_PIPELINE_MIGRATION_VERSION, SCAN_PIPELINE_MIGRATION_SQL)
            .context("failed to apply scan pipeline migration")?;
        self.apply_migration(MEDIA_HEALTH_MIGRATION_VERSION, MEDIA_HEALTH_MIGRATION_SQL)
            .context("failed to apply media health migration")?;
        self.apply_migration(THUMBNAIL_PINS_MIGRATION_VERSION, THUMBNAIL_PINS_MIGRATION_SQL)
            .context("failed to apply thumbnail pins migration")?;
        self.apply_migration(SOFT_DELETE_MIGRATION_VERSION, SOFT_DELETE_MIGRATION_SQL)
            .context("failed to apply soft delete migration")?;
        self.apply_playback_stats_migration()
            .context("failed to apply playback stats migration")?;

        Ok(())
    }

    fn apply_migration(&self, version: &str, sql: &str) -> anyhow::Result<()> {
        let migration_table_exists = self
            .connection
            .query_row(
                "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'schema_migrations'",
                [],
                |_| Ok(()),
            )
            .optional()
            .context("failed to check schema migrations table")?
            .is_some();

        if !migration_table_exists && version != INITIAL_MIGRATION_VERSION {
            anyhow::bail!("schema_migrations table is missing before applying migration {version}");
        }

        let already_applied = if migration_table_exists {
            self.connection
                .query_row(
                    "SELECT 1 FROM schema_migrations WHERE version = ?1",
                    [version],
                    |_| Ok(()),
                )
                .optional()
                .context("failed to query schema migration")?
                .is_some()
        } else {
            false
        };

        if already_applied {
            return Ok(());
        }

        self.connection
            .execute_batch(sql)
            .with_context(|| format!("failed to execute migration {version}"))?;
        self.connection
            .execute(
                "INSERT INTO schema_migrations(version, applied_at_epoch_ms) VALUES (?1, ?2)",
                (version, now_epoch_ms()?),
            )
            .with_context(|| format!("failed to record migration {version}"))?;

        Ok(())
    }

    fn apply_playback_stats_migration(&self) -> anyhow::Result<()> {
        if self.has_applied_migration(PLAYBACK_STATS_MIGRATION_VERSION)? {
            return Ok(());
        }

        if !self.has_column("assets", "play_count")? {
            self.connection
                .execute(
                    "ALTER TABLE assets ADD COLUMN play_count INTEGER NOT NULL DEFAULT 0",
                    [],
                )
                .context("failed to add assets.play_count column")?;
        }

        if !self.has_column("assets", "last_played_at_epoch_ms")? {
            self.connection
                .execute(
                    "ALTER TABLE assets ADD COLUMN last_played_at_epoch_ms INTEGER",
                    [],
                )
                .context("failed to add assets.last_played_at_epoch_ms column")?;
        }

        self.connection
            .execute(
                "CREATE INDEX IF NOT EXISTS idx_assets_last_played_at_epoch_ms ON assets(last_played_at_epoch_ms)",
                [],
            )
            .context("failed to create playback stats index")?;

        self.record_migration(PLAYBACK_STATS_MIGRATION_VERSION)
    }

    fn has_applied_migration(&self, version: &str) -> anyhow::Result<bool> {
        let migration_table_exists = self
            .connection
            .query_row(
                "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'schema_migrations'",
                [],
                |_| Ok(()),
            )
            .optional()
            .context("failed to check schema migrations table")?
            .is_some();

        if !migration_table_exists {
            return Ok(false);
        }

        self.connection
            .query_row(
                "SELECT 1 FROM schema_migrations WHERE version = ?1",
                [version],
                |_| Ok(()),
            )
            .optional()
            .context("failed to query schema migration")
            .map(|value| value.is_some())
    }

    fn has_column(&self, table: &str, column: &str) -> anyhow::Result<bool> {
        let pragma = format!("PRAGMA table_info({table})");
        let mut statement = self
            .connection
            .prepare(&pragma)
            .with_context(|| format!("failed to inspect schema for table {table}"))?;
        let mut rows = statement
            .query([])
            .with_context(|| format!("failed to query schema for table {table}"))?;

        while let Some(row) = rows.next().context("failed to read table info row")? {
            let existing_column: String = row.get("name").context("failed to read column name")?;
            if existing_column == column {
                return Ok(true);
            }
        }

        Ok(false)
    }

    fn record_migration(&self, version: &str) -> anyhow::Result<()> {
        self.connection
            .execute(
                "INSERT INTO schema_migrations(version, applied_at_epoch_ms) VALUES (?1, ?2)",
                (version, now_epoch_ms()?),
            )
            .with_context(|| format!("failed to record migration {version}"))?;

        Ok(())
    }

    fn load_tags_for_asset(&self, id: &VideoAssetId) -> anyhow::Result<Vec<String>> {
        let mut statement = self
            .connection
            .prepare("SELECT tag FROM asset_tags WHERE asset_id = ?1 ORDER BY tag")
            .context("failed to prepare asset tag query")?;

        let rows = statement
            .query_map([id.0.clone()], |row| row.get::<_, String>(0))
            .context("failed to query asset tags")?;

        rows.collect::<rusqlite::Result<Vec<_>>>()
            .context("failed to collect asset tags")
    }
}

fn now_epoch_ms() -> anyhow::Result<u64> {
    Ok(SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .context("system clock is before unix epoch")?
        .as_millis() as u64)
}

fn enum_to_text<T: serde::Serialize>(value: &T) -> anyhow::Result<String> {
    let json = serde_json::to_value(value).context("failed to serialize enum")?;
    json.as_str()
        .map(ToOwned::to_owned)
        .context("enum did not serialize to a string")
}

fn text_to_enum<T: DeserializeOwned>(value: String) -> anyhow::Result<T> {
    serde_json::from_value(serde_json::Value::String(value)).context("failed to deserialize enum")
}

fn decode_metadata(value: Option<String>) -> anyhow::Result<Option<VideoMetadata>> {
    value
        .map(|json| serde_json::from_str(&json).context("failed to decode metadata json"))
        .transpose()
}

fn encode_metadata(value: &Option<VideoMetadata>) -> anyhow::Result<Option<String>> {
    value
        .as_ref()
        .map(|metadata| serde_json::to_string(metadata).context("failed to encode metadata json"))
        .transpose()
}

fn encode_tags(tags: &[String]) -> anyhow::Result<String> {
    serde_json::to_string(tags).context("failed to encode tags as json")
}

fn decode_tags(value: String) -> anyhow::Result<Vec<String>> {
    serde_json::from_str(&value).context("failed to decode tag json")
}

fn to_sql_err(error: anyhow::Error) -> rusqlite::Error {
    rusqlite::Error::FromSqlConversionFailure(
        0,
        rusqlite::types::Type::Text,
        Box::new(std::io::Error::new(
            std::io::ErrorKind::InvalidData,
            error.to_string(),
        )),
    )
}

fn row_to_storage_root(row: &Row<'_>) -> rusqlite::Result<StorageRoot> {
    Ok(StorageRoot {
        id: StorageRootId(row.get("id")?),
        name: row.get("name")?,
        root_path: PathBuf::from(row.get::<_, String>("root_path")?),
        storage_type: text_to_enum(row.get("storage_type")?).map_err(to_sql_err)?,
        role: text_to_enum(row.get("role")?).map_err(to_sql_err)?,
        availability: text_to_enum(row.get("availability")?).map_err(to_sql_err)?,
        writable: row.get::<_, i64>("writable")? != 0,
    })
}

fn row_to_watch_folder(row: &Row<'_>) -> rusqlite::Result<WatchFolder> {
    Ok(WatchFolder {
        id: WatchFolderId(row.get("id")?),
        storage_root_id: StorageRootId(row.get("storage_root_id")?),
        path: PathBuf::from(row.get::<_, String>("path")?),
        area: text_to_enum(row.get("area")?).map_err(to_sql_err)?,
        scan_mode: text_to_enum(row.get("scan_mode")?).map_err(to_sql_err)?,
        enabled: row.get::<_, i64>("enabled")? != 0,
    })
}

fn row_to_asset(row: &Row<'_>, tags: Vec<String>) -> rusqlite::Result<VideoAsset> {
    Ok(VideoAsset {
        id: VideoAssetId(row.get("id")?),
        area: text_to_enum(row.get("area")?).map_err(to_sql_err)?,
        review_status: text_to_enum(row.get("review_status")?).map_err(to_sql_err)?,
        retention_class: text_to_enum(row.get("retention_class")?).map_err(to_sql_err)?,
        imported_at_epoch_ms: row.get("imported_at_epoch_ms")?,
        play_count: row.get("play_count")?,
        last_played_at_epoch_ms: row.get("last_played_at_epoch_ms")?,
        last_reviewed_at_epoch_ms: row.get("last_reviewed_at_epoch_ms")?,
        metadata_status: text_to_enum(row.get("metadata_status")?).map_err(to_sql_err)?,
        thumbnail_status: text_to_enum(row.get("thumbnail_status")?).map_err(to_sql_err)?,
        media_health_status: text_to_enum(row.get("media_health_status")?).map_err(to_sql_err)?,
        media_health_note: row.get("media_health_note")?,
        metadata: decode_metadata(row.get("metadata_json")?).map_err(to_sql_err)?,
        primary_thumbnail_id: row.get("primary_thumbnail_id")?,
        tags,
        rating: row.get("rating")?,
        comment: row.get("comment")?,
        deleted_at_epoch_ms: row.get("deleted_at_epoch_ms")?,
    })
}

pub trait AssetRepository {
    fn upsert_asset(&self, asset: &VideoAsset) -> anyhow::Result<()>;
    fn get_asset(&self, id: &VideoAssetId) -> anyhow::Result<Option<VideoAsset>>;
    fn list_inbox_assets(&self) -> anyhow::Result<Vec<VideoAsset>>;
    fn soft_delete_asset(&self, id: &VideoAssetId) -> anyhow::Result<bool>;
}

pub trait ThumbnailRepository {
    fn replace_thumbnails(
        &self,
        asset_id: &VideoAssetId,
        thumbnails: &[ThumbnailArtifact],
    ) -> anyhow::Result<()>;
    fn upsert_thumbnail(&self, asset_id: &VideoAssetId, thumbnail: &ThumbnailArtifact)
        -> anyhow::Result<()>;
    fn list_thumbnails_for_asset(
        &self,
        asset_id: &VideoAssetId,
    ) -> anyhow::Result<Vec<ThumbnailArtifact>>;
}

pub trait AssetInstanceRepository {
    fn upsert_instance(&self, instance: &AssetInstance) -> anyhow::Result<()>;
    fn list_all_instances(&self) -> anyhow::Result<Vec<AssetInstance>>;
    fn list_instances_for_asset(
        &self,
        asset_id: &VideoAssetId,
    ) -> anyhow::Result<Vec<AssetInstance>>;
}

pub trait ScanSessionRepository {
    fn upsert_scan_session(&self, session: &ScanSession) -> anyhow::Result<()>;
    fn latest_scan_session(&self) -> anyhow::Result<Option<ScanSession>>;
}

pub trait MediaEnrichmentRepository {
    fn upsert_media_enrichment_job(&self, job: &MediaEnrichmentJob) -> anyhow::Result<()>;
    fn list_pending_media_enrichment_jobs(&self) -> anyhow::Result<Vec<MediaEnrichmentJob>>;
    fn list_all_media_enrichment_jobs(&self) -> anyhow::Result<Vec<MediaEnrichmentJob>>;
}

pub trait StorageRepository {
    fn list_storage_roots(&self) -> anyhow::Result<Vec<StorageRoot>>;
    fn list_watch_folders(&self) -> anyhow::Result<Vec<WatchFolder>>;
    fn save_storage_root(&self, storage_root: &StorageRoot) -> anyhow::Result<()>;
    fn save_watch_folder(&self, watch_folder: &WatchFolder) -> anyhow::Result<()>;
    fn delete_storage_root(&self, storage_root_id: &StorageRootId) -> anyhow::Result<()>;
    fn delete_watch_folder(&self, watch_folder_id: &WatchFolderId) -> anyhow::Result<()>;
}

pub trait PresetRepository {
    fn list_presets(&self) -> anyhow::Result<Vec<OrganizationPreset>>;
    fn save_preset(&self, preset: &OrganizationPreset) -> anyhow::Result<()>;
    fn delete_preset(&self, preset_id: &OrganizationPresetId) -> anyhow::Result<()>;
}

pub trait JobRepository {
    fn enqueue_job(&self, job: &OrganizationJob) -> anyhow::Result<()>;
    fn list_pending_jobs(&self) -> anyhow::Result<Vec<OrganizationJob>>;
    fn list_all_jobs(&self) -> anyhow::Result<Vec<OrganizationJob>>;
}

pub trait SettingsRepository {
    fn get_setting(&self, key: &str) -> anyhow::Result<Option<String>>;
    fn upsert_setting(&self, key: &str, value: Option<&str>) -> anyhow::Result<()>;
}

fn row_to_instance(row: &Row<'_>) -> rusqlite::Result<AssetInstance> {
    Ok(AssetInstance {
        id: AssetInstanceId(row.get("id")?),
        asset_id: VideoAssetId(row.get("asset_id")?),
        storage_root_id: StorageRootId(row.get("storage_root_id")?),
        watch_folder_id: row
            .get::<_, Option<String>>("watch_folder_id")?
            .map(WatchFolderId),
        path: PathBuf::from(row.get::<_, String>("path")?),
        file_size_bytes: row.get("file_size_bytes")?,
        kind: text_to_enum(row.get("kind")?).map_err(to_sql_err)?,
        status: text_to_enum(row.get("status")?).map_err(to_sql_err)?,
        discovered_at_epoch_ms: row.get("discovered_at_epoch_ms")?,
        created_at_epoch_ms: row.get("created_at_epoch_ms")?,
        modified_at_epoch_ms: row.get("modified_at_epoch_ms")?,
        content_signature: row.get("content_signature")?,
        last_seen_scan_session_id: row
            .get::<_, Option<String>>("last_seen_scan_session_id")?
            .map(ScanSessionId),
    })
}

fn row_to_scan_session(row: &Row<'_>) -> rusqlite::Result<ScanSession> {
    Ok(ScanSession {
        id: ScanSessionId(row.get("id")?),
        watch_folder_id: row.get::<_, Option<String>>("watch_folder_id")?.map(WatchFolderId),
        status: text_to_enum(row.get("status")?).map_err(to_sql_err)?,
        started_at_epoch_ms: row.get("started_at_epoch_ms")?,
        completed_at_epoch_ms: row.get("completed_at_epoch_ms")?,
        directories_scanned: row.get("directories_scanned")?,
        files_scanned: row.get("files_scanned")?,
        discovered_assets: row.get("discovered_assets")?,
        changed_assets: row.get("changed_assets")?,
        unchanged_assets: row.get("unchanged_assets")?,
        missing_assets: row.get("missing_assets")?,
        enqueued_media_jobs: row.get("enqueued_media_jobs")?,
        error_message: row.get("error_message")?,
    })
}

fn row_to_media_enrichment_job(row: &Row<'_>) -> rusqlite::Result<MediaEnrichmentJob> {
    Ok(MediaEnrichmentJob {
        id: MediaEnrichmentJobId(row.get("id")?),
        asset_id: VideoAssetId(row.get("asset_id")?),
        scan_session_id: row
            .get::<_, Option<String>>("scan_session_id")?
            .map(ScanSessionId),
        kind: text_to_enum(row.get("kind")?).map_err(to_sql_err)?,
        status: text_to_enum(row.get("status")?).map_err(to_sql_err)?,
        priority: row.get("priority")?,
        requested_at_epoch_ms: row.get("requested_at_epoch_ms")?,
        started_at_epoch_ms: row.get("started_at_epoch_ms")?,
        completed_at_epoch_ms: row.get("completed_at_epoch_ms")?,
        error_message: row.get("error_message")?,
    })
}

fn row_to_thumbnail(row: &Row<'_>) -> rusqlite::Result<ThumbnailArtifact> {
    Ok(ThumbnailArtifact {
        id: row.get("id")?,
        path: PathBuf::from(row.get::<_, String>("path")?),
        kind: text_to_enum(row.get("kind")?).map_err(to_sql_err)?,
        time_ms: row.get("time_ms")?,
        source: text_to_enum(row.get("source")?).map_err(to_sql_err)?,
        pinned: row.get::<_, i64>("pinned").unwrap_or(0) != 0,
        width: row.get("width")?,
        height: row.get("height")?,
        score: row.get("score")?,
        generated_at_epoch_ms: row.get("generated_at_epoch_ms")?,
    })
}

fn row_to_preset(row: &Row<'_>) -> rusqlite::Result<OrganizationPreset> {
    Ok(OrganizationPreset {
        id: OrganizationPresetId(row.get("id")?),
        name: row.get("name")?,
        target_storage_root_id: StorageRootId(row.get("target_storage_root_id")?),
        target_path_template: row.get("target_path_template")?,
        default_tags: decode_tags(row.get("default_tags_json")?).map_err(to_sql_err)?,
        naming_pattern: row.get("naming_pattern")?,
        action: text_to_enum(row.get("action")?).map_err(to_sql_err)?,
        favorite_target_storage_root_id: row
            .get::<_, Option<String>>("favorite_target_storage_root_id")?
            .map(StorageRootId),
        favorite_copy_enabled: row.get::<_, i64>("favorite_copy_enabled")? != 0,
    })
}

fn row_to_job(row: &Row<'_>) -> rusqlite::Result<OrganizationJob> {
    Ok(OrganizationJob {
        id: OrganizationJobId(row.get("id")?),
        asset_id: VideoAssetId(row.get("asset_id")?),
        preset_id: row
            .get::<_, Option<String>>("preset_id")?
            .map(OrganizationPresetId),
        status: text_to_enum(row.get("status")?).map_err(to_sql_err)?,
        action: text_to_enum(row.get("action")?).map_err(to_sql_err)?,
        source_path: PathBuf::from(row.get::<_, String>("source_path")?),
        destination_path: PathBuf::from(row.get::<_, String>("destination_path")?),
        source_storage_root_id: row
            .get::<_, Option<String>>("source_storage_root_id")?
            .map(StorageRootId),
        destination_storage_root_id: row
            .get::<_, Option<String>>("destination_storage_root_id")?
            .map(StorageRootId),
        requested_at_epoch_ms: row.get("requested_at_epoch_ms")?,
        completed_at_epoch_ms: row.get("completed_at_epoch_ms")?,
        error_message: row.get("error_message")?,
    })
}

impl StorageRepository for SqliteDatabase {
    fn list_storage_roots(&self) -> anyhow::Result<Vec<StorageRoot>> {
        let mut statement = self
            .connection
            .prepare("SELECT * FROM storage_roots ORDER BY name")
            .context("failed to prepare storage root query")?;

        let rows = statement
            .query_map([], row_to_storage_root)
            .context("failed to query storage roots")?;

        rows.collect::<rusqlite::Result<Vec<_>>>()
            .context("failed to map storage roots")
    }

    fn list_watch_folders(&self) -> anyhow::Result<Vec<WatchFolder>> {
        let mut statement = self
            .connection
            .prepare("SELECT * FROM watch_folders ORDER BY path")
            .context("failed to prepare watch folder query")?;

        let rows = statement
            .query_map([], row_to_watch_folder)
            .context("failed to query watch folders")?;

        rows.collect::<rusqlite::Result<Vec<_>>>()
            .context("failed to map watch folders")
    }

    fn save_storage_root(&self, storage_root: &StorageRoot) -> anyhow::Result<()> {
        let now = now_epoch_ms()?;
        self.connection
            .execute(
                "INSERT INTO storage_roots (
                    id, name, root_path, storage_type, role, availability, writable, created_at_epoch_ms, updated_at_epoch_ms
                 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
                 ON CONFLICT(id) DO UPDATE SET
                    name = excluded.name,
                    root_path = excluded.root_path,
                    storage_type = excluded.storage_type,
                    role = excluded.role,
                    availability = excluded.availability,
                    writable = excluded.writable,
                    updated_at_epoch_ms = excluded.updated_at_epoch_ms",
                params![
                    storage_root.id.0,
                    storage_root.name,
                    storage_root.root_path.to_string_lossy().to_string(),
                    enum_to_text(&storage_root.storage_type)?,
                    enum_to_text(&storage_root.role)?,
                    enum_to_text(&storage_root.availability)?,
                    i64::from(storage_root.writable),
                    now,
                    now,
                ],
            )
            .context("failed to save storage root")?;
        Ok(())
    }

    fn save_watch_folder(&self, watch_folder: &WatchFolder) -> anyhow::Result<()> {
        let now = now_epoch_ms()?;
        self.connection
            .execute(
                "INSERT INTO watch_folders (
                    id, storage_root_id, path, area, scan_mode, enabled, created_at_epoch_ms, updated_at_epoch_ms
                 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
                 ON CONFLICT(id) DO UPDATE SET
                    storage_root_id = excluded.storage_root_id,
                    path = excluded.path,
                    area = excluded.area,
                    scan_mode = excluded.scan_mode,
                    enabled = excluded.enabled,
                    updated_at_epoch_ms = excluded.updated_at_epoch_ms",
                params![
                    watch_folder.id.0,
                    watch_folder.storage_root_id.0,
                    watch_folder.path.to_string_lossy().to_string(),
                    enum_to_text(&watch_folder.area)?,
                    enum_to_text(&watch_folder.scan_mode)?,
                    i64::from(watch_folder.enabled),
                    now,
                    now,
                ],
            )
            .context("failed to save watch folder")?;
        Ok(())
    }

    fn delete_storage_root(&self, storage_root_id: &StorageRootId) -> anyhow::Result<()> {
        self.connection
            .execute(
                "DELETE FROM storage_roots WHERE id = ?1",
                [storage_root_id.0.clone()],
            )
            .context("failed to delete storage root")?;
        Ok(())
    }

    fn delete_watch_folder(&self, watch_folder_id: &WatchFolderId) -> anyhow::Result<()> {
        self.connection
            .execute(
                "DELETE FROM watch_folders WHERE id = ?1",
                [watch_folder_id.0.clone()],
            )
            .context("failed to delete watch folder")?;
        Ok(())
    }
}

impl AssetRepository for SqliteDatabase {
    fn upsert_asset(&self, asset: &VideoAsset) -> anyhow::Result<()> {
        let now = now_epoch_ms()?;
        let tx = self
            .connection
            .unchecked_transaction()
            .context("failed to open asset transaction")?;

        tx.execute(
            "INSERT INTO assets (
                id, area, review_status, retention_class, imported_at_epoch_ms, last_reviewed_at_epoch_ms,
                play_count, last_played_at_epoch_ms,
                metadata_status, thumbnail_status, media_health_status, media_health_note,
                metadata_json, primary_thumbnail_id, rating, comment, created_at_epoch_ms, updated_at_epoch_ms
                , deleted_at_epoch_ms
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19)
             ON CONFLICT(id) DO UPDATE SET
                area = excluded.area,
                review_status = excluded.review_status,
                retention_class = excluded.retention_class,
                imported_at_epoch_ms = excluded.imported_at_epoch_ms,
                last_reviewed_at_epoch_ms = excluded.last_reviewed_at_epoch_ms,
                play_count = excluded.play_count,
                last_played_at_epoch_ms = excluded.last_played_at_epoch_ms,
                metadata_status = excluded.metadata_status,
                thumbnail_status = excluded.thumbnail_status,
                media_health_status = excluded.media_health_status,
                media_health_note = excluded.media_health_note,
                metadata_json = excluded.metadata_json,
                primary_thumbnail_id = excluded.primary_thumbnail_id,
                rating = excluded.rating,
                comment = excluded.comment,
                deleted_at_epoch_ms = excluded.deleted_at_epoch_ms,
                updated_at_epoch_ms = excluded.updated_at_epoch_ms",
            params![
                asset.id.0,
                enum_to_text(&asset.area)?,
                enum_to_text(&asset.review_status)?,
                enum_to_text(&asset.retention_class)?,
                asset.imported_at_epoch_ms,
                asset.last_reviewed_at_epoch_ms,
                asset.play_count,
                asset.last_played_at_epoch_ms,
                enum_to_text(&asset.metadata_status)?,
                enum_to_text(&asset.thumbnail_status)?,
                enum_to_text(&asset.media_health_status)?,
                asset.media_health_note,
                encode_metadata(&asset.metadata)?,
                asset.primary_thumbnail_id,
                asset.rating,
                asset.comment,
                now,
                now,
                asset.deleted_at_epoch_ms,
            ],
        )
        .context("failed to save asset")?;

        tx.execute(
            "DELETE FROM asset_tags WHERE asset_id = ?1",
            [asset.id.0.clone()],
        )
        .context("failed to clear asset tags")?;

        for tag in &asset.tags {
            tx.execute(
                "INSERT INTO asset_tags(asset_id, tag, created_at_epoch_ms) VALUES (?1, ?2, ?3)",
                params![asset.id.0, tag, now],
            )
            .with_context(|| format!("failed to save asset tag {tag}"))?;
        }

        tx.commit().context("failed to commit asset transaction")?;
        Ok(())
    }

    fn get_asset(&self, id: &VideoAssetId) -> anyhow::Result<Option<VideoAsset>> {
        let tags = self.load_tags_for_asset(id)?;

        self.connection
            .query_row(
                "SELECT * FROM assets WHERE id = ?1",
                [id.0.clone()],
                |row| row_to_asset(row, tags.clone()),
            )
            .optional()
            .context("failed to load asset")
    }

    fn list_inbox_assets(&self) -> anyhow::Result<Vec<VideoAsset>> {
        let mut statement = self
            .connection
            .prepare("SELECT * FROM assets WHERE area = ?1 AND deleted_at_epoch_ms IS NULL ORDER BY imported_at_epoch_ms DESC")
            .context("failed to prepare inbox asset query")?;

        let rows = statement
            .query_map([enum_to_text(&AssetArea::Inbox)?], |row| {
                let id = VideoAssetId(row.get("id")?);
                let tags = self.load_tags_for_asset(&id).map_err(to_sql_err)?;
                row_to_asset(row, tags)
            })
            .context("failed to query inbox assets")?;

        rows.collect::<rusqlite::Result<Vec<_>>>()
            .context("failed to map inbox assets")
    }

    fn soft_delete_asset(&self, id: &VideoAssetId) -> anyhow::Result<bool> {
        let now = now_epoch_ms()?;
        let affected = self
            .connection
            .execute(
                "UPDATE assets
                 SET deleted_at_epoch_ms = ?2, updated_at_epoch_ms = ?2
                 WHERE id = ?1 AND deleted_at_epoch_ms IS NULL",
                params![id.0, now],
            )
            .with_context(|| format!("failed to soft delete asset {}", id.0))?;
        Ok(affected > 0)
    }
}

impl ThumbnailRepository for SqliteDatabase {
    fn replace_thumbnails(
        &self,
        asset_id: &VideoAssetId,
        thumbnails: &[ThumbnailArtifact],
    ) -> anyhow::Result<()> {
        let now = now_epoch_ms()?;
        let tx = self
            .connection
            .unchecked_transaction()
            .context("failed to open thumbnail transaction")?;

        tx.execute(
            "DELETE FROM thumbnails WHERE asset_id = ?1",
            [asset_id.0.clone()],
        )
        .context("failed to clear thumbnails")?;

        for thumbnail in thumbnails {
            tx.execute(
                "INSERT INTO thumbnails (
                    id, asset_id, path, kind, time_ms, source, pinned, width, height, score,
                    generated_at_epoch_ms, created_at_epoch_ms
                 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)",
                params![
                    thumbnail.id,
                    asset_id.0,
                    thumbnail.path.to_string_lossy().to_string(),
                    enum_to_text(&thumbnail.kind)?,
                    thumbnail.time_ms,
                    enum_to_text(&thumbnail.source)?,
                    i64::from(thumbnail.pinned),
                    thumbnail.width,
                    thumbnail.height,
                    thumbnail.score,
                    thumbnail.generated_at_epoch_ms,
                    now,
                ],
            )
            .with_context(|| format!("failed to save thumbnail {}", thumbnail.id))?;
        }

        tx.commit().context("failed to commit thumbnail transaction")?;
        Ok(())
    }

    fn upsert_thumbnail(
        &self,
        asset_id: &VideoAssetId,
        thumbnail: &ThumbnailArtifact,
    ) -> anyhow::Result<()> {
        let now = now_epoch_ms()?;
        self.connection
            .execute(
                "INSERT INTO thumbnails (
                    id, asset_id, path, kind, time_ms, source, pinned, width, height, score,
                    generated_at_epoch_ms, created_at_epoch_ms
                 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)
                 ON CONFLICT(id) DO UPDATE SET
                    path = excluded.path,
                    kind = excluded.kind,
                    time_ms = excluded.time_ms,
                    source = excluded.source,
                    pinned = excluded.pinned,
                    width = excluded.width,
                    height = excluded.height,
                    score = excluded.score,
                    generated_at_epoch_ms = excluded.generated_at_epoch_ms",
                params![
                    thumbnail.id,
                    asset_id.0,
                    thumbnail.path.to_string_lossy().to_string(),
                    enum_to_text(&thumbnail.kind)?,
                    thumbnail.time_ms,
                    enum_to_text(&thumbnail.source)?,
                    i64::from(thumbnail.pinned),
                    thumbnail.width,
                    thumbnail.height,
                    thumbnail.score,
                    thumbnail.generated_at_epoch_ms,
                    now,
                ],
            )
            .context("failed to upsert thumbnail")?;
        Ok(())
    }

    fn list_thumbnails_for_asset(
        &self,
        asset_id: &VideoAssetId,
    ) -> anyhow::Result<Vec<ThumbnailArtifact>> {
        let mut statement = self
            .connection
            .prepare(
                "SELECT * FROM thumbnails WHERE asset_id = ?1
                 ORDER BY CASE kind WHEN 'Primary' THEN 0 ELSE 1 END, time_ms ASC, created_at_epoch_ms ASC",
            )
            .context("failed to prepare thumbnail query")?;

        let rows = statement
            .query_map([asset_id.0.clone()], row_to_thumbnail)
            .context("failed to query thumbnails")?;

        rows.collect::<rusqlite::Result<Vec<_>>>()
            .context("failed to map thumbnails")
    }
}

impl AssetInstanceRepository for SqliteDatabase {
    fn upsert_instance(&self, instance: &AssetInstance) -> anyhow::Result<()> {
        let now = now_epoch_ms()?;
        self.connection
            .execute(
                "INSERT INTO asset_instances (
                    id, asset_id, storage_root_id, watch_folder_id, path, file_size_bytes, kind, status,
                    discovered_at_epoch_ms, created_at_epoch_ms, updated_at_epoch_ms,
                    modified_at_epoch_ms, content_signature, last_seen_scan_session_id
                 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)
                 ON CONFLICT(id) DO UPDATE SET
                    asset_id = excluded.asset_id,
                    storage_root_id = excluded.storage_root_id,
                    watch_folder_id = excluded.watch_folder_id,
                    path = excluded.path,
                    file_size_bytes = excluded.file_size_bytes,
                    kind = excluded.kind,
                    status = excluded.status,
                    discovered_at_epoch_ms = excluded.discovered_at_epoch_ms,
                    created_at_epoch_ms = excluded.created_at_epoch_ms,
                    updated_at_epoch_ms = excluded.updated_at_epoch_ms,
                    modified_at_epoch_ms = excluded.modified_at_epoch_ms,
                    content_signature = excluded.content_signature,
                    last_seen_scan_session_id = excluded.last_seen_scan_session_id",
                params![
                    instance.id.0,
                    instance.asset_id.0,
                    instance.storage_root_id.0,
                    instance.watch_folder_id.as_ref().map(|v| v.0.clone()),
                    instance.path.to_string_lossy().to_string(),
                    instance.file_size_bytes,
                    enum_to_text(&instance.kind)?,
                    enum_to_text(&instance.status)?,
                    instance.discovered_at_epoch_ms,
                    instance.created_at_epoch_ms,
                    now,
                    instance.modified_at_epoch_ms,
                    instance.content_signature,
                    instance
                        .last_seen_scan_session_id
                        .as_ref()
                        .map(|v| v.0.clone()),
                ],
            )
            .context("failed to save asset instance")?;
        Ok(())
    }

    fn list_all_instances(&self) -> anyhow::Result<Vec<AssetInstance>> {
        let mut statement = self
            .connection
            .prepare("SELECT * FROM asset_instances ORDER BY created_at_epoch_ms ASC")
            .context("failed to prepare asset instance list query")?;

        let rows = statement
            .query_map([], row_to_instance)
            .context("failed to query asset instances")?;

        rows.collect::<rusqlite::Result<Vec<_>>>()
            .context("failed to map asset instances")
    }

    fn list_instances_for_asset(
        &self,
        asset_id: &VideoAssetId,
    ) -> anyhow::Result<Vec<AssetInstance>> {
        let mut statement = self
            .connection
            .prepare(
                "SELECT * FROM asset_instances WHERE asset_id = ?1 ORDER BY created_at_epoch_ms ASC",
            )
            .context("failed to prepare asset instance query")?;

        let rows = statement
            .query_map([asset_id.0.clone()], row_to_instance)
            .context("failed to query asset instances")?;

        rows.collect::<rusqlite::Result<Vec<_>>>()
            .context("failed to map asset instances")
    }
}

impl ScanSessionRepository for SqliteDatabase {
    fn upsert_scan_session(&self, session: &ScanSession) -> anyhow::Result<()> {
        self.connection
            .execute(
                "INSERT INTO scan_sessions (
                    id, watch_folder_id, status, started_at_epoch_ms, completed_at_epoch_ms,
                    directories_scanned, files_scanned, discovered_assets, changed_assets,
                    unchanged_assets, missing_assets, enqueued_media_jobs, error_message
                 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)
                 ON CONFLICT(id) DO UPDATE SET
                    watch_folder_id = excluded.watch_folder_id,
                    status = excluded.status,
                    started_at_epoch_ms = excluded.started_at_epoch_ms,
                    completed_at_epoch_ms = excluded.completed_at_epoch_ms,
                    directories_scanned = excluded.directories_scanned,
                    files_scanned = excluded.files_scanned,
                    discovered_assets = excluded.discovered_assets,
                    changed_assets = excluded.changed_assets,
                    unchanged_assets = excluded.unchanged_assets,
                    missing_assets = excluded.missing_assets,
                    enqueued_media_jobs = excluded.enqueued_media_jobs,
                    error_message = excluded.error_message",
                params![
                    session.id.0,
                    session.watch_folder_id.as_ref().map(|v| v.0.clone()),
                    enum_to_text(&session.status)?,
                    session.started_at_epoch_ms,
                    session.completed_at_epoch_ms,
                    session.directories_scanned,
                    session.files_scanned,
                    session.discovered_assets,
                    session.changed_assets,
                    session.unchanged_assets,
                    session.missing_assets,
                    session.enqueued_media_jobs,
                    session.error_message,
                ],
            )
            .context("failed to save scan session")?;
        Ok(())
    }

    fn latest_scan_session(&self) -> anyhow::Result<Option<ScanSession>> {
        self.connection
            .query_row(
                "SELECT * FROM scan_sessions ORDER BY started_at_epoch_ms DESC LIMIT 1",
                [],
                row_to_scan_session,
            )
            .optional()
            .context("failed to load latest scan session")
    }
}

impl MediaEnrichmentRepository for SqliteDatabase {
    fn upsert_media_enrichment_job(&self, job: &MediaEnrichmentJob) -> anyhow::Result<()> {
        let now = now_epoch_ms()?;
        self.connection
            .execute(
                "INSERT INTO media_enrichment_jobs (
                    id, asset_id, scan_session_id, kind, status, priority, requested_at_epoch_ms,
                    started_at_epoch_ms, completed_at_epoch_ms, error_message, created_at_epoch_ms, updated_at_epoch_ms
                 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)
                 ON CONFLICT(id) DO UPDATE SET
                    asset_id = excluded.asset_id,
                    scan_session_id = excluded.scan_session_id,
                    kind = excluded.kind,
                    status = excluded.status,
                    priority = excluded.priority,
                    requested_at_epoch_ms = excluded.requested_at_epoch_ms,
                    started_at_epoch_ms = excluded.started_at_epoch_ms,
                    completed_at_epoch_ms = excluded.completed_at_epoch_ms,
                    error_message = excluded.error_message,
                    updated_at_epoch_ms = excluded.updated_at_epoch_ms",
                params![
                    job.id.0,
                    job.asset_id.0,
                    job.scan_session_id.as_ref().map(|v| v.0.clone()),
                    enum_to_text(&job.kind)?,
                    enum_to_text(&job.status)?,
                    job.priority,
                    job.requested_at_epoch_ms,
                    job.started_at_epoch_ms,
                    job.completed_at_epoch_ms,
                    job.error_message,
                    now,
                    now,
                ],
            )
            .context("failed to save media enrichment job")?;
        Ok(())
    }

    fn list_pending_media_enrichment_jobs(&self) -> anyhow::Result<Vec<MediaEnrichmentJob>> {
        let queued = enum_to_text(&ghiaccio_core::domain::MediaEnrichmentJobStatus::Queued)?;
        let running = enum_to_text(&ghiaccio_core::domain::MediaEnrichmentJobStatus::Running)?;
        let mut statement = self
            .connection
            .prepare(
                "SELECT * FROM media_enrichment_jobs
                 WHERE status IN (?1, ?2)
                 ORDER BY priority DESC, requested_at_epoch_ms ASC",
            )
            .context("failed to prepare media enrichment query")?;

        let rows = statement
            .query_map(params![queued, running], row_to_media_enrichment_job)
            .context("failed to query media enrichment jobs")?;

        rows.collect::<rusqlite::Result<Vec<_>>>()
            .context("failed to map media enrichment jobs")
    }

    fn list_all_media_enrichment_jobs(&self) -> anyhow::Result<Vec<MediaEnrichmentJob>> {
        let mut statement = self
            .connection
            .prepare(
                "SELECT * FROM media_enrichment_jobs
                 ORDER BY requested_at_epoch_ms DESC",
            )
            .context("failed to prepare media enrichment history query")?;

        let rows = statement
            .query_map([], row_to_media_enrichment_job)
            .context("failed to query media enrichment history")?;

        rows.collect::<rusqlite::Result<Vec<_>>>()
            .context("failed to map media enrichment history")
    }
}

impl PresetRepository for SqliteDatabase {
    fn list_presets(&self) -> anyhow::Result<Vec<OrganizationPreset>> {
        let mut statement = self
            .connection
            .prepare("SELECT * FROM organization_presets ORDER BY name")
            .context("failed to prepare preset query")?;

        let rows = statement
            .query_map([], row_to_preset)
            .context("failed to query presets")?;

        rows.collect::<rusqlite::Result<Vec<_>>>()
            .context("failed to map presets")
    }

    fn save_preset(&self, preset: &OrganizationPreset) -> anyhow::Result<()> {
        let now = now_epoch_ms()?;
        self.connection
            .execute(
                "INSERT INTO organization_presets (
                    id, name, target_storage_root_id, target_path_template, naming_pattern, action,
                    favorite_target_storage_root_id, favorite_copy_enabled, default_tags_json,
                    created_at_epoch_ms, updated_at_epoch_ms
                 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)
                 ON CONFLICT(id) DO UPDATE SET
                    name = excluded.name,
                    target_storage_root_id = excluded.target_storage_root_id,
                    target_path_template = excluded.target_path_template,
                    naming_pattern = excluded.naming_pattern,
                    action = excluded.action,
                    favorite_target_storage_root_id = excluded.favorite_target_storage_root_id,
                    favorite_copy_enabled = excluded.favorite_copy_enabled,
                    default_tags_json = excluded.default_tags_json,
                    updated_at_epoch_ms = excluded.updated_at_epoch_ms",
                params![
                    preset.id.0,
                    preset.name,
                    preset.target_storage_root_id.0,
                    preset.target_path_template,
                    preset.naming_pattern,
                    enum_to_text(&preset.action)?,
                    preset
                        .favorite_target_storage_root_id
                        .as_ref()
                        .map(|v| v.0.clone()),
                    i64::from(preset.favorite_copy_enabled),
                    encode_tags(&preset.default_tags)?,
                    now,
                    now,
                ],
            )
            .context("failed to save preset")?;
        Ok(())
    }

    fn delete_preset(&self, preset_id: &OrganizationPresetId) -> anyhow::Result<()> {
        self.connection
            .execute(
                "DELETE FROM organization_presets WHERE id = ?1",
                [preset_id.0.clone()],
            )
            .context("failed to delete preset")?;
        Ok(())
    }
}

impl JobRepository for SqliteDatabase {
    fn enqueue_job(&self, job: &OrganizationJob) -> anyhow::Result<()> {
        let now = now_epoch_ms()?;
        self.connection
            .execute(
                "INSERT INTO organization_jobs (
                    id, asset_id, preset_id, status, action, source_path, destination_path,
                    source_storage_root_id, destination_storage_root_id, requested_at_epoch_ms,
                    completed_at_epoch_ms, error_message, created_at_epoch_ms, updated_at_epoch_ms
                 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)
                 ON CONFLICT(id) DO UPDATE SET
                    asset_id = excluded.asset_id,
                    preset_id = excluded.preset_id,
                    status = excluded.status,
                    action = excluded.action,
                    source_path = excluded.source_path,
                    destination_path = excluded.destination_path,
                    source_storage_root_id = excluded.source_storage_root_id,
                    destination_storage_root_id = excluded.destination_storage_root_id,
                    requested_at_epoch_ms = excluded.requested_at_epoch_ms,
                    completed_at_epoch_ms = excluded.completed_at_epoch_ms,
                    error_message = excluded.error_message,
                    updated_at_epoch_ms = excluded.updated_at_epoch_ms",
                params![
                    job.id.0,
                    job.asset_id.0,
                    job.preset_id.as_ref().map(|v| v.0.clone()),
                    enum_to_text(&job.status)?,
                    enum_to_text(&job.action)?,
                    job.source_path.to_string_lossy().to_string(),
                    job.destination_path.to_string_lossy().to_string(),
                    job.source_storage_root_id.as_ref().map(|v| v.0.clone()),
                    job.destination_storage_root_id
                        .as_ref()
                        .map(|v| v.0.clone()),
                    job.requested_at_epoch_ms,
                    job.completed_at_epoch_ms,
                    job.error_message,
                    now,
                    now,
                ],
            )
            .context("failed to save job")?;
        Ok(())
    }

    fn list_pending_jobs(&self) -> anyhow::Result<Vec<OrganizationJob>> {
        let queued = enum_to_text(&OrganizationJobStatus::Queued)?;
        let running = enum_to_text(&OrganizationJobStatus::Running)?;
        let mut statement = self
            .connection
            .prepare(
                "SELECT * FROM organization_jobs WHERE status IN (?1, ?2) ORDER BY requested_at_epoch_ms ASC",
            )
            .context("failed to prepare pending jobs query")?;

        let rows = statement
            .query_map(params![queued, running], row_to_job)
            .context("failed to query pending jobs")?;

        rows.collect::<rusqlite::Result<Vec<_>>>()
            .context("failed to map pending jobs")
    }

    fn list_all_jobs(&self) -> anyhow::Result<Vec<OrganizationJob>> {
        let mut statement = self
            .connection
            .prepare("SELECT * FROM organization_jobs ORDER BY requested_at_epoch_ms DESC")
            .context("failed to prepare job query")?;

        let rows = statement
            .query_map([], row_to_job)
            .context("failed to query jobs")?;

        rows.collect::<rusqlite::Result<Vec<_>>>()
            .context("failed to map jobs")
    }
}

impl SqliteDatabase {
    pub fn record_history_event(
        &self,
        asset_id: &VideoAssetId,
        event_type: &str,
        payload_json: Option<&str>,
    ) -> anyhow::Result<()> {
        self.connection
            .execute(
                "INSERT INTO asset_history(asset_id, event_type, payload_json, created_at_epoch_ms) VALUES (?1, ?2, ?3, ?4)",
                params![asset_id.0, event_type, payload_json, now_epoch_ms()?],
            )
            .context("failed to record asset history event")?;

        Ok(())
    }
}

impl SettingsRepository for SqliteDatabase {
    fn get_setting(&self, key: &str) -> anyhow::Result<Option<String>> {
        self.connection
            .query_row(
                "SELECT value FROM app_settings WHERE key = ?1",
                [key],
                |row| row.get::<_, Option<String>>(0),
            )
            .optional()
            .context("failed to load app setting")
            .map(|value| value.flatten())
    }

    fn upsert_setting(&self, key: &str, value: Option<&str>) -> anyhow::Result<()> {
        self.connection
            .execute(
                "INSERT INTO app_settings(key, value, updated_at_epoch_ms) VALUES (?1, ?2, ?3)
                 ON CONFLICT(key) DO UPDATE SET
                    value = excluded.value,
                    updated_at_epoch_ms = excluded.updated_at_epoch_ms",
                params![key, value, now_epoch_ms()?],
            )
            .context("failed to save app setting")?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use ghiaccio_core::domain::{
        AssetInstanceKind, AssetInstanceStatus, MediaHealthStatus, MetadataStatus, OrganizationActionKind,
        RetentionClass, ReviewStatus, ScanMode, StorageAvailability, StorageRole, StorageType,
        ThumbnailStatus,
    };

    fn sample_storage_root() -> StorageRoot {
        StorageRoot {
            id: StorageRootId("root-inbox".into()),
            name: "Inbox NAS".into(),
            root_path: PathBuf::from(r"\\nas\videos"),
            storage_type: StorageType::Network,
            role: StorageRole::InboxSource,
            availability: StorageAvailability::Online,
            writable: true,
        }
    }

    fn sample_watch_folder() -> WatchFolder {
        WatchFolder {
            id: WatchFolderId("watch-inbox".into()),
            storage_root_id: StorageRootId("root-inbox".into()),
            path: PathBuf::from(r"\\nas\videos\incoming"),
            area: AssetArea::Inbox,
            scan_mode: ScanMode::Scheduled,
            enabled: true,
        }
    }

    fn sample_asset() -> VideoAsset {
        VideoAsset {
            id: VideoAssetId("asset-1".into()),
            area: AssetArea::Inbox,
            review_status: ReviewStatus::New,
            retention_class: RetentionClass::Normal,
            imported_at_epoch_ms: 10,
            play_count: 0,
            last_played_at_epoch_ms: None,
            last_reviewed_at_epoch_ms: None,
            metadata_status: MetadataStatus::Ready,
            thumbnail_status: ThumbnailStatus::Ready,
            media_health_status: MediaHealthStatus::Healthy,
            media_health_note: None,
            metadata: Some(VideoMetadata {
                duration_ms: Some(1200),
                width: Some(1920),
                height: Some(1080),
                video_codec: Some("h264".into()),
                audio_codec: Some("aac".into()),
                container_format: Some("mp4".into()),
                bitrate: Some(1_000_000),
                raw_probe_json: Some("{\"streams\":[]}".into()),
            }),
            primary_thumbnail_id: Some("thumb-1".into()),
            tags: vec!["cat".into(), "favorite".into()],
            rating: Some(4),
            comment: Some("keep".into()),
            deleted_at_epoch_ms: None,
        }
    }

    fn sample_instance() -> AssetInstance {
        AssetInstance {
            id: AssetInstanceId("instance-1".into()),
            asset_id: VideoAssetId("asset-1".into()),
            storage_root_id: StorageRootId("root-inbox".into()),
            watch_folder_id: Some(WatchFolderId("watch-inbox".into())),
            path: PathBuf::from(r"\\nas\videos\incoming\clip.mp4"),
            file_size_bytes: 12_345,
            kind: AssetInstanceKind::Primary,
            status: AssetInstanceStatus::Present,
            discovered_at_epoch_ms: 10,
            created_at_epoch_ms: 10,
            modified_at_epoch_ms: Some(10),
            content_signature: Some("fp1:12345:full:0000000000000000".into()),
            last_seen_scan_session_id: None,
        }
    }

    #[test]
    fn opens_and_records_initial_migration() -> anyhow::Result<()> {
        let db = SqliteDatabase::open_in_memory()?;
        let version: Option<String> = db
            .connection()
            .query_row(
                "SELECT version FROM schema_migrations WHERE version = ?1",
                [INITIAL_MIGRATION_VERSION],
                |row| row.get(0),
            )
            .optional()?;

        assert_eq!(version.as_deref(), Some(INITIAL_MIGRATION_VERSION));
        Ok(())
    }

    #[test]
    fn playback_stats_migration_is_safe_when_columns_already_exist() -> anyhow::Result<()> {
        let connection = Connection::open_in_memory()?;
        connection.execute_batch(INITIAL_MIGRATION_SQL)?;

        let db = SqliteDatabase::from_connection(connection)?;
        let version: Option<String> = db
            .connection()
            .query_row(
                "SELECT version FROM schema_migrations WHERE version = ?1",
                [PLAYBACK_STATS_MIGRATION_VERSION],
                |row| row.get(0),
            )
            .optional()?;

        assert_eq!(version.as_deref(), Some(PLAYBACK_STATS_MIGRATION_VERSION));
        Ok(())
    }

    #[test]
    fn round_trips_storage_asset_and_jobs() -> anyhow::Result<()> {
        let db = SqliteDatabase::open_in_memory()?;
        let storage_root = sample_storage_root();
        let watch_folder = sample_watch_folder();
        let asset = sample_asset();
        let instance = sample_instance();
        let library_root = StorageRoot {
            id: StorageRootId("root-library".into()),
            name: "Library".into(),
            root_path: PathBuf::from(r"D:\library"),
            storage_type: StorageType::Local,
            role: StorageRole::Library,
            availability: StorageAvailability::Online,
            writable: true,
        };
        let favorites_root = StorageRoot {
            id: StorageRootId("root-favorites".into()),
            name: "Favorites".into(),
            root_path: PathBuf::from(r"E:\favorites"),
            storage_type: StorageType::External,
            role: StorageRole::FavoritesBackup,
            availability: StorageAvailability::Online,
            writable: true,
        };
        let preset = OrganizationPreset {
            id: OrganizationPresetId("preset-1".into()),
            name: "By Date".into(),
            target_storage_root_id: StorageRootId("root-library".into()),
            target_path_template: "{yyyy}/{mm}".into(),
            default_tags: vec!["sorted".into()],
            naming_pattern: None,
            action: OrganizationActionKind::Move,
            favorite_target_storage_root_id: Some(StorageRootId("root-favorites".into())),
            favorite_copy_enabled: true,
        };
        let job = OrganizationJob {
            id: OrganizationJobId("job-1".into()),
            asset_id: VideoAssetId("asset-1".into()),
            preset_id: Some(OrganizationPresetId("preset-1".into())),
            status: OrganizationJobStatus::Queued,
            action: OrganizationActionKind::Move,
            source_path: PathBuf::from(r"\\nas\videos\incoming\clip.mp4"),
            destination_path: PathBuf::from(r"D:\library\2026\04\clip.mp4"),
            source_storage_root_id: Some(StorageRootId("root-inbox".into())),
            destination_storage_root_id: Some(StorageRootId("root-library".into())),
            requested_at_epoch_ms: 10,
            completed_at_epoch_ms: None,
            error_message: None,
        };

        db.save_storage_root(&storage_root)?;
        db.save_storage_root(&library_root)?;
        db.save_storage_root(&favorites_root)?;
        db.save_watch_folder(&watch_folder)?;
        db.upsert_asset(&asset)?;
        db.upsert_instance(&instance)?;
        db.save_preset(&preset)?;
        db.enqueue_job(&job)?;

        assert_eq!(db.list_storage_roots()?.len(), 3);
        assert_eq!(db.list_watch_folders()?.len(), 1);
        assert_eq!(db.list_instances_for_asset(&asset.id)?.len(), 1);
        assert_eq!(db.list_presets()?.len(), 1);
        assert_eq!(db.list_pending_jobs()?.len(), 1);

        let loaded_asset = db.get_asset(&asset.id)?.context("asset should exist")?;
        assert_eq!(
            loaded_asset.tags,
            vec!["cat".to_string(), "favorite".to_string()]
        );
        assert_eq!(db.list_inbox_assets()?.len(), 1);
        db.upsert_setting("media.ffmpeg_path", Some(r"C:\Tools\ffmpeg.exe"))?;
        assert_eq!(
            db.get_setting("media.ffmpeg_path")?.as_deref(),
            Some(r"C:\Tools\ffmpeg.exe")
        );

        Ok(())
    }
}
