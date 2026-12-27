import { Hono } from "hono";
import {
  DeviceHeartbeatInputSchema,
  ReminderAckInputSchema,
} from "@project-desk/shared";
import { type Env, mapDeviceRow, nowIso, writeDualLog } from "../db.ts";

export const remindersRouter = new Hono<{ Bindings: Env }>();
export const devicesRouter = new Hono<{ Bindings: Env }>();

remindersRouter.get("/pending", async (c) => {
  const now = c.req.query("now") ?? nowIso();
  const deviceId = c.req.query("device_id");

  const { results: taskRows } = await c.env.DB.prepare(
    `SELECT t.id, t.title, t.remind_at, t.due_at, t.group_id, t.project_id
     FROM tasks t
     LEFT JOIN reminder_acks a
       ON a.target_type = 'task' AND a.target_id = t.id AND a.remind_at = t.remind_at
     WHERE t.remind_at IS NOT NULL
       AND t.status != 'done'
       AND t.remind_at <= ?
       AND (
         a.target_id IS NULL
         OR (a.action = 'snoozed' AND a.snooze_until IS NOT NULL AND a.snooze_until <= ?)
       )
     ORDER BY t.remind_at ASC`
  )
    .bind(now, now)
    .all();

  const { results: eventRows } = await c.env.DB.prepare(
    `SELECT e.id, e.title, e.event_type, e.start_at, e.remind_at, e.group_id, e.project_id
     FROM schedule_events e
     LEFT JOIN reminder_acks a
       ON a.target_type = 'event' AND a.target_id = e.id AND a.remind_at = e.remind_at
     WHERE e.remind_at IS NOT NULL
       AND e.remind_at <= ?
       AND (
         a.target_id IS NULL
         OR (a.action = 'snoozed' AND a.snooze_until IS NOT NULL AND a.snooze_until <= ?)
       )
     ORDER BY e.remind_at ASC`
  )
    .bind(now, now)
    .all();

  const { results: deviceRows } = await c.env.DB.prepare(
    `SELECT * FROM device_preferences ORDER BY last_active_at DESC`
  ).all();
  const devices = (deviceRows ?? []).map((r) => mapDeviceRow(r as Record<string, unknown>));

  let targetDeviceId: string | null = null;
  const primary = devices.find((d) => d.is_primary);
  if (primary && primary.routing_mode === "primary_device") {
    targetDeviceId = primary.device_id;
  } else if (devices.length > 0 && devices[0].routing_mode === "active_device") {
    targetDeviceId = devices[0].device_id;
  }

  const shouldNotifyThisDevice =
    !deviceId || !targetDeviceId || targetDeviceId === deviceId;

  const reminders = [
    ...(taskRows ?? []).map((t) => ({
      target_type: "task" as const,
      ...(t as Record<string, unknown>),
    })),
    ...(eventRows ?? []).map((e) => ({
      target_type: "event" as const,
      ...(e as Record<string, unknown>),
    })),
  ];

  return c.json({
    now,
    target_device_id: targetDeviceId,
    should_notify_this_device: shouldNotifyThisDevice,
    reminders,
  });
});

remindersRouter.post("/ack", async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = ReminderAckInputSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: "Invalid input", details: parsed.error.flatten() }, 400);
  }
  const input = parsed.data;
  const actor = input.actor ?? "human";
  const now = nowIso();

  await c.env.DB.prepare(
    `INSERT INTO reminder_acks (target_type, target_id, remind_at, action, snooze_until, device_id, actor, acked_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(target_type, target_id, remind_at) DO UPDATE SET
       action = excluded.action,
       snooze_until = excluded.snooze_until,
       device_id = excluded.device_id,
       actor = excluded.actor,
       acked_at = excluded.acked_at`
  )
    .bind(
      input.target_type,
      input.target_id,
      input.remind_at,
      input.action,
      input.snooze_until ?? null,
      input.device_id,
      actor,
      now
    )
    .run();

  const ack = await c.env.DB.prepare(
    `SELECT * FROM reminder_acks WHERE target_type = ? AND target_id = ? AND remind_at = ?`
  )
    .bind(input.target_type, input.target_id, input.remind_at)
    .first();

  await writeDualLog(c.env.DB, {
    entityType: "reminder",
    entityId: `${input.target_type}:${input.target_id}`,
    actor,
    action: `reminder.${input.action}`,
    summary: `提醒已处理（${input.action}，来源设备 ${input.device_id}）`,
    before: null,
    after: ack,
    context: input.context ?? null,
  });

  return c.json({ ack });
});

devicesRouter.post("/heartbeat", async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = DeviceHeartbeatInputSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: "Invalid input", details: parsed.error.flatten() }, 400);
  }
  const input = parsed.data;
  const now = nowIso();

  if (input.is_primary) {
    await c.env.DB.prepare(`UPDATE device_preferences SET is_primary = 0`).run();
  }

  await c.env.DB.prepare(
    `INSERT INTO device_preferences (device_id, device_name, platform, routing_mode, is_primary, last_active_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(device_id) DO UPDATE SET
       device_name = excluded.device_name,
       platform = excluded.platform,
       routing_mode = excluded.routing_mode,
       is_primary = excluded.is_primary,
       last_active_at = excluded.last_active_at`
  )
    .bind(
      input.device_id,
      input.device_name,
      input.platform,
      input.routing_mode ?? "active_device",
      input.is_primary ? 1 : 0,
      now
    )
    .run();

  const row = await c.env.DB.prepare(
    `SELECT * FROM device_preferences WHERE device_id = ?`
  )
    .bind(input.device_id)
    .first();

  return c.json({ device: mapDeviceRow(row as Record<string, unknown>) });
});
