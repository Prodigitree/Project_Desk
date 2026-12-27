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

export function createApp() {
  const app = new Hono<{ Bindings: Env }>();

  app.use("*", cors());

  app.get("/health", (c) =>
    c.json({ ok: true, service: "project-desk-api", version: "0.4.2" })
  );

  // Public release update proxy (no API token required)
  app.route("/updates", updatesRouter);

  // Bearer token auth for all /api/* routes
  app.use("/api/*", async (c, next) => {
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
  });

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

  app.notFound((c) => c.json({ error: "Not found" }, 404));
  app.onError((err, c) => {
    return c.json({ error: err.message || "Internal server error" }, 500);
  });

  return app;
}

export const app = createApp();
export default app;
