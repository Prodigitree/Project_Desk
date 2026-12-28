import { Hono } from "hono";
import {
  type CalendarHolidayOptions,
  type CalendarOverride,
  CreateEventInputSchema,
  DateStringSchema,
  formatDateUtc,
  resolveDateRange,
  UpdateEventInputSchema,
  UpsertCalendarOverrideInputSchema,
} from "@project-desk/shared";
import { type Env, newId, nowIso, writeDualLog } from "../db.ts";

export const scheduleRouter = new Hono<{ Bindings: Env }>();

scheduleRouter.get("/events", async (c) => {
  const start = c.req.query("start");
  const end = c.req.query("end");
  const conditions: string[] = [];
  const params: unknown[] = [];

  if (start) {
    conditions.push("start_at >= ?");
    params.push(start);
  }
  if (end) {
    conditions.push("start_at <= ?");
    params.push(end.length === 10 ? `${end}T23:59:59Z` : end);
  }
  const where = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
  const { results } = await c.env.DB.prepare(
    `SELECT * FROM schedule_events ${where} ORDER BY start_at ASC`
  )
    .bind(...params)
    .all();

  return c.json({ events: results ?? [] });
});

scheduleRouter.post("/events", async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = CreateEventInputSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: "Invalid input", details: parsed.error.flatten() }, 400);
  }
  const input = parsed.data;
  const id = newId();
  const now = nowIso();
  const actor = input.actor ?? "human";

  await c.env.DB.prepare(
    `INSERT INTO schedule_events (id, title, event_type, start_at, end_at, group_id, project_id, notes, remind_at, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(
      id,
      input.title,
      input.event_type ?? "meeting",
      input.start_at,
      input.end_at ?? null,
      input.group_id ?? null,
      input.project_id ?? null,
      input.notes ?? "",
      input.remind_at ?? null,
      now,
      now
    )
    .run();

  const event = await c.env.DB.prepare(`SELECT * FROM schedule_events WHERE id = ?`)
    .bind(id)
    .first();

  await writeDualLog(c.env.DB, {
    entityType: "event",
    entityId: id,
    groupId: input.group_id ?? null,
    projectId: input.project_id ?? null,
    actor,
    action: "event.create",
    summary: `新增日程「${input.title}」（${input.start_at}）`,
    before: null,
    after: event,
    context: input.context ?? null,
  });

  return c.json({ event }, 201);
});

scheduleRouter.patch("/events/:id", async (c) => {
  const id = c.req.param("id");
  const before = (await c.env.DB.prepare(`SELECT * FROM schedule_events WHERE id = ?`)
    .bind(id)
    .first()) as Record<string, unknown> | null;
  if (!before) {
    return c.json({ error: "Event not found" }, 404);
  }

  const body = await c.req.json().catch(() => null);
  const parsed = UpdateEventInputSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: "Invalid input", details: parsed.error.flatten() }, 400);
  }
  const input = parsed.data;
  const actor = input.actor ?? "human";
  const now = nowIso();

  await c.env.DB.prepare(
    `UPDATE schedule_events
     SET title = ?, event_type = ?, start_at = ?, end_at = ?, group_id = ?, project_id = ?, notes = ?, remind_at = ?, updated_at = ?
     WHERE id = ?`
  )
    .bind(
      input.title ?? String(before.title),
      input.event_type ?? String(before.event_type),
      input.start_at ?? String(before.start_at),
      input.end_at !== undefined ? input.end_at : before.end_at ?? null,
      input.group_id !== undefined ? input.group_id : before.group_id ?? null,
      input.project_id !== undefined ? input.project_id : before.project_id ?? null,
      input.notes ?? String(before.notes ?? ""),
      input.remind_at !== undefined ? input.remind_at : before.remind_at ?? null,
      now,
      id
    )
    .run();

  const event = (await c.env.DB.prepare(`SELECT * FROM schedule_events WHERE id = ?`)
    .bind(id)
    .first()) as Record<string, unknown>;

  await writeDualLog(c.env.DB, {
    entityType: "event",
    entityId: id,
    groupId: event.group_id ? String(event.group_id) : null,
    projectId: event.project_id ? String(event.project_id) : null,
    actor,
    action: "event.update",
    summary: `更新日程「${String(event.title)}」`,
    before,
    after: event,
    context: input.context ?? null,
  });

  return c.json({ event });
});

scheduleRouter.delete("/events/:id", async (c) => {
  const id = c.req.param("id");
  const actor = c.req.query("actor") ?? "human";
  const before = (await c.env.DB.prepare(`SELECT * FROM schedule_events WHERE id = ?`)
    .bind(id)
    .first()) as Record<string, unknown> | null;
  if (!before) {
    return c.json({ error: "Event not found" }, 404);
  }
  await c.env.DB.prepare(`DELETE FROM schedule_events WHERE id = ?`).bind(id).run();

  await writeDualLog(c.env.DB, {
    entityType: "event",
    entityId: id,
    groupId: before.group_id ? String(before.group_id) : null,
    projectId: before.project_id ? String(before.project_id) : null,
    actor,
    action: "event.delete",
    summary: `删除日程「${String(before.title)}」`,
    before,
    after: null,
  });

  return c.json({ ok: true, id });
});

export const calendarRouter = new Hono<{ Bindings: Env }>();

interface StoredHolidayCache {
  country: string;
  years: number[];
  holidays: Record<string, string>;
  adjustedWorkdays: Record<string, string>;
  synced_at: string;
}

export async function loadHolidayOptionsFromDb(
  db: Env["DB"]
): Promise<CalendarHolidayOptions> {
  let country = "CN";
  let followAdjustedWorkdays = true;

  try {
    const row = (await db
      .prepare(`SELECT value_json FROM user_settings WHERE key = 'default'`)
      .first()) as { value_json?: string } | null;
    if (row?.value_json) {
      const parsed = JSON.parse(String(row.value_json)) as Record<string, unknown>;
      if (typeof parsed.holidayCountry === "string" && parsed.holidayCountry.trim()) {
        country = parsed.holidayCountry.trim().toUpperCase();
      }
      if (typeof parsed.followAdjustedWorkdays === "boolean") {
        followAdjustedWorkdays = parsed.followAdjustedWorkdays;
      }
    }
  } catch {
    // keep defaults
  }

  let customHolidays: Record<string, string> | undefined;
  let customAdjustedWorkdays: Record<string, string> | undefined;

  if (country !== "NONE") {
    try {
      const cacheRow = (await db
        .prepare(`SELECT value_json FROM user_settings WHERE key = ?`)
        .bind(`holidays:${country}`)
        .first()) as { value_json?: string } | null;
      if (cacheRow?.value_json) {
        const cache = JSON.parse(String(cacheRow.value_json)) as Partial<StoredHolidayCache>;
        if (cache.holidays && typeof cache.holidays === "object") {
          customHolidays = cache.holidays;
        }
        if (cache.adjustedWorkdays && typeof cache.adjustedWorkdays === "object") {
          customAdjustedWorkdays = cache.adjustedWorkdays;
        }
      }
    } catch {
      // ignore invalid cache
    }
  }

  return {
    country,
    followAdjustedWorkdays,
    customHolidays,
    customAdjustedWorkdays,
  };
}

calendarRouter.get("/holidays/status", async (c) => {
  const opts = await loadHolidayOptionsFromDb(c.env.DB);
  const country = (c.req.query("country") || opts.country || "CN").trim().toUpperCase();
  if (country === "NONE") {
    return c.json({
      ok: true,
      country: "NONE",
      years: [],
      count: 0,
      adjusted_count: 0,
      synced_at: null,
    });
  }
  const cacheRow = (await c.env.DB.prepare(
    `SELECT value_json FROM user_settings WHERE key = ?`
  )
    .bind(`holidays:${country}`)
    .first()) as { value_json?: string } | null;

  if (!cacheRow?.value_json) {
    return c.json({
      ok: true,
      country,
      years: [],
      count: 0,
      adjusted_count: 0,
      synced_at: null,
    });
  }

  try {
    const cache = JSON.parse(String(cacheRow.value_json)) as StoredHolidayCache;
    return c.json({
      ok: true,
      country: cache.country || country,
      years: Array.isArray(cache.years) ? cache.years : [],
      count: Object.keys(cache.holidays ?? {}).length,
      adjusted_count: Object.keys(cache.adjustedWorkdays ?? {}).length,
      synced_at: cache.synced_at || null,
    });
  } catch {
    return c.json({
      ok: true,
      country,
      years: [],
      count: 0,
      adjusted_count: 0,
      synced_at: null,
    });
  }
});

calendarRouter.post("/holidays/sync", async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as {
    country?: string;
    years?: number[];
  };
  const opts = await loadHolidayOptionsFromDb(c.env.DB);
  const country = (body.country || opts.country || "CN").trim().toUpperCase();
  if (country === "NONE") {
    return c.json({
      ok: true,
      country: "NONE",
      years: [],
      count: 0,
      adjusted_count: 0,
      synced_at: nowIso(),
    });
  }

  const nowYear = new Date().getUTCFullYear();
  const years =
    Array.isArray(body.years) && body.years.length > 0
      ? body.years.map((y) => Math.trunc(Number(y))).filter((y) => y >= 2020 && y <= 2035)
      : [nowYear, nowYear + 1];

  const holidays: Record<string, string> = {};
  const adjustedWorkdays: Record<string, string> = {};
  const syncedYears: number[] = [];

  for (const year of years) {
    try {
      if (country === "CN") {
        const res = await fetch(
          `https://cdn.jsdelivr.net/gh/NateScarlet/holiday-cn@master/${year}.json`
        );
        if (!res.ok) continue;
        const json = (await res.json()) as {
          days?: Array<{ name?: string; date?: string; isOffDay?: boolean }>;
        };
        if (Array.isArray(json.days)) {
          for (const item of json.days) {
            if (!item.date || !item.name) continue;
            if (item.isOffDay) {
              holidays[item.date] = item.name;
            } else {
              adjustedWorkdays[item.date] = `${item.name}调休上班`;
            }
          }
          syncedYears.push(year);
        }
      } else {
        const res = await fetch(
          `https://date.nager.at/api/v3/PublicHolidays/${year}/${encodeURIComponent(country)}`
        );
        if (!res.ok) continue;
        const arr = (await res.json()) as Array<{
          date?: string;
          localName?: string;
          name?: string;
        }>;
        if (Array.isArray(arr)) {
          for (const item of arr) {
            if (!item.date) continue;
            holidays[item.date] = item.localName || item.name || "节假日";
          }
          syncedYears.push(year);
        }
      }
    } catch {
      // continue syncing remaining years
    }
  }

  if (syncedYears.length === 0) {
    return c.json({ error: `未能从网络获取 ${country} 法定节假日数据` }, 502);
  }

  const syncedAt = nowIso();
  const cachePayload: StoredHolidayCache = {
    country,
    years: syncedYears,
    holidays,
    adjustedWorkdays,
    synced_at: syncedAt,
  };

  await c.env.DB.prepare(
    `INSERT INTO user_settings (key, value_json, updated_at)
     VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET
       value_json = excluded.value_json,
       updated_at = excluded.updated_at`
  )
    .bind(`holidays:${country}`, JSON.stringify(cachePayload), syncedAt)
    .run();

  return c.json({
    ok: true,
    country,
    years: syncedYears,
    count: Object.keys(holidays).length,
    adjusted_count: Object.keys(adjustedWorkdays).length,
    synced_at: syncedAt,
  });
});

calendarRouter.get("/days", async (c) => {
  const today = new Date();
  const defaultStart = formatDateUtc(today);
  const endDt = new Date(today.getTime());
  endDt.setUTCDate(endDt.getUTCDate() + 13);
  const defaultEnd = formatDateUtc(endDt);

  const start = c.req.query("start") ?? defaultStart;
  const end = c.req.query("end") ?? defaultEnd;

  if (!DateStringSchema.safeParse(start).success || !DateStringSchema.safeParse(end).success) {
    return c.json({ error: "start and end must be YYYY-MM-DD" }, 400);
  }

  const [{ results: overrideRows }, holidayOptions] = await Promise.all([
    c.env.DB.prepare(
      `SELECT * FROM calendar_overrides WHERE date >= ? AND date <= ? ORDER BY date ASC`
    )
      .bind(start, end)
      .all(),
    loadHolidayOptionsFromDb(c.env.DB),
  ]);

  const overrides = (overrideRows ?? []) as unknown as CalendarOverride[];
  const days = resolveDateRange(start, end, overrides, holidayOptions);

  const { results: eventRows } = await c.env.DB.prepare(
    `SELECT * FROM schedule_events WHERE start_at >= ? AND start_at <= ? ORDER BY start_at ASC`
  )
    .bind(start, `${end}T23:59:59Z`)
    .all();

  return c.json({
    start,
    end,
    days,
    events: eventRows ?? [],
  });
});

calendarRouter.put("/overrides/:date", async (c) => {
  const date = c.req.param("date");
  if (!DateStringSchema.safeParse(date).success) {
    return c.json({ error: "Date must be YYYY-MM-DD" }, 400);
  }
  const body = await c.req.json().catch(() => null);
  const parsed = UpsertCalendarOverrideInputSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: "Invalid input", details: parsed.error.flatten() }, 400);
  }
  const input = parsed.data;
  const actor = input.actor ?? "human";
  const now = nowIso();

  const before = await c.env.DB.prepare(`SELECT * FROM calendar_overrides WHERE date = ?`)
    .bind(date)
    .first();

  await c.env.DB.prepare(
    `INSERT INTO calendar_overrides (date, day_type, note, updated_by, updated_at)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(date) DO UPDATE SET
       day_type = excluded.day_type,
       note = excluded.note,
       updated_by = excluded.updated_by,
       updated_at = excluded.updated_at`
  )
    .bind(date, input.day_type, input.note ?? "", actor, now)
    .run();

  const override = await c.env.DB.prepare(`SELECT * FROM calendar_overrides WHERE date = ?`)
    .bind(date)
    .first();

  const dayTypeLabel: Record<string, string> = {
    leave: "请假",
    workday: "工作日",
    holiday: "节假日",
    rest: "休息",
  };

  await writeDualLog(c.env.DB, {
    entityType: "calendar_override",
    entityId: date,
    actor,
    action: "calendar_override.upsert",
    summary: `设置 ${date} 为「${dayTypeLabel[input.day_type] ?? input.day_type}」${input.note ? `（${input.note}）` : ""}`,
    before: before ?? null,
    after: override,
    context: input.context ?? null,
  });

  return c.json({ override });
});

calendarRouter.delete("/overrides/:date", async (c) => {
  const date = c.req.param("date");
  const actor = c.req.query("actor") ?? "human";
  const before = await c.env.DB.prepare(`SELECT * FROM calendar_overrides WHERE date = ?`)
    .bind(date)
    .first();
  if (!before) {
    return c.json({ error: "Override not found" }, 404);
  }
  await c.env.DB.prepare(`DELETE FROM calendar_overrides WHERE date = ?`)
    .bind(date)
    .run();

  await writeDualLog(c.env.DB, {
    entityType: "calendar_override",
    entityId: date,
    actor,
    action: "calendar_override.delete",
    summary: `移除 ${date} 的手动日期覆盖`,
    before,
    after: null,
  });

  return c.json({ ok: true, date });
});
