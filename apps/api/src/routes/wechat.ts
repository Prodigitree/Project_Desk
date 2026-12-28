import { Hono } from "hono";
import { z } from "zod";
import {
  type ChatMessageNode,
  CollabAttachmentSchema,
  parseMergedChat,
} from "@project-desk/shared";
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

export const wechatPublicRouter = new Hono<{ Bindings: Env }>();
export const wechatRelayRouter = new Hono<{ Bindings: Env }>();

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64.replace(/\s+/g, ""));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

export async function sha1Hex(input: string): Promise<string> {
  const data = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest("SHA-1", data);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export async function verifyWeComSignature(
  token: string,
  timestamp: string,
  nonce: string,
  encryptOrEcho: string,
  expectedSig: string
): Promise<boolean> {
  const sorted = [token, timestamp, nonce, encryptOrEcho].sort().join("");
  const computed = await sha1Hex(sorted);
  return computed === expectedSig;
}

export async function decryptWeComMessage(
  encodingAesKey: string,
  base64Cipher: string
): Promise<string> {
  const keyBytes = base64ToBytes(`${encodingAesKey}=`);
  const iv = keyBytes.slice(0, 16);
  const cipherBytes = base64ToBytes(base64Cipher);

  const cryptoKey = await crypto.subtle.importKey(
    "raw",
    keyBytes,
    { name: "AES-CBC" },
    false,
    ["decrypt"]
  );
  const padded = new Uint8Array(
    await crypto.subtle.decrypt({ name: "AES-CBC", iv }, cryptoKey, cipherBytes)
  );
  const padLen = padded[padded.length - 1] ?? 0;
  const unpadded = padLen > 0 && padLen <= 32 ? padded.slice(0, padded.length - padLen) : padded;

  // WeCom envelope: 16 random bytes + 4-byte big-endian msg length + msg + corpId
  const view = new DataView(unpadded.buffer, unpadded.byteOffset, unpadded.byteLength);
  const msgLen = view.getUint32(16, false);
  const msgBytes = unpadded.slice(20, 20 + msgLen);
  return new TextDecoder().decode(msgBytes);
}

/**
 * Recursively convert WeCom KF `merged_msg` JSON structure into `ChatMessageNode[]`.
 */
export function convertWeComMergedMsg(mergedMsg: {
  title?: string;
  item?: Array<{
    msgtype?: string;
    send_time?: number;
    sender_name?: string;
    msg_content?: string;
  }>;
}): ChatMessageNode[] {
  const items = Array.isArray(mergedMsg?.item) ? mergedMsg.item : [];
  const nodes: ChatMessageNode[] = [];

  for (const item of items) {
    const sender = item.sender_name ?? "微信好友";
    const ts = item.send_time
      ? new Date(item.send_time * 1000).toISOString().replace("T", " ").slice(0, 16)
      : undefined;

    let parsedContent: Record<string, any> | null = null;
    if (typeof item.msg_content === "string") {
      try {
        parsedContent = JSON.parse(item.msg_content);
      } catch {
        parsedContent = null;
      }
    }

    if (item.msgtype === "merged_msg" && parsedContent?.merged_msg) {
      nodes.push({
        sender,
        ...(ts ? { timestamp: ts } : {}),
        content: parsedContent.merged_msg.title ?? "合并转发的聊天记录",
        children: convertWeComMergedMsg(parsedContent.merged_msg),
      });
    } else if (parsedContent?.text?.content) {
      nodes.push({
        sender,
        ...(ts ? { timestamp: ts } : {}),
        content: String(parsedContent.text.content),
      });
    } else {
      nodes.push({
        sender,
        ...(ts ? { timestamp: ts } : {}),
        content: item.msg_content ?? `[${item.msgtype ?? "消息"}]`,
      });
    }
  }

  return nodes;
}

async function getWeComAccessToken(corpId: string, secret: string): Promise<string | null> {
  const url = `https://qyapi.weixin.qq.com/cgi-bin/gettoken?corpid=${encodeURIComponent(corpId)}&corpsecret=${encodeURIComponent(secret)}`;
  const res = await fetch(url);
  if (!res.ok) return null;
  const data = (await res.json()) as { errcode?: number; access_token?: string };
  return data.errcode === 0 ? (data.access_token ?? null) : null;
}

async function syncWeComKfMessages(env: Env, callbackToken: string, openKfId: string) {
  if (!env.WECHAT_KF_CORP_ID || !env.WECHAT_KF_SECRET) return 0;
  const accessToken = await getWeComAccessToken(env.WECHAT_KF_CORP_ID, env.WECHAT_KF_SECRET);
  if (!accessToken) return 0;

  const cursorKey = `wechat_kf:${openKfId}`;
  const cursorRow = (await env.DB.prepare(`SELECT cursor FROM sync_cursors WHERE key = ?`)
    .bind(cursorKey)
    .first()) as { cursor?: string } | null;

  const syncRes = await fetch(
    `https://qyapi.weixin.qq.com/cgi-bin/kf/sync_msg?access_token=${encodeURIComponent(accessToken)}`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        token: callbackToken,
        open_kfid: openKfId,
        cursor: cursorRow?.cursor ?? "",
        limit: 50,
      }),
    }
  );
  if (!syncRes.ok) return 0;
  const syncData = (await syncRes.json()) as {
    errcode?: number;
    next_cursor?: string;
    msg_list?: Array<Record<string, any>>;
  };
  if (syncData.errcode !== 0) return 0;

  if (syncData.next_cursor) {
    await env.DB.prepare(
      `INSERT INTO sync_cursors (key, cursor, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET cursor = excluded.cursor, updated_at = excluded.updated_at`
    )
      .bind(cursorKey, syncData.next_cursor, nowIso())
      .run();
  }

  const groupId = await resolveDefaultGroupId(
    env.DB,
    env.WECHAT_DEFAULT_GROUP ?? "Daily"
  );
  if (!groupId) return 0;

  let created = 0;
  for (const msg of syncData.msg_list ?? []) {
    const msgId = String(msg.msgid ?? "");
    if (!msgId) continue;
    const claimed = await tryClaimWebhookEvent(env.DB, "wechat_kf", msgId);
    if (!claimed) continue;

    let title = "微信客服消息";
    let transcript = "";
    if (msg.msgtype === "merged_msg" && msg.merged_msg) {
      const nodes = convertWeComMergedMsg(msg.merged_msg);
      const parsed = parseMergedChat({
        title: msg.merged_msg.title,
        messages: nodes,
      });
      title = parsed.summary_title;
      transcript = parsed.flat_transcript;
    } else if (msg.msgtype === "text" && msg.text?.content) {
      transcript = String(msg.text.content).trim();
      title = (transcript.split(/\r?\n/)[0] ?? "微信消息").slice(0, 60);
    } else {
      continue;
    }

    const id = newId();
    const now = nowIso();
    await env.DB.prepare(
      `INSERT INTO tasks (
         id, group_id, project_id, title, status, priority, owner_ai,
         next_action, blocker, detail_notes, due_at, remind_at, recurrence_rule,
         subtasks_json, sort_order, completed_at, created_at, updated_at
       ) VALUES (?, ?, NULL, ?, 'inbox', 'p2', NULL, ?, '', ?, NULL, NULL, NULL, '[]', 0, NULL, ?, ?)`
    )
      .bind(id, groupId, title, "确认来自微信 AI 工具人好友的消息", transcript, now, now)
      .run();

    const row = await env.DB.prepare(`SELECT * FROM tasks WHERE id = ?`).bind(id).first();
    const task = mapTaskRow(row as Record<string, unknown>);
    await writeDualLog(env.DB, {
      entityType: "task",
      entityId: id,
      groupId,
      actor: "wechat-kf",
      action: "webhook.wechat_kf",
      summary: `收到微信合并转发/消息入库收集箱：「${task.title}」`,
      before: null,
      after: task,
      context: { msgid: msgId, msgtype: msg.msgtype, open_kfid: openKfId },
    });
    try {
      const collabContent = transcript && transcript !== title ? `${title}\n${transcript}` : title;
      await env.DB.prepare(
        `INSERT INTO collab_messages (
           id, thread_id, sender, source, device_name, mentions_json, stage, dispatch_status, content, verdict_json, linked_task_id, created_at
         ) VALUES (?, 'main', 'wechat', 'wechat', '微信客服', '[]', 'note', 'pending', ?, NULL, ?, ?)`
      )
        .bind(newId(), collabContent.slice(0, 8000), id, now)
        .run();
    } catch {
      // Non-fatal
    }
    created += 1;
  }

  return created;
}

// WeCom KF URL Verification handshake
wechatPublicRouter.get("/kf", async (c) => {
  const token = c.env.WECHAT_KF_TOKEN;
  const aesKey = c.env.WECHAT_KF_ENCODING_AES_KEY;
  if (!token || !aesKey) {
    return c.json({ error: "WECHAT_KF_TOKEN or WECHAT_KF_ENCODING_AES_KEY not configured" }, 500);
  }
  const msgSig = c.req.query("msg_signature") ?? "";
  const timestamp = c.req.query("timestamp") ?? "";
  const nonce = c.req.query("nonce") ?? "";
  const echostr = c.req.query("echostr") ?? "";

  const ok = await verifyWeComSignature(token, timestamp, nonce, echostr, msgSig);
  if (!ok) {
    return c.text("invalid signature", 401);
  }
  const plain = await decryptWeComMessage(aesKey, echostr);
  return c.text(plain, 200);
});

// WeCom KF Callback event
wechatPublicRouter.post("/kf", async (c) => {
  const token = c.env.WECHAT_KF_TOKEN;
  const aesKey = c.env.WECHAT_KF_ENCODING_AES_KEY;
  if (!token || !aesKey) {
    return c.json({ error: "WECHAT_KF_TOKEN or WECHAT_KF_ENCODING_AES_KEY not configured" }, 500);
  }

  const msgSig = c.req.query("msg_signature") ?? "";
  const timestamp = c.req.query("timestamp") ?? "";
  const nonce = c.req.query("nonce") ?? "";
  const rawBody = await c.req.text();

  const encryptMatch = /<Encrypt><!\[CDATA\[([\s\S]*?)\]\]><\/Encrypt>/i.exec(rawBody);
  const encrypted = encryptMatch?.[1] ?? "";
  if (!encrypted) {
    return c.text("missing Encrypt", 400);
  }

  const ok = await verifyWeComSignature(token, timestamp, nonce, encrypted, msgSig);
  if (!ok) {
    return c.text("invalid signature", 401);
  }

  const xml = await decryptWeComMessage(aesKey, encrypted);
  const cbTokenMatch = /<Token><!\[CDATA\[([\s\S]*?)\]\]><\/Token>/i.exec(xml);
  const openKfIdMatch = /<OpenKfId><!\[CDATA\[([\s\S]*?)\]\]><\/OpenKfId>/i.exec(xml);

  const cbToken = cbTokenMatch?.[1] ?? "";
  const openKfId = openKfIdMatch?.[1] ?? "";
  if (cbToken && openKfId) {
    await syncWeComKfMessages(c.env, cbToken, openKfId);
  }

  return c.text("success", 200);
});

const RelaySchema = z.object({
  group_id: z.string().min(1).optional(),
  project_id: z.string().nullable().optional(),
  title: z.string().max(160).optional(),
  sender: z.string().max(64).optional(),
  device_name: z.string().max(64).optional(),
  external_msg_id: z.string().max(128).optional(),
  xml: z.string().optional(),
  raw_text: z.string().optional(),
  messages: z.array(z.record(z.unknown())).optional(),
  attachments: z.array(CollabAttachmentSchema).optional(),
});

// Direct Bearer-authenticated relay endpoint for WeChat nested <recordinfo> XML or plain forwards
wechatRelayRouter.post("/relay", async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsedBody = RelaySchema.safeParse(body);
  if (!parsedBody.success) {
    return c.json({ error: "Invalid input", details: parsedBody.error.flatten() }, 400);
  }
  const input = parsedBody.data;
  const rawInput = input.xml ?? input.raw_text;
  if (!rawInput?.trim() && !input.messages?.length) {
    return c.json({ error: "xml, raw_text, or messages is required" }, 400);
  }

  if (input.external_msg_id) {
    const claimed = await tryClaimWebhookEvent(
      c.env.DB,
      "wechat_relay",
      input.external_msg_id
    );
    if (!claimed) {
      return c.json({ ok: true, duplicate: true }, 200);
    }
  }

  const parsed = parseMergedChat({
    title: input.title,
    raw_text: rawInput,
    messages: input.messages as ChatMessageNode[] | undefined,
  });

  const bodyText = (parsed.flat_transcript || rawInput || "").trim();
  const isSinglePlain = !input.title && parsed.message_count <= 1 && parsed.max_depth <= 1;
  const cleanTitle = (
    isSinglePlain ? bodyText : parsed.summary_title || input.title || "微信消息"
  )
    .trim()
    .slice(0, 160);
  // Avoid duplicating single-line messages like "重试\n重试" or prefixing "转发记录（1条）\n重试"
  const collabContent =
    isSinglePlain || !bodyText || bodyText === cleanTitle
      ? bodyText || cleanTitle
      : parsed.message_count <= 1 && bodyText.startsWith(cleanTitle)
        ? bodyText
        : cleanTitle && !bodyText.includes(cleanTitle)
          ? `${cleanTitle}\n${bodyText}`
          : bodyText;

  // Extract @mentions if present
  const mentionMatches = Array.from(collabContent.matchAll(/@([a-zA-Z0-9_-]+)/g)).map((m) =>
    m[1].toLowerCase()
  );
  const mentions = Array.from(new Set(mentionMatches));
  const settings = await loadAppSettingsFromDb(c.env.DB);
  const isExplicitTodo = /^#(todo|task|待办)\b/i.test(collabContent.trim());

  let task: ReturnType<typeof mapTaskRow> | null = null;
  const now = nowIso();
  const collabId = newId();

  // Only auto-create an inbox task on explicit #todo/#task or explicit group_id/project_id;
  // never silently dump every chat message into the user's first business department.
  let taskGroupId: string | null = null;
  if (isExplicitTodo || input.group_id || input.project_id) {
    taskGroupId = await resolveDefaultGroupId(
      c.env.DB,
      input.group_id ?? c.env.WECHAT_DEFAULT_GROUP ?? null
    );
    const id = newId();
    const nextAction = `确认来自微信中转的 ${parsed.message_count} 条消息（嵌套${parsed.max_depth}层）`;

    await c.env.DB.prepare(
      `INSERT INTO tasks (
         id, group_id, project_id, title, status, priority, owner_ai,
         next_action, blocker, detail_notes, due_at, remind_at, recurrence_rule,
         subtasks_json, sort_order, completed_at, created_at, updated_at
       ) VALUES (?, ?, ?, ?, 'inbox', 'p2', NULL, ?, '', ?, NULL, NULL, NULL, '[]', 0, NULL, ?, ?)`
    )
      .bind(
        id,
        taskGroupId,
        input.project_id ?? null,
        cleanTitle,
        nextAction.slice(0, 300),
        bodyText,
        now,
        now
      )
      .run();

    const row = await c.env.DB.prepare(`SELECT * FROM tasks WHERE id = ?`).bind(id).first();
    task = mapTaskRow(row as Record<string, unknown>);

    await writeDualLog(c.env.DB, {
      entityType: "task",
      entityId: id,
      groupId: taskGroupId,
      projectId: task.project_id,
      actor: "wechat-relay",
      action: "webhook.wechat_relay",
      summary: `收到微信中转入库收集箱：「${task.title}」`,
      before: null,
      after: task,
      context: {
        sender: input.sender ?? null,
        participants: parsed.participants,
        message_count: parsed.message_count,
        max_depth: parsed.max_depth,
      },
    });
  }

  const hasAttachments = Array.isArray(input.attachments) && input.attachments.length > 0;

  // 15-second media-text coalescing for plain text arriving right after media
  if (!hasAttachments && !isExplicitTodo && !input.group_id && !input.project_id) {
    const merged = await tryCoalesceMediaWithText(c.env.DB, "wechat", collabContent, mentions);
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
      return c.json({ ok: true, coalesced: true, collab_id: merged.message.id, task: null, parsed });
    }
  }

  const metaObj: Record<string, unknown> = {};
  if (parsed.max_depth > 0 || parsed.message_count > 1) {
    metaObj.merged_chat = {
      title: cleanTitle,
      nodes: parsed.nodes,
    };
  }
  if (hasAttachments) {
    metaObj.attachments = input.attachments;
  }
  const metadataJson = Object.keys(metaObj).length > 0 ? JSON.stringify(metaObj) : null;

  await c.env.DB.prepare(
    `INSERT INTO collab_messages (
       id, thread_id, sender, source, device_name, mentions_json, stage, dispatch_status, dispatch_error, reply_to_id, metadata_json, content, verdict_json, linked_task_id, created_at
     ) VALUES (?, 'main', 'wechat', 'wechat', ?, ?, 'note', ?, NULL, NULL, ?, ?, NULL, ?, ?)`
  )
    .bind(
      collabId,
      input.device_name?.trim() || "微信中转",
      JSON.stringify(mentions),
      mentions.length > 0 ? "pending" : "none",
      metadataJson,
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

  return c.json({ ok: true, task, collab_id: collabId, parsed }, 201);
});
