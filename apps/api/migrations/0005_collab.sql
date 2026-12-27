-- Migration 0005: @multi-AI collaborative discussion room
CREATE TABLE IF NOT EXISTS collab_messages (
  id TEXT PRIMARY KEY,
  thread_id TEXT NOT NULL DEFAULT 'main',
  sender TEXT NOT NULL,
  mentions_json TEXT NOT NULL DEFAULT '[]',
  stage TEXT NOT NULL DEFAULT 'proposal',
  content TEXT NOT NULL,
  verdict_json TEXT,
  linked_task_id TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_collab_thread_created
  ON collab_messages(thread_id, created_at DESC);
