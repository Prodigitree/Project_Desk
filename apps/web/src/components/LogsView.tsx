import { useEffect, useMemo, useState } from "react";
import { Bot, Copy, Check, Search, User } from "lucide-react";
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
  const [query, setQuery] = useState("");
  const [copiedId, setCopiedId] = useState<string | null>(null);

  useEffect(() => {
    if (layer === "ai" && !offline && aiLogs.length === 0) {
      void onLoadAiLogs();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layer, offline]);

  const filteredReadable = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return readableLogs;
    return readableLogs.filter((l) =>
      `${l.actor} ${l.entity_type} ${l.summary}`.toLowerCase().includes(q)
    );
  }, [readableLogs, query]);

  const filteredAi = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return aiLogs;
    return aiLogs.filter((l) =>
      `${l.actor} ${l.action} ${l.entity_type} ${l.before_json ?? ""} ${l.after_json ?? ""}`
        .toLowerCase()
        .includes(q)
    );
  }, [aiLogs, query]);

  const handleCopy = async (id: string, text: string) => {
    await navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1800);
  };

  return (
    <div className="mx-auto max-w-6xl space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <div className="flex rounded-lg bg-slate-100 p-0.5 text-xs dark:bg-slate-800">
          <button
            onClick={() => setLayer("readable")}
            className={`inline-flex items-center gap-1.5 rounded-md px-3.5 py-1.5 font-medium transition ${
              layer === "readable"
                ? "bg-white text-slate-900 shadow-sm dark:bg-slate-900 dark:text-slate-100"
                : "text-slate-500"
            }`}
          >
            <User className="h-3.5 w-3.5" />
            可读日志（给人看）
          </button>
          <button
            onClick={() => setLayer("ai")}
            className={`inline-flex items-center gap-1.5 rounded-md px-3.5 py-1.5 font-medium transition ${
              layer === "ai"
                ? "bg-white text-slate-900 shadow-sm dark:bg-slate-900 dark:text-slate-100"
                : "text-slate-500"
            }`}
          >
            <Bot className="h-3.5 w-3.5" />
            原始 AI 日志（直接展开原文）
          </button>
        </div>

          <div className="relative min-w-[200px] flex-1 max-w-sm">
            <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="筛选操作者、动作或内容..."
              className="w-full rounded-xl border border-slate-200 bg-slate-50 py-1.5 pl-8 pr-3 text-xs outline-none focus:border-sky-500 focus:bg-white dark:border-slate-700 dark:bg-slate-800"
            />
          </div>
          <span className="rounded-lg bg-slate-100 px-2 py-1 text-[10px] font-medium text-slate-500 dark:bg-slate-800 dark:text-slate-400">
            时区：{settings.timeZone}
          </span>
      </div>

      {layer === "readable" ? (
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
          <table className="w-full border-collapse text-left text-xs">
            <thead className="border-b border-slate-200 bg-slate-50 text-slate-500 dark:border-slate-800 dark:bg-slate-800/50">
              <tr>
                <th className="w-36 px-4 py-2.5 font-medium">时间</th>
                <th className="w-32 px-3 py-2.5 font-medium">操作者</th>
                <th className="w-28 px-3 py-2.5 font-medium">类型</th>
                <th className="px-4 py-2.5 font-medium">完整变更摘要</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {filteredReadable.map((l) => (
                <tr key={l.id} className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40">
                  <td className="px-4 py-2.5 font-mono text-[11px] text-slate-400">
                    {formatDateTimeInTz(l.created_at, settings.timeZone, "full")}
                  </td>
                  <td className="px-3 py-2.5">
                    <span className="rounded-full bg-indigo-50 px-2.5 py-0.5 text-[11px] font-medium text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300">
                      {resolveActorLabel(l.actor, settings.actorProfiles)}
                    </span>
                  </td>
                  <td className="px-3 py-2.5 text-slate-500">{l.entity_type}</td>
                  <td className="px-4 py-2.5 text-[13px] text-slate-800 dark:text-slate-200">
                    {l.summary}
                  </td>
                </tr>
              ))}
              {filteredReadable.length === 0 && (
                <tr>
                  <td colSpan={4} className="py-12 text-center text-slate-400">
                    暂无日志记录
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="space-y-3">
          {filteredAi.map((l) => {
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
            return (
              <article
                key={l.id}
                className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-4 py-2 text-xs dark:border-slate-800 dark:bg-slate-800/60">
                  <div className="flex flex-wrap items-center gap-2 font-mono text-[11px]">
                    <span className="text-slate-500">
                      {formatDateTimeInTz(l.created_at, settings.timeZone, "full")}
                    </span>
                    <span className="rounded-full bg-indigo-100 px-2 py-0.5 font-sans font-medium text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300">
                      {resolveActorLabel(l.actor, settings.actorProfiles)}
                    </span>
                    <span className="font-semibold text-slate-900 dark:text-slate-100">
                      {l.action}
                    </span>
                    <span className="text-slate-400">
                      {l.entity_type}:{l.entity_id}
                    </span>
                  </div>
                  <button
                    onClick={() => void handleCopy(l.id, payloadText)}
                    className="inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] text-slate-500 hover:bg-slate-200/70 dark:hover:bg-slate-700"
                  >
                    {copiedId === l.id ? (
                      <Check className="h-3 w-3 text-emerald-500" />
                    ) : (
                      <Copy className="h-3 w-3" />
                    )}
                    {copiedId === l.id ? "已复制" : "复制"}
                  </button>
                </div>
                <pre className="scrollbar-thin max-h-96 overflow-auto bg-slate-950 p-4 font-mono text-[11px] leading-relaxed text-slate-100">
                  {payloadText}
                </pre>
              </article>
            );
          })}
          {filteredAi.length === 0 && (
            <div className="rounded-xl border border-dashed border-slate-300 py-12 text-center text-xs text-slate-400 dark:border-slate-700">
              {offline ? "离线只读模式无法拉取完整 AI 日志" : "暂无原始 AI 日志"}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
