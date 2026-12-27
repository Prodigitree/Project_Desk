const DEFAULT_UPSTREAM = "https://project-desk-api.prodigitree.workers.dev";

export async function onRequest(context) {
  const { request, env } = context;
  const incomingUrl = new URL(request.url);
  const upstreamBase = (env?.UPSTREAM_API_URL || DEFAULT_UPSTREAM).replace(/\/+$/, "");
  const targetUrl = `${upstreamBase}${incomingUrl.pathname}${incomingUrl.search}`;

  const headers = new Headers(request.headers);
  headers.delete("host");
  headers.delete("connection");
  headers.delete("content-length");
  headers.set("X-Forwarded-Origin", incomingUrl.origin);

  const hasBody = request.method !== "GET" && request.method !== "HEAD";
  const upstreamRes = await fetch(targetUrl, {
    method: request.method,
    headers,
    body: hasBody ? request.body : undefined,
    redirect: "manual",
  });

  const resHeaders = new Headers(upstreamRes.headers);
  resHeaders.delete("transfer-encoding");
  return new Response(upstreamRes.body, {
    status: upstreamRes.status,
    statusText: upstreamRes.statusText,
    headers: resHeaders,
  });
}
