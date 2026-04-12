ALTER TABLE assets ADD COLUMN media_health_status TEXT NOT NULL DEFAULT 'Healthy';
ALTER TABLE assets ADD COLUMN media_health_note TEXT;
