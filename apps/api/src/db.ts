import type { CollabMessage, CollabMetadata, CollabVerdict, LogEntityType, Memory, Subtask, Task } from "@project-desk/shared";

export interface Env {
  DB: D1Database;
  MEDIA?: R2Bucket;
  AI?: { run: (model: string, input: Record<string, unknown>) => Promise<any> };
  API_TOKEN?: string;
  DEV_ALLOW_NO_AUTH?: string;
  GITHUB_REPO?: string;
  // Feishu bot webhook secrets/vars (optional)
  FEISHU_VERIFICATION_TOKEN?: string;
  FEISHU_ENCRYPT_KEY?: string;
  FEISHU_APP_ID?: string;
  FEISHU_APP_SECRET?: string;
  FEISHU_DEFAULT_GROUP?: string;
  // WeChat Customer Service (WeCom KF) secrets/vars (optional)
  WECHAT_KF_TOKEN?: string;
  WECHAT_KF_ENCODING_AES_KEY?: string;
  WECHAT_KF_CORP_ID?: string;
  WECHAT_KF_SECRET?: string;
  WECHAT_DEFAULT_GROUP?: string;
}

export async function resolveUnassignedGroupId(db: D1Database): Promise<string> {
  const existing = (await db
    .prepare(`SELECT id FROM project_groups WHERE id = 'inbox-unassigned' LIMIT 1`)
    .first()) as { id?: string } | null;
  if (existing?.id) return String(existing.id);

  const now = nowIso();
  await db
    .prepare(
      `INSERT OR IGNORE INTO project_groups (id, name, description, color, sort_order, archived, created_at, updated_at)
       VALUES ('inbox-unassigned', '未分类收件箱', '未归属具体部门的临时收件', '#94a3b8', 9999, 0, ?, ?)`
    )
    .bind(now, now)
    .run();
  return "inbox-unassigned";
}

export async function resolveDefaultGroupId(
  db: D1Database,
  preferred?: string | null
): Promise<string> {
  if (preferred && preferred.trim().length > 0) {
    const clean = preferred.trim();
    const byIdOrName = (await db
      .prepare(`SELECT id FROM project_groups WHERE id = ? OR name = ? LIMIT 1`)
      .bind(clean, clean)
      .first()) as { id?: string } | null;
    if (byIdOrName?.id) return String(byIdOrName.id);
  }
  return resolveUnassignedGroupId(db);
}

export async function tryClaimWebhookEvent(
  db: D1Database,
  source: string,
  eventId: string
): Promise<boolean> {
  const existing = await db
    .prepare(`SELECT event_id FROM webhook_dedup WHERE source = ? AND event_id = ?`)
    .bind(source, eventId)
    .first();
  if (existing) return false;
  await db
    .prepare(`INSERT INTO webhook_dedup (source, event_id, created_at) VALUES (?, ?, ?)`)
    .bind(source, eventId, nowIso())
    .run();
  return true;
}

export function newId(): string {
  return crypto.randomUUID();
}

export function nowIso(): string {
  return new Date().toISOString();
}

export interface DualLogParams {
  entityType: LogEntityType;
  entityId: string;
  groupId?: string | null;
  projectId?: string | null;
  actor: string;
  action: string;
  summary: string;
  before?: unknown;
  after?: unknown;
  context?: Record<string, unknown> | null;
}

export async function writeDualLog(
  db: D1Database,
  params: DualLogParams
): Promise<void> {
  const createdAt = nowIso();
  const readableId = newId();
  const aiId = newId();

  await db.batch([
    db
      .prepare(
        `INSERT INTO readable_logs (id, entity_type, entity_id, group_id, project_id, actor, summary, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        readableId,
        params.entityType,
        params.entityId,
        params.groupId ?? null,
        params.projectId ?? null,
        params.actor,
        params.summary,
        createdAt
      ),
    db
      .prepare(
        `INSERT INTO ai_logs (id, entity_type, entity_id, group_id, project_id, actor, action, before_json, after_json, context_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        aiId,
        params.entityType,
        params.entityId,
        params.groupId ?? null,
        params.projectId ?? null,
        params.actor,
        params.action,
        params.before !== undefined ? JSON.stringify(params.before) : null,
        params.after !== undefined ? JSON.stringify(params.after) : null,
        params.context ? JSON.stringify(params.context) : null,
        createdAt
      ),
  ]);
}

export function mapGroupRow(row: Record<string, unknown>) {
  return {
    id: String(row.id),
    name: String(row.name),
    description: String(row.description ?? ""),
    color: String(row.color ?? "#64748b"),
    sort_order: Number(row.sort_order ?? 0),
    archived: Boolean(row.archived),
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
  };
}

export function mapTaskRow(row: Record<string, unknown>): Task {
  let subtasks: Subtask[] = [];
  if (typeof row.subtasks_json === "string" && row.subtasks_json.length > 0) {
    try {
      const parsed = JSON.parse(row.subtasks_json);
      if (Array.isArray(parsed)) subtasks = parsed;
    } catch {
      subtasks = [];
    }
  }
  return {
    id: String(row.id),
    group_id: String(row.group_id),
    project_id: row.project_id ? String(row.project_id) : null,
    parent_id: row.parent_id ? String(row.parent_id) : null,
    title: String(row.title),
    status: row.status as Task["status"],
    priority: row.priority as Task["priority"],
    owner_ai: row.owner_ai ? String(row.owner_ai) : null,
    next_action: String(row.next_action ?? ""),
    blocker: String(row.blocker ?? ""),
    detail_notes: String(row.detail_notes ?? ""),
    due_at: row.due_at ? String(row.due_at) : null,
    remind_at: row.remind_at ? String(row.remind_at) : null,
    recurrence_rule: (row.recurrence_rule ?? null) as Task["recurrence_rule"],
    subtasks,
    sort_order: Number(row.sort_order ?? 0),
    completed_at: row.completed_at ? String(row.completed_at) : null,
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
  };
}

export function mapMemoryRow(row: Record<string, unknown>): Memory {
  let tags: string[] = [];
  if (typeof row.tags_json === "string" && row.tags_json.length > 0) {
    try {
      const parsed = JSON.parse(row.tags_json);
      if (Array.isArray(parsed)) tags = parsed.map(String);
    } catch {
      tags = [];
    }
  }
  return {
    id: String(row.id),
    scope: row.scope as Memory["scope"],
    group_id: row.group_id ? String(row.group_id) : null,
    project_id: row.project_id ? String(row.project_id) : null,
    category: row.category as Memory["category"],
    title: String(row.title),
    content: String(row.content),
    tags,
    source_actor: String(row.source_actor ?? "antigravity"),
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
  };
}

export function mapCollabRow(row: Record<string, unknown>): CollabMessage {
  let mentions: string[] = [];
  if (typeof row.mentions_json === "string" && row.mentions_json.length > 0) {
    try {
      const parsed = JSON.parse(row.mentions_json);
      if (Array.isArray(parsed)) mentions = parsed.map(String);
    } catch {
      mentions = [];
    }
  }
  let verdict: CollabVerdict | null = null;
  if (typeof row.verdict_json === "string" && row.verdict_json.length > 0) {
    try {
      const parsed = JSON.parse(row.verdict_json) as Partial<CollabVerdict>;
      if (parsed && typeof parsed === "object") {
        verdict = {
          rationality: String(parsed.rationality ?? ""),
          feasibility: String(parsed.feasibility ?? ""),
          value_delta: String(parsed.value_delta ?? ""),
          recommendation:
            parsed.recommendation === "go" ||
            parsed.recommendation === "revise" ||
            parsed.recommendation === "defer" ||
            parsed.recommendation === "drop"
              ? parsed.recommendation
              : "go",
          suggested_owners: Array.isArray(parsed.suggested_owners)
            ? parsed.suggested_owners.map(String)
            : [],
        };
      }
    } catch {
      verdict = null;
    }
  }
  let metadata: CollabMetadata | null = null;
  if (typeof row.metadata_json === "string" && row.metadata_json.length > 0) {
    try {
      const parsed = JSON.parse(row.metadata_json);
      if (parsed && typeof parsed === "object") {
        metadata = parsed as CollabMetadata;
      }
    } catch {
      metadata = null;
    }
  }
  return {
    id: String(row.id),
    thread_id: String(row.thread_id ?? "main"),
    sender: String(row.sender ?? "human"),
    source: (row.source ?? "web") as CollabMessage["source"],
    device_name: row.device_name ? String(row.device_name) : null,
    mentions,
    stage: (row.stage ?? "proposal") as CollabMessage["stage"],
    dispatch_status: (row.dispatch_status ?? "none") as CollabMessage["dispatch_status"],
    dispatch_error: row.dispatch_error ? String(row.dispatch_error) : null,
    reply_to_id: row.reply_to_id ? String(row.reply_to_id) : null,
    metadata,
    content: String(row.content ?? ""),
    verdict,
    linked_task_id: row.linked_task_id ? String(row.linked_task_id) : null,
    created_at: String(row.created_at),
  };
}

export function mapDeviceRow(row: Record<string, unknown>) {
  return {
    device_id: String(row.device_id),
    device_name: String(row.device_name),
    platform: String(row.platform ?? "web"),
    routing_mode: String(row.routing_mode ?? "active_device"),
    is_primary: Boolean(row.is_primary),
    last_active_at: String(row.last_active_at),
  };
}
