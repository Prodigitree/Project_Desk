import { Hono } from "hono";
import {
  CreateMemoryInputSchema,
  UpdateMemoryInputSchema,
} from "@project-desk/shared";
import { type Env, mapMemoryRow, newId, nowIso, writeDualLog } from "../db.ts";

export const memoriesRouter = new Hono<{ Bindings: Env }>();

memoriesRouter.get("/", async (c) => {
  const scope = c.req.query("scope");
  const groupId = c.req.query("group_id");
  const projectId = c.req.query("project_id");
  const category = c.req.query("category");
  const q = c.req.query("q")?.trim();

  const conditions: string[] = [];
  const params: unknown[] = [];

  if (scope) {
    conditions.push("scope = ?");
    params.push(scope);
  }
  if (groupId) {
    conditions.push("(group_id = ? OR scope = 'global')");
    params.push(groupId);
  }
  if (projectId) {
    conditions.push("(project_id = ? OR scope = 'global')");
    params.push(projectId);
  }
  if (category) {
    conditions.push("category = ?");
    params.push(category);
  }
  if (q) {
    conditions.push("(title LIKE ? OR content LIKE ? OR tags_json LIKE ?)");
    const like = `%${q}%`;
    params.push(like, like, like);
  }

  const where = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
  const { results } = await c.env.DB.prepare(
    `SELECT * FROM memories ${where} ORDER BY updated_at DESC`
  )
    .bind(...params)
    .all();

  return c.json({
    memories: (results ?? []).map((r) => mapMemoryRow(r as Record<string, unknown>)),
  });
});

memoriesRouter.post("/", async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = CreateMemoryInputSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: "Invalid input", details: parsed.error.flatten() }, 400);
  }
  const input = parsed.data;
  const id = newId();
  const now = nowIso();
  const actor = input.actor ?? input.source_actor ?? "antigravity";

  await c.env.DB.prepare(
    `INSERT INTO memories (
       id, scope, group_id, project_id, category, title, content, tags_json, source_actor, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(
      id,
      input.scope ?? "global",
      input.group_id ?? null,
      input.project_id ?? null,
      input.category ?? "context",
      input.title,
      input.content,
      JSON.stringify(input.tags ?? []),
      input.source_actor ?? actor,
      now,
      now
    )
    .run();

  const row = await c.env.DB.prepare(`SELECT * FROM memories WHERE id = ?`).bind(id).first();
  const memory = mapMemoryRow(row as Record<string, unknown>);

  await writeDualLog(c.env.DB, {
    entityType: "memory",
    entityId: id,
    groupId: memory.group_id,
    projectId: memory.project_id,
    actor,
    action: "memory.create",
    summary: `新增共享记忆「${memory.title}」（${memory.scope}/${memory.category}）`,
    before: null,
    after: memory,
    context: input.context ?? null,
  });

  return c.json({ memory }, 201);
});

memoriesRouter.patch("/:id", async (c) => {
  const id = c.req.param("id");
  const existingRow = await c.env.DB.prepare(`SELECT * FROM memories WHERE id = ?`)
    .bind(id)
    .first();
  if (!existingRow) {
    return c.json({ error: "Memory not found" }, 404);
  }
  const before = mapMemoryRow(existingRow as Record<string, unknown>);

  const body = await c.req.json().catch(() => null);
  const parsed = UpdateMemoryInputSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: "Invalid input", details: parsed.error.flatten() }, 400);
  }
  const input = parsed.data;
  const actor = input.actor ?? "antigravity";
  const now = nowIso();

  await c.env.DB.prepare(
    `UPDATE memories SET
       scope = ?, group_id = ?, project_id = ?, category = ?,
       title = ?, content = ?, tags_json = ?, updated_at = ?
     WHERE id = ?`
  )
    .bind(
      input.scope ?? before.scope,
      input.group_id !== undefined ? input.group_id : before.group_id,
      input.project_id !== undefined ? input.project_id : before.project_id,
      input.category ?? before.category,
      input.title ?? before.title,
      input.content ?? before.content,
      JSON.stringify(input.tags ?? before.tags),
      now,
      id
    )
    .run();

  const updatedRow = await c.env.DB.prepare(`SELECT * FROM memories WHERE id = ?`)
    .bind(id)
    .first();
  const memory = mapMemoryRow(updatedRow as Record<string, unknown>);

  await writeDualLog(c.env.DB, {
    entityType: "memory",
    entityId: id,
    groupId: memory.group_id,
    projectId: memory.project_id,
    actor,
    action: "memory.update",
    summary: `更新共享记忆「${memory.title}」`,
    before,
    after: memory,
    context: input.context ?? null,
  });

  return c.json({ memory });
});

memoriesRouter.delete("/:id", async (c) => {
  const id = c.req.param("id");
  const actor = c.req.query("actor") ?? "antigravity";
  const existingRow = await c.env.DB.prepare(`SELECT * FROM memories WHERE id = ?`)
    .bind(id)
    .first();
  if (!existingRow) {
    return c.json({ error: "Memory not found" }, 404);
  }
  const before = mapMemoryRow(existingRow as Record<string, unknown>);

  await c.env.DB.prepare(`DELETE FROM memories WHERE id = ?`).bind(id).run();

  await writeDualLog(c.env.DB, {
    entityType: "memory",
    entityId: id,
    groupId: before.group_id,
    projectId: before.project_id,
    actor,
    action: "memory.delete",
    summary: `删除共享记忆「${before.title}」`,
    before,
    after: null,
  });

  return c.json({ ok: true, id });
});
