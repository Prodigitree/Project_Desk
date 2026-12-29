import { Hono } from "hono";
import { SHARED_MCP_TOOLS } from "@project-desk/shared";
import type { Env } from "../db.ts";

interface JsonRpcRequest {
  jsonrpc: "2.0";
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

const MCP_TOOLS = SHARED_MCP_TOOLS;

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
      version: "0.25.17",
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
          serverInfo: { name: "project-desk-online-mcp", version: "0.25.17" },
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
            res = await callInternal("/api/v1/memories", "POST", {
              ...args,
              ...(typeof args.actor === "string" && args.actor
                ? { source_actor: args.actor }
                : {}),
            });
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
              `/api/v1/logs/${layer}${buildQs(args, ["group_id", "project_id", "entity_id", "limit"])}`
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
              `/api/v1/memories/${encodeURIComponent(String(args.id ?? ""))}${buildQs(args, ["actor"])}`,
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
            res = await callInternal("/api/v1/collab", "POST", {
              source: "mcp",
              ...args,
              sender:
                typeof args.sender === "string" && args.sender.trim()
                  ? args.sender
                  : typeof args.actor === "string" && args.actor.trim()
                    ? args.actor
                    : "mcp",
            });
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
