import { Hono } from "hono";
import { z } from "zod";
import { type Env, nowIso } from "../db.ts";

export const settingsRouter = new Hono<{ Bindings: Env }>();

const PutSettingsSchema = z.object({
  settings: z.record(z.unknown()),
});

settingsRouter.get("/", async (c) => {
  const row = (await c.env.DB.prepare(
    `SELECT value_json, updated_at FROM user_settings WHERE key = 'default'`
  ).first()) as { value_json?: string; updated_at?: string } | null;

  if (!row?.value_json) {
    return c.json({ settings: null, updated_at: null });
  }

  try {
    const settings = JSON.parse(String(row.value_json)) as Record<string, unknown>;
    return c.json({ settings, updated_at: String(row.updated_at ?? "") });
  } catch {
    return c.json({ settings: null, updated_at: null });
  }
});

settingsRouter.put("/", async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = PutSettingsSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: "Invalid settings payload", details: parsed.error.flatten() }, 400);
  }

  const now = nowIso();
  const valueJson = JSON.stringify(parsed.data.settings);

  await c.env.DB.prepare(
    `INSERT INTO user_settings (key, value_json, updated_at)
     VALUES ('default', ?, ?)
     ON CONFLICT(key) DO UPDATE SET
       value_json = excluded.value_json,
       updated_at = excluded.updated_at`
  )
    .bind(valueJson, now)
    .run();

  return c.json({
    ok: true,
    settings: parsed.data.settings,
    updated_at: now,
  });
});
