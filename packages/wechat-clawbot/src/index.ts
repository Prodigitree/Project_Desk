import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import qrcodeModule from "qrcode-terminal";

const qrcode =
  (qrcodeModule as unknown as { default?: typeof qrcodeModule }).default ??
  qrcodeModule;

const DEFAULT_ILINK_BASE_URL = "https://ilinkai.weixin.qq.com";
const DEFAULT_BOT_TYPE = "3";
const ILINK_APP_ID = "bot";
// 2.4.10 -> (2 << 16) | (4 << 8) | 10 = 132106
const ILINK_APP_CLIENT_VERSION = 132106;
const CHANNEL_VERSION = "2.4.10";
const BOT_AGENT = "ProjectDesk/0.25.19";
const LONG_POLL_TIMEOUT_MS = 35_000;
const API_TIMEOUT_MS = 15_000;
const MAX_SEEN_IDS = 500;

const LOSSLESS_ID_FIELDS = new Set(["message_id", "msg_id", "svr_id"]);

interface BridgeState {
  bot_token?: string;
  ilink_bot_id?: string;
  ilink_user_id?: string;
  baseurl?: string;
  get_updates_buf?: string;
  seen_ids?: string[];
}

interface IlinkMediaRef {
  encrypt_query_param?: string;
  aes_key?: string;
  full_url?: string;
}

interface WeixinMessageItem {
  type?: number;
  text_item?: { text?: string };
  image_item?: { media?: IlinkMediaRef; aeskey?: string };
  video_item?: { media?: IlinkMediaRef; aeskey?: string };
  voice_item?: { text?: string; media?: IlinkMediaRef };
  file_item?: { file_name?: string; media?: IlinkMediaRef; aeskey?: string };
  ref_msg?: { title?: string };
}

interface RelayAttachment {
  id: string;
  kind: "image" | "video" | "audio" | "file";
  name?: string;
  mime?: string;
  url?: string;
}

interface WeixinMessage {
  seq?: number;
  message_id?: string;
  from_user_id?: string;
  to_user_id?: string;
  message_type?: number;
  message_state?: number;
  item_list?: WeixinMessageItem[];
  context_token?: string;
}

interface GetUpdatesResp {
  ret?: number;
  errcode?: number;
  errmsg?: string;
  msgs?: WeixinMessage[];
  get_updates_buf?: string;
  longpolling_timeout_ms?: number;
}

interface QRCodeResp {
  qrcode: string;
  qrcode_img_content: string;
}

interface QRStatusResp {
  status:
    | "wait"
    | "scaned"
    | "confirmed"
    | "expired"
    | "scaned_but_redirect"
    | "need_verifycode"
    | "verify_code_blocked"
    | "binded_redirect";
  bot_token?: string;
  ilink_bot_id?: string;
  ilink_user_id?: string;
  baseurl?: string;
  redirect_host?: string;
}

function getStateFilePath(): string {
  return (
    process.env.WECHAT_STATE_FILE?.trim() ||
    path.resolve(process.cwd(), ".wechat-clawbot-state.json")
  );
}

function loadState(filePath: string): BridgeState {
  try {
    if (!fs.existsSync(filePath)) return {};
    return JSON.parse(fs.readFileSync(filePath, "utf8")) as BridgeState;
  } catch {
    return {};
  }
}

function saveState(filePath: string, state: BridgeState): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(state, null, 2), {
    encoding: "utf8",
    mode: 0o600,
  });
}

function ensureTrailingSlash(url: string): string {
  return url.endsWith("/") ? url : `${url}/`;
}

function randomWechatUin(): string {
  const uint32 = crypto.randomBytes(4).readUInt32BE(0);
  return Buffer.from(String(uint32), "utf8").toString("base64");
}

function buildCommonHeaders(): Record<string, string> {
  return {
    "iLink-App-Id": ILINK_APP_ID,
    "iLink-App-ClientVersion": String(ILINK_APP_CLIENT_VERSION),
  };
}

function buildPostHeaders(token?: string): Record<string, string> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    AuthorizationType: "ilink_bot_token",
    "X-WECHAT-UIN": randomWechatUin(),
    ...buildCommonHeaders(),
  };
  if (token?.trim()) {
    headers.Authorization = `Bearer ${token.trim()}`;
  }
  return headers;
}

function buildBaseInfo() {
  return {
    channel_version: CHANNEL_VERSION,
    bot_agent: BOT_AGENT,
  };
}

/**
 * Quote uint64 message identifiers before JSON.parse so precision is never lost.
 */
function parseWeixinApiJson<T>(rawText: string): T {
  let output = "";
  let index = 0;
  while (index < rawText.length) {
    if (rawText[index] !== '"') {
      output += rawText[index++];
      continue;
    }
    const start = index;
    index++;
    let escaped = false;
    while (index < rawText.length) {
      const ch = rawText[index++];
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === '"') {
        break;
      }
    }
    const token = rawText.slice(start, index);
    output += token;

    let cursor = index;
    while (/\s/.test(rawText[cursor] ?? "")) cursor++;
    if (rawText[cursor] !== ":") continue;

    let key: unknown;
    try {
      key = JSON.parse(token);
    } catch {
      continue;
    }
    if (typeof key !== "string" || !LOSSLESS_ID_FIELDS.has(key)) continue;

    output += rawText.slice(index, cursor + 1);
    cursor++;
    while (/\s/.test(rawText[cursor] ?? "")) {
      output += rawText[cursor++];
    }
    const numStart = cursor;
    if (rawText[cursor] === "-") cursor++;
    while (/\d/.test(rawText[cursor] ?? "")) cursor++;
    if (
      cursor > numStart &&
      !(cursor === numStart + 1 && rawText[numStart] === "-")
    ) {
      output += `"${rawText.slice(numStart, cursor)}"`;
      index = cursor;
    } else {
      index = numStart;
    }
  }
  return JSON.parse(output) as T;
}

async function ilinkPost(
  baseUrl: string,
  endpoint: string,
  body: Record<string, unknown>,
  token?: string,
  timeoutMs = API_TIMEOUT_MS
): Promise<string> {
  const url = new URL(endpoint, ensureTrailingSlash(baseUrl));
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url.toString(), {
      method: "POST",
      headers: buildPostHeaders(token),
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    const text = await res.text();
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}: ${text.slice(0, 300)}`);
    }
    return text;
  } finally {
    clearTimeout(timer);
  }
}

async function ilinkGet(
  baseUrl: string,
  endpoint: string,
  timeoutMs = LONG_POLL_TIMEOUT_MS
): Promise<string> {
  const url = new URL(endpoint, ensureTrailingSlash(baseUrl));
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url.toString(), {
      method: "GET",
      headers: buildCommonHeaders(),
      signal: controller.signal,
    });
    const text = await res.text();
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}: ${text.slice(0, 300)}`);
    }
    return text;
  } finally {
    clearTimeout(timer);
  }
}

async function readLineFromStdin(prompt: string): Promise<string> {
  process.stdout.write(prompt);
  return new Promise((resolve) => {
    let input = "";
    const onData = (chunk: Buffer | string) => {
      input += chunk.toString();
      if (input.includes("\n")) {
        process.stdin.removeListener("data", onData);
        process.stdin.pause();
        resolve(input.trim());
      }
    };
    process.stdin.resume();
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", onData);
  });
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function extractMessageText(msg: WeixinMessage): string {
  const parts: string[] = [];
  for (const item of msg.item_list ?? []) {
    const prefix = item.ref_msg?.title ? `[引用: ${item.ref_msg.title}] ` : "";
    switch (item.type) {
      case 1:
        if (item.text_item?.text?.trim()) {
          parts.push(`${prefix}${item.text_item.text.trim()}`);
        }
        break;
      case 2:
        parts.push(`${prefix}[图片消息]`);
        break;
      case 3:
        parts.push(`${prefix}${item.voice_item?.text?.trim() || "[语音消息]"}`);
        break;
      case 4:
        parts.push(
          `${prefix}[文件: ${item.file_item?.file_name?.trim() || "未命名"}]`
        );
        break;
      case 5:
        parts.push(`${prefix}[视频消息]`);
        break;
      default:
        break;
    }
  }
  return parts.join("\n").trim();
}

async function runLogin(stateFile: string): Promise<void> {
  const baseUrl = DEFAULT_ILINK_BASE_URL;
  console.log("[wechat-clawbot] 正在向腾讯 iLink 申请微信 ClawBot 扫码二维码...");
  const rawQr = await ilinkPost(
    baseUrl,
    `ilink/bot/get_bot_qrcode?bot_type=${encodeURIComponent(DEFAULT_BOT_TYPE)}`,
    { local_token_list: [] }
  );
  const qr = JSON.parse(rawQr) as QRCodeResp;
  if (!qr.qrcode || !qr.qrcode_img_content) {
    throw new Error(`返回二维码异常: ${rawQr.slice(0, 300)}`);
  }

  console.log("\n请使用手机微信（ClawBot 页面「开始扫一扫」）扫描下方二维码：\n");
  qrcode.generate(qr.qrcode_img_content, { small: true });
  console.log(`\n如终端二维码显示错位，可在浏览器打开此链接扫码：\n${qr.qrcode_img_content}\n`);

  let pollBaseUrl = baseUrl;
  let pendingVerifyCode: string | undefined;
  let lastStatus = "";

  while (true) {
    let endpoint = `ilink/bot/get_qrcode_status?qrcode=${encodeURIComponent(qr.qrcode)}`;
    if (pendingVerifyCode) {
      endpoint += `&verify_code=${encodeURIComponent(pendingVerifyCode)}`;
      pendingVerifyCode = undefined;
    }

    let statusResp: QRStatusResp;
    try {
      const raw = await ilinkGet(pollBaseUrl, endpoint, LONG_POLL_TIMEOUT_MS);
      statusResp = JSON.parse(raw) as QRStatusResp;
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") {
        continue;
      }
      console.warn(`[wechat-clawbot] 轮询扫码状态短暂出错，继续重试: ${String(err)}`);
      await sleep(2000);
      continue;
    }

    if (statusResp.status !== lastStatus) {
      lastStatus = statusResp.status;
      console.log(`[wechat-clawbot] 扫码状态: ${statusResp.status}`);
    }

    if (statusResp.status === "scaned_but_redirect" && statusResp.redirect_host) {
      pollBaseUrl = `https://${statusResp.redirect_host}`;
      continue;
    }

    if (statusResp.status === "need_verifycode") {
      pendingVerifyCode = await readLineFromStdin("请输入微信显示的配对码并回车: ");
      continue;
    }

    if (statusResp.status === "verify_code_blocked") {
      console.error("[wechat-clawbot] 配对码错误次数过多，请稍后重新执行 --login。");
      process.exit(1);
    }

    if (statusResp.status === "expired") {
      console.error("[wechat-clawbot] 二维码已过期，请重新执行 --login。");
      process.exit(1);
    }

    if (statusResp.status === "confirmed" && statusResp.bot_token) {
      const existing = loadState(stateFile);
      saveState(stateFile, {
        ...existing,
        bot_token: statusResp.bot_token,
        ilink_bot_id: statusResp.ilink_bot_id,
        ilink_user_id: statusResp.ilink_user_id,
        baseurl: statusResp.baseurl || pollBaseUrl,
      });
      console.log("\n✅ 微信 ClawBot 授权成功！");
      console.log(`凭证已保存至: ${stateFile}`);
      console.log(`Bot ID: ${statusResp.ilink_bot_id ?? "(unknown)"}`);
      console.log("现在可以启动常驻服务接收微信消息了。");
      return;
    }

    await sleep(1000);
  }
}

function decryptIlinkMedia(buf: Buffer, aesKeyStr: string): Buffer {
  const raw = aesKeyStr.trim();
  let key: Buffer;
  if (/^[0-9a-fA-F]{32}$/.test(raw)) {
    key = Buffer.from(raw, "hex");
  } else {
    const decoded = Buffer.from(raw, "base64");
    if (decoded.length === 16) {
      key = decoded;
    } else if (decoded.length === 32 && /^[0-9a-fA-F]{32}$/.test(decoded.toString("ascii"))) {
      key = Buffer.from(decoded.toString("ascii"), "hex");
    } else {
      throw new Error(`Unsupported aes_key length: decoded=${decoded.length}`);
    }
  }
  if (key.length !== 16) {
    throw new Error(`Invalid AES-128 key length: ${key.length}`);
  }
  const decipher = crypto.createDecipheriv("aes-128-ecb", key, null);
  decipher.setAutoPadding(true);
  return Buffer.concat([decipher.update(buf), decipher.final()]);
}

async function downloadIlinkMedia(media?: IlinkMediaRef, aeskeyFallback?: string): Promise<Buffer | null> {
  if (!media) return null;
  const targetUrl =
    media.full_url?.trim() ||
    (media.encrypt_query_param
      ? `https://novac2c.cdn.weixin.qq.com/c2c/download?encrypted_query_param=${encodeURIComponent(media.encrypt_query_param)}`
      : "");
  if (!targetUrl) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), API_TIMEOUT_MS);
  try {
    const res = await fetch(targetUrl, { signal: controller.signal });
    if (!res.ok) return null;
    const raw = Buffer.from(await res.arrayBuffer());
    const candidates = Array.from(
      new Set([aeskeyFallback?.trim(), media.aes_key?.trim()].filter((k): k is string => Boolean(k)))
    );
    if (candidates.length === 0) return raw;
    for (const key of candidates) {
      try {
        return decryptIlinkMedia(raw, key);
      } catch {
        // try next candidate key format
      }
    }
    console.warn(
      `[wechat-clawbot] 媒体 AES 解密失败 (bytes=${raw.byteLength}, keys=${candidates.length}, magic=${raw.subarray(0, 4).toString("hex")})`
    );
    return raw;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function guessMime(filename: string): string {
  const ext = path.extname(filename).toLowerCase();
  if (ext === ".png") return "image/png";
  if (ext === ".jpg" || ext === ".jpeg") return "image/jpeg";
  if (ext === ".gif") return "image/gif";
  if (ext === ".webp") return "image/webp";
  if (ext === ".mp4") return "video/mp4";
  if (ext === ".mov") return "video/quicktime";
  if (ext === ".mp3") return "audio/mpeg";
  if (ext === ".silk" || ext === ".amr") return "audio/amr";
  if (ext === ".wav") return "audio/wav";
  if (ext === ".txt") return "text/plain";
  if (ext === ".json") return "application/json";
  if (ext === ".xml") return "application/xml";
  return "application/octet-stream";
}

function extractZipEntries(zipBuf: Buffer): Array<{ name: string; data: Buffer }> {
  const entries: Array<{ name: string; data: Buffer }> = [];
  // Find End of Central Directory (0x06054b50)
  let eocd = -1;
  for (let i = zipBuf.length - 22; i >= Math.max(0, zipBuf.length - 65558); i -= 1) {
    if (zipBuf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd === -1) return entries;

  const totalEntries = zipBuf.readUInt16LE(eocd + 10);
  let offset = zipBuf.readUInt32LE(eocd + 16);

  for (let i = 0; i < totalEntries && offset + 46 <= zipBuf.length; i += 1) {
    if (zipBuf.readUInt32LE(offset) !== 0x02014b50) break;
    const method = zipBuf.readUInt16LE(offset + 10);
    const compSize = zipBuf.readUInt32LE(offset + 20);
    const nameLen = zipBuf.readUInt16LE(offset + 28);
    const extraLen = zipBuf.readUInt16LE(offset + 30);
    const commentLen = zipBuf.readUInt16LE(offset + 32);
    const localHeaderOffset = zipBuf.readUInt32LE(offset + 42);
    const name = zipBuf.subarray(offset + 46, offset + 46 + nameLen).toString("utf8");
    offset += 46 + nameLen + extraLen + commentLen;

    if (name.endsWith("/") || localHeaderOffset + 30 > zipBuf.length) continue;
    if (zipBuf.readUInt32LE(localHeaderOffset) !== 0x04034b50) continue;
    const localNameLen = zipBuf.readUInt16LE(localHeaderOffset + 26);
    const localExtraLen = zipBuf.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    if (dataStart + compSize > zipBuf.length) continue;
    const compData = zipBuf.subarray(dataStart, dataStart + compSize);
    try {
      const data = method === 0 ? compData : method === 8 ? zlib.inflateRawSync(compData) : null;
      if (data) entries.push({ name, data });
    } catch {
      // skip corrupt entry
    }
  }
  return entries;
}

async function uploadMediaToDesk(params: {
  apiUrl: string;
  apiToken: string;
  data: Buffer;
  mime: string;
  name: string;
}): Promise<string | null> {
  if (params.data.byteLength === 0 || params.data.byteLength > 1_800_000) {
    return null;
  }
  try {
    const res = await fetch(`${params.apiUrl.replace(/\/$/, "")}/api/v1/media`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${params.apiToken}`,
      },
      body: JSON.stringify({
        mime: params.mime,
        name: params.name,
        data_base64: params.data.toString("base64"),
      }),
    });
    if (!res.ok) return null;
    const out = (await res.json().catch(() => null)) as { url?: string } | null;
    return out?.url ?? null;
  } catch {
    return null;
  }
}

async function transcribeVoiceOnDesk(params: {
  apiUrl: string;
  apiToken: string;
  data: Buffer;
  mime: string;
}): Promise<string> {
  try {
    const res = await fetch(`${params.apiUrl.replace(/\/$/, "")}/api/v1/media/transcribe`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${params.apiToken}`,
      },
      body: JSON.stringify({
        mime: params.mime,
        data_base64: params.data.toString("base64"),
      }),
    });
    if (!res.ok) return "";
    const out = (await res.json().catch(() => null)) as { text?: string } | null;
    return out?.text?.trim() ?? "";
  } catch {
    return "";
  }
}

function stripHtmlToText(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|tr|h[1-6])>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

async function extractMessageWithMedia(
  msg: WeixinMessage,
  apiUrl: string,
  apiToken: string
): Promise<{ text: string; attachments: RelayAttachment[]; needsVoiceText: boolean; summary: string }> {
  const parts: string[] = [];
  const attachments: RelayAttachment[] = [];
  const summaryParts: string[] = [];
  let needsVoiceText = false;

  for (const item of msg.item_list ?? []) {
    const prefix = item.ref_msg?.title ? `[引用: ${item.ref_msg.title}] ` : "";
    switch (item.type) {
      case 1:
        if (item.text_item?.text?.trim()) {
          const cleanText = item.text_item.text.trim();
          parts.push(`${prefix}${cleanText}`);
          const snippet = cleanText.replace(/\s+/g, " ").slice(0, 20);
          summaryParts.push(cleanText.length > 20 ? `「${snippet}…」` : `「${snippet}」`);
        }
        break;
      case 2: {
        parts.push(`${prefix}[图片消息]`);
        summaryParts.push("图片");
        const buf = await downloadIlinkMedia(item.image_item?.media, item.image_item?.aeskey);
        if (buf) {
          const url = await uploadMediaToDesk({
            apiUrl,
            apiToken,
            data: buf,
            mime: "image/jpeg",
            name: `wx-img-${Date.now()}.jpg`,
          });
          if (url) {
            attachments.push({ id: crypto.randomUUID(), kind: "image", mime: "image/jpeg", url });
          }
        }
        break;
      }
      case 3: {
        const transcript = item.voice_item?.text?.trim() || "";
        if (!transcript) {
          needsVoiceText = true;
          if (item.voice_item?.media) {
            const buf = await downloadIlinkMedia(item.voice_item.media);
            if (buf) {
              const url = await uploadMediaToDesk({
                apiUrl,
                apiToken,
                data: buf,
                mime: "audio/amr",
                name: `wx-voice-${Date.now()}.amr`,
              });
              if (url) {
                attachments.push({ id: crypto.randomUUID(), kind: "audio", mime: "audio/amr", url });
              }
            }
          }
        }
        parts.push(`${prefix}${transcript || "[语音消息]"}`);
        summaryParts.push(transcript ? `语音「${transcript.slice(0, 16)}」` : "语音消息");
        break;
      }
      case 4: {
        const fileName = item.file_item?.file_name?.trim() || "未命名";
        const buf = await downloadIlinkMedia(item.file_item?.media, item.file_item?.aeskey);
        if (buf && fileName.toLowerCase().endsWith(".zip") && /聊天记录/.test(fileName)) {
          const entries = extractZipEntries(buf);
          if (entries.length === 0) {
            console.warn(
              `[wechat-clawbot] ZIP 解压为空 (${fileName}, bytes=${buf.length}, magic=${buf.subarray(0, 4).toString("hex")})`
            );
          }
          const zipTexts: string[] = [];
          let uploadedCount = 0;
          for (const entry of entries) {
            const lower = entry.name.toLowerCase();
            if (/\.(txt|json|xml|md)$/i.test(lower)) {
              const snippet = entry.data.toString("utf8").trim();
              if (snippet) zipTexts.push(snippet.slice(0, 6000));
            } else if (/\.(html?|xhtml)$/i.test(lower)) {
              const snippet = stripHtmlToText(entry.data.toString("utf8"));
              if (snippet) zipTexts.push(snippet.slice(0, 6000));
            } else if (/\.(png|jpe?g|gif|webp|mp4|mov)$/i.test(lower) && uploadedCount < 6) {
              const mime = guessMime(entry.name);
              const url = await uploadMediaToDesk({
                apiUrl,
                apiToken,
                data: entry.data,
                mime,
                name: path.basename(entry.name),
              });
              if (url) {
                uploadedCount += 1;
                attachments.push({
                  id: crypto.randomUUID(),
                  kind: mime.startsWith("video/") ? "video" : "image",
                  name: path.basename(entry.name),
                  mime,
                  url,
                });
              }
            }
          }
          if (entries.length > 0 && (zipTexts.length > 0 || uploadedCount > 0)) {
            summaryParts.push(`${fileName}（已拆解 ${entries.length} 项）`);
          } else {
            summaryParts.push(`${fileName}（未解析到内容）`);
          }
          parts.push(
            zipTexts.length > 0
              ? `${prefix}${zipTexts.join("\n")}`
              : `${prefix}[合并转发: ${fileName}（含 ${entries.length} 个文件）]`
          );
        } else {
          parts.push(`${prefix}[文件: ${fileName}]`);
          summaryParts.push(fileName);
          if (buf) {
            const mime = guessMime(fileName);
            const url = await uploadMediaToDesk({
              apiUrl,
              apiToken,
              data: buf,
              mime,
              name: fileName,
            });
            if (url) {
              attachments.push({
                id: crypto.randomUUID(),
                kind: mime.startsWith("image/")
                  ? "image"
                  : mime.startsWith("video/")
                    ? "video"
                    : mime.startsWith("audio/")
                      ? "audio"
                      : "file",
                name: fileName,
                mime,
                url,
              });
            }
          }
        }
        break;
      }
      case 5: {
        parts.push(`${prefix}[视频消息]`);
        summaryParts.push("视频");
        const buf = await downloadIlinkMedia(item.video_item?.media, item.video_item?.aeskey);
        if (buf) {
          const url = await uploadMediaToDesk({
            apiUrl,
            apiToken,
            data: buf,
            mime: "video/mp4",
            name: `wx-video-${Date.now()}.mp4`,
          });
          if (url) {
            attachments.push({ id: crypto.randomUUID(), kind: "video", mime: "video/mp4", url });
          }
        }
        break;
      }
      default:
        break;
    }
  }
  const text = parts.join("\n").trim();
  const summary =
    summaryParts.join(" + ").trim() ||
    (text.replace(/\s+/g, " ").slice(0, 20) || "消息");
  return { text, attachments, needsVoiceText, summary };
}

async function relayToProjectDesk(params: {
  apiUrl: string;
  apiToken: string;
  sender: string;
  text: string;
  externalMsgId: string;
  attachments?: RelayAttachment[];
}): Promise<boolean> {
  const title = (params.text.split(/\r?\n/)[0] ?? "微信消息").slice(0, 60);
  const res = await fetch(`${params.apiUrl.replace(/\/$/, "")}/webhooks/wechat/relay`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${params.apiToken}`,
    },
    body: JSON.stringify({
      title,
      sender: params.sender,
      raw_text: params.text,
      device_name: "微信 ClawBot",
      external_msg_id: params.externalMsgId,
      ...(params.attachments?.length ? { attachments: params.attachments } : {}),
    }),
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    console.error(
      `[wechat-clawbot] 转发到 Project Desk 失败 HTTP ${res.status}: ${errText.slice(0, 240)}`
    );
    return false;
  }
  return true;
}

async function sendWechatReply(params: {
  baseUrl: string;
  token: string;
  toUserId: string;
  contextToken?: string;
  text: string;
}): Promise<void> {
  const clientId = `project-desk-${crypto.randomUUID()}`;
  const raw = await ilinkPost(
    params.baseUrl,
    "ilink/bot/sendmessage",
    {
      msg: {
        from_user_id: "",
        to_user_id: params.toUserId,
        client_id: clientId,
        message_type: 2,
        message_state: 2,
        item_list: [{ type: 1, text_item: { text: params.text } }],
        ...(params.contextToken ? { context_token: params.contextToken } : {}),
      },
      base_info: buildBaseInfo(),
    },
    params.token
  );
  const resp = parseWeixinApiJson<{ ret?: number; errmsg?: string }>(raw);
  if (resp.ret && resp.ret !== 0) {
    console.warn(
      `[wechat-clawbot] 回执发送失败 ret=${resp.ret} errmsg=${resp.errmsg ?? "(none)"}`
    );
  }
}

async function runDaemon(stateFile: string): Promise<void> {
  const apiUrl = (process.env.PROJECT_DESK_API_URL || "https://desk.prodigitree.cc").trim();
  const apiToken = (process.env.PROJECT_DESK_API_TOKEN || "").trim();

  if (!apiToken) {
    console.error("[wechat-clawbot] 缺少环境变量 PROJECT_DESK_API_TOKEN");
    process.exit(1);
  }

  let state = loadState(stateFile);
  const botToken = (process.env.WECHAT_BOT_TOKEN || "").trim() || state.bot_token || "";
  if (!botToken) {
    console.error(
      `[wechat-clawbot] 未找到微信 bot_token（状态文件: ${stateFile}）。请先执行 --login 扫码授权。`
    );
    process.exit(1);
  }

  const baseUrl = state.baseurl || DEFAULT_ILINK_BASE_URL;
  const seen = new Set<string>(state.seen_ids ?? []);
  const seenOrder: string[] = [...seen];

  const markSeen = (id: string) => {
    if (seen.has(id)) return;
    seen.add(id);
    seenOrder.push(id);
    while (seenOrder.length > MAX_SEEN_IDS) {
      const oldest = seenOrder.shift();
      if (oldest) seen.delete(oldest);
    }
    state.seen_ids = seenOrder;
  };

  const pendingReplies = new Map<
    string,
    { items: string[]; contextToken: string; timer: NodeJS.Timeout }
  >();

  const queueReply = (toUserId: string, contextToken: string, summary: string) => {
    const existing = pendingReplies.get(toUserId);
    if (existing) {
      clearTimeout(existing.timer);
      existing.items.push(summary);
      existing.contextToken = contextToken;
      existing.timer = setTimeout(() => flushReply(toUserId), 2500);
      return;
    }
    const timer = setTimeout(() => flushReply(toUserId), 2500);
    pendingReplies.set(toUserId, { items: [summary], contextToken, timer });
  };

  const flushReply = (toUserId: string) => {
    const entry = pendingReplies.get(toUserId);
    if (!entry) return;
    pendingReplies.delete(toUserId);
    const { items, contextToken } = entry;
    const text =
      items.length === 1
        ? `✅ 已记录：${items[0]}`
        : `✅ 已记录 ${items.length} 条消息：\n${items.map((it, idx) => `${idx + 1}. ${it}`).join("\n")}`;
    void sendWechatReply({
      baseUrl,
      token: botToken,
      toUserId,
      contextToken,
      text,
    }).catch((err) => {
      console.warn(`[wechat-clawbot] 发送汇总回执出错: ${String(err)}`);
    });
  };

  console.log(
    `[wechat-clawbot] 已启动长轮询监听 -> Project Desk: ${apiUrl} (状态文件: ${stateFile})`
  );

  let nextTimeoutMs = LONG_POLL_TIMEOUT_MS;
  while (true) {
    let resp: GetUpdatesResp;
    try {
      const raw = await ilinkPost(
        baseUrl,
        "ilink/bot/getupdates",
        {
          get_updates_buf: state.get_updates_buf ?? "",
          base_info: buildBaseInfo(),
        },
        botToken,
        nextTimeoutMs
      );
      resp = parseWeixinApiJson<GetUpdatesResp>(raw);
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") {
        continue;
      }
      console.warn(`[wechat-clawbot] getupdates 异常，3 秒后重试: ${String(err)}`);
      await sleep(3000);
      continue;
    }

    if (resp.errcode === -14) {
      console.error(
        "[wechat-clawbot] 微信会话已过期 (errcode=-14)，请重新执行 --login 扫码刷新凭证。60 秒后重试..."
      );
      await sleep(60_000);
      continue;
    }

    if (resp.longpolling_timeout_ms && resp.longpolling_timeout_ms >= 5000) {
      nextTimeoutMs = Math.min(resp.longpolling_timeout_ms + 5000, 90_000);
    }

    let stateDirty = false;
    if (typeof resp.get_updates_buf === "string" && resp.get_updates_buf !== state.get_updates_buf) {
      state.get_updates_buf = resp.get_updates_buf;
      stateDirty = true;
    }

    for (const msg of resp.msgs ?? []) {
      if (msg.message_type !== 1 || !msg.from_user_id) continue;
      const msgId = String(msg.message_id || msg.seq || "");
      if (msgId && seen.has(msgId)) continue;

      const extracted = await extractMessageWithMedia(msg, apiUrl, apiToken);
      const text = extracted.text || extractMessageText(msg);
      if (!text) {
        if (msgId) {
          markSeen(msgId);
          stateDirty = true;
        }
        continue;
      }

      const externalId = msgId || `wx-${Date.now()}-${crypto.randomBytes(4).toString("hex")}`;
      const ok = await relayToProjectDesk({
        apiUrl,
        apiToken,
        sender: msg.from_user_id,
        text,
        externalMsgId: externalId,
        attachments: extracted.attachments,
      });

      if (ok) {
        console.log(`[wechat-clawbot] 已入库消息 ${externalId}: ${text.slice(0, 60)}`);
        if (msgId) {
          markSeen(msgId);
          stateDirty = true;
        }
        if (msg.context_token) {
          if (extracted.needsVoiceText) {
            await sendWechatReply({
              baseUrl,
              token: botToken,
              toUserId: msg.from_user_id,
              contextToken: msg.context_token,
              text: "收到语音消息，暂不支持语音转文字，请长按转文字后再发送。",
            }).catch((err) => {
              console.warn(`[wechat-clawbot] 发送语音提示出错: ${String(err)}`);
            });
          } else {
            queueReply(msg.from_user_id, msg.context_token, extracted.summary);
          }
        }
      }
    }

    if (stateDirty) {
      saveState(stateFile, state);
    }
  }
}

async function main(): Promise<void> {
  const stateFile = getStateFilePath();
  if (process.argv.includes("--login")) {
    await runLogin(stateFile);
  } else {
    await runDaemon(stateFile);
  }
}

main().catch((err) => {
  console.error("[wechat-clawbot] 致命错误:", err);
  process.exit(1);
});
