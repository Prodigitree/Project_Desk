import { Hono } from "hono";
import { z } from "zod";
import {
  type CollabMessage,
  type CollabMetadata,
  type CollabTriageAction,
  type CollabVerdict,
  CreateCollabMessageInputSchema,
  UpdateCollabMessageInputSchema,
} from "@project-desk/shared";
import {
  type Env,
  mapCollabRow,
  newId,
  nowIso,
  resolveUnassignedGroupId,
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
       id, thread_id, sender, source, device_name, mentions_json, stage, dispatch_status, dispatch_error, reply_to_id, metadata_json, content, verdict_json, linked_task_id, created_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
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
      input.dispatch_error ?? null,
      input.reply_to_id ?? null,
      input.metadata ? JSON.stringify(input.metadata) : null,
      input.content,
      input.verdict ? JSON.stringify(input.verdict) : null,
      input.linked_task_id ?? null,
      now
    )
    .run();

  let row = await c.env.DB.prepare(`SELECT * FROM collab_messages WHERE id = ?`)
    .bind(id)
    .first();
  let message = mapCollabRow(row as Record<string, unknown>);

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

  // If this message replies to a parent message, auto-finalize the parent timer/status
  if (input.reply_to_id && input.reply_to_id.trim()) {
    const parentRow = (await c.env.DB.prepare(
      `SELECT * FROM collab_messages WHERE id = ?`
    )
      .bind(input.reply_to_id.trim())
      .first()) as Record<string, unknown> | null;
    if (parentRow) {
      const parent = mapCollabRow(parentRow);
      if (parent.dispatch_status === "pending" || parent.dispatch_status === "in_progress") {
        const nextParentMeta: CollabMetadata = { ...(parent.metadata ?? {}) };
        if (nextParentMeta.live) {
          nextParentMeta.live = {
            ...nextParentMeta.live,
            finished_at: nextParentMeta.live.finished_at || now,
            updated_at: now,
            phase: "已回复",
          };
        }
        await c.env.DB.prepare(
          `UPDATE collab_messages SET dispatch_status = 'review', metadata_json = ? WHERE id = ?`
        )
          .bind(
            Object.keys(nextParentMeta).length > 0 ? JSON.stringify(nextParentMeta) : null,
            parent.id
          )
          .run();
      }
    }
  }

  if (
    mentions.length > 0 &&
    input.source !== "api" &&
    input.skip_dispatch !== true
  ) {
    const dispatchRes = await dispatchMentionsForMessage(c.env.DB, message);
    if (dispatchRes.updatedMessage) {
      message = dispatchRes.updatedMessage;
    }
  }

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
  pool_id: z.string().min(1).max(80).optional(),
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

function extractModelReasoning(item: Record<string, unknown>): {
  mandatory: boolean;
  supported_efforts?: string[] | null;
  default_effort: string | null;
  default_enabled: boolean | null;
} | null {
  const r = item.reasoning;
  if (!r || typeof r !== "object") return null;
  const obj = r as Record<string, unknown>;
  const supportedEfforts = Array.isArray(obj.supported_efforts)
    ? obj.supported_efforts.map((e) => String(e).trim()).filter(Boolean)
    : obj.supported_efforts === null
      ? null
      : undefined;
  return {
    mandatory: Boolean(obj.mandatory),
    supported_efforts: supportedEfforts,
    default_effort: typeof obj.default_effort === "string" ? obj.default_effort : null,
    default_enabled:
      typeof obj.default_enabled === "boolean" ? obj.default_enabled : null,
  };
}

// Fetch available models (and optional billing/balance) from an OpenAI-compatible router.
// API keys are used strictly in-memory for the outbound request and NEVER logged or echoed.
collabRouter.post("/models", async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const parsed = ModelsRequestSchema.safeParse(body ?? {});
  if (!parsed.success) {
    return c.json({ error: "Invalid models request", details: parsed.error.flatten() }, 400);
  }
  const appSettings = await loadAppSettingsFromDb(c.env.DB);
  const poolId = (parsed.data.pool_id ?? "").trim().toLowerCase();
  const matchedPool = poolId
    ? appSettings.aiPools.find((p) => p.id?.trim().toLowerCase() === poolId)
    : undefined;
  const endpoint =
    (parsed.data.llm_endpoint ?? "").trim() ||
    (matchedPool?.baseUrl ?? "").trim() ||
    appSettings.collabLlmEndpoint;
  const apiKey =
    (parsed.data.llm_api_key ?? "").trim() ||
    (matchedPool?.apiKey ?? "").trim() ||
    appSettings.collabLlmApiKey;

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
        name: typeof item.name === "string" ? item.name.trim() : undefined,
        owned_by: typeof item.owned_by === "string" ? item.owned_by : undefined,
        pricing: extractModelPricing(item),
        reasoning: extractModelReasoning(item),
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
  const nextError =
    input.dispatch_error !== undefined
      ? input.dispatch_error
      : nextDispatch === "in_progress" || nextDispatch === "review" || nextDispatch === "done"
        ? null
        : before.dispatch_error ?? null;
  const mergedMetaObj: CollabMetadata | null =
    input.metadata !== undefined
      ? (input.metadata as CollabMetadata | null)
      : before.metadata
        ? { ...before.metadata }
        : null;
  if (
    (nextDispatch === "review" || nextDispatch === "done" || nextDispatch === "failed") &&
    mergedMetaObj?.live &&
    !mergedMetaObj.live.finished_at
  ) {
    const doneAt = nowIso();
    mergedMetaObj.live = {
      ...mergedMetaObj.live,
      finished_at: doneAt,
      updated_at: doneAt,
      phase: nextDispatch === "failed" ? "执行失败" : "已回复",
    };
  }
  const nextMetadata = mergedMetaObj ? JSON.stringify(mergedMetaObj) : null;
  const nextLinked =
    input.linked_task_id !== undefined ? input.linked_task_id : before.linked_task_id;
  const nextStage = input.stage ?? before.stage;

  await c.env.DB.prepare(
    `UPDATE collab_messages
     SET dispatch_status = ?, dispatch_error = ?, metadata_json = ?, linked_task_id = ?, stage = ?
     WHERE id = ?`
  )
    .bind(nextDispatch, nextError, nextMetadata, nextLinked, nextStage, id)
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

// =========================================================================
// v0.19.0 Unified Cloud AI Auto-Dispatch, Retry, and Inbox Triage Endpoints
// =========================================================================

export interface StoredAiPool {
  id: string;
  name?: string;
  baseUrl?: string;
  apiKey?: string;
}

export interface StoredAiMember {
  id: string;
  label: string;
  role?: string;
  aliases?: string[];
  enabled?: boolean;
  runtime?: "local" | "cloud";
  transport?: "mcp_stdio" | "mcp_remote" | "openai_api" | "bot_webhook";
  autoReply?: boolean;
  poolId?: string;
  modelId?: string;
  reasoningEffort?: string;
  customLabel?: boolean;
  endpoint?: string;
  apiKey?: string;
  webhookUrl?: string;
  webhookSecret?: string;
}

export interface StoredAppSettings {
  aiMembers: StoredAiMember[];
  aiPools: StoredAiPool[];
  triageModelMemberId: string;
  imIngestMode: "chat_only" | "triage_confirm" | "triage_auto";
  imAutoDispatchMentions: boolean;
  collabLlmEndpoint: string;
  collabLlmApiKey: string;
  collabLlmModel: string;
}

function buildReasoningRequestFields(effort?: string): Record<string, unknown> {
  const clean = (effort ?? "").trim().toLowerCase();
  if (!clean || clean === "default") return {};
  if (clean === "none") {
    return { reasoning: { effort: "none", enabled: false } };
  }
  if (["minimal", "low", "medium", "high", "xhigh", "max"].includes(clean)) {
    return { reasoning: { effort: clean } };
  }
  return {};
}

function resolveMemberOpenAiConfig(
  member: StoredAiMember,
  settings: StoredAppSettings
): { endpoint: string; apiKey: string; model: string; reasoningEffort: string } {
  const poolId = (member.poolId ?? "").trim().toLowerCase();
  const pool = poolId
    ? settings.aiPools.find((p) => p.id?.trim().toLowerCase() === poolId)
    : undefined;
  return {
    endpoint:
      (member.endpoint ?? "").trim() ||
      (pool?.baseUrl ?? "").trim() ||
      settings.collabLlmEndpoint,
    apiKey:
      (member.apiKey ?? "").trim() ||
      (pool?.apiKey ?? "").trim() ||
      settings.collabLlmApiKey,
    model: (member.modelId ?? "").trim() || settings.collabLlmModel,
    reasoningEffort: (member.reasoningEffort ?? "").trim(),
  };
}

export async function loadAppSettingsFromDb(
  db: Env["DB"]
): Promise<StoredAppSettings> {
  const defaults: StoredAppSettings = {
    aiMembers: [],
    aiPools: [],
    triageModelMemberId: "",
    imIngestMode: "triage_confirm",
    imAutoDispatchMentions: true,
    collabLlmEndpoint: "",
    collabLlmApiKey: "",
    collabLlmModel: "",
  };
  try {
    const row = (await db
      .prepare(`SELECT value_json FROM user_settings WHERE key = 'default'`)
      .first()) as { value_json?: string } | null;
    if (!row?.value_json) return defaults;
    const parsed = JSON.parse(String(row.value_json)) as Record<string, unknown>;
    return {
      aiMembers: Array.isArray(parsed.aiMembers)
        ? (parsed.aiMembers as StoredAiMember[])
        : [],
      aiPools: Array.isArray(parsed.aiPools)
        ? (parsed.aiPools as StoredAiPool[])
        : [],
      triageModelMemberId:
        typeof parsed.triageModelMemberId === "string"
          ? parsed.triageModelMemberId.trim()
          : "",
      imIngestMode:
        parsed.imIngestMode === "chat_only" ||
        parsed.imIngestMode === "triage_confirm" ||
        parsed.imIngestMode === "triage_auto"
          ? parsed.imIngestMode
          : "triage_confirm",
      imAutoDispatchMentions:
        typeof parsed.imAutoDispatchMentions === "boolean"
          ? parsed.imAutoDispatchMentions
          : true,
      collabLlmEndpoint:
        typeof parsed.collabLlmEndpoint === "string"
          ? parsed.collabLlmEndpoint.trim()
          : "",
      collabLlmApiKey:
        typeof parsed.collabLlmApiKey === "string"
          ? parsed.collabLlmApiKey.trim()
          : "",
      collabLlmModel:
        typeof parsed.collabLlmModel === "string"
          ? parsed.collabLlmModel.trim()
          : "",
    };
  } catch {
    return defaults;
  }
}

function matchMentionToMember(
  mention: string,
  members: StoredAiMember[]
): StoredAiMember | null {
  const lower = mention.trim().replace(/^@+/, "").toLowerCase();
  if (!lower) return null;
  for (const m of members) {
    if (m.enabled === false) continue;
    if (m.id?.toLowerCase() === lower) return m;
    if (Array.isArray(m.aliases) && m.aliases.some((a) => a.toLowerCase() === lower)) {
      return m;
    }
  }
  return null;
}

export async function dispatchMentionsForMessage(
  db: Env["DB"],
  message: CollabMessage
): Promise<{
  dispatched: number;
  updatedMessage: CollabMessage | null;
  results: Array<{ member_id: string; status: string; error?: string }>;
}> {
  const settings = await loadAppSettingsFromDb(db);
  const results: Array<{ member_id: string; status: string; error?: string }> = [];
  if (!message.mentions || message.mentions.length === 0) {
    return { dispatched: 0, updatedMessage: null, results };
  }

  const senderLower = (message.sender || "").trim().toLowerCase();
  const matched = new Map<string, StoredAiMember>();
  for (const mention of message.mentions) {
    const member = matchMentionToMember(mention, settings.aiMembers);
    if (!member) continue;
    // Never dispatch a mention back to the sender itself (prevents self-webhook loops)
    const isSelf =
      member.id.trim().toLowerCase() === senderLower ||
      member.label.trim().toLowerCase() === senderLower ||
      (member.aliases ?? []).some((a) => a.trim().toLowerCase() === senderLower);
    if (isSelf) continue;
    matched.set(member.id.toLowerCase(), member);
  }
  if (matched.size === 0) {
    return { dispatched: 0, updatedMessage: null, results };
  }

  const meta: CollabMetadata = {
    ...(message.metadata ?? {}),
    dispatch: { ...(message.metadata?.dispatch ?? {}) },
  };
  let nextStatus: CollabMessage["dispatch_status"] = message.dispatch_status;
  let lastError: string | null = null;
  let anyActive = false;
  let anyFailed = false;
  let anyReplied = false;

  for (const member of matched.values()) {
    const now = nowIso();
    if (member.transport === "bot_webhook") {
      const webhookUrl = (member.webhookUrl ?? "").trim();
      if (!webhookUrl) {
        meta.dispatch![member.id] = {
          status: "failed",
          error: "尚未配置 Bot Webhook URL",
          updated_at: now,
        };
        lastError = `${member.label}：尚未配置 Bot Webhook URL`;
        anyFailed = true;
        results.push({ member_id: member.id, status: "failed", error: lastError });
        continue;
      }

      const headers: Record<string, string> = {
        "Content-Type": "application/json",
      };
      const secret = (member.webhookSecret ?? "").trim();
      if (secret) {
        headers.Authorization = `Bearer ${secret}`;
        headers["X-Webhook-Secret"] = secret;
      }

      try {
        const res = await fetch(webhookUrl, {
          method: "POST",
          headers,
          body: JSON.stringify({
            event: "collab.mention",
            message_id: message.id,
            thread_id: message.thread_id,
            sender: message.sender,
            mentions: message.mentions,
            content: message.content,
            created_at: message.created_at,
          }),
        });
        if (res.ok) {
          meta.dispatch![member.id] = { status: "in_progress", updated_at: now };
          meta.live = {
            actor: member.id,
            started_at: now,
            updated_at: now,
            phase: "已接单，思考中",
            events: [
              ...(meta.live?.events ?? []),
              {
                ts: now,
                kind: "status" as const,
                text: `${member.label} Webhook 已触达，等待回写`,
              },
            ].slice(-40),
          };
          anyActive = true;
          results.push({ member_id: member.id, status: "in_progress" });
        } else {
          const text = await res.text().catch(() => "");
          const errMsg = `HTTP ${res.status}${text ? `: ${text.slice(0, 140)}` : ""}`;
          meta.dispatch![member.id] = {
            status: "failed",
            error: errMsg,
            updated_at: now,
          };
          lastError = `${member.label}：${errMsg}`;
          anyFailed = true;
          results.push({ member_id: member.id, status: "failed", error: errMsg });
        }
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : String(err);
        meta.dispatch![member.id] = {
          status: "failed",
          error: errMsg,
          updated_at: now,
        };
        lastError = `${member.label}：${errMsg}`;
        anyFailed = true;
        results.push({ member_id: member.id, status: "failed", error: errMsg });
      }
    } else if (member.transport === "openai_api") {
      const { endpoint, apiKey, model, reasoningEffort } = resolveMemberOpenAiConfig(
        member,
        settings
      );
      if (!endpoint || !apiKey || !model) {
        const errMsg = "尚未配置模型 API Base URL / Key / Model";
        meta.dispatch![member.id] = {
          status: "failed",
          error: errMsg,
          updated_at: now,
        };
        lastError = `${member.label}：${errMsg}`;
        anyFailed = true;
        results.push({ member_id: member.id, status: "failed", error: errMsg });
        continue;
      }

      try {
        const res = await fetch(resolveChatCompletionsUrl(endpoint), {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${apiKey}`,
          },
          body: JSON.stringify({
            model,
            messages: [
              {
                role: "system",
                content: `你是 ${member.label}（${member.role || "云端 AI 协作助手"}），正在参与 Project Desk 协作讨论频道 #${message.thread_id}。请用简明、直接、可执行的中文回复。`,
              },
              {
                role: "user",
                content: message.content,
              },
            ],
            temperature: 0.3,
            ...buildReasoningRequestFields(reasoningEffort),
          }),
        });
        const text = await res.text();
        if (!res.ok) {
          const errMsg = `HTTP ${res.status}: ${text.slice(0, 140)}`;
          meta.dispatch![member.id] = {
            status: "failed",
            error: errMsg,
            updated_at: now,
          };
          lastError = `${member.label}：${errMsg}`;
          anyFailed = true;
          results.push({ member_id: member.id, status: "failed", error: errMsg });
          continue;
        }
        const data = JSON.parse(text) as {
          choices?: Array<{ message?: { content?: string } }>;
        };
        const replyText = data.choices?.[0]?.message?.content?.trim();
        if (!replyText) {
          const errMsg = "模型返回了空内容";
          meta.dispatch![member.id] = {
            status: "failed",
            error: errMsg,
            updated_at: now,
          };
          lastError = `${member.label}：${errMsg}`;
          anyFailed = true;
          results.push({ member_id: member.id, status: "failed", error: errMsg });
          continue;
        }
        const replyId = newId();
        const replyNow = nowIso();
        await db
          .prepare(
            `INSERT INTO collab_messages (
               id, thread_id, sender, source, device_name, mentions_json, stage, dispatch_status, dispatch_error, reply_to_id, metadata_json, content, verdict_json, linked_task_id, created_at
             ) VALUES (?, ?, ?, 'api', ?, '[]', 'review', 'none', NULL, ?, NULL, ?, NULL, NULL, ?)`
          )
          .bind(
            replyId,
            message.thread_id,
            member.id,
            member.label || model,
            message.id,
            replyText.slice(0, 16000),
            replyNow
          )
          .run();
        meta.dispatch![member.id] = { status: "review", updated_at: replyNow };
        anyReplied = true;
        results.push({ member_id: member.id, status: "review" });
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : String(err);
        meta.dispatch![member.id] = {
          status: "failed",
          error: errMsg,
          updated_at: now,
        };
        lastError = `${member.label}：${errMsg}`;
        anyFailed = true;
        results.push({ member_id: member.id, status: "failed", error: errMsg });
      }
    } else {
      meta.dispatch![member.id] = { status: "pending", updated_at: now };
      results.push({ member_id: member.id, status: "pending" });
    }
  }

  if (anyFailed && !anyActive && !anyReplied) {
    nextStatus = "failed";
  } else if (anyReplied && !anyActive) {
    nextStatus = "review";
  } else if (anyActive) {
    nextStatus = "in_progress";
  } else {
    nextStatus = "pending";
  }

  await db
    .prepare(
      `UPDATE collab_messages
       SET dispatch_status = ?, dispatch_error = ?, metadata_json = ?
       WHERE id = ?`
    )
    .bind(nextStatus, lastError, JSON.stringify(meta), message.id)
    .run();

  const updatedRow = await db
    .prepare(`SELECT * FROM collab_messages WHERE id = ?`)
    .bind(message.id)
    .first();
  const updatedMessage = updatedRow
    ? mapCollabRow(updatedRow as Record<string, unknown>)
    : null;

  return { dispatched: results.length, updatedMessage, results };
}

collabRouter.post("/:id/retry", async (c) => {
  const id = c.req.param("id");
  const row = await c.env.DB.prepare(`SELECT * FROM collab_messages WHERE id = ?`)
    .bind(id)
    .first();
  if (!row) {
    return c.json({ error: "Message not found" }, 404);
  }
  const message = mapCollabRow(row as Record<string, unknown>);
  const dispatchRes = await dispatchMentionsForMessage(c.env.DB, message);
  return c.json({
    ok: true,
    message: dispatchRes.updatedMessage ?? message,
    results: dispatchRes.results,
  });
});

function resolveTriageLlm(settings: StoredAppSettings): {
  endpoint: string;
  apiKey: string;
  model: string;
  reasoningEffort: string;
} | null {
  const targetId = settings.triageModelMemberId.trim().toLowerCase();
  if (targetId) {
    const member = settings.aiMembers.find(
      (m) => m.id?.toLowerCase() === targetId && m.transport === "openai_api"
    );
    if (member) {
      const cfg = resolveMemberOpenAiConfig(member, settings);
      if (cfg.endpoint && cfg.apiKey && cfg.model) return cfg;
    }
    if (settings.collabLlmEndpoint && settings.collabLlmApiKey) {
      return {
        endpoint: settings.collabLlmEndpoint,
        apiKey: settings.collabLlmApiKey,
        model: settings.triageModelMemberId.trim(),
        reasoningEffort: "",
      };
    }
  }
  if (
    settings.collabLlmEndpoint &&
    settings.collabLlmApiKey &&
    settings.collabLlmModel
  ) {
    return {
      endpoint: settings.collabLlmEndpoint,
      apiKey: settings.collabLlmApiKey,
      model: settings.collabLlmModel,
      reasoningEffort: "",
    };
  }
  return null;
}

export async function runTriageForMessage(
  db: Env["DB"],
  message: CollabMessage,
  autoConfirm = false
): Promise<{ actions: CollabTriageAction[]; updatedMessage: CollabMessage | null; error?: string }> {
  const rawContent = (message.content || "").trim();
  // Deterministic standardized result for empty merged-chat zip messages
  if (
    /\[合并转发:\s*[^\]\n]+（含\s*0\s*个文件）\]/.test(rawContent) ||
    /^\[文件:\s*聊天记录_[^\]]+\.zip\]$/.test(rawContent)
  ) {
    const standardAction: CollabTriageAction = {
      id: crypto.randomUUID(),
      action: "chat_only",
      title: "空压缩包（无可拆解内容）",
      summary: "",
      reason: "附件为空，请重新转发",
      status: "pending",
    };
    const nextMeta: Record<string, unknown> = {
      ...(message.metadata ?? {}),
      triage: [standardAction],
    };
    await db
      .prepare(`UPDATE collab_messages SET metadata_json = ? WHERE id = ?`)
      .bind(JSON.stringify(nextMeta), message.id)
      .run();
    return {
      actions: [standardAction],
      updatedMessage: { ...message, metadata: nextMeta as any },
    };
  }

  const settings = await loadAppSettingsFromDb(db);
  const llm = resolveTriageLlm(settings);
  if (!llm) {
    return { actions: [], updatedMessage: null, error: "尚未配置默认在线评审模型" };
  }

  const [{ results: groupRows }, { results: projectRows }] = await Promise.all([
    db.prepare(`SELECT id, name FROM project_groups WHERE archived = 0`).all(),
    db.prepare(`SELECT id, group_id, name FROM projects`).all(),
  ]);

  const groupsText = (groupRows ?? [])
    .map((g: any) => `- ${g.id}: ${g.name}`)
    .join("\n");
  const projectsText = (projectRows ?? [])
    .map((p: any) => `- ${p.id} (group=${p.group_id}): ${p.name}`)
    .join("\n");
  const membersText = settings.aiMembers
    .filter((m) => m.enabled !== false)
    .map((m) => `- ${m.id}: ${m.label} (${m.role || "AI"})`)
    .join("\n");

  const systemPrompt = `你是 Project Desk 的在线分诊评审模型。请判断消息是否需要拆解为结构化动作，只输出严格 JSON：
{"actions":[{"action":"create_task|dispatch_ai|save_memory|chat_only","title":"简短规范标题（<=16字）","project_id":null,"group_id":null,"priority":"p2","due_at":null,"target_ai":"","summary":"摘要或记忆内容","reason":"一句话判断理由"}]}
注意：
1. title 必须简短统一（不超过16个字），不要冗余复述。
2. 如果无法确定归属部门，group_id 必须为 null（不要默认塞进某个部门）。
可用部门：
${groupsText || "无"}
可用项目：
${projectsText || "无"}
可用 AI 成员：
${membersText || "无"}`;

  let actions: CollabTriageAction[] = [];
  try {
    const res = await fetch(resolveChatCompletionsUrl(llm.endpoint), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${llm.apiKey}`,
      },
      body: JSON.stringify({
        model: llm.model,
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: message.content },
        ],
        temperature: 0.1,
        ...buildReasoningRequestFields(llm.reasoningEffort),
      }),
    });
    const text = await res.text();
    if (!res.ok) {
      return { actions: [], updatedMessage: null, error: `HTTP ${res.status}: ${text.slice(0, 160)}` };
    }
    const data = JSON.parse(text) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const raw = data.choices?.[0]?.message?.content?.trim() ?? "";
    const jsonMatch = raw.match(/\{[\s\S]*\}/);
    const parsed = JSON.parse(jsonMatch ? jsonMatch[0] : raw) as {
      actions?: CollabTriageAction[];
    };
    if (Array.isArray(parsed.actions)) {
      actions = parsed.actions.slice(0, 5).map((a) => ({
        ...a,
        id: newId(),
        status: "pending" as const,
      }));
    }
  } catch (err) {
    return {
      actions: [],
      updatedMessage: null,
      error: err instanceof Error ? err.message : String(err),
    };
  }

  const nextMeta: CollabMetadata = {
    ...(message.metadata ?? {}),
    triage: actions,
  };
  await db
    .prepare(`UPDATE collab_messages SET metadata_json = ? WHERE id = ?`)
    .bind(JSON.stringify(nextMeta), message.id)
    .run();

  if (autoConfirm) {
    for (const action of actions) {
      if (action.id && action.action !== "chat_only") {
        await executeTriageAction(db, message.id, action.id, "triage-auto");
      }
    }
  }

  const updatedRow = await db
    .prepare(`SELECT * FROM collab_messages WHERE id = ?`)
    .bind(message.id)
    .first();
  return {
    actions,
    updatedMessage: updatedRow
      ? mapCollabRow(updatedRow as Record<string, unknown>)
      : null,
  };
}

async function executeTriageAction(
  db: Env["DB"],
  messageId: string,
  actionId: string,
  actor: string
): Promise<{ message: CollabMessage | null; error?: string }> {
  const row = await db
    .prepare(`SELECT * FROM collab_messages WHERE id = ?`)
    .bind(messageId)
    .first();
  if (!row) return { message: null, error: "Message not found" };
  const msg = mapCollabRow(row as Record<string, unknown>);
  const meta: CollabMetadata = { ...(msg.metadata ?? {}) };
  const list = [...(meta.triage ?? [])];
  const idx = list.findIndex((a) => a.id === actionId);
  if (idx === -1) return { message: null, error: "Triage action not found" };

  const target = { ...list[idx] };
  const now = nowIso();
  if (target.action === "create_task") {
    const groupId = target.group_id
      ? target.group_id
      : await resolveUnassignedGroupId(db);
    const taskId = newId();
    const title = (target.title || msg.content.slice(0, 60)).slice(0, 160);
    await db
      .prepare(
        `INSERT INTO tasks (
           id, group_id, project_id, title, status, priority, owner_ai,
           next_action, blocker, detail_notes, due_at, remind_at, recurrence_rule,
           subtasks_json, sort_order, completed_at, created_at, updated_at
         ) VALUES (?, ?, ?, ?, 'inbox', ?, NULL, ?, '', ?, ?, NULL, NULL, '[]', 0, NULL, ?, ?)`
      )
      .bind(
        taskId,
        groupId,
        target.project_id ?? null,
        title,
        target.priority ?? "p2",
        target.summary ?? "",
        msg.content,
        target.due_at ?? null,
        now,
        now
      )
      .run();
    target.status = "confirmed";
    target.created_entity_id = taskId;
  } else if (target.action === "save_memory") {
    const memId = newId();
    await db
      .prepare(
        `INSERT INTO memories (
           id, scope, group_id, project_id, category, title, content, tags_json, source_actor, created_at, updated_at
         ) VALUES (?, ?, ?, ?, 'context', ?, ?, '[]', ?, ?, ?)`
      )
      .bind(
        memId,
        target.project_id ? "project" : target.group_id ? "group" : "global",
        target.group_id ?? null,
        target.project_id ?? null,
        (target.title || msg.content.slice(0, 48)).slice(0, 160),
        (target.summary || msg.content).slice(0, 8000),
        actor,
        now,
        now
      )
      .run();
    target.status = "confirmed";
    target.created_entity_id = memId;
  } else if (target.action === "dispatch_ai" && target.target_ai) {
    const dispatchMsgId = newId();
    const content = `@${target.target_ai} ${target.summary || msg.content}`;
    await db
      .prepare(
        `INSERT INTO collab_messages (
           id, thread_id, sender, source, device_name, mentions_json, stage, dispatch_status, dispatch_error, reply_to_id, metadata_json, content, verdict_json, linked_task_id, created_at
         ) VALUES (?, ?, ?, 'web', 'Triage Router', ?, 'action', 'pending', NULL, ?, NULL, ?, NULL, NULL, ?)`
      )
      .bind(
        dispatchMsgId,
        msg.thread_id,
        actor,
        JSON.stringify([target.target_ai.toLowerCase()]),
        msg.id,
        content.slice(0, 8000),
        now
      )
      .run();
    const createdRow = await db
      .prepare(`SELECT * FROM collab_messages WHERE id = ?`)
      .bind(dispatchMsgId)
      .first();
    if (createdRow) {
      await dispatchMentionsForMessage(
        db,
        mapCollabRow(createdRow as Record<string, unknown>)
      );
    }
    target.status = "confirmed";
    target.created_entity_id = dispatchMsgId;
  } else {
    target.status = "confirmed";
  }

  list[idx] = target;
  meta.triage = list;
  await db
    .prepare(`UPDATE collab_messages SET metadata_json = ? WHERE id = ?`)
    .bind(JSON.stringify(meta), messageId)
    .run();

  const updatedRow = await db
    .prepare(`SELECT * FROM collab_messages WHERE id = ?`)
    .bind(messageId)
    .first();
  return {
    message: updatedRow
      ? mapCollabRow(updatedRow as Record<string, unknown>)
      : null,
  };
}

collabRouter.post("/:id/triage", async (c) => {
  const id = c.req.param("id");
  const row = await c.env.DB.prepare(`SELECT * FROM collab_messages WHERE id = ?`)
    .bind(id)
    .first();
  if (!row) return c.json({ error: "Message not found" }, 404);
  const message = mapCollabRow(row as Record<string, unknown>);
  const result = await runTriageForMessage(c.env.DB, message, false);
  if (result.error) {
    return c.json({ error: result.error }, 400);
  }
  return c.json({
    ok: true,
    actions: result.actions,
    message: result.updatedMessage ?? message,
  });
});

collabRouter.post("/:id/triage/confirm", async (c) => {
  const id = c.req.param("id");
  const body = (await c.req.json().catch(() => ({}))) as {
    action_id?: string;
    actor?: string;
  };
  if (!body.action_id) {
    return c.json({ error: "action_id is required" }, 400);
  }
  const result = await executeTriageAction(
    c.env.DB,
    id,
    body.action_id,
    body.actor ?? "human"
  );
  if (result.error) return c.json({ error: result.error }, 404);
  return c.json({ ok: true, message: result.message });
});

collabRouter.post("/:id/triage/revert", async (c) => {
  const id = c.req.param("id");
  const body = (await c.req.json().catch(() => ({}))) as { action_id?: string };
  if (!body.action_id) {
    return c.json({ error: "action_id is required" }, 400);
  }
  const row = await c.env.DB.prepare(`SELECT * FROM collab_messages WHERE id = ?`)
    .bind(id)
    .first();
  if (!row) return c.json({ error: "Message not found" }, 404);
  const msg = mapCollabRow(row as Record<string, unknown>);
  const meta: CollabMetadata = { ...(msg.metadata ?? {}) };
  const list = [...(meta.triage ?? [])];
  const idx = list.findIndex((a) => a.id === body.action_id);
  if (idx === -1) return c.json({ error: "Triage action not found" }, 404);
  const target = { ...list[idx] };
  if (target.created_entity_id) {
    if (target.action === "create_task") {
      await c.env.DB.prepare(`DELETE FROM tasks WHERE id = ?`)
        .bind(target.created_entity_id)
        .run();
    } else if (target.action === "save_memory") {
      await c.env.DB.prepare(`DELETE FROM memories WHERE id = ?`)
        .bind(target.created_entity_id)
        .run();
    }
  }
  target.status = "reverted";
  target.created_entity_id = null;
  list[idx] = target;
  meta.triage = list;
  await c.env.DB.prepare(`UPDATE collab_messages SET metadata_json = ? WHERE id = ?`)
    .bind(JSON.stringify(meta), id)
    .run();
  const updatedRow = await c.env.DB.prepare(`SELECT * FROM collab_messages WHERE id = ?`)
    .bind(id)
    .first();
  return c.json({
    ok: true,
    message: updatedRow ? mapCollabRow(updatedRow as Record<string, unknown>) : msg,
  });
});

// =========================================================================
// 15-Second Media-Text Coalescing (图文合批)
// =========================================================================

const MEDIA_PLACEHOLDER_SET = new Set([
  "[图片]",
  "[图片消息]",
  "[视频]",
  "[视频消息]",
  "[语音]",
  "[语音消息]",
  "飞书图片消息",
  "飞书视频消息",
  "飞书语音消息",
]);

export async function tryCoalesceMediaWithText(
  db: Env["DB"],
  source: "feishu" | "wechat",
  text: string,
  mentions: string[]
): Promise<{ coalesced: boolean; message?: CollabMessage }> {
  const cleanText = text.trim();
  if (!cleanText || MEDIA_PLACEHOLDER_SET.has(cleanText)) {
    return { coalesced: false };
  }

  const latest = (await db
    .prepare(
      `SELECT * FROM collab_messages
       WHERE thread_id = 'main' AND source = ?
       ORDER BY created_at DESC LIMIT 1`
    )
    .bind(source)
    .first()) as Record<string, unknown> | null;

  if (!latest) return { coalesced: false };
  const msg = mapCollabRow(latest);
  const ageMs = Date.now() - new Date(msg.created_at).getTime();
  if (!Number.isFinite(ageMs) || ageMs < 0 || ageMs > 15_000) {
    return { coalesced: false };
  }

  const hasAttachments = Boolean(msg.metadata?.attachments?.length);
  const isPlaceholder = MEDIA_PLACEHOLDER_SET.has(msg.content.trim());
  if (!hasAttachments || !isPlaceholder) {
    return { coalesced: false };
  }

  const mergedMentions = Array.from(new Set([...(msg.mentions ?? []), ...mentions]));
  const nextStatus =
    mergedMentions.length > 0 && msg.dispatch_status === "none"
      ? "pending"
      : msg.dispatch_status;

  await db
    .prepare(
      `UPDATE collab_messages
       SET content = ?, mentions_json = ?, dispatch_status = ?
       WHERE id = ?`
    )
    .bind(
      cleanText.slice(0, 8000),
      JSON.stringify(mergedMentions),
      nextStatus,
      msg.id
    )
    .run();

  const updatedRow = await db
    .prepare(`SELECT * FROM collab_messages WHERE id = ?`)
    .bind(msg.id)
    .first();
  if (!updatedRow) return { coalesced: false };
  return {
    coalesced: true,
    message: mapCollabRow(updatedRow as Record<string, unknown>),
  };
}

// =========================================================================
// v0.20.1 SSE Streaming Chat Endpoint (OpenAI-compatible stream: true)
// =========================================================================

function formatSseEvent(event: string, data: unknown): string {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

collabRouter.post("/stream", async (c) => {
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
  const initialStatus =
    input.dispatch_status ?? (mentions.length > 0 ? "pending" : "none");

  await c.env.DB.prepare(
    `INSERT INTO collab_messages (
       id, thread_id, sender, source, device_name, mentions_json, stage, dispatch_status, dispatch_error, reply_to_id, metadata_json, content, verdict_json, linked_task_id, created_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(
      id,
      input.thread_id,
      input.sender,
      input.source ?? "web",
      input.device_name ?? null,
      JSON.stringify(mentions),
      input.stage,
      initialStatus,
      input.dispatch_error ?? null,
      input.reply_to_id ?? null,
      input.metadata ? JSON.stringify(input.metadata) : null,
      input.content,
      input.verdict ? JSON.stringify(input.verdict) : null,
      input.linked_task_id ?? null,
      now
    )
    .run();

  const row = await c.env.DB.prepare(`SELECT * FROM collab_messages WHERE id = ?`)
    .bind(id)
    .first();
  const baseMessage = mapCollabRow(row as Record<string, unknown>);

  await writeDualLog(c.env.DB, {
    entityType: "collab",
    entityId: id,
    actor,
    action: "collab.post",
    summary: `协作讨论 [${input.thread_id}] ${input.sender}：${input.content.slice(0, 60)}`,
    before: null,
    after: baseMessage,
    context: input.context ?? null,
  });

  const settings = await loadAppSettingsFromDb(c.env.DB);
  const streamMember = mentions
    .map((m) => matchMentionToMember(m, settings.aiMembers))
    .find((m) => m && m.transport === "openai_api");

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const send = (event: string, data: unknown) => {
        controller.enqueue(encoder.encode(formatSseEvent(event, data)));
      };

      try {
        if (!streamMember) {
          let current = baseMessage;
          if (mentions.length > 0 && input.skip_dispatch !== true) {
            const disp = await dispatchMentionsForMessage(c.env.DB, baseMessage);
            if (disp.updatedMessage) current = disp.updatedMessage;
          }
          send("message", { message: current });
          send("done", { ok: true });
          controller.close();
          return;
        }

        const { endpoint, apiKey, model, reasoningEffort } = resolveMemberOpenAiConfig(
          streamMember,
          settings
        );

        if (!endpoint || !apiKey || !model) {
          const errMsg = "尚未配置模型 API Base URL / Key / Model";
          await c.env.DB.prepare(
            `UPDATE collab_messages SET dispatch_status = 'failed', dispatch_error = ? WHERE id = ?`
          )
            .bind(errMsg, id)
            .run();
          send("error", { message_id: id, error: errMsg });
          send("done", { ok: false });
          controller.close();
          return;
        }

        const startedAt = nowIso();
        const events: Array<{
          ts: string;
          kind: "status" | "tool" | "text" | "error";
          text: string;
        }> = [
          { ts: startedAt, kind: "status", text: `已连接 ${streamMember.label}，等待首字响应…` },
        ];
        const initMeta: CollabMetadata = {
          ...(baseMessage.metadata ?? {}),
          live: {
            actor: streamMember.id,
            started_at: startedAt,
            updated_at: startedAt,
            phase: "连接模型中",
            events,
            partial_text: "",
          },
        };
        await c.env.DB.prepare(
          `UPDATE collab_messages SET dispatch_status = 'in_progress', metadata_json = ? WHERE id = ?`
        )
          .bind(JSON.stringify(initMeta), id)
          .run();

        const liveRow = await c.env.DB.prepare(
          `SELECT * FROM collab_messages WHERE id = ?`
        )
          .bind(id)
          .first();
        send("message", {
          message: liveRow ? mapCollabRow(liveRow as Record<string, unknown>) : baseMessage,
        });
        send("progress", { message_id: id, event: events[0], phase: "连接模型中" });

        const upstream = await fetch(resolveChatCompletionsUrl(endpoint), {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${apiKey}`,
          },
          body: JSON.stringify({
            model,
            stream: true,
            messages: [
              {
                role: "system",
                content: `你是 ${streamMember.label}（${streamMember.role || "云端 AI 协作助手"}），正在参与 Project Desk 协作讨论频道 #${input.thread_id}。请用简明、直接、可执行的中文回复。`,
              },
              { role: "user", content: input.content },
            ],
            temperature: 0.3,
            ...buildReasoningRequestFields(reasoningEffort),
          }),
        });

        if (!upstream.ok || !upstream.body) {
          const text = await upstream.text().catch(() => "");
          const errMsg = `HTTP ${upstream.status}${text ? `: ${text.slice(0, 140)}` : ""}`;
          const errEvt = { ts: nowIso(), kind: "error" as const, text: errMsg };
          events.push(errEvt);
          const failMeta: CollabMetadata = {
            ...initMeta,
            live: {
              actor: streamMember.id,
              started_at: startedAt,
              updated_at: errEvt.ts,
              finished_at: errEvt.ts,
              phase: "执行失败",
              events: events.slice(-40),
            },
          };
          await c.env.DB.prepare(
            `UPDATE collab_messages SET dispatch_status = 'failed', dispatch_error = ?, metadata_json = ? WHERE id = ?`
          )
            .bind(errMsg, JSON.stringify(failMeta), id)
            .run();
          send("error", { message_id: id, error: errMsg });
          send("done", { ok: false });
          controller.close();
          return;
        }

        const reader = upstream.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        let fullText = "";
        let firstTokenLogged = false;
        let reasoningLogged = false;

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split(/\r?\n/);
          buffer = lines.pop() ?? "";

          for (const rawLine of lines) {
            const line = rawLine.trim();
            if (!line.startsWith("data:")) continue;
            const payload = line.slice(5).trim();
            if (!payload || payload === "[DONE]") continue;
            try {
              const json = JSON.parse(payload) as {
                choices?: Array<{
                  delta?: { content?: string; reasoning_content?: string };
                }>;
              };
              const delta = json.choices?.[0]?.delta;
              if (delta?.reasoning_content && !reasoningLogged) {
                reasoningLogged = true;
                const ev = {
                  ts: nowIso(),
                  kind: "status" as const,
                  text: "正在思考推理…",
                };
                events.push(ev);
                send("progress", { message_id: id, event: ev, phase: "思考中" });
              }
              if (typeof delta?.content === "string" && delta.content.length > 0) {
                if (!firstTokenLogged) {
                  firstTokenLogged = true;
                  const ev = {
                    ts: nowIso(),
                    kind: "text" as const,
                    text: "开始流式输出回复…",
                  };
                  events.push(ev);
                  send("progress", { message_id: id, event: ev, phase: "输出中" });
                }
                fullText += delta.content;
                send("delta", { message_id: id, text: delta.content });
              }
            } catch {
              // ignore malformed SSE chunk
            }
          }
        }

        const replyText = fullText.trim();
        if (!replyText) {
          throw new Error("模型流式返回了空内容");
        }

        const finishedAt = nowIso();
        const replyId = newId();
        await c.env.DB.prepare(
          `INSERT INTO collab_messages (
             id, thread_id, sender, source, device_name, mentions_json, stage, dispatch_status, dispatch_error, reply_to_id, metadata_json, content, verdict_json, linked_task_id, created_at
           ) VALUES (?, ?, ?, 'api', ?, '[]', 'review', 'none', NULL, ?, NULL, ?, NULL, NULL, ?)`
        )
          .bind(
            replyId,
            input.thread_id,
            streamMember.id,
            streamMember.label || model,
            id,
            replyText.slice(0, 16000),
            finishedAt
          )
          .run();

        events.push({
          ts: finishedAt,
          kind: "status",
          text: `已完成输出（${replyText.length} 字）`,
        });
        const doneMeta: CollabMetadata = {
          ...initMeta,
          live: {
            actor: streamMember.id,
            started_at: startedAt,
            updated_at: finishedAt,
            finished_at: finishedAt,
            phase: "已完成",
            events: events.slice(-40),
          },
        };
        await c.env.DB.prepare(
          `UPDATE collab_messages SET dispatch_status = 'review', dispatch_error = NULL, metadata_json = ? WHERE id = ?`
        )
          .bind(JSON.stringify(doneMeta), id)
          .run();

        const [finalMsgRow, replyRow] = await Promise.all([
          c.env.DB.prepare(`SELECT * FROM collab_messages WHERE id = ?`).bind(id).first(),
          c.env.DB.prepare(`SELECT * FROM collab_messages WHERE id = ?`).bind(replyId).first(),
        ]);

        send("complete", {
          message: finalMsgRow ? mapCollabRow(finalMsgRow as Record<string, unknown>) : baseMessage,
          reply: replyRow ? mapCollabRow(replyRow as Record<string, unknown>) : null,
        });
        send("done", { ok: true });
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : String(err);
        await c.env.DB.prepare(
          `UPDATE collab_messages SET dispatch_status = 'failed', dispatch_error = ? WHERE id = ?`
        )
          .bind(errMsg.slice(0, 300), id)
          .run();
        send("error", { message_id: id, error: errMsg });
        send("done", { ok: false });
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  });
});

// =========================================================================
// v0.24.0 Real Online Ping (Members, Router Pools & IM Channels)
// =========================================================================

type PingStatus = "online" | "offline" | "unconfigured";

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs = 3000
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

collabRouter.post("/ping", async (c) => {
  interface PingDetail {
    configured: boolean;
    status: PingStatus;
    latency_ms?: number;
    reason: string;
  }

  const db = c.env.DB;
  const settings = await loadAppSettingsFromDb(db);

  let rawSettings: Record<string, unknown> = {};
  try {
    const row = (await db
      .prepare(`SELECT value_json FROM user_settings WHERE key = 'default'`)
      .first()) as { value_json?: string } | null;
    if (row?.value_json) {
      rawSettings = JSON.parse(String(row.value_json)) as Record<string, unknown>;
    }
  } catch {
    rawSettings = {};
  }

  const pools: Record<string, PingStatus> = {};
  const poolDetails: Record<string, PingDetail> = {};
  await Promise.all(
    settings.aiPools.map(async (pool) => {
      const baseUrl = (pool.baseUrl ?? "").trim();
      const apiKey = (pool.apiKey ?? "").trim();
      if (!baseUrl || !apiKey) {
        pools[pool.id] = "unconfigured";
        poolDetails[pool.id] = {
          configured: false,
          status: "unconfigured",
          reason: "未填写接口地址或 API Key",
        };
        return;
      }
      const t0 = Date.now();
      try {
        const res = await fetchWithTimeout(
          `${resolveApiBaseUrl(baseUrl)}/models`,
          {
            method: "GET",
            headers: {
              Authorization: `Bearer ${apiKey}`,
              Accept: "application/json",
            },
          },
          3000
        );
        const latency_ms = Date.now() - t0;
        pools[pool.id] = res.ok ? "online" : "offline";
        poolDetails[pool.id] = {
          configured: true,
          status: pools[pool.id],
          latency_ms,
          reason: res.ok ? "接口连通" : `HTTP ${res.status}`,
        };
      } catch {
        const latency_ms = Date.now() - t0;
        pools[pool.id] = "offline";
        poolDetails[pool.id] = {
          configured: true,
          status: "offline",
          latency_ms,
          reason: "连接超时或不可达",
        };
      }
    })
  );

  // Check real local-daemon heartbeat within 2 minutes
  let localOnline = false;
  let daemonAgents: string[] = [];
  let daemonHost = "";
  try {
    const hbRow = (await db
      .prepare(`SELECT value_json FROM user_settings WHERE key = 'local_daemon_heartbeat'`)
      .first()) as { value_json?: string | null } | null;
    if (hbRow?.value_json) {
      const hb = JSON.parse(hbRow.value_json) as {
        last_seen?: string;
        agents?: string[];
        host?: string;
      };
      const ageMs = hb.last_seen ? Date.now() - Date.parse(hb.last_seen) : Infinity;
      if (Number.isFinite(ageMs) && ageMs >= 0 && ageMs <= 2 * 60_000) {
        localOnline = true;
        daemonAgents = Array.isArray(hb.agents)
          ? hb.agents.map((a) => String(a).toLowerCase())
          : [];
        daemonHost = typeof hb.host === "string" ? hb.host : "";
      }
    }
  } catch {
    localOnline = false;
  }
  // Fallback: check legacy non-web device heartbeat within 15 minutes
  if (!localOnline) {
    try {
      const devRow = (await db
        .prepare(
          `SELECT MAX(last_active_at) AS last_seen FROM device_preferences WHERE platform != 'web'`
        )
        .first()) as { last_seen?: string | null } | null;
      if (devRow?.last_seen) {
        const ageMs = Date.now() - Date.parse(String(devRow.last_seen));
        localOnline = Number.isFinite(ageMs) && ageMs >= 0 && ageMs <= 15 * 60_000;
      }
    } catch {
      localOnline = false;
    }
  }

  const members: Record<string, PingStatus> = {};
  const memberDetails: Record<string, PingDetail> = {};
  await Promise.all(
    settings.aiMembers.map(async (m) => {
      if (m.transport === "openai_api") {
        if (m.poolId && m.poolId in pools) {
          members[m.id] = pools[m.poolId];
          memberDetails[m.id] = poolDetails[m.poolId];
        } else {
          const cfg = resolveMemberOpenAiConfig(m, settings);
          if (!cfg.endpoint || !cfg.apiKey) {
            members[m.id] = "unconfigured";
            memberDetails[m.id] = {
              configured: false,
              status: "unconfigured",
              reason: "未绑定可用路由池或 API Key",
            };
          } else {
            const t0 = Date.now();
            try {
              const res = await fetchWithTimeout(
                `${resolveApiBaseUrl(cfg.endpoint)}/models`,
                {
                  method: "GET",
                  headers: {
                    Authorization: `Bearer ${cfg.apiKey}`,
                    Accept: "application/json",
                  },
                },
                3000
              );
              const latency_ms = Date.now() - t0;
              members[m.id] = res.ok ? "online" : "offline";
              memberDetails[m.id] = {
                configured: true,
                status: members[m.id],
                latency_ms,
                reason: res.ok ? "接口连通" : `HTTP ${res.status}`,
              };
            } catch {
              members[m.id] = "offline";
              memberDetails[m.id] = {
                configured: true,
                status: "offline",
                latency_ms: Date.now() - t0,
                reason: "连接超时或不可达",
              };
            }
          }
        }
      } else if (m.transport === "bot_webhook") {
        const hookUrl = (m.webhookUrl ?? "").trim();
        if (!hookUrl) {
          members[m.id] = "unconfigured";
          memberDetails[m.id] = {
            configured: false,
            status: "unconfigured",
            reason: "未填写 Bot Webhook URL",
          };
        } else {
          const t0 = Date.now();
          try {
            const res = await fetchWithTimeout(
              hookUrl,
              { method: "HEAD" },
              3000
            );
            const latency_ms = Date.now() - t0;
            const ok = res.status < 500;
            members[m.id] = ok ? "online" : "offline";
            memberDetails[m.id] = {
              configured: true,
              status: members[m.id],
              latency_ms,
              reason: ok ? "Webhook 可达" : `HTTP ${res.status}`,
            };
          } catch {
            members[m.id] = "offline";
            memberDetails[m.id] = {
              configured: true,
              status: "offline",
              latency_ms: Date.now() - t0,
              reason: "Webhook 不可达或超时",
            };
          }
        }
      } else if (m.transport === "mcp_remote") {
        members[m.id] = "online";
        memberDetails[m.id] = {
          configured: true,
          status: "online",
          reason: localOnline
            ? "远程 MCP 就绪 · 本地 CLI 在线"
            : "远程 MCP 就绪（本地 CLI 未连接）",
        };
      } else {
        const hasSpecificList = localOnline && daemonAgents.length > 0;
        const memberIdLower = m.id.toLowerCase();
        const isCliDetected = hasSpecificList
          ? daemonAgents.includes(memberIdLower) ||
            (memberIdLower === "gemini" && daemonAgents.includes("gemini-cli"))
          : localOnline;
        members[m.id] = isCliDetected ? "online" : "offline";
        memberDetails[m.id] = {
          configured: true,
          status: members[m.id],
          reason: isCliDetected
            ? daemonHost
              ? `本地 CLI 在线（${daemonHost}）`
              : "本地守护进程在线"
            : hasSpecificList
              ? `守护进程在线，但本机未检测到 ${m.id} CLI`
              : "未检测到本机心跳（电脑离线或未启动守护进程）",
        };
      }
    })
  );

  // Feishu real token probe
  const feishuAppId =
    (typeof rawSettings.feishuAppId === "string" && rawSettings.feishuAppId.trim()) ||
    c.env.FEISHU_APP_ID ||
    "";
  const feishuAppSecret =
    (typeof rawSettings.feishuAppSecret === "string" &&
      rawSettings.feishuAppSecret.trim()) ||
    c.env.FEISHU_APP_SECRET ||
    "";
  let feishuStatus: PingStatus = "unconfigured";
  let feishuDetail: PingDetail = {
    configured: false,
    status: "unconfigured",
    reason: "未配置 App ID / Secret",
  };
  if (feishuAppId && feishuAppSecret) {
    const t0 = Date.now();
    try {
      const res = await fetchWithTimeout(
        "https://open.feishu.cn/open-apis/auth/v3/tenant_access_token/internal",
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            app_id: feishuAppId,
            app_secret: feishuAppSecret,
          }),
        },
        3000
      );
      const latency_ms = Date.now() - t0;
      const data = (await res.json().catch(() => ({}))) as { code?: number };
      const ok = res.ok && data.code === 0;
      feishuStatus = ok ? "online" : "offline";
      feishuDetail = {
        configured: true,
        status: feishuStatus,
        latency_ms,
        reason: ok ? "飞书凭证有效" : "凭证无效或接口异常",
      };
    } catch {
      feishuStatus = "offline";
      feishuDetail = {
        configured: true,
        status: "offline",
        latency_ms: Date.now() - t0,
        reason: "连接超时或网络异常",
      };
    }
  }

  // WeChat ClawBot: check recent relay activity within 24h
  let wechatStatus: PingStatus = "offline";
  let wechatDetail: PingDetail = {
    configured: true,
    status: "offline",
    reason: "24h 内无中继心跳",
  };
  try {
    const wxRow = (await db
      .prepare(
        `SELECT created_at FROM collab_messages WHERE source = 'wechat' ORDER BY created_at DESC LIMIT 1`
      )
      .first()) as { created_at?: string | null } | null;
    if (wxRow?.created_at) {
      const ageMs = Date.now() - Date.parse(String(wxRow.created_at));
      if (Number.isFinite(ageMs) && ageMs >= 0 && ageMs <= 24 * 60 * 60_000) {
        wechatStatus = "online";
        wechatDetail = {
          configured: true,
          status: "online",
          reason: "24h 内有中继活动",
        };
      }
    }
  } catch {
    wechatStatus = "offline";
  }

  return c.json({
    ok: true,
    checked_at: nowIso(),
    members,
    pools,
    channels: {
      feishu: feishuStatus,
      wechat: wechatStatus,
    },
    details: {
      members: memberDetails,
      pools: poolDetails,
      channels: {
        feishu: feishuDetail,
        wechat: wechatDetail,
      },
    },
  });
});

// Local daemon heartbeat (reports detected CLIs so Ping reflects true online status)
collabRouter.post("/heartbeat", async (c) => {
  const db = c.env.DB;
  const body = (await c.req.json().catch(() => ({}))) as {
    agents?: unknown;
    host?: unknown;
    platform?: unknown;
  };
  const agents = Array.isArray(body.agents)
    ? body.agents.map((a) => String(a).trim().toLowerCase()).filter(Boolean)
    : [];
  const host = typeof body.host === "string" ? body.host.trim().slice(0, 80) : "";
  const platform = typeof body.platform === "string" ? body.platform.trim().slice(0, 32) : "";
  const ts = nowIso();
  const valueJson = JSON.stringify({ agents, host, platform, last_seen: ts });
  await db
    .prepare(
      `INSERT INTO user_settings (key, value_json, updated_at)
       VALUES ('local_daemon_heartbeat', ?, ?)
       ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`
    )
    .bind(valueJson, ts)
    .run();
  return c.json({ ok: true, last_seen: ts, agents });
});
