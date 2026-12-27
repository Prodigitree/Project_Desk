import { Hono } from "hono";
import type { Env } from "../db.ts";

export const updatesRouter = new Hono<{ Bindings: Env }>();

const DEFAULT_REPO = "Prodigitree/Project_Desk";
const SAFE_SEGMENT = /^[A-Za-z0-9._-]+$/;

function getRepo(env: Env): string {
  return (env.GITHUB_REPO ?? DEFAULT_REPO).trim();
}

function getOrigin(urlStr: string, forwardedOrigin?: string | null): string {
  if (forwardedOrigin) {
    try {
      const parsed = new URL(forwardedOrigin.trim());
      if (parsed.protocol === "https:" || parsed.protocol === "http:") {
        return `${parsed.protocol}//${parsed.host}`;
      }
    } catch {
      // ignore invalid header and fall back to request URL origin
    }
  }
  const url = new URL(urlStr);
  return `${url.protocol}//${url.host}`;
}

function rewriteReleaseUrl(rawUrl: string, repo: string, origin: string): string {
  const prefix = `https://github.com/${repo}/releases/download/`;
  if (!rawUrl.startsWith(prefix)) return rawUrl;
  const rest = rawUrl.slice(prefix.length);
  const slashIdx = rest.indexOf("/");
  if (slashIdx === -1) return rawUrl;
  const tag = rest.slice(0, slashIdx);
  const asset = rest.slice(slashIdx + 1);
  if (!SAFE_SEGMENT.test(tag) || !SAFE_SEGMENT.test(asset)) return rawUrl;
  return `${origin}/updates/download/${encodeURIComponent(tag)}/${encodeURIComponent(asset)}`;
}

// Public Tauri updater manifest proxy with China-accelerated download URLs
updatesRouter.get("/latest.json", async (c) => {
  const repo = getRepo(c.env);
  const origin = getOrigin(c.req.url, c.req.header("x-forwarded-origin"));
  const upstreamUrl = `https://github.com/${repo}/releases/latest/download/latest.json`;

  const res = await fetch(upstreamUrl, {
    headers: { "User-Agent": "project-desk-updater" },
  });
  if (!res.ok) {
    return c.json(
      { error: "Release manifest not found", status: res.status },
      res.status === 404 ? 404 : 502
    );
  }

  const manifest = (await res.json()) as {
    version?: string;
    notes?: string;
    pub_date?: string;
    platforms?: Record<string, { signature?: string; url?: string }>;
  };

  if (manifest.platforms && typeof manifest.platforms === "object") {
    for (const key of Object.keys(manifest.platforms)) {
      const entry = manifest.platforms[key];
      if (entry && typeof entry.url === "string") {
        entry.url = rewriteReleaseUrl(entry.url, repo, origin);
      }
    }
  }

  return c.json(manifest, 200, {
    "cache-control": "public, max-age=120",
  });
});

// Public Android APK update manifest
updatesRouter.get("/android.json", async (c) => {
  const repo = getRepo(c.env);
  const origin = getOrigin(c.req.url, c.req.header("x-forwarded-origin"));
  const apiUrl = `https://api.github.com/repos/${repo}/releases/latest`;

  const res = await fetch(apiUrl, {
    headers: {
      "User-Agent": "project-desk-updater",
      Accept: "application/vnd.github+json",
    },
  });
  if (!res.ok) {
    return c.json(
      { error: "Latest release not found", status: res.status },
      res.status === 404 ? 404 : 502
    );
  }

  const release = (await res.json()) as {
    tag_name: string;
    name?: string;
    body?: string;
    published_at?: string;
    assets?: Array<{
      name: string;
      size: number;
      browser_download_url: string;
    }>;
  };

  const tag = release.tag_name;
  const version = tag.replace(/^v/, "");
  const apk = (release.assets ?? []).find((a) => a.name.toLowerCase().endsWith(".apk"));

  return c.json(
    {
      version,
      tag,
      published_at: release.published_at ?? null,
      notes: release.body ?? "",
      apk_name: apk?.name ?? null,
      size: apk?.size ?? null,
      download_url: apk
        ? `${origin}/updates/download/${encodeURIComponent(tag)}/${encodeURIComponent(apk.name)}`
        : null,
      direct_url: apk?.browser_download_url ?? null,
    },
    200,
    { "cache-control": "public, max-age=120" }
  );
});

// Streaming asset proxy for domestic network acceleration
updatesRouter.get("/download/:tag/:asset", async (c) => {
  const tag = c.req.param("tag");
  const asset = c.req.param("asset");
  if (!SAFE_SEGMENT.test(tag) || !SAFE_SEGMENT.test(asset)) {
    return c.json({ error: "Invalid release path" }, 400);
  }

  const repo = getRepo(c.env);
  const upstreamUrl = `https://github.com/${repo}/releases/download/${encodeURIComponent(tag)}/${encodeURIComponent(asset)}`;
  const res = await fetch(upstreamUrl, {
    headers: { "User-Agent": "project-desk-updater" },
    redirect: "follow",
  });

  if (!res.ok) {
    return c.json(
      { error: "Release asset not found", status: res.status },
      res.status === 404 ? 404 : 502
    );
  }

  const headers = new Headers();
  const contentType = res.headers.get("content-type");
  const contentLength = res.headers.get("content-length");
  if (contentType) headers.set("content-type", contentType);
  if (contentLength) headers.set("content-length", contentLength);
  headers.set("content-disposition", `attachment; filename="${asset}"`);
  headers.set("cache-control", "public, max-age=3600");

  return new Response(res.body, { status: 200, headers });
});
