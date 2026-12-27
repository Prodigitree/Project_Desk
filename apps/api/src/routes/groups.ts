import { Hono } from "hono";
import {
  CreateGroupInputSchema,
  UpdateGroupInputSchema,
} from "@project-desk/shared";
import { type Env, mapGroupRow, newId, nowIso, writeDualLog } from "../db.ts";

export const groupsRouter = new Hono<{ Bindings: Env }>();

groupsRouter.get("/", async (c) => {
  const includeArchived = c.req.query("include_archived") === "true";
  const sql = includeArchived
    ? `SELECT * FROM project_groups ORDER BY sort_order ASC, created_at ASC`
    : `SELECT * FROM project_groups WHERE archived = 0 ORDER BY sort_order ASC, created_at ASC`;
  const { results } = await c.env.DB.prepare(sql).all();
  return c.json({ groups: (results ?? []).map((r) => mapGroupRow(r as Record<string, unknown>)) });
});

groupsRouter.post("/", async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = CreateGroupInputSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: "Invalid input", details: parsed.error.flatten() }, 400);
  }
  const input = parsed.data;
  const id = newId();
  const now = nowIso();
  const actor = input.actor ?? "human";

  await c.env.DB.prepare(
    `INSERT INTO project_groups (id, name, description, color, sort_order, archived, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 0, ?, ?)`
  )
    .bind(
      id,
      input.name,
      input.description ?? "",
      input.color ?? "#64748b",
      input.sort_order ?? 0,
      now,
      now
    )
    .run();

  const row = await c.env.DB.prepare(`SELECT * FROM project_groups WHERE id = ?`)
    .bind(id)
    .first();
  const group = mapGroupRow(row as Record<string, unknown>);

  await writeDualLog(c.env.DB, {
    entityType: "group",
    entityId: id,
    groupId: id,
    actor,
    action: "group.create",
    summary: `创建项目组「${group.name}」`,
    before: null,
    after: group,
    context: input.context ?? null,
  });

  return c.json({ group }, 201);
});

groupsRouter.patch("/:id", async (c) => {
  const id = c.req.param("id");
  const existingRow = await c.env.DB.prepare(`SELECT * FROM project_groups WHERE id = ?`)
    .bind(id)
    .first();
  if (!existingRow) {
    return c.json({ error: "Group not found" }, 404);
  }
  const before = mapGroupRow(existingRow as Record<string, unknown>);

  const body = await c.req.json().catch(() => null);
  const parsed = UpdateGroupInputSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: "Invalid input", details: parsed.error.flatten() }, 400);
  }
  const input = parsed.data;
  const actor = input.actor ?? "human";
  const now = nowIso();

  await c.env.DB.prepare(
    `UPDATE project_groups
     SET name = ?, description = ?, color = ?, sort_order = ?, archived = ?, updated_at = ?
     WHERE id = ?`
  )
    .bind(
      input.name ?? before.name,
      input.description ?? before.description,
      input.color ?? before.color,
      input.sort_order ?? before.sort_order,
      input.archived !== undefined ? (input.archived ? 1 : 0) : before.archived ? 1 : 0,
      now,
      id
    )
    .run();

  const updatedRow = await c.env.DB.prepare(`SELECT * FROM project_groups WHERE id = ?`)
    .bind(id)
    .first();
  const group = mapGroupRow(updatedRow as Record<string, unknown>);

  await writeDualLog(c.env.DB, {
    entityType: "group",
    entityId: id,
    groupId: id,
    actor,
    action: "group.update",
    summary: `更新项目组「${group.name}」`,
    before,
    after: group,
    context: input.context ?? null,
  });

  return c.json({ group });
});

groupsRouter.delete("/:id", async (c) => {
  const id = c.req.param("id");
  const actor = c.req.query("actor") ?? "human";
  const existingRow = await c.env.DB.prepare(`SELECT * FROM project_groups WHERE id = ?`)
    .bind(id)
    .first();
  if (!existingRow) {
    return c.json({ error: "Group not found" }, 404);
  }
  const before = mapGroupRow(existingRow as Record<string, unknown>);

  await c.env.DB.prepare(`DELETE FROM project_groups WHERE id = ?`).bind(id).run();

  await writeDualLog(c.env.DB, {
    entityType: "group",
    entityId: id,
    groupId: id,
    actor,
    action: "group.delete",
    summary: `删除项目组「${before.name}」`,
    before,
    after: null,
  });

  return c.json({ ok: true, id });
});
