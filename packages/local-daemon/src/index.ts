import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export interface LocalAgentConfig {
  id: "antigravity" | "codex" | "gemini-cli";
  label: string;
  bin: string;
  aliases: string[];
  buildArgs: (prompt: string) => string[];
}

export interface DeskProjectRef {
  id: string;
  name: string;
  workspace_path?: string | null;
}

export interface DeskCollabMsg {
  id: string;
  thread_id: string;
  sender: string;
  source?: string;
  mentions: string[];
  dispatch_status: string;
  content: string;
  created_at: string;
}

function splitExtraArgs(raw?: string): string[] {
  if (!raw?.trim()) return [];
  return raw
    .trim()
    .split(/\s+/)
    .filter(Boolean);
}

function commandExists(cmd: string): boolean {
  if (!cmd) return false;
  if (path.isAbsolute(cmd)) return fs.existsSync(cmd);
  const probe = process.platform === "win32" ? "where" : "which";
  const res = spawnSync(probe, [cmd], { stdio: "ignore", shell: false });
  return res.status === 0;
}

export function detectInstalledClis(
  existsFn: (cmd: string) => boolean = commandExists
): LocalAgentConfig[] {
  const allowedOverride = (process.env.LOCAL_DAEMON_AGENTS || "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  const isAllowed = (id: string) =>
    allowedOverride.length === 0 || allowedOverride.includes(id);

  const candidates: LocalAgentConfig[] = [
    {
      id: "antigravity",
      label: "Antigravity",
      bin: process.env.AGY_BIN?.trim() || "agy",
      aliases: ["antigravity", "ag"],
      buildArgs: (prompt) => [
        "-p",
        prompt,
        "--output-format",
        "stream-json",
        ...splitExtraArgs(process.env.AGY_EXTRA_ARGS),
      ],
    },
    {
      id: "codex",
      label: "Codex",
      bin: process.env.CODEX_BIN?.trim() || "codex",
      aliases: ["codex", "chatgpt", "gpt"],
      buildArgs: (prompt) => [
        "exec",
        prompt,
        ...splitExtraArgs(process.env.CODEX_EXTRA_ARGS),
      ],
    },
    {
      id: "gemini-cli",
      label: "Gemini CLI",
      bin: process.env.GEMINI_BIN?.trim() || "gemini",
      aliases: ["gemini-cli"],
      buildArgs: (prompt) => [
        "-p",
        prompt,
        ...splitExtraArgs(process.env.GEMINI_EXTRA_ARGS),
      ],
    },
  ];

  return candidates.filter((c) => isAllowed(c.id) && existsFn(c.bin));
}

export function matchLocalAgent(
  mentions: readonly string[],
  availableAgents: readonly LocalAgentConfig[]
): LocalAgentConfig | null {
  for (const m of mentions) {
    const lower = m.trim().replace(/^@+/, "").toLowerCase();
    if (!lower) continue;
    for (const agent of availableAgents) {
      if (agent.id === lower || agent.aliases.includes(lower)) {
        return agent;
      }
    }
  }
  return null;
}

export function resolveExecutionCwd(
  threadId: string,
  projects: readonly DeskProjectRef[],
  fallbackDir: string,
  existsDir: (p: string) => boolean = (p) => {
    try {
      return fs.existsSync(p) && fs.statSync(p).isDirectory();
    } catch {
      return false;
    }
  }
): { cwd: string; projectName: string | null } {
  if (threadId && threadId !== "main") {
    const proj = projects.find((p) => p.id === threadId);
    if (proj?.workspace_path && existsDir(proj.workspace_path)) {
      return { cwd: proj.workspace_path, projectName: proj.name };
    }
    return { cwd: fallbackDir, projectName: proj?.name ?? null };
  }
  return { cwd: fallbackDir, projectName: null };
}

export function buildAgentPrompt(
  msg: DeskCollabMsg,
  projectName: string | null
): string {
  const scope = projectName
    ? `项目「${projectName}」（频道 #${msg.thread_id}）`
    : `全局中枢（频道 #${msg.thread_id}）`;
  return [
    `你是 Project Desk 协作讨论室中被 @ 呼叫的本地 AI 助手。`,
    `上下文：${scope}，发起人：${msg.sender}`,
    `请直接、简洁、可执行地回复以下消息：`,
    "",
    msg.content,
  ].join("\n");
}

export interface LiveProgressEvent {
  ts: string;
  kind: "status" | "tool" | "text" | "error";
  text: string;
}

export interface LiveStatePayload {
  actor: string;
  started_at: string;
  updated_at: string;
  finished_at?: string;
  phase: string;
  events: LiveProgressEvent[];
  partial_text?: string;
}

export function parseStreamJsonLine(
  rawLine: string
): { kind: "status" | "tool" | "text"; text: string; finalText?: string; isDelta?: boolean } | null {
  const line = rawLine.trim();
  if (!line) return null;
  if (!line.startsWith("{")) {
    return { kind: "text", text: line.slice(0, 240), isDelta: false };
  }
  try {
    const obj = JSON.parse(line) as Record<string, unknown>;
    const type = String(obj.type ?? obj.event ?? "").toLowerCase();
    if (type.includes("tool") || obj.tool_name || obj.tool) {
      const name = String(obj.tool_name ?? obj.name ?? obj.tool ?? "tool");
      const summary = obj.summary ?? obj.input ?? "";
      const detail =
        typeof summary === "string"
          ? summary.slice(0, 100)
          : summary
            ? JSON.stringify(summary).slice(0, 100)
            : "";
      return {
        kind: "tool",
        text: `调用工具 ${name}${detail ? `：${detail}` : ""}`,
      };
    }
    if (type === "result" && typeof obj.result === "string") {
      return {
        kind: "status",
        text: "已生成最终回复",
        finalText: obj.result,
      };
    }
    if (typeof obj.delta === "string" && obj.delta.length > 0) {
      return { kind: "text", text: obj.delta, isDelta: true };
    }
    if (typeof obj.text === "string" && obj.text.trim()) {
      return { kind: "text", text: obj.text.trim(), isDelta: false };
    }
    if (obj.message && typeof obj.message === "object") {
      const msg = obj.message as { content?: unknown };
      if (typeof msg.content === "string" && msg.content.trim()) {
        return { kind: "text", text: msg.content.trim(), finalText: msg.content.trim() };
      }
      if (Array.isArray(msg.content)) {
        const textParts = msg.content
          .map((p: any) => (typeof p?.text === "string" ? p.text : ""))
          .filter(Boolean)
          .join("");
        if (textParts.trim()) {
          return { kind: "text", text: textParts.trim(), finalText: textParts.trim() };
        }
      }
    }
    if (type) {
      return { kind: "status", text: `事件：${type}` };
    }
    return null;
  } catch {
    return { kind: "text", text: line.slice(0, 240), isDelta: false };
  }
}

function runCliStreaming(
  bin: string,
  args: string[],
  cwd: string,
  timeoutMs: number,
  onProgress: (ev: { kind: "status" | "tool" | "text" | "error"; text: string; finalText?: string; isDelta?: boolean }) => void
): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, {
      cwd,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });
    let stdoutBuf = "";
    let stderrBuf = "";
    let rawStdout = "";
    let finalResult = "";
    let deltaText = "";
    let settled = false;

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      child.kill("SIGTERM");
      reject(new Error(`CLI 执行超时 (${Math.round(timeoutMs / 1000)}s)`));
    }, timeoutMs);

    const handleLine = (line: string) => {
      const parsed = parseStreamJsonLine(line);
      if (!parsed) return;
      if (parsed.finalText) finalResult = parsed.finalText;
      if (parsed.isDelta) deltaText += parsed.text;
      onProgress(parsed);
    };

    child.stdout?.on("data", (chunk: Buffer) => {
      const s = chunk.toString("utf8");
      rawStdout += s;
      stdoutBuf += s;
      const lines = stdoutBuf.split(/\r?\n/);
      stdoutBuf = lines.pop() ?? "";
      for (const l of lines) handleLine(l);
    });

    child.stderr?.on("data", (chunk: Buffer) => {
      const s = chunk.toString("utf8");
      stderrBuf += s;
      const t = s.trim();
      if (t) onProgress({ kind: "status", text: t.slice(0, 140) });
    });

    child.on("error", (err) => {
      clearTimeout(timer);
      if (settled) return;
      settled = true;
      reject(err);
    });

    child.on("close", (code) => {
      clearTimeout(timer);
      if (stdoutBuf.trim()) handleLine(stdoutBuf);
      if (settled) return;
      settled = true;
      if (code !== 0) {
        const detail = (stderrBuf || rawStdout || `退出码 ${code}`).trim();
        reject(new Error(detail.slice(0, 300)));
        return;
      }
      resolve((finalResult || deltaText || rawStdout).trim());
    });
  });
}

export interface ProcessDeps {
  agent: LocalAgentConfig;
  projects: readonly DeskProjectRef[];
  fallbackDir: string;
  deviceName: string;
  patchMessage: (
    id: string,
    body: {
      dispatch_status?: string;
      dispatch_error?: string | null;
      metadata?: { live: LiveStatePayload };
      actor: string;
    }
  ) => Promise<void>;
  postReply: (body: {
    thread_id: string;
    sender: string;
    source: "api";
    device_name: string;
    stage: "review";
    reply_to_id: string;
    content: string;
    skip_dispatch: true;
  }) => Promise<void>;
  executeCli: (
    bin: string,
    args: string[],
    cwd: string,
    onProgress: (ev: { kind: "status" | "tool" | "text" | "error"; text: string; isDelta?: boolean }) => void
  ) => Promise<string>;
}

export async function processPendingMessage(
  msg: DeskCollabMsg,
  deps: ProcessDeps
): Promise<{ status: "review" | "failed"; error?: string }> {
  const startedAt = new Date().toISOString();
  const events: LiveProgressEvent[] = [
    { ts: startedAt, kind: "status", text: `已接单，正在启动 ${deps.agent.label}…` },
  ];
  let partialText = "";
  let lastFlush = 0;

  // 1. Honest 👀 receipt: mark in_progress BEFORE invoking CLI
  await deps.patchMessage(msg.id, {
    dispatch_status: "in_progress",
    dispatch_error: null,
    metadata: {
      live: {
        actor: deps.agent.id,
        started_at: startedAt,
        updated_at: startedAt,
        phase: "启动中",
        events: [...events],
      },
    },
    actor: deps.agent.id,
  });

  const { cwd, projectName } = resolveExecutionCwd(
    msg.thread_id,
    deps.projects,
    deps.fallbackDir
  );
  const prompt = buildAgentPrompt(msg, projectName);
  const args = deps.agent.buildArgs(prompt);

  const onProgress = (ev: {
    kind: "status" | "tool" | "text" | "error";
    text: string;
    isDelta?: boolean;
  }) => {
    const ts = new Date().toISOString();
    if (ev.isDelta) {
      partialText = (partialText + ev.text).slice(-1200);
    } else if (ev.text.trim()) {
      events.push({ ts, kind: ev.kind, text: ev.text.trim().slice(0, 200) });
      if (events.length > 40) events.splice(0, events.length - 40);
    }
    const nowMs = Date.now();
    if (nowMs - lastFlush >= 1500) {
      lastFlush = nowMs;
      void deps
        .patchMessage(msg.id, {
          metadata: {
            live: {
              actor: deps.agent.id,
              started_at: startedAt,
              updated_at: ts,
              phase: ev.kind === "tool" ? "调用工具中" : ev.isDelta ? "输出中" : "执行中",
              events: [...events],
              ...(partialText ? { partial_text: partialText } : {}),
            },
          },
          actor: deps.agent.id,
        })
        .catch(() => {});
    }
  };

  try {
    const output = (await deps.executeCli(deps.agent.bin, args, cwd, onProgress)).trim();
    if (!output) {
      throw new Error("本地 CLI 返回了空内容");
    }

    await deps.postReply({
      thread_id: msg.thread_id,
      sender: deps.agent.id,
      source: "api",
      device_name: deps.deviceName,
      stage: "review",
      reply_to_id: msg.id,
      content: output.slice(0, 15000),
      skip_dispatch: true,
    });

    const finishedAt = new Date().toISOString();
    events.push({ ts: finishedAt, kind: "status", text: `已完成输出（${output.length} 字）` });

    // 2. Honest 👌 receipt: mark review ONLY after reply is written back
    await deps.patchMessage(msg.id, {
      dispatch_status: "review",
      dispatch_error: null,
      metadata: {
        live: {
          actor: deps.agent.id,
          started_at: startedAt,
          updated_at: finishedAt,
          finished_at: finishedAt,
          phase: "已完成",
          events: events.slice(-40),
        },
      },
      actor: deps.agent.id,
    });

    return { status: "review" };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err);
    const failedAt = new Date().toISOString();
    events.push({ ts: failedAt, kind: "error", text: errMsg.slice(0, 200) });
    await deps.patchMessage(msg.id, {
      dispatch_status: "failed",
      dispatch_error: errMsg.slice(0, 300),
      metadata: {
        live: {
          actor: deps.agent.id,
          started_at: startedAt,
          updated_at: failedAt,
          finished_at: failedAt,
          phase: "执行失败",
          events: events.slice(-40),
        },
      },
      actor: deps.agent.id,
    });
    return { status: "failed", error: errMsg };
  }
}

function createApiHelpers(apiUrl: string, apiToken: string) {
  const base = apiUrl.replace(/\/+$/, "");
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(apiToken ? { Authorization: `Bearer ${apiToken}` } : {}),
  };

  return {
    health: async () => {
      const res = await fetch(`${base}/health`);
      return { ok: res.ok, body: await res.text() };
    },
    listProjects: async (): Promise<DeskProjectRef[]> => {
      const res = await fetch(`${base}/api/v1/projects`, { headers });
      if (!res.ok) return [];
      const data = (await res.json()) as { projects?: DeskProjectRef[] };
      return data.projects ?? [];
    },
    listPendingCollab: async (): Promise<DeskCollabMsg[]> => {
      const res = await fetch(`${base}/api/v1/collab?limit=50`, { headers });
      if (!res.ok) return [];
      const data = (await res.json()) as { messages?: DeskCollabMsg[] };
      return (data.messages ?? []).filter((m) => m.dispatch_status === "pending");
    },
    patchMessage: async (
      id: string,
      body: {
        dispatch_status?: string;
        dispatch_error?: string | null;
        metadata?: { live: LiveStatePayload };
        actor: string;
      }
    ) => {
      await fetch(`${base}/api/v1/collab/${encodeURIComponent(id)}`, {
        method: "PATCH",
        headers,
        body: JSON.stringify(body),
      });
    },
    postReply: async (body: Record<string, unknown>) => {
      const res = await fetch(`${base}/api/v1/collab`, {
        method: "POST",
        headers,
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        const text = await res.text().catch(() => "");
        throw new Error(`回写失败 HTTP ${res.status}: ${text.slice(0, 120)}`);
      }
    },
    sendHeartbeat: async (payload: {
      agents: string[];
      host: string;
      platform: string;
    }) => {
      try {
        await fetch(`${base}/api/v1/collab/heartbeat`, {
          method: "POST",
          headers,
          body: JSON.stringify(payload),
        });
      } catch {
        // non-fatal
      }
    },
  };
}

function loadOptionalDotEnv(): void {
  const envPath = path.resolve(process.cwd(), ".env.local-daemon");
  if (!fs.existsSync(envPath)) return;
  const lines = fs.readFileSync(envPath, "utf8").split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const idx = trimmed.indexOf("=");
    if (idx <= 0) continue;
    const k = trimmed.slice(0, idx).trim();
    const v = trimmed.slice(idx + 1).trim();
    if (k && !(k in process.env)) {
      process.env[k] = v;
    }
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function main(): Promise<void> {
  loadOptionalDotEnv();
  const apiUrl = (process.env.PROJECT_DESK_API_URL || "https://desk.prodigitree.cc").trim();
  const apiToken = (process.env.PROJECT_DESK_API_TOKEN || "").trim();
  const pollMs = Math.max(2000, Number(process.env.POLL_INTERVAL_MS || "5000"));
  const timeoutMs = Math.max(15000, Number(process.env.CLI_TIMEOUT_MS || "180000"));
  const fallbackDir = process.env.DEFAULT_WORKDIR?.trim() || process.cwd();
  const deviceName = `${os.hostname()} (CLI)`;

  const agents = detectInstalledClis();
  const api = createApiHelpers(apiUrl, apiToken);

  if (process.argv.includes("--doctor")) {
    const health = await api.health();
    console.log(`[local-daemon] API Health: ${health.ok ? "OK" : "FAIL"} ${health.body}`);
    console.log(
      `[local-daemon] Detected CLIs (${agents.length}): ${agents.map((a) => `${a.id}(${a.bin})`).join(", ") || "none"}`
    );
    if (apiToken) {
      const projects = await api.listProjects();
      const bound = projects.filter((p) => Boolean(p.workspace_path));
      console.log(
        `[local-daemon] Projects: ${projects.length} total, ${bound.length} with workspace_path`
      );
    } else {
      console.log(
        "[local-daemon] PROJECT_DESK_API_TOKEN not set (skipping authenticated project check)"
      );
    }
    return;
  }

  if (!apiToken) {
    console.error("[local-daemon] 缺少环境变量 PROJECT_DESK_API_TOKEN");
    process.exit(1);
  }
  if (agents.length === 0) {
    console.error("[local-daemon] 未检测到可用的本地 CLI（agy / codex / gemini）");
    process.exit(1);
  }

  console.log(
    `[local-daemon] 已启动，监听 ${apiUrl}，可用本地 AI：${agents.map((a) => a.id).join(", ")}`
  );

  let projects = await api.listProjects();
  let lastProjectSync = Date.now();
  let lastHeartbeat = 0;
  const heartbeatPayload = {
    agents: agents.map((a) => a.id),
    host: os.hostname(),
    platform: process.platform,
  };
  await api.sendHeartbeat(heartbeatPayload);
  lastHeartbeat = Date.now();
  const inFlight = new Set<string>();
  const runOnce = process.argv.includes("--once");

  do {
    try {
      if (Date.now() - lastHeartbeat > 20_000) {
        await api.sendHeartbeat(heartbeatPayload);
        lastHeartbeat = Date.now();
      }
      if (Date.now() - lastProjectSync > 5 * 60 * 1000) {
        projects = await api.listProjects();
        lastProjectSync = Date.now();
      }
      const pending = await api.listPendingCollab();
      for (const msg of pending) {
        if (inFlight.has(msg.id)) continue;
        const agent = matchLocalAgent(msg.mentions ?? [], agents);
        if (!agent) continue;

        inFlight.add(msg.id);
        console.log(`[local-daemon] 接单 ${msg.id} -> @${agent.id}`);
        try {
          const result = await processPendingMessage(msg, {
            agent,
            projects,
            fallbackDir,
            deviceName,
            patchMessage: api.patchMessage,
            postReply: api.postReply,
            executeCli: (bin, args, cwd, onProgress) =>
              runCliStreaming(bin, args, cwd, timeoutMs, onProgress),
          });
          console.log(
            `[local-daemon] 完成 ${msg.id}: ${result.status}${result.error ? ` (${result.error})` : ""}`
          );
        } finally {
          inFlight.delete(msg.id);
        }
      }
    } catch (err) {
      console.warn(`[local-daemon] 轮询异常: ${String(err)}`);
    }

    if (!runOnce) {
      await sleep(pollMs);
    }
  } while (!runOnce);
}

const isEntrypoint =
  typeof process.argv[1] === "string" &&
  /^index\.(ts|js)$/i.test(path.basename(process.argv[1]));
if (isEntrypoint && !process.argv.includes("--test")) {
  main().catch((err) => {
    console.error("[local-daemon] 致命错误:", err);
    process.exit(1);
  });
}
