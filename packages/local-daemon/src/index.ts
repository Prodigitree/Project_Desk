import { execFile, spawnSync } from "node:child_process";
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
        "text",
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

function runCli(
  bin: string,
  args: string[],
  cwd: string,
  timeoutMs: number
): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      bin,
      args,
      {
        cwd,
        timeout: timeoutMs,
        maxBuffer: 4 * 1024 * 1024,
        windowsHide: true,
      },
      (err, stdout, stderr) => {
        if (err) {
          const detail = (stderr || stdout || err.message || String(err)).trim();
          reject(new Error(detail.slice(0, 300)));
          return;
        }
        resolve(String(stdout || "").trim());
      }
    );
  });
}

export interface ProcessDeps {
  agent: LocalAgentConfig;
  projects: readonly DeskProjectRef[];
  fallbackDir: string;
  deviceName: string;
  patchMessage: (
    id: string,
    body: { dispatch_status: string; dispatch_error: string | null; actor: string }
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
  executeCli: (bin: string, args: string[], cwd: string) => Promise<string>;
}

export async function processPendingMessage(
  msg: DeskCollabMsg,
  deps: ProcessDeps
): Promise<{ status: "review" | "failed"; error?: string }> {
  // 1. Honest 👀 receipt: mark in_progress BEFORE invoking CLI
  await deps.patchMessage(msg.id, {
    dispatch_status: "in_progress",
    dispatch_error: null,
    actor: deps.agent.id,
  });

  const { cwd, projectName } = resolveExecutionCwd(
    msg.thread_id,
    deps.projects,
    deps.fallbackDir
  );
  const prompt = buildAgentPrompt(msg, projectName);
  const args = deps.agent.buildArgs(prompt);

  try {
    const output = (await deps.executeCli(deps.agent.bin, args, cwd)).trim();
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

    // 2. Honest 👌 receipt: mark review ONLY after reply is written back
    await deps.patchMessage(msg.id, {
      dispatch_status: "review",
      dispatch_error: null,
      actor: deps.agent.id,
    });

    return { status: "review" };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err);
    await deps.patchMessage(msg.id, {
      dispatch_status: "failed",
      dispatch_error: errMsg.slice(0, 300),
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
      body: { dispatch_status: string; dispatch_error: string | null; actor: string }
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
  const inFlight = new Set<string>();
  const runOnce = process.argv.includes("--once");

  do {
    try {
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
            executeCli: (bin, args, cwd) => runCli(bin, args, cwd, timeoutMs),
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
