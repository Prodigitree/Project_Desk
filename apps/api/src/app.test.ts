import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { createApp } from "./index.ts";
import { convertWeComMergedMsg } from "./routes/wechat.ts";
import { enforceR2QuotaAndTrack } from "./routes/media.ts";
import type { Env } from "./db.ts";

function createTestD1(sqlPaths: string[]): D1Database {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec("PRAGMA foreign_keys = ON;");
  for (const sqlPath of sqlPaths) {
    const migrationSql = readFileSync(sqlPath, "utf8");
    sqlite.exec(migrationSql);
  }

  const makeStatement = (query: string, params: unknown[] = []) => ({
    bind(...values: unknown[]) {
      return makeStatement(query, values);
    },
    async all() {
      const stmt = sqlite.prepare(query);
      const results = stmt.all(...(params as any[]));
      return { results, success: true, meta: {} };
    },
    async first() {
      const stmt = sqlite.prepare(query);
      const row = stmt.get(...(params as any[]));
      return row ?? null;
    },
    async run() {
      const stmt = sqlite.prepare(query);
      const info = stmt.run(...(params as any[]));
      return { success: true, meta: { changes: Number(info.changes) } };
    },
  });

  return {
    prepare(query: string) {
      return makeStatement(query);
    },
    async batch(statements: any[]) {
      const results = [];
      sqlite.exec("BEGIN");
      try {
        for (const s of statements) {
          results.push(await s.run());
        }
        sqlite.exec("COMMIT");
      } catch (err) {
        sqlite.exec("ROLLBACK");
        throw err;
      }
      return results;
    },
  } as unknown as D1Database;
}

describe("Project Desk API integration", () => {
  const migrationPaths = [
    resolve(import.meta.dirname, "../migrations/0001_init.sql"),
    resolve(import.meta.dirname, "../migrations/0002_memories.sql"),
    resolve(import.meta.dirname, "../migrations/0003_webhook_state.sql"),
    resolve(import.meta.dirname, "../migrations/0004_task_hierarchy.sql"),
    resolve(import.meta.dirname, "../migrations/0005_collab.sql"),
    resolve(import.meta.dirname, "../migrations/0006_user_settings.sql"),
    resolve(import.meta.dirname, "../migrations/0007_collab_harness.sql"),
    resolve(import.meta.dirname, "../migrations/0008_collab_v019.sql"),
    resolve(import.meta.dirname, "../migrations/0009_media_blobs.sql"),
  ];

  it("enforces bearer token when API_TOKEN is set", async () => {
    const app = createApp();
    const env: Env = {
      DB: createTestD1(migrationPaths),
      API_TOKEN: "secret-123",
      DEV_ALLOW_NO_AUTH: "false",
    };

    const health = await app.request("/health", {}, env);
    assert.equal(health.status, 200);

    const unauth = await app.request("/api/v1/groups", {}, env);
    assert.equal(unauth.status, 401);

    const auth = await app.request(
      "/api/v1/groups",
      { headers: { Authorization: "Bearer secret-123" } },
      env
    );
    assert.equal(auth.status, 200);
  });

  it("runs full lifecycle: groups, project brief+decision, tasks, dual logs, calendar, snapshot, reminder ack", async () => {
    const app = createApp();
    const env: Env = {
      DB: createTestD1(migrationPaths),
      DEV_ALLOW_NO_AUTH: "true",
    };

    const req = (path: string, init?: RequestInit) => app.request(path, init, env);
    const jsonPost = (path: string, body: unknown, method = "POST") =>
      req(path, {
        method,
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });

    // 1. Create groups
    const g1Res = await jsonPost("/api/v1/groups", {
      name: "Work",
      description: "Work projects",
      actor: "human",
    });
    assert.equal(g1Res.status, 201);
    const { group: workGroup } = (await g1Res.json()) as any;

    const g2Res = await jsonPost("/api/v1/groups", {
      name: "Daily",
      description: "Personal todos",
      actor: "human",
    });
    assert.equal(g2Res.status, 201);

    // 2. Create project with brief + decision
    const pRes = await jsonPost("/api/v1/projects", {
      group_id: workGroup.id,
      name: "Project Desk",
      brief: "Human + Multi-AI collaborative sync hub",
      actor: "gemini",
    });
    assert.equal(pRes.status, 201);
    const { project } = (await pRes.json()) as any;

    const dRes = await jsonPost(`/api/v1/projects/${project.id}/decisions`, {
      title: "Backend choice",
      decision: "Cloudflare Workers + D1",
      rationale: "$0/mo and never pauses",
      decided_by: "human",
      actor: "codex",
    });
    assert.equal(dRes.status, 201);

    // 3. Create task with reminder and update status to done -> verify dual logs
    const tRes = await jsonPost("/api/v1/tasks", {
      group_id: workGroup.id,
      project_id: project.id,
      title: "Implement MCP server",
      status: "in_progress",
      priority: "p1",
      owner_ai: "codex",
      next_action: "Add snapshot and task tools",
      remind_at: "2026-12-27T09:00:00Z",
      actor: "codex",
      context: { session: "test-1" },
    });
    assert.equal(tRes.status, 201);
    const { task } = (await tRes.json()) as any;

    // 4. Reminder pending & cross-device ack deduplication
    const pendingBefore = (await (
      await req("/api/v1/reminders/pending?now=2026-12-27T10:00:00Z&device_id=win-1")
    ).json()) as any;
    assert.equal(pendingBefore.reminders.length, 1);

    const ackRes = await jsonPost("/api/v1/reminders/ack", {
      target_type: "task",
      target_id: task.id,
      remind_at: "2026-12-27T09:00:00Z",
      action: "dismissed",
      device_id: "win-1",
    });
    assert.equal(ackRes.status, 200);

    const pendingAfter = (await (
      await req("/api/v1/reminders/pending?now=2026-12-27T10:00:00Z&device_id=android-1")
    ).json()) as any;
    assert.equal(pendingAfter.reminders.length, 0);

    // 5. Update task status to done
    const uRes = await jsonPost(
      `/api/v1/tasks/${task.id}`,
      { status: "done", actor: "gemini", context: { note: "verified" } },
      "PATCH"
    );
    assert.equal(uRes.status, 200);
    const { task: updated } = (await uRes.json()) as any;
    assert.equal(updated.status, "done");
    assert.ok(updated.completed_at);

    // 6. Verify dual logs
    const rLogs = (await (await req("/api/v1/logs/readable?limit=20")).json()) as any;
    const aLogs = (await (await req("/api/v1/logs/ai?limit=20")).json()) as any;
    assert.ok(rLogs.logs.length >= 6);
    assert.equal(rLogs.logs.length, aLogs.logs.length);
    const updateAiLog = aLogs.logs.find((l: any) => l.action === "task.update");
    assert.ok(updateAiLog);
    assert.ok(updateAiLog.before_json);
    assert.ok(updateAiLog.after_json);

    // 7. Calendar override & schedule event
    const ovRes = await jsonPost(
      "/api/v1/calendar/overrides/2026-12-30",
      { day_type: "leave", note: "考试请假", actor: "human" },
      "PUT"
    );
    assert.equal(ovRes.status, 200);

    const calData = (await (
      await req("/api/v1/calendar/days?start=2026-12-29&end=2027-01-01")
    ).json()) as any;
    assert.equal(calData.days[1].day_type, "leave");
    assert.equal(calData.days[1].is_workday, false);
    assert.equal(calData.days[3].day_type, "holiday");

    const evRes = await jsonPost("/api/v1/schedule/events", {
      title: "第一场考试",
      event_type: "exam",
      start_at: "2026-12-30T14:00:00+08:00",
    });
    assert.equal(evRes.status, 201);

    // 8. Snapshot JSON & Markdown
    const snapJson = (await (
      await req("/api/v1/snapshot?group_id=" + workGroup.id + "&include_done=true&start=2026-12-29&days=5")
    ).json()) as any;
    assert.equal(snapJson.groups.length, 1);
    assert.equal(snapJson.projects.length, 1);
    assert.equal(snapJson.projects[0].decisions.length, 1);
    assert.equal(snapJson.tasks.length, 1);

    const snapMdRes = await req(
      "/api/v1/snapshot?include_done=true&format=markdown&start=2026-12-29&days=5"
    );
    assert.equal(snapMdRes.status, 200);
    const md = await snapMdRes.text();
    assert.match(md, /Daily: Project Desk 快照/);
    assert.match(md, /Cloudflare Workers \+ D1/);
    assert.match(md, /考试请假/);
    assert.match(md, /第一场考试/);
  });

  it("rewrites release URLs through Cloudflare update proxy", async () => {
    const app = createApp();
    const env: Env = {
      DB: createTestD1(migrationPaths),
      DEV_ALLOW_NO_AUTH: "true",
      GITHUB_REPO: "Prodigitree/Project_Desk",
    };

    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (input: string | URL | Request) => {
      const url = String(input);
      if (url.endsWith("/releases/latest/download/latest.json")) {
        return new Response(
          JSON.stringify({
            version: "0.3.0",
            notes: "Phase 3 release",
            platforms: {
              "windows-x86_64": {
                signature: "sig",
                url: "https://github.com/Prodigitree/Project_Desk/releases/download/v0.3.0/ProjectDesk_0.3.0_x64-setup.exe",
              },
            },
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }
      if (url.endsWith("/repos/Prodigitree/Project_Desk/releases/latest")) {
        return new Response(
          JSON.stringify({
            tag_name: "v0.3.0",
            body: "Android APK ready",
            published_at: "2026-12-27T11:20:00Z",
            assets: [
              {
                name: "project-desk-v0.3.0.apk",
                size: 123456,
                browser_download_url:
                  "https://github.com/Prodigitree/Project_Desk/releases/download/v0.3.0/project-desk-v0.3.0.apk",
              },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }
      return new Response("not found", { status: 404 });
    }) as typeof fetch;

    try {
      const latestRes = await app.request(
        "https://desk.example.com/updates/latest.json",
        {},
        env
      );
      assert.equal(latestRes.status, 200);
      const latest = (await latestRes.json()) as any;
      assert.equal(
        latest.platforms["windows-x86_64"].url,
        "https://desk.example.com/updates/download/v0.3.0/ProjectDesk_0.3.0_x64-setup.exe"
      );

      const androidRes = await app.request(
        "https://desk.example.com/updates/android.json",
        {},
        env
      );
      assert.equal(androidRes.status, 200);
      const android = (await androidRes.json()) as any;
      assert.equal(android.version, "0.3.0");
      assert.equal(
        android.download_url,
        "https://desk.example.com/updates/download/v0.3.0/project-desk-v0.3.0.apk"
      );

      const forwardedRes = await app.request(
        "https://desk.example.com/updates/android.json",
        { headers: { "x-forwarded-origin": "https://desk.example.com" } },
        env
      );
      assert.equal(forwardedRes.status, 200);
      const forwarded = (await forwardedRes.json()) as any;
      assert.equal(
        forwarded.download_url,
        "https://desk.example.com/updates/download/v0.3.0/project-desk-v0.3.0.apk"
      );
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("ingests nested merged chat into inbox and exports full JSON backup", async () => {
    const app = createApp();
    const env: Env = {
      DB: createTestD1(migrationPaths),
      DEV_ALLOW_NO_AUTH: "true",
    };

    const gRes = await app.request(
      "/api/v1/groups",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "Work" }),
      },
      env
    );
    const { group } = (await gRes.json()) as any;

    const ingestRes = await app.request(
      "/api/v1/ingest/chat",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          source: "wechat",
          group_id: group.id,
          title: "微信合并转发测试",
          messages: [
            {
              sender: "甲方",
              content: "转发需求讨论",
              children: [
                {
                  sender: "PM",
                  content: "把小组件先跑出来看效果",
                },
              ],
            },
          ],
        }),
      },
      env
    );
    assert.equal(ingestRes.status, 201);
    const { task, parsed } = (await ingestRes.json()) as any;
    assert.equal(task.status, "inbox");
    assert.equal(parsed.max_depth, 2);
    assert.match(task.detail_notes, /\[嵌套第2层\] PM/);

    const exportRes = await app.request("/api/v1/export", {}, env);
    assert.equal(exportRes.status, 200);
    assert.match(
      exportRes.headers.get("content-disposition") ?? "",
      /project-desk-backup\.json/
    );
    const dump = (await exportRes.json()) as any;
    assert.equal(dump.version, "0.25.20");
    assert.equal(dump.groups.length, 1);
    assert.equal(dump.tasks.length, 1);
    assert.ok(dump.readable_logs.length >= 2);
    assert.ok(dump.ai_logs.length >= 2);
  });

  it("supports shared cross-AI memory CRUD, snapshot inclusion, and online remote MCP (/mcp)", async () => {
    const app = createApp();
    const env: Env = {
      DB: createTestD1(migrationPaths),
      API_TOKEN: "mcp-secret",
      DEV_ALLOW_NO_AUTH: "false",
    };

    const headers = {
      Authorization: "Bearer mcp-secret",
      "content-type": "application/json",
    };

    // Unauthenticated /mcp must be rejected
    const unauthMcp = await app.request(
      "/mcp",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      },
      env
    );
    assert.equal(unauthMcp.status, 401);

    // initialize
    const initRes = await app.request(
      "/mcp",
      {
        method: "POST",
        headers,
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize" }),
      },
      env
    );
    assert.equal(initRes.status, 200);
    const initData = (await initRes.json()) as any;
    assert.equal(initData.result.serverInfo.name, "project-desk-online-mcp");

    // tools/list
    const listRes = await app.request(
      "/mcp",
      {
        method: "POST",
        headers,
        body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" }),
      },
      env
    );
    const listData = (await listRes.json()) as any;
    assert.ok(listData.result.tools.some((t: any) => t.name === "desk_save_memory"));
    assert.ok(listData.result.tools.some((t: any) => t.name === "desk_ingest_chat"));

    // tools/call -> desk_save_memory
    const saveRes = await app.request(
      "/mcp",
      {
        method: "POST",
        headers,
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 3,
          method: "tools/call",
          params: {
            name: "desk_save_memory",
            arguments: {
              scope: "global",
              category: "preference",
              title: "操作者身份区分",
              content: "antigravity 与 gemini 必须严格区分记录",
              actor: "antigravity",
            },
          },
        }),
      },
      env
    );
    assert.equal(saveRes.status, 200);
    const saveData = (await saveRes.json()) as any;
    assert.equal(saveData.result.isError, false);

    // snapshot Markdown must include the shared memory
    const snapRes = await app.request(
      "/api/v1/snapshot?format=markdown",
      { headers: { Authorization: "Bearer mcp-secret" } },
      env
    );
    assert.equal(snapRes.status, 200);
    const md = await snapRes.text();
    assert.match(md, /共享记忆 \(1\)/);
    assert.match(md, /操作者身份区分/);
  });

  it("handles Feishu webhook verification, idempotency, WeChat nested XML relay, and WeCom merged_msg conversion", async () => {
    const app = createApp();
    const env: Env = {
      DB: createTestD1(migrationPaths),
      API_TOKEN: "relay-secret",
      DEV_ALLOW_NO_AUTH: "false",
      FEISHU_VERIFICATION_TOKEN: "feishu-tok",
      FEISHU_DEFAULT_GROUP: "Work",
      WECHAT_DEFAULT_GROUP: "Daily",
    };

    const adminHeaders = {
      Authorization: "Bearer relay-secret",
      "content-type": "application/json",
    };

    // Seed Work & Daily groups
    await app.request(
      "/api/v1/groups",
      { method: "POST", headers: adminHeaders, body: JSON.stringify({ name: "Work" }) },
      env
    );
    await app.request(
      "/api/v1/groups",
      { method: "POST", headers: adminHeaders, body: JSON.stringify({ name: "Daily" }) },
      env
    );

    // 1. Feishu url_verification handshake
    const verifyRes = await app.request(
      "/webhooks/feishu",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          type: "url_verification",
          token: "feishu-tok",
          challenge: "hello-feishu",
        }),
      },
      env
    );
    assert.equal(verifyRes.status, 200);
    assert.equal(((await verifyRes.json()) as any).challenge, "hello-feishu");

    // 2. Feishu message event + idempotency dedup
    const eventPayload = {
      header: {
        event_id: "evt-001",
        event_type: "im.message.receive_v1",
        token: "feishu-tok",
      },
      event: {
        sender: { sender_id: { open_id: "ou_123" } },
        message: {
          message_id: "om_123",
          message_type: "text",
          content: JSON.stringify({ text: "明早十点对接飞书接口" }),
        },
      },
    };
    const ev1 = await app.request(
      "/webhooks/feishu",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(eventPayload),
      },
      env
    );
    assert.equal(ev1.status, 200);
    const ev1Data = (await ev1.json()) as any;
    assert.equal(ev1Data.ok, true);
    assert.ok(ev1Data.collab_id);

    const ev2 = await app.request(
      "/webhooks/feishu",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(eventPayload),
      },
      env
    );
    assert.equal(ev2.status, 200);
    assert.equal(((await ev2.json()) as any).duplicate, true);

    // 3. WeChat relay requires API_TOKEN and parses nested <recordinfo> XML
    const unauthRelay = await app.request(
      "/webhooks/wechat/relay",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ raw_text: "test" }),
      },
      env
    );
    assert.equal(unauthRelay.status, 401);

    const relayRes = await app.request(
      "/webhooks/wechat/relay",
      {
        method: "POST",
        headers: adminHeaders,
        body: JSON.stringify({
          title: "微信嵌套 XML 测试",
          xml: `<recordinfo><datalist><dataitem><sourcename>A</sourcename><datadesc>外层</datadesc></dataitem><dataitem><sourcename>B</sourcename><datatitle>嵌套</datatitle><recordxml>&lt;recordinfo&gt;&lt;datalist&gt;&lt;dataitem&gt;&lt;sourcename&gt;C&lt;/sourcename&gt;&lt;datadesc&gt;内层任务&lt;/datadesc&gt;&lt;/dataitem&gt;&lt;/datalist&gt;&lt;/recordinfo&gt;</recordxml></dataitem></datalist></recordinfo>`,
        }),
      },
      env
    );
    assert.equal(relayRes.status, 201);
    const relayData = (await relayRes.json()) as any;
    assert.equal(relayData.parsed.max_depth, 2);
    assert.match(relayData.parsed.flat_transcript, /\[嵌套第2层\] C: 内层任务/);

    // 4. WeCom KF recursive merged_msg converter
    const nodes = convertWeComMergedMsg({
      title: "外层群聊",
      item: [
        {
          msgtype: "merged_msg",
          sender_name: "李四",
          msg_content: JSON.stringify({
            merged_msg: {
              title: "内层讨论",
              item: [
                {
                  msgtype: "text",
                  sender_name: "王五",
                  msg_content: JSON.stringify({ text: { content: "收到，马上同步" } }),
                },
              ],
            },
          }),
        },
      ],
    });
    assert.equal(nodes.length, 1);
    assert.equal(nodes[0].children?.[0].content, "收到，马上同步");
  });

  it("supports 3-level parent_id task hierarchy and indented markdown snapshot", async () => {
    const app = createApp();
    const env: Env = {
      DB: createTestD1(migrationPaths),
      DEV_ALLOW_NO_AUTH: "true",
    };

    const gRes = await app.request(
      "/api/v1/groups",
      { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: "Daily" }) },
      env
    );
    const { group } = (await gRes.json()) as any;

    const postTask = async (body: Record<string, unknown>) => {
      const r = await app.request(
        "/api/v1/tasks",
        { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ group_id: group.id, ...body }) },
        env
      );
      return ((await r.json()) as any).task;
    };

    const root = await postTask({ title: "A. 采购与资金" });
    const mid = await postTask({ title: "A1. 资金盘面", parent_id: root.id });
    const leaf = await postTask({ title: "算清当前余额", parent_id: mid.id });
    assert.equal(leaf.parent_id, mid.id);

    const md = await (await app.request("/api/v1/snapshot?format=markdown", {}, env)).text();
    assert.match(md, /- \[todo\] A\. 采购与资金\n  - \[todo\] A1\. 资金盘面\n    - \[todo\] 算清当前余额/);
  });

  it("supports collab messages with @mentions, export, and aligned MCP tools", async () => {
    const app = createApp();
    const env: Env = {
      DB: createTestD1(migrationPaths),
      DEV_ALLOW_NO_AUTH: "true",
    };

    const postRes = await app.request(
      "/api/v1/collab",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          thread_id: "main",
          sender: "human",
          stage: "proposal",
          content: "@antigravity @codex 先评估这个功能是否值得做",
        }),
      },
      env
    );
    assert.equal(postRes.status, 201);
    const { message } = (await postRes.json()) as any;
    assert.deepEqual(message.mentions, ["antigravity", "codex"]);

    const listRes = await app.request("/api/v1/collab?mention=codex", {}, env);
    assert.equal(listRes.status, 200);
    const listData = (await listRes.json()) as any;
    assert.equal(listData.messages.length, 1);
    assert.equal(listData.messages[0].id, message.id);

    const exportRes = await app.request("/api/v1/export", {}, env);
    assert.equal(exportRes.status, 200);
    const exported = (await exportRes.json()) as any;
    assert.equal(exported.version, "0.25.20");
    assert.ok(Array.isArray(exported.memories));
    assert.equal(exported.collab_messages.length, 1);

    const mcpRes = await app.request(
      "/mcp",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      },
      env
    );
    assert.equal(mcpRes.status, 200);
    const mcpData = (await mcpRes.json()) as any;
    const toolNames = (mcpData.result.tools as Array<{ name: string }>).map((t) => t.name);
    for (const expected of [
      "desk_list_groups",
      "desk_create_event",
      "desk_update_event",
      "desk_delete_event",
      "desk_list_collab",
      "desk_post_collab",
    ]) {
      assert.ok(toolNames.includes(expected), `Missing MCP tool: ${expected}`);
    }

    const delRes = await app.request(`/api/v1/collab/${message.id}?actor=human`, { method: "DELETE" }, env);
    assert.equal(delRes.status, 200);

    const logsRes = await app.request(`/api/v1/logs/readable?entity_id=${message.id}`, {}, env);
    const logsData = (await logsRes.json()) as any;
    assert.equal(logsData.logs.length, 2);
  });

  it("persists and retrieves cloud user settings", async () => {
    const app = createApp();
    const env: Env = {
      DB: createTestD1(migrationPaths),
      DEV_ALLOW_NO_AUTH: "true",
    };

    const initialRes = await app.request("/api/v1/settings", {}, env);
    assert.equal(initialRes.status, 200);
    const initial = (await initialRes.json()) as any;
    assert.equal(initial.settings, null);

    const putRes = await app.request(
      "/api/v1/settings",
      {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          settings: {
            theme: "dark",
            timeZone: "Asia/Shanghai",
            weekStartsOn: 1,
          },
        }),
      },
      env
    );
    assert.equal(putRes.status, 200);
    const putData = (await putRes.json()) as any;
    assert.equal(putData.ok, true);

    const getRes = await app.request("/api/v1/settings", {}, env);
    assert.equal(getRes.status, 200);
    const getData = (await getRes.json()) as any;
    assert.equal(getData.settings.theme, "dark");
    assert.equal(getData.settings.timeZone, "Asia/Shanghai");
  });

  it("preserves existing non-empty secrets when PUT /api/v1/settings sends blanks", async () => {
    const app = createApp();
    const env: Env = {
      DB: createTestD1(migrationPaths),
      DEV_ALLOW_NO_AUTH: "true",
    };

    const seedRes = await app.request(
      "/api/v1/settings",
      {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          settings: {
            feishuAppId: "cli_keep_me",
            feishuAppSecret: "sec_keep_me",
            theme: "light",
          },
        }),
      },
      env
    );
    assert.equal(seedRes.status, 200);

    const overwriteAttempt = await app.request(
      "/api/v1/settings",
      {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          settings: {
            feishuAppId: "",
            feishuAppSecret: "",
            theme: "dark",
          },
        }),
      },
      env
    );
    assert.equal(overwriteAttempt.status, 200);
    const data = (await overwriteAttempt.json()) as any;
    assert.equal(data.settings.feishuAppId, "cli_keep_me");
    assert.equal(data.settings.feishuAppSecret, "sec_keep_me");
    assert.equal(data.settings.theme, "dark");
  });

  it("fetches model list and optional pricing from OpenAI-compatible router using D1 fallback", async () => {
    const app = createApp();
    const env: Env = {
      DB: createTestD1(migrationPaths),
      DEV_ALLOW_NO_AUTH: "true",
    };

    await app.request(
      "/api/v1/settings",
      {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          settings: {
            collabLlmEndpoint: "https://router.example.com/v1",
            collabLlmApiKey: "sk-test-router-key",
          },
        }),
      },
      env
    );

    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/models")) {
        return new Response(
          JSON.stringify({
            data: [
              {
                id: "deepseek-chat",
                owned_by: "deepseek",
                pricing: { prompt: "0.001", completion: "0.002", unit: "1k" },
              },
              { id: "qwen-max", owned_by: "alibaba" },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }
      if (url.includes("/dashboard/billing/subscription")) {
        return new Response(
          JSON.stringify({ hard_limit_usd: 50, soft_limit_usd: 40 }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }
      return new Response("Not Found", { status: 404 });
    }) as typeof fetch;

    try {
      const res = await app.request(
        "/api/v1/collab/models",
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({}),
        },
        env
      );
      assert.equal(res.status, 200);
      const body = (await res.json()) as any;
      assert.equal(body.ok, true);
      assert.equal(body.models.length, 2);
      assert.equal(body.models[0].id, "deepseek-chat");
      assert.equal(body.models[0].pricing.prompt, "0.001");
      assert.equal(body.billing.hard_limit_usd, 50);
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it("decrypts Feishu AES-256-CBC encrypted url_verification using D1 user_settings", async () => {
    const app = createApp();
    const env: Env = {
      DB: createTestD1(migrationPaths),
      DEV_ALLOW_NO_AUTH: "true",
    };

    const encryptKey = "test-feishu-encrypt-key-2026";
    const verificationToken = "feishu-vtoken-123";

    await app.request(
      "/api/v1/settings",
      {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          settings: {
            feishuEncryptKey: encryptKey,
            feishuVerificationToken: verificationToken,
          },
        }),
      },
      env
    );

    const enc = new TextEncoder();
    const keyHash = await crypto.subtle.digest("SHA-256", enc.encode(encryptKey));
    const cryptoKey = await crypto.subtle.importKey(
      "raw",
      keyHash,
      { name: "AES-CBC" },
      false,
      ["encrypt"]
    );
    const iv = new Uint8Array(16).fill(7);
    const plain = JSON.stringify({
      type: "url_verification",
      token: verificationToken,
      challenge: "chal-xyz-789",
    });
    const cipherBuf = await crypto.subtle.encrypt(
      { name: "AES-CBC", iv },
      cryptoKey,
      enc.encode(plain)
    );
    const combined = new Uint8Array(iv.length + cipherBuf.byteLength);
    combined.set(iv, 0);
    combined.set(new Uint8Array(cipherBuf), iv.length);
    const encryptBase64 = Buffer.from(combined).toString("base64");

    const res = await app.request(
      "/webhooks/feishu",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ encrypt: encryptBase64 }),
      },
      env
    );
    assert.equal(res.status, 200);
    const data = (await res.json()) as any;
    assert.equal(data.challenge, "chal-xyz-789");
  });

  it("supports collab harness dispatch_status PATCH and IM source mirroring", async () => {
    const app = createApp();
    const env: Env = {
      DB: createTestD1(migrationPaths),
      DEV_ALLOW_NO_AUTH: "true",
    };

    // Create default group
    await app.request(
      "/api/v1/groups",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "Daily" }),
      },
      env
    );

    // 1. WeChat relay automatically mirrors into collab_messages with source=wechat
    const relayRes = await app.request(
      "/webhooks/wechat/relay",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          title: "微信讨论同步测试",
          raw_text: "Alice: 请同步确认进度",
        }),
      },
      env
    );
    assert.equal(relayRes.status, 201);

    // 2. Post AI proposal with @mention -> default dispatch_status=pending
    const postRes = await app.request(
      "/api/v1/collab",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          sender: "human",
          source: "web",
          device_name: "Mac 桌面",
          content: "@codex 跟进一下这个任务",
        }),
      },
      env
    );
    assert.equal(postRes.status, 201);
    const { message } = (await postRes.json()) as any;
    assert.equal(message.dispatch_status, "pending");
    assert.equal(message.device_name, "Mac 桌面");

    // 3. Filter source=im returns only the mirrored WeChat message
    const imRes = await app.request("/api/v1/collab?source=im", {}, env);
    const imData = (await imRes.json()) as any;
    assert.equal(imData.messages.length, 1);
    assert.equal(imData.messages[0].source, "wechat");

    // 4. PATCH updates dispatch_status
    const patchRes = await app.request(
      `/api/v1/collab/${message.id}`,
      {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ dispatch_status: "in_progress" }),
      },
      env
    );
    assert.equal(patchRes.status, 200);
    const patched = (await patchRes.json()) as any;
    assert.equal(patched.message.dispatch_status, "in_progress");

    // 5. Online MCP desk_update_collab updates dispatch_status to done
    const mcpRes = await app.request(
      "/mcp",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 99,
          method: "tools/call",
          params: {
            name: "desk_update_collab",
            arguments: { id: message.id, dispatch_status: "done", actor: "codex" },
          },
        }),
      },
      env
    );
    assert.equal(mcpRes.status, 200);
    const mcpBody = (await mcpRes.json()) as any;
    assert.equal(mcpBody.result.isError, false);
    const mcpParsed = JSON.parse(mcpBody.result.content[0].text) as any;
    assert.equal(mcpParsed.message.dispatch_status, "done");
  });

  it("dispatches Devin v3 cloud session, logs collab action, and assigns linked task", async () => {
    const app = createApp();
    const env: Env = {
      DB: createTestD1(migrationPaths),
      DEV_ALLOW_NO_AUTH: "true",
    };

    const gRes = await app.request(
      "/api/v1/groups",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "Daily" }),
      },
      env
    );
    const { group } = (await gRes.json()) as any;

    const tRes = await app.request(
      "/api/v1/tasks",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ group_id: group.id, title: "Fix CI test", status: "todo" }),
      },
      env
    );
    const { task } = (await tRes.json()) as any;

    await app.request(
      "/api/v1/settings",
      {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          settings: {
            devinApiKey: "cog_test_key",
            devinOrgId: "org_demo_123",
            devinMaxAcuLimit: "3",
          },
        }),
      },
      env
    );

    let capturedUrl = "";
    let capturedBody: any = null;
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      capturedUrl = String(input);
      if (init?.body) {
        capturedBody = JSON.parse(String(init.body));
      }
      if (capturedUrl.endsWith("/messages")) {
        return new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      return new Response(
        JSON.stringify({
          session_id: "sess_abc_99",
          url: "https://app.devin.ai/sessions/sess_abc_99",
          status: "working",
          acus_consumed: 0,
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    }) as typeof fetch;

    try {
      const dispatchRes = await app.request(
        "/api/v1/collab/devin/session",
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            prompt: "Fix the flaky integration test",
            title: "Fix CI test",
            linked_task_id: task.id,
          }),
        },
        env
      );
      assert.equal(dispatchRes.status, 201);
      assert.equal(
        capturedUrl,
        "https://api.devin.ai/v3/organizations/org_demo_123/sessions"
      );
      assert.match(String(capturedBody?.prompt ?? ""), /desk_post_collab/);
      assert.match(String(capturedBody?.prompt ?? ""), /dispatch_status="review"/);
      const data = (await dispatchRes.json()) as any;
      assert.equal(data.ok, true);
      assert.equal(data.session.session_id, "sess_abc_99");
      assert.equal(data.message.sender, "devin");
      assert.equal(data.message.dispatch_status, "in_progress");

      const updatedTaskRes = await app.request(`/api/v1/tasks/${task.id}`, {}, env);
      const updatedTask = (await updatedTaskRes.json()) as any;
      assert.equal(updatedTask.task.owner_ai, "devin");
      assert.equal(updatedTask.task.status, "in_progress");

      // Multi-turn follow-up message
      const msgRes = await app.request(
        "/api/v1/collab/devin/session/sess_abc_99/message",
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            message: "Continue and verify unit tests",
            thread_id: "main",
          }),
        },
        env
      );
      assert.equal(msgRes.status, 200);
      assert.equal(
        capturedUrl,
        "https://api.devin.ai/v3/organizations/org_demo_123/sessions/sess_abc_99/messages"
      );
      assert.match(String(capturedBody?.message ?? ""), /desk_post_collab/);
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it("supports URL-token MCP auth and Streamable HTTP notifications for Gemini Web", async () => {
    const app = createApp();
    const env: Env = {
      DB: createTestD1(migrationPaths),
      API_TOKEN: "tok-gemini-test",
      DEV_ALLOW_NO_AUTH: "false",
    };

    const healthRes = await app.request("/health", {}, env);
    assert.equal(healthRes.status, 200);
    assert.equal(((await healthRes.json()) as any).version, "0.25.20");

    // Wrong tokens rejected
    const badQuery = await app.request(
      "/mcp?token=wrong",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      },
      env
    );
    assert.equal(badQuery.status, 401);

    const badPath = await app.request(
      "/mcp/t/wrong",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      },
      env
    );
    assert.equal(badPath.status, 401);

    // Query token: initialize echoes protocolVersion
    const initRes = await app.request(
      "/mcp?token=tok-gemini-test",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "initialize",
          params: { protocolVersion: "2025-03-26" },
        }),
      },
      env
    );
    assert.equal(initRes.status, 200);
    const initData = (await initRes.json()) as any;
    assert.equal(initData.result.protocolVersion, "2025-03-26");
    assert.equal(initData.result.serverInfo.version, "0.25.20");

    // Notification without id returns 202
    const notifRes = await app.request(
      "/mcp?token=tok-gemini-test",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          method: "notifications/initialized",
        }),
      },
      env
    );
    assert.equal(notifRes.status, 202);

    // Query token: tools/call succeeds with internal Bearer forwarding
    const callRes = await app.request(
      "/mcp?token=tok-gemini-test",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 2,
          method: "tools/call",
          params: { name: "desk_list_groups", arguments: {} },
        }),
      },
      env
    );
    assert.equal(callRes.status, 200);
    const callData = (await callRes.json()) as any;
    assert.equal(callData.result.isError, false);

    // Path token: tools/list returns all online MCP tools
    const pathListRes = await app.request(
      "/mcp/t/tok-gemini-test",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 3, method: "tools/list" }),
      },
      env
    );
    assert.equal(pathListRes.status, 200);
    const pathListData = (await pathListRes.json()) as any;
    assert.equal(pathListData.result.tools.length, 24);
  });

  it("deduplicates /webhooks/wechat/relay by external_msg_id and preserves device_name", async () => {
    const app = createApp();
    const env: Env = {
      DB: createTestD1(migrationPaths),
      API_TOKEN: "tok-wx-relay",
      DEV_ALLOW_NO_AUTH: "false",
    };
    const headers = {
      Authorization: "Bearer tok-wx-relay",
      "content-type": "application/json",
    };

    await app.request(
      "/api/v1/groups",
      { method: "POST", headers, body: JSON.stringify({ name: "Daily" }) },
      env
    );

    const payload = {
      title: "微信 ClawBot 测试",
      sender: "wx_user_001",
      raw_text: "晚上记得复盘项目进度",
      device_name: "微信 ClawBot",
      external_msg_id: "wx-msg-9001",
    };

    const r1 = await app.request(
      "/webhooks/wechat/relay",
      { method: "POST", headers, body: JSON.stringify(payload) },
      env
    );
    assert.equal(r1.status, 201);

    const r2 = await app.request(
      "/webhooks/wechat/relay",
      { method: "POST", headers, body: JSON.stringify(payload) },
      env
    );
    assert.equal(r2.status, 200);
    assert.equal(((await r2.json()) as any).duplicate, true);

    const collabRes = await app.request("/api/v1/collab?source=wechat", { headers }, env);
    assert.equal(collabRes.status, 200);
    const collabData = (await collabRes.json()) as any;
    assert.equal(collabData.messages.length, 1);
    assert.equal(collabData.messages[0].device_name, "微信 ClawBot");
  });

  it("probes OpenRouter-style GET /key billing fields in POST /api/v1/collab/models", async () => {
    const app = createApp();
    const env: Env = {
      DB: createTestD1(migrationPaths),
      DEV_ALLOW_NO_AUTH: "true",
    };

    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/models")) {
        return new Response(
          JSON.stringify({ data: [{ id: "demo/model-a", owned_by: "demo" }] }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }
      if (url.endsWith("/key")) {
        return new Response(
          JSON.stringify({
            data: { limit: 100, usage: 12.5, limit_remaining: 87.5, currency: "USD" },
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }
      return new Response("not found", { status: 404 });
    }) as typeof fetch;

    try {
      const res = await app.request(
        "/api/v1/collab/models",
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            llm_endpoint: "https://router.example/api/v1",
            llm_api_key: "sk-test-key",
          }),
        },
        env
      );
      assert.equal(res.status, 200);
      const data = (await res.json()) as any;
      assert.equal(data.ok, true);
      assert.equal(data.models.length, 1);
      assert.equal(data.billing.limit, 100);
      assert.equal(data.billing.usage, 12.5);
      assert.equal(data.billing.remaining, 87.5);
      assert.equal(data.billing.currency, "USD");
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it("dispatches bot_webhook honestly (in_progress on 200, failed with error on 500)", async () => {
    const app = createApp();
    const env: Env = {
      DB: createTestD1(migrationPaths),
      DEV_ALLOW_NO_AUTH: "true",
    };

    const settingsRes = await app.request(
      "/api/v1/settings",
      {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          settings: {
            aiMembers: [
              {
                id: "devin",
                label: "幕僚长",
                role: "审校",
                aliases: ["chief"],
                enabled: true,
                runtime: "cloud",
                transport: "bot_webhook",
                autoReply: true,
                webhookUrl: "https://bot.example/webhook",
                webhookSecret: "sec-123",
              },
            ],
          },
        }),
      },
      env
    );
    assert.equal(settingsRes.status, 200);

    // Verify nested secret preservation when saving with empty webhookSecret
    const keepRes = await app.request(
      "/api/v1/settings",
      {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          settings: {
            aiMembers: [
              {
                id: "devin",
                label: "幕僚长",
                role: "审校",
                aliases: ["chief"],
                enabled: true,
                runtime: "cloud",
                transport: "bot_webhook",
                autoReply: true,
                webhookUrl: "https://bot.example/webhook",
                webhookSecret: "",
              },
            ],
          },
        }),
      },
      env
    );
    const keepData = (await keepRes.json()) as any;
    assert.equal(keepData.settings.aiMembers[0].webhookSecret, "sec-123");

    const origFetch = globalThis.fetch;
    let mockStatus = 200;
    let capturedAuth = "";
    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      capturedAuth = String((init?.headers as Record<string, string>)?.Authorization ?? "");
      return new Response(mockStatus === 200 ? '{"ok":true}' : "boom", {
        status: mockStatus,
      });
    }) as typeof fetch;

    try {
      const okRes = await app.request(
        "/api/v1/collab",
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            sender: "human",
            content: "@devin 请审核",
            stage: "proposal",
          }),
        },
        env
      );
      assert.equal(okRes.status, 201);
      const okMsg = ((await okRes.json()) as any).message;
      assert.equal(okMsg.dispatch_status, "in_progress");
      assert.equal(capturedAuth, "Bearer sec-123");

      mockStatus = 500;
      const failRes = await app.request(
        "/api/v1/collab",
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            sender: "human",
            content: "@devin 再审核",
            stage: "proposal",
          }),
        },
        env
      );
      assert.equal(failRes.status, 201);
      const failMsg = ((await failRes.json()) as any).message;
      assert.equal(failMsg.dispatch_status, "failed");
      assert.match(String(failMsg.dispatch_error), /HTTP 500/);
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it("does not duplicate single-line WeChat relay text or dump into default department", async () => {
    const app = createApp();
    const env: Env = {
      DB: createTestD1(migrationPaths),
      DEV_ALLOW_NO_AUTH: "true",
    };

    const gRes = await app.request(
      "/api/v1/groups",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "核心业务部" }),
      },
      env
    );
    assert.equal(gRes.status, 201);

    const relayRes = await app.request(
      "/webhooks/wechat/relay",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          raw_text: "重试",
          device_name: "微信 ClawBot",
          external_msg_id: "wx-dup-check-1",
        }),
      },
      env
    );
    assert.equal(relayRes.status, 201);
    const relayData = (await relayRes.json()) as any;
    assert.equal(relayData.task, null);

    const collabRes = await app.request("/api/v1/collab?source=wechat", {}, env);
    const collabData = (await collabRes.json()) as any;
    assert.equal(collabData.messages.length, 1);
    assert.equal(collabData.messages[0].content, "重试");
  });

  it("parses Feishu post rich-text messages into clean text and image attachments", async () => {
    const app = createApp();
    const env: Env = {
      DB: createTestD1(migrationPaths),
      DEV_ALLOW_NO_AUTH: "true",
    };

    const res = await app.request(
      "/webhooks/feishu",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          header: { event_id: "feishu-post-1", event_type: "im.message.receive_v1" },
          event: {
            sender: { sender_id: { open_id: "ou_test" } },
            message: {
              message_id: "om_post_1",
              message_type: "post",
              content: JSON.stringify({
                title: "",
                content: [
                  [{ tag: "img", image_key: "img_v3_demo_1", width: 1080, height: 1920 }],
                  [{ tag: "text", text: "三版新方案请审阅" }],
                ],
              }),
            },
          },
        }),
      },
      env
    );
    assert.equal(res.status, 200);
    const data = (await res.json()) as any;
    assert.equal(data.task, null);

    const collabRes = await app.request("/api/v1/collab?source=feishu", {}, env);
    const collabData = (await collabRes.json()) as any;
    assert.equal(collabData.messages.length, 1);
    assert.equal(collabData.messages[0].content, "三版新方案请审阅");
    assert.equal(collabData.messages[0].metadata.attachments.length, 1);
    assert.equal(collabData.messages[0].metadata.attachments[0].kind, "image");
    assert.equal(collabData.messages[0].metadata.attachments[0].key, "img_v3_demo_1");
    assert.equal(
      collabData.messages[0].metadata.attachments[0].url,
      "/api/v1/media/feishu/om_post_1/img_v3_demo_1?type=image"
    );
  });

  it("stores and serves media blobs with query-token GET auth", async () => {
    const app = createApp();
    const env: Env = {
      DB: createTestD1(migrationPaths),
      API_TOKEN: "media-tok-123",
      DEV_ALLOW_NO_AUTH: "false",
    };

    const payloadBytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
    const b64 = btoa(String.fromCharCode(...payloadBytes));

    const postRes = await app.request(
      "/api/v1/media",
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          Authorization: "Bearer media-tok-123",
        },
        body: JSON.stringify({
          mime: "image/png",
          name: "dot.png",
          data_base64: b64,
        }),
      },
      env
    );
    assert.equal(postRes.status, 201);
    const created = (await postRes.json()) as any;
    assert.equal(created.ok, true);
    assert.match(created.url, /^\/api\/v1\/media\//);

    const unauthGet = await app.request(created.url, {}, env);
    assert.equal(unauthGet.status, 401);

    const okGet = await app.request(`${created.url}?token=media-tok-123`, {}, env);
    assert.equal(okGet.status, 200);
    assert.equal(okGet.headers.get("content-type"), "image/png");
    const gotBytes = new Uint8Array(await okGet.arrayBuffer());
    assert.deepEqual(Array.from(gotBytes), Array.from(payloadBytes));
  });

  it("coalesces plain text into preceding media message within 15 seconds", async () => {
    const app = createApp();
    const env: Env = {
      DB: createTestD1(migrationPaths),
      DEV_ALLOW_NO_AUTH: "true",
    };

    const imgRes = await app.request(
      "/webhooks/wechat/relay",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          raw_text: "[图片消息]",
          device_name: "微信 ClawBot",
          external_msg_id: "wx-coal-1",
          attachments: [{ id: "att-1", kind: "image", url: "/api/v1/media/demo-1" }],
        }),
      },
      env
    );
    assert.equal(imgRes.status, 201);

    const txtRes = await app.request(
      "/webhooks/wechat/relay",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          raw_text: "这张图是新版首页稿",
          device_name: "微信 ClawBot",
          external_msg_id: "wx-coal-2",
        }),
      },
      env
    );
    assert.equal(txtRes.status, 200);
    const txtData = (await txtRes.json()) as any;
    assert.equal(txtData.coalesced, true);

    const listRes = await app.request("/api/v1/collab?source=wechat", {}, env);
    const listData = (await listRes.json()) as any;
    assert.equal(listData.messages.length, 1);
    assert.equal(listData.messages[0].content, "这张图是新版首页稿");
    assert.equal(listData.messages[0].metadata.attachments.length, 1);
  });

  it("tracks R2 quota and evicts oldest objects before exceeding hard cap", async () => {
    const db = createTestD1(migrationPaths);
    const store = new Map<string, Uint8Array>();
    const deletedKeys: string[] = [];
    const mockR2 = {
      async put(key: string, value: Uint8Array) {
        store.set(key, value);
      },
      async get(key: string) {
        const buf = store.get(key);
        if (!buf) return null;
        return {
          body: new ReadableStream({
            start(controller) {
              controller.enqueue(buf);
              controller.close();
            },
          }),
          httpMetadata: { contentType: "image/png" },
        };
      },
      async delete(key: string) {
        deletedKeys.push(key);
        store.delete(key);
      },
    } as unknown as R2Bucket;

    const app = createApp();
    const env: Env = { DB: db, MEDIA: mockR2, DEV_ALLOW_NO_AUTH: "true" };

    const b64 = btoa("hello-r2-media");
    const uploadRes = await app.request(
      "/api/v1/media",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ mime: "text/plain", name: "a.txt", data_base64: b64 }),
      },
      env
    );
    assert.equal(uploadRes.status, 201);
    const uploaded = (await uploadRes.json()) as any;
    assert.ok(store.has(uploaded.id));

    const quotaRes = await app.request("/api/v1/media/quota", {}, env);
    assert.equal(quotaRes.status, 200);
    const quota = (await quotaRes.json()) as any;
    assert.equal(quota.backend, "r2");
    assert.equal(quota.object_count, 1);
    assert.equal(quota.used_bytes, uploaded.size);

    // Trigger LRU eviction with a small cap override
    const evictRes = await enforceR2QuotaAndTrack(
      env,
      "new-obj-2",
      "text/plain",
      "b.txt",
      10,
      20
    );
    assert.equal(evictRes.ok, true);
    assert.equal(evictRes.evicted, 1);
    assert.deepEqual(deletedKeys, [uploaded.id]);
  });

  it("streams OpenAI-compatible SSE deltas and persists reply via POST /api/v1/collab/stream", async () => {
    const db = createTestD1(migrationPaths);
    const app = createApp();
    const env: Env = { DB: db, DEV_ALLOW_NO_AUTH: "true" };

    await app.request(
      "/api/v1/settings",
      {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          settings: {
            collabLlmEndpoint: "https://router.example/api/v1",
            collabLlmApiKey: "sk-stream-test",
            aiMembers: [
              {
                id: "fast-ai",
                label: "快响模型",
                role: "助手",
                aliases: [],
                enabled: true,
                runtime: "cloud",
                transport: "openai_api",
                autoReply: true,
                modelId: "demo/stream-model",
              },
            ],
          },
        }),
      },
      env
    );

    const origFetch = globalThis.fetch;
    globalThis.fetch = (async () => {
      const encoder = new TextEncoder();
      const sse = [
        'data: {"choices":[{"delta":{"reasoning_content":"先分析"}}]}\n\n',
        'data: {"choices":[{"delta":{"content":"你好，"}}]}\n\n',
        'data: {"choices":[{"delta":{"content":"世界！"}}]}\n\n',
        "data: [DONE]\n\n",
      ].join("");
      return new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(encoder.encode(sse));
            controller.close();
          },
        }),
        { status: 200, headers: { "content-type": "text/event-stream" } }
      );
    }) as typeof fetch;

    try {
      const res = await app.request(
        "/api/v1/collab/stream",
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            sender: "human",
            content: "@fast-ai 打个招呼",
            stage: "proposal",
          }),
        },
        env
      );
      assert.equal(res.status, 200);
      const bodyText = await res.text();
      assert.match(bodyText, /event: progress/);
      assert.match(bodyText, /event: delta/);
      assert.match(bodyText, /event: complete/);
      assert.match(bodyText, /你好，世界！/);

      const listRes = await app.request("/api/v1/collab", {}, env);
      const listData = (await listRes.json()) as any;
      assert.equal(listData.messages.length, 2);
      assert.equal(listData.messages[0].dispatch_status, "review");
      assert.equal(listData.messages[1].content, "你好，世界！");
      assert.equal(listData.messages[1].reply_to_id, listData.messages[0].id);
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it("preserves aiPools[*].apiKey on blank save and extracts reasoning metadata from /models", async () => {
    const app = createApp();
    const env: Env = {
      DB: createTestD1(migrationPaths),
      DEV_ALLOW_NO_AUTH: "true",
    };

    const saveRes = await app.request(
      "/api/v1/settings",
      {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          settings: {
            aiPools: [
              {
                id: "pool-demo",
                name: "Demo Pool",
                baseUrl: "https://router.example/v1",
                apiKey: "pool-secret-key",
              },
            ],
          },
        }),
      },
      env
    );
    assert.equal(saveRes.status, 200);

    const keepRes = await app.request(
      "/api/v1/settings",
      {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          settings: {
            aiPools: [
              {
                id: "pool-demo",
                name: "Demo Pool",
                baseUrl: "https://router.example/v1",
                apiKey: "",
              },
            ],
          },
        }),
      },
      env
    );
    assert.equal(keepRes.status, 200);
    const keepData = (await keepRes.json()) as any;
    assert.equal(keepData.settings.aiPools[0].apiKey, "pool-secret-key");

    const origFetch = globalThis.fetch;
    let capturedAuth = "";
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      capturedAuth = String((init?.headers as Record<string, string>)?.Authorization ?? "");
      if (url.endsWith("/models")) {
        return new Response(
          JSON.stringify({
            data: [
              {
                id: "demo-reasoner",
                name: "Demo Reasoner",
                reasoning: {
                  mandatory: true,
                  supported_efforts: ["low", "medium", "high"],
                  default_effort: "high",
                  default_enabled: true,
                },
              },
              {
                id: "demo-plain",
                name: "Demo Plain",
              },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }
      return new Response("{}", { status: 404 });
    }) as typeof fetch;

    try {
      const modelsRes = await app.request(
        "/api/v1/collab/models",
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ pool_id: "pool-demo" }),
        },
        env
      );
      assert.equal(modelsRes.status, 200);
      assert.equal(capturedAuth, "Bearer pool-secret-key");
      const modelsData = (await modelsRes.json()) as any;
      assert.equal(modelsData.models.length, 2);
      assert.deepEqual(modelsData.models[0].reasoning, {
        mandatory: true,
        supported_efforts: ["low", "medium", "high"],
        default_effort: "high",
        default_enabled: true,
      });
      assert.equal(modelsData.models[1].reasoning, null);
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it("probes online status for pools, members, and IM channels via POST /api/v1/collab/ping", async () => {
    const app = createApp();
    const env: Env = {
      DB: createTestD1(migrationPaths),
      DEV_ALLOW_NO_AUTH: "true",
    };

    await app.request(
      "/api/v1/settings",
      {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          settings: {
            aiPools: [
              {
                id: "pool-ok",
                name: "OK Pool",
                baseUrl: "https://ok.example/v1",
                apiKey: "k1",
              },
              {
                id: "pool-empty",
                name: "Empty Pool",
                baseUrl: "",
                apiKey: "",
              },
            ],
            aiMembers: [
              {
                id: "m-pool",
                label: "Model",
                transport: "openai_api",
                poolId: "pool-ok",
              },
              {
                id: "m-hook",
                label: "Claude",
                transport: "bot_webhook",
                webhookUrl: "https://hook.example/run",
              },
              {
                id: "m-local",
                label: "Antigravity",
                transport: "mcp_stdio",
              },
            ],
          },
        }),
      },
      env
    );

    const origFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response('{"data":[]}', {
        status: 200,
        headers: { "content-type": "application/json" },
      })) as typeof fetch;

    try {
      const res = await app.request(
        "/api/v1/collab/ping",
        { method: "POST", headers: { "content-type": "application/json" }, body: "{}" },
        env
      );
      assert.equal(res.status, 200);
      const data = (await res.json()) as any;
      assert.equal(data.ok, true);
      assert.equal(data.pools["pool-ok"], "online");
      assert.equal(data.pools["pool-empty"], "unconfigured");
      assert.equal(data.members["m-pool"], "online");
      assert.equal(data.members["m-hook"], "online");
      assert.equal(data.members["m-local"], "offline");
      assert.equal(data.channels.feishu, "unconfigured");
      assert.equal(data.channels.wechat, "offline");
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it("syncs statutory holidays and respects followAdjustedWorkdays=false", async () => {
    const app = createApp();
    const env: Env = {
      DB: createTestD1(migrationPaths),
      DEV_ALLOW_NO_AUTH: "true",
    };

    const origFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          days: [
            { name: "元旦", date: "2026-01-01", isOffDay: true },
            { name: "元旦", date: "2026-01-04", isOffDay: false },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      )) as typeof fetch;

    try {
      const syncRes = await app.request(
        "/api/v1/calendar/holidays/sync",
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ country: "CN", years: [2026] }),
        },
        env
      );
      assert.equal(syncRes.status, 200);
      const syncData = (await syncRes.json()) as any;
      assert.equal(syncData.ok, true);
      assert.equal(syncData.count, 1);
      assert.equal(syncData.adjusted_count, 1);

      await app.request(
        "/api/v1/settings",
        {
          method: "PUT",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            settings: { holidayCountry: "CN", followAdjustedWorkdays: false },
          }),
        },
        env
      );

      const daysRes = await app.request(
        "/api/v1/calendar/days?start=2026-01-01&end=2026-01-04",
        {},
        env
      );
      assert.equal(daysRes.status, 200);
      const daysData = (await daysRes.json()) as any;
      assert.equal(daysData.days[0].day_type, "holiday");
      assert.equal(daysData.days[3].day_type, "weekend");
      assert.equal(daysData.days[3].is_workday, false);
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it("supports creating, updating, and deleting schedule events via online MCP", async () => {
    const app = createApp();
    const env: Env = {
      DB: createTestD1(migrationPaths),
      DEV_ALLOW_NO_AUTH: "true",
    };

    const callMcp = async (name: string, args: Record<string, unknown>) => {
      const res = await app.request(
        "/mcp",
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            method: "tools/call",
            params: { name, arguments: args },
          }),
        },
        env
      );
      assert.equal(res.status, 200);
      const data = (await res.json()) as any;
      assert.equal(data.result.isError, false, data.result.content[0].text);
      return JSON.parse(data.result.content[0].text);
    };

    const created = await callMcp("desk_create_event", {
      title: "领导学（期末考试）",
      event_type: "exam",
      start_at: "2026-12-31T09:00:00+08:00",
      end_at: "2026-12-31T11:00:00+08:00",
    });
    const eventId = created.event.id as string;
    assert.ok(eventId);
    assert.equal(created.event.title, "领导学（期末考试）");

    const updated = await callMcp("desk_update_event", {
      id: eventId,
      title: "领导学",
    });
    assert.equal(updated.event.title, "领导学");
    assert.equal(updated.event.event_type, "exam");

    const listAfterUpdate = (await (
      await app.request("/api/v1/schedule/events", {}, env)
    ).json()) as any;
    assert.equal(listAfterUpdate.events.length, 1);
    assert.equal(listAfterUpdate.events[0].title, "领导学");

    const deleted = await callMcp("desk_delete_event", {
      id: eventId,
      actor: "antigravity",
    });
    assert.equal(deleted.ok, true);
    assert.equal(deleted.id, eventId);

    const listAfterDelete = (await (
      await app.request("/api/v1/schedule/events", {}, env)
    ).json()) as any;
    assert.equal(listAfterDelete.events.length, 0);
  });

  it("exposes unified shared MCP tool schemas with aligned params on /mcp", async () => {
    const app = createApp();
    const env: Env = {
      DB: createTestD1(migrationPaths),
      DEV_ALLOW_NO_AUTH: "true",
    };

    const metaRes = await app.request("/mcp", {}, env);
    assert.equal(metaRes.status, 200);
    const meta = (await metaRes.json()) as any;
    assert.equal(meta.tools_count, 24);

    const listRes = await app.request(
      "/mcp",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      },
      env
    );
    assert.equal(listRes.status, 200);
    const listData = (await listRes.json()) as any;
    const tools: Array<{ name: string; inputSchema: any }> = listData.result.tools;
    const byName = new Map(tools.map((t) => [t.name, t]));
    assert.equal(tools.length, 24);

    assert.ok(byName.get("desk_create_task")?.inputSchema.properties.recurrence_rule);
    assert.ok(byName.get("desk_create_task")?.inputSchema.properties.subtasks);
    assert.ok(byName.get("desk_update_task")?.inputSchema.properties.due_at);
    assert.ok(byName.get("desk_get_logs")?.inputSchema.properties.group_id);
    assert.ok(byName.get("desk_get_logs")?.inputSchema.properties.project_id);
    assert.ok(byName.get("desk_post_collab")?.inputSchema.properties.reply_to_id);
    assert.deepEqual(byName.get("desk_post_collab")?.inputSchema.required, ["content"]);
    assert.ok(
      byName
        .get("desk_update_collab")
        ?.inputSchema.properties.dispatch_status.enum.includes("failed")
    );

    // desk_post_collab should accept omitted sender and default it
    const postRes = await app.request(
      "/mcp",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 2,
          method: "tools/call",
          params: {
            name: "desk_post_collab",
            arguments: { content: "统一 MCP 校验消息", actor: "gemini" },
          },
        }),
      },
      env
    );
    assert.equal(postRes.status, 200);
    const postRpc = (await postRes.json()) as any;
    assert.equal(postRpc.result.isError, false);
    const createdMsg = JSON.parse(postRpc.result.content[0].text).message;
    assert.equal(createdMsg.sender, "gemini");
  });
});
