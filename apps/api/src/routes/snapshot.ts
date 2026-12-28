import { Hono } from "hono";
import {
  type CalendarOverride,
  formatDateUtc,
  resolveDateRange,
} from "@project-desk/shared";
import { type Env, mapGroupRow, mapMemoryRow, mapTaskRow } from "../db.ts";
import { loadHolidayOptionsFromDb } from "./schedule.ts";

export const snapshotRouter = new Hono<{ Bindings: Env }>();

snapshotRouter.get("/", async (c) => {
  const groupId = c.req.query("group_id");
  const projectId = c.req.query("project_id");
  const includeDone = c.req.query("include_done") === "true";
  const format = c.req.query("format") ?? "json";
  const daysRaw = Number(c.req.query("days") ?? "14");
  const daysCount = Number.isFinite(daysRaw) ? Math.min(Math.max(daysRaw, 1), 60) : 14;

  // Groups
  const groupSql = groupId
    ? `SELECT * FROM project_groups WHERE id = ? ORDER BY sort_order ASC`
    : `SELECT * FROM project_groups WHERE archived = 0 ORDER BY sort_order ASC, created_at ASC`;
  const { results: groupRows } = await (groupId
    ? c.env.DB.prepare(groupSql).bind(groupId).all()
    : c.env.DB.prepare(groupSql).all());
  const groups = (groupRows ?? []).map((r) => mapGroupRow(r as Record<string, unknown>));

  // Projects
  const projConds: string[] = [];
  const projParams: unknown[] = [];
  if (groupId) {
    projConds.push("group_id = ?");
    projParams.push(groupId);
  }
  if (projectId) {
    projConds.push("id = ?");
    projParams.push(projectId);
  }
  const projWhere = projConds.length > 0 ? `WHERE ${projConds.join(" AND ")}` : "";
  const { results: projectRows } = await c.env.DB.prepare(
    `SELECT * FROM projects ${projWhere} ORDER BY sort_order ASC, updated_at DESC`
  )
    .bind(...projParams)
    .all();

  const projectIds = (projectRows ?? []).map((p) => String((p as Record<string, unknown>).id));

  // Decisions for selected projects
  let decisions: Record<string, unknown>[] = [];
  if (projectIds.length > 0) {
    const placeholders = projectIds.map(() => "?").join(",");
    const { results: decRows } = await c.env.DB.prepare(
      `SELECT * FROM project_decisions WHERE project_id IN (${placeholders}) ORDER BY created_at DESC`
    )
      .bind(...projectIds)
      .all();
    decisions = (decRows ?? []) as Record<string, unknown>[];
  }

  const projects = (projectRows ?? []).map((raw) => {
    const p = raw as Record<string, unknown>;
    return {
      ...p,
      decisions: decisions.filter((d) => String(d.project_id) === String(p.id)),
    };
  });

  // Tasks
  const taskConds: string[] = [];
  const taskParams: unknown[] = [];
  if (groupId) {
    taskConds.push("group_id = ?");
    taskParams.push(groupId);
  }
  if (projectId) {
    taskConds.push("project_id = ?");
    taskParams.push(projectId);
  }
  if (!includeDone) {
    taskConds.push("status != 'done'");
  }
  const taskWhere = taskConds.length > 0 ? `WHERE ${taskConds.join(" AND ")}` : "";
  const { results: taskRows } = await c.env.DB.prepare(
    `SELECT * FROM tasks ${taskWhere} ORDER BY sort_order ASC, updated_at DESC`
  )
    .bind(...taskParams)
    .all();
  const tasks = (taskRows ?? []).map((r) => mapTaskRow(r as Record<string, unknown>));

  // Calendar + Events
  const today = new Date();
  const start = c.req.query("start") ?? formatDateUtc(today);
  const endDate = new Date(today.getTime());
  endDate.setUTCDate(endDate.getUTCDate() + daysCount - 1);
  const end = formatDateUtc(endDate);

  const [{ results: ovRows }, holidayOptions] = await Promise.all([
    c.env.DB.prepare(
      `SELECT * FROM calendar_overrides WHERE date >= ? AND date <= ? ORDER BY date ASC`
    )
      .bind(start, end)
      .all(),
    loadHolidayOptionsFromDb(c.env.DB),
  ]);
  const calendarDays = resolveDateRange(
    start,
    end,
    (ovRows ?? []) as unknown as CalendarOverride[],
    holidayOptions
  );

  const { results: eventRows } = await c.env.DB.prepare(
    `SELECT * FROM schedule_events WHERE start_at >= ? AND start_at <= ? ORDER BY start_at ASC`
  )
    .bind(start, `${end}T23:59:59Z`)
    .all();

  // Latest readable logs
  const logConds: string[] = [];
  const logParams: unknown[] = [];
  if (groupId) {
    logConds.push("group_id = ?");
    logParams.push(groupId);
  }
  if (projectId) {
    logConds.push("project_id = ?");
    logParams.push(projectId);
  }
  const logWhere = logConds.length > 0 ? `WHERE ${logConds.join(" AND ")}` : "";
  const { results: logRows } = await c.env.DB.prepare(
    `SELECT * FROM readable_logs ${logWhere} ORDER BY created_at DESC LIMIT 20`
  )
    .bind(...logParams)
    .all();

  // Shared cross-AI memories (global + scoped)
  const memConds: string[] = [];
  const memParams: unknown[] = [];
  if (projectId) {
    memConds.push("(scope = 'global' OR project_id = ?)");
    memParams.push(projectId);
  } else if (groupId) {
    memConds.push("(scope = 'global' OR group_id = ?)");
    memParams.push(groupId);
  }
  const memWhere = memConds.length > 0 ? `WHERE ${memConds.join(" AND ")}` : "";
  const { results: memRows } = await c.env.DB.prepare(
    `SELECT * FROM memories ${memWhere} ORDER BY updated_at DESC LIMIT 30`
  )
    .bind(...memParams)
    .all();
  const memories = (memRows ?? []).map((r) => mapMemoryRow(r as Record<string, unknown>));

  const snapshot = {
    generated_at: new Date().toISOString(),
    scope: { group_id: groupId ?? null, project_id: projectId ?? null, include_done: includeDone },
    groups,
    projects,
    tasks,
    memories,
    calendar: { start, end, days: calendarDays, events: eventRows ?? [] },
    recent_logs: logRows ?? [],
  };

  if (format === "markdown") {
    const lines: string[] = [];
    lines.push(`# Daily: Project Desk 快照`);
    lines.push(`生成时间：${snapshot.generated_at}`);
    lines.push("");

    lines.push(`## 项目组与项目 (${projects.length})`);
    if (groups.length === 0) {
      lines.push("- 暂无项目组");
    } else {
      for (const g of groups) {
        const gProjects = projects.filter((p) => String((p as Record<string, unknown>).group_id) === g.id);
        lines.push(`### [${g.name}]`);
        for (const rawP of gProjects) {
          const p = rawP as Record<string, unknown> & { decisions: Record<string, unknown>[] };
          lines.push(`- **${p.name}** (${p.status})`);
          if (p.brief) lines.push(`  - 简报：${p.brief}`);
          for (const d of p.decisions.slice(0, 5)) {
            lines.push(`  - 已定决策：${d.title} → ${d.decision}`);
          }
        }
      }
    }

    lines.push("");
    lines.push(`## 任务 (${tasks.length})`);
    const byParent = new Map<string | null, typeof tasks>();
    const taskIdSet = new Set(tasks.map((t) => t.id));
    for (const t of tasks) {
      const key = t.parent_id && taskIdSet.has(t.parent_id) ? t.parent_id : null;
      const list = byParent.get(key) ?? [];
      list.push(t);
      byParent.set(key, list);
    }
    const renderTaskTree = (parentId: string | null, depth: number) => {
      for (const t of byParent.get(parentId) ?? []) {
        const indent = "  ".repeat(depth);
        const owner = t.owner_ai ? ` @${t.owner_ai}` : "";
        const next = t.next_action ? ` | 下一步: ${t.next_action}` : "";
        const block = t.blocker ? ` | 卡点: ${t.blocker}` : "";
        lines.push(`${indent}- [${t.status}] ${t.title}${owner}${next}${block}`);
        renderTaskTree(t.id, depth + 1);
      }
    };
    renderTaskTree(null, 0);

    lines.push("");
    lines.push(`## 近期工作日与日程 (${start} ~ ${end})`);
    const notableDays = calendarDays.filter((d) => !d.is_workday || d.is_overridden);
    if (notableDays.length > 0) {
      lines.push(`- 非工作日/覆盖日期：` + notableDays.map((d) => `${d.date}(${d.label})`).join("、"));
    }
    for (const rawE of eventRows ?? []) {
      const e = rawE as Record<string, unknown>;
      lines.push(`- [${e.event_type}] ${e.start_at} ${e.title}`);
    }

    lines.push("");
    lines.push(`## 共享记忆 (${memories.length})`);
    for (const m of memories) {
      lines.push(`- [${m.scope}/${m.category}] **${m.title}**：${m.content}`);
    }

    lines.push("");
    lines.push(`## 最近可读日志`);
    for (const rawL of (logRows ?? []).slice(0, 10)) {
      const l = rawL as Record<string, unknown>;
      lines.push(`- ${l.created_at} · ${l.actor} · ${l.summary}`);
    }

    return c.text(lines.join("\n"), 200, {
      "content-type": "text/markdown; charset=utf-8",
    });
  }

  return c.json(snapshot);
});
