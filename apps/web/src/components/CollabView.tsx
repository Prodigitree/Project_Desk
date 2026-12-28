import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Brain,
  Check,
  ChevronDown,
  ChevronRight,
  CornerUpLeft,
  Eye,
  FileText,
  Film,
  Hash,
  Image as ImageIcon,
  Inbox,
  ListPlus,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import type {
  AiMemberProfile,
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
import type {
  CollabAttachment,
  CollabTriageAction,
  MemoryCategory,
  MemoryScope,
  TaskPriority,
  TaskStatus,
} from "@project-desk/shared";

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
  onRetryMessage?: (id: string) => Promise<CollabMessage>;
  onTriageMessage?: (id: string) => Promise<CollabMessage>;
  onConfirmTriage?: (id: string, actionId: string) => Promise<CollabMessage>;
  onRevertTriage?: (id: string, actionId: string) => Promise<CollabMessage>;
}

const SOURCE_PILLS: Record<string, string> = {
  feishu: "飞书",
  wechat: "微信",
  mcp: "MCP",
  api: "API",
};

function MergedChatCard({
  title,
  nodes,
}: {
  title?: string;
  nodes: Array<Record<string, unknown>>;
}) {
  const [expanded, setExpanded] = useState(false);
  const preview = nodes.slice(0, 3);

  const renderNode = (node: Record<string, unknown>, idx: number, depth = 0) => {
    const sender = String(node.sender ?? "成员");
    const ts = node.timestamp ? String(node.timestamp) : "";
    const content = String(node.content ?? "");
    const children = Array.isArray(node.children)
      ? (node.children as Array<Record<string, unknown>>)
      : [];
    return (
      <div
        key={`${idx}-${depth}`}
        className={depth > 0 ? "ml-3 pl-2.5 border-l border-desk-border mt-1" : "py-1"}
      >
        <div className="text-[11px] text-desk-muted flex items-center gap-1.5">
          <span className="font-medium text-desk-ink">{sender}</span>
          {ts && <span>{ts}</span>}
        </div>
        <div className="text-xs text-desk-ink/90 whitespace-pre-wrap">{content}</div>
        {children.map((ch, i) => renderNode(ch, i, depth + 1))}
      </div>
    );
  };

  return (
    <div className="mt-2 rounded-xl border border-desk-border bg-desk-bg/60 overflow-hidden max-w-xl">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="w-full px-3 py-2 flex items-center justify-between text-left hover:bg-desk-bg"
      >
        <div className="min-w-0">
          <div className="text-xs font-medium text-desk-ink truncate">
            {title || "合并转发的聊天记录"}
          </div>
          {!expanded && (
            <div className="mt-1 space-y-0.5">
              {preview.map((n, i) => (
                <div key={i} className="text-[11px] text-desk-muted truncate">
                  {String(n.sender ?? "成员")}: {String(n.content ?? "")}
                </div>
              ))}
            </div>
          )}
        </div>
        <div className="shrink-0 ml-2 flex items-center gap-1 text-[11px] text-desk-muted">
          <span>{nodes.length} 条</span>
          {expanded ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
        </div>
      </button>
      {expanded && (
        <div className="px-3 pb-2.5 border-t border-desk-border/70 max-h-80 overflow-y-auto divide-y divide-desk-border/40">
          {nodes.map((n, i) => renderNode(n, i))}
        </div>
      )}
    </div>
  );
}

function resolveMediaUrl(
  rawUrl: string | undefined,
  settings: AppSettings
): string | null {
  if (!rawUrl) return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  if (/^https?:\/\//i.test(trimmed) || trimmed.startsWith("data:")) {
    return trimmed;
  }
  const base = (settings.apiUrl || "").trim().replace(/\/+$/, "");
  const full = `${base}${trimmed.startsWith("/") ? trimmed : `/${trimmed}`}`;
  const token = (settings.apiToken || "").trim();
  if (!token || !trimmed.startsWith("/api/v1/media/")) return full;
  const sep = full.includes("?") ? "&" : "?";
  return `${full}${sep}token=${encodeURIComponent(token)}`;
}

function AttachmentStrip({
  attachments,
  settings,
  onPreviewImage,
}: {
  attachments: CollabAttachment[];
  settings: AppSettings;
  onPreviewImage: (url: string) => void;
}) {
  return (
    <div className="mt-2 flex flex-wrap gap-2">
      {attachments.map((att) => {
        const resolvedUrl = resolveMediaUrl(att.url, settings);
        if (att.kind === "image") {
          if (resolvedUrl) {
            return (
              <button
                key={att.id}
                type="button"
                onClick={() => onPreviewImage(resolvedUrl)}
                className="rounded-lg overflow-hidden border border-desk-border hover:opacity-90"
              >
                <img
                  src={resolvedUrl}
                  alt={att.name || "图片"}
                  loading="lazy"
                  className="max-h-52 max-w-xs object-cover"
                />
              </button>
            );
          }
          return (
            <div
              key={att.id}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-desk-border bg-desk-bg text-xs text-desk-muted"
            >
              <ImageIcon className="w-3.5 h-3.5" />
              <span>图片附件{att.key ? ` (${att.key.slice(0, 12)}…)` : ""}</span>
            </div>
          );
        }
        if (att.kind === "video") {
          if (resolvedUrl) {
            return (
              <video
                key={att.id}
                src={resolvedUrl}
                controls
                preload="metadata"
                className="max-h-60 rounded-lg border border-desk-border"
              />
            );
          }
          return (
            <div
              key={att.id}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-desk-border bg-desk-bg text-xs text-desk-muted"
            >
              <Film className="w-3.5 h-3.5" />
              <span>视频附件{att.name ? ` · ${att.name}` : ""}</span>
            </div>
          );
        }
        if (att.kind === "audio" && resolvedUrl) {
          return (
            <div
              key={att.id}
              className="inline-flex items-center gap-2 px-2.5 py-1.5 rounded-lg border border-desk-border bg-desk-bg"
            >
              <audio src={resolvedUrl} controls preload="metadata" className="h-8 max-w-[240px]" />
            </div>
          );
        }
        if (resolvedUrl) {
          return (
            <a
              key={att.id}
              href={resolvedUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-desk-border bg-desk-bg text-xs text-desk-ink hover:border-desk-accent"
            >
              <FileText className="w-3.5 h-3.5" />
              <span>{att.name || att.kind}</span>
            </a>
          );
        }
        return (
          <div
            key={att.id}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-desk-border bg-desk-bg text-xs text-desk-muted"
          >
            <FileText className="w-3.5 h-3.5" />
            <span>{att.name || att.kind}</span>
          </div>
        );
      })}
    </div>
  );
}

function TriageSuggestionCard({
  actions,
  onConfirm,
  onRevert,
}: {
  actions: CollabTriageAction[];
  onConfirm: (actionId: string) => void;
  onRevert: (actionId: string) => void;
}) {
  const actionLabel: Record<string, string> = {
    create_task: "创建任务",
    dispatch_ai: "指派 AI",
    save_memory: "沉淀记忆",
    chat_only: "仅作记录",
  };
  return (
    <div className="mt-2 p-2.5 rounded-xl border border-desk-accent/30 bg-desk-accent/5 space-y-1.5 max-w-xl">
      <div className="text-[11px] font-medium text-desk-accent flex items-center gap-1">
        <Sparkles className="w-3 h-3" /> 在线评审拆解建议
      </div>
      {actions.map((a, i) => (
        <div
          key={a.id || i}
          className="flex flex-wrap items-center justify-between gap-2 text-xs bg-desk-surface rounded-lg px-2.5 py-1.5 border border-desk-border/70"
        >
          <div className="min-w-0">
            <span className="font-medium text-desk-ink mr-1.5">
              [{actionLabel[a.action] || a.action}]
            </span>
            <span className="text-desk-ink/90">
              {a.title || a.summary || (a.target_ai ? `@${a.target_ai}` : "")}
            </span>
            {a.reason && (
              <div className="text-[11px] text-desk-muted truncate">{a.reason}</div>
            )}
          </div>
          {a.id && (
            <div className="shrink-0 flex items-center gap-1">
              {a.status === "confirmed" ? (
                <>
                  <span className="text-[11px] text-emerald-600">已入库</span>
                  {a.created_entity_id && (
                    <button
                      type="button"
                      onClick={() => onRevert(a.id!)}
                      className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded border border-desk-border text-[11px] text-desk-muted hover:text-desk-ink"
                    >
                      <RotateCcw className="w-2.5 h-2.5" /> 撤销
                    </button>
                  )}
                </>
              ) : a.status === "reverted" ? (
                <span className="text-[11px] text-desk-muted">已撤销</span>
              ) : (
                <button
                  type="button"
                  onClick={() => onConfirm(a.id!)}
                  className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded bg-desk-accent text-white text-[11px] hover:opacity-90"
                >
                  <Check className="w-2.5 h-2.5" /> 确认入库
                </button>
              )}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

export function CollabView({
  groups,
  projects,
  settings,
  offline,
  onFetchMessages,
  onPostMessage,
  onUpdateMessage,
  onDeleteMessage,
  onCreateTaskFromMsg,
  onCreateMemoryFromMsg,
  onOpenSettings,
  onNotify,
  onRetryMessage,
  onTriageMessage,
  onConfirmTriage,
  onRevertTriage,
}: CollabViewProps) {
  const [threadId, setThreadId] = useState("main");
  const [messages, setMessages] = useState<CollabMessage[]>([]);
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState("");
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);

  // @mention autocomplete state
  const [mentionQuery, setMentionQuery] = useState<string | null>(null);
  const [mentionIndex, setMentionIndex] = useState(0);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  const enabledMembers = useMemo<AiMemberProfile[]>(
    () => (settings.aiMembers ?? []).filter((m) => m.enabled !== false),
    [settings.aiMembers]
  );

  const mentionSuggestions = useMemo(() => {
    if (mentionQuery === null) return [];
    const q = mentionQuery.toLowerCase();
    return enabledMembers.filter(
      (m) =>
        m.id.toLowerCase().includes(q) ||
        m.label.toLowerCase().includes(q) ||
        m.role.toLowerCase().includes(q)
    );
  }, [mentionQuery, enabledMembers]);

  const loadMessages = useCallback(async () => {
    if (offline) return;
    setLoading(true);
    try {
      const list = await onFetchMessages({ threadId });
      setMessages(list);
    } catch (err) {
      onNotify(`加载消息失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setLoading(false);
    }
  }, [offline, onFetchMessages, threadId, onNotify]);

  useEffect(() => {
    loadMessages();
  }, [loadMessages]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages.length, threadId]);

  const filteredMessages = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return messages;
    return messages.filter(
      (m) =>
        m.content.toLowerCase().includes(q) ||
        m.sender.toLowerCase().includes(q) ||
        resolveActorLabel(m.sender, enabledMembers).toLowerCase().includes(q)
    );
  }, [messages, search, enabledMembers]);

  const repliedParentIds = useMemo(() => {
    const set = new Set<string>();
    for (const m of messages) {
      if (m.reply_to_id) set.add(m.reply_to_id);
    }
    return set;
  }, [messages]);

  const handleDraftChange = (value: string) => {
    setDraft(value);
    const cursor = textareaRef.current?.selectionStart ?? value.length;
    const before = value.slice(0, cursor);
    const match = /(?:^|\s)@([a-zA-Z0-9_-]*)$/.exec(before);
    if (match) {
      setMentionQuery(match[1]);
      setMentionIndex(0);
    } else {
      setMentionQuery(null);
    }
  };

  const applyMention = (member: AiMemberProfile) => {
    const cursor = textareaRef.current?.selectionStart ?? draft.length;
    const before = draft.slice(0, cursor);
    const after = draft.slice(cursor);
    const replaced = before.replace(/@([a-zA-Z0-9_-]*)$/, `@${member.id} `);
    setDraft(`${replaced}${after}`);
    setMentionQuery(null);
    window.setTimeout(() => textareaRef.current?.focus(), 0);
  };

  const handleSend = async () => {
    const content = draft.trim();
    if (!content || sending || offline) return;
    setSending(true);
    try {
      await onPostMessage({
        thread_id: threadId,
        sender: "human",
        source: "web",
        device_name: settings.deviceName || "浏览器",
        content,
        stage: "proposal",
      });
      setDraft("");
      setMentionQuery(null);
      await loadMessages();
    } catch (err) {
      onNotify(`发送失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setSending(false);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (mentionQuery !== null && mentionSuggestions.length > 0) {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setMentionIndex((i) => (i + 1) % mentionSuggestions.length);
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        setMentionIndex(
          (i) => (i - 1 + mentionSuggestions.length) % mentionSuggestions.length
        );
        return;
      }
      if (e.key === "Enter" || e.key === "Tab") {
        e.preventDefault();
        applyMention(mentionSuggestions[mentionIndex]);
        return;
      }
      if (e.key === "Escape") {
        setMentionQuery(null);
        return;
      }
    }
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  const renderReactionBar = (msg: CollabMessage) => {
    if (!msg.mentions || msg.mentions.length === 0) return null;
    const hasChildReply = repliedParentIds.has(msg.id);
    const mentionedMembers = msg.mentions
      .map((id) =>
        enabledMembers.find(
          (m) =>
            m.id.toLowerCase() === id.toLowerCase() ||
            m.aliases.some((a) => a.toLowerCase() === id.toLowerCase())
        )
      )
      .filter(Boolean) as AiMemberProfile[];
    const allPassive =
      mentionedMembers.length > 0 && mentionedMembers.every((m) => !m.autoReply);
    const ageMs = Date.now() - new Date(msg.created_at).getTime();
    const timedOut = msg.dispatch_status === "in_progress" && ageMs > 3 * 60 * 1000;

    if (hasChildReply || msg.dispatch_status === "review" || msg.dispatch_status === "done") {
      return (
        <div className="mt-1.5 inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300 border border-emerald-200/70 dark:border-emerald-800/50">
          <span>👌 已回复</span>
        </div>
      );
    }

    if (msg.dispatch_status === "failed") {
      return (
        <div className="mt-1.5 inline-flex flex-wrap items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] bg-red-50 text-red-700 dark:bg-red-950/40 dark:text-red-300 border border-red-200/70 dark:border-red-800/50">
          <AlertTriangle className="w-3 h-3" />
          <span>触发失败{msg.dispatch_error ? `：${msg.dispatch_error}` : ""}</span>
          {onRetryMessage && (
            <button
              type="button"
              onClick={async () => {
                const updated = await onRetryMessage(msg.id);
                setMessages((prev) => prev.map((m) => (m.id === updated.id ? updated : m)));
              }}
              className="underline font-medium hover:opacity-80"
            >
              重试
            </button>
          )}
        </div>
      );
    }

    if (msg.dispatch_status === "in_progress") {
      return (
        <div className="mt-1.5 inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] bg-blue-50 text-blue-700 dark:bg-blue-950/40 dark:text-blue-300 border border-blue-200/70 dark:border-blue-800/50">
          <Eye className="w-3 h-3" />
          <span>{timedOut ? "已触达，超时未回" : "已触达，处理中…"}</span>
          {timedOut && onRetryMessage && (
            <button
              type="button"
              onClick={async () => {
                const updated = await onRetryMessage(msg.id);
                setMessages((prev) => prev.map((m) => (m.id === updated.id ? updated : m)));
              }}
              className="underline font-medium"
            >
              重试
            </button>
          )}
        </div>
      );
    }

    if (msg.dispatch_status === "pending") {
      return (
        <div className="mt-1.5 inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300">
          <Inbox className="w-3 h-3" />
          <span>{allPassive ? "待 MCP 拉取" : "等待触达"}</span>
        </div>
      );
    }
    return null;
  };

  const currentChannelName = useMemo(() => {
    if (threadId === "main") return "全局中枢";
    const proj = projects.find((p) => p.id === threadId);
    return proj ? proj.name : threadId;
  }, [threadId, projects]);

  return (
    <div className="h-[calc(100vh-112px)] min-h-[520px] flex rounded-2xl border border-desk-border bg-desk-surface overflow-hidden">
      {/* Left narrow channel sidebar */}
      <aside className="hidden md:flex w-52 shrink-0 flex-col border-r border-desk-border bg-desk-bg/40">
        <div className="px-3 py-3 border-b border-desk-border text-xs font-semibold text-desk-ink">
          频道
        </div>
        <div className="flex-1 overflow-y-auto p-2 space-y-3">
          <button
            type="button"
            onClick={() => setThreadId("main")}
            className={`w-full flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs transition-colors ${
              threadId === "main"
                ? "bg-desk-surface text-desk-ink font-medium shadow-sm border border-desk-border"
                : "text-desk-muted hover:text-desk-ink hover:bg-desk-surface/60"
            }`}
          >
            <Hash className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">全局中枢</span>
          </button>

          {groups.map((g) => {
            const gProjects = projects.filter((p) => p.group_id === g.id);
            if (gProjects.length === 0) return null;
            return (
              <div key={g.id} className="space-y-0.5">
                <div className="px-2.5 text-[10px] font-medium uppercase tracking-wider text-desk-muted">
                  {g.name}
                </div>
                {gProjects.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => setThreadId(p.id)}
                    className={`w-full flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs transition-colors ${
                      threadId === p.id
                        ? "bg-desk-surface text-desk-ink font-medium shadow-sm border border-desk-border"
                        : "text-desk-muted hover:text-desk-ink hover:bg-desk-surface/60"
                    }`}
                  >
                    <Hash className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">{p.name}</span>
                  </button>
                ))}
              </div>
            );
          })}
        </div>
        <button
          type="button"
          onClick={onOpenSettings}
          className="m-2 px-2.5 py-1.5 rounded-lg border border-desk-border text-[11px] text-desk-muted hover:text-desk-ink hover:bg-desk-surface"
        >
          管理 AI 成员与通道
        </button>
      </aside>

      {/* Main chat pane */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Minimal top bar */}
        <div className="px-4 py-2.5 border-b border-desk-border flex items-center justify-between gap-3">
          <div className="flex items-center gap-1.5 min-w-0">
            <Hash className="w-4 h-4 text-desk-muted shrink-0" />
            <span className="font-semibold text-sm text-desk-ink truncate">
              {currentChannelName}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-desk-muted absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="搜索消息…"
                className="w-40 sm:w-52 pl-8 pr-2.5 py-1 rounded-lg border border-desk-border bg-desk-bg text-xs"
              />
            </div>
            <button
              type="button"
              onClick={loadMessages}
              className="p-1.5 rounded-lg border border-desk-border text-desk-muted hover:text-desk-ink"
              title="刷新"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
            </button>
          </div>
        </div>

        {/* Message stream */}
        <div className="flex-1 overflow-y-auto px-4 py-3 space-y-1">
          {filteredMessages.length === 0 ? (
            <div className="h-full flex items-center justify-center text-xs text-desk-muted">
              暂无消息，输入 <code className="mx-1 px-1 rounded bg-desk-bg">@</code> 可直接呼叫设置中的 AI 成员
            </div>
          ) : (
            filteredMessages.map((msg) => {
              const displayName = resolveActorLabel(msg.sender, enabledMembers);
              const initial = (displayName || msg.sender || "?").slice(0, 1).toUpperCase();
              const sourcePill = SOURCE_PILLS[msg.source];
              return (
                <div
                  key={msg.id}
                  className="group relative flex items-start gap-3 px-2.5 py-2 rounded-xl hover:bg-desk-bg/60 transition-colors"
                >
                  {/* Hover-only floating action bar */}
                  <div className="hidden group-hover:flex items-center gap-0.5 absolute right-2 -top-2.5 px-1 py-0.5 rounded-lg border border-desk-border bg-desk-surface shadow-sm z-10">
                    <button
                      type="button"
                      onClick={() => {
                        setDraft((prev) => `${prev ? `${prev} ` : ""}@${msg.sender} `);
                        textareaRef.current?.focus();
                      }}
                      className="p-1 rounded hover:bg-desk-bg text-desk-muted hover:text-desk-ink"
                      title="回复"
                    >
                      <CornerUpLeft className="w-3.5 h-3.5" />
                    </button>
                    {onTriageMessage && (
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            const updated = await onTriageMessage(msg.id);
                            setMessages((prev) =>
                              prev.map((m) => (m.id === updated.id ? updated : m))
                            );
                          } catch (err) {
                            onNotify(err instanceof Error ? err.message : String(err));
                          }
                        }}
                        className="p-1 rounded hover:bg-desk-bg text-desk-muted hover:text-desk-accent"
                        title="评审拆解"
                      >
                        <Sparkles className="w-3.5 h-3.5" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={async () => {
                        const fallbackGroup =
                          groups.find((g) => g.id === "inbox-unassigned")?.id ||
                          groups[0]?.id;
                        if (!fallbackGroup) return;
                        await onCreateTaskFromMsg({
                          group_id: fallbackGroup,
                          project_id: threadId !== "main" ? threadId : null,
                          title: (msg.content.split(/\r?\n/)[0] || "协作任务").slice(0, 80),
                          status: "inbox",
                          priority: "p2",
                          detail_notes: msg.content,
                        });
                      }}
                      className="p-1 rounded hover:bg-desk-bg text-desk-muted hover:text-desk-ink"
                      title="转任务"
                    >
                      <ListPlus className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        onCreateMemoryFromMsg({
                          scope: threadId !== "main" ? "project" : "global",
                          category: "context",
                          title: (msg.content.split(/\r?\n/)[0] || "共享记忆").slice(0, 60),
                          content: msg.content,
                        })
                      }
                      className="p-1 rounded hover:bg-desk-bg text-desk-muted hover:text-desk-ink"
                      title="存记忆"
                    >
                      <Brain className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        const updated = await onUpdateMessage(msg.id, {
                          dispatch_status: "done",
                        });
                        setMessages((prev) =>
                          prev.map((m) => (m.id === updated.id ? updated : m))
                        );
                      }}
                      className="p-1 rounded hover:bg-desk-bg text-desk-muted hover:text-emerald-600"
                      title="标记已处理"
                    >
                      <Check className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        await onDeleteMessage(msg.id);
                        setMessages((prev) => prev.filter((m) => m.id !== msg.id));
                      }}
                      className="p-1 rounded hover:bg-desk-bg text-desk-muted hover:text-red-500"
                      title="删除"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  {/* Avatar */}
                  <div className="w-8 h-8 rounded-lg bg-desk-accent/15 text-desk-accent text-xs font-semibold flex items-center justify-center shrink-0">
                    {initial}
                  </div>

                  {/* Body */}
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-semibold text-desk-ink">
                        {displayName}
                      </span>
                      {sourcePill && (
                        <span className="px-1.5 py-0.2 rounded text-[10px] bg-desk-bg border border-desk-border text-desk-muted">
                          {sourcePill}
                        </span>
                      )}
                      <span className="text-[11px] text-desk-muted">
                        {formatDateTimeInTz(msg.created_at, settings.timeZone)}
                      </span>
                    </div>

                    <div className="mt-0.5 text-sm text-desk-ink/95 whitespace-pre-wrap break-words leading-relaxed">
                      {msg.content}
                    </div>

                    {msg.metadata?.attachments && msg.metadata.attachments.length > 0 && (
                      <AttachmentStrip
                        attachments={msg.metadata.attachments as CollabAttachment[]}
                        settings={settings}
                        onPreviewImage={(url) => setLightboxUrl(url)}
                      />
                    )}

                    {msg.metadata?.merged_chat?.nodes &&
                      msg.metadata.merged_chat.nodes.length > 0 && (
                        <MergedChatCard
                          title={msg.metadata.merged_chat.title}
                          nodes={msg.metadata.merged_chat.nodes as Array<Record<string, unknown>>}
                        />
                      )}

                    {msg.metadata?.triage && msg.metadata.triage.length > 0 && (
                      <TriageSuggestionCard
                        actions={msg.metadata.triage as CollabTriageAction[]}
                        onConfirm={async (actionId) => {
                          if (!onConfirmTriage) return;
                          const updated = await onConfirmTriage(msg.id, actionId);
                          setMessages((prev) =>
                            prev.map((m) => (m.id === updated.id ? updated : m))
                          );
                        }}
                        onRevert={async (actionId) => {
                          if (!onRevertTriage) return;
                          const updated = await onRevertTriage(msg.id, actionId);
                          setMessages((prev) =>
                            prev.map((m) => (m.id === updated.id ? updated : m))
                          );
                        }}
                      />
                    )}

                    {renderReactionBar(msg)}
                  </div>
                </div>
              );
            })
          )}
          <div ref={bottomRef} />
        </div>

        {/* Single Slack composer with @ autocomplete popup */}
        <div className="p-3 border-t border-desk-border relative">
          {mentionQuery !== null && mentionSuggestions.length > 0 && (
            <div className="absolute left-3 right-3 bottom-full mb-1.5 max-w-sm rounded-xl border border-desk-border bg-desk-surface shadow-xl overflow-hidden z-20">
              {mentionSuggestions.map((m, idx) => (
                <button
                  key={m.id}
                  type="button"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    applyMention(m);
                  }}
                  className={`w-full px-3 py-2 flex items-center justify-between gap-2 text-left text-xs ${
                    idx === mentionIndex ? "bg-desk-accent/10" : "hover:bg-desk-bg"
                  }`}
                >
                  <div className="min-w-0">
                    <span className="font-medium text-desk-ink">{m.label}</span>
                    <span className="ml-1.5 text-desk-muted">@{m.id}</span>
                    <span className="ml-1.5 text-[10px] text-desk-muted">{m.role}</span>
                  </div>
                  <span
                    className={`shrink-0 px-1.5 py-0.5 rounded-full text-[10px] ${
                      m.autoReply
                        ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300"
                        : "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300"
                    }`}
                  >
                    {m.autoReply ? "🟢 自动响应" : "⚪ 共享读写"}
                  </span>
                </button>
              ))}
            </div>
          )}

          <div className="flex items-end gap-2 rounded-xl border border-desk-border bg-desk-bg/60 px-3 py-2 focus-within:border-desk-accent">
            <textarea
              ref={textareaRef}
              rows={2}
              value={draft}
              onChange={(e) => handleDraftChange(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder={`发消息到 #${currentChannelName}（输入 @ 呼叫 AI，Enter 发送）`}
              className="flex-1 bg-transparent resize-none outline-none text-sm text-desk-ink placeholder:text-desk-muted"
            />
            <button
              type="button"
              onClick={handleSend}
              disabled={!draft.trim() || sending || offline}
              className="p-2 rounded-lg bg-desk-accent text-white disabled:opacity-40 hover:opacity-90 shrink-0"
              title="发送"
            >
              <Send className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>

      {/* Image lightbox */}
      {lightboxUrl && (
        <div
          className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
          onClick={() => setLightboxUrl(null)}
        >
          <button
            type="button"
            className="absolute top-4 right-4 p-2 rounded-full bg-white/10 text-white hover:bg-white/20"
            onClick={() => setLightboxUrl(null)}
          >
            <X className="w-5 h-5" />
          </button>
          <img
            src={lightboxUrl}
            alt="预览"
            className="max-w-full max-h-[88vh] rounded-lg shadow-2xl"
          />
        </div>
      )}
    </div>
  );
}
