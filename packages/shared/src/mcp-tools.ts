/**
 * Canonical MCP tool definitions shared between:
 * - Online Remote MCP (`apps/api/src/routes/mcp.ts`)
 * - Local stdio MCP (`packages/mcp-server/src/index.ts`, which additionally registers local-fs `desk_sync_local_projects`)
 *
 * Pure JSON Schema data with zero runtime dependencies so it works cleanly in
 * Cloudflare Workers, Node.js, and TypeScript test runners.
 */

export interface SharedMcpToolDef {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

const TASK_STATUS_ENUM = ["inbox", "todo", "in_progress", "blocked", "review", "done"] as const;
const TASK_PRIORITY_ENUM = ["p0", "p1", "p2", "p3"] as const;
const PROJECT_STATUS_ENUM = ["active", "paused", "completed", "archived"] as const;
const EVENT_TYPE_ENUM = ["meeting", "exam", "milestone", "other"] as const;
const OVERRIDE_DAY_TYPE_ENUM = ["leave", "workday", "holiday", "rest"] as const;
const MEMORY_SCOPE_ENUM = ["global", "group", "project"] as const;
const MEMORY_CATEGORY_ENUM = ["preference", "constraint", "fact", "pitfall", "context"] as const;
const COLLAB_STAGE_ENUM = ["proposal", "review", "action", "note"] as const;
const COLLAB_SOURCE_ENUM = ["web", "mcp", "feishu", "wechat", "api"] as const;
const COLLAB_LIST_SOURCE_ENUM = ["ai", "im", "web", "mcp", "feishu", "wechat", "api"] as const;
const COLLAB_DISPATCH_STATUS_ENUM = [
  "none",
  "pending",
  "in_progress",
  "review",
  "failed",
  "done",
] as const;

export const SHARED_MCP_TOOLS: readonly SharedMcpToolDef[] = [
  {
    name: "desk_get_snapshot",
    description:
      "一次抓取项目组、项目（简报与决策）、任务、共享记忆、近期工作日与日程、最近可读日志，用于 AI 秒级同步全局上下文。",
    inputSchema: {
      type: "object",
      properties: {
        group_id: { type: "string", description: "按项目组 ID 筛选" },
        project_id: { type: "string", description: "按项目 ID 筛选" },
        include_done: { type: "boolean", default: false, description: "是否包含已完成任务" },
        days: { type: "number", default: 14, description: "向后查询多少天的日历与日程（1-60）" },
        format: { type: "string", enum: ["markdown", "json"], default: "markdown" },
      },
    },
  },
  {
    name: "desk_list_groups",
    description: "列出全部项目组（如 Work、Daily）。",
    inputSchema: {
      type: "object",
      properties: {
        include_archived: { type: "boolean", default: false },
      },
    },
  },
  {
    name: "desk_create_group",
    description: "新建项目组（部门/工作域）。",
    inputSchema: {
      type: "object",
      required: ["name"],
      properties: {
        name: { type: "string" },
        description: { type: "string" },
        color: { type: "string" },
        sort_order: { type: "number" },
        actor: { type: "string" },
      },
    },
  },
  {
    name: "desk_create_project",
    description: "在指定项目组下新建项目，建议填写简短 brief 供其他 AI 快速理解背景。",
    inputSchema: {
      type: "object",
      required: ["group_id", "name"],
      properties: {
        group_id: { type: "string" },
        name: { type: "string" },
        status: { type: "string", enum: [...PROJECT_STATUS_ENUM] },
        brief: { type: "string" },
        repo_url: { type: ["string", "null"] },
        workspace_path: { type: ["string", "null"] },
        sort_order: { type: "number" },
        actor: { type: "string" },
      },
    },
  },
  {
    name: "desk_update_project",
    description: "更新项目信息、所属分组、简报或本地工作区绑定路径（workspace_path）。",
    inputSchema: {
      type: "object",
      required: ["id"],
      properties: {
        id: { type: "string" },
        group_id: { type: "string" },
        name: { type: "string" },
        status: { type: "string", enum: [...PROJECT_STATUS_ENUM] },
        brief: { type: "string" },
        repo_url: { type: ["string", "null"] },
        workspace_path: { type: ["string", "null"] },
        sort_order: { type: "number" },
        actor: { type: "string" },
      },
    },
  },
  {
    name: "desk_add_decision",
    description: "为项目新增一条「已敲定决策」，避免后续其他 AI 重复推翻已确认方案。",
    inputSchema: {
      type: "object",
      required: ["project_id", "title", "decision"],
      properties: {
        project_id: { type: "string" },
        title: { type: "string" },
        decision: { type: "string" },
        rationale: { type: "string" },
        decided_by: { type: "string" },
        actor: { type: "string" },
      },
    },
  },
  {
    name: "desk_list_tasks",
    description: "按项目组、项目、状态或主责 AI 查询任务列表。",
    inputSchema: {
      type: "object",
      properties: {
        group_id: { type: "string" },
        project_id: { type: "string" },
        status: { type: "string", enum: [...TASK_STATUS_ENUM] },
        owner_ai: { type: "string" },
        include_done: { type: "boolean", default: false },
      },
    },
  },
  {
    name: "desk_create_task",
    description: "新建任务。骨架外露：title 与 next_action 保持简短，长内容放 detail_notes。",
    inputSchema: {
      type: "object",
      required: ["group_id", "title"],
      properties: {
        group_id: { type: "string" },
        project_id: { type: ["string", "null"] },
        parent_id: { type: ["string", "null"], description: "父任务 ID，用于构建多层任务树" },
        title: { type: "string" },
        status: { type: "string", enum: [...TASK_STATUS_ENUM], default: "todo" },
        priority: { type: "string", enum: [...TASK_PRIORITY_ENUM], default: "p2" },
        owner_ai: { type: ["string", "null"], description: "antigravity / gemini / codex / devin / deepseek / human" },
        next_action: { type: "string" },
        blocker: { type: "string" },
        detail_notes: { type: "string" },
        due_at: { type: ["string", "null"] },
        remind_at: { type: ["string", "null"] },
        recurrence_rule: { type: ["object", "null"] },
        subtasks: { type: "array", items: { type: "object" } },
        actor: { type: "string" },
        context: { type: "object", description: "写入原始 AI 日志的上下文" },
      },
    },
  },
  {
    name: "desk_update_task",
    description: "更新任务状态、主责 AI、下一步、卡点、时间、子任务或备注。",
    inputSchema: {
      type: "object",
      required: ["id"],
      properties: {
        id: { type: "string" },
        parent_id: { type: ["string", "null"] },
        status: { type: "string", enum: [...TASK_STATUS_ENUM] },
        priority: { type: "string", enum: [...TASK_PRIORITY_ENUM] },
        title: { type: "string" },
        owner_ai: { type: ["string", "null"] },
        next_action: { type: "string" },
        blocker: { type: "string" },
        detail_notes: { type: "string" },
        due_at: { type: ["string", "null"] },
        remind_at: { type: ["string", "null"] },
        recurrence_rule: { type: ["object", "null"] },
        subtasks: { type: "array", items: { type: "object" } },
        summary: { type: "string", description: "一句话变动摘要（写入可读日志）" },
        actor: { type: "string" },
        context: { type: "object" },
      },
    },
  },
  {
    name: "desk_get_calendar",
    description: "查询工作日历（法定节假日、调休与手动请假覆盖）及日程事件。",
    inputSchema: {
      type: "object",
      properties: {
        start: { type: "string", description: "开始日期 YYYY-MM-DD" },
        end: { type: "string", description: "结束日期 YYYY-MM-DD" },
      },
    },
  },
  {
    name: "desk_set_day_override",
    description: "手动覆盖某一天的工作日状态（例如标记考试请假为 leave）。",
    inputSchema: {
      type: "object",
      required: ["date", "day_type"],
      properties: {
        date: { type: "string", description: "日期 YYYY-MM-DD" },
        day_type: { type: "string", enum: [...OVERRIDE_DAY_TYPE_ENUM] },
        note: { type: "string" },
        actor: { type: "string" },
      },
    },
  },
  {
    name: "desk_create_event",
    description: "新增确定时间点的日程事件（会议、考试、里程碑等）。",
    inputSchema: {
      type: "object",
      required: ["title", "start_at"],
      properties: {
        title: { type: "string" },
        event_type: { type: "string", enum: [...EVENT_TYPE_ENUM], default: "meeting" },
        start_at: { type: "string" },
        end_at: { type: ["string", "null"] },
        group_id: { type: ["string", "null"] },
        project_id: { type: ["string", "null"] },
        notes: { type: "string" },
        remind_at: { type: ["string", "null"] },
        actor: { type: "string" },
      },
    },
  },
  {
    name: "desk_update_event",
    description: "更新已有日程事件的标题、类型、时间或备注。",
    inputSchema: {
      type: "object",
      required: ["id"],
      properties: {
        id: { type: "string" },
        title: { type: "string" },
        event_type: { type: "string", enum: [...EVENT_TYPE_ENUM] },
        start_at: { type: "string" },
        end_at: { type: ["string", "null"] },
        group_id: { type: ["string", "null"] },
        project_id: { type: ["string", "null"] },
        notes: { type: "string" },
        remind_at: { type: ["string", "null"] },
        actor: { type: "string" },
      },
    },
  },
  {
    name: "desk_delete_event",
    description: "删除一条日程事件。",
    inputSchema: {
      type: "object",
      required: ["id"],
      properties: {
        id: { type: "string" },
        actor: { type: "string" },
      },
    },
  },
  {
    name: "desk_get_logs",
    description: "查询双层日志（readable 人类可读摘要，或 ai 完整原始日志）。",
    inputSchema: {
      type: "object",
      properties: {
        layer: { type: "string", enum: ["readable", "ai"], default: "readable" },
        group_id: { type: "string" },
        project_id: { type: "string" },
        entity_id: { type: "string" },
        limit: { type: "number", default: 30 },
      },
    },
  },
  {
    name: "desk_list_memories",
    description: "查询跨 AI 共享记忆（global / group / project）。",
    inputSchema: {
      type: "object",
      properties: {
        scope: { type: "string", enum: [...MEMORY_SCOPE_ENUM] },
        group_id: { type: "string" },
        project_id: { type: "string" },
        category: { type: "string", enum: [...MEMORY_CATEGORY_ENUM] },
        q: { type: "string" },
      },
    },
  },
  {
    name: "desk_save_memory",
    description: "写入一条跨 AI 共享记忆（偏好、约束、事实、踩坑或上下文）。",
    inputSchema: {
      type: "object",
      required: ["title", "content"],
      properties: {
        scope: { type: "string", enum: [...MEMORY_SCOPE_ENUM], default: "global" },
        group_id: { type: ["string", "null"] },
        project_id: { type: ["string", "null"] },
        category: { type: "string", enum: [...MEMORY_CATEGORY_ENUM], default: "context" },
        title: { type: "string" },
        content: { type: "string" },
        tags: { type: "array", items: { type: "string" }, default: [] },
        actor: { type: "string" },
      },
    },
  },
  {
    name: "desk_delete_memory",
    description: "删除一条共享记忆。",
    inputSchema: {
      type: "object",
      required: ["id"],
      properties: {
        id: { type: "string" },
        actor: { type: "string" },
      },
    },
  },
  {
    name: "desk_ingest_chat",
    description: "接收微信 / 飞书合并转发（支持任意层嵌套）聊天记录，自动扁平化并入库收集箱。",
    inputSchema: {
      type: "object",
      required: ["source", "group_id"],
      properties: {
        source: { type: "string", enum: ["wechat", "feishu", "other"], default: "other" },
        group_id: { type: "string" },
        project_id: { type: ["string", "null"] },
        title: { type: "string" },
        owner_ai: { type: ["string", "null"] },
        messages: { type: "array", items: { type: "object" } },
        raw_text: { type: "string" },
        actor: { type: "string" },
      },
    },
  },
  {
    name: "desk_list_collab",
    description: "查询 @多AI 协作讨论室消息，支持按 thread_id 或 mention 筛选。",
    inputSchema: {
      type: "object",
      properties: {
        thread_id: { type: "string" },
        mention: { type: "string" },
        source: { type: "string", enum: [...COLLAB_LIST_SOURCE_ENUM] },
        limit: { type: "number", default: 50 },
      },
    },
  },
  {
    name: "desk_post_collab",
    description: "向 @多AI 协作讨论室发送消息（可带结构化评审 verdict 与关联任务 ID）。",
    inputSchema: {
      type: "object",
      required: ["content"],
      properties: {
        thread_id: { type: "string", default: "main" },
        sender: { type: "string", description: "发送者标识，省略时默认使用 actor 或调用方身份" },
        source: { type: "string", enum: [...COLLAB_SOURCE_ENUM], default: "mcp" },
        content: { type: "string" },
        stage: { type: "string", enum: [...COLLAB_STAGE_ENUM], default: "proposal" },
        dispatch_status: { type: "string", enum: [...COLLAB_DISPATCH_STATUS_ENUM] },
        verdict: { type: ["object", "null"] },
        linked_task_id: { type: ["string", "null"] },
        reply_to_id: {
          type: ["string", "null"],
          description: "回复的原消息 ID（填写后自动结束原消息计时并标记为待验收）",
        },
        actor: { type: "string" },
      },
    },
  },
  {
    name: "desk_update_collab",
    description: "更新协作讨论室消息的派单状态（如接单、推进中、待验收、失败、已完成）或关联任务 ID。",
    inputSchema: {
      type: "object",
      required: ["id"],
      properties: {
        id: { type: "string" },
        dispatch_status: { type: "string", enum: [...COLLAB_DISPATCH_STATUS_ENUM] },
        linked_task_id: { type: ["string", "null"] },
        stage: { type: "string", enum: [...COLLAB_STAGE_ENUM] },
        actor: { type: "string" },
      },
    },
  },
  {
    name: "desk_dispatch_devin",
    description: "派发任务到 Devin Cloud Session（自动使用私有 D1 中的 Devin 凭证并回写会话链接到协作室）。",
    inputSchema: {
      type: "object",
      required: ["prompt"],
      properties: {
        prompt: { type: "string" },
        title: { type: "string" },
        thread_id: { type: "string", default: "main" },
        linked_task_id: { type: ["string", "null"] },
        max_acu_limit: { type: "number" },
        playbook_id: { type: "string" },
        actor: { type: "string" },
      },
    },
  },
  {
    name: "desk_message_devin",
    description: "向已有的 Devin Cloud Session 发送多轮追问或补充指令（自动附带回传提示）。",
    inputSchema: {
      type: "object",
      required: ["session_id", "message"],
      properties: {
        session_id: { type: "string" },
        message: { type: "string" },
        thread_id: { type: "string", default: "main" },
        actor: { type: "string" },
      },
    },
  },
];
