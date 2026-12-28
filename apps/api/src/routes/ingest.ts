import { Hono } from "hono";
import { z } from "zod";
import { parseMergedChat } from "@project-desk/shared";
import {
  type Env,
  mapCollabRow,
  mapGroupRow,
  mapMemoryRow,
  mapTaskRow,
  newId,
  nowIso,
  writeDualLog,
} from "../db.ts";

const ChatNodeSchema: z.ZodType<any> = z.lazy(() =>
  z.object({
    sender: z.string().min(1),
    timestamp: z.string().optional(),
    content: z.string(),
    children: z.array(ChatNodeSchema).optional(),
  })
);

const IngestChatSchema = z.object({
  source: z.enum(["wechat", "feishu", "other"]).default("other"),
  group_id: z.string().min(1),
  project_id: z.string().nullable().optional(),
  title: z.string().max(160).optional(),
  owner_ai: z.string().max(64).nullable().optional(),
  messages: z.array(ChatNodeSchema).optional(),
  raw_text: z.string().optional(),
  actor: z.string().min(1).max(64).optional(),
  context: z.record(z.unknown()).optional(),
});

export const ingestRouter = new Hono<{ Bindings: Env }>();

ingestRouter.post("/chat", async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsedBody = IngestChatSchema.safeParse(body);
  if (!parsedBody.success) {
    return c.json({ error: "Invalid input", details: parsedBody.error.flatten() }, 400);
  }
  const input = parsedBody.data;
  if (!input.messages?.length && !input.raw_text?.trim()) {
    return c.json({ error: "Either messages or raw_text is required" }, 400);
  }

  const group = await c.env.DB.prepare(`SELECT id FROM project_groups WHERE id = ?`)
    .bind(input.group_id)
    .first();
  if (!group) {
    return c.json({ error: "Referenced group_id not found" }, 404);
  }

  const parsed = parseMergedChat({
    title: input.title,
    messages: input.messages,
    raw_text: input.raw_text,
  });

  const id = newId();
  const now = nowIso();
  const actor = input.actor ?? `${input.source}-bot`;
  const nextAction = `确认来自 ${input.source} 的 ${parsed.message_count} 条转发消息（嵌套${parsed.max_depth}层）`;

  await c.env.DB.prepare(
    `INSERT INTO tasks (
       id, group_id, project_id, title, status, priority, owner_ai,
       next_action, blocker, detail_notes, due_at, remind_at, recurrence_rule,
       subtasks_json, sort_order, completed_at, created_at, updated_at
     ) VALUES (?, ?, ?, ?, 'inbox', 'p2', ?, ?, '', ?, NULL, NULL, NULL, '[]', 0, NULL, ?, ?)`
  )
    .bind(
      id,
      input.group_id,
      input.project_id ?? null,
      parsed.summary_title.slice(0, 160),
      input.owner_ai ?? null,
      nextAction.slice(0, 300),
      parsed.flat_transcript,
      now,
      now
    )
    .run();

  const row = await c.env.DB.prepare(`SELECT * FROM tasks WHERE id = ?`).bind(id).first();
  const task = mapTaskRow(row as Record<string, unknown>);

  await writeDualLog(c.env.DB, {
    entityType: "task",
    entityId: id,
    groupId: task.group_id,
    projectId: task.project_id,
    actor,
    action: "ingest.chat",
    summary: `收到 ${input.source} 转发入库收集箱：「${task.title}」`,
    before: null,
    after: task,
    context: {
      source: input.source,
      participants: parsed.participants,
      message_count: parsed.message_count,
      max_depth: parsed.max_depth,
      ...(input.context ?? {}),
    },
  });

  return c.json({ task, parsed }, 201);
});

export const exportRouter = new Hono<{ Bindings: Env }>();

exportRouter.get("/", async (c) => {
  const [
    groupsRes,
    projectsRes,
    decisionsRes,
    tasksRes,
    memoriesRes,
    collabRes,
    eventsRes,
    overridesRes,
    readableLogsRes,
    aiLogsRes,
    userSettingsRes,
  ] = await Promise.all([
    c.env.DB.prepare(`SELECT * FROM project_groups ORDER BY sort_order ASC, created_at ASC`).all(),
    c.env.DB.prepare(`SELECT * FROM projects ORDER BY sort_order ASC, created_at ASC`).all(),
    c.env.DB.prepare(`SELECT * FROM project_decisions ORDER BY created_at DESC`).all(),
    c.env.DB.prepare(`SELECT * FROM tasks ORDER BY sort_order ASC, created_at ASC`).all(),
    c.env.DB.prepare(`SELECT * FROM memories ORDER BY updated_at DESC`).all(),
    c.env.DB.prepare(`SELECT * FROM collab_messages ORDER BY created_at DESC LIMIT 500`).all(),
    c.env.DB.prepare(`SELECT * FROM schedule_events ORDER BY start_at ASC`).all(),
    c.env.DB.prepare(`SELECT * FROM calendar_overrides ORDER BY date ASC`).all(),
    c.env.DB.prepare(`SELECT * FROM readable_logs ORDER BY created_at DESC LIMIT 500`).all(),
    c.env.DB.prepare(`SELECT * FROM ai_logs ORDER BY created_at DESC LIMIT 500`).all(),
    c.env.DB.prepare(`SELECT * FROM user_settings`).all(),
  ]);

  const payload = {
    version: "0.25.13",
    exported_at: nowIso(),
    groups: (groupsRes.results ?? []).map((r) => mapGroupRow(r as Record<string, unknown>)),
    projects: projectsRes.results ?? [],
    decisions: decisionsRes.results ?? [],
    tasks: (tasksRes.results ?? []).map((r) => mapTaskRow(r as Record<string, unknown>)),
    memories: (memoriesRes.results ?? []).map((r) => mapMemoryRow(r as Record<string, unknown>)),
    collab_messages: (collabRes.results ?? []).map((r) => mapCollabRow(r as Record<string, unknown>)),
    schedule_events: eventsRes.results ?? [],
    calendar_overrides: overridesRes.results ?? [],
    readable_logs: readableLogsRes.results ?? [],
    ai_logs: aiLogsRes.results ?? [],
    user_settings: userSettingsRes.results ?? [],
  };

  return c.json(payload, 200, {
    "content-disposition": 'attachment; filename="project-desk-backup.json"',
  });
});
