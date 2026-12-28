-- Migration 0008: Rich collab metadata, honest dispatch errors, and reply threading
ALTER TABLE collab_messages ADD COLUMN metadata_json TEXT;
ALTER TABLE collab_messages ADD COLUMN dispatch_error TEXT;
ALTER TABLE collab_messages ADD COLUMN reply_to_id TEXT;
CREATE INDEX IF NOT EXISTS idx_collab_reply_to ON collab_messages(reply_to_id);
