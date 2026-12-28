import { useEffect, useMemo, useState } from "react";
import {
  Bot,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Search,
  User,
} from "lucide-react";
import type { AiLog, AppSettings, ReadableLog } from "../lib/types";
import { resolveActorLabel } from "../lib/types";
import { formatDateTimeInTz } from "../lib/time";

interface LogsViewProps {
  readableLogs: ReadableLog[];
  aiLogs: AiLog[];
  settings: AppSettings;
  offline: boolean;
  onLoadAiLogs: () => Promise<void>;
}

const ENTITY_FILTERS: { key: string; label: string }[] = [
  { key: "all", label: "全部" },
  { key: "task", label: "任务" },
  { key: "project", label: "项目" },
  { key: "collab", label: "协作" },
  { key: "memory", label: "记忆" },
  { key: "calendar", label: "日历" },
];

const ENTITY_BADGE: Record<string, string> = {
  task: "bg-sky-50 text-sky-700 dark:bg-sky-950/60 dark:text-sky-300",
  project: "bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300",
  group: "bg-violet-50 text-violet-700 dark:bg-violet-950/60 dark:text-violet-300",
  collab: "bg-amber-50 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300",
  memory: "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300",
  event: "bg-rose-50 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300",
  calendar: "bg-rose-50 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300",
};

function matchesEntityFilter(entityType: string, filterKey: string): boolean {
  if (filterKey === "all") return true;
  const norm = entityType.toLowerCase();
  if (filterKey === "calendar") return norm.includes("calendar") || norm.includes("event") || norm.includes("day");
  if (filterKey === "project") return norm.includes("project") || norm.includes("group") || norm.includes("decision");
  return norm.includes(filterKey);
}

function formatJson(raw: string | null | undefined): string {
  if (!raw) return "null";
  try {
    return JSON.stringify(JSON.parse(raw), null, 2);
  } catch {
    return raw;
  }
}

export function LogsView({
  readableLogs,
  aiLogs,
  settings,
  offline,
  onLoadAiLogs,
}: LogsViewProps) {
  const [layer, setLayer] = useState<"readable" | "ai">("readable");
  const [entityFilter, setEntityFilter] = useState("all");
  const [query, setQuery] = useState("");
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});

  useEffect(() => {
    if (layer === "ai" && !offline && aiLogs.length === 0) {
      void onLoadAiLogs();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layer, offline]);

  const filteredReadable = useMemo(() => {
    const q = query.trim().toLowerCase();
    return readableLogs.filter((l) => {
      if (!matchesEntityFilter(l.entity_type, entityFilter)) return false;
      if (!q) return true;
      return `${l.actor} ${l.entity_type} ${l.summary}`.toLowerCase().includes(q);
    });
  }, [readableLogs, entityFilter, query]);

  const filteredAi = useMemo(() => {
    const q = query.trim().toLowerCase();
    return aiLogs.filter((l) => {
      if (!matchesEntityFilter(l.entity_type, entityFilter)) return false;
      if (!q) return true;
      return `${l.actor} ${l.action} ${l.entity_type} ${l.before_json ?? ""} ${l.after_json ?? ""}`
        .toLowerCase()
        .includes(q);
    });
  }, [aiLogs, entityFilter, query]);

  const handleCopy = async (id: string, text: string) => {
    await navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1800);
  };

  const toggleExpand = (id: string) => {
    setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  return (
    <div className="mx-auto max-w-6xl space-y-4">
      {/* Toolbar */}
      <div className="desk-glass flex flex-col gap-3 rounded-2xl border border-desk-border p-3.5 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex rounded-xl border border-desk-border bg-desk-surfaceMuted p-0.5 text-xs">
            <button
              type="button"
              onClick={() => setLayer("readable")}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 font-medium transition ${
                layer === "readable"
                  ? "bg-desk-surface text-desk-ink shadow-sm ring-1 ring-desk-border"
                  : "text-desk-muted hover:text-desk-ink"
              }`}
            >
              <User className="h-3.5 w-3.5" />
              可读日志
            </button>
            <button
              type="button"
              onClick={() => setLayer("ai")}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 font-medium transition ${
                layer === "ai"
                  ? "bg-desk-surface text-desk-ink shadow-sm ring-1 ring-desk-border"
                  : "text-desk-muted hover:text-desk-ink"
              }`}
            >
              <Bot className="h-3.5 w-3.5" />
              原始 AI 日志
            </button>
          </div>

          <div className="relative min-w-[200px] max-w-sm flex-1">
            <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-desk-muted" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="筛选操作者、动作或内容..."
              className="w-full rounded-xl border border-desk-border bg-desk-surface py-1.5 pl-8 pr-3 text-xs text-desk-ink outline-none focus:border-sky-500 focus:ring-2 focus:ring-sky-500/20"
            />
          </div>

          <span className="rounded-xl border border-desk-border bg-desk-surfaceMuted px-2.5 py-1 text-[11px] font-medium text-desk-muted">
            时区：{settings.timeZone}
          </span>
        </div>

        {/* Entity Filter Pills */}
        <div className="flex flex-wrap items-center gap-1.5">
          {ENTITY_FILTERS.map((f) => {
            const active = entityFilter === f.key;
            return (
              <button
                key={f.key}
                type="button"
                onClick={() => setEntityFilter(f.key)}
                className={`rounded-full px-3 py-1 text-[11px] font-medium transition ${
                  active
                    ? "bg-desk-accent text-desk-accentFg shadow-sm"
                    : "border border-desk-border bg-desk-surface text-desk-muted hover:text-desk-ink"
                }`}
              >
                {f.label}
              </button>
            );
          })}
          <span className="ml-auto text-[11px] text-desk-muted">
            共 {layer === "readable" ? filteredReadable.length : filteredAi.length} 条
          </span>
        </div>
      </div>

      {layer === "readable" ? (
        <div className="overflow-hidden rounded-2xl border border-desk-border bg-desk-surface shadow-sm">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] border-collapse text-left text-xs">
              <thead className="border-b border-desk-border bg-desk-surfaceMuted/80 text-desk-muted">
                <tr>
                  <th className="w-40 px-4 py-2.5 font-medium">时间</th>
                  <th className="w-36 px-3 py-2.5 font-medium">操作者</th>
                  <th className="w-28 px-3 py-2.5 font-medium">类型</th>
                  <th className="px-4 py-2.5 font-medium">完整变更摘要</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-desk-border/60">
                {filteredReadable.map((l) => {
                  const badgeCls =
                    ENTITY_BADGE[l.entity_type.toLowerCase()] ??
                    "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300";
                  return (
                    <tr
                      key={l.id}
                      className="transition hover:bg-desk-surfaceMuted/60"
                    >
                      <td className="px-4 py-3 font-mono text-[11px] tabular-nums text-desk-muted">
                        {formatDateTimeInTz(l.created_at, settings.timeZone, "full")}
                      </td>
                      <td className="px-3 py-3">
                        <span className="inline-flex rounded-full bg-indigo-50 px-2.5 py-0.5 text-[11px] font-medium text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300">
                          {resolveActorLabel(l.actor, settings.actorProfiles)}
                        </span>
                      </td>
                      <td className="px-3 py-3">
                        <span className={`inline-flex rounded-md px-2 py-0.5 text-[11px] font-medium ${badgeCls}`}>
                          {l.entity_type}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-[13px] leading-relaxed text-desk-ink">
                        {l.summary}
                      </td>
                    </tr>
                  );
                })}
                {filteredReadable.length === 0 && (
                  <tr>
                    <td colSpan={4} className="py-12 text-center text-desk-muted">
                      暂无日志记录
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="space-y-2.5">
          {filteredAi.map((l) => {
            const expanded = Boolean(expandedIds[l.id]);
            const payloadText = JSON.stringify(
              {
                id: l.id,
                created_at: l.created_at,
                actor: l.actor,
                action: l.action,
                entity: `${l.entity_type}:${l.entity_id}`,
                before: l.before_json ? JSON.parse(formatJson(l.before_json)) : null,
                after: l.after_json ? JSON.parse(formatJson(l.after_json)) : null,
                context: l.context_json ? JSON.parse(formatJson(l.context_json)) : null,
              },
              null,
              2
            );
            const badgeCls =
              ENTITY_BADGE[l.entity_type.toLowerCase()] ??
              "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300";

            return (
              <article
                key={l.id}
                className="overflow-hidden rounded-2xl border border-desk-border bg-desk-surface shadow-sm"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-xs transition hover:bg-desk-surfaceMuted/50">
                  <button
                    type="button"
                    onClick={() => toggleExpand(l.id)}
                    className="flex min-w-0 flex-1 flex-wrap items-center gap-2 text-left"
                  >
                    {expanded ? (
                      <ChevronDown className="h-4 w-4 shrink-0 text-desk-muted" />
                    ) : (
                      <ChevronRight className="h-4 w-4 shrink-0 text-desk-muted" />
                    )}
                    <span className="font-mono text-[11px] tabular-nums text-desk-muted">
                      {formatDateTimeInTz(l.created_at, settings.timeZone, "full")}
                    </span>
                    <span className="rounded-full bg-indigo-50 px-2.5 py-0.5 text-[11px] font-medium text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300">
                      {resolveActorLabel(l.actor, settings.actorProfiles)}
                    </span>
                    <span className={`rounded-md px-2 py-0.5 text-[11px] font-medium ${badgeCls}`}>
                      {l.entity_type}
                    </span>
                    <span className="font-mono text-[11px] font-semibold text-desk-ink">
                      {l.action}
                    </span>
                    <span className="truncate font-mono text-[11px] text-desk-muted">
                      {l.entity_id}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleCopy(l.id, payloadText)}
                    className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-desk-border bg-desk-surface px-2.5 py-1 text-[11px] font-medium text-desk-muted hover:text-desk-ink"
                  >
                    {copiedId === l.id ? (
                      <Check className="h-3 w-3 text-emerald-500" />
                    ) : (
                      <Copy className="h-3 w-3" />
                    )}
                    {copiedId === l.id ? "已复制" : "复制 JSON"}
                  </button>
                </div>

                {expanded && (
                  <div className="grid gap-3 border-t border-desk-border bg-desk-surfaceMuted/40 p-4 md:grid-cols-2">
                    <div className="space-y-1">
                      <div className="text-[11px] font-semibold text-desk-muted">Before</div>
                      <pre className="scrollbar-thin max-h-64 overflow-auto rounded-xl bg-slate-950 p-3 font-mono text-[11px] leading-relaxed text-slate-200">
                        {formatJson(l.before_json)}
                      </pre>
                    </div>
                    <div className="space-y-1">
                      <div className="text-[11px] font-semibold text-desk-muted">After</div>
                      <pre className="scrollbar-thin max-h-64 overflow-auto rounded-xl bg-slate-950 p-3 font-mono text-[11px] leading-relaxed text-emerald-200">
                        {formatJson(l.after_json)}
                      </pre>
                    </div>
                    {l.context_json && (
                      <div className="space-y-1 md:col-span-2">
                        <div className="text-[11px] font-semibold text-desk-muted">Context</div>
                        <pre className="scrollbar-thin max-h-48 overflow-auto rounded-xl bg-slate-950 p-3 font-mono text-[11px] leading-relaxed text-sky-200">
                          {formatJson(l.context_json)}
                        </pre>
                      </div>
                    )}
                  </div>
                )}
              </article>
            );
          })}
          {filteredAi.length === 0 && (
            <div className="rounded-2xl border border-dashed border-desk-border bg-desk-surface py-12 text-center text-xs text-desk-muted">
              {offline ? "离线只读模式无法拉取完整 AI 日志" : "暂无原始 AI 日志"}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
