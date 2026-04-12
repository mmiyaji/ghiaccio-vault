CREATE TABLE IF NOT EXISTS app_settings (
  key TEXT PRIMARY KEY,
  value TEXT,
  updated_at_epoch_ms INTEGER NOT NULL DEFAULT 0
);
