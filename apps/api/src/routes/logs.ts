import { Hono } from "hono";
import type { Env } from "../db.ts";

export const logsRouter = new Hono<{ Bindings: Env }>();

function buildLogFilter(c: { req: { query: (k: string) => string | undefined } }) {
  const groupId = c.req.query("group_id");
  const projectId = c.req.query("project_id");
  const entityId = c.req.query("entity_id");
  const limitRaw = Number(c.req.query("limit") ?? "50");
  const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(limitRaw, 1), 200) : 50;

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
  if (entityId) {
    conditions.push("entity_id = ?");
    params.push(entityId);
  }

  const where = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
  return { where, params, limit };
}

logsRouter.get("/readable", async (c) => {
  const { where, params, limit } = buildLogFilter(c);
  const { results } = await c.env.DB.prepare(
    `SELECT * FROM readable_logs ${where} ORDER BY created_at DESC LIMIT ?`
  )
    .bind(...params, limit)
    .all();

  return c.json({ logs: results ?? [] });
});

logsRouter.get("/ai", async (c) => {
  const { where, params, limit } = buildLogFilter(c);
  const { results } = await c.env.DB.prepare(
    `SELECT * FROM ai_logs ${where} ORDER BY created_at DESC LIMIT ?`
  )
    .bind(...params, limit)
    .all();

  return c.json({ logs: results ?? [] });
});
