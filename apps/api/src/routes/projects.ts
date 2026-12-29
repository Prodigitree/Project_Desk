import { Hono } from "hono";
import {
  CreateDecisionInputSchema,
  CreateProjectInputSchema,
  UpdateProjectInputSchema,
} from "@project-desk/shared";
import { type Env, newId, nowIso, writeDualLog } from "../db.ts";

export const projectsRouter = new Hono<{ Bindings: Env }>();

projectsRouter.get("/", async (c) => {
  const groupId = c.req.query("group_id");
  const status = c.req.query("status");
  const conditions: string[] = [];
  const params: unknown[] = [];
  if (groupId) {
    conditions.push("group_id = ?");
    params.push(groupId);
  }
  if (status) {
    conditions.push("status = ?");
    params.push(status);
  }
  const where = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
  const { results } = await c.env.DB.prepare(
    `SELECT * FROM projects ${where} ORDER BY sort_order ASC, updated_at DESC`
  )
    .bind(...params)
    .all();

  return c.json({ projects: results ?? [] });
});

projectsRouter.get("/:id", async (c) => {
  const id = c.req.param("id");
  const project = await c.env.DB.prepare(`SELECT * FROM projects WHERE id = ?`)
    .bind(id)
    .first();
  if (!project) {
    return c.json({ error: "Project not found" }, 404);
  }
  const { results: decisions } = await c.env.DB.prepare(
    `SELECT * FROM project_decisions WHERE project_id = ? ORDER BY created_at DESC`
  )
    .bind(id)
    .all();

  return c.json({ project, decisions: decisions ?? [] });
});

projectsRouter.post("/", async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = CreateProjectInputSchema.safeParse(body);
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
  const actor = input.actor ?? "human";

  await c.env.DB.prepare(
    `INSERT INTO projects (id, group_id, name, status, brief, repo_url, workspace_path, sort_order, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(
      id,
      input.group_id,
      input.name,
      input.status ?? "active",
      input.brief ?? "",
      input.repo_url ?? null,
      input.workspace_path ?? null,
      input.sort_order ?? 0,
      now,
      now
    )
    .run();

  const project = await c.env.DB.prepare(`SELECT * FROM projects WHERE id = ?`)
    .bind(id)
    .first();

  await writeDualLog(c.env.DB, {
    entityType: "project",
    entityId: id,
    groupId: input.group_id,
    projectId: id,
    actor,
    action: "project.create",
    summary: `创建项目「${input.name}」`,
    before: null,
    after: project,
    context: input.context ?? null,
  });

  return c.json({ project }, 201);
});

projectsRouter.patch("/:id", async (c) => {
  const id = c.req.param("id");
  const before = (await c.env.DB.prepare(`SELECT * FROM projects WHERE id = ?`)
    .bind(id)
    .first()) as Record<string, unknown> | null;
  if (!before) {
    return c.json({ error: "Project not found" }, 404);
  }

  const body = await c.req.json().catch(() => null);
  const parsed = UpdateProjectInputSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: "Invalid input", details: parsed.error.flatten() }, 400);
  }
  const input = parsed.data;
  const actor = input.actor ?? "human";
  const now = nowIso();

  const nextGroupId = input.group_id ?? String(before.group_id);
  const nextName = input.name ?? String(before.name);

  await c.env.DB.prepare(
    `UPDATE projects
     SET group_id = ?, name = ?, status = ?, brief = ?, repo_url = ?, workspace_path = ?, sort_order = ?, updated_at = ?
     WHERE id = ?`
  )
    .bind(
      nextGroupId,
      nextName,
      input.status ?? String(before.status),
      input.brief ?? String(before.brief ?? ""),
      input.repo_url !== undefined ? input.repo_url : before.repo_url ?? null,
      input.workspace_path !== undefined ? input.workspace_path : before.workspace_path ?? null,
      input.sort_order ?? Number(before.sort_order ?? 0),
      now,
      id
    )
    .run();

  const project = await c.env.DB.prepare(`SELECT * FROM projects WHERE id = ?`)
    .bind(id)
    .first();

  await writeDualLog(c.env.DB, {
    entityType: "project",
    entityId: id,
    groupId: nextGroupId,
    projectId: id,
    actor,
    action: "project.update",
    summary: `更新项目「${nextName}」`,
    before,
    after: project,
    context: input.context ?? null,
  });

  return c.json({ project });
});

projectsRouter.delete("/:id", async (c) => {
  const id = c.req.param("id");
  const actor = c.req.query("actor") ?? "human";
  const before = (await c.env.DB.prepare(`SELECT * FROM projects WHERE id = ?`)
    .bind(id)
    .first()) as Record<string, unknown> | null;
  if (!before) {
    return c.json({ error: "Project not found" }, 404);
  }

  await c.env.DB.prepare(`DELETE FROM projects WHERE id = ?`).bind(id).run();

  await writeDualLog(c.env.DB, {
    entityType: "project",
    entityId: id,
    groupId: String(before.group_id),
    projectId: id,
    actor,
    action: "project.delete",
    summary: `删除项目「${String(before.name)}」`,
    before,
    after: null,
  });

  return c.json({ ok: true, id });
});

projectsRouter.post("/:id/decisions", async (c) => {
  const projectId = c.req.param("id");
  const project = (await c.env.DB.prepare(`SELECT * FROM projects WHERE id = ?`)
    .bind(projectId)
    .first()) as Record<string, unknown> | null;
  if (!project) {
    return c.json({ error: "Project not found" }, 404);
  }

  const body = await c.req.json().catch(() => null);
  const parsed = CreateDecisionInputSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: "Invalid input", details: parsed.error.flatten() }, 400);
  }
  const input = parsed.data;
  const id = newId();
  const now = nowIso();
  const actor = input.actor ?? input.decided_by ?? "human";

  await c.env.DB.prepare(
    `INSERT INTO project_decisions (id, project_id, title, decision, rationale, decided_by, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(
      id,
      projectId,
      input.title,
      input.decision,
      input.rationale ?? "",
      input.decided_by ?? actor,
      now
    )
    .run();

  const decision = await c.env.DB.prepare(`SELECT * FROM project_decisions WHERE id = ?`)
    .bind(id)
    .first();

  await writeDualLog(c.env.DB, {
    entityType: "decision",
    entityId: id,
    groupId: String(project.group_id),
    projectId,
    actor,
    action: "decision.create",
    summary: `项目「${String(project.name)}」新增决策：${input.title}`,
    before: null,
    after: decision,
    context: input.context ?? null,
  });

  return c.json({ decision }, 201);
});

export const decisionsRouter = new Hono<{ Bindings: Env }>();

decisionsRouter.patch("/:id", async (c) => {
  const id = c.req.param("id");
  const before = (await c.env.DB.prepare(`SELECT * FROM project_decisions WHERE id = ?`)
    .bind(id)
    .first()) as Record<string, unknown> | null;
  if (!before) {
    return c.json({ error: "Decision not found" }, 404);
  }
  const body = (await c.req.json().catch(() => ({}))) as {
    title?: string;
    decision?: string;
    rationale?: string;
    actor?: string;
  };
  const nextTitle =
    typeof body.title === "string" && body.title.trim()
      ? body.title.trim()
      : String(before.title);
  const nextDecision =
    typeof body.decision === "string" && body.decision.trim()
      ? body.decision.trim()
      : String(before.decision);
  const nextRationale =
    typeof body.rationale === "string"
      ? body.rationale.trim()
      : String(before.rationale ?? "");
  const actor = body.actor ?? "human";
  await c.env.DB.prepare(
    `UPDATE project_decisions SET title = ?, decision = ?, rationale = ? WHERE id = ?`
  )
    .bind(nextTitle, nextDecision, nextRationale, id)
    .run();
  const updated = await c.env.DB.prepare(`SELECT * FROM project_decisions WHERE id = ?`)
    .bind(id)
    .first();
  const project = (await c.env.DB.prepare(`SELECT group_id FROM projects WHERE id = ?`)
    .bind(before.project_id)
    .first()) as Record<string, unknown> | null;
  await writeDualLog(c.env.DB, {
    entityType: "decision",
    entityId: id,
    groupId: project ? String(project.group_id) : null,
    projectId: String(before.project_id),
    actor,
    action: "decision.update",
    summary: `更新决策：${nextTitle}`,
    before,
    after: updated,
  });
  return c.json({ decision: updated });
});

decisionsRouter.delete("/:id", async (c) => {
  const id = c.req.param("id");
  const actor = c.req.query("actor") ?? "human";
  const before = (await c.env.DB.prepare(`SELECT * FROM project_decisions WHERE id = ?`)
    .bind(id)
    .first()) as Record<string, unknown> | null;
  if (!before) {
    return c.json({ error: "Decision not found" }, 404);
  }
  const project = (await c.env.DB.prepare(`SELECT group_id, name FROM projects WHERE id = ?`)
    .bind(before.project_id)
    .first()) as Record<string, unknown> | null;

  await c.env.DB.prepare(`DELETE FROM project_decisions WHERE id = ?`).bind(id).run();

  await writeDualLog(c.env.DB, {
    entityType: "decision",
    entityId: id,
    groupId: project ? String(project.group_id) : null,
    projectId: String(before.project_id),
    actor,
    action: "decision.delete",
    summary: `删除决策：${String(before.title)}`,
    before,
    after: null,
  });

  return c.json({ ok: true, id });
});
