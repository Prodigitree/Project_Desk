import { Hono } from "hono";
import type { Env } from "../db.ts";

interface JsonRpcRequest {
  jsonrpc: "2.0";
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

const MCP_TOOLS = [
  {
    name: "desk_get_snapshot",
    description:
      "一次抓取项目组、项目（简报与决策）、任务、共享记忆、近期工作日与日程、最近可读日志，用于 AI 秒级同步全局上下文。",
    inputSchema: {
      type: "object",
      properties: {
        group_id: { type: "string" },
        project_id: { type: "string" },
        include_done: { type: "boolean", default: false },
        days: { type: "number", default: 14 },
        format: { type: "string", enum: ["markdown", "json"], default: "markdown" },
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
        status: { type: "string", enum: ["inbox", "todo", "in_progress", "blocked", "review", "done"] },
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
        project_id: { type: "string" },
        parent_id: { type: "string", description: "父任务 ID，用于构建多层任务树" },
        title: { type: "string" },
        status: { type: "string", enum: ["inbox", "todo", "in_progress", "blocked", "review", "done"] },
        priority: { type: "string", enum: ["p0", "p1", "p2", "p3"] },
        owner_ai: { type: "string", description: "antigravity / gemini / codex / deepseek / human" },
        next_action: { type: "string" },
        blocker: { type: "string" },
        detail_notes: { type: "string" },
        due_at: { type: "string" },
        remind_at: { type: "string" },
        actor: { type: "string" },
      },
    },
  },
  {
    name: "desk_update_task",
    description: "更新任务状态、主责 AI、下一步或卡点。",
    inputSchema: {
      type: "object",
      required: ["id"],
      properties: {
        id: { type: "string" },
        parent_id: { type: "string" },
        status: { type: "string", enum: ["inbox", "todo", "in_progress", "blocked", "review", "done"] },
        priority: { type: "string", enum: ["p0", "p1", "p2", "p3"] },
        title: { type: "string" },
        owner_ai: { type: "string" },
        next_action: { type: "string" },
        blocker: { type: "string" },
        detail_notes: { type: "string" },
        summary: { type: "string" },
        actor: { type: "string" },
      },
    },
  },
  {
    name: "desk_list_memories",
    description: "查询跨 AI 共享记忆（global / group / project）。",
    inputSchema: {
      type: "object",
      properties: {
        scope: { type: "string", enum: ["global", "group", "project"] },
        group_id: { type: "string" },
        project_id: { type: "string" },
        category: { type: "string", enum: ["preference", "constraint", "fact", "pitfall", "context"] },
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
        scope: { type: "string", enum: ["global", "group", "project"], default: "global" },
        group_id: { type: "string" },
        project_id: { type: "string" },
        category: { type: "string", enum: ["preference", "constraint", "fact", "pitfall", "context"], default: "context" },
        title: { type: "string" },
        content: { type: "string" },
        tags: { type: "array", items: { type: "string" } },
        actor: { type: "string" },
      },
    },
  },
  {
    name: "desk_ingest_chat",
    description: "接收微信 / 飞书合并转发（支持任意层嵌套）聊天记录，自动拆解入库收集箱。",
    inputSchema: {
      type: "object",
      required: ["source", "group_id"],
      properties: {
        source: { type: "string", enum: ["wechat", "feishu", "other"] },
        group_id: { type: "string" },
        project_id: { type: "string" },
        title: { type: "string" },
        owner_ai: { type: "string" },
        messages: { type: "array", items: { type: "object" } },
        raw_text: { type: "string" },
        actor: { type: "string" },
      },
    },
  },
  {
    name: "desk_get_calendar",
    description: "查询工作日历（法定节假日、调休与手动请假覆盖）及日程事件。",
    inputSchema: {
      type: "object",
      properties: {
        start: { type: "string" },
        end: { type: "string" },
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
        date: { type: "string" },
        day_type: { type: "string", enum: ["leave", "workday", "holiday", "rest"] },
        note: { type: "string" },
        actor: { type: "string" },
      },
    },
  },
  {
    name: "desk_get_logs",
    description: "查询双层日志（readable 或 ai）。",
    inputSchema: {
      type: "object",
      properties: {
        layer: { type: "string", enum: ["readable", "ai"], default: "readable" },
        entity_id: { type: "string" },
        limit: { type: "number", default: 30 },
      },
    },
  },
  {
    name: "desk_list_groups",
    description: "列出全部项目组。",
    inputSchema: {
      type: "object",
      properties: {
        include_archived: { type: "boolean", default: false },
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
        event_type: { type: "string", enum: ["meeting", "exam", "milestone", "other"], default: "meeting" },
        start_at: { type: "string" },
        end_at: { type: "string" },
        group_id: { type: "string" },
        project_id: { type: "string" },
        notes: { type: "string" },
        remind_at: { type: "string" },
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
        event_type: { type: "string", enum: ["meeting", "exam", "milestone", "other"] },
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
    name: "desk_list_collab",
    description: "查询 @多AI 协作讨论室消息，支持按 thread_id 或 mention 筛选。",
    inputSchema: {
      type: "object",
      properties: {
        thread_id: { type: "string" },
        mention: { type: "string" },
        source: { type: "string", enum: ["ai", "im", "web", "mcp", "feishu", "wechat", "api"] },
        limit: { type: "number", default: 50 },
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
    description: "在指定项目组下新建项目。",
    inputSchema: {
      type: "object",
      required: ["group_id", "name"],
      properties: {
        group_id: { type: "string" },
        name: { type: "string" },
        status: { type: "string", enum: ["active", "paused", "completed", "archived"] },
        brief: { type: "string" },
        repo_url: { type: "string" },
        workspace_path: { type: "string" },
        sort_order: { type: "number" },
        actor: { type: "string" },
      },
    },
  },
  {
    name: "desk_update_project",
    description: "更新项目信息、简报或本地工作区绑定路径（workspace_path）。",
    inputSchema: {
      type: "object",
      required: ["id"],
      properties: {
        id: { type: "string" },
        group_id: { type: "string" },
        name: { type: "string" },
        status: { type: "string", enum: ["active", "paused", "completed", "archived"] },
        brief: { type: "string" },
        repo_url: { type: "string" },
        workspace_path: { type: "string" },
        sort_order: { type: "number" },
        actor: { type: "string" },
      },
    },
  },
  {
    name: "desk_add_decision",
    description: "为项目新增一条关键决策记录。",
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
    name: "desk_delete_memory",
    description: "删除一条已失效的共享记忆。",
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
    name: "desk_post_collab",
    description: "向 @多AI 协作讨论室发送消息（可带结构化评审 verdict 与关联任务 ID）。",
    inputSchema: {
      type: "object",
      required: ["sender", "content"],
      properties: {
        thread_id: { type: "string", default: "main" },
        sender: { type: "string" },
        source: { type: "string", enum: ["web", "mcp", "feishu", "wechat", "api"], default: "mcp" },
        content: { type: "string" },
        stage: { type: "string", enum: ["proposal", "review", "action", "note"], default: "proposal" },
        dispatch_status: { type: "string", enum: ["none", "pending", "in_progress", "review", "done"] },
        verdict: { type: "object" },
        linked_task_id: { type: "string" },
        reply_to_id: {
          type: "string",
          description: "回复的原消息 ID（填写后自动结束原消息计时并标记为待验收）",
        },
        actor: { type: "string" },
      },
    },
  },
  {
    name: "desk_update_collab",
    description: "更新协作讨论室消息的派单状态（如接单、推进中、待验收、已完成）或关联任务 ID。",
    inputSchema: {
      type: "object",
      required: ["id"],
      properties: {
        id: { type: "string" },
        dispatch_status: { type: "string", enum: ["none", "pending", "in_progress", "review", "done"] },
        linked_task_id: { type: "string" },
        stage: { type: "string", enum: ["proposal", "review", "action", "note"] },
        actor: { type: "string" },
      },
    },
  },
  {
    name: "desk_dispatch_devin",
    description: "派发任务到 Devin Cloud Session（自动使用私有 D1 中的 Devin Key 与 Org ID，回写会话链接到协作室）。",
    inputSchema: {
      type: "object",
      required: ["prompt"],
      properties: {
        prompt: { type: "string" },
        title: { type: "string" },
        thread_id: { type: "string", default: "main" },
        linked_task_id: { type: "string" },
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
] as const;

function buildQs(params: Record<string, unknown>, keys: string[]): string {
  const qs = new URLSearchParams();
  for (const k of keys) {
    const v = params[k];
    if (v !== undefined && v !== null && v !== "") {
      qs.set(k, String(v));
    }
  }
  const s = qs.toString();
  return s ? `?${s}` : "";
}

export function createMcpRouter(appRef: {
  request: (
    input: RequestInfo | URL,
    requestInit?: RequestInit,
    Env?: Env
  ) => Response | Promise<Response>;
}) {
  const mcpRouter = new Hono<{ Bindings: Env }>();

  const handleGet = (c: {
    json: (data: unknown) => Response;
  }) =>
    c.json({
      ok: true,
      name: "project-desk-online-mcp",
      version: "0.25.14",
      protocol: "streamable-http-jsonrpc",
      tools_count: MCP_TOOLS.length,
    });

  const handlePost = async (c: any) => {
    const rpc = (await c.req.json().catch(() => null)) as JsonRpcRequest | null;
    if (!rpc || rpc.jsonrpc !== "2.0" || !rpc.method) {
      return c.json(
        { jsonrpc: "2.0", id: null, error: { code: -32600, message: "Invalid JSON-RPC request" } },
        400
      );
    }

    const id = rpc.id ?? null;

    if (rpc.method === "initialize") {
      const protocolVersion =
        typeof rpc.params?.protocolVersion === "string" && rpc.params.protocolVersion
          ? rpc.params.protocolVersion
          : "2024-11-05";
      return c.json({
        jsonrpc: "2.0",
        id,
        result: {
          protocolVersion,
          capabilities: { tools: {} },
          serverInfo: { name: "project-desk-online-mcp", version: "0.25.14" },
        },
      });
    }

    if (rpc.method.startsWith("notifications/")) {
      if (rpc.id === undefined) {
        return c.body(null, 202);
      }
      return c.json({ jsonrpc: "2.0", id, result: {} });
    }

    if (rpc.method === "ping") {
      return c.json({ jsonrpc: "2.0", id, result: {} });
    }

    if (rpc.method === "tools/list") {
      return c.json({
        jsonrpc: "2.0",
        id,
        result: { tools: MCP_TOOLS },
      });
    }

    if (rpc.method === "tools/call") {
      const name = String(rpc.params?.name ?? "");
      const args = (rpc.params?.arguments ?? {}) as Record<string, unknown>;
      const urlToken = c.req.query("token") ?? c.req.param("token") ?? "";
      const authHeader =
        c.req.header("authorization") || (urlToken ? `Bearer ${urlToken}` : "");

      const callInternal = async (
        path: string,
        method = "GET",
        body?: unknown
      ): Promise<Response> => {
        const headers: Record<string, string> = {};
        if (authHeader) headers["Authorization"] = authHeader;
        if (body !== undefined) headers["Content-Type"] = "application/json";
        return appRef.request(`https://internal.local${path}`, {
          method,
          headers,
          body: body !== undefined ? JSON.stringify(body) : undefined,
        }, c.env);
      };

      try {
        let res: Response;
        switch (name) {
          case "desk_get_snapshot":
            res = await callInternal(
              `/api/v1/snapshot${buildQs({ format: "markdown", ...args }, ["group_id", "project_id", "include_done", "days", "format"])}`
            );
            break;
          case "desk_list_tasks":
            res = await callInternal(
              `/api/v1/tasks${buildQs(args, ["group_id", "project_id", "status", "owner_ai", "include_done"])}`
            );
            break;
          case "desk_create_task":
            res = await callInternal("/api/v1/tasks", "POST", args);
            break;
          case "desk_update_task": {
            const { id: taskId, ...rest } = args;
            res = await callInternal(
              `/api/v1/tasks/${encodeURIComponent(String(taskId))}`,
              "PATCH",
              rest
            );
            break;
          }
          case "desk_list_memories":
            res = await callInternal(
              `/api/v1/memories${buildQs(args, ["scope", "group_id", "project_id", "category", "q"])}`
            );
            break;
          case "desk_save_memory":
            res = await callInternal("/api/v1/memories", "POST", args);
            break;
          case "desk_ingest_chat":
            res = await callInternal("/api/v1/ingest/chat", "POST", args);
            break;
          case "desk_get_calendar":
            res = await callInternal(
              `/api/v1/calendar/days${buildQs(args, ["start", "end"])}`
            );
            break;
          case "desk_set_day_override": {
            const { date, ...rest } = args;
            res = await callInternal(
              `/api/v1/calendar/overrides/${encodeURIComponent(String(date))}`,
              "PUT",
              rest
            );
            break;
          }
          case "desk_get_logs": {
            const layer = args.layer === "ai" ? "ai" : "readable";
            res = await callInternal(
              `/api/v1/logs/${layer}${buildQs(args, ["entity_id", "limit"])}`
            );
            break;
          }
          case "desk_list_groups":
            res = await callInternal(
              `/api/v1/groups${buildQs(args, ["include_archived"])}`
            );
            break;
          case "desk_create_group":
            res = await callInternal("/api/v1/groups", "POST", args);
            break;
          case "desk_create_project":
            res = await callInternal("/api/v1/projects", "POST", args);
            break;
          case "desk_update_project": {
            const { id: projId, ...patch } = args;
            res = await callInternal(
              `/api/v1/projects/${encodeURIComponent(String(projId ?? ""))}`,
              "PATCH",
              patch
            );
            break;
          }
          case "desk_add_decision": {
            const { project_id: projId, ...body } = args;
            res = await callInternal(
              `/api/v1/projects/${encodeURIComponent(String(projId ?? ""))}/decisions`,
              "POST",
              body
            );
            break;
          }
          case "desk_delete_memory":
            res = await callInternal(
              `/api/v1/memories/${encodeURIComponent(String(args.id ?? ""))}`,
              "DELETE"
            );
            break;
          case "desk_create_event":
            res = await callInternal("/api/v1/schedule/events", "POST", args);
            break;
          case "desk_update_event": {
            const { id: eventId, ...patch } = args;
            res = await callInternal(
              `/api/v1/schedule/events/${encodeURIComponent(String(eventId ?? ""))}`,
              "PATCH",
              patch
            );
            break;
          }
          case "desk_delete_event": {
            const { id: eventId, ...rest } = args;
            res = await callInternal(
              `/api/v1/schedule/events/${encodeURIComponent(String(eventId ?? ""))}${buildQs(rest, ["actor"])}`,
              "DELETE"
            );
            break;
          }
          case "desk_list_collab":
            res = await callInternal(
              `/api/v1/collab${buildQs(args, ["thread_id", "mention", "source", "limit"])}`
            );
            break;
          case "desk_post_collab":
            res = await callInternal("/api/v1/collab", "POST", { source: "mcp", ...args });
            break;
          case "desk_update_collab": {
            const { id: msgId, ...patch } = args;
            res = await callInternal(
              `/api/v1/collab/${encodeURIComponent(String(msgId ?? ""))}`,
              "PATCH",
              patch
            );
            break;
          }
          case "desk_dispatch_devin":
            res = await callInternal("/api/v1/collab/devin/session", "POST", args);
            break;
          case "desk_message_devin": {
            const { session_id: sid, ...msgBody } = args;
            res = await callInternal(
              `/api/v1/collab/devin/session/${encodeURIComponent(String(sid ?? ""))}/message`,
              "POST",
              msgBody
            );
            break;
          }
          default:
            return c.json({
              jsonrpc: "2.0",
              id,
              error: { code: -32601, message: `Unknown tool: ${name}` },
            });
        }

        const text = await res.text();
        return c.json({
          jsonrpc: "2.0",
          id,
          result: {
            content: [{ type: "text", text }],
            isError: !res.ok,
          },
        });
      } catch (err) {
        return c.json({
          jsonrpc: "2.0",
          id,
          result: {
            content: [{ type: "text", text: err instanceof Error ? err.message : String(err) }],
            isError: true,
          },
        });
      }
    }

    return c.json({
      jsonrpc: "2.0",
      id,
      error: { code: -32601, message: `Method not found: ${rpc.method}` },
    });
  };

  mcpRouter.get("/", handleGet);
  mcpRouter.get("/t/:token", handleGet);
  mcpRouter.post("/", handlePost);
  mcpRouter.post("/t/:token", handlePost);
  mcpRouter.delete("/", (c) => c.body(null, 204));
  mcpRouter.delete("/t/:token", (c) => c.body(null, 204));

  return mcpRouter;
}
