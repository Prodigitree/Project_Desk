import { Hono } from "hono";
import { z } from "zod";
import {
  type CollabVerdict,
  CreateCollabMessageInputSchema,
  UpdateCollabMessageInputSchema,
} from "@project-desk/shared";
import {
  type Env,
  mapCollabRow,
  newId,
  nowIso,
  writeDualLog,
} from "../db.ts";

export const collabRouter = new Hono<{ Bindings: Env }>();

function extractMentions(content: string, explicit?: string[]): string[] {
  const set = new Set<string>();
  if (Array.isArray(explicit)) {
    for (const m of explicit) {
      const clean = m.trim().replace(/^@+/, "").toLowerCase();
      if (clean) set.add(clean);
    }
  }
  const re = /@([a-zA-Z0-9_-]+)/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(content)) !== null) {
    const clean = match[1].toLowerCase();
    if (clean) set.add(clean);
  }
  return Array.from(set);
}

collabRouter.get("/", async (c) => {
  const threadId = c.req.query("thread_id")?.trim() || undefined;
  const mention = c.req.query("mention")?.trim().replace(/^@+/, "").toLowerCase() || undefined;
  const sourceFilter = c.req.query("source")?.trim().toLowerCase() || undefined;
  const rawLimit = Number(c.req.query("limit") ?? "50");
  const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(Math.trunc(rawLimit), 1), 200) : 50;

  const clauses: string[] = [];
  const params: unknown[] = [];

  if (threadId) {
    clauses.push(`thread_id = ?`);
    params.push(threadId);
  }
  if (sourceFilter === "ai") {
    clauses.push(`source IN ('web', 'mcp', 'api')`);
  } else if (sourceFilter === "im") {
    clauses.push(`source IN ('feishu', 'wechat')`);
  } else if (sourceFilter && ["web", "mcp", "feishu", "wechat", "api"].includes(sourceFilter)) {
    clauses.push(`source = ?`);
    params.push(sourceFilter);
  }

  const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
  const sql = `SELECT * FROM (
    SELECT * FROM collab_messages ${whereSql} ORDER BY created_at DESC LIMIT ?
  ) sub ORDER BY created_at ASC`;

  const res = await c.env.DB.prepare(sql)
    .bind(...params, limit)
    .all();

  let messages = (res.results ?? []).map((r) => mapCollabRow(r as Record<string, unknown>));
  if (mention) {
    messages = messages.filter((m) =>
      m.mentions.some((x) => x.toLowerCase() === mention)
    );
  }

  return c.json({ messages });
});

collabRouter.post("/", async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = CreateCollabMessageInputSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: "Invalid input", details: parsed.error.flatten() }, 400);
  }
  const input = parsed.data;
  const id = newId();
  const now = nowIso();
  const mentions = extractMentions(input.content, input.mentions);
  const actor = input.actor ?? input.sender;
  const dispatchStatus =
    input.dispatch_status ?? (mentions.length > 0 ? "pending" : "none");

  await c.env.DB.prepare(
    `INSERT INTO collab_messages (
       id, thread_id, sender, source, device_name, mentions_json, stage, dispatch_status, content, verdict_json, linked_task_id, created_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(
      id,
      input.thread_id,
      input.sender,
      input.source ?? "web",
      input.device_name ?? null,
      JSON.stringify(mentions),
      input.stage,
      dispatchStatus,
      input.content,
      input.verdict ? JSON.stringify(input.verdict) : null,
      input.linked_task_id ?? null,
      now
    )
    .run();

  const row = await c.env.DB.prepare(`SELECT * FROM collab_messages WHERE id = ?`)
    .bind(id)
    .first();
  const message = mapCollabRow(row as Record<string, unknown>);

  await writeDualLog(c.env.DB, {
    entityType: "collab",
    entityId: id,
    actor,
    action: "collab.post",
    summary: `协作讨论 [${input.thread_id}] ${input.sender}：${input.content.slice(0, 60)}`,
    before: null,
    after: message,
    context: input.context ?? null,
  });

  return c.json({ message }, 201);
});

const ReviewRequestSchema = z.object({
  thread_id: z.string().min(1).max(120).optional().default("main"),
  content: z.string().min(1).max(16000),
  mentions: z.array(z.string().min(1).max(64)).max(20).optional(),
  llm_endpoint: z.string().url().optional(),
  llm_api_key: z.string().min(1).optional(),
  llm_model: z.string().min(1).max(120).optional(),
  system_context: z.string().max(4000).optional(),
  actor: z.string().min(1).max(64).optional(),
});

const ModelsRequestSchema = z.object({
  llm_endpoint: z.string().url().optional(),
  llm_api_key: z.string().min(1).optional(),
});

function resolveApiBaseUrl(endpoint: string): string {
  return endpoint
    .trim()
    .replace(/\/+$/, "")
    .replace(/\/chat\/completions$/i, "")
    .replace(/\/models$/i, "");
}

function resolveChatCompletionsUrl(endpoint: string): string {
  const clean = endpoint.trim().replace(/\/+$/, "");
  if (clean.endsWith("/chat/completions")) return clean;
  return `${clean}/chat/completions`;
}

async function loadLlmSettingsFromDb(
  db: Env["DB"]
): Promise<{ endpoint: string; apiKey: string; model: string }> {
  try {
    const row = (await db
      .prepare(`SELECT value_json FROM user_settings WHERE key = 'default'`)
      .first()) as { value_json?: string } | null;
    if (!row?.value_json) return { endpoint: "", apiKey: "", model: "" };
    const parsed = JSON.parse(String(row.value_json)) as Record<string, unknown>;
    return {
      endpoint:
        typeof parsed.collabLlmEndpoint === "string" ? parsed.collabLlmEndpoint.trim() : "",
      apiKey:
        typeof parsed.collabLlmApiKey === "string" ? parsed.collabLlmApiKey.trim() : "",
      model: typeof parsed.collabLlmModel === "string" ? parsed.collabLlmModel.trim() : "",
    };
  } catch {
    return { endpoint: "", apiKey: "", model: "" };
  }
}

function extractModelPricing(item: Record<string, unknown>): {
  prompt?: string;
  completion?: string;
  unit?: string;
} | null {
  const pricing = item.pricing as Record<string, unknown> | undefined;
  if (pricing && typeof pricing === "object") {
    const prompt = pricing.prompt ?? pricing.input;
    const completion = pricing.completion ?? pricing.output;
    const unit = pricing.unit;
    if (prompt !== undefined || completion !== undefined) {
      return {
        prompt: prompt !== undefined ? String(prompt) : undefined,
        completion: completion !== undefined ? String(completion) : undefined,
        unit: unit !== undefined ? String(unit) : undefined,
      };
    }
  }
  const inputPrice = item.input_price ?? item.price;
  const outputPrice = item.output_price;
  if (inputPrice !== undefined || outputPrice !== undefined) {
    return {
      prompt: inputPrice !== undefined ? String(inputPrice) : undefined,
      completion: outputPrice !== undefined ? String(outputPrice) : undefined,
    };
  }
  return null;
}

// Fetch available models (and optional billing/balance) from an OpenAI-compatible router.
// API keys are used strictly in-memory for the outbound request and NEVER logged or echoed.
collabRouter.post("/models", async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const parsed = ModelsRequestSchema.safeParse(body ?? {});
  if (!parsed.success) {
    return c.json({ error: "Invalid models request", details: parsed.error.flatten() }, 400);
  }
  const saved = await loadLlmSettingsFromDb(c.env.DB);
  const endpoint = (parsed.data.llm_endpoint ?? "").trim() || saved.endpoint;
  const apiKey = (parsed.data.llm_api_key ?? "").trim() || saved.apiKey;

  if (!endpoint || !apiKey) {
    return c.json({ error: "请先填写 API Base URL 和 API Key" }, 400);
  }

  const baseUrl = resolveApiBaseUrl(endpoint);
  let modelsRes: Response;
  try {
    modelsRes = await fetch(`${baseUrl}/models`, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        Accept: "application/json",
      },
    });
  } catch (err) {
    return c.json(
      { error: `拉取模型列表失败：${err instanceof Error ? err.message : String(err)}` },
      502
    );
  }

  const modelsText = await modelsRes.text();
  if (!modelsRes.ok) {
    return c.json(
      { error: `上游 /models 返回 HTTP ${modelsRes.status}：${modelsText.slice(0, 260)}` },
      502
    );
  }

  let rawModels: Array<Record<string, unknown>> = [];
  try {
    const json = JSON.parse(modelsText) as { data?: unknown; models?: unknown };
    if (Array.isArray(json.data)) {
      rawModels = json.data as Array<Record<string, unknown>>;
    } else if (Array.isArray(json.models)) {
      rawModels = json.models as Array<Record<string, unknown>>;
    }
  } catch {
    return c.json({ error: "上游 /models 返回了无法解析的非 JSON 响应" }, 502);
  }

  const models = rawModels
    .map((item) => {
      const id = String(item.id ?? item.name ?? "").trim();
      if (!id) return null;
      return {
        id,
        owned_by: typeof item.owned_by === "string" ? item.owned_by : undefined,
        pricing: extractModelPricing(item),
      };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);

  // Best-effort billing/quota probe: try OpenRouter-style GET /key first, then fallback to OpenAI subscription endpoint
  let billing: {
    hard_limit_usd?: number | null;
    soft_limit_usd?: number | null;
    limit?: number | null;
    usage?: number | null;
    remaining?: number | null;
    currency?: string;
  } | null = null;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3500);
    const keyRes = await fetch(`${baseUrl}/key`, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        Accept: "application/json",
      },
      signal: controller.signal,
    }).finally(() => clearTimeout(timer));
    if (keyRes.ok) {
      const keyJson = (await keyRes.json()) as Record<string, unknown>;
      const d = (
        keyJson.data && typeof keyJson.data === "object"
          ? keyJson.data
          : keyJson
      ) as Record<string, unknown>;
      const toNum = (v: unknown): number | null =>
        typeof v === "number" && Number.isFinite(v) ? v : null;
      const limit = toNum(d.limit);
      const usage = toNum(d.usage);
      const remaining = toNum(d.limit_remaining ?? d.remaining ?? d.balance);
      if (limit !== null || usage !== null || remaining !== null) {
        billing = {
          limit,
          usage,
          remaining,
          hard_limit_usd: limit,
          currency: typeof d.currency === "string" ? d.currency : "USD",
        };
      }
    }
  } catch {
    billing = null;
  }

  if (billing === null) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 3500);
      const billRes = await fetch(`${baseUrl}/dashboard/billing/subscription`, {
        method: "GET",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          Accept: "application/json",
        },
        signal: controller.signal,
      }).finally(() => clearTimeout(timer));
      if (billRes.ok) {
        const billJson = (await billRes.json()) as Record<string, unknown>;
        if (
          typeof billJson.hard_limit_usd === "number" ||
          typeof billJson.soft_limit_usd === "number"
        ) {
          billing = {
            hard_limit_usd:
              typeof billJson.hard_limit_usd === "number" ? billJson.hard_limit_usd : null,
            soft_limit_usd:
              typeof billJson.soft_limit_usd === "number" ? billJson.soft_limit_usd : null,
            currency: typeof billJson.currency === "string" ? billJson.currency : "USD",
          };
        }
      }
    } catch {
      billing = null;
    }
  }

  return c.json({ ok: true, models, billing });
});

function parseReviewJson(raw: string): { verdict: CollabVerdict; reply: string } {
  const trimmed = raw.trim();
  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenceMatch ? fenceMatch[1].trim() : trimmed;
  try {
    const obj = JSON.parse(candidate) as Record<string, unknown>;
    const recRaw = String(obj.recommendation ?? "go").toLowerCase();
    const recommendation: CollabVerdict["recommendation"] =
      recRaw === "go" || recRaw === "revise" || recRaw === "defer" || recRaw === "drop"
        ? recRaw
        : "revise";
    const verdict: CollabVerdict = {
      rationality: String(obj.rationality ?? ""),
      feasibility: String(obj.feasibility ?? ""),
      value_delta: String(obj.value_delta ?? ""),
      recommendation,
      suggested_owners: Array.isArray(obj.suggested_owners)
        ? obj.suggested_owners.map(String)
        : [],
    };
    const reply = String(obj.reply ?? obj.summary ?? trimmed).trim();
    return { verdict, reply };
  } catch {
    return {
      verdict: {
        rationality: "",
        feasibility: "",
        value_delta: "",
        recommendation: "revise",
        suggested_owners: [],
      },
      reply: trimmed,
    };
  }
}

// Note: llm_api_key is used strictly in-memory for the outbound call and NEVER stored or logged.
collabRouter.post("/review", async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = ReviewRequestSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: "Invalid review request", details: parsed.error.flatten() }, 400);
  }
  const input = parsed.data;
  const saved = await loadLlmSettingsFromDb(c.env.DB);
  const resolvedEndpoint = (input.llm_endpoint ?? "").trim() || saved.endpoint;
  const resolvedApiKey = (input.llm_api_key ?? "").trim() || saved.apiKey;
  const resolvedModel = (input.llm_model ?? "").trim() || saved.model;
  if (!resolvedEndpoint || !resolvedApiKey || !resolvedModel) {
    return c.json({ error: "请先配置 API Base URL、API Key 与模型名" }, 400);
  }
  const targetUrl = resolveChatCompletionsUrl(resolvedEndpoint);

  const systemPrompt = [
    "你是 Daily: Project Desk 的多 AI 协作评审员。",
    "请先严格判断用户提议的合理性、可行性、价值与增量，再给出建议结论与分工。",
    "请只输出一个 JSON 对象，包含以下字段：",
    '{"rationality":"合理性分析","feasibility":"可行性与成本/风险","value_delta":"相对现状的价值增量","recommendation":"go|revise|defer|drop","suggested_owners":["antigravity","codex"],"reply":"简洁总结与下一步建议"}',
    input.system_context ? `附加项目上下文：\n${input.system_context}` : "",
  ]
    .filter(Boolean)
    .join("\n");

  let upstreamRes: Response;
  try {
    upstreamRes = await fetch(targetUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${resolvedApiKey}`,
      },
      body: JSON.stringify({
        model: resolvedModel,
        temperature: 0.2,
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: input.content },
        ],
      }),
    });
  } catch (err) {
    return c.json(
      { error: `上游评审接口连接失败：${err instanceof Error ? err.message : String(err)}` },
      502
    );
  }

  const upstreamText = await upstreamRes.text();
  if (!upstreamRes.ok) {
    return c.json(
      { error: `上游评审接口返回 HTTP ${upstreamRes.status}：${upstreamText.slice(0, 300)}` },
      502
    );
  }

  let assistantContent = "";
  let usage: {
    prompt_tokens?: number;
    completion_tokens?: number;
    total_tokens?: number;
    cost?: number;
  } | null = null;
  try {
    const data = JSON.parse(upstreamText) as {
      choices?: Array<{ message?: { content?: string } }>;
      usage?: {
        prompt_tokens?: number;
        completion_tokens?: number;
        total_tokens?: number;
        cost?: number;
        total_cost?: number;
      };
    };
    assistantContent = String(data.choices?.[0]?.message?.content ?? "").trim();
    if (data.usage && typeof data.usage === "object") {
      usage = {
        prompt_tokens:
          typeof data.usage.prompt_tokens === "number" ? data.usage.prompt_tokens : undefined,
        completion_tokens:
          typeof data.usage.completion_tokens === "number"
            ? data.usage.completion_tokens
            : undefined,
        total_tokens:
          typeof data.usage.total_tokens === "number" ? data.usage.total_tokens : undefined,
        cost:
          typeof data.usage.cost === "number"
            ? data.usage.cost
            : typeof data.usage.total_cost === "number"
              ? data.usage.total_cost
              : undefined,
      };
    }
  } catch {
    return c.json({ error: "上游评审接口返回了无法解析的非 JSON 响应" }, 502);
  }

  if (!assistantContent) {
    return c.json({ error: "上游评审接口返回内容为空" }, 502);
  }

  const { verdict, reply } = parseReviewJson(assistantContent);
  const id = newId();
  const now = nowIso();
  const mentions = extractMentions(
    `${input.content} ${reply}`,
    [...(input.mentions ?? []), ...verdict.suggested_owners]
  );

  await c.env.DB.prepare(
    `INSERT INTO collab_messages (
       id, thread_id, sender, source, device_name, mentions_json, stage, dispatch_status, content, verdict_json, linked_task_id, created_at
     ) VALUES (?, ?, ?, 'api', ?, ?, 'review', ?, ?, ?, NULL, ?)`
  )
    .bind(
      id,
      input.thread_id,
      resolvedModel,
      resolvedModel,
      JSON.stringify(mentions),
      verdict.suggested_owners.length > 0 ? "pending" : "none",
      reply,
      JSON.stringify(verdict),
      now
    )
    .run();

  const row = await c.env.DB.prepare(`SELECT * FROM collab_messages WHERE id = ?`)
    .bind(id)
    .first();
  const message = mapCollabRow(row as Record<string, unknown>);

  await writeDualLog(c.env.DB, {
    entityType: "collab",
    entityId: id,
    actor: input.actor ?? resolvedModel,
    action: "collab.review",
    summary: `AI 评审 [${input.thread_id}] (${verdict.recommendation})：${reply.slice(0, 60)}`,
    before: null,
    after: message,
    context: { model: resolvedModel, usage },
  });

  return c.json({ message, model: resolvedModel, usage }, 201);
});

collabRouter.patch("/:id", async (c) => {
  const id = c.req.param("id");
  const body = await c.req.json().catch(() => null);
  const parsed = UpdateCollabMessageInputSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: "Invalid update payload", details: parsed.error.flatten() }, 400);
  }
  const existing = await c.env.DB.prepare(`SELECT * FROM collab_messages WHERE id = ?`)
    .bind(id)
    .first();
  if (!existing) {
    return c.json({ error: "Collab message not found" }, 404);
  }
  const before = mapCollabRow(existing as Record<string, unknown>);
  const input = parsed.data;
  const actor = input.actor ?? "human";

  const nextDispatch = input.dispatch_status ?? before.dispatch_status;
  const nextLinked =
    input.linked_task_id !== undefined ? input.linked_task_id : before.linked_task_id;
  const nextStage = input.stage ?? before.stage;

  await c.env.DB.prepare(
    `UPDATE collab_messages SET dispatch_status = ?, linked_task_id = ?, stage = ? WHERE id = ?`
  )
    .bind(nextDispatch, nextLinked, nextStage, id)
    .run();

  const updatedRow = await c.env.DB.prepare(`SELECT * FROM collab_messages WHERE id = ?`)
    .bind(id)
    .first();
  const after = mapCollabRow(updatedRow as Record<string, unknown>);

  await writeDualLog(c.env.DB, {
    entityType: "collab",
    entityId: id,
    actor,
    action: "collab.update",
    summary: `更新协作消息状态 [${after.dispatch_status}]`,
    before,
    after,
    context: input.context ?? null,
  });

  return c.json({ message: after });
});

collabRouter.delete("/:id", async (c) => {
  const id = c.req.param("id");
  const actor = c.req.query("actor") ?? "human";
  const existing = await c.env.DB.prepare(`SELECT * FROM collab_messages WHERE id = ?`)
    .bind(id)
    .first();
  if (!existing) {
    return c.json({ error: "Collab message not found" }, 404);
  }
  const before = mapCollabRow(existing as Record<string, unknown>);

  await c.env.DB.prepare(`DELETE FROM collab_messages WHERE id = ?`).bind(id).run();

  await writeDualLog(c.env.DB, {
    entityType: "collab",
    entityId: id,
    actor,
    action: "collab.delete",
    summary: `删除协作消息 [${before.thread_id}]`,
    before,
    after: null,
  });

  return c.json({ ok: true, id });
});

async function loadDevinSettingsFromDb(
  db: Env["DB"]
): Promise<{ apiKey: string; orgId: string; maxAcuLimit: number | null }> {
  try {
    const row = (await db
      .prepare(`SELECT value_json FROM user_settings WHERE key = 'default'`)
      .first()) as { value_json?: string } | null;
    if (!row?.value_json) return { apiKey: "", orgId: "", maxAcuLimit: null };
    const parsed = JSON.parse(String(row.value_json)) as Record<string, unknown>;
    const rawLimit = Number(parsed.devinMaxAcuLimit);
    return {
      apiKey: typeof parsed.devinApiKey === "string" ? parsed.devinApiKey.trim() : "",
      orgId: typeof parsed.devinOrgId === "string" ? parsed.devinOrgId.trim() : "",
      maxAcuLimit: Number.isFinite(rawLimit) && rawLimit > 0 ? rawLimit : null,
    };
  } catch {
    return { apiKey: "", orgId: "", maxAcuLimit: null };
  }
}

const DevinDispatchSchema = z.object({
  prompt: z.string().min(1).max(30000),
  title: z.string().max(160).optional(),
  thread_id: z.string().min(1).max(120).optional().default("main"),
  linked_task_id: z.string().nullable().optional(),
  max_acu_limit: z.number().positive().optional(),
  playbook_id: z.string().max(120).optional(),
  devin_api_key: z.string().min(1).optional(),
  devin_org_id: z.string().optional(),
  actor: z.string().min(1).max(64).optional(),
});

const DevinMessageSchema = z.object({
  message: z.string().min(1).max(30000),
  thread_id: z.string().min(1).max(120).optional().default("main"),
  actor: z.string().min(1).max(64).optional(),
});

// Creates a Devin Cloud Session (v3 Organization API when org_id is set, otherwise v1).
// API keys are strictly in-memory for the outbound call and NEVER stored or logged.
collabRouter.post("/devin/session", async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = DevinDispatchSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: "Invalid Devin dispatch request", details: parsed.error.flatten() }, 400);
  }
  const input = parsed.data;
  const saved = await loadDevinSettingsFromDb(c.env.DB);
  const apiKey = (input.devin_api_key ?? "").trim() || saved.apiKey;
  const orgId = (input.devin_org_id ?? "").trim() || saved.orgId;
  const maxAcu = input.max_acu_limit ?? saved.maxAcuLimit;

  if (!apiKey) {
    return c.json({ error: "请先在「设置 → AI 协作身份 → Devin 云端执行」填写 Devin API Key" }, 400);
  }

  const endpoint = orgId
    ? `https://api.devin.ai/v3/organizations/${encodeURIComponent(orgId)}/sessions`
    : "https://api.devin.ai/v1/sessions";

  const collabMsgId = newId();
  const promptWithCallback = [
    input.prompt.trim(),
    "",
    "---",
    "[Project Desk 多轮协同回传规范]",
    "1. 如已挂载 Project Desk MCP，请先调用 `desk_get_snapshot` / `desk_list_collab` 同步上下文。",
    `2. 本轮回复或阶段性操作完成后、进入等待下一条指令前，务必调用 \`desk_post_collab(thread_id="${input.thread_id}", sender="devin", stage="action", content="<本轮简洁结论与待确认问题>")\` 将结果回传到 Project Desk。`,
    `3. 同时调用 \`desk_update_collab(id="${collabMsgId}", dispatch_status="review", actor="devin")\` 标记为「待验收/等待下一轮指令」（不要直接结束流程）。`,
  ].join("\n");

  const reqPayload: Record<string, unknown> = { prompt: promptWithCallback };
  if (input.title?.trim()) reqPayload.title = input.title.trim();
  if (typeof maxAcu === "number" && maxAcu > 0) reqPayload.max_acu_limit = maxAcu;
  if (input.playbook_id?.trim()) reqPayload.playbook_id = input.playbook_id.trim();

  let upstreamRes: Response;
  try {
    upstreamRes = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(reqPayload),
    });
  } catch (err) {
    return c.json(
      { error: `Devin API 连接失败：${err instanceof Error ? err.message : String(err)}` },
      502
    );
  }

  const upstreamText = await upstreamRes.text();
  if (!upstreamRes.ok) {
    return c.json(
      { error: `Devin API 返回 HTTP ${upstreamRes.status}：${upstreamText.slice(0, 300)}` },
      502
    );
  }

  let data: Record<string, unknown> = {};
  try {
    data = JSON.parse(upstreamText) as Record<string, unknown>;
  } catch {
    return c.json({ error: "Devin API 返回了无法解析的非 JSON 响应" }, 502);
  }

  const session = {
    session_id: String(data.session_id ?? ""),
    url: String(data.url ?? ""),
    status: String(data.status ?? "new"),
    acus_consumed: typeof data.acus_consumed === "number" ? data.acus_consumed : null,
  };

  const id = collabMsgId;
  const now = nowIso();
  const titleLabel = input.title?.trim() || input.prompt.split(/\r?\n/)[0]?.slice(0, 50) || "Devin 任务";
  const content = [
    `已派发至 Devin Cloud：${titleLabel}`,
    session.url ? `会话链接：${session.url}` : "",
    session.session_id ? `Session ID：${session.session_id}` : "",
  ]
    .filter(Boolean)
    .join("\n");

  await c.env.DB.prepare(
    `INSERT INTO collab_messages (
       id, thread_id, sender, source, device_name, mentions_json, stage, dispatch_status, content, verdict_json, linked_task_id, created_at
     ) VALUES (?, ?, 'devin', 'api', 'Devin Cloud', '["devin"]', 'action', 'in_progress', ?, NULL, ?, ?)`
  )
    .bind(id, input.thread_id, content, input.linked_task_id ?? null, now)
    .run();

  if (input.linked_task_id) {
    try {
      await c.env.DB.prepare(
        `UPDATE tasks
         SET owner_ai = 'devin',
             status = CASE WHEN status IN ('inbox', 'todo') THEN 'in_progress' ELSE status END,
             updated_at = ?
         WHERE id = ?`
      )
        .bind(now, input.linked_task_id)
        .run();
    } catch {
      // Non-fatal if linked task doesn't exist
    }
  }

  const row = await c.env.DB.prepare(`SELECT * FROM collab_messages WHERE id = ?`)
    .bind(id)
    .first();
  const message = mapCollabRow(row as Record<string, unknown>);

  await writeDualLog(c.env.DB, {
    entityType: input.linked_task_id ? "task" : "collab",
    entityId: input.linked_task_id ?? id,
    actor: input.actor ?? "human",
    action: "devin.dispatch",
    summary: `已派发至 Devin Cloud：「${titleLabel}」`,
    before: null,
    after: session,
    context: { session_id: session.session_id, url: session.url, org_mode: Boolean(orgId) },
  });

  return c.json({ ok: true, session, message }, 201);
});

collabRouter.get("/devin/session/:sessionId", async (c) => {
  const sessionId = c.req.param("sessionId").trim();
  if (!sessionId) return c.json({ error: "Missing sessionId" }, 400);
  const saved = await loadDevinSettingsFromDb(c.env.DB);
  if (!saved.apiKey) {
    return c.json({ error: "尚未配置 Devin API Key" }, 400);
  }
  const endpoint = saved.orgId
    ? `https://api.devin.ai/v3/organizations/${encodeURIComponent(saved.orgId)}/sessions/${encodeURIComponent(sessionId)}`
    : `https://api.devin.ai/v1/sessions/${encodeURIComponent(sessionId)}`;

  const res = await fetch(endpoint, {
    method: "GET",
    headers: {
      Authorization: `Bearer ${saved.apiKey}`,
      Accept: "application/json",
    },
  });
  const text = await res.text();
  if (!res.ok) {
    return c.json({ error: `Devin API 返回 HTTP ${res.status}：${text.slice(0, 260)}` }, 502);
  }
  try {
    const data = JSON.parse(text) as Record<string, unknown>;
    return c.json({
      ok: true,
      session: {
        session_id: String(data.session_id ?? sessionId),
        url: String(data.url ?? ""),
        status: String(data.status ?? ""),
        acus_consumed: typeof data.acus_consumed === "number" ? data.acus_consumed : null,
        pull_requests: Array.isArray(data.pull_requests) ? data.pull_requests : [],
      },
    });
  } catch {
    return c.json({ error: "Devin API 返回了无法解析的非 JSON 响应" }, 502);
  }
});

// Follow-up message to an existing Devin session (multi-turn workflow)
collabRouter.post("/devin/session/:sessionId/message", async (c) => {
  const sessionId = c.req.param("sessionId").trim();
  if (!sessionId) return c.json({ error: "Missing sessionId" }, 400);
  const body = await c.req.json().catch(() => null);
  const parsed = DevinMessageSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: "Invalid Devin message payload", details: parsed.error.flatten() }, 400);
  }
  const saved = await loadDevinSettingsFromDb(c.env.DB);
  if (!saved.apiKey) {
    return c.json({ error: "尚未配置 Devin API Key" }, 400);
  }

  const endpoint = saved.orgId
    ? `https://api.devin.ai/v3/organizations/${encodeURIComponent(saved.orgId)}/sessions/${encodeURIComponent(sessionId)}/messages`
    : `https://api.devin.ai/v1/sessions/${encodeURIComponent(sessionId)}/message`;

  const messageWithReminder = `${parsed.data.message.trim()}\n\n[回传提示：本轮回复完成、等待下一条指令前，请调用 Project Desk MCP 的 desk_post_collab(thread_id="${parsed.data.thread_id}", sender="devin", stage="action", content="...") 回传本轮结果]`;

  const res = await fetch(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${saved.apiKey}`,
    },
    body: JSON.stringify({ message: messageWithReminder }),
  });
  const text = await res.text();
  if (!res.ok) {
    return c.json({ error: `Devin API 返回 HTTP ${res.status}：${text.slice(0, 260)}` }, 502);
  }

  const id = newId();
  const now = nowIso();
  const actor = parsed.data.actor ?? "human";
  await c.env.DB.prepare(
    `INSERT INTO collab_messages (
       id, thread_id, sender, source, device_name, mentions_json, stage, dispatch_status, content, verdict_json, linked_task_id, created_at
     ) VALUES (?, ?, ?, 'api', 'Devin Follow-up', '["devin"]', 'action', 'in_progress', ?, NULL, NULL, ?)`
  )
    .bind(
      id,
      parsed.data.thread_id,
      actor,
      `追问 Devin (${sessionId.slice(0, 8)}…)：${parsed.data.message.trim()}`,
      now
    )
    .run();

  await writeDualLog(c.env.DB, {
    entityType: "collab",
    entityId: id,
    actor,
    action: "devin.message",
    summary: `向 Devin 会话追问：${parsed.data.message.trim().slice(0, 60)}`,
    before: null,
    after: { session_id: sessionId },
  });

  return c.json({ ok: true, session_id: sessionId });
});
