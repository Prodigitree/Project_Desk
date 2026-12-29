#!/usr/bin/env node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import {
  CollabDispatchStatusSchema,
  CollabSourceSchema,
  CollabStageSchema,
  CollabVerdictSchema,
  EventTypeSchema,
  MemoryCategorySchema,
  MemoryScopeSchema,
  OverrideDayTypeSchema,
  ProjectStatusSchema,
  RecurrenceRuleSchema,
  SubtaskSchema,
  TaskPrioritySchema,
  TaskStatusSchema,
} from "@project-desk/shared";
import { buildQuery, ProjectDeskClient } from "./client.js";

const apiUrl = process.env.PROJECT_DESK_API_URL ?? "http://127.0.0.1:8787";
const apiToken = process.env.PROJECT_DESK_API_TOKEN || undefined;
const defaultActor = process.env.PROJECT_DESK_ACTOR ?? "antigravity";

const client = new ProjectDeskClient({
  baseUrl: apiUrl,
  apiToken,
  defaultActor,
});

function okJson(data: unknown) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }],
  };
}

const server = new McpServer({
  name: "project-desk",
  version: "0.25.17",
});

// 1. Fast Global Snapshot
server.tool(
  "desk_get_snapshot",
  "一次抓取项目组、项目（含简报与已定决策）、任务、近期工作日与日程、最近可读日志，用于 AI 秒级同步全局上下文。",
  {
    group_id: z.string().optional().describe("按项目组 ID 筛选"),
    project_id: z.string().optional().describe("按项目 ID 筛选"),
    include_done: z.boolean().optional().default(false).describe("是否包含已完成任务"),
    days: z.number().int().min(1).max(60).optional().default(14).describe("向后查询多少天的日历与日程"),
    format: z.enum(["markdown", "json"]).optional().default("markdown").describe("返回格式：markdown 更紧凑，json 更适合程序处理"),
  },
  async ({ group_id, project_id, include_done, days, format }) => {
    const qs = buildQuery({ group_id, project_id, include_done, days, format });
    if (format === "markdown") {
      const text = await client.requestText(`/api/v1/snapshot${qs}`);
      return { content: [{ type: "text", text }] };
    }
    const data = await client.requestJson(`/api/v1/snapshot${qs}`);
    return okJson(data);
  }
);

// 2. Project Groups
server.tool(
  "desk_list_groups",
  "列出全部项目组（如 Work、Daily）。",
  {
    include_archived: z.boolean().optional().default(false),
  },
  async ({ include_archived }) => {
    const data = await client.requestJson(`/api/v1/groups${buildQuery({ include_archived })}`);
    return okJson(data);
  }
);

server.tool(
  "desk_create_group",
  "创建新的项目组（如 Work、Daily）。",
  {
    name: z.string().min(1).max(80).describe("项目组名称，中英或拼音均可"),
    description: z.string().max(500).optional(),
    color: z.string().max(32).optional(),
    sort_order: z.number().int().optional(),
    actor: z.string().optional().describe("操作者标识，例如 antigravity / gemini / codex / deepseek"),
  },
  async (args) => {
    const data = await client.requestJson("/api/v1/groups", {
      method: "POST",
      body: { ...args, actor: args.actor ?? client.defaultActor },
    });
    return okJson(data);
  }
);

// 3. Projects & Decisions
server.tool(
  "desk_create_project",
  "在指定项目组下创建项目，建议填写简短 brief 供其他 AI 快速理解项目背景。",
  {
    group_id: z.string().min(1),
    name: z.string().min(1).max(120),
    status: ProjectStatusSchema.optional(),
    brief: z.string().max(2000).optional().describe("项目全局简报：目标、现状、关键约束"),
    repo_url: z.string().nullable().optional(),
    workspace_path: z.string().nullable().optional(),
    sort_order: z.number().int().optional(),
    actor: z.string().optional(),
  },
  async (args) => {
    const data = await client.requestJson("/api/v1/projects", {
      method: "POST",
      body: { ...args, actor: args.actor ?? client.defaultActor },
    });
    return okJson(data);
  }
);

server.tool(
  "desk_update_project",
  "更新项目状态、简报（brief）、仓库地址等。",
  {
    id: z.string().min(1),
    group_id: z.string().min(1).optional(),
    name: z.string().min(1).max(120).optional(),
    status: ProjectStatusSchema.optional(),
    brief: z.string().max(2000).optional(),
    repo_url: z.string().nullable().optional(),
    workspace_path: z.string().nullable().optional(),
    sort_order: z.number().int().optional(),
    actor: z.string().optional(),
  },
  async ({ id, ...rest }) => {
    const data = await client.requestJson(`/api/v1/projects/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: { ...rest, actor: rest.actor ?? client.defaultActor },
    });
    return okJson(data);
  }
);

server.tool(
  "desk_add_decision",
  "给项目记录一条「已敲定决策」，避免后续其他 AI 重复推翻已确认的方案。",
  {
    project_id: z.string().min(1),
    title: z.string().min(1).max(160).describe("决策标题，简短明确"),
    decision: z.string().min(1).max(1000).describe("最终拍板的结论"),
    rationale: z.string().max(2000).optional().describe("简要原因"),
    decided_by: z.string().optional(),
    actor: z.string().optional(),
  },
  async ({ project_id, ...rest }) => {
    const data = await client.requestJson(
      `/api/v1/projects/${encodeURIComponent(project_id)}/decisions`,
      {
        method: "POST",
        body: { ...rest, actor: rest.actor ?? client.defaultActor },
      }
    );
    return okJson(data);
  }
);

// 4. Tasks
server.tool(
  "desk_list_tasks",
  "按项目组、项目、状态或主责 AI 查询任务列表。",
  {
    group_id: z.string().optional(),
    project_id: z.string().optional(),
    status: TaskStatusSchema.optional(),
    owner_ai: z.string().optional(),
    include_done: z.boolean().optional().default(false),
  },
  async (params) => {
    const data = await client.requestJson(`/api/v1/tasks${buildQuery(params)}`);
    return okJson(data);
  }
);

server.tool(
  "desk_create_task",
  "新建任务。请遵循「骨架外露、长文折叠」原则：title 和 next_action 保持简短一针见血，详细背景放入 detail_notes。",
  {
    group_id: z.string().min(1),
    project_id: z.string().nullable().optional(),
    parent_id: z.string().nullable().optional().describe("父任务 ID，用于构建多层任务树"),
    title: z.string().min(1).max(160).describe("短标题，动词开头"),
    status: TaskStatusSchema.optional().default("todo"),
    priority: TaskPrioritySchema.optional().default("p2"),
    owner_ai: z.string().nullable().optional().describe("主责 AI，例如 antigravity / gemini / codex / deepseek / human"),
    next_action: z.string().max(300).optional().describe("一句话下一步动作"),
    blocker: z.string().max(300).optional().describe("一句话当前卡点（如有）"),
    detail_notes: z.string().max(10000).optional().describe("折叠存放的详细背景或分析"),
    due_at: z.string().nullable().optional().describe("ISO 日期或时间"),
    remind_at: z.string().nullable().optional().describe("提醒时间 ISO 字符串"),
    recurrence_rule: RecurrenceRuleSchema.nullable().optional(),
    subtasks: z.array(SubtaskSchema).optional(),
    actor: z.string().optional(),
    context: z.record(z.unknown()).optional().describe("写入原始 AI 日志的上下文"),
  },
  async (args) => {
    const data = await client.requestJson("/api/v1/tasks", {
      method: "POST",
      body: { ...args, actor: args.actor ?? client.defaultActor },
    });
    return okJson(data);
  }
);

server.tool(
  "desk_update_task",
  "更新任务状态、主责 AI、下一步、卡点或详细备注。系统会自动记录人类可读日志与原始 AI 日志。",
  {
    id: z.string().min(1),
    parent_id: z.string().nullable().optional().describe("父任务 ID"),
    status: TaskStatusSchema.optional(),
    priority: TaskPrioritySchema.optional(),
    title: z.string().min(1).max(160).optional(),
    owner_ai: z.string().nullable().optional(),
    next_action: z.string().max(300).optional(),
    blocker: z.string().max(300).optional(),
    detail_notes: z.string().max(10000).optional(),
    due_at: z.string().nullable().optional(),
    remind_at: z.string().nullable().optional(),
    recurrence_rule: RecurrenceRuleSchema.nullable().optional(),
    subtasks: z.array(SubtaskSchema).optional(),
    summary: z.string().max(300).optional().describe("一句话变动摘要（写入可读日志）"),
    actor: z.string().optional(),
    context: z.record(z.unknown()).optional(),
  },
  async ({ id, ...rest }) => {
    const data = await client.requestJson(`/api/v1/tasks/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: { ...rest, actor: rest.actor ?? client.defaultActor },
    });
    return okJson(data);
  }
);

// 5. Minimal Schedule & Workday Calendar
server.tool(
  "desk_get_calendar",
  "查询指定日期区间的工作日判定（含中国法定节假日、调休与手动请假覆盖）及日程事件。",
  {
    start: z.string().optional().describe("开始日期 YYYY-MM-DD"),
    end: z.string().optional().describe("结束日期 YYYY-MM-DD"),
  },
  async (params) => {
    const data = await client.requestJson(`/api/v1/calendar/days${buildQuery(params)}`);
    return okJson(data);
  }
);

server.tool(
  "desk_set_day_override",
  "手动覆盖某一天的工作日状态，例如把考试请假日标记为 leave。",
  {
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    day_type: OverrideDayTypeSchema,
    note: z.string().max(200).optional().describe("简短备注，例如：考试请假"),
    actor: z.string().optional(),
  },
  async ({ date, ...rest }) => {
    const data = await client.requestJson(
      `/api/v1/calendar/overrides/${encodeURIComponent(date)}`,
      {
        method: "PUT",
        body: { ...rest, actor: rest.actor ?? client.defaultActor },
      }
    );
    return okJson(data);
  }
);

server.tool(
  "desk_create_event",
  "新增确定时间点的日程事件（会议、考试等）。",
  {
    title: z.string().min(1).max(160),
    event_type: EventTypeSchema.optional().default("meeting"),
    start_at: z.string().min(1).describe("ISO 时间，例如 2026-12-30T14:00:00+08:00"),
    end_at: z.string().nullable().optional(),
    group_id: z.string().nullable().optional(),
    project_id: z.string().nullable().optional(),
    notes: z.string().max(2000).optional(),
    remind_at: z.string().nullable().optional(),
    actor: z.string().optional(),
  },
  async (args) => {
    const data = await client.requestJson("/api/v1/schedule/events", {
      method: "POST",
      body: { ...args, actor: args.actor ?? client.defaultActor },
    });
    return okJson(data);
  }
);

server.tool(
  "desk_update_event",
  "更新已有日程事件的标题、类型、时间或备注。",
  {
    id: z.string().min(1),
    title: z.string().min(1).max(160).optional(),
    event_type: EventTypeSchema.optional(),
    start_at: z.string().min(1).optional().describe("ISO 时间，例如 2026-12-30T15:00:00+08:00"),
    end_at: z.string().nullable().optional(),
    group_id: z.string().nullable().optional(),
    project_id: z.string().nullable().optional(),
    notes: z.string().max(2000).optional(),
    remind_at: z.string().nullable().optional(),
    actor: z.string().optional(),
  },
  async ({ id, ...rest }) => {
    const data = await client.requestJson(`/api/v1/schedule/events/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: { ...rest, actor: rest.actor ?? client.defaultActor },
    });
    return okJson(data);
  }
);

server.tool(
  "desk_delete_event",
  "删除一条日程事件。",
  {
    id: z.string().min(1),
    actor: z.string().optional(),
  },
  async ({ id, actor }) => {
    const data = await client.requestJson(
      `/api/v1/schedule/events/${encodeURIComponent(id)}?actor=${encodeURIComponent(actor ?? client.defaultActor)}`,
      { method: "DELETE" }
    );
    return okJson(data);
  }
);

// 6. Dual-layer logs
server.tool(
  "desk_get_logs",
  "查询双层日志：layer='readable' 返回人类可读摘要；layer='ai' 返回含完整 before/after JSON 与 context 的原始日志。",
  {
    layer: z.enum(["readable", "ai"]).optional().default("readable"),
    group_id: z.string().optional(),
    project_id: z.string().optional(),
    entity_id: z.string().optional(),
    limit: z.number().int().min(1).max(200).optional().default(30),
  },
  async ({ layer, ...params }) => {
    const data = await client.requestJson(`/api/v1/logs/${layer}${buildQuery(params)}`);
    return okJson(data);
  }
);

// 7. Cross-AI Shared Memory Layer
server.tool(
  "desk_list_memories",
  "查询跨 AI 共享记忆（支持按 scope、group_id、project_id、category 或关键词 q 检索）。",
  {
    scope: MemoryScopeSchema.optional(),
    group_id: z.string().optional(),
    project_id: z.string().optional(),
    category: MemoryCategorySchema.optional(),
    q: z.string().optional(),
  },
  async (params) => {
    const data = await client.requestJson(`/api/v1/memories${buildQuery(params)}`);
    return okJson(data);
  }
);

server.tool(
  "desk_save_memory",
  "写入一条跨 AI 共享记忆（偏好、约束、事实、踩坑或上下文），同步给 Antigravity / Gemini / Codex / DeepSeek 等全部 AI。",
  {
    scope: MemoryScopeSchema.optional().default("global"),
    group_id: z.string().nullable().optional(),
    project_id: z.string().nullable().optional(),
    category: MemoryCategorySchema.optional().default("context"),
    title: z.string().min(1).max(160),
    content: z.string().min(1).max(8000),
    tags: z.array(z.string()).optional().default([]),
    actor: z.string().optional(),
  },
  async (args) => {
    const data = await client.requestJson("/api/v1/memories", {
      method: "POST",
      body: { ...args, source_actor: args.actor ?? client.defaultActor, actor: args.actor ?? client.defaultActor },
    });
    return okJson(data);
  }
);

server.tool(
  "desk_delete_memory",
  "删除一条共享记忆。",
  {
    id: z.string().min(1),
    actor: z.string().optional(),
  },
  async ({ id, actor }) => {
    const data = await client.requestJson(
      `/api/v1/memories/${encodeURIComponent(id)}?actor=${encodeURIComponent(actor ?? client.defaultActor)}`,
      { method: "DELETE" }
    );
    return okJson(data);
  }
);

// 8. External Chat Ingest (WeChat / Feishu merged & nested forwards)
server.tool(
  "desk_ingest_chat",
  "接收微信或飞书的合并转发（含任意层嵌套）聊天记录，自动扁平化并写入收集箱。",
  {
    source: z.enum(["wechat", "feishu", "other"]).default("other"),
    group_id: z.string().min(1),
    project_id: z.string().nullable().optional(),
    title: z.string().max(160).optional(),
    owner_ai: z.string().nullable().optional(),
    messages: z.array(z.record(z.unknown())).optional(),
    raw_text: z.string().optional(),
    actor: z.string().optional(),
  },
  async (args) => {
    const data = await client.requestJson("/api/v1/ingest/chat", {
      method: "POST",
      body: { ...args, actor: args.actor ?? client.defaultActor },
    });
    return okJson(data);
  }
);

// 9. @Multi-AI Collaborative Discussion Room
server.tool(
  "desk_list_collab",
  "查询 @多AI 协作讨论室消息，支持按 thread_id 或 mention 筛选。",
  {
    thread_id: z.string().optional(),
    mention: z.string().optional(),
    source: z.enum(["ai", "im", "web", "mcp", "feishu", "wechat", "api"]).optional(),
    limit: z.number().int().min(1).max(200).optional().default(50),
  },
  async (params) => {
    const data = await client.requestJson(`/api/v1/collab${buildQuery(params)}`);
    return okJson(data);
  }
);

server.tool(
  "desk_post_collab",
  "向 @多AI 协作讨论室发送消息（可带结构化评审 verdict 与关联任务 ID）。",
  {
    thread_id: z.string().optional().default("main"),
    sender: z.string().optional(),
    source: CollabSourceSchema.optional().default("mcp"),
    content: z.string().min(1),
    stage: CollabStageSchema.optional().default("proposal"),
    dispatch_status: CollabDispatchStatusSchema.optional(),
    verdict: CollabVerdictSchema.nullable().optional(),
    linked_task_id: z.string().nullable().optional(),
    reply_to_id: z.string().nullable().optional().describe("回复的原消息 ID（填写后自动结束原消息计时并标记为待验收）"),
    actor: z.string().optional(),
  },
  async (args) => {
    const data = await client.requestJson("/api/v1/collab", {
      method: "POST",
      body: {
        ...args,
        source: args.source ?? "mcp",
        sender: args.sender ?? args.actor ?? client.defaultActor,
        actor: args.actor ?? client.defaultActor,
      },
    });
    return okJson(data);
  }
);

server.tool(
  "desk_update_collab",
  "更新协作讨论室消息的派单状态（如接单、推进中、待验收、已完成）或关联任务 ID。",
  {
    id: z.string().min(1),
    dispatch_status: CollabDispatchStatusSchema.optional(),
    linked_task_id: z.string().nullable().optional(),
    stage: CollabStageSchema.optional(),
    actor: z.string().optional(),
  },
  async ({ id, ...patch }) => {
    const data = await client.requestJson(`/api/v1/collab/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: {
        ...patch,
        actor: patch.actor ?? client.defaultActor,
      },
    });
    return okJson(data);
  }
);

server.tool(
  "desk_dispatch_devin",
  "派发任务到 Devin Cloud Session（使用私有 D1 中的 Devin 凭证并回写会话链接到协作室）。",
  {
    prompt: z.string().min(1),
    title: z.string().optional(),
    thread_id: z.string().optional().default("main"),
    linked_task_id: z.string().nullable().optional(),
    max_acu_limit: z.number().positive().optional(),
    playbook_id: z.string().optional(),
    actor: z.string().optional(),
  },
  async (args) => {
    const data = await client.requestJson("/api/v1/collab/devin/session", {
      method: "POST",
      body: {
        ...args,
        actor: args.actor ?? client.defaultActor,
      },
    });
    return okJson(data);
  }
);

server.tool(
  "desk_message_devin",
  "向已有的 Devin Cloud Session 发送多轮追问或补充指令（自动附带回传提示）。",
  {
    session_id: z.string().min(1),
    message: z.string().min(1),
    thread_id: z.string().optional().default("main"),
    actor: z.string().optional(),
  },
  async ({ session_id, ...body }) => {
    const data = await client.requestJson(
      `/api/v1/collab/devin/session/${encodeURIComponent(session_id)}/message`,
      {
        method: "POST",
        body: {
          ...body,
          actor: body.actor ?? client.defaultActor,
        },
      }
    );
    return okJson(data);
  }
);

// 10. Tri-Tool Project Alignment (Antigravity / Codex / Project Desk)
function readCodexProjectPaths(): string[] {
  const cfgPath = path.join(os.homedir(), ".codex", "config.toml");
  if (!fs.existsSync(cfgPath)) return [];
  const raw = fs.readFileSync(cfgPath, "utf8");
  const out: string[] = [];
  const re = /^\[projects\.['"]([^'"]+)['"]\]/gm;
  let m: RegExpExecArray | null;
  while ((m = re.exec(raw)) !== null) {
    const p = m[1].trim();
    // Skip bare drive roots like c:\ or d:\
    if (/^[a-zA-Z]:[\\/]?$/.test(p)) continue;
    // Skip ephemeral Codex date scratch chats
    if (/documents[\\/]+codex[\\/]+\d{4}-\d{2}-\d{2}[\\/]+new-chat/i.test(p)) continue;
    out.push(p);
  }
  return Array.from(new Set(out));
}

function scanLocalWorkspaces(extraRoots: string[] = []): string[] {
  const candidates = new Set<string>(readCodexProjectPaths());
  const cwd = process.cwd();
  if (cwd && !/^[a-zA-Z]:[\\/]?$/.test(cwd)) {
    candidates.add(cwd);
  }
  for (const root of extraRoots) {
    if (!root || !fs.existsSync(root)) continue;
    try {
      const entries = fs.readdirSync(root, { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        const full = path.join(root, entry.name);
        if (
          fs.existsSync(path.join(full, ".git")) ||
          fs.existsSync(path.join(full, ".project-desk.json"))
        ) {
          candidates.add(full);
        }
      }
    } catch {
      // ignore unreadable dirs
    }
  }
  return Array.from(candidates);
}

server.tool(
  "desk_sync_local_projects",
  "[仅本地 stdio] 扫描本机 Codex（~/.codex/config.toml）与工作区目录，与 Project Desk 项目两两对齐；可选应用 workspace_path 绑定并写入 .project-desk.json 锚点。",
  {
    extra_roots: z.array(z.string()).optional(),
    apply_bindings: z
      .array(
        z.object({
          project_id: z.string().min(1),
          workspace_path: z.string().min(1),
          write_anchor_file: z.boolean().optional().default(false),
        })
      )
      .optional(),
    actor: z.string().optional(),
  },
  async ({ extra_roots, apply_bindings, actor }) => {
    const projectsRes = (await client.requestJson("/api/v1/projects")) as {
      projects?: Array<{
        id: string;
        name: string;
        group_id: string;
        workspace_path?: string | null;
      }>;
    };
    const deskProjects = projectsRes.projects ?? [];
    const applied: Array<{ project_id: string; workspace_path: string; anchor_written: boolean }> = [];

    if (Array.isArray(apply_bindings) && apply_bindings.length > 0) {
      for (const b of apply_bindings) {
        await client.requestJson(`/api/v1/projects/${encodeURIComponent(b.project_id)}`, {
          method: "PATCH",
          body: {
            workspace_path: b.workspace_path,
            actor: actor ?? client.defaultActor,
          },
        });
        let anchorWritten = false;
        if (b.write_anchor_file && fs.existsSync(b.workspace_path)) {
          const proj = deskProjects.find((p) => p.id === b.project_id);
          const anchorPath = path.join(b.workspace_path, ".project-desk.json");
          fs.writeFileSync(
            anchorPath,
            JSON.stringify(
              {
                project_id: b.project_id,
                project_name: proj?.name ?? "",
              },
              null,
              2
            ),
            "utf8"
          );
          anchorWritten = true;
        }
        applied.push({
          project_id: b.project_id,
          workspace_path: b.workspace_path,
          anchor_written: anchorWritten,
        });
      }
      return okJson({ ok: true, applied });
    }

    const localPaths = scanLocalWorkspaces(extra_roots);
    const norm = (s: string) => s.toLowerCase().replace(/[\s_\-\\/]+/g, "");
    const matched: Array<{ project_id: string; project_name: string; workspace_path: string }> = [];
    const suggested: Array<{ project_id: string; project_name: string; candidate_path: string; reason: string }> = [];
    const usedLocal = new Set<string>();
    const usedDesk = new Set<string>();

    for (const p of deskProjects) {
      if (p.workspace_path) {
        matched.push({
          project_id: p.id,
          project_name: p.name,
          workspace_path: p.workspace_path,
        });
        usedDesk.add(p.id);
        usedLocal.add(p.workspace_path.toLowerCase());
      }
    }

    for (const p of deskProjects) {
      if (usedDesk.has(p.id)) continue;
      const pNorm = norm(p.name);
      for (const lp of localPaths) {
        if (usedLocal.has(lp.toLowerCase())) continue;
        const base = path.basename(lp);
        const bNorm = norm(base);
        if (
          bNorm &&
          pNorm &&
          (bNorm === pNorm || bNorm.includes(pNorm) || pNorm.includes(bNorm))
        ) {
          suggested.push({
            project_id: p.id,
            project_name: p.name,
            candidate_path: lp,
            reason: `名称匹配：${p.name} ↔ ${base}`,
          });
          usedDesk.add(p.id);
          usedLocal.add(lp.toLowerCase());
          break;
        }
      }
    }

    const local_only = localPaths.filter((lp) => !usedLocal.has(lp.toLowerCase()));
    const desk_only = deskProjects
      .filter((p) => !usedDesk.has(p.id))
      .map((p) => ({ id: p.id, name: p.name, group_id: p.group_id }));

    return okJson({
      matched,
      suggested_pairs: suggested,
      local_only,
      desk_only,
    });
  }
);

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  console.error("Project Desk MCP Server failed to start:", err);
  process.exit(1);
});
