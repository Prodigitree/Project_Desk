-- Daily: Project Desk — Initial D1 Schema (v1)

CREATE TABLE IF NOT EXISTS project_groups (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  color TEXT NOT NULL DEFAULT '#64748b',
  sort_order INTEGER NOT NULL DEFAULT 0,
  archived INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS projects (
  id TEXT PRIMARY KEY,
  group_id TEXT NOT NULL,
  name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  brief TEXT NOT NULL DEFAULT '',
  repo_url TEXT,
  workspace_path TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (group_id) REFERENCES project_groups(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_projects_group_id ON projects(group_id);
CREATE INDEX IF NOT EXISTS idx_projects_status ON projects(status);

CREATE TABLE IF NOT EXISTS project_decisions (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  title TEXT NOT NULL,
  decision TEXT NOT NULL,
  rationale TEXT NOT NULL DEFAULT '',
  decided_by TEXT NOT NULL DEFAULT 'human',
  created_at TEXT NOT NULL,
  FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_decisions_project_id ON project_decisions(project_id);

CREATE TABLE IF NOT EXISTS tasks (
  id TEXT PRIMARY KEY,
  group_id TEXT NOT NULL,
  project_id TEXT,
  title TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'todo',
  priority TEXT NOT NULL DEFAULT 'p2',
  owner_ai TEXT,
  next_action TEXT NOT NULL DEFAULT '',
  blocker TEXT NOT NULL DEFAULT '',
  detail_notes TEXT NOT NULL DEFAULT '',
  due_at TEXT,
  remind_at TEXT,
  recurrence_rule TEXT,
  subtasks_json TEXT NOT NULL DEFAULT '[]',
  sort_order INTEGER NOT NULL DEFAULT 0,
  completed_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (group_id) REFERENCES project_groups(id) ON DELETE CASCADE,
  FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_tasks_group_id ON tasks(group_id);
CREATE INDEX IF NOT EXISTS idx_tasks_project_id ON tasks(project_id);
CREATE INDEX IF NOT EXISTS idx_tasks_status ON tasks(status);
CREATE INDEX IF NOT EXISTS idx_tasks_remind_at ON tasks(remind_at);

CREATE TABLE IF NOT EXISTS schedule_events (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  event_type TEXT NOT NULL DEFAULT 'meeting',
  start_at TEXT NOT NULL,
  end_at TEXT,
  group_id TEXT,
  project_id TEXT,
  notes TEXT NOT NULL DEFAULT '',
  remind_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (group_id) REFERENCES project_groups(id) ON DELETE SET NULL,
  FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_events_start_at ON schedule_events(start_at);
CREATE INDEX IF NOT EXISTS idx_events_remind_at ON schedule_events(remind_at);

CREATE TABLE IF NOT EXISTS calendar_overrides (
  date TEXT PRIMARY KEY,
  day_type TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  updated_by TEXT NOT NULL DEFAULT 'human',
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS readable_logs (
  id TEXT PRIMARY KEY,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  group_id TEXT,
  project_id TEXT,
  actor TEXT NOT NULL,
  summary TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_readable_logs_created_at ON readable_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_readable_logs_group_id ON readable_logs(group_id);
CREATE INDEX IF NOT EXISTS idx_readable_logs_project_id ON readable_logs(project_id);
CREATE INDEX IF NOT EXISTS idx_readable_logs_entity_id ON readable_logs(entity_id);

CREATE TABLE IF NOT EXISTS ai_logs (
  id TEXT PRIMARY KEY,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  group_id TEXT,
  project_id TEXT,
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  before_json TEXT,
  after_json TEXT,
  context_json TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ai_logs_created_at ON ai_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ai_logs_group_id ON ai_logs(group_id);
CREATE INDEX IF NOT EXISTS idx_ai_logs_project_id ON ai_logs(project_id);
CREATE INDEX IF NOT EXISTS idx_ai_logs_entity_id ON ai_logs(entity_id);

CREATE TABLE IF NOT EXISTS reminder_acks (
  target_type TEXT NOT NULL,
  target_id TEXT NOT NULL,
  remind_at TEXT NOT NULL,
  action TEXT NOT NULL,
  snooze_until TEXT,
  device_id TEXT NOT NULL,
  actor TEXT NOT NULL DEFAULT 'human',
  acked_at TEXT NOT NULL,
  PRIMARY KEY (target_type, target_id, remind_at)
);

CREATE TABLE IF NOT EXISTS device_preferences (
  device_id TEXT PRIMARY KEY,
  device_name TEXT NOT NULL,
  platform TEXT NOT NULL DEFAULT 'web',
  routing_mode TEXT NOT NULL DEFAULT 'active_device',
  is_primary INTEGER NOT NULL DEFAULT 0,
  last_active_at TEXT NOT NULL
);
