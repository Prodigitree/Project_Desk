-- Migration 0007: Harness fields for multi-client / multi-AI collaboration room
ALTER TABLE collab_messages ADD COLUMN source TEXT NOT NULL DEFAULT 'web';
ALTER TABLE collab_messages ADD COLUMN device_name TEXT;
ALTER TABLE collab_messages ADD COLUMN dispatch_status TEXT NOT NULL DEFAULT 'none';
