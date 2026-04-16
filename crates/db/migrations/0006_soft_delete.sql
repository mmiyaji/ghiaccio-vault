ALTER TABLE assets ADD COLUMN deleted_at_epoch_ms INTEGER;

CREATE INDEX IF NOT EXISTS idx_assets_deleted_at_epoch_ms
  ON assets(deleted_at_epoch_ms);
