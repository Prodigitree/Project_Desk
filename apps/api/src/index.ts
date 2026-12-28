import { Hono } from "hono";
import { cors } from "hono/cors";
import type { Env } from "./db.ts";
import { groupsRouter } from "./routes/groups.ts";
import { decisionsRouter, projectsRouter } from "./routes/projects.ts";
import { tasksRouter } from "./routes/tasks.ts";
import { calendarRouter, scheduleRouter } from "./routes/schedule.ts";
import { logsRouter } from "./routes/logs.ts";
import { devicesRouter, remindersRouter } from "./routes/reminders.ts";
import { snapshotRouter } from "./routes/snapshot.ts";
import { updatesRouter } from "./routes/updates.ts";
import { exportRouter, ingestRouter } from "./routes/ingest.ts";
import { memoriesRouter } from "./routes/memories.ts";
import { collabRouter } from "./routes/collab.ts";
import { settingsRouter } from "./routes/settings.ts";
import { mediaRouter } from "./routes/media.ts";
import { createMcpRouter } from "./routes/mcp.ts";
import { feishuAdminRouter, feishuRouter } from "./routes/feishu.ts";
import { wechatPublicRouter, wechatRelayRouter } from "./routes/wechat.ts";

export function createApp() {
  const app = new Hono<{ Bindings: Env }>();

  app.use("*", cors());

  app.get("/health", (c) =>
    c.json({ ok: true, service: "project-desk-api", version: "0.25.14" })
  );

  // Public release update proxy (no API token required)
  app.route("/updates", updatesRouter);

  // Official platform webhooks (use their own verification tokens / AES signatures)
  app.route("/webhooks/feishu", feishuRouter);
  app.route("/webhooks/wechat", wechatPublicRouter);

  const authMiddleware = async (
    c: {
      env?: Env;
      req: { header: (name: string) => string | undefined };
      json: (data: unknown, status?: 401 | 500) => Response;
    },
    next: () => Promise<void>
  ) => {
    const token = c.env?.API_TOKEN;
    const devAllowNoAuth = c.env?.DEV_ALLOW_NO_AUTH === "true";
    if (!token && devAllowNoAuth) {
      return next();
    }
    if (!token) {
      return c.json({ error: "Server API_TOKEN is not configured" }, 500);
    }
    const authHeader = c.req.header("authorization") ?? "";
    if (authHeader !== `Bearer ${token}`) {
      return c.json({ error: "Unauthorized" }, 401);
    }
    return next();
  };

  const mcpAuthMiddleware = async (
    c: {
      env?: Env;
      req: {
        header: (name: string) => string | undefined;
        query: (name: string) => string | undefined;
        url: string;
      };
      json: (data: unknown, status?: 401 | 500) => Response;
    },
    next: () => Promise<void>
  ) => {
    const token = c.env?.API_TOKEN;
    const devAllowNoAuth = c.env?.DEV_ALLOW_NO_AUTH === "true";
    if (!token && devAllowNoAuth) {
      return next();
    }
    if (!token) {
      return c.json({ error: "Server API_TOKEN is not configured" }, 500);
    }
    const authHeader = c.req.header("authorization") ?? "";
    const queryToken = c.req.query("token") ?? "";
    const pathname = new URL(c.req.url).pathname;
    if (
      authHeader === `Bearer ${token}` ||
      queryToken === token ||
      pathname === `/mcp/t/${token}`
    ) {
      return next();
    }
    return c.json({ error: "Unauthorized" }, 401);
  };

  const mediaAuthMiddleware = async (
    c: {
      env?: Env;
      req: {
        method: string;
        header: (name: string) => string | undefined;
        query: (name: string) => string | undefined;
      };
      json: (data: unknown, status?: 401 | 500) => Response;
    },
    next: () => Promise<void>
  ) => {
    const token = c.env?.API_TOKEN;
    const devAllowNoAuth = c.env?.DEV_ALLOW_NO_AUTH === "true";
    if (!token && devAllowNoAuth) {
      return next();
    }
    if (!token) {
      return c.json({ error: "Server API_TOKEN is not configured" }, 500);
    }
    const authHeader = c.req.header("authorization") ?? "";
    const queryToken = c.req.method === "GET" ? (c.req.query("token") ?? "") : "";
    if (authHeader === `Bearer ${token}` || (queryToken && queryToken === token)) {
      return next();
    }
    return c.json({ error: "Unauthorized" }, 401);
  };

  // Allow query ?token= on GET /api/v1/media/* so <img>/<video>/<audio> render in browser
  app.use("/api/v1/media/*", mediaAuthMiddleware);
  app.use("/api/*", async (c, next) => {
    if (c.req.path.startsWith("/api/v1/media/") && c.req.method === "GET") {
      return next();
    }
    return authMiddleware(c, next);
  });
  app.use("/mcp", mcpAuthMiddleware);
  app.use("/mcp/*", mcpAuthMiddleware);
  app.use("/webhooks/wechat/relay", authMiddleware);

  app.route("/api/v1/snapshot", snapshotRouter);
  app.route("/api/v1/groups", groupsRouter);
  app.route("/api/v1/projects", projectsRouter);
  app.route("/api/v1/decisions", decisionsRouter);
  app.route("/api/v1/tasks", tasksRouter);
  app.route("/api/v1/schedule", scheduleRouter);
  app.route("/api/v1/calendar", calendarRouter);
  app.route("/api/v1/logs", logsRouter);
  app.route("/api/v1/reminders", remindersRouter);
  app.route("/api/v1/devices", devicesRouter);
  app.route("/api/v1/ingest", ingestRouter);
  app.route("/api/v1/export", exportRouter);
  app.route("/api/v1/memories", memoriesRouter);
  app.route("/api/v1/collab", collabRouter);
  app.route("/api/v1/settings", settingsRouter);
  app.route("/api/v1/media", mediaRouter);
  app.route("/api/v1/feishu", feishuAdminRouter);
  app.route("/mcp", createMcpRouter(app));
  app.route("/webhooks/wechat", wechatRelayRouter);

  app.notFound((c) => c.json({ error: "Not found" }, 404));
  app.onError((err, c) => {
    return c.json({ error: err.message || "Internal server error" }, 500);
  });

  return app;
}

export const app = createApp();
export default app;
