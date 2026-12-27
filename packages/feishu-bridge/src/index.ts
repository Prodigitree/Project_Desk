#!/usr/bin/env node
import * as lark from "@larksuiteoapi/node-sdk";

const apiBase = (
  process.env.PROJECT_DESK_API_URL ?? "https://project-desk-api.prodigitree.workers.dev"
)
  .trim()
  .replace(/\/+$/, "");
const apiToken = (process.env.PROJECT_DESK_API_TOKEN ?? "").trim();
const autoReply = (process.env.FEISHU_AUTO_REPLY ?? "true").toLowerCase() !== "false";

if (!apiToken) {
  console.error("[feishu-bridge] Missing PROJECT_DESK_API_TOKEN environment variable.");
  process.exit(1);
}

const authHeaders = {
  "Content-Type": "application/json",
  Authorization: `Bearer ${apiToken}`,
};

async function fetchJson<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`${apiBase}${path}`, {
    ...init,
    headers: {
      ...authHeaders,
      ...(init.headers as Record<string, string> | undefined),
    },
  });
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} ${path}: ${text.slice(0, 200)}`);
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
      "Feishu App ID / App Secret not found. Save them in Settings -> WeChat/Feishu or pass FEISHU_APP_ID / FEISHU_APP_SECRET."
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
    throw new Error("No active project group found in Project Desk.");
  }
  return active[0].id;
}

const seenMessageIds = new Set<string>();
function markSeen(id: string): boolean {
  if (!id) return true;
  if (seenMessageIds.has(id)) return false;
  seenMessageIds.add(id);
  if (seenMessageIds.size > 1000) {
    const first = seenMessageIds.values().next().value;
    if (first) seenMessageIds.delete(first);
  }
  return true;
}

async function main() {
  console.log(`[feishu-bridge] Loading config from ${apiBase}...`);
  const { appId, appSecret, defaultGroup } = await resolveFeishuCredentials();
  console.log(
    `[feishu-bridge] Credentials loaded (appId=${appId.slice(0, 8)}***, defaultGroup=${defaultGroup || "(first active)"})`
  );

  const client = new lark.Client({
    appId,
    appSecret,
    domain: lark.Domain.Feishu,
  });

  const dispatcher = new lark.EventDispatcher({}).register({
    "im.message.receive_v1": async (data) => {
      try {
        const message = data.message;
        const messageId = message?.message_id ?? "";
        if (!markSeen(messageId)) return;

        const msgType = message?.message_type ?? "text";
        const rawContent = message?.content ?? "";
        let transcript = rawContent;
        let title = "飞书消息";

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
            const detail = await client.im.message.get({
              path: { message_id: messageId },
            });
            const items = detail.data?.items ?? [];
            const lines: string[] = [];
            for (const item of items) {
              if (item.msg_type === "merge_forward") continue;
              const senderId = item.sender?.id ?? "飞书成员";
              let text = item.body?.content ?? "";
              try {
                const parsed = JSON.parse(text) as { text?: string };
                if (typeof parsed.text === "string") text = parsed.text;
              } catch {
                // keep raw
              }
              lines.push(`${senderId}: ${text}`);
            }
            if (lines.length > 0) transcript = lines.join("\n");
          } catch (err) {
            console.warn("[feishu-bridge] merge_forward expand failed:", err);
          }
        } else {
          title = `飞书 ${msgType} 消息`;
        }

        const groupId = await resolveTargetGroupId(defaultGroup);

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
                chat_id: message?.chat_id ?? null,
              },
            }),
          }
        );

        const collabContent =
          transcript && transcript !== title ? `${title}\n${transcript}` : title;
        await fetchJson("/api/v1/collab", {
          method: "POST",
          body: JSON.stringify({
            thread_id: "main",
            sender: "feishu",
            source: "feishu",
            device_name: "飞书长连接",
            stage: "note",
            dispatch_status: "pending",
            content: collabContent.slice(0, 8000),
            linked_task_id: ingestRes.task.id,
            actor: "feishu-bridge",
          }),
        });

        console.log(`[feishu-bridge] Ingested message "${ingestRes.task.title}" (${ingestRes.task.id})`);

        if (autoReply && messageId) {
          try {
            await client.im.message.reply({
              path: { message_id: messageId },
              data: {
                msg_type: "text",
                content: JSON.stringify({ text: "✅ 已记录，详情请在 Project Desk 查看" }),
              },
            });
          } catch (err) {
            console.warn("[feishu-bridge] auto-reply failed:", err);
          }
        }
      } catch (err) {
        console.error("[feishu-bridge] Failed to handle message:", err);
      }
    },
  });

  const wsClient = new lark.WSClient({
    appId,
    appSecret,
    domain: lark.Domain.Feishu,
    loggerLevel: lark.LoggerLevel.info,
  });

  console.log("[feishu-bridge] Starting Feishu WebSocket long connection...");
  await wsClient.start({ eventDispatcher: dispatcher });
  console.log("[feishu-bridge] Long connection established. Ready to receive events.");
}

main().catch((err) => {
  console.error("[feishu-bridge] Fatal error:", err);
  process.exit(1);
});
