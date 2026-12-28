import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Brain,
  Check,
  CheckCircle2,
  Copy,
  ListPlus,
  MessageSquare,
  RefreshCw,
  Send,
  Sparkles,
  Trash2,
} from "lucide-react";
import type {
  AppSettings,
  CollabDispatchStatus,
  CollabMessage,
  CollabSource,
  CollabStage,
  LlmUsageInfo,
  ProjectGroup,
  ProjectWithDecisions,
} from "../lib/types";
import { resolveActorLabel } from "../lib/types";
import { formatDateTimeInTz } from "../lib/time";
import { RoundedSelect } from "./RoundedSelect";
import type { MemoryCategory, MemoryScope, TaskPriority, TaskStatus } from "@project-desk/shared";

interface CollabViewProps {
  groups: ProjectGroup[];
  projects: ProjectWithDecisions[];
  settings: AppSettings;
  offline: boolean;
  onFetchMessages: (params?: {
    threadId?: string;
    mention?: string;
    source?: string;
  }) => Promise<CollabMessage[]>;
  onPostMessage: (input: {
    thread_id: string;
    sender: string;
    source?: CollabSource;
    device_name?: string | null;
    content: string;
    stage: CollabStage;
  }) => Promise<CollabMessage>;
  onUpdateMessage: (
    id: string,
    patch: { dispatch_status?: CollabDispatchStatus }
  ) => Promise<CollabMessage>;
  onRunReview: (input: {
    thread_id: string;
    content: string;
    llm_endpoint: string;
    llm_api_key: string;
    llm_model: string;
    system_context?: string;
  }) => Promise<{ message: CollabMessage; model?: string; usage?: LlmUsageInfo | null }>;
  onDeleteMessage: (id: string) => Promise<void>;
  onCreateTaskFromMsg: (input: {
    group_id: string;
    project_id?: string | null;
    title: string;
    status?: TaskStatus;
    priority?: TaskPriority;
    owner_ai?: string | null;
    detail_notes?: string;
  }) => Promise<void>;
  onCreateMemoryFromMsg: (input: {
    scope: MemoryScope;
    category: MemoryCategory;
    title: string;
    content: string;
  }) => Promise<void>;
  onOpenSettings: () => void;
  onNotify: (msg: string) => void;
  onDispatchDevin?: (input: {
    prompt: string;
    title?: string;
    thread_id?: string;
  }) => Promise<void>;
  onMessageDevin?: (
    sessionId: string,
    input: { message: string; thread_id?: string }
  ) => Promise<void>;
}

function extractDevinSessionId(content: string): string | null {
  const m1 = /Session ID[：:]\s*([a-zA-Z0-9_-]+)/i.exec(content);
  if (m1?.[1]) return m1[1];
  const m2 = /app\.devin\.ai\/sessions\/([a-zA-Z0-9_-]+)/i.exec(content);
  if (m2?.[1]) return m2[1];
  return null;
}

const STAGE_META: Record<CollabStage, { label: string; badge: string }> = {
  proposal: {
    label: "提出想法",
    badge: "bg-sky-50 text-sky-700 dark:bg-sky-950/60 dark:text-sky-300",
  },
  review: {
    label: "评审意见",
    badge: "bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300",
  },
  action: {
    label: "执行同步",
    badge: "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300",
  },
  note: {
    label: "随手记",
    badge: "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300",
  },
};

const REC_META: Record<string, { label: string; badge: string }> = {
  go: { label: "推荐推进", badge: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300" },
  revise: { label: "需调整", badge: "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300" },
  defer: { label: "暂缓", badge: "bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-300" },
  drop: { label: "建议放弃", badge: "bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300" },
};

function renderContentWithMentions(content: string) {
  const parts = content.split(/(@[a-zA-Z0-9_-]+)/g);
  return parts.map((part, idx) =>
    /^@[a-zA-Z0-9_-]+$/.test(part) ? (
      <span
        key={idx}
        className="mx-0.5 inline-block rounded bg-indigo-50 px-1.5 py-0.2 font-medium text-indigo-700 dark:bg-indigo-950/70 dark:text-indigo-300"
      >
        {part}
      </span>
    ) : (
      <span key={idx}>{part}</span>
    )
  );
}

const SOURCE_META: Record<string, { label: string; badge: string }> = {
  feishu: { label: "飞书", badge: "bg-sky-100 text-sky-700 dark:bg-sky-950 dark:text-sky-300" },
  wechat: { label: "微信", badge: "bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300" },
  mcp: { label: "MCP", badge: "bg-purple-100 text-purple-700 dark:bg-purple-950 dark:text-purple-300" },
  api: { label: "API", badge: "bg-indigo-100 text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300" },
  web: { label: "Web", badge: "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300" },
};

const DISPATCH_OPTIONS = [
  { value: "none", label: "无状态" },
  { value: "pending", label: "待接单" },
  { value: "in_progress", label: "进行中" },
  { value: "review", label: "待验收" },
  { value: "done", label: "已完成" },
];

export function CollabView({
  groups,
  projects,
  settings,
  offline,
  onFetchMessages,
  onPostMessage,
  onUpdateMessage,
  onRunReview,
  onDeleteMessage,
  onCreateTaskFromMsg,
  onCreateMemoryFromMsg,
  onOpenSettings,
  onNotify,
  onDispatchDevin,
  onMessageDevin,
}: CollabViewProps) {
  const [threadId, setThreadId] = useState("main");
  const [mentionFilter, setMentionFilter] = useState("");
  const [sourceFilter, setSourceFilter] = useState<"all" | "ai" | "im">("all");
  const [messages, setMessages] = useState<CollabMessage[]>([]);
  const [loading, setLoading] = useState(false);
  const [draft, setDraft] = useState("");
  const [stage, setStage] = useState<CollabStage>("proposal");
  const [sending, setSending] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const threadOptions = useMemo(
    () => [
      { value: "main", label: "全局讨论" },
      ...projects.map((p) => {
        const g = groups.find((x) => x.id === p.group_id);
        return {
          value: `project:${p.id}`,
          label: g ? `${g.name} / ${p.name}` : p.name,
        };
      }),
    ],
    [groups, projects]
  );

  const mentionOptions = useMemo(
    () => [
      { value: "", label: "全部 @对象" },
      ...settings.actorProfiles.map((p) => ({
        value: p.id,
        label: `@${p.label}`,
      })),
    ],
    [settings.actorProfiles]
  );

  const load = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const list = await onFetchMessages({
        threadId,
        mention: mentionFilter || undefined,
        source: sourceFilter === "all" ? undefined : sourceFilter,
      });
      setMessages(list);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "加载讨论消息失败");
    } finally {
      setLoading(false);
    }
  }, [onFetchMessages, threadId, mentionFilter, sourceFilter]);

  useEffect(() => {
    void load();
  }, [load]);

  const hasLlmConfig = Boolean(
    settings.collabLlmEndpoint.trim() &&
      settings.collabLlmApiKey.trim() &&
      settings.collabLlmModel.trim()
  );

  const handleSend = async () => {
    if (!draft.trim() || offline) return;
    setSending(true);
    setErrorMsg(null);
    try {
      await onPostMessage({
        thread_id: threadId,
        sender: "human",
        source: "web",
        device_name: settings.deviceName,
        content: draft.trim(),
        stage,
      });
      setDraft("");
      await load();
      onNotify("已发送到协作讨论室");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "发送失败");
    } finally {
      setSending(false);
    }
  };

  const [lastReviewUsage, setLastReviewUsage] = useState<{
    model?: string;
    usage?: LlmUsageInfo | null;
  } | null>(null);
  const [dispatchingDevin, setDispatchingDevin] = useState(false);
  const [replyDevinMsgId, setReplyDevinMsgId] = useState<string | null>(null);
  const [devinReplyText, setDevinReplyText] = useState("");
  const [sendingDevinReply, setSendingDevinReply] = useState(false);
  const [replyingMsgId, setReplyingMsgId] = useState<string | null>(null);

  const handleReplyWithAi = async (msg: CollabMessage) => {
    if (!hasLlmConfig || offline) return;
    setReplyingMsgId(msg.id);
    setErrorMsg(null);
    try {
      const activeProject = threadId.startsWith("project:")
        ? projects.find((p) => `project:${p.id}` === threadId)
        : null;
      const reviewRes = await onRunReview({
        thread_id: threadId,
        content: msg.content,
        llm_endpoint: settings.collabLlmEndpoint.trim(),
        llm_api_key: settings.collabLlmApiKey.trim(),
        llm_model: settings.collabLlmModel.trim(),
        system_context: activeProject
          ? `当前项目：${activeProject.name}\n简报：${activeProject.brief}`
          : undefined,
      });
      if (reviewRes && (reviewRes.model || reviewRes.usage)) {
        setLastReviewUsage({ model: reviewRes.model, usage: reviewRes.usage });
      }
      await load();
      onNotify("已完成 AI 回复");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "AI 回复失败");
    } finally {
      setReplyingMsgId(null);
    }
  };

  const formatWaitLabel = (iso: string) => {
    const ms = Date.now() - Date.parse(iso);
    if (!Number.isFinite(ms) || ms < 60_000) return "刚刚";
    const h = Math.floor(ms / 3_600_000);
    if (h < 1) return `等待 ${Math.floor(ms / 60_000)}m`;
    if (h < 24) return `等待 ${h}h`;
    return `等待 ${Math.floor(h / 24)}天`;
  };

  const handleAiReview = async () => {
    if (!draft.trim() || offline) return;
    if (!hasLlmConfig) {
      setErrorMsg("尚未配置在线评审模型：可点击「复制评审提示词」交给外置 AI，或去设置中心填写 OpenAI 兼容接口。");
      return;
    }
    setReviewing(true);
    setErrorMsg(null);
    try {
      // Save user's proposal first, then run reviewer
      const userContent = draft.trim();
      await onPostMessage({
        thread_id: threadId,
        sender: "human",
        content: userContent,
        stage: "proposal",
      });
      const activeProject = threadId.startsWith("project:")
        ? projects.find((p) => `project:${p.id}` === threadId)
        : null;
      const reviewRes = await onRunReview({
        thread_id: threadId,
        content: userContent,
        llm_endpoint: settings.collabLlmEndpoint.trim(),
        llm_api_key: settings.collabLlmApiKey.trim(),
        llm_model: settings.collabLlmModel.trim(),
        system_context: activeProject
          ? `当前项目：${activeProject.name}\n简报：${activeProject.brief}`
          : undefined,
      });
      if (reviewRes && (reviewRes.model || reviewRes.usage)) {
        setLastReviewUsage({ model: reviewRes.model, usage: reviewRes.usage });
      }
      setDraft("");
      await load();
      onNotify("已完成 AI 可行性与价值增量评审");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "评审失败");
    } finally {
      setReviewing(false);
    }
  };

  const copyReviewPrompt = async (key: string, content: string) => {
    const prompt = [
      `请先作为 Daily: Project Desk 的协作评审员评估以下想法（thread: ${threadId}）：`,
      "",
      content,
      "",
      "请按四项输出：",
      "1. 合理性：是否切中真实需求？",
      "2. 可行性：成本、依赖与风险如何？",
      "3. 价值与增量：相比现状提升在哪里？",
      "4. 建议结论（推荐推进 / 需调整 / 暂缓 / 建议放弃）与建议分工（@antigravity / @codex / @gemini / @deepseek）。",
      "如已连接 MCP，可直接调用 desk_post_collab(stage='review', verdict=...) 回写结果。",
    ].join("\n");
    await navigator.clipboard.writeText(prompt);
    setCopiedId(key);
    onNotify("已复制评审提示词");
    setTimeout(() => setCopiedId(null), 1800);
  };

  const handleTurnIntoTask = async (m: CollabMessage) => {
    const activeProject = threadId.startsWith("project:")
      ? projects.find((p) => `project:${p.id}` === threadId)
      : null;
    const targetGroupId = activeProject?.group_id ?? groups[0]?.id;
    if (!targetGroupId) {
      onNotify("请先创建项目组");
      return;
    }
    const title = m.content.split("\n")[0].replace(/^@[a-zA-Z0-9_-]+\s*/, "").slice(0, 60) || "协作转入任务";
    const owner = m.verdict?.suggested_owners[0] ?? m.mentions[0] ?? null;
    await onCreateTaskFromMsg({
      group_id: targetGroupId,
      project_id: activeProject?.id ?? null,
      title,
      status: "todo",
      priority: "p2",
      owner_ai: owner,
      detail_notes: m.content,
    });
  };

  const handleTurnIntoMemory = async (m: CollabMessage) => {
    const title = m.content.split("\n")[0].slice(0, 50) || "协作讨论结论";
    await onCreateMemoryFromMsg({
      scope: "global",
      category: "context",
      title,
      content: m.content,
    });
  };

  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-4">
      {/* Header & filters */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white px-4 py-3 shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center gap-2">
          <MessageSquare className="h-4 w-4 text-sky-500" />
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              @多AI 协作讨论室
            </h2>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              @ 指定 AI 发起讨论或评审，实时同步至 MCP
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex rounded-xl bg-slate-100 p-0.5 text-[11px] dark:bg-slate-800">
            {(
              [
                ["all", "全部"],
                ["ai", "AI 协作"],
                ["im", "飞书 / 微信"],
              ] as const
            ).map(([val, label]) => (
              <button
                key={val}
                type="button"
                onClick={() => setSourceFilter(val)}
                className={`rounded-lg px-2.5 py-1 font-medium transition ${
                  sourceFilter === val
                    ? "bg-white text-slate-900 shadow-sm dark:bg-slate-900 dark:text-slate-100"
                    : "text-slate-500"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          <RoundedSelect
            value={threadId}
            onChange={setThreadId}
            options={threadOptions}
          />
          <RoundedSelect
            value={mentionFilter}
            onChange={setMentionFilter}
            options={mentionOptions}
          />
          <button
            onClick={() => void load()}
            disabled={loading}
            title="刷新讨论"
            className="rounded-xl border border-slate-200 p-2 text-slate-500 hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          </button>
        </div>
      </div>

      {errorMsg && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs text-rose-700 dark:border-rose-900 dark:bg-rose-950/50 dark:text-rose-300">
          <span>{errorMsg}</span>
          {!hasLlmConfig && (
            <button
              onClick={onOpenSettings}
              className="rounded-lg bg-white px-2.5 py-1 text-[11px] font-medium text-rose-700 shadow-sm hover:bg-rose-100 dark:bg-slate-900 dark:text-rose-300"
            >
              去配置评审模型
            </button>
          )}
        </div>
      )}

      {/* Messages feed */}
      <div className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900">
        {messages.map((m) => {
          const st = STAGE_META[m.stage] ?? STAGE_META.note;
          const rec = m.verdict ? REC_META[m.verdict.recommendation] ?? REC_META.revise : null;
          return (
            <article
              key={m.id}
              className="rounded-xl border border-slate-200/80 bg-slate-50/50 p-3.5 text-xs transition hover:border-slate-300 dark:border-slate-800 dark:bg-slate-950/40"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="font-semibold text-slate-900 dark:text-slate-100">
                    {resolveActorLabel(m.sender, settings.actorProfiles)}
                  </span>
                  {(() => {
                    const src = SOURCE_META[m.source] ?? SOURCE_META.web;
                    return (
                      <span className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${src.badge}`}>
                        {m.source === "web" && m.device_name ? m.device_name : src.label}
                      </span>
                    );
                  })()}
                  <span className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${st.badge}`}>
                    {st.label}
                  </span>
                  {rec && (
                    <span className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${rec.badge}`}>
                      {rec.label}
                    </span>
                  )}
                  {(m.mentions.length > 0 || m.linked_task_id || m.dispatch_status !== "none") && !offline && (
                    <RoundedSelect
                      size="xs"
                      value={m.dispatch_status}
                      onChange={async (v) => {
                        const updated = await onUpdateMessage(m.id, {
                          dispatch_status: v as CollabDispatchStatus,
                        });
                        setMessages((prev) =>
                          prev.map((x) => (x.id === m.id ? updated : x))
                        );
                      }}
                      options={DISPATCH_OPTIONS}
                    />
                  )}
                  <span className="font-mono text-[10px] text-slate-400">
                    {formatDateTimeInTz(m.created_at, settings.timeZone, "short")}
                  </span>
                </div>

                <div className="flex items-center gap-1">
                  <button
                    onClick={() => void copyReviewPrompt(m.id, m.content)}
                    title="复制评审提示词"
                    className="inline-flex items-center gap-1 rounded px-2 py-1 text-[10px] text-slate-500 hover:bg-slate-200/70 dark:hover:bg-slate-800"
                  >
                    {copiedId === m.id ? (
                      <Check className="h-3 w-3 text-emerald-500" />
                    ) : (
                      <Copy className="h-3 w-3" />
                    )}
                    评审词
                  </button>
                  {!offline && (
                    <>
                      {extractDevinSessionId(m.content) && onMessageDevin && (
                        <button
                          onClick={() => {
                            if (replyDevinMsgId === m.id) {
                              setReplyDevinMsgId(null);
                            } else {
                              setReplyDevinMsgId(m.id);
                              setDevinReplyText("");
                            }
                          }}
                          title="向该 Devin 会话发送多轮追问"
                          className="inline-flex items-center gap-1 rounded px-2 py-1 text-[10px] text-indigo-600 hover:bg-indigo-50 dark:text-indigo-300 dark:hover:bg-indigo-950"
                        >
                          <MessageSquare className="h-3 w-3" />
                          追问 Devin
                        </button>
                      )}
                      {hasLlmConfig && m.sender !== "ai-reviewer" && (
                        <button
                          disabled={replyingMsgId === m.id}
                          onClick={() => void handleReplyWithAi(m)}
                          title="使用在线多模型路由直接回复/评审"
                          className="inline-flex items-center gap-1 rounded px-2 py-1 text-[10px] text-amber-700 hover:bg-amber-50 disabled:opacity-50 dark:text-amber-300 dark:hover:bg-amber-950"
                        >
                          <Sparkles className="h-3 w-3" />
                          {replyingMsgId === m.id ? "回复中..." : "AI 回复"}
                        </button>
                      )}
                      {(m.dispatch_status === "pending" ||
                        m.dispatch_status === "in_progress") && (
                        <>
                          <span className="rounded bg-amber-50 px-1.5 py-0.5 text-[10px] text-amber-700 dark:bg-amber-950/60 dark:text-amber-300">
                            {formatWaitLabel(m.created_at)}
                          </span>
                          <button
                            onClick={async () => {
                              await onUpdateMessage(m.id, { dispatch_status: "done" });
                              await load();
                              onNotify("已标记解决");
                            }}
                            title="标记解决"
                            className="inline-flex items-center gap-1 rounded px-2 py-1 text-[10px] text-emerald-600 hover:bg-emerald-50 dark:text-emerald-400 dark:hover:bg-emerald-950"
                          >
                            <CheckCircle2 className="h-3 w-3" />
                            标记解决
                          </button>
                        </>
                      )}
                      <button
                        onClick={() => void handleTurnIntoTask(m)}
                        title="转为任务"
                        className="inline-flex items-center gap-1 rounded px-2 py-1 text-[10px] text-slate-500 hover:bg-sky-50 hover:text-sky-700 dark:hover:bg-sky-950"
                      >
                        <ListPlus className="h-3 w-3" />
                        转任务
                      </button>
                      <button
                        onClick={() => void handleTurnIntoMemory(m)}
                        title="存入共享记忆"
                        className="inline-flex items-center gap-1 rounded px-2 py-1 text-[10px] text-slate-500 hover:bg-indigo-50 hover:text-indigo-700 dark:hover:bg-indigo-950"
                      >
                        <Brain className="h-3 w-3" />
                        存记忆
                      </button>
                      <button
                        onClick={async () => {
                          await onDeleteMessage(m.id);
                          await load();
                        }}
                        title="删除消息"
                        className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </>
                  )}
                </div>
              </div>

              <div className="mt-2 whitespace-pre-wrap leading-relaxed text-slate-800 dark:text-slate-200">
                {renderContentWithMentions(m.content)}
              </div>

              {replyDevinMsgId === m.id && (() => {
                const sid = extractDevinSessionId(m.content);
                if (!sid || !onMessageDevin) return null;
                return (
                  <div className="mt-2.5 flex flex-wrap items-center gap-2 rounded-lg border border-indigo-200 bg-indigo-50/40 p-2 dark:border-indigo-900 dark:bg-indigo-950/30">
                    <input
                      value={devinReplyText}
                      onChange={(e) => setDevinReplyText(e.target.value)}
                      placeholder={`向 Devin 会话 ${sid.slice(0, 8)}... 发送追问或补充指令`}
                      className="min-w-[200px] flex-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] outline-none focus:border-indigo-500 dark:border-slate-700 dark:bg-slate-900"
                    />
                    <button
                      type="button"
                      disabled={sendingDevinReply || !devinReplyText.trim()}
                      onClick={async () => {
                        setSendingDevinReply(true);
                        setErrorMsg(null);
                        try {
                          await onMessageDevin(sid, {
                            message: devinReplyText.trim(),
                            thread_id: threadId,
                          });
                          setDevinReplyText("");
                          setReplyDevinMsgId(null);
                          await load();
                        } catch (err) {
                          setErrorMsg(err instanceof Error ? err.message : "发送追问失败");
                        } finally {
                          setSendingDevinReply(false);
                        }
                      }}
                      className="rounded-lg bg-indigo-600 px-3 py-1.5 text-[11px] font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
                    >
                      {sendingDevinReply ? "发送中..." : "发送追问"}
                    </button>
                    <button
                      type="button"
                      onClick={() => setReplyDevinMsgId(null)}
                      className="rounded-lg px-2 py-1 text-[11px] text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                    >
                      取消
                    </button>
                  </div>
                );
              })()}

              {m.verdict && (
                <div className="mt-3 grid gap-2 rounded-lg border border-amber-200/70 bg-amber-50/40 p-2.5 sm:grid-cols-2 dark:border-amber-900/50 dark:bg-amber-950/20">
                  <div>
                    <div className="text-[10px] font-semibold text-amber-800 dark:text-amber-300">
                      合理性
                    </div>
                    <p className="mt-0.5 text-[11px] text-slate-700 dark:text-slate-300">
                      {m.verdict.rationality || "—"}
                    </p>
                  </div>
                  <div>
                    <div className="text-[10px] font-semibold text-amber-800 dark:text-amber-300">
                      可行性
                    </div>
                    <p className="mt-0.5 text-[11px] text-slate-700 dark:text-slate-300">
                      {m.verdict.feasibility || "—"}
                    </p>
                  </div>
                  <div>
                    <div className="text-[10px] font-semibold text-amber-800 dark:text-amber-300">
                      价值增量
                    </div>
                    <p className="mt-0.5 text-[11px] text-slate-700 dark:text-slate-300">
                      {m.verdict.value_delta || "—"}
                    </p>
                  </div>
                  <div>
                    <div className="text-[10px] font-semibold text-amber-800 dark:text-amber-300">
                      建议分工
                    </div>
                    <div className="mt-1 flex flex-wrap gap-1">
                      {m.verdict.suggested_owners.length > 0 ? (
                        m.verdict.suggested_owners.map((owner) => (
                          <span
                            key={owner}
                            className="rounded bg-white px-1.5 py-0.5 text-[10px] font-medium text-indigo-700 shadow-sm dark:bg-slate-900 dark:text-indigo-300"
                          >
                            @{resolveActorLabel(owner, settings.actorProfiles)}
                          </span>
                        ))
                      ) : (
                        <span className="text-[11px] text-slate-400">—</span>
                      )}
                    </div>
                  </div>
                </div>
              )}
            </article>
          );
        })}

        {messages.length === 0 && (
          <div className="py-12 text-center text-xs text-slate-400">
            {loading ? "加载中..." : "当前频道还没有消息，先丢一个想法并 @ 某个 AI 试试吧。"}
          </div>
        )}
      </div>

      {/* Composer */}
      <div className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] text-slate-400">快捷 @：</span>
            {settings.actorProfiles
              .filter((p) => p.id !== "human")
              .map((p) => (
                <button
                  key={p.id}
                  type="button"
                  disabled={offline}
                  onClick={() => setDraft((prev) => `${prev}${prev && !prev.endsWith(" ") ? " " : ""}@${p.id} `)}
                  className="rounded-full border border-indigo-200 bg-indigo-50 px-2.5 py-0.5 text-[11px] font-medium text-indigo-700 transition hover:bg-indigo-100 disabled:opacity-50 dark:border-indigo-900 dark:bg-indigo-950/60 dark:text-indigo-300"
                >
                  @{p.label}
                </button>
              ))}
          </div>
          <RoundedSelect
            value={stage}
            onChange={(v) => setStage(v as CollabStage)}
            options={[
              { value: "proposal", label: "提出想法" },
              { value: "review", label: "评审意见" },
              { value: "action", label: "执行同步" },
              { value: "note", label: "随手记" },
            ]}
          />
        </div>

        <textarea
          value={draft}
          disabled={offline}
          onChange={(e) => setDraft(e.target.value)}
          rows={3}
          placeholder="输入内容，使用 @ 提及指定 AI..."
          className="w-full rounded-xl border border-slate-200 bg-slate-50/50 p-3 text-xs outline-none focus:border-sky-500 focus:bg-white disabled:opacity-50 dark:border-slate-700 dark:bg-slate-950"
        />

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-[11px] text-slate-400">
            {hasLlmConfig ? (
              <span>在线评审模型已就绪：{settings.collabLlmModel}</span>
            ) : (
              <button
                type="button"
                onClick={onOpenSettings}
                className="underline hover:text-slate-600 dark:hover:text-slate-200"
              >
                去配置在线评审模型
              </button>
            )}
            {lastReviewUsage && (
              <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] text-slate-500 dark:bg-slate-800 dark:text-slate-300">
                上次评审：{lastReviewUsage.model ?? settings.collabLlmModel}
                {lastReviewUsage.usage?.total_tokens !== undefined
                  ? ` · ${lastReviewUsage.usage.total_tokens} tok`
                  : ""}
                {lastReviewUsage.usage?.cost !== undefined
                  ? ` · ${lastReviewUsage.usage.cost}`
                  : ""}
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={!draft.trim()}
              onClick={() => void copyReviewPrompt("draft", draft.trim())}
              className="inline-flex items-center gap-1 rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <Copy className="h-3.5 w-3.5" />
              复制评审提示词
            </button>
            <button
              type="button"
              disabled={offline || reviewing || !draft.trim()}
              onClick={() => void handleAiReview()}
              className="inline-flex items-center gap-1 rounded-xl border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-medium text-amber-800 hover:bg-amber-100 disabled:opacity-40 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-300"
            >
              <Sparkles className="h-3.5 w-3.5" />
              {reviewing ? "评审中..." : "AI 先审可行性与增量"}
            </button>
            {Boolean(settings.devinApiKey.trim()) && onDispatchDevin && (
              <button
                type="button"
                disabled={offline || dispatchingDevin || !draft.trim()}
                onClick={async () => {
                  setDispatchingDevin(true);
                  setErrorMsg(null);
                  try {
                    const text = draft.trim();
                    await onDispatchDevin({
                      prompt: text,
                      title: text.split(/\r?\n/)[0]?.slice(0, 60),
                      thread_id: threadId,
                    });
                    setDraft("");
                    await load();
                  } catch (err) {
                    setErrorMsg(err instanceof Error ? err.message : "派发 Devin 失败");
                  } finally {
                    setDispatchingDevin(false);
                  }
                }}
                className="inline-flex items-center gap-1 rounded-xl border border-indigo-300 bg-indigo-50 px-3 py-1.5 text-xs font-medium text-indigo-700 hover:bg-indigo-100 disabled:opacity-40 dark:border-indigo-800 dark:bg-indigo-950/60 dark:text-indigo-300"
              >
                {dispatchingDevin ? "派发中..." : "派给 Devin"}
              </button>
            )}
            <button
              type="button"
              disabled={offline || sending || !draft.trim()}
              onClick={() => void handleSend()}
              className="inline-flex items-center gap-1 rounded-xl bg-slate-900 px-4 py-1.5 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-40 dark:bg-sky-500 dark:text-slate-950"
            >
              <Send className="h-3.5 w-3.5" />
              {sending ? "发送中..." : "发送消息"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
