ALTER TABLE assets ADD COLUMN play_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE assets ADD COLUMN last_played_at_epoch_ms INTEGER;

CREATE INDEX IF NOT EXISTS idx_assets_last_played_at_epoch_ms
  ON assets(last_played_at_epoch_ms);
