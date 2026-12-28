#!/usr/bin/env node
import * as fs from "node:fs";
import * as http from "node:http";
import * as path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import * as lark from "@larksuiteoapi/node-sdk";

const BRIDGE_VERSION = "0.17.2";
const MAX_MESSAGES = 100;
const MAX_LOGS = 150;
const MAX_SEEN_IDS = 1000;

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const pkgRoot = path.resolve(__dirname, "..");
const repoRoot = path.resolve(pkgRoot, "..", "..");
const stateFilePath = path.join(pkgRoot, ".state.local");

function loadEnvFile(filePath: string): void {
  if (!fs.existsSync(filePath)) return;
  try {
    const raw = fs.readFileSync(filePath, "utf8");
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const eqIdx = trimmed.indexOf("=");
      if (eqIdx <= 0) continue;
      const key = trimmed.slice(0, eqIdx).trim();
      if (!key || process.env[key] !== undefined) continue;
      let val = trimmed.slice(eqIdx + 1).trim();
      if (
        (val.startsWith("\"") && val.endsWith("\"")) ||
        (val.startsWith("'") && val.endsWith("'"))
      ) {
        val = val.slice(1, -1);
      }
      process.env[key] = val;
    }
  } catch {
    // ignore unreadable env file
  }
}

loadEnvFile(path.join(pkgRoot, ".env.local"));
loadEnvFile(path.join(repoRoot, ".env.local"));

const apiBase = (
  process.env.PROJECT_DESK_API_URL ?? "https://project-desk-api.prodigitree.workers.dev"
)
  .trim()
  .replace(/\/+$/, "");
const apiToken = (process.env.PROJECT_DESK_API_TOKEN ?? "").trim();
const autoReply = (process.env.FEISHU_AUTO_REPLY ?? "true").toLowerCase() !== "false";
const uiPort = Number(process.env.FEISHU_UI_PORT ?? 4789);
const openUi = (process.env.FEISHU_OPEN_UI ?? "true").toLowerCase() !== "false";

type BridgeStatus = "starting" | "connected" | "error";

interface KnownChat {
  chatId: string;
  chatType: "p2p" | "group";
  updatedAt: string;
}

interface PersistedState {
  lastSyncAt: string | null;
  knownChats: Record<string, KnownChat>;
  seenMessageIds: string[];
}

interface BridgeMessage {
  id: string;
  time: string;
  mode: "实时" | "补拉";
  chatType: "私聊" | "群聊";
  msgType: string;
  senderId: string;
  title: string;
  preview: string;
  taskId: string | null;
  replied: boolean;
  error?: string;
}

interface BridgeLog {
  time: string;
  level: "info" | "warn" | "error";
  text: string;
}

const persisted: PersistedState = {
  lastSyncAt: null,
  knownChats: {},
  seenMessageIds: [],
};
const seenMessageIds = new Set<string>();

function loadState(): void {
  if (!fs.existsSync(stateFilePath)) return;
  try {
    const raw = fs.readFileSync(stateFilePath, "utf8");
    const parsed = JSON.parse(raw) as Partial<PersistedState>;
    if (typeof parsed.lastSyncAt === "string" || parsed.lastSyncAt === null) {
      persisted.lastSyncAt = parsed.lastSyncAt ?? null;
    }
    if (parsed.knownChats && typeof parsed.knownChats === "object") {
      persisted.knownChats = parsed.knownChats;
    }
    if (Array.isArray(parsed.seenMessageIds)) {
      persisted.seenMessageIds = parsed.seenMessageIds.filter(
        (id): id is string => typeof id === "string" && id.length > 0
      );
      if (persisted.seenMessageIds.length > MAX_SEEN_IDS) {
        persisted.seenMessageIds = persisted.seenMessageIds.slice(-MAX_SEEN_IDS);
      }
      for (const id of persisted.seenMessageIds) {
        seenMessageIds.add(id);
      }
    }
  } catch {
    // ignore corrupt state file
  }
}

function saveState(): void {
  try {
    persisted.seenMessageIds = Array.from(seenMessageIds).slice(-MAX_SEEN_IDS);
    fs.writeFileSync(stateFilePath, JSON.stringify(persisted, null, 2), "utf8");
  } catch {
    // ignore write failure
  }
}

function recordChat(chatId: string | null | undefined, chatType: "p2p" | "group" = "p2p"): void {
  const id = (chatId ?? "").trim();
  if (!id) return;
  persisted.knownChats[id] = {
    chatId: id,
    chatType,
    updatedAt: new Date().toISOString(),
  };
  saveState();
}

function markSeen(id: string): boolean {
  if (!id) return true;
  if (seenMessageIds.has(id)) return false;
  seenMessageIds.add(id);
  if (seenMessageIds.size > MAX_SEEN_IDS) {
    const first = seenMessageIds.values().next().value;
    if (first) seenMessageIds.delete(first);
  }
  saveState();
  return true;
}

loadState();

const state: {
  version: string;
  status: BridgeStatus;
  error: string | null;
  appIdMasked: string;
  apiBase: string;
  startedAt: string;
  lastSyncAt: string | null;
  knownChatCount: number;
  ingestedCount: number;
  messages: BridgeMessage[];
  logs: BridgeLog[];
} = {
  version: BRIDGE_VERSION,
  status: "starting",
  error: null,
  appIdMasked: "-",
  apiBase,
  startedAt: new Date().toISOString(),
  lastSyncAt: persisted.lastSyncAt,
  knownChatCount: Object.keys(persisted.knownChats).length,
  ingestedCount: 0,
  messages: [],
  logs: [],
};

function syncMetaCounts(): void {
  state.lastSyncAt = persisted.lastSyncAt;
  state.knownChatCount = Object.keys(persisted.knownChats).length;
}

function addLog(level: BridgeLog["level"], text: string): void {
  const entry: BridgeLog = {
    time: new Date().toISOString(),
    level,
    text,
  };
  state.logs.unshift(entry);
  if (state.logs.length > MAX_LOGS) {
    state.logs.length = MAX_LOGS;
  }
  const prefix = `[feishu-bridge]`;
  if (level === "error") console.error(`${prefix} ${text}`);
  else if (level === "warn") console.warn(`${prefix} ${text}`);
  else console.log(`${prefix} ${text}`);
}

function addMessage(msg: BridgeMessage): void {
  state.messages.unshift(msg);
  if (state.messages.length > MAX_MESSAGES) {
    state.messages.length = MAX_MESSAGES;
  }
}

let larkClient: lark.Client | null = null;
let activeDefaultGroup = "";
let wsStarted = false;
let connecting = false;
let syncing = false;

const authHeaders = {
  "Content-Type": "application/json",
  Authorization: `Bearer ${apiToken}`,
};

async function fetchJson<T>(reqPath: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`${apiBase}${reqPath}`, {
    ...init,
    headers: {
      ...authHeaders,
      ...(init.headers as Record<string, string> | undefined),
    },
  });
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} ${reqPath}: ${text.slice(0, 200)}`);
  }
  return JSON.parse(text) as T;
}

async function resolveFeishuCredentials(): Promise<{
  appId: string;
  appSecret: string;
  defaultGroup: string;
}> {
  let appId = (process.env.FEISHU_APP_ID ?? "").trim();
  let appSecret = (process.env.FEISHU_APP_SECRET ?? "").trim();
  let defaultGroup = (process.env.FEISHU_DEFAULT_GROUP ?? "").trim();

  if (!appId || !appSecret || !defaultGroup) {
    const res = await fetchJson<{
      settings: {
        feishuAppId?: string;
        feishuAppSecret?: string;
        feishuDefaultGroup?: string;
      } | null;
    }>("/api/v1/settings");
    if (res.settings) {
      if (!appId && res.settings.feishuAppId) appId = res.settings.feishuAppId.trim();
      if (!appSecret && res.settings.feishuAppSecret) {
        appSecret = res.settings.feishuAppSecret.trim();
      }
      if (!defaultGroup && res.settings.feishuDefaultGroup) {
        defaultGroup = res.settings.feishuDefaultGroup.trim();
      }
    }
  }

  if (!appId || !appSecret) {
    throw new Error(
      "未找到飞书 App ID / App Secret。请先在 Project Desk「设置 → 微信与飞书」中保存凭证。"
    );
  }
  return { appId, appSecret, defaultGroup };
}

async function resolveTargetGroupId(preferred: string): Promise<string> {
  const res = await fetchJson<{
    groups: Array<{ id: string; name: string; archived: boolean }>;
  }>("/api/v1/groups");
  const active = res.groups.filter((g) => !g.archived);
  if (preferred) {
    const found = active.find((g) => g.id === preferred || g.name === preferred);
    if (found) return found.id;
  }
  if (!active[0]) {
    throw new Error("Project Desk 中没有可用的项目组。");
  }
  return active[0].id;
}

async function expandMergeForward(client: lark.Client, messageId: string): Promise<string> {
  const detail = await client.im.message.get({
    path: { message_id: messageId },
  });
  const items = detail.data?.items ?? [];
  const lines: string[] = [];
  for (const item of items) {
    if (item.msg_type === "merge_forward") continue;
    const itemSenderId = item.sender?.id ?? "飞书成员";
    let text = item.body?.content ?? "";
    try {
      const parsed = JSON.parse(text) as { text?: string };
      if (typeof parsed.text === "string") text = parsed.text;
    } catch {
      // keep raw
    }
    lines.push(`${itemSenderId}: ${text}`);
  }
  return lines.join("\n");
}

async function ingestFeishuMessage(input: {
  client: lark.Client;
  messageId: string;
  chatId: string;
  chatTypeRaw: string;
  msgType: string;
  rawContent: string;
  senderId: string;
  mode: "实时" | "补拉";
  allowAutoReply: boolean;
}): Promise<"ingested" | "skipped"> {
  const { client, messageId, chatId, chatTypeRaw, msgType, rawContent, senderId, mode, allowAutoReply } =
    input;
  const normalizedChatType: "p2p" | "group" = chatTypeRaw === "group" ? "group" : "p2p";
  const chatTypeLabel: "私聊" | "群聊" = normalizedChatType === "group" ? "群聊" : "私聊";

  if (chatId) {
    recordChat(chatId, normalizedChatType);
  }
  if (!markSeen(messageId)) {
    return "skipped";
  }

  let title = "飞书消息";
  let transcript = rawContent;

  try {
    if (msgType === "text") {
      try {
        const parsed = JSON.parse(rawContent) as { text?: string };
        transcript = (parsed.text ?? rawContent).trim();
      } catch {
        transcript = rawContent.trim();
      }
      title = (transcript.split(/\r?\n/)[0] ?? "飞书消息").slice(0, 60);
    } else if (msgType === "merge_forward" && messageId) {
      title = "飞书合并转发消息";
      try {
        const expanded = await expandMergeForward(client, messageId);
        if (expanded) transcript = expanded;
      } catch (err) {
        addLog(
          "warn",
          `merge_forward expand failed: ${err instanceof Error ? err.message : String(err)}`
        );
      }
    } else {
      title = `飞书 ${msgType} 消息`;
    }

    const groupId = await resolveTargetGroupId(activeDefaultGroup);

    const ingestRes = await fetchJson<{ task: { id: string; title: string } }>(
      "/api/v1/ingest/chat",
      {
        method: "POST",
        body: JSON.stringify({
          source: "feishu",
          group_id: groupId,
          title,
          raw_text: transcript || title,
          actor: "feishu-bridge",
          context: {
            message_id: messageId,
            message_type: msgType,
            chat_id: chatId || null,
            chat_type: normalizedChatType,
            sync_mode: mode === "补拉" ? "backfill" : "realtime",
          },
        }),
      }
    );

    const collabContent = transcript && transcript !== title ? `${title}\n${transcript}` : title;
    await fetchJson("/api/v1/collab", {
      method: "POST",
      body: JSON.stringify({
        thread_id: "main",
        sender: "feishu",
        source: "feishu",
        device_name: mode === "补拉" ? "飞书补拉" : "飞书长连接",
        stage: "note",
        dispatch_status: "pending",
        content: collabContent.slice(0, 8000),
        linked_task_id: ingestRes.task.id,
        actor: "feishu-bridge",
      }),
    });

    let replied = false;
    if (allowAutoReply && autoReply && messageId) {
      try {
        await client.im.message.reply({
          path: { message_id: messageId },
          data: {
            msg_type: "text",
            content: JSON.stringify({ text: "✅ 已记录，详情请在 Project Desk 查看" }),
          },
        });
        replied = true;
      } catch (err) {
        addLog("warn", `auto-reply failed: ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    persisted.lastSyncAt = new Date().toISOString();
    saveState();
    state.ingestedCount += 1;
    syncMetaCounts();

    addMessage({
      id: messageId || `${Date.now()}`,
      time: new Date().toISOString(),
      mode,
      chatType: chatTypeLabel,
      msgType,
      senderId,
      title: ingestRes.task.title,
      preview: transcript.slice(0, 300),
      taskId: ingestRes.task.id,
      replied,
    });
    addLog("info", `Ingested [${mode}/${chatTypeLabel}] "${ingestRes.task.title}" (${ingestRes.task.id})`);
    return "ingested";
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err);
    addMessage({
      id: messageId || `${Date.now()}`,
      time: new Date().toISOString(),
      mode,
      chatType: chatTypeLabel,
      msgType,
      senderId,
      title,
      preview: transcript.slice(0, 300),
      taskId: null,
      replied: false,
      error: errMsg,
    });
    addLog("error", `Failed to handle message: ${errMsg}`);
    throw err;
  }
}

async function seedKnownChatsFromExport(): Promise<void> {
  try {
    const dump = await fetchJson<{
      logs?: Array<{ action?: string; detail_json?: string | null; context_json?: string | null }>;
    }>("/api/v1/export");
    const logs = dump.logs ?? [];
    let added = 0;
    for (const log of logs) {
      const raw = log.detail_json ?? log.context_json ?? "";
      if (!raw || !raw.includes("chat_id")) continue;
      try {
        const parsed = JSON.parse(raw) as {
          chat_id?: string | null;
          chat_type?: string | null;
          context?: { chat_id?: string | null; chat_type?: string | null };
        };
        const cid = parsed.chat_id ?? parsed.context?.chat_id ?? "";
        const ctype = parsed.chat_type ?? parsed.context?.chat_type ?? "p2p";
        if (cid && !persisted.knownChats[cid]) {
          persisted.knownChats[cid] = {
            chatId: cid,
            chatType: ctype === "group" ? "group" : "p2p",
            updatedAt: new Date().toISOString(),
          };
          added += 1;
        }
      } catch {
        // ignore unparseable log detail
      }
    }
    if (added > 0) {
      saveState();
      syncMetaCounts();
      addLog("info", `Seeded ${added} chat(s) from Project Desk export history.`);
    }
  } catch (err) {
    addLog("warn", `Seed chats from export skipped: ${err instanceof Error ? err.message : String(err)}`);
  }
}

async function refreshGroupChats(client: lark.Client): Promise<void> {
  try {
    const res = await client.im.chat.list({
      params: { page_size: 50 },
    });
    const items = res.data?.items ?? [];
    let added = 0;
    for (const item of items) {
      if (item.chat_id && !persisted.knownChats[item.chat_id]) {
        persisted.knownChats[item.chat_id] = {
          chatId: item.chat_id,
          chatType: "group",
          updatedAt: new Date().toISOString(),
        };
        added += 1;
      }
    }
    if (added > 0) {
      saveState();
      syncMetaCounts();
      addLog("info", `Discovered ${added} group chat(s) from Feishu.`);
    }
  } catch (err) {
    addLog("warn", `Feishu chat.list skipped: ${err instanceof Error ? err.message : String(err)}`);
  }
}

function formatFeishuApiError(err: unknown): string {
  const anyErr = err as {
    message?: string;
    response?: { data?: { code?: number; msg?: string } };
  };
  const code = anyErr?.response?.data?.code;
  const msg = anyErr?.response?.data?.msg ?? anyErr?.message ?? String(err);
  if (code === 99991672 || /permission|scope|99991672/i.test(msg)) {
    return `飞书权限不足（${code ?? "permission"}）：请在飞书开放平台开启 im:message:readonly 与 im:message.p2p_msg:readonly（群聊还需 im:message.group_msg）并发布应用版本。`;
  }
  return code ? `飞书接口错误 (${code}): ${msg}` : msg;
}

async function syncMissedMessages(sinceIso?: string): Promise<{
  ok: boolean;
  checkedChats: number;
  syncedCount: number;
  skippedCount: number;
  errors: string[];
  lastSyncAt: string | null;
}> {
  if (!larkClient) {
    return {
      ok: false,
      checkedChats: 0,
      syncedCount: 0,
      skippedCount: 0,
      errors: ["飞书客户端尚未就绪，请先点击「重新连接」。"],
      lastSyncAt: persisted.lastSyncAt,
    };
  }
  if (syncing) {
    return {
      ok: false,
      checkedChats: 0,
      syncedCount: 0,
      skippedCount: 0,
      errors: ["正在同步中，请稍候。"],
      lastSyncAt: persisted.lastSyncAt,
    };
  }

  syncing = true;
  const client = larkClient;
  const nowSec = Math.floor(Date.now() / 1000);
  const baseTs = sinceIso ?? persisted.lastSyncAt;
  const parsedMs = baseTs ? Date.parse(baseTs) : Number.NaN;
  const startSec = Number.isFinite(parsedMs)
    ? Math.max(0, Math.floor(parsedMs / 1000) - 60)
    : nowSec - 86400;

  let checkedChats = 0;
  let syncedCount = 0;
  let skippedCount = 0;
  const errors: string[] = [];

  try {
    addLog(
      "info",
      `Syncing missed messages from ${new Date(startSec * 1000).toISOString()} to ${new Date(nowSec * 1000).toISOString()}...`
    );
    await refreshGroupChats(client);
    const chats = Object.values(persisted.knownChats);
    if (chats.length === 0) {
      return {
        ok: true,
        checkedChats: 0,
        syncedCount: 0,
        skippedCount: 0,
        errors: ["尚未记录到飞书会话，请先给机器人发一条消息建立会话记录。"],
        lastSyncAt: persisted.lastSyncAt,
      };
    }

    for (const chat of chats) {
      checkedChats += 1;
      let pageToken: string | undefined;
      let pageCount = 0;
      try {
        do {
          pageCount += 1;
          const res = await client.im.message.list({
            params: {
              container_id_type: "chat",
              container_id: chat.chatId,
              start_time: String(startSec),
              end_time: String(nowSec),
              sort_type: "ByCreateTimeAsc",
              page_size: 50,
              ...(pageToken ? { page_token: pageToken } : {}),
            },
          });
          const items = res.data?.items ?? [];
          for (const item of items) {
            if (item.sender?.sender_type === "app") continue;
            const msgId = item.message_id ?? "";
            if (!msgId) continue;
            if (seenMessageIds.has(msgId)) {
              skippedCount += 1;
              continue;
            }
            const status = await ingestFeishuMessage({
              client,
              messageId: msgId,
              chatId: chat.chatId,
              chatTypeRaw: chat.chatType,
              msgType: item.msg_type ?? "text",
              rawContent: item.body?.content ?? "",
              senderId: item.sender?.id ?? "",
              mode: "补拉",
              allowAutoReply: false,
            });
            if (status === "ingested") syncedCount += 1;
            else skippedCount += 1;
          }
          pageToken = res.data?.has_more ? res.data?.page_token : undefined;
        } while (pageToken && pageCount < 5);
      } catch (err) {
        const msg = formatFeishuApiError(err);
        errors.push(`会话 ${chat.chatId.slice(0, 10)}…：${msg}`);
        addLog("warn", `Sync failed for chat ${chat.chatId}: ${msg}`);
      }
    }

    persisted.lastSyncAt = new Date().toISOString();
    saveState();
    syncMetaCounts();
    addLog("info", `Sync finished: checked=${checkedChats}, synced=${syncedCount}, skipped=${skippedCount}, errors=${errors.length}`);
    return {
      ok: errors.length === 0,
      checkedChats,
      syncedCount,
      skippedCount,
      errors,
      lastSyncAt: persisted.lastSyncAt,
    };
  } finally {
    syncing = false;
  }
}

async function connectFeishu(): Promise<void> {
  if (connecting) return;
  connecting = true;
  state.status = "starting";
  state.error = null;

  try {
    if (!apiToken) {
      throw new Error(
        "缺少 PROJECT_DESK_API_TOKEN。请检查 packages/feishu-bridge/.env.local。"
      );
    }

    addLog("info", `Loading config from ${apiBase}...`);
    const { appId, appSecret, defaultGroup } = await resolveFeishuCredentials();
    activeDefaultGroup = defaultGroup;
    state.appIdMasked = `${appId.slice(0, 8)}***`;
    addLog(
      "info",
      `Credentials loaded (appId=${state.appIdMasked}, defaultGroup=${defaultGroup || "(first active)"})`
    );

    const client = new lark.Client({
      appId,
      appSecret,
      domain: lark.Domain.Feishu,
    });
    larkClient = client;

    await seedKnownChatsFromExport();
    await refreshGroupChats(client);

    if (!wsStarted) {
      const dispatcher = new lark.EventDispatcher({}).register({
        "im.message.receive_v1": async (data) => {
          const message = data.message;
          try {
            await ingestFeishuMessage({
              client,
              messageId: message?.message_id ?? "",
              chatId: message?.chat_id ?? "",
              chatTypeRaw: message?.chat_type ?? "p2p",
              msgType: message?.message_type ?? "text",
              rawContent: message?.content ?? "",
              senderId: data.sender?.sender_id?.open_id ?? "",
              mode: "实时",
              allowAutoReply: true,
            });
          } catch {
            // already logged inside ingestFeishuMessage
          }
        },
      });

      const wsClient = new lark.WSClient({
        appId,
        appSecret,
        domain: lark.Domain.Feishu,
        loggerLevel: lark.LoggerLevel.info,
      });

      addLog("info", "Starting Feishu WebSocket long connection...");
      await wsClient.start({ eventDispatcher: dispatcher });
      wsStarted = true;
    }

    state.status = "connected";
    state.error = null;
    syncMetaCounts();
    addLog("info", "Long connection established. Ready to receive events.");
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err);
    state.status = "error";
    state.error = errMsg;
    addLog("error", `Connection failed: ${errMsg}`);
  } finally {
    connecting = false;
  }
}

function renderDashboardHtml(): string {
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Project Desk · 飞书中转站</title>
  <style>
    :root {
      color-scheme: light;
      --bg: #f6f7f9;
      --card: #ffffff;
      --border: #e5e7eb;
      --text: #111827;
      --muted: #6b7280;
      --accent: #2563eb;
      --accent-soft: #eff6ff;
      --ok: #15803d;
      --ok-bg: #dcfce7;
      --warn: #b45309;
      --warn-bg: #fef3c7;
      --err: #b91c1c;
      --err-bg: #fee2e2;
      --radius: 12px;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
      background: var(--bg);
      color: var(--text);
      font-size: 14px;
      line-height: 1.5;
    }
    .wrap {
      max-width: 960px;
      margin: 0 auto;
      padding: 20px;
      display: flex;
      flex-direction: column;
      gap: 14px;
    }
    .header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      flex-wrap: wrap;
    }
    .title-group {
      display: flex;
      align-items: center;
      gap: 10px;
    }
    h1 {
      margin: 0;
      font-size: 19px;
      font-weight: 700;
      letter-spacing: -0.01em;
    }
    .ver {
      font-size: 12px;
      color: var(--muted);
      background: #e5e7eb80;
      padding: 2px 8px;
      border-radius: 999px;
    }
    .pill {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      font-size: 12px;
      font-weight: 600;
      padding: 4px 10px;
      border-radius: 999px;
    }
    .pill::before {
      content: "";
      width: 7px;
      height: 7px;
      border-radius: 50%;
      background: currentColor;
    }
    .pill.starting { color: var(--warn); background: var(--warn-bg); }
    .pill.connected { color: var(--ok); background: var(--ok-bg); }
    .pill.error, .pill.stopped { color: var(--err); background: var(--err-bg); }
    .actions {
      display: flex;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
    }
    button, .btn {
      appearance: none;
      border: 1px solid var(--border);
      background: var(--card);
      color: var(--text);
      font-size: 13px;
      font-weight: 500;
      padding: 6px 12px;
      border-radius: 8px;
      cursor: pointer;
      text-decoration: none;
      transition: background 0.15s, border-color 0.15s;
    }
    button:hover, .btn:hover { background: #f3f4f6; }
    button.primary, .btn.primary {
      background: var(--accent);
      border-color: var(--accent);
      color: #fff;
    }
    button.primary:hover, .btn.primary:hover { background: #1d4ed8; }
    button.danger {
      color: var(--err);
      border-color: #fecaca;
      background: #fff;
    }
    button.danger:hover { background: #fef2f2; }
    button:disabled { opacity: 0.55; cursor: not-allowed; }
    .grid {
      display: grid;
      grid-template-columns: repeat(4, minmax(0, 1fr));
      gap: 10px;
    }
    @media (max-width: 760px) {
      .grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    }
    .card {
      background: var(--card);
      border: 1px solid var(--border);
      border-radius: var(--radius);
      padding: 14px 16px;
    }
    .stat-label {
      font-size: 12px;
      color: var(--muted);
      margin-bottom: 4px;
    }
    .stat-value {
      font-size: 14px;
      font-weight: 600;
      word-break: break-all;
    }
    .stat-value.big {
      font-size: 22px;
      font-variant-numeric: tabular-nums;
    }
    .banner {
      display: none;
      border-radius: var(--radius);
      padding: 10px 14px;
      font-size: 13px;
      border: 1px solid transparent;
    }
    .banner.error {
      background: var(--err-bg);
      color: var(--err);
      border-color: #fecaca;
    }
    .banner.ok {
      background: var(--ok-bg);
      color: var(--ok);
      border-color: #bbf7d0;
    }
    .banner.warn {
      background: var(--warn-bg);
      color: var(--warn);
      border-color: #fde68a;
    }
    .section-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      margin-bottom: 10px;
      gap: 8px;
      flex-wrap: wrap;
    }
    .section-title {
      font-size: 14px;
      font-weight: 600;
      margin: 0;
    }
    .muted { color: var(--muted); font-size: 12px; }
    .msg-list {
      display: flex;
      flex-direction: column;
      gap: 8px;
      max-height: 360px;
      overflow-y: auto;
    }
    .empty {
      text-align: center;
      color: var(--muted);
      padding: 28px 12px;
      font-size: 13px;
    }
    .msg-item {
      border: 1px solid var(--border);
      border-radius: 10px;
      padding: 10px 12px;
      background: #fafbfc;
    }
    .msg-top {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      flex-wrap: wrap;
      margin-bottom: 4px;
    }
    .badges {
      display: flex;
      align-items: center;
      gap: 6px;
      flex-wrap: wrap;
    }
    .badge {
      font-size: 11px;
      padding: 1px 7px;
      border-radius: 6px;
      background: #e5e7eb;
      color: #374151;
      font-weight: 500;
    }
    .badge.private { background: var(--accent-soft); color: var(--accent); }
    .badge.group { background: #f3e8ff; color: #7e22ce; }
    .badge.ok { background: var(--ok-bg); color: var(--ok); }
    .badge.err { background: var(--err-bg); color: var(--err); }
    .badge.backfill { background: var(--warn-bg); color: var(--warn); }
    .msg-title {
      font-weight: 600;
      font-size: 13px;
      margin: 2px 0;
    }
    .msg-preview {
      font-size: 12px;
      color: #4b5563;
      white-space: pre-wrap;
      word-break: break-word;
      max-height: 84px;
      overflow: hidden;
    }
    .msg-meta {
      margin-top: 6px;
      font-size: 11px;
      color: var(--muted);
      display: flex;
      gap: 12px;
      flex-wrap: wrap;
    }
    details summary {
      cursor: pointer;
      font-size: 13px;
      font-weight: 600;
      color: #374151;
      user-select: none;
    }
    .log-box {
      margin-top: 10px;
      background: #0f172a;
      color: #e2e8f0;
      border-radius: 8px;
      padding: 10px 12px;
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      font-size: 12px;
      max-height: 180px;
      overflow-y: auto;
    }
    .log-line { margin: 2px 0; word-break: break-all; }
    .log-warn { color: #fde68a; }
    .log-error { color: #fca5a5; }
    .note {
      font-size: 12px;
      color: var(--muted);
      padding: 0 2px;
    }
  </style>
</head>
<body>
  <div class="wrap">
    <div class="header">
      <div class="title-group">
        <h1>Project Desk · 飞书中转站</h1>
        <span class="ver" id="ver">v0.14.2</span>
        <span class="pill starting" id="statusPill">连接中</span>
      </div>
      <div class="actions">
        <button id="syncBtn" type="button" class="primary">同步漏掉的消息</button>
        <button id="reconnectBtn" type="button">重新连接</button>
        <a class="btn" href="https://project-desk-web.pages.dev" target="_blank" rel="noreferrer">打开 Project Desk</a>
        <button id="stopBtn" type="button" class="danger">停止中转站</button>
      </div>
    </div>

    <div class="banner error" id="errorBanner"></div>
    <div class="banner ok" id="syncBanner"></div>

    <div class="grid">
      <div class="card">
        <div class="stat-label">已入库消息</div>
        <div class="stat-value big" id="ingestedCount">0</div>
      </div>
      <div class="card">
        <div class="stat-label">已知会话</div>
        <div class="stat-value big" id="knownChatCount">0</div>
      </div>
      <div class="card">
        <div class="stat-label">上次同步</div>
        <div class="stat-value" id="lastSyncAt">暂无</div>
      </div>
      <div class="card">
        <div class="stat-label">飞书 App ID</div>
        <div class="stat-value" id="appId">-</div>
      </div>
    </div>

    <div class="card">
      <div class="section-head">
        <h2 class="section-title">最近消息</h2>
        <div class="actions">
          <span class="muted" id="uptimeLabel">运行 00:00</span>
          <button id="clearBtn" type="button" style="padding:4px 10px;font-size:12px;">清空面板记录</button>
        </div>
      </div>
      <div class="msg-list" id="msgList">
        <div class="empty">暂无消息。给飞书机器人发消息或点击「同步漏掉的消息」，这里会实时显示。</div>
      </div>
    </div>

    <div class="card">
      <details id="logDetails">
        <summary>系统日志（<span id="logCount">0</span>）</summary>
        <div class="log-box" id="logBox"></div>
      </details>
    </div>

    <div class="note">
      提示：关闭窗口不会停止监听；双击桌面图标可随时重新打开此面板，点击「停止中转站」完全退出。
    </div>
  </div>

  <script>
    const statusMap = {
      starting: "连接中",
      connected: "已连接",
      error: "连接异常",
      stopped: "已停止",
    };

    let stopped = false;
    let startedAtMs = Date.now();

    function esc(str) {
      return String(str ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;");
    }

    function fmtTime(iso) {
      try {
        return new Date(iso).toLocaleTimeString("zh-CN", { hour12: false });
      } catch {
        return iso;
      }
    }

    function fmtDateTime(iso) {
      if (!iso) return "暂无";
      try {
        return new Date(iso).toLocaleString("zh-CN", {
          month: "2-digit",
          day: "2-digit",
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit",
          hour12: false,
        });
      } catch {
        return iso;
      }
    }

    function fmtUptime(ms) {
      const total = Math.max(0, Math.floor(ms / 1000));
      const h = Math.floor(total / 3600);
      const m = Math.floor((total % 3600) / 60);
      const s = total % 60;
      const pad = (n) => String(n).padStart(2, "0");
      return h > 0 ? pad(h) + ":" + pad(m) + ":" + pad(s) : pad(m) + ":" + pad(s);
    }

    function showSyncBanner(kind, text) {
      const el = document.getElementById("syncBanner");
      el.className = "banner " + kind;
      el.style.display = "block";
      el.textContent = text;
    }

    function renderMessages(messages) {
      const box = document.getElementById("msgList");
      if (!messages || messages.length === 0) {
        box.innerHTML = '<div class="empty">暂无消息。给飞书机器人发消息或点击「同步漏掉的消息」，这里会实时显示。</div>';
        return;
      }
      box.innerHTML = messages.map((m) => {
        const chatCls = m.chatType === "群聊" ? "group" : "private";
        const modeBadge = m.mode === "补拉"
          ? '<span class="badge backfill">补拉</span>'
          : '<span class="badge">实时</span>';
        const replyBadge = m.error
          ? '<span class="badge err">处理失败</span>'
          : m.replied
            ? '<span class="badge ok">已回执</span>'
            : '<span class="badge">未回执</span>';
        const previewHtml = m.preview && m.preview !== m.title
          ? '<div class="msg-preview">' + esc(m.preview) + '</div>'
          : '';
        const errHtml = m.error
          ? '<div class="msg-preview" style="color:#b91c1c;">' + esc(m.error) + '</div>'
          : '';
        return (
          '<div class="msg-item">' +
            '<div class="msg-top">' +
              '<div class="badges">' +
                modeBadge +
                '<span class="badge ' + chatCls + '">' + esc(m.chatType) + '</span>' +
                '<span class="badge">' + esc(m.msgType) + '</span>' +
                replyBadge +
              '</div>' +
              '<span class="muted">' + esc(fmtTime(m.time)) + '</span>' +
            '</div>' +
            '<div class="msg-title">' + esc(m.title) + '</div>' +
            previewHtml +
            errHtml +
            '<div class="msg-meta">' +
              (m.senderId ? '<span>发送者: ' + esc(m.senderId.slice(0, 12)) + '…</span>' : '') +
              (m.taskId ? '<span>任务 ID: ' + esc(m.taskId) + '</span>' : '') +
            '</div>' +
          '</div>'
        );
      }).join("");
    }

    function renderLogs(logs) {
      document.getElementById("logCount").textContent = String(logs ? logs.length : 0);
      const box = document.getElementById("logBox");
      if (!logs || logs.length === 0) {
        box.innerHTML = '<div class="log-line muted">暂无日志</div>';
        return;
      }
      box.innerHTML = logs.map((l) => {
        const cls = l.level === "error" ? "log-error" : l.level === "warn" ? "log-warn" : "";
        return '<div class="log-line ' + cls + '">[' + esc(fmtTime(l.time)) + '] ' + esc(l.text) + '</div>';
      }).join("");
    }

    function setStoppedUi() {
      stopped = true;
      const pill = document.getElementById("statusPill");
      pill.className = "pill stopped";
      pill.textContent = statusMap.stopped;
      ["stopBtn", "clearBtn", "syncBtn", "reconnectBtn"].forEach((id) => {
        document.getElementById(id).disabled = true;
      });
    }

    async function poll() {
      if (stopped) return;
      try {
        const res = await fetch("/api/status", { cache: "no-store" });
        if (!res.ok) throw new Error("HTTP " + res.status);
        const data = await res.json();
        startedAtMs = new Date(data.startedAt).getTime();
        document.getElementById("ver").textContent = "v" + data.version;
        const pill = document.getElementById("statusPill");
        pill.className = "pill " + data.status;
        pill.textContent = statusMap[data.status] || data.status;
        document.getElementById("ingestedCount").textContent = String(data.ingestedCount ?? 0);
        document.getElementById("knownChatCount").textContent = String(data.knownChatCount ?? 0);
        document.getElementById("lastSyncAt").textContent = fmtDateTime(data.lastSyncAt);
        document.getElementById("appId").textContent = data.appIdMasked || "-";
        const banner = document.getElementById("errorBanner");
        if (data.error) {
          banner.style.display = "block";
          banner.textContent = "错误：" + data.error;
        } else {
          banner.style.display = "none";
        }
        renderMessages(data.messages);
        renderLogs(data.logs);
      } catch {
        if (!stopped) {
          const pill = document.getElementById("statusPill");
          pill.className = "pill stopped";
          pill.textContent = "已断开";
        }
      }
    }

    document.getElementById("syncBtn").addEventListener("click", async () => {
      const btn = document.getElementById("syncBtn");
      btn.disabled = true;
      btn.textContent = "同步中…";
      try {
        const res = await fetch("/api/sync-missed", { method: "POST" });
        const data = await res.json();
        if (data.errors && data.errors.length > 0) {
          showSyncBanner(
            data.syncedCount > 0 ? "warn" : "error",
            "检查 " + data.checkedChats + " 个会话，补拉 " + data.syncedCount + " 条，跳过 " + data.skippedCount + " 条。提示：" + data.errors.join("；")
          );
        } else {
          showSyncBanner(
            "ok",
            "同步完成：检查 " + data.checkedChats + " 个会话，补拉 " + data.syncedCount + " 条新消息，跳过 " + data.skippedCount + " 条已同步消息。"
          );
        }
        poll();
      } catch (e) {
        showSyncBanner("error", "同步请求失败：" + (e && e.message ? e.message : String(e)));
      } finally {
        btn.disabled = false;
        btn.textContent = "同步漏掉的消息";
      }
    });

    document.getElementById("reconnectBtn").addEventListener("click", async () => {
      const btn = document.getElementById("reconnectBtn");
      btn.disabled = true;
      btn.textContent = "重连中…";
      try {
        await fetch("/api/reconnect", { method: "POST" });
        poll();
      } finally {
        btn.disabled = false;
        btn.textContent = "重新连接";
      }
    });

    document.getElementById("clearBtn").addEventListener("click", async () => {
      try {
        await fetch("/api/clear", { method: "POST" });
        poll();
      } catch {}
    });

    document.getElementById("stopBtn").addEventListener("click", async () => {
      if (!confirm("确定停止飞书中转站？停止后将不再接收飞书消息。")) return;
      try {
        await fetch("/api/shutdown", { method: "POST" });
      } catch {}
      setStoppedUi();
    });

    setInterval(() => {
      if (!stopped) {
        document.getElementById("uptimeLabel").textContent = "运行 " + fmtUptime(Date.now() - startedAtMs);
      }
    }, 1000);

    poll();
    setInterval(poll, 1500);
  </script>
</body>
</html>`;
}

function openDashboardWindow(url: string): void {
  if (!openUi || process.platform !== "win32") return;
  const edgeCandidates = [
    process.env["ProgramFiles(x86)"]
      ? path.join(process.env["ProgramFiles(x86)"], "Microsoft", "Edge", "Application", "msedge.exe")
      : "",
    process.env.ProgramFiles
      ? path.join(process.env.ProgramFiles, "Microsoft", "Edge", "Application", "msedge.exe")
      : "",
  ].filter(Boolean);

  for (const exe of edgeCandidates) {
    if (fs.existsSync(exe)) {
      try {
        const child = spawn(exe, [`--app=${url}`, "--window-size=980,720"], {
          detached: true,
          stdio: "ignore",
        });
        child.unref();
        return;
      } catch {
        // fallback below
      }
    }
  }

  try {
    const child = spawn("cmd", ["/c", "start", "", url], {
      detached: true,
      stdio: "ignore",
    });
    child.unref();
  } catch {
    // ignore browser launch failure
  }
}

function startUiServer(): Promise<string> {
  const html = renderDashboardHtml();
  const server = http.createServer((req, res) => {
    const reqUrl = new URL(req.url ?? "/", `http://127.0.0.1:${uiPort}`);
    if (req.method === "GET" && reqUrl.pathname === "/") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(html);
      return;
    }
    if (req.method === "GET" && reqUrl.pathname === "/api/status") {
      syncMetaCounts();
      res.writeHead(200, {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store",
      });
      res.end(JSON.stringify(state));
      return;
    }
    if (req.method === "POST" && reqUrl.pathname === "/api/clear") {
      state.messages = [];
      state.logs = [];
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ ok: true }));
      return;
    }
    if (req.method === "POST" && reqUrl.pathname === "/api/reconnect") {
      void connectFeishu().then(() => undefined);
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ ok: true }));
      return;
    }
    if (req.method === "POST" && reqUrl.pathname === "/api/sync-missed") {
      let body = "";
      req.on("data", (chunk) => {
        body += chunk;
      });
      req.on("end", () => {
        let since: string | undefined;
        try {
          if (body.trim()) {
            const parsed = JSON.parse(body) as { since?: string };
            if (typeof parsed.since === "string" && parsed.since.trim()) {
              since = parsed.since.trim();
            }
          }
        } catch {
          // ignore invalid body
        }
        void syncMissedMessages(since).then((result) => {
          res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
          res.end(JSON.stringify(result));
        });
      });
      return;
    }
    if (req.method === "POST" && reqUrl.pathname === "/api/shutdown") {
      addLog("info", "Received shutdown request from dashboard UI.");
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ ok: true }));
      setTimeout(() => {
        server.close();
        process.exit(0);
      }, 200);
      return;
    }
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Not Found");
  });

  return new Promise((resolve, reject) => {
    server.once("error", (err) => reject(err));
    server.listen(uiPort, "127.0.0.1", () => {
      resolve(`http://127.0.0.1:${uiPort}`);
    });
  });
}

async function main() {
  const uiUrl = await startUiServer();
  addLog("info", `Dashboard UI listening at ${uiUrl}`);
  openDashboardWindow(uiUrl);
  await connectFeishu();
}

main().catch((err) => {
  const errMsg = err instanceof Error ? err.message : String(err);
  state.status = "error";
  state.error = errMsg;
  addLog("error", `Fatal error: ${errMsg}`);
});
