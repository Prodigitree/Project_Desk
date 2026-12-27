-- Daily: Project Desk — Webhook Idempotency & Sync Cursors (v0.7.0)

CREATE TABLE IF NOT EXISTS webhook_dedup (
  source TEXT NOT NULL,
  event_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (source, event_id)
);

CREATE TABLE IF NOT EXISTS sync_cursors (
  key TEXT PRIMARY KEY,
  cursor TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
