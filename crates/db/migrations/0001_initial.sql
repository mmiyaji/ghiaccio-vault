PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS schema_migrations (
  version TEXT PRIMARY KEY,
  applied_at_epoch_ms INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS storage_roots (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  root_path TEXT NOT NULL UNIQUE,
  storage_type TEXT NOT NULL,
  role TEXT NOT NULL,
  availability TEXT NOT NULL,
  writable INTEGER NOT NULL DEFAULT 1,
  created_at_epoch_ms INTEGER NOT NULL DEFAULT 0,
  updated_at_epoch_ms INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS watch_folders (
  id TEXT PRIMARY KEY,
  storage_root_id TEXT NOT NULL,
  path TEXT NOT NULL UNIQUE,
  area TEXT NOT NULL,
  scan_mode TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  created_at_epoch_ms INTEGER NOT NULL DEFAULT 0,
  updated_at_epoch_ms INTEGER NOT NULL DEFAULT 0,
  FOREIGN KEY (storage_root_id) REFERENCES storage_roots(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_watch_folders_storage_root_id
  ON watch_folders(storage_root_id);

CREATE TABLE IF NOT EXISTS assets (
  id TEXT PRIMARY KEY,
  area TEXT NOT NULL,
  review_status TEXT NOT NULL,
  retention_class TEXT NOT NULL,
  imported_at_epoch_ms INTEGER NOT NULL,
  play_count INTEGER NOT NULL DEFAULT 0,
  last_played_at_epoch_ms INTEGER,
  last_reviewed_at_epoch_ms INTEGER,
  metadata_status TEXT NOT NULL,
  thumbnail_status TEXT NOT NULL,
  metadata_json TEXT,
  primary_thumbnail_id TEXT,
  rating INTEGER,
  comment TEXT,
  created_at_epoch_ms INTEGER NOT NULL DEFAULT 0,
  updated_at_epoch_ms INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS asset_tags (
  asset_id TEXT NOT NULL,
  tag TEXT NOT NULL,
  created_at_epoch_ms INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (asset_id, tag),
  FOREIGN KEY (asset_id) REFERENCES assets(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_asset_tags_tag
  ON asset_tags(tag);

CREATE TABLE IF NOT EXISTS asset_instances (
  id TEXT PRIMARY KEY,
  asset_id TEXT NOT NULL,
  storage_root_id TEXT NOT NULL,
  watch_folder_id TEXT,
  path TEXT NOT NULL UNIQUE,
  file_size_bytes INTEGER NOT NULL,
  kind TEXT NOT NULL,
  status TEXT NOT NULL,
  discovered_at_epoch_ms INTEGER NOT NULL,
  created_at_epoch_ms INTEGER NOT NULL,
  updated_at_epoch_ms INTEGER NOT NULL DEFAULT 0,
  FOREIGN KEY (asset_id) REFERENCES assets(id) ON DELETE CASCADE,
  FOREIGN KEY (storage_root_id) REFERENCES storage_roots(id) ON DELETE RESTRICT,
  FOREIGN KEY (watch_folder_id) REFERENCES watch_folders(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_asset_instances_asset_id
  ON asset_instances(asset_id);

CREATE INDEX IF NOT EXISTS idx_asset_instances_storage_root_id
  ON asset_instances(storage_root_id);

CREATE TABLE IF NOT EXISTS thumbnails (
  id TEXT PRIMARY KEY,
  asset_id TEXT NOT NULL,
  path TEXT NOT NULL,
  kind TEXT NOT NULL,
  time_ms INTEGER,
  source TEXT NOT NULL,
  width INTEGER,
  height INTEGER,
  score INTEGER,
  generated_at_epoch_ms INTEGER NOT NULL,
  created_at_epoch_ms INTEGER NOT NULL DEFAULT 0,
  FOREIGN KEY (asset_id) REFERENCES assets(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_thumbnails_asset_id
  ON thumbnails(asset_id);

CREATE INDEX IF NOT EXISTS idx_thumbnails_asset_kind
  ON thumbnails(asset_id, kind);

CREATE TABLE IF NOT EXISTS organization_presets (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  target_storage_root_id TEXT NOT NULL,
  target_path_template TEXT NOT NULL,
  naming_pattern TEXT,
  action TEXT NOT NULL,
  favorite_target_storage_root_id TEXT,
  favorite_copy_enabled INTEGER NOT NULL DEFAULT 0,
  default_tags_json TEXT NOT NULL DEFAULT '[]',
  created_at_epoch_ms INTEGER NOT NULL DEFAULT 0,
  updated_at_epoch_ms INTEGER NOT NULL DEFAULT 0,
  FOREIGN KEY (target_storage_root_id) REFERENCES storage_roots(id) ON DELETE RESTRICT,
  FOREIGN KEY (favorite_target_storage_root_id) REFERENCES storage_roots(id) ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS organization_jobs (
  id TEXT PRIMARY KEY,
  asset_id TEXT NOT NULL,
  preset_id TEXT,
  status TEXT NOT NULL,
  action TEXT NOT NULL,
  source_path TEXT NOT NULL,
  destination_path TEXT NOT NULL,
  source_storage_root_id TEXT,
  destination_storage_root_id TEXT,
  requested_at_epoch_ms INTEGER NOT NULL,
  completed_at_epoch_ms INTEGER,
  error_message TEXT,
  created_at_epoch_ms INTEGER NOT NULL DEFAULT 0,
  updated_at_epoch_ms INTEGER NOT NULL DEFAULT 0,
  FOREIGN KEY (asset_id) REFERENCES assets(id) ON DELETE CASCADE,
  FOREIGN KEY (preset_id) REFERENCES organization_presets(id) ON DELETE SET NULL,
  FOREIGN KEY (source_storage_root_id) REFERENCES storage_roots(id) ON DELETE SET NULL,
  FOREIGN KEY (destination_storage_root_id) REFERENCES storage_roots(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_organization_jobs_asset_id
  ON organization_jobs(asset_id);

CREATE INDEX IF NOT EXISTS idx_organization_jobs_status
  ON organization_jobs(status);

CREATE TABLE IF NOT EXISTS asset_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  asset_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  payload_json TEXT,
  created_at_epoch_ms INTEGER NOT NULL,
  FOREIGN KEY (asset_id) REFERENCES assets(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_asset_history_asset_id
  ON asset_history(asset_id);
