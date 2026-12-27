import { Hono } from "hono";
import {
  CreateTaskInputSchema,
  UpdateTaskInputSchema,
} from "@project-desk/shared";
import { type Env, mapTaskRow, newId, nowIso, writeDualLog } from "../db.ts";

export const tasksRouter = new Hono<{ Bindings: Env }>();

const STATUS_LABELS: Record<string, string> = {
  inbox: "收集箱",
  todo: "待办",
  in_progress: "进行中",
  blocked: "已阻塞",
  review: "待验收",
  done: "已完成",
};

tasksRouter.get("/", async (c) => {
  const groupId = c.req.query("group_id");
  const projectId = c.req.query("project_id");
  const status = c.req.query("status");
  const ownerAi = c.req.query("owner_ai");
  const includeDone = c.req.query("include_done") !== "false";

  const conditions: string[] = [];
  const params: unknown[] = [];

  if (groupId) {
    conditions.push("group_id = ?");
    params.push(groupId);
  }
  if (projectId) {
    conditions.push("project_id = ?");
    params.push(projectId);
  }
  if (status) {
    conditions.push("status = ?");
    params.push(status);
  } else if (!includeDone) {
    conditions.push("status != 'done'");
  }
  if (ownerAi) {
    conditions.push("owner_ai = ?");
    params.push(ownerAi);
  }

  const where = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
  const { results } = await c.env.DB.prepare(
    `SELECT * FROM tasks ${where} ORDER BY sort_order ASC, updated_at DESC`
  )
    .bind(...params)
    .all();

  return c.json({
    tasks: (results ?? []).map((r) => mapTaskRow(r as Record<string, unknown>)),
  });
});

tasksRouter.get("/:id", async (c) => {
  const id = c.req.param("id");
  const row = await c.env.DB.prepare(`SELECT * FROM tasks WHERE id = ?`)
    .bind(id)
    .first();
  if (!row) {
    return c.json({ error: "Task not found" }, 404);
  }
  return c.json({ task: mapTaskRow(row as Record<string, unknown>) });
});

tasksRouter.post("/", async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = CreateTaskInputSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: "Invalid input", details: parsed.error.flatten() }, 400);
  }
  const input = parsed.data;
  const group = await c.env.DB.prepare(`SELECT id FROM project_groups WHERE id = ?`)
    .bind(input.group_id)
    .first();
  if (!group) {
    return c.json({ error: "Referenced group_id not found" }, 404);
  }

  const id = newId();
  const now = nowIso();
  const status = input.status ?? "todo";
  const completedAt = status === "done" ? now : null;
  const actor = input.actor ?? "human";

  await c.env.DB.prepare(
    `INSERT INTO tasks (
       id, group_id, project_id, parent_id, title, status, priority, owner_ai,
       next_action, blocker, detail_notes, due_at, remind_at, recurrence_rule,
       subtasks_json, sort_order, completed_at, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(
      id,
      input.group_id,
      input.project_id ?? null,
      input.parent_id ?? null,
      input.title,
      status,
      input.priority ?? "p2",
      input.owner_ai ?? null,
      input.next_action ?? "",
      input.blocker ?? "",
      input.detail_notes ?? "",
      input.due_at ?? null,
      input.remind_at ?? null,
      input.recurrence_rule ?? null,
      JSON.stringify(input.subtasks ?? []),
      input.sort_order ?? 0,
      completedAt,
      now,
      now
    )
    .run();

  const row = await c.env.DB.prepare(`SELECT * FROM tasks WHERE id = ?`)
    .bind(id)
    .first();
  const task = mapTaskRow(row as Record<string, unknown>);

  await writeDualLog(c.env.DB, {
    entityType: "task",
    entityId: id,
    groupId: task.group_id,
    projectId: task.project_id,
    actor,
    action: "task.create",
    summary: `新建任务「${task.title}」（${STATUS_LABELS[task.status] ?? task.status}${task.owner_ai ? `，主责 ${task.owner_ai}` : ""}）`,
    before: null,
    after: task,
    context: input.context ?? null,
  });

  return c.json({ task }, 201);
});

tasksRouter.patch("/:id", async (c) => {
  const id = c.req.param("id");
  const existingRow = await c.env.DB.prepare(`SELECT * FROM tasks WHERE id = ?`)
    .bind(id)
    .first();
  if (!existingRow) {
    return c.json({ error: "Task not found" }, 404);
  }
  const before = mapTaskRow(existingRow as Record<string, unknown>);

  const body = await c.req.json().catch(() => null);
  const parsed = UpdateTaskInputSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: "Invalid input", details: parsed.error.flatten() }, 400);
  }
  const input = parsed.data;
  const actor = input.actor ?? "human";
  const now = nowIso();

  const nextStatus = input.status ?? before.status;
  let completedAt = before.completed_at;
  if (nextStatus === "done" && before.status !== "done") {
    completedAt = now;
  } else if (nextStatus !== "done" && before.status === "done") {
    completedAt = null;
  }

  const nextParentId = input.parent_id !== undefined ? input.parent_id : before.parent_id;
  if (nextParentId === id) {
    return c.json({ error: "Task cannot be its own parent" }, 400);
  }

  await c.env.DB.prepare(
    `UPDATE tasks SET
       group_id = ?, project_id = ?, parent_id = ?, title = ?, status = ?, priority = ?, owner_ai = ?,
       next_action = ?, blocker = ?, detail_notes = ?, due_at = ?, remind_at = ?,
       recurrence_rule = ?, subtasks_json = ?, sort_order = ?, completed_at = ?, updated_at = ?
     WHERE id = ?`
  )
    .bind(
      input.group_id ?? before.group_id,
      input.project_id !== undefined ? input.project_id : before.project_id,
      nextParentId ?? null,
      input.title ?? before.title,
      nextStatus,
      input.priority ?? before.priority,
      input.owner_ai !== undefined ? input.owner_ai : before.owner_ai,
      input.next_action ?? before.next_action,
      input.blocker ?? before.blocker,
      input.detail_notes ?? before.detail_notes,
      input.due_at !== undefined ? input.due_at : before.due_at,
      input.remind_at !== undefined ? input.remind_at : before.remind_at,
      input.recurrence_rule !== undefined ? input.recurrence_rule : before.recurrence_rule,
      JSON.stringify(input.subtasks ?? before.subtasks),
      input.sort_order ?? before.sort_order,
      completedAt,
      now,
      id
    )
    .run();

  const updatedRow = await c.env.DB.prepare(`SELECT * FROM tasks WHERE id = ?`)
    .bind(id)
    .first();
  const task = mapTaskRow(updatedRow as Record<string, unknown>);

  let defaultSummary = `更新任务「${task.title}」`;
  if (input.status && input.status !== before.status) {
    defaultSummary = `任务「${task.title}」状态：${STATUS_LABELS[before.status] ?? before.status} → ${STATUS_LABELS[task.status] ?? task.status}`;
  }

  await writeDualLog(c.env.DB, {
    entityType: "task",
    entityId: id,
    groupId: task.group_id,
    projectId: task.project_id,
    actor,
    action: "task.update",
    summary: input.summary ?? defaultSummary,
    before,
    after: task,
    context: input.context ?? null,
  });

  return c.json({ task });
});

tasksRouter.delete("/:id", async (c) => {
  const id = c.req.param("id");
  const actor = c.req.query("actor") ?? "human";
  const existingRow = await c.env.DB.prepare(`SELECT * FROM tasks WHERE id = ?`)
    .bind(id)
    .first();
  if (!existingRow) {
    return c.json({ error: "Task not found" }, 404);
  }
  const before = mapTaskRow(existingRow as Record<string, unknown>);

  await c.env.DB.prepare(`DELETE FROM tasks WHERE id = ?`).bind(id).run();

  await writeDualLog(c.env.DB, {
    entityType: "task",
    entityId: id,
    groupId: before.group_id,
    projectId: before.project_id,
    actor,
    action: "task.delete",
    summary: `删除任务「${before.title}」`,
    before,
    after: null,
  });

  return c.json({ ok: true, id });
});
