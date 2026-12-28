import { Hono } from "hono";
import { parseMergedChat } from "@project-desk/shared";
import type { CollabAttachment, CollabMetadata } from "@project-desk/shared";
import {
  type Env,
  mapCollabRow,
  mapTaskRow,
  newId,
  nowIso,
  resolveDefaultGroupId,
  tryClaimWebhookEvent,
  writeDualLog,
} from "../db.ts";
import {
  dispatchMentionsForMessage,
  loadAppSettingsFromDb,
  runTriageForMessage,
  tryCoalesceMediaWithText,
} from "./collab.ts";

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
  const metadata: CollabMetadata = {};
  const attachments: CollabAttachment[] = [];

  const buildFeishuMediaUrl = (fileKey: string, kind: CollabAttachment["kind"]) =>
    messageId && fileKey
      ? `/api/v1/media/feishu/${encodeURIComponent(messageId)}/${encodeURIComponent(fileKey)}?type=${kind === "image" ? "image" : "file"}`
      : undefined;

  if (messageType === "text") {
    try {
      const obj = JSON.parse(rawContent) as { text?: string };
      transcript = (obj.text ?? rawContent).trim();
    } catch {
      transcript = rawContent.trim();
    }
    const firstLine = transcript.split(/\r?\n/)[0] ?? "飞书消息";
    title = firstLine.slice(0, 60);
  } else if (messageType === "post") {
    try {
      const obj = JSON.parse(rawContent) as {
        title?: string;
        content?: Array<Array<Record<string, unknown>>>;
      };
      const textParts: string[] = [];
      if (obj.title?.trim()) textParts.push(obj.title.trim());
      for (const row of obj.content ?? []) {
        if (!Array.isArray(row)) continue;
        const lineParts: string[] = [];
        for (const el of row) {
          if (el.tag === "text" && typeof el.text === "string") {
            lineParts.push(el.text);
          } else if (el.tag === "img" && typeof el.image_key === "string") {
            attachments.push({
              id: newId(),
              kind: "image",
              key: el.image_key,
              url: buildFeishuMediaUrl(el.image_key, "image"),
              width: typeof el.width === "number" ? el.width : undefined,
              height: typeof el.height === "number" ? el.height : undefined,
            });
          } else if (el.tag === "media" && typeof el.file_key === "string") {
            attachments.push({
              id: newId(),
              kind: "video",
              key: el.file_key,
              url: buildFeishuMediaUrl(el.file_key, "video"),
            });
          } else if (el.tag === "a" && typeof el.text === "string") {
            lineParts.push(el.href ? `${el.text} (${el.href})` : el.text);
          }
        }
        const line = lineParts.join("").trim();
        if (line) textParts.push(line);
      }
      transcript = textParts.join("\n").trim() || `[飞书图文消息，共 ${attachments.length} 个媒体]`;
      title = (textParts[0] || `飞书图文（${attachments.length} 个附件）`).slice(0, 60);
    } catch {
      title = "飞书图文消息";
      transcript = rawContent;
    }
  } else if (messageType === "image") {
    try {
      const obj = JSON.parse(rawContent) as { image_key?: string };
      if (obj.image_key) {
        attachments.push({
          id: newId(),
          kind: "image",
          key: obj.image_key,
          url: buildFeishuMediaUrl(obj.image_key, "image"),
        });
      }
    } catch {
      // keep raw
    }
    title = "飞书图片消息";
    transcript = "[图片]";
  } else if (messageType === "video" || messageType === "media") {
    try {
      const obj = JSON.parse(rawContent) as { file_key?: string; file_name?: string };
      if (obj.file_key) {
        attachments.push({
          id: newId(),
          kind: "video",
          key: obj.file_key,
          url: buildFeishuMediaUrl(obj.file_key, "video"),
          name: obj.file_name,
        });
      }
    } catch {
      // keep raw
    }
    title = "飞书视频消息";
    transcript = "[视频]";
  } else if (messageType === "audio") {
    try {
      const obj = JSON.parse(rawContent) as { file_key?: string };
      if (obj.file_key) {
        attachments.push({
          id: newId(),
          kind: "audio",
          key: obj.file_key,
          url: buildFeishuMediaUrl(obj.file_key, "audio"),
        });
      }
    } catch {
      // keep raw
    }
    title = "飞书语音消息";
    transcript = "[语音]";
  } else if (messageType === "file") {
    try {
      const obj = JSON.parse(rawContent) as { file_key?: string; file_name?: string };
      if (obj.file_key) {
        attachments.push({
          id: newId(),
          kind: "file",
          key: obj.file_key,
          url: buildFeishuMediaUrl(obj.file_key, "file"),
          name: obj.file_name,
        });
      }
      title = obj.file_name ? `[文件: ${obj.file_name}]` : "飞书文件消息";
      transcript = title;
    } catch {
      title = "飞书文件消息";
    }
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
    metadata.merged_chat = {
      title,
      nodes: parsed.nodes as unknown as Array<Record<string, unknown>>,
    };
  } else {
    title = `飞书${messageType}消息`;
  }

  if (attachments.length > 0) {
    metadata.attachments = attachments;
  }

  const collabContent =
    transcript && transcript !== title && !transcript.startsWith(title)
      ? `${title}\n${transcript}`
      : transcript || title;

  const mentions = Array.from(
    new Set(
      Array.from(collabContent.matchAll(/@([a-zA-Z0-9_-]+)/g)).map((m) =>
        m[1].toLowerCase()
      )
    )
  );
  const settings = await loadAppSettingsFromDb(c.env.DB);
  const isExplicitTodo = /^#(todo|task|待办)\b/i.test(collabContent.trim());

  const now = nowIso();
  const collabId = newId();
  let task: ReturnType<typeof mapTaskRow> | null = null;

  // Only create inbox task directly on explicit #todo/#task or when user explicitly configured a default group.
  if (isExplicitTodo || cfg.defaultGroup) {
    const groupId = await resolveDefaultGroupId(c.env.DB, cfg.defaultGroup || null);
    const id = newId();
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
    task = mapTaskRow(row as Record<string, unknown>);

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
  }

  // 15-second media-text coalescing for plain Feishu text arriving right after media
  if (messageType === "text" && attachments.length === 0 && !isExplicitTodo) {
    const merged = await tryCoalesceMediaWithText(c.env.DB, "feishu", collabContent, mentions);
    if (merged.coalesced && merged.message) {
      if (mentions.length > 0 && settings.imAutoDispatchMentions) {
        await dispatchMentionsForMessage(c.env.DB, merged.message);
      } else if (
        mentions.length === 0 &&
        (settings.imIngestMode === "triage_confirm" ||
          settings.imIngestMode === "triage_auto")
      ) {
        await runTriageForMessage(
          c.env.DB,
          merged.message,
          settings.imIngestMode === "triage_auto"
        );
      }
      return c.json({ ok: true, coalesced: true, collab_id: merged.message.id });
    }
  }

  // Always mirror incoming Feishu message into the collaboration room timeline
  try {
    await c.env.DB.prepare(
      `INSERT INTO collab_messages (
         id, thread_id, sender, source, device_name, mentions_json, stage, dispatch_status, dispatch_error, reply_to_id, metadata_json, content, verdict_json, linked_task_id, created_at
       ) VALUES (?, 'main', 'feishu', 'feishu', '飞书机器人', ?, 'note', ?, NULL, NULL, ?, ?, NULL, ?, ?)`
    )
      .bind(
        collabId,
        JSON.stringify(mentions),
        mentions.length > 0 ? "pending" : "none",
        Object.keys(metadata).length > 0 ? JSON.stringify(metadata) : null,
        collabContent.slice(0, 8000),
        task?.id ?? null,
        now
      )
      .run();

    const collabRow = await c.env.DB.prepare(`SELECT * FROM collab_messages WHERE id = ?`)
      .bind(collabId)
      .first();
    if (collabRow) {
      const collabMsg = mapCollabRow(collabRow as Record<string, unknown>);
      if (mentions.length > 0 && settings.imAutoDispatchMentions) {
        await dispatchMentionsForMessage(c.env.DB, collabMsg);
      } else if (
        mentions.length === 0 &&
        (settings.imIngestMode === "triage_confirm" ||
          settings.imIngestMode === "triage_auto")
      ) {
        await runTriageForMessage(
          c.env.DB,
          collabMsg,
          settings.imIngestMode === "triage_auto"
        );
      }
    }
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
        const replyText =
          messageType === "audio"
            ? "收到语音消息，暂不支持语音转文字，请长按转文字后再发送。"
            : "✅ 已记录，详情请在 Project Desk 查看";
        await replyFeishuMessage(tenantToken, messageId, replyText);
      }
    } catch {
      // Non-fatal: keep webhook 200 response
    }
  }

  return c.json({ ok: true, task, collab_id: collabId });
});
