ALTER TABLE asset_instances ADD COLUMN modified_at_epoch_ms INTEGER;
ALTER TABLE asset_instances ADD COLUMN content_signature TEXT;
ALTER TABLE asset_instances ADD COLUMN last_seen_scan_session_id TEXT;

CREATE TABLE IF NOT EXISTS scan_sessions (
  id TEXT PRIMARY KEY,
  watch_folder_id TEXT,
  status TEXT NOT NULL,
  started_at_epoch_ms INTEGER NOT NULL,
  completed_at_epoch_ms INTEGER,
  directories_scanned INTEGER NOT NULL DEFAULT 0,
  files_scanned INTEGER NOT NULL DEFAULT 0,
  discovered_assets INTEGER NOT NULL DEFAULT 0,
  changed_assets INTEGER NOT NULL DEFAULT 0,
  unchanged_assets INTEGER NOT NULL DEFAULT 0,
  missing_assets INTEGER NOT NULL DEFAULT 0,
  enqueued_media_jobs INTEGER NOT NULL DEFAULT 0,
  error_message TEXT,
  FOREIGN KEY (watch_folder_id) REFERENCES watch_folders(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_scan_sessions_status
  ON scan_sessions(status);

CREATE TABLE IF NOT EXISTS media_enrichment_jobs (
  id TEXT PRIMARY KEY,
  asset_id TEXT NOT NULL,
  scan_session_id TEXT,
  kind TEXT NOT NULL,
  status TEXT NOT NULL,
  priority INTEGER NOT NULL DEFAULT 0,
  requested_at_epoch_ms INTEGER NOT NULL,
  started_at_epoch_ms INTEGER,
  completed_at_epoch_ms INTEGER,
  error_message TEXT,
  created_at_epoch_ms INTEGER NOT NULL DEFAULT 0,
  updated_at_epoch_ms INTEGER NOT NULL DEFAULT 0,
  FOREIGN KEY (asset_id) REFERENCES assets(id) ON DELETE CASCADE,
  FOREIGN KEY (scan_session_id) REFERENCES scan_sessions(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_media_enrichment_jobs_status
  ON media_enrichment_jobs(status, priority DESC, requested_at_epoch_ms ASC);

CREATE INDEX IF NOT EXISTS idx_media_enrichment_jobs_asset_id
  ON media_enrichment_jobs(asset_id);
