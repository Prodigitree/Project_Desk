-- Migration 0009: Hybrid media blob storage fallback (used when R2 is not bound)
CREATE TABLE IF NOT EXISTS media_blobs (
  id TEXT PRIMARY KEY,
  mime TEXT NOT NULL,
  name TEXT NOT NULL DEFAULT '',
  size INTEGER NOT NULL DEFAULT 0,
  data_base64 TEXT NOT NULL,
  created_at TEXT NOT NULL
);
