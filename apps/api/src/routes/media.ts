import { Hono } from "hono";
import { type Env, newId, nowIso } from "../db.ts";

export const mediaRouter = new Hono<{ Bindings: Env }>();

const MAX_D1_BYTES = 1_800_000;
const MAX_R2_BYTES = 20_000_000;
export const R2_HARD_CAP_BYTES = 8_000_000_000; // 8 GB hard ceiling (2 GB buffer inside 10 GB free tier)
const R2_EVICT_TARGET_BYTES = 7_500_000_000; // Evict down to 7.5 GB when cap is reached
const R2_SENTINEL = "__r2__";

export async function enforceR2QuotaAndTrack(
  env: Env,
  id: string,
  mime: string,
  name: string,
  sizeBytes: number,
  capOverrideBytes?: number
): Promise<{ ok: boolean; evicted: number; usedBytes: number }> {
  const cap = capOverrideBytes ?? R2_HARD_CAP_BYTES;
  const target = capOverrideBytes ? Math.floor(capOverrideBytes * 0.9) : R2_EVICT_TARGET_BYTES;
  if (sizeBytes > cap) {
    return { ok: false, evicted: 0, usedBytes: 0 };
  }

  const sumRow = (await env.DB.prepare(
    `SELECT COALESCE(SUM(size), 0) AS total FROM media_blobs WHERE data_base64 = ?`
  )
    .bind(R2_SENTINEL)
    .first()) as { total?: number } | null;

  let total = Number(sumRow?.total ?? 0);
  let evicted = 0;

  // Evict oldest R2 objects first until total + sizeBytes fits within target (or cap)
  while (total + sizeBytes > cap && env.MEDIA) {
    const oldest = (await env.DB.prepare(
      `SELECT id, size FROM media_blobs WHERE data_base64 = ? AND id != ? ORDER BY created_at ASC LIMIT 20`
    )
      .bind(R2_SENTINEL, id)
      .all()) as { results?: Array<{ id: string; size: number }> };
    const rows = oldest.results ?? [];
    if (rows.length === 0) break;

    for (const r of rows) {
      if (total + sizeBytes <= target) break;
      try {
        await env.MEDIA.delete(String(r.id));
      } catch {
        // continue cleaning tracking metadata even if object was already deleted
      }
      await env.DB.prepare(`DELETE FROM media_blobs WHERE id = ?`).bind(String(r.id)).run();
      total = Math.max(0, total - Number(r.size ?? 0));
      evicted += 1;
    }
    if (total + sizeBytes <= target) break;
  }

  if (total + sizeBytes > cap) {
    return { ok: false, evicted, usedBytes: total };
  }

  await env.DB.prepare(
    `INSERT OR REPLACE INTO media_blobs (id, mime, name, size, data_base64, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  )
    .bind(id, mime, name, sizeBytes, R2_SENTINEL, nowIso())
    .run();

  return { ok: true, evicted, usedBytes: total + sizeBytes };
}

function base64ToBytes(b64: string): Uint8Array {
  const clean = b64.replace(/^data:[^;]+;base64,/, "").replace(/\s+/g, "");
  const bin = atob(clean);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

function bytesToBase64(bytes: Uint8Array): string {
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

async function loadFeishuCreds(env: Env): Promise<{ appId: string; appSecret: string }> {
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
  const appId =
    (typeof saved.feishuAppId === "string" && saved.feishuAppId.trim()) ||
    env.FEISHU_APP_ID ||
    "";
  const appSecret =
    (typeof saved.feishuAppSecret === "string" && saved.feishuAppSecret.trim()) ||
    env.FEISHU_APP_SECRET ||
    "";
  return { appId, appSecret };
}

async function getFeishuToken(appId: string, appSecret: string): Promise<string | null> {
  const res = await fetch(
    "https://open.feishu.cn/open-apis/auth/v3/tenant_access_token/internal",
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ app_id: appId, app_secret: appSecret }),
    }
  );
  if (!res.ok) return null;
  const data = (await res.json().catch(() => ({}))) as {
    code?: number;
    tenant_access_token?: string;
  };
  return data.code === 0 ? (data.tenant_access_token ?? null) : null;
}

mediaRouter.post("/", async (c) => {
  const contentType = c.req.header("content-type") ?? "";
  let mime = "application/octet-stream";
  let name = "";
  let bytes: Uint8Array;
  let dataBase64 = "";

  if (contentType.includes("multipart/form-data")) {
    const form = await c.req.formData().catch(() => null);
    const file = form?.get("file") as unknown as File | string | null | undefined;
    if (!file || typeof file === "string") {
      return c.json({ error: "Missing file field" }, 400);
    }
    const buf = new Uint8Array(await file.arrayBuffer());
    bytes = buf;
    mime = file.type || mime;
    name = file.name || "";
    dataBase64 = bytesToBase64(bytes);
  } else {
    const body = (await c.req.json().catch(() => null)) as {
      mime?: string;
      name?: string;
      data_base64?: string;
    } | null;
    if (!body?.data_base64) {
      return c.json({ error: "data_base64 is required" }, 400);
    }
    mime = (body.mime || mime).trim();
    name = (body.name || "").trim();
    bytes = base64ToBytes(body.data_base64);
    dataBase64 = body.data_base64.replace(/^data:[^;]+;base64,/, "").replace(/\s+/g, "");
  }

  const maxAllowed = c.env.MEDIA ? MAX_R2_BYTES : MAX_D1_BYTES;
  if (bytes.byteLength > maxAllowed) {
    return c.json(
      {
        error: c.env.MEDIA
          ? `File exceeds R2 limit (${Math.round(MAX_R2_BYTES / 1024 / 1024)}MB)`
          : `File exceeds D1 fallback limit (${Math.round(MAX_D1_BYTES / 1024 / 1024)}MB); enable Cloudflare R2 for larger files`,
      },
      413
    );
  }

  const id = newId();
  if (c.env.MEDIA) {
    const quota = await enforceR2QuotaAndTrack(c.env, id, mime, name, bytes.byteLength);
    if (!quota.ok) {
      return c.json(
        { error: "R2 storage hard cap (8 GB) reached; refusing write to guarantee $0 billing" },
        507
      );
    }
    await c.env.MEDIA.put(id, bytes, {
      httpMetadata: { contentType: mime },
      customMetadata: { name },
    });
  } else {
    await c.env.DB.prepare(
      `INSERT INTO media_blobs (id, mime, name, size, data_base64, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    )
      .bind(id, mime, name, bytes.byteLength, dataBase64, nowIso())
      .run();
  }

  return c.json(
    {
      ok: true,
      id,
      url: `/api/v1/media/${id}`,
      mime,
      name,
      size: bytes.byteLength,
    },
    201
  );
});

mediaRouter.get("/quota", async (c) => {
  const isR2 = Boolean(c.env.MEDIA);
  const stats = (await c.env.DB.prepare(
    isR2
      ? `SELECT COALESCE(SUM(size), 0) AS total, COUNT(*) AS cnt FROM media_blobs WHERE data_base64 = ?`
      : `SELECT COALESCE(SUM(size), 0) AS total, COUNT(*) AS cnt FROM media_blobs WHERE data_base64 != ?`
  )
    .bind(R2_SENTINEL)
    .first()) as { total?: number; cnt?: number } | null;

  const usedBytes = Number(stats?.total ?? 0);
  const objectCount = Number(stats?.cnt ?? 0);
  const capBytes = isR2 ? R2_HARD_CAP_BYTES : 4_000_000_000;

  return c.json({
    backend: isR2 ? "r2" : "d1",
    used_bytes: usedBytes,
    cap_bytes: capBytes,
    remaining_bytes: Math.max(0, capBytes - usedBytes),
    object_count: objectCount,
  });
});

mediaRouter.post("/transcribe", async (c) => {
  const body = (await c.req.json().catch(() => null)) as {
    data_base64?: string;
    mime?: string;
  } | null;
  if (!body?.data_base64) {
    return c.json({ error: "data_base64 is required" }, 400);
  }
  if (!c.env.AI) {
    return c.json({ ok: false, text: "", error: "Workers AI binding not configured" }, 501);
  }
  try {
    const audio = base64ToBytes(body.data_base64);
    const out = (await c.env.AI.run("@cf/openai/whisper", {
      audio: [...audio],
    })) as { text?: string };
    return c.json({ ok: true, text: String(out?.text ?? "").trim() });
  } catch (err) {
    return c.json(
      { ok: false, text: "", error: err instanceof Error ? err.message : String(err) },
      502
    );
  }
});

mediaRouter.get("/feishu/:messageId/:fileKey", async (c) => {
  const messageId = c.req.param("messageId");
  const fileKey = c.req.param("fileKey");
  const type = c.req.query("type") === "file" ? "file" : "image";
  const cacheId = `feishu:${messageId}:${fileKey}`;

  if (c.env.MEDIA) {
    const obj = await c.env.MEDIA.get(cacheId);
    if (obj) {
      return new Response(obj.body, {
        headers: {
          "Content-Type": obj.httpMetadata?.contentType || "application/octet-stream",
          "Cache-Control": "private, max-age=86400",
        },
      });
    }
  } else {
    const cached = (await c.env.DB.prepare(
      `SELECT mime, data_base64 FROM media_blobs WHERE id = ?`
    )
      .bind(cacheId)
      .first()) as { mime?: string; data_base64?: string } | null;
    if (cached?.data_base64 && cached.data_base64 !== R2_SENTINEL) {
      const bytes = base64ToBytes(cached.data_base64);
      return new Response(bytes as unknown as BodyInit, {
        headers: {
          "Content-Type": cached.mime || "application/octet-stream",
          "Cache-Control": "private, max-age=86400",
        },
      });
    }
  }

  const { appId, appSecret } = await loadFeishuCreds(c.env);
  if (!appId || !appSecret) {
    return c.json({ error: "Feishu App ID/Secret not configured" }, 400);
  }
  const token = await getFeishuToken(appId, appSecret);
  if (!token) {
    return c.json({ error: "Failed to acquire Feishu tenant token" }, 502);
  }

  const upstream = await fetch(
    `https://open.feishu.cn/open-apis/im/v1/messages/${encodeURIComponent(messageId)}/resources/${encodeURIComponent(fileKey)}?type=${encodeURIComponent(type)}`,
    { headers: { Authorization: `Bearer ${token}` } }
  );
  if (!upstream.ok) {
    return c.json({ error: `Feishu resource HTTP ${upstream.status}` }, 502);
  }

  const bytes = new Uint8Array(await upstream.arrayBuffer());
  const mime =
    upstream.headers.get("content-type") ||
    (type === "image" ? "image/png" : "application/octet-stream");

  // Best-effort cache
  try {
    if (c.env.MEDIA) {
      if (bytes.byteLength <= MAX_R2_BYTES) {
        const quota = await enforceR2QuotaAndTrack(
          c.env,
          cacheId,
          mime,
          fileKey,
          bytes.byteLength
        );
        if (quota.ok) {
          await c.env.MEDIA.put(cacheId, bytes, { httpMetadata: { contentType: mime } });
        }
      }
    } else if (bytes.byteLength <= MAX_D1_BYTES) {
      await c.env.DB.prepare(
        `INSERT OR REPLACE INTO media_blobs (id, mime, name, size, data_base64, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
        .bind(cacheId, mime, fileKey, bytes.byteLength, bytesToBase64(bytes), nowIso())
        .run();
    }
  } catch {
    // Non-fatal cache error
  }

  return new Response(bytes as unknown as BodyInit, {
    headers: {
      "Content-Type": mime,
      "Cache-Control": "private, max-age=86400",
    },
  });
});

mediaRouter.get("/:id", async (c) => {
  const id = c.req.param("id");
  if (c.env.MEDIA) {
    const obj = await c.env.MEDIA.get(id);
    if (obj) {
      return new Response(obj.body, {
        headers: {
          "Content-Type": obj.httpMetadata?.contentType || "application/octet-stream",
          "Cache-Control": "private, max-age=86400",
        },
      });
    }
  }
  const row = (await c.env.DB.prepare(
    `SELECT mime, name, data_base64 FROM media_blobs WHERE id = ?`
  )
    .bind(id)
    .first()) as { mime?: string; name?: string; data_base64?: string } | null;
  if (!row?.data_base64 || row.data_base64 === R2_SENTINEL) {
    return c.json({ error: "Media not found" }, 404);
  }
  const bytes = base64ToBytes(row.data_base64);
  return new Response(bytes as unknown as BodyInit, {
    headers: {
      "Content-Type": row.mime || "application/octet-stream",
      "Cache-Control": "private, max-age=86400",
    },
  });
});
