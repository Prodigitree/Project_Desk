import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Brain,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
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
import { EntityAvatar } from "../lib/avatars";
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
  onStreamMessage?: (
    input: {
      thread_id?: string;
      sender: string;
      source?: CollabSource;
      device_name?: string | null;
      content: string;
      stage?: CollabStage;
    },
    callbacks: {
      onMessage?: (msg: CollabMessage) => void;
      onProgress?: (data: {
        message_id: string;
        event: { ts: string; kind: "status" | "tool" | "text" | "error"; text: string };
        phase?: string;
      }) => void;
      onDelta?: (data: { message_id: string; text: string }) => void;
      onComplete?: (data: { message: CollabMessage; reply: CollabMessage | null }) => void;
      onError?: (data: { message_id: string; error: string }) => void;
    }
  ) => Promise<void>;
}

const SOURCE_PILLS: Record<string, string> = {
  feishu: "飞书",
  wechat: "微信",
  mcp: "MCP",
  api: "API",
};

function parseLegacyCollabContent(msg: CollabMessage): {
  text: string;
  legacyImageCount: number;
  isWechatZipPlaceholder: boolean;
  zipFileName: string;
} {
  let raw = (msg.content || "").trim();
  let legacyImageCount = 0;

  // 1. Legacy Feishu post raw JSON
  const postMatch = raw.match(/^飞书post消息\s*\n(\{[\s\S]*\})$/);
  if (postMatch) {
    try {
      const obj = JSON.parse(postMatch[1]) as {
        title?: string;
        content?: Array<Array<Record<string, unknown>>>;
      };
      const lines: string[] = [];
      if (obj.title && obj.title.trim()) lines.push(obj.title.trim());
      if (Array.isArray(obj.content)) {
        for (const row of obj.content) {
          if (!Array.isArray(row)) continue;
          const parts: string[] = [];
          for (const block of row) {
            if (block.tag === "text" && typeof block.text === "string") {
              parts.push(block.text);
            } else if (block.tag === "img") {
              legacyImageCount += 1;
            }
          }
          const line = parts.join("").trim();
          if (line) lines.push(line);
        }
      }
      return {
        text: lines.join("\n"),
        legacyImageCount,
        isWechatZipPlaceholder: false,
        zipFileName: "",
      };
    } catch {
      // fall through
    }
  }

  // 2. Legacy Feishu image raw JSON
  if (/^飞书image消息\s*\n\{[\s\S]*\}$/.test(raw)) {
    return {
      text: "",
      legacyImageCount: 1,
      isWechatZipPlaceholder: false,
      zipFileName: "",
    };
  }

  // 3. Deduplicate legacy 2-line WeChat messages
  if (msg.source === "wechat") {
    const lines = raw
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length === 2 && lines[0] === lines[1]) {
      raw = lines[0];
    }
  }

  // 4. Clean legacy WeChat merged-chat .zip placeholder
  const zipMatch = raw.match(/^\[文件:\s*(聊天记录_[^\]]+\.zip)\]$/);
  if (zipMatch && !msg.metadata?.merged_chat) {
    return {
      text: "",
      legacyImageCount: 0,
      isWechatZipPlaceholder: true,
      zipFileName: zipMatch[1],
    };
  }

  return {
    text: raw,
    legacyImageCount: 0,
    isWechatZipPlaceholder: false,
    zipFileName: "",
  };
}

function normalizeChatNode(node: Record<string, unknown>) {
  const sender = String(
    node.sender ?? node.author ?? node.name ?? node.from ?? "成员"
  ).trim();
  const ts = String(
    node.timestamp ?? node.time ?? node.sent_at ?? node.created_at ?? ""
  ).trim();
  const content = String(
    node.content ?? node.text ?? node.body ?? node.message ?? ""
  );
  const rawChildren = node.children ?? node.items ?? node.nodes;
  const children = Array.isArray(rawChildren)
    ? (rawChildren as Array<Record<string, unknown>>)
    : [];
  return { sender, ts, content, children };
}

function flattenChatNodesToText(
  nodes: Array<Record<string, unknown>>,
  depth = 0
): string {
  const pad = "  ".repeat(depth);
  return nodes
    .map((n) => {
      const { sender, ts, content, children } = normalizeChatNode(n);
      const header = `${pad}${sender}${ts ? ` (${ts})` : ""}: ${content}`;
      if (children.length > 0) {
        return `${header}\n${flattenChatNodesToText(children, depth + 1)}`;
      }
      return header;
    })
    .join("\n");
}

const INLINE_IMG_TOKEN_RE = /\[(?:图片|image)(?:\s*#?(\d+))?\]/gi;

function findUsedImageIndices(
  nodes: Array<Record<string, unknown>>,
  totalImages: number
): Set<number> {
  const used = new Set<number>();
  if (totalImages <= 0) return used;
  let cursor = 0;
  const walk = (list: Array<Record<string, unknown>>) => {
    for (const node of list) {
      const { content, children } = normalizeChatNode(node);
      INLINE_IMG_TOKEN_RE.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = INLINE_IMG_TOKEN_RE.exec(content)) !== null) {
        const idx = m[1] ? Number(m[1]) - 1 : cursor++;
        if (idx >= 0 && idx < totalImages) used.add(idx);
      }
      if (children.length > 0) walk(children);
    }
  };
  walk(nodes);
  return used;
}

function MergedChatCard({
  title,
  nodes,
  defaultExpanded,
  imageAttachments = [],
  settings,
  onPreviewImage,
}: {
  title?: string;
  nodes: Array<Record<string, unknown>>;
  defaultExpanded?: boolean;
  imageAttachments?: CollabAttachment[];
  settings?: AppSettings;
  onPreviewImage?: (url: string) => void;
}) {
  const [expanded, setExpanded] = useState(() =>
    typeof defaultExpanded === "boolean" ? defaultExpanded : nodes.length <= 8
  );
  const [copied, setCopied] = useState(false);
  const preview = nodes.slice(0, 3);

  let imageCursor = 0;
  const renderContentWithImages = (text: string) => {
    if (!text) return "（空内容）";
    if (!imageAttachments.length || !settings) return text;
    INLINE_IMG_TOKEN_RE.lastIndex = 0;
    const parts: Array<string | { imgUrl: string; alt: string; key: string }> = [];
    let lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = INLINE_IMG_TOKEN_RE.exec(text)) !== null) {
      if (match.index > lastIndex) {
        parts.push(text.slice(lastIndex, match.index));
      }
      const targetIdx = match[1] ? Number(match[1]) - 1 : imageCursor++;
      const att =
        targetIdx >= 0 && targetIdx < imageAttachments.length
          ? imageAttachments[targetIdx]
          : undefined;
      const resolvedUrl = att ? resolveMediaUrl(att.url, settings) : null;
      if (resolvedUrl) {
        parts.push({
          imgUrl: resolvedUrl,
          alt: att?.name || `图片 ${targetIdx + 1}`,
          key: `img-${match.index}-${targetIdx}`,
        });
      } else {
        parts.push(match[0]);
      }
      lastIndex = match.index + match[0].length;
    }
    if (parts.length === 0) return text;
    if (lastIndex < text.length) parts.push(text.slice(lastIndex));
    return (
      <div className="space-y-1.5">
        {parts.map((p, i) =>
          typeof p === "string" ? (
            <span key={`t-${i}`} className="whitespace-pre-wrap break-words">
              {p}
            </span>
          ) : (
            <button
              key={p.key}
              type="button"
              onClick={() => onPreviewImage?.(p.imgUrl)}
              className="block rounded-lg overflow-hidden border border-desk-border hover:opacity-90"
            >
              <img
                src={p.imgUrl}
                alt={p.alt}
                className="max-h-56 w-auto object-contain bg-desk-surface"
                loading="lazy"
              />
            </button>
          )
        )}
      </div>
    );
  };

  const renderNode = (node: Record<string, unknown>, idx: number, depth = 0) => {
    const { sender, ts, content, children } = normalizeChatNode(node);
    return (
      <div
        key={`${idx}-${depth}`}
        className={
          depth > 0
            ? "ml-3 pl-3 border-l-2 border-desk-border/80 mt-1.5 space-y-0.5"
            : "py-2 space-y-0.5"
        }
      >
        <div className="flex flex-wrap items-center gap-2 text-[11px] text-desk-muted">
          <span className="font-semibold text-desk-ink">{sender}</span>
          {ts && <span className="tabular-nums">{ts}</span>}
        </div>
        <div className="text-xs leading-relaxed text-desk-ink/95 whitespace-pre-wrap break-words">
          {renderContentWithImages(content)}
        </div>
        {children.map((ch, i) => renderNode(ch, i, depth + 1))}
      </div>
    );
  };

  return (
    <div className="mt-2 rounded-xl border border-desk-border bg-desk-bg/60 overflow-hidden max-w-2xl">
      <div className="flex items-center justify-between gap-2 px-3 py-2 hover:bg-desk-bg">
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="min-w-0 flex-1 text-left"
        >
          <div className="flex items-center gap-1.5 text-xs font-semibold text-desk-ink">
            {expanded ? (
              <ChevronDown className="w-3.5 h-3.5 shrink-0 text-desk-muted" />
            ) : (
              <ChevronRight className="w-3.5 h-3.5 shrink-0 text-desk-muted" />
            )}
            <span className="truncate">{title || "合并转发的聊天记录"}</span>
            <span className="shrink-0 rounded-full bg-desk-surface px-1.5 py-0.5 text-[10px] font-medium text-desk-muted ring-1 ring-desk-border">
              {nodes.length} 条
            </span>
          </div>
          {!expanded && (
            <div className="mt-1 space-y-0.5 pl-5">
              {preview.map((n, i) => {
                const { sender, content } = normalizeChatNode(n);
                return (
                  <div key={i} className="text-[11px] text-desk-muted truncate">
                    {sender}: {content}
                  </div>
                );
              })}
            </div>
          )}
        </button>

        <button
          type="button"
          onClick={() => {
            const fullText = [
              title ? `【${title}】` : "",
              flattenChatNodesToText(nodes),
            ]
              .filter(Boolean)
              .join("\n");
            navigator.clipboard?.writeText(fullText);
            setCopied(true);
            window.setTimeout(() => setCopied(false), 1500);
          }}
          className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-desk-border bg-desk-surface px-2 py-1 text-[11px] text-desk-muted hover:text-desk-ink"
          title="复制完整记录"
        >
          {copied ? (
            <Check className="w-3 h-3 text-emerald-500" />
          ) : (
            <Copy className="w-3 h-3" />
          )}
          {copied ? "已复制" : "复制"}
        </button>
      </div>
      {expanded && (
        <div className="px-3.5 pb-3 border-t border-desk-border/70 max-h-[32rem] overflow-y-auto divide-y divide-desk-border/50">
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
  onMediaLoad,
}: {
  attachments: CollabAttachment[];
  settings: AppSettings;
  onPreviewImage: (url: string) => void;
  onMediaLoad?: () => void;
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
                  onLoad={() => onMediaLoad?.()}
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

function formatStandardTriageItem(
  a: CollabTriageAction,
  msgContent = ""
): { badge: string; title: string; isChatOnly: boolean } {
  const actionLabel: Record<string, string> = {
    create_task: "创建任务",
    dispatch_ai: "指派 AI",
    save_memory: "沉淀记忆",
    chat_only: "仅作记录",
  };
  const combined = `${msgContent} ${a.title || ""} ${a.reason || ""}`;
  if (
    a.action === "chat_only" &&
    /含\s*0\s*个文件|空压缩包|0\s*个文件/.test(combined)
  ) {
    return {
      badge: "仅作记录",
      title: "空压缩包（无可拆解内容）",
      isChatOnly: true,
    };
  }
  const rawTitle = (
    a.title ||
    a.summary ||
    (a.target_ai ? `@${a.target_ai}` : "")
  ).trim();
  return {
    badge: actionLabel[a.action] || a.action,
    title: rawTitle.slice(0, 32),
    isChatOnly: a.action === "chat_only",
  };
}

function TriageSuggestionCard({
  actions,
  msgContent = "",
  onConfirm,
  onRevert,
  onInspect,
  detailed = false,
}: {
  actions: CollabTriageAction[];
  msgContent?: string;
  onConfirm: (actionId: string) => void;
  onRevert: (actionId: string) => void;
  onInspect?: () => void;
  detailed?: boolean;
}) {
  if (actions.length === 0) return null;

  if (!detailed) {
    return (
      <div className="rounded-xl border border-desk-accent/25 bg-desk-accent/5 px-3 py-2 space-y-1.5">
        {actions.map((a, i) => {
          const fmt = formatStandardTriageItem(a, msgContent);
          return (
            <div
              key={a.id || i}
              className="flex items-center justify-between gap-2 text-[0.75rem]"
            >
              <div className="min-w-0 flex items-center gap-1.5">
                <Sparkles
                  className={`w-3 h-3 shrink-0 ${
                    fmt.isChatOnly ? "text-desk-muted" : "text-desk-accent"
                  }`}
                />
                <span
                  className={`shrink-0 rounded px-1.5 py-0.2 text-[0.6875rem] font-medium ${
                    fmt.isChatOnly
                      ? "bg-desk-surface text-desk-muted ring-1 ring-desk-border"
                      : "bg-desk-accent/15 text-desk-accent"
                  }`}
                >
                  {fmt.badge}
                </span>
                <span
                  className={`truncate ${
                    fmt.isChatOnly ? "text-desk-muted" : "text-desk-ink/90"
                  }`}
                  title={fmt.title}
                >
                  {fmt.title}
                </span>
              </div>
              {!fmt.isChatOnly && (
                <div className="shrink-0 flex items-center gap-1">
                  {a.id && a.status === "confirmed" ? (
                    <span className="text-[0.6875rem] text-emerald-600">已入库</span>
                  ) : a.id && a.status === "reverted" ? (
                    <span className="text-[0.6875rem] text-desk-muted">已撤销</span>
                  ) : a.id ? (
                    <button
                      type="button"
                      onClick={() => onConfirm(a.id!)}
                      className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded bg-desk-accent text-desk-accentFg text-[0.6875rem] font-medium hover:opacity-90"
                    >
                      <Check className="w-2.5 h-2.5" /> 确认
                    </button>
                  ) : null}
                  {onInspect && (
                    <button
                      type="button"
                      onClick={onInspect}
                      className="text-[0.6875rem] text-desk-muted hover:text-desk-ink px-1"
                      title="查看详情"
                    >
                      详情
                    </button>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <div className="text-[0.75rem] font-semibold text-desk-accent flex items-center gap-1">
        <Sparkles className="w-3.5 h-3.5" /> 在线评审拆解建议
      </div>
      {actions.map((a, i) => {
        const fmt = formatStandardTriageItem(a, msgContent);
        return (
          <div
            key={a.id || i}
            className="flex flex-col gap-1.5 text-[0.75rem] bg-desk-surface rounded-lg px-3 py-2 border border-desk-border"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <span className="font-semibold text-desk-ink mr-1.5">
                  [{fmt.badge}]
                </span>
                <span className="text-desk-ink/90">{fmt.title}</span>
              </div>
              {!fmt.isChatOnly && a.id && (
                <div className="shrink-0 flex items-center gap-1">
                  {a.status === "confirmed" ? (
                    <>
                      <span className="text-[0.6875rem] text-emerald-600">已入库</span>
                      {a.created_entity_id && (
                        <button
                          type="button"
                          onClick={() => onRevert(a.id!)}
                          className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded border border-desk-border text-[0.6875rem] text-desk-muted hover:text-desk-ink"
                        >
                          <RotateCcw className="w-2.5 h-2.5" /> 撤销
                        </button>
                      )}
                    </>
                  ) : a.status === "reverted" ? (
                    <span className="text-[0.6875rem] text-desk-muted">已撤销</span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => onConfirm(a.id!)}
                      className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded bg-desk-accent text-desk-accentFg text-[0.6875rem] font-medium hover:opacity-90"
                    >
                      <Check className="w-2.5 h-2.5" /> 确认入库
                    </button>
                  )}
                </div>
              )}
            </div>
            {a.reason && (
              <div className="text-[0.75rem] text-desk-muted leading-relaxed">
                {a.reason}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

function LiveActivityCard({
  isActive,
  phase,
  actorLabel,
  startedAt,
  finishedAt,
  events,
  partialText,
  nowMs,
  onInspect,
  forceExpanded = false,
}: {
  isActive: boolean;
  phase?: string;
  actorLabel?: string;
  startedAt?: string;
  finishedAt?: string;
  events: Array<{ ts: string; kind: "status" | "tool" | "text" | "error"; text: string }>;
  partialText?: string;
  nowMs: number;
  onInspect?: () => void;
  forceExpanded?: boolean;
}) {
  const [hidden, setHidden] = useState(false);
  const [expanded, setExpanded] = useState(forceExpanded);
  const cardRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!expanded || forceExpanded) return;
    const handleOutside = (e: MouseEvent) => {
      if (cardRef.current && !cardRef.current.contains(e.target as Node)) {
        setExpanded(false);
      }
    };
    document.addEventListener("mousedown", handleOutside);
    return () => document.removeEventListener("mousedown", handleOutside);
  }, [expanded, forceExpanded]);

  const elapsedSec =
    startedAt && (isActive || finishedAt)
      ? Math.max(
          0,
          Math.round(
            ((isActive ? nowMs : new Date(finishedAt!).getTime()) -
              new Date(startedAt).getTime()) /
              1000
          )
        )
      : null;

  const visibleEvents = expanded ? events : events.slice(-3);
  const hasMore = events.length > 3;

  return (
    <div
      ref={cardRef}
      className="mt-2 max-w-xl rounded-xl border border-desk-border bg-desk-bg/70 overflow-hidden text-xs"
    >
      {/* Toggle / status bar */}
      <div
        role="button"
        tabIndex={0}
        onClick={() => {
          if (hidden) {
            setHidden(false);
          } else {
            setExpanded((v) => !v);
          }
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            if (hidden) setHidden(false);
            else setExpanded((v) => !v);
          }
        }}
        className="px-3 py-1.5 flex items-center justify-between gap-2 cursor-pointer hover:bg-desk-bg select-none"
      >
        <div className="flex items-center gap-2 min-w-0">
          <span
            className={`w-2 h-2 rounded-full shrink-0 ${
              isActive
                ? "bg-emerald-500 animate-pulse"
                : phase === "执行失败"
                  ? "bg-red-500"
                  : "bg-slate-400"
            }`}
          />
          <span className="font-medium text-desk-ink truncate">
            {actorLabel ? `${actorLabel} · ` : ""}
            {phase || (isActive ? "执行中…" : "过程记录")}
          </span>
          {elapsedSec !== null && (
            <span className="text-[11px] text-desk-muted shrink-0">{elapsedSec}s</span>
          )}
        </div>
        <div className="flex items-center gap-2 shrink-0 text-[11px] text-desk-muted">
          {!hidden && hasMore && (
            <span className="inline-flex items-center gap-0.5 text-desk-accent">
              {expanded ? "收起" : `展开全部 (${events.length})`}
              {expanded ? (
                <ChevronDown className="w-3 h-3" />
              ) : (
                <ChevronRight className="w-3 h-3" />
              )}
            </span>
          )}
          {onInspect && !forceExpanded && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onInspect();
              }}
              className="px-1.5 py-0.5 rounded border border-desk-border bg-desk-surface hover:text-desk-ink"
            >
              详情
            </button>
          )}
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setHidden((v) => !v);
              setExpanded(false);
            }}
            className="px-1.5 py-0.5 rounded border border-desk-border bg-desk-surface hover:text-desk-ink"
          >
            {hidden ? "显示" : "隐藏"}
          </button>
        </div>
      </div>

      {/* Body: default shows latest 3, expanded shows all, click outside collapses */}
      {!hidden && (visibleEvents.length > 0 || partialText) && (
        <div
          className={`px-3 py-2 border-t border-desk-border/60 space-y-1 ${
            expanded ? "max-h-72 overflow-y-auto" : ""
          }`}
        >
          {visibleEvents.map((ev, idx) => (
            <div
              key={`${ev.ts}-${idx}`}
              className={`flex items-start gap-2 text-[11px] leading-snug ${
                ev.kind === "error"
                  ? "text-red-600 dark:text-red-400"
                  : ev.kind === "tool"
                    ? "text-desk-accent"
                    : "text-desk-muted"
              }`}
            >
              <span className="shrink-0 opacity-60 font-mono">
                {new Date(ev.ts).toTimeString().slice(0, 8)}
              </span>
              <span className="break-words min-w-0">{ev.text}</span>
            </div>
          ))}
          {partialText && (
            <div className="mt-1.5 pt-1.5 border-t border-desk-border/50 text-xs text-desk-ink whitespace-pre-wrap break-words leading-relaxed">
              {partialText}
              {isActive && (
                <span className="inline-block w-1.5 h-3.5 ml-0.5 bg-desk-accent animate-pulse align-middle" />
              )}
            </div>
          )}
        </div>
      )}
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
  onStreamMessage,
}: CollabViewProps) {
  const [threadId, setThreadId] = useState("main");
  const [inspectedMsgId, setInspectedMsgId] = useState<string | null>(null);
  const [messages, setMessages] = useState<CollabMessage[]>([]);
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState("");
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [liveOverrides, setLiveOverrides] = useState<
    Record<
      string,
      {
        phase?: string;
        events: Array<{ ts: string; kind: "status" | "tool" | "text" | "error"; text: string }>;
        partialText: string;
        active: boolean;
      }
    >
  >({});

  // @mention autocomplete state
  const [mentionQuery, setMentionQuery] = useState<string | null>(null);
  const [mentionIndex, setMentionIndex] = useState(0);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const streamRef = useRef<HTMLDivElement | null>(null);
  const pinBottomUntilRef = useRef<number>(0);

  const jumpToBottom = useCallback(() => {
    const el = streamRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, []);

  const handleMediaLoad = useCallback(() => {
    const el = streamRef.current;
    if (!el) return;
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 220;
    if (Date.now() <= pinBottomUntilRef.current || nearBottom) {
      jumpToBottom();
    }
  }, [jumpToBottom]);

  const enabledMembers = useMemo<AiMemberProfile[]>(
    () => (settings.aiMembers ?? []).filter((m) => m.enabled !== false),
    [settings.aiMembers]
  );

  const mentionSuggestions = useMemo(() => {
    if (mentionQuery === null) return [];
    const q = mentionQuery.toLowerCase();
    const hideUnconfigured = settings.showUnconfiguredAi === false;
    return enabledMembers.filter((m) => {
      if (hideUnconfigured) {
        if (m.transport === "bot_webhook" && !(m.webhookUrl ?? "").trim()) return false;
        if (m.transport === "openai_api") {
          const pool = (settings.aiPools ?? []).find((p) => p.id === m.poolId);
          if (!pool || !pool.baseUrl.trim() || !pool.apiKey.trim()) return false;
        }
      }
      return (
        m.id.toLowerCase().includes(q) ||
        m.label.toLowerCase().includes(q) ||
        m.role.toLowerCase().includes(q) ||
        m.aliases.some((a) => a.toLowerCase().includes(q))
      );
    });
  }, [mentionQuery, enabledMembers, settings.showUnconfiguredAi, settings.aiPools]);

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
    pinBottomUntilRef.current = Date.now() + 2500;
    loadMessages();
  }, [loadMessages]);

  useEffect(() => {
    if (!inspectedMsgId) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setInspectedMsgId(null);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [inspectedMsgId]);

  useEffect(() => {
    setInspectedMsgId(null);
    pinBottomUntilRef.current = Date.now() + 2500;
  }, [threadId]);

  const inspectedMsg = useMemo(
    () => (inspectedMsgId ? messages.find((m) => m.id === inspectedMsgId) ?? null : null),
    [inspectedMsgId, messages]
  );

  useEffect(() => {
    if (messages.length === 0) return;
    const el = streamRef.current;
    const nearBottom = el
      ? el.scrollHeight - el.scrollTop - el.clientHeight < 220
      : true;
    if (Date.now() <= pinBottomUntilRef.current || nearBottom) {
      const raf = requestAnimationFrame(() => jumpToBottom());
      const t = window.setTimeout(jumpToBottom, 120);
      return () => {
        cancelAnimationFrame(raf);
        window.clearTimeout(t);
      };
    }
  }, [messages.length, threadId, jumpToBottom]);

  const hasInProgress = useMemo(
    () => messages.some((m) => m.dispatch_status === "in_progress"),
    [messages]
  );

  // Poll every 2s ONLY while an in_progress message exists (0 polling when idle)
  useEffect(() => {
    if (!hasInProgress || offline) return;
    const poll = window.setInterval(() => {
      void onFetchMessages({ threadId })
        .then((list) => setMessages(list))
        .catch(() => {});
    }, 2000);
    const tick = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => {
      window.clearInterval(poll);
      window.clearInterval(tick);
    };
  }, [hasInProgress, offline, onFetchMessages, threadId]);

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
    const match = /(?:^|\s)@([^\s@]*)$/.exec(before);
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
    const replaced = before.replace(/@([^\s@]*)$/, `@${member.id} `);
    setDraft(`${replaced}${after}`);
    setMentionQuery(null);
    window.setTimeout(() => textareaRef.current?.focus(), 0);
  };

  const handleSend = async () => {
    const content = draft.trim();
    if (!content || sending || offline) return;
    setSending(true);
    try {
      const mentions = Array.from(content.matchAll(/@([a-zA-Z0-9_-]+)/g)).map((m) =>
        m[1].toLowerCase()
      );
      const shouldStream =
        Boolean(onStreamMessage) &&
        mentions.some((id) =>
          enabledMembers.some(
            (m) =>
              m.transport === "openai_api" &&
              (m.id.toLowerCase() === id || m.aliases.some((a) => a.toLowerCase() === id))
          )
        );

      if (shouldStream && onStreamMessage) {
        setDraft("");
        setMentionQuery(null);
        await onStreamMessage(
          {
            thread_id: threadId,
            sender: "human",
            source: "web",
            device_name: settings.deviceName || "浏览器",
            content,
            stage: "proposal",
          },
          {
            onMessage: (msg) => {
              setMessages((prev) =>
                prev.some((m) => m.id === msg.id) ? prev : [...prev, msg]
              );
              if (msg.dispatch_status === "in_progress") {
                setLiveOverrides((prev) => ({
                  ...prev,
                  [msg.id]: {
                    phase: msg.metadata?.live?.phase || "连接中",
                    events: (msg.metadata?.live?.events as any) || [],
                    partialText: "",
                    active: true,
                  },
                }));
              }
            },
            onProgress: ({ message_id, event, phase }) => {
              setLiveOverrides((prev) => {
                const cur = prev[message_id] ?? { events: [], partialText: "", active: true };
                return {
                  ...prev,
                  [message_id]: {
                    ...cur,
                    phase: phase ?? cur.phase,
                    events: [...cur.events, event].slice(-40),
                    active: true,
                  },
                };
              });
            },
            onDelta: ({ message_id, text }) => {
              setLiveOverrides((prev) => {
                const cur = prev[message_id] ?? { events: [], partialText: "", active: true };
                return {
                  ...prev,
                  [message_id]: {
                    ...cur,
                    phase: "输出中",
                    partialText: cur.partialText + text,
                    active: true,
                  },
                };
              });
            },
            onComplete: ({ message, reply }) => {
              setLiveOverrides((prev) => {
                const next = { ...prev };
                delete next[message.id];
                return next;
              });
              setMessages((prev) => {
                const updated = prev.map((m) => (m.id === message.id ? message : m));
                if (reply && !updated.some((m) => m.id === reply.id)) {
                  return [...updated, reply];
                }
                return updated;
              });
            },
            onError: ({ message_id, error }) => {
              setLiveOverrides((prev) => {
                const next = { ...prev };
                delete next[message_id];
                return next;
              });
              onNotify(`流式响应失败：${error}`);
              void loadMessages();
            },
          }
        );
      } else {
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
      }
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
    <div className="h-full min-h-0 w-full flex bg-desk-surface overflow-hidden">
      {/* Left narrow channel sidebar */}
      <aside className="hidden md:flex h-full min-h-0 w-52 shrink-0 flex-col border-r border-desk-border bg-desk-bg/40">
        <div className="shrink-0 px-3 py-3 border-b border-desk-border text-[0.8125rem] font-semibold text-desk-ink">
          频道
        </div>
        <div className="flex-1 min-h-0 overflow-y-auto p-2 space-y-3">
          <button
            type="button"
            onClick={() => setThreadId("main")}
            className={`w-full flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[0.8125rem] transition-colors ${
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
                <div className="px-2.5 text-[0.6875rem] font-medium uppercase tracking-wider text-desk-muted">
                  {g.name}
                </div>
                {gProjects.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => setThreadId(p.id)}
                    className={`w-full flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[0.8125rem] transition-colors ${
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
          className="shrink-0 m-2 px-2.5 py-1.5 rounded-lg border border-desk-border text-[0.75rem] text-desk-muted hover:text-desk-ink hover:bg-desk-surface"
        >
          管理 AI 成员与通道
        </button>
      </aside>

      {/* Main chat pane */}
      <div className="flex-1 h-full min-h-0 flex flex-col min-w-0 overflow-hidden">
        {/* Minimal top bar */}
        <div className="shrink-0 px-4 py-2.5 border-b border-desk-border flex items-center justify-between gap-3">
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
        <div ref={streamRef} className="flex-1 min-h-0 overflow-y-auto px-4 py-3 space-y-1">
          {filteredMessages.length === 0 ? (
            <div className="h-full flex items-center justify-center text-xs text-desk-muted">
              暂无消息，输入 <code className="mx-1 px-1 rounded bg-desk-bg">@</code> 可直接呼叫设置中的 AI 成员
            </div>
          ) : (
            filteredMessages.map((msg) => {
              const lowerSender = (msg.sender || "").trim().toLowerCase();
              const matchedMember = enabledMembers.find(
                (m) =>
                  m.id.toLowerCase() === lowerSender ||
                  m.aliases.some((a) => a.toLowerCase() === lowerSender)
              );
              const isHuman = lowerSender === "human";
              const displayName = isHuman
                ? settings.humanDisplayName?.trim() || "我自己"
                : matchedMember?.label ||
                  resolveActorLabel(msg.sender, enabledMembers);
              const sourcePill = SOURCE_PILLS[msg.source];
              const parsedContent = parseLegacyCollabContent(msg);
              const hasAttachments = Boolean(msg.metadata?.attachments?.length);
              const mergedNodes = msg.metadata?.merged_chat?.nodes as
                | Array<Record<string, unknown>>
                | undefined;
              const hasMergedChat = Boolean(mergedNodes && mergedNodes.length > 0);
              const isInspected = inspectedMsgId === msg.id;
              const allTriage =
                (msg.metadata?.triage as CollabTriageAction[] | undefined) ?? [];
              const hasTriage = allTriage.length > 0;
              const showSender = settings.collabShowSender !== false;
              const showSource = settings.collabShowSource !== false && Boolean(sourcePill);
              const showTime = settings.collabShowTime !== false;
              const showMetaRow = showSender || showSource || showTime;
              return (
                <div
                  key={msg.id}
                  className={`group relative flex items-start gap-3 px-2.5 py-2 rounded-xl transition-colors ${
                    isHuman ? "flex-row-reverse" : ""
                  } ${
                    isInspected
                      ? "bg-desk-accent/5 ring-1 ring-desk-accent/25"
                      : "hover:bg-desk-bg/60"
                  }`}
                >
                  {/* Hover-only floating action bar */}
                  <div
                    className={`hidden group-hover:flex items-center gap-0.5 absolute ${
                      isHuman ? "left-2" : "right-2"
                    } -top-2.5 px-1 py-0.5 rounded-lg border border-desk-border bg-desk-surface shadow-sm z-10`}
                  >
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

                  {/* Avatar (WeChat & Feishu always use platform icon) */}
                  <EntityAvatar
                    hint={{
                      source: msg.source,
                      id: msg.sender,
                      label: displayName,
                      avatar: isHuman ? settings.humanAvatar : matchedMember?.avatar,
                      modelId: matchedMember?.modelId,
                    }}
                    settings={settings}
                    size="md"
                  />

                  {/* Body + optional right-side triage suggestion */}
                  <div
                    className={`flex-1 min-w-0 ${
                      !isHuman && hasTriage
                        ? "flex flex-col xl:flex-row xl:items-start gap-2.5"
                        : ""
                    }`}
                  >
                    <div
                      className={`min-w-0 ${
                        isHuman
                          ? "flex flex-1 flex-col items-end"
                          : hasTriage
                            ? "w-full max-w-lg xl:w-auto xl:min-w-0 xl:max-w-lg"
                            : "flex-1 max-w-2xl"
                      }`}
                    >
                      {showMetaRow && (
                        <div
                          className={`flex items-center gap-2 ${
                            isHuman ? "justify-end" : ""
                          }`}
                        >
                          {showSender && (
                            <span className="text-[0.8125rem] font-semibold text-desk-ink">
                              {displayName}
                            </span>
                          )}
                          {showSource && (
                            <span className="px-1.5 py-0.2 rounded text-[0.6875rem] bg-desk-bg border border-desk-border text-desk-muted">
                              {sourcePill}
                            </span>
                          )}
                          {showTime && (
                            <span className="text-[0.6875rem] text-desk-muted">
                              {formatDateTimeInTz(msg.created_at, settings.timeZone)}
                            </span>
                          )}
                        </div>
                      )}

                      {!hasMergedChat && parsedContent.text && (
                        <div
                          className={
                            isHuman
                              ? "mt-1 rounded-2xl rounded-tr-sm bg-desk-accent/10 border border-desk-accent/20 px-3.5 py-2 text-[0.8125rem] text-desk-ink whitespace-pre-wrap break-words leading-[1.6] max-w-2xl text-left"
                              : "mt-0.5 text-[0.8125rem] text-desk-ink/95 whitespace-pre-wrap break-words leading-[1.6]"
                          }
                        >
                          {parsedContent.text}
                        </div>
                      )}

                    {!hasAttachments && parsedContent.legacyImageCount > 0 && (
                      <div className="mt-1.5 inline-flex items-center gap-1.5 rounded-lg border border-desk-border bg-desk-bg px-2.5 py-1 text-xs text-desk-muted">
                        <ImageIcon className="w-3.5 h-3.5" />
                        <span>历史图片消息 × {parsedContent.legacyImageCount}</span>
                      </div>
                    )}

                    {parsedContent.isWechatZipPlaceholder && (
                      <div className="mt-1.5 inline-flex flex-wrap items-center gap-2 rounded-lg border border-desk-border bg-desk-bg px-2.5 py-1.5 text-xs text-desk-ink">
                        <FileText className="w-3.5 h-3.5 text-desk-muted" />
                        <span className="font-mono">{parsedContent.zipFileName}</span>
                        <span className="text-[0.6875rem] text-desk-muted">
                          旧版未解压 · 更新 VPS 微信服务后自动拆解
                        </span>
                      </div>
                    )}

                    {msg.metadata?.attachments && msg.metadata.attachments.length > 0 && (
                      <AttachmentStrip
                        attachments={msg.metadata.attachments as CollabAttachment[]}
                        settings={settings}
                        onPreviewImage={(url) => setLightboxUrl(url)}
                        onMediaLoad={handleMediaLoad}
                      />
                    )}

                    {hasMergedChat && mergedNodes && (
                      <button
                        type="button"
                        onClick={() => setInspectedMsgId(msg.id)}
                        className={`mt-1.5 w-full max-w-lg text-left rounded-xl border px-3 py-2.5 transition-colors ${
                          isInspected
                            ? "border-desk-accent bg-desk-accent/5"
                            : "border-desk-border bg-desk-bg/60 hover:bg-desk-bg"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <FileText className="w-3.5 h-3.5 text-desk-muted shrink-0" />
                            <span className="text-[0.8125rem] font-semibold text-desk-ink truncate">
                              {msg.metadata?.merged_chat?.title || "合并转发的聊天记录"}
                            </span>
                            <span className="shrink-0 rounded-full bg-desk-surface px-1.5 py-0.5 text-[0.6875rem] font-medium text-desk-muted ring-1 ring-desk-border">
                              {mergedNodes.length} 条
                            </span>
                          </div>
                          <span className="shrink-0 text-[0.6875rem] text-desk-accent font-medium">
                            {isInspected ? "查看中" : "点击查看 →"}
                          </span>
                        </div>
                        <div className="mt-1 space-y-0.5 pl-5">
                          {mergedNodes.slice(0, 2).map((n, i) => {
                            const { sender, content } = normalizeChatNode(n);
                            return (
                              <div key={i} className="text-[0.75rem] text-desk-muted truncate">
                                {sender}: {content}
                              </div>
                            );
                          })}
                        </div>
                      </button>
                    )}

                    {(() => {
                      const ov = liveOverrides[msg.id];
                      const live = msg.metadata?.live;
                      if (!ov && !live && msg.dispatch_status !== "in_progress") return null;
                      const isActive = Boolean(ov?.active || msg.dispatch_status === "in_progress");
                      const actorId = live?.actor || msg.mentions?.[0];
                      const actorLabel = actorId
                        ? resolveActorLabel(actorId, enabledMembers)
                        : undefined;
                      return (
                        <LiveActivityCard
                          isActive={isActive}
                          phase={
                            !isActive && (msg.dispatch_status === "review" || msg.dispatch_status === "done")
                              ? "已回复"
                              : !isActive && msg.dispatch_status === "failed"
                                ? "执行失败"
                                : ov?.phase || live?.phase
                          }
                          actorLabel={actorLabel}
                          startedAt={live?.started_at || msg.created_at}
                          finishedAt={
                            isActive
                              ? undefined
                              : live?.finished_at ||
                                (live?.updated_at && live.updated_at !== live.started_at
                                  ? live.updated_at
                                  : undefined)
                          }
                          events={
                            ov?.events ??
                            ((live?.events as Array<{
                              ts: string;
                              kind: "status" | "tool" | "text" | "error";
                              text: string;
                            }>) || [])
                          }
                          partialText={ov?.partialText || live?.partial_text}
                          nowMs={nowMs}
                          onInspect={() => setInspectedMsgId(msg.id)}
                        />
                      );
                    })()}

                    {renderReactionBar(msg)}
                    </div>

                    {hasTriage && (
                      <div
                        className={
                          isHuman
                            ? "mt-1.5 w-full max-w-sm self-end"
                            : "xl:w-[300px] xl:shrink-0 xl:self-center"
                        }
                      >
                        <TriageSuggestionCard
                          actions={allTriage}
                          msgContent={msg.content}
                          onInspect={() => setInspectedMsgId(msg.id)}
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
                      </div>
                    )}
                  </div>
                </div>
              );
            })
          )}
          <div ref={bottomRef} />
        </div>

        {/* Single Slack composer with @ autocomplete popup */}
        <div className="shrink-0 p-3 border-t border-desk-border relative bg-desk-surface">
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
                    {m.aliases.length > 0 && (
                      <span className="ml-1.5 text-desk-muted">{m.aliases.join(", ")}</span>
                    )}
                    {m.role && (
                      <span className="ml-1.5 text-[11px] text-desk-muted">· {m.role}</span>
                    )}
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
              className="flex-1 bg-transparent resize-none outline-none text-[0.8125rem] text-desk-ink placeholder:text-desk-muted"
            />
            <button
              type="button"
              onClick={handleSend}
              disabled={!draft.trim() || sending || offline}
              className="p-2 rounded-lg bg-desk-accent text-desk-accentFg disabled:opacity-40 hover:opacity-90 shrink-0"
              title="发送"
            >
              <Send className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>

      {/* Right Inspector Panel */}
      {inspectedMsg && (() => {
        const lowerSender = (inspectedMsg.sender || "").trim().toLowerCase();
        const matchedMember = enabledMembers.find(
          (m) =>
            m.id.toLowerCase() === lowerSender ||
            m.aliases.some((a) => a.toLowerCase() === lowerSender)
        );
        const isHuman = lowerSender === "human";
        const displayName = isHuman
          ? settings.humanDisplayName?.trim() || "我自己"
          : matchedMember?.label || resolveActorLabel(inspectedMsg.sender, enabledMembers);
        const sourcePill = SOURCE_PILLS[inspectedMsg.source];
        const parsedContent = parseLegacyCollabContent(inspectedMsg);
        const mergedNodes = inspectedMsg.metadata?.merged_chat?.nodes as
          | Array<Record<string, unknown>>
          | undefined;
        const hasMergedChat = Boolean(mergedNodes && mergedNodes.length > 0);
        const ov = liveOverrides[inspectedMsg.id];
        const live = inspectedMsg.metadata?.live;
        const hasLive = Boolean(ov || live || inspectedMsg.dispatch_status === "in_progress");
        const isActive = Boolean(ov?.active || inspectedMsg.dispatch_status === "in_progress");
        const actorId = live?.actor || inspectedMsg.mentions?.[0];
        const actorLabel = actorId ? resolveActorLabel(actorId, enabledMembers) : undefined;

        const viewerMode = settings.collabRecordViewer || "drawer";
        const inspectorContent = (
          <>
            <div className="px-4 py-2.5 border-b border-desk-border flex items-center justify-between gap-2 bg-desk-surface shrink-0">
              <span className="text-[0.8125rem] font-semibold text-desk-ink">
                消息详情
              </span>
              <button
                type="button"
                onClick={() => setInspectedMsgId(null)}
                className="p-1 rounded-lg text-desk-muted hover:text-desk-ink hover:bg-desk-bg"
                title="关闭详情"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-4 space-y-4">
              <div className="flex items-center gap-2.5">
                <EntityAvatar
                  hint={{
                    source: inspectedMsg.source,
                    id: inspectedMsg.sender,
                    label: displayName,
                    avatar: isHuman ? settings.humanAvatar : matchedMember?.avatar,
                    modelId: matchedMember?.modelId,
                  }}
                  settings={settings}
                  size="md"
                />
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="text-[0.8125rem] font-semibold text-desk-ink truncate">
                      {displayName}
                    </span>
                    {sourcePill && (
                      <span className="px-1.5 py-0.2 rounded text-[0.6875rem] bg-desk-surface border border-desk-border text-desk-muted">
                        {sourcePill}
                      </span>
                    )}
                  </div>
                  <div className="text-[0.6875rem] text-desk-muted">
                    {formatDateTimeInTz(inspectedMsg.created_at, settings.timeZone)}
                  </div>
                </div>
              </div>

              {!hasMergedChat && parsedContent.text && (
                <div className="text-[0.8125rem] text-desk-ink/95 whitespace-pre-wrap break-words leading-[1.6] rounded-xl border border-desk-border bg-desk-surface p-3">
                  {parsedContent.text}
                </div>
              )}

              {(() => {
                const allAtts = (inspectedMsg.metadata?.attachments ?? []) as CollabAttachment[];
                const imgAtts = allAtts.filter((a) => a.kind === "image");
                const otherAtts = allAtts.filter((a) => a.kind !== "image");
                const usedImgIdx =
                  hasMergedChat && mergedNodes
                    ? findUsedImageIndices(mergedNodes, imgAtts.length)
                    : new Set<number>();
                const remainingAtts = hasMergedChat
                  ? [...otherAtts, ...imgAtts.filter((_, i) => !usedImgIdx.has(i))]
                  : allAtts;
                return (
                  <>
                    {remainingAtts.length > 0 && (
                      <div className="space-y-1.5">
                        <div className="text-[0.75rem] font-semibold text-desk-ink">
                          {hasMergedChat ? "其他附件" : "附件"}
                        </div>
                        <AttachmentStrip
                          attachments={remainingAtts}
                          settings={settings}
                          onPreviewImage={(url) => setLightboxUrl(url)}
                        />
                      </div>
                    )}

                    {hasMergedChat && mergedNodes && (
                      <MergedChatCard
                        title={inspectedMsg.metadata?.merged_chat?.title}
                        nodes={mergedNodes}
                        defaultExpanded={true}
                        imageAttachments={imgAtts}
                        settings={settings}
                        onPreviewImage={(url) => setLightboxUrl(url)}
                      />
                    )}
                  </>
                );
              })()}

              {inspectedMsg.metadata?.triage && inspectedMsg.metadata.triage.length > 0 && (
                <TriageSuggestionCard
                  actions={inspectedMsg.metadata.triage as CollabTriageAction[]}
                  msgContent={inspectedMsg.content}
                  detailed={true}
                  onConfirm={async (actionId) => {
                    if (!onConfirmTriage) return;
                    const updated = await onConfirmTriage(inspectedMsg.id, actionId);
                    setMessages((prev) =>
                      prev.map((m) => (m.id === updated.id ? updated : m))
                    );
                  }}
                  onRevert={async (actionId) => {
                    if (!onRevertTriage) return;
                    const updated = await onRevertTriage(inspectedMsg.id, actionId);
                    setMessages((prev) =>
                      prev.map((m) => (m.id === updated.id ? updated : m))
                    );
                  }}
                />
              )}

              {hasLive && (
                <LiveActivityCard
                  isActive={isActive}
                  phase={
                    !isActive &&
                    (inspectedMsg.dispatch_status === "review" ||
                      inspectedMsg.dispatch_status === "done")
                      ? "已回复"
                      : !isActive && inspectedMsg.dispatch_status === "failed"
                        ? "执行失败"
                        : ov?.phase || live?.phase
                  }
                  actorLabel={actorLabel}
                  startedAt={live?.started_at || inspectedMsg.created_at}
                  finishedAt={
                    isActive
                      ? undefined
                      : live?.finished_at ||
                        (live?.updated_at && live.updated_at !== live.started_at
                          ? live.updated_at
                          : undefined)
                  }
                  events={
                    ov?.events ??
                    ((live?.events as Array<{
                      ts: string;
                      kind: "status" | "tool" | "text" | "error";
                      text: string;
                    }>) || [])
                  }
                  partialText={ov?.partialText || live?.partial_text}
                  nowMs={nowMs}
                  forceExpanded={true}
                />
              )}
            </div>
          </>
        );

        if (viewerMode === "modal") {
          return (
            <div
              className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/35 p-4"
              onClick={() => setInspectedMsgId(null)}
            >
              <div
                onClick={(e) => e.stopPropagation()}
                className="animate-desk-pop-in flex max-h-[82vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-desk-border bg-desk-surface shadow-2xl"
              >
                {inspectorContent}
              </div>
            </div>
          );
        }

        return (
          <aside className="w-full md:w-[380px] xl:w-[420px] h-full min-h-0 shrink-0 border-l border-desk-border bg-desk-bg/35 flex flex-col overflow-hidden">
            {inspectorContent}
          </aside>
        );
      })()}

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
