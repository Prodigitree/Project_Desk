import { Hono } from "hono";
import { parseMergedChat } from "@project-desk/shared";
import {
  type Env,
  mapTaskRow,
  newId,
  nowIso,
  resolveDefaultGroupId,
  tryClaimWebhookEvent,
  writeDualLog,
} from "../db.ts";

export const feishuRouter = new Hono<{ Bindings: Env }>();
export const feishuAdminRouter = new Hono<{ Bindings: Env }>();

interface FeishuRuntimeConfig {
  appId: string;
  appSecret: string;
  verificationToken: string;
  encryptKey: string;
  defaultGroup: string;
}

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

export async function decryptFeishuPayload(
  encryptBase64: string,
  encryptKey: string
): Promise<Record<string, any>> {
  const enc = new TextEncoder();
  const keyHash = await crypto.subtle.digest("SHA-256", enc.encode(encryptKey));
  const cryptoKey = await crypto.subtle.importKey(
    "raw",
    keyHash,
    { name: "AES-CBC" },
    false,
    ["decrypt"]
  );
  const raw = base64ToBytes(encryptBase64);
  if (raw.length <= 16) {
    throw new Error("Encrypted payload is too short");
  }
  const iv = raw.slice(0, 16);
  const ciphertext = raw.slice(16);
  const decrypted = await crypto.subtle.decrypt(
    { name: "AES-CBC", iv },
    cryptoKey,
    ciphertext
  );
  const text = new TextDecoder().decode(decrypted);
  return JSON.parse(text) as Record<string, any>;
}

async function loadFeishuConfig(env: Env): Promise<FeishuRuntimeConfig> {
  let saved: Record<string, unknown> = {};
  try {
    const row = (await env.DB.prepare(
      `SELECT value_json FROM user_settings WHERE key = 'default'`
    ).first()) as { value_json?: string } | null;
    if (row?.value_json) {
      saved = JSON.parse(String(row.value_json)) as Record<string, unknown>;
    }
  } catch {
    saved = {};
  }

  const pickStr = (savedKey: string, envVal?: string) => {
    const fromDb = typeof saved[savedKey] === "string" ? String(saved[savedKey]).trim() : "";
    return fromDb || (envVal ?? "").trim();
  };

  return {
    appId: pickStr("feishuAppId", env.FEISHU_APP_ID),
    appSecret: pickStr("feishuAppSecret", env.FEISHU_APP_SECRET),
    verificationToken: pickStr("feishuVerificationToken", env.FEISHU_VERIFICATION_TOKEN),
    encryptKey: pickStr("feishuEncryptKey", env.FEISHU_ENCRYPT_KEY),
    defaultGroup: pickStr("feishuDefaultGroup", env.FEISHU_DEFAULT_GROUP),
  };
}

async function getFeishuTenantToken(
  appId: string,
  appSecret: string
): Promise<{ token: string | null; error?: string }> {
  const res = await fetch(
    "https://open.feishu.cn/open-apis/auth/v3/tenant_access_token/internal",
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ app_id: appId, app_secret: appSecret }),
    }
  );
  const data = (await res.json().catch(() => ({}))) as {
    code?: number;
    msg?: string;
    tenant_access_token?: string;
  };
  if (res.ok && data.code === 0 && data.tenant_access_token) {
    return { token: data.tenant_access_token };
  }
  return {
    token: null,
    error: data.msg || `HTTP ${res.status}`,
  };
}

async function fetchFeishuMergedMessages(
  token: string,
  messageId: string
): Promise<string | null> {
  const res = await fetch(
    `https://open.feishu.cn/open-apis/im/v1/messages/${encodeURIComponent(messageId)}`,
    { headers: { Authorization: `Bearer ${token}` } }
  );
  if (!res.ok) return null;
  const data = (await res.json()) as {
    code?: number;
    data?: {
      items?: Array<{
        sender?: { id?: string };
        msg_type?: string;
        create_time?: string;
        body?: { content?: string };
      }>;
    };
  };
  if (data.code !== 0 || !Array.isArray(data.data?.items)) return null;

  const lines: string[] = [];
  for (const item of data.data.items) {
    const sender = item.sender?.id ?? "飞书成员";
    let text = item.body?.content ?? "";
    try {
      const parsed = JSON.parse(text) as { text?: string };
      if (typeof parsed.text === "string") text = parsed.text;
    } catch {
      // leave raw
    }
    if (item.msg_type !== "merge_forward") {
      lines.push(`${sender}: ${text}`);
    }
  }
  return lines.join("\n") || null;
}

async function replyFeishuMessage(
  token: string,
  messageId: string,
  text: string
): Promise<boolean> {
  const res = await fetch(
    `https://open.feishu.cn/open-apis/im/v1/messages/${encodeURIComponent(messageId)}/reply`,
    {
      method: "POST",
      headers: {
        "content-type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        msg_type: "text",
        content: JSON.stringify({ text }),
      }),
    }
  );
  return res.ok;
}

feishuAdminRouter.post("/test", async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as {
    app_id?: string;
    app_secret?: string;
  };
  const cfg = await loadFeishuConfig(c.env);
  const appId = (body.app_id ?? "").trim() || cfg.appId;
  const appSecret = (body.app_secret ?? "").trim() || cfg.appSecret;

  if (!appId || !appSecret) {
    return c.json({ ok: false, error: "请先填写 App ID 和 App Secret" }, 400);
  }

  try {
    const result = await getFeishuTenantToken(appId, appSecret);
    if (!result.token) {
      return c.json({ ok: false, error: result.error || "凭证校验失败" }, 400);
    }
    return c.json({ ok: true });
  } catch (err) {
    return c.json(
      { ok: false, error: err instanceof Error ? err.message : "连接飞书接口失败" },
      502
    );
  }
});

feishuRouter.post("/", async (c) => {
  let payload = (await c.req.json().catch(() => null)) as Record<string, any> | null;
  if (!payload) {
    return c.json({ error: "Invalid JSON payload" }, 400);
  }

  const cfg = await loadFeishuConfig(c.env);

  // 0. Decrypt encrypted Feishu event payload if Encrypt Key is enabled
  if (typeof payload.encrypt === "string") {
    if (!cfg.encryptKey) {
      return c.json(
        { error: "Received encrypted Feishu event but FEISHU_ENCRYPT_KEY is not configured" },
        400
      );
    }
    try {
      payload = await decryptFeishuPayload(payload.encrypt, cfg.encryptKey);
    } catch {
      return c.json({ error: "Failed to decrypt Feishu event payload" }, 400);
    }
  }

  // 1. Feishu URL verification handshake
  if (payload.type === "url_verification") {
    if (cfg.verificationToken && payload.token !== cfg.verificationToken) {
      return c.json({ error: "Invalid verification token" }, 401);
    }
    return c.json({ challenge: String(payload.challenge ?? "") });
  }

  // 2. Verify v2.0 header token when configured
  const header = payload.header as Record<string, any> | undefined;
  if (cfg.verificationToken && header?.token !== cfg.verificationToken) {
    return c.json({ error: "Invalid verification token" }, 401);
  }

  const eventType = header?.event_type;
  const eventId = header?.event_id ? String(header.event_id) : "";

  if (eventType !== "im.message.receive_v1") {
    return c.json({ ok: true, ignored: true, event_type: eventType ?? null });
  }

  if (eventId) {
    const claimed = await tryClaimWebhookEvent(c.env.DB, "feishu", eventId);
    if (!claimed) {
      return c.json({ ok: true, duplicate: true, event_id: eventId });
    }
  }

  const message = payload.event?.message as Record<string, any> | undefined;
  const sender = payload.event?.sender?.sender_id?.open_id ?? "feishu-user";
  const messageId = message?.message_id ? String(message.message_id) : "";
  const messageType = String(message?.message_type ?? "text");
  const rawContent = String(message?.content ?? "");

  let transcript = rawContent;
  let title = "飞书消息";
  let tenantToken: string | null = null;

  if (messageType === "text") {
    try {
      const obj = JSON.parse(rawContent) as { text?: string };
      transcript = (obj.text ?? rawContent).trim();
    } catch {
      transcript = rawContent.trim();
    }
    const firstLine = transcript.split(/\r?\n/)[0] ?? "飞书消息";
    title = firstLine.slice(0, 60);
  } else if (messageType === "merge_forward") {
    title = "飞书合并转发消息";
    if (cfg.appId && cfg.appSecret && messageId) {
      const tokenRes = await getFeishuTenantToken(cfg.appId, cfg.appSecret);
      if (tokenRes.token) {
        tenantToken = tokenRes.token;
        const fetched = await fetchFeishuMergedMessages(tokenRes.token, messageId);
        if (fetched) transcript = fetched;
      }
    }
    const parsed = parseMergedChat({ title, raw_text: transcript });
    transcript = parsed.flat_transcript || transcript;
    title = parsed.summary_title;
  } else {
    title = `飞书${messageType}消息`;
  }

  const groupId = await resolveDefaultGroupId(c.env.DB, cfg.defaultGroup);
  if (!groupId) {
    return c.json({ error: "No project group available in database" }, 400);
  }

  const id = newId();
  const now = nowIso();
  await c.env.DB.prepare(
    `INSERT INTO tasks (
       id, group_id, project_id, title, status, priority, owner_ai,
       next_action, blocker, detail_notes, due_at, remind_at, recurrence_rule,
       subtasks_json, sort_order, completed_at, created_at, updated_at
     ) VALUES (?, ?, NULL, ?, 'inbox', 'p2', NULL, ?, '', ?, NULL, NULL, NULL, '[]', 0, NULL, ?, ?)`
  )
    .bind(
      id,
      groupId,
      title,
      `确认来自飞书（${sender}）的消息`,
      transcript,
      now,
      now
    )
    .run();

  const row = await c.env.DB.prepare(`SELECT * FROM tasks WHERE id = ?`).bind(id).first();
  const task = mapTaskRow(row as Record<string, unknown>);

  await writeDualLog(c.env.DB, {
    entityType: "task",
    entityId: id,
    groupId,
    actor: "feishu-bot",
    action: "webhook.feishu",
    summary: `收到飞书消息入库收集箱：「${task.title}」`,
    before: null,
    after: task,
    context: { event_id: eventId, message_id: messageId, message_type: messageType, sender },
  });

  // Also mirror incoming Feishu message into the collaboration room timeline
  try {
    const collabContent = transcript && transcript !== title ? `${title}\n${transcript}` : title;
    await c.env.DB.prepare(
      `INSERT INTO collab_messages (
         id, thread_id, sender, source, device_name, mentions_json, stage, dispatch_status, content, verdict_json, linked_task_id, created_at
       ) VALUES (?, 'main', 'feishu', 'feishu', '飞书机器人', '[]', 'note', 'pending', ?, NULL, ?, ?)`
    )
      .bind(newId(), collabContent.slice(0, 8000), id, now)
      .run();
  } catch {
    // Non-fatal: keep webhook 200 response
  }

  // Best-effort minimal receipt back to Feishu chat (non-fatal)
  if (cfg.appId && cfg.appSecret && messageId) {
    try {
      if (!tenantToken) {
        const tokenRes = await getFeishuTenantToken(cfg.appId, cfg.appSecret);
        tenantToken = tokenRes.token;
      }
      if (tenantToken) {
        await replyFeishuMessage(
          tenantToken,
          messageId,
          "✅ 已记录，详情请在 Project Desk 查看"
        );
      }
    } catch {
      // Non-fatal: keep webhook 200 response
    }
  }

  return c.json({ ok: true, task });
});
