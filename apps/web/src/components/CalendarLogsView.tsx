import { useState } from "react";
import { CalendarDays, Plus, Trash2, Bot, User } from "lucide-react";
import type { AiLog, DayInfo, ReadableLog, ScheduleEvent } from "../lib/types";
import { EVENT_TYPE_LABELS } from "../lib/types";
import type { EventType, OverrideDayType } from "@project-desk/shared";

interface CalendarLogsViewProps {
  days: DayInfo[];
  events: ScheduleEvent[];
  readableLogs: ReadableLog[];
  aiLogs: AiLog[];
  offline: boolean;
  onSetOverride: (date: string, dayType: OverrideDayType, note: string) => Promise<void>;
  onClearOverride: (date: string) => Promise<void>;
  onCreateEvent: (input: {
    title: string;
    event_type: EventType;
    start_at: string;
    notes: string;
  }) => Promise<void>;
  onDeleteEvent: (id: string) => Promise<void>;
  onLoadAiLogs: () => Promise<void>;
}

export function CalendarLogsView({
  days,
  events,
  readableLogs,
  aiLogs,
  offline,
  onSetOverride,
  onClearOverride,
  onCreateEvent,
  onDeleteEvent,
  onLoadAiLogs,
}: CalendarLogsViewProps) {
  const [selectedDay, setSelectedDay] = useState<DayInfo | null>(null);
  const [overrideType, setOverrideType] = useState<OverrideDayType>("leave");
  const [overrideNote, setOverrideNote] = useState("");

  const [evTitle, setEvTitle] = useState("");
  const [evType, setEvType] = useState<EventType>("meeting");
  const [evStart, setEvStart] = useState("");
  const [evNotes, setEvNotes] = useState("");

  const [logLayer, setLogLayer] = useState<"readable" | "ai">("readable");

  const switchLayer = async (layer: "readable" | "ai") => {
    setLogLayer(layer);
    if (layer === "ai" && aiLogs.length === 0) {
      await onLoadAiLogs();
    }
  };

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      {/* 14-day Workday Strip */}
      <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <div className="mb-3 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <CalendarDays className="h-4 w-4 text-sky-500" />
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              近期 14 天工作日（点任意日期可手动覆盖请假/工作日）
            </h2>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2 sm:grid-cols-7">
          {days.map((d) => {
            const isSelected = selectedDay?.date === d.date;
            const style = d.is_overridden
              ? "border-amber-300 bg-amber-50 dark:border-amber-700 dark:bg-amber-950/40"
              : d.is_workday
                ? "border-slate-200 bg-slate-50/70 dark:border-slate-800 dark:bg-slate-800/40"
                : "border-emerald-200 bg-emerald-50/70 dark:border-emerald-900 dark:bg-emerald-950/30";
            return (
              <button
                key={d.date}
                onClick={() => {
                  setSelectedDay(d);
                  setOverrideType(d.day_type === "workday" ? "leave" : "workday");
                  setOverrideNote(d.override_note || "");
                }}
                className={`flex flex-col items-start rounded-lg border p-2 text-left transition ${style} ${
                  isSelected ? "ring-2 ring-sky-500" : "hover:border-slate-300"
                }`}
              >
                <div className="flex w-full items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                  <span>{d.date.slice(5)}</span>
                  <span>{d.weekday_label}</span>
                </div>
                <span
                  className={`mt-1 text-xs font-semibold ${
                    d.is_workday
                      ? "text-slate-800 dark:text-slate-200"
                      : d.day_type === "leave"
                        ? "text-amber-700 dark:text-amber-300"
                        : "text-emerald-700 dark:text-emerald-300"
                  }`}
                >
                  {d.label}
                </span>
              </button>
            );
          })}
        </div>

        {selectedDay && !offline && (
          <div className="mt-3 flex flex-wrap items-center gap-2 rounded-lg bg-slate-100 p-3 dark:bg-slate-800">
            <span className="text-xs font-medium text-slate-700 dark:text-slate-200">
              覆盖 {selectedDay.date}：
            </span>
            <select
              value={overrideType}
              onChange={(e) => setOverrideType(e.target.value as OverrideDayType)}
              className="rounded border border-slate-300 bg-white px-2 py-1 text-xs dark:border-slate-600 dark:bg-slate-900"
            >
              <option value="leave">请假（非工作日）</option>
              <option value="workday">工作日</option>
              <option value="rest">休息</option>
              <option value="holiday">节假日</option>
            </select>
            <input
              value={overrideNote}
              onChange={(e) => setOverrideNote(e.target.value)}
              placeholder="备注（如：考试请假）"
              className="w-44 rounded border border-slate-300 bg-white px-2 py-1 text-xs outline-none dark:border-slate-600 dark:bg-slate-900"
            />
            <button
              onClick={async () => {
                await onSetOverride(selectedDay.date, overrideType, overrideNote.trim());
                setSelectedDay(null);
              }}
              className="rounded bg-slate-900 px-3 py-1 text-xs font-medium text-white dark:bg-sky-500 dark:text-slate-950"
            >
              保存覆盖
            </button>
            {selectedDay.is_overridden && (
              <button
                onClick={async () => {
                  await onClearOverride(selectedDay.date);
                  setSelectedDay(null);
                }}
                className="rounded border border-slate-300 px-2.5 py-1 text-xs text-slate-600 hover:bg-white dark:border-slate-600 dark:text-slate-300"
              >
                恢复默认
              </button>
            )}
            <button
              onClick={() => setSelectedDay(null)}
              className="ml-auto text-xs text-slate-500"
            >
              关闭
            </button>
          </div>
        )}
      </section>

      {/* Fixed Schedule Events */}
      <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <h2 className="mb-3 text-sm font-semibold text-slate-900 dark:text-slate-100">
          确定时间日程（会议 / 考试）
        </h2>

        {!offline && (
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!evTitle.trim() || !evStart.trim()) return;
              await onCreateEvent({
                title: evTitle.trim(),
                event_type: evType,
                start_at: evStart.trim(),
                notes: evNotes.trim(),
              });
              setEvTitle("");
              setEvStart("");
              setEvNotes("");
            }}
            className="mb-4 flex flex-wrap items-center gap-2"
          >
            <input
              value={evTitle}
              onChange={(e) => setEvTitle(e.target.value)}
              placeholder="事件标题（如：第一场考试）"
              className="flex-1 min-w-[160px] rounded-lg border border-slate-200 px-3 py-1.5 text-xs outline-none dark:border-slate-700 dark:bg-slate-800"
            />
            <select
              value={evType}
              onChange={(e) => setEvType(e.target.value as EventType)}
              className="rounded-lg border border-slate-200 px-2 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800"
            >
              <option value="meeting">会议</option>
              <option value="exam">考试</option>
              <option value="milestone">节点</option>
              <option value="other">其他</option>
            </select>
            <input
              type="datetime-local"
              value={evStart}
              onChange={(e) => setEvStart(e.target.value)}
              className="rounded-lg border border-slate-200 px-2 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800"
            />
            <input
              value={evNotes}
              onChange={(e) => setEvNotes(e.target.value)}
              placeholder="备注（可选）"
              className="w-36 rounded-lg border border-slate-200 px-2 py-1.5 text-xs outline-none dark:border-slate-700 dark:bg-slate-800"
            />
            <button
              type="submit"
              className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white dark:bg-sky-500 dark:text-slate-950"
            >
              <Plus className="h-3.5 w-3.5" />
              添加
            </button>
          </form>
        )}

        <div className="divide-y divide-slate-100 dark:divide-slate-800">
          {events.map((ev) => (
            <div key={ev.id} className="flex items-center justify-between py-2.5 text-sm">
              <div className="flex items-center gap-2.5">
                <span className="rounded bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                  {EVENT_TYPE_LABELS[ev.event_type] ?? ev.event_type}
                </span>
                <span className="font-medium text-slate-900 dark:text-slate-100">
                  {ev.title}
                </span>
                <span className="text-xs text-slate-500">{ev.start_at.replace("T", " ").slice(0, 16)}</span>
              </div>
              {!offline && (
                <button
                  onClick={() => onDeleteEvent(ev.id)}
                  className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          ))}
          {events.length === 0 && (
            <p className="py-4 text-center text-xs text-slate-400">近期暂无固定日程</p>
          )}
        </div>
      </section>

      {/* Dual-layer Logs */}
      <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            双层日志
          </h2>
          <div className="flex rounded-lg bg-slate-100 p-0.5 dark:bg-slate-800">
            <button
              onClick={() => switchLayer("readable")}
              className={`inline-flex items-center gap-1 rounded-md px-3 py-1 text-xs font-medium transition ${
                logLayer === "readable"
                  ? "bg-white text-slate-900 shadow-sm dark:bg-slate-900 dark:text-slate-100"
                  : "text-slate-500"
              }`}
            >
              <User className="h-3 w-3" />
              可读日志
            </button>
            <button
              onClick={() => switchLayer("ai")}
              className={`inline-flex items-center gap-1 rounded-md px-3 py-1 text-xs font-medium transition ${
                logLayer === "ai"
                  ? "bg-white text-slate-900 shadow-sm dark:bg-slate-900 dark:text-slate-100"
                  : "text-slate-500"
              }`}
            >
              <Bot className="h-3 w-3" />
              原始 AI 日志
            </button>
          </div>
        </div>

        {logLayer === "readable" ? (
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {readableLogs.map((l) => (
              <div key={l.id} className="flex items-start justify-between gap-3 py-2 text-xs">
                <div className="flex items-center gap-2">
                  <span className="rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-medium text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300">
                    {l.actor}
                  </span>
                  <span className="text-slate-800 dark:text-slate-200">{l.summary}</span>
                </div>
                <span className="shrink-0 text-[11px] text-slate-400">
                  {l.created_at.replace("T", " ").slice(5, 16)}
                </span>
              </div>
            ))}
            {readableLogs.length === 0 && (
              <p className="py-6 text-center text-xs text-slate-400">暂无可读日志</p>
            )}
          </div>
        ) : (
          <div className="space-y-2">
            {aiLogs.map((l) => (
              <details
                key={l.id}
                className="rounded-lg border border-slate-200 bg-slate-50 p-2.5 text-xs dark:border-slate-800 dark:bg-slate-950"
              >
                <summary className="cursor-pointer font-mono text-[11px] text-slate-700 dark:text-slate-300">
                  [{l.created_at.replace("T", " ").slice(0, 19)}] {l.action} · {l.actor} · {l.entity_type}:{l.entity_id.slice(0, 8)}
                </summary>
                <pre className="mt-2 max-h-48 overflow-auto rounded bg-slate-900 p-2 font-mono text-[10px] text-slate-100">
                  {JSON.stringify(
                    {
                      before: l.before_json ? JSON.parse(l.before_json) : null,
                      after: l.after_json ? JSON.parse(l.after_json) : null,
                      context: l.context_json ? JSON.parse(l.context_json) : null,
                    },
                    null,
                    2
                  )}
                </pre>
              </details>
            ))}
            {aiLogs.length === 0 && (
              <p className="py-6 text-center text-xs text-slate-400">
                {offline ? "离线模式无法拉取完整 AI 日志" : "暂无原始 AI 日志"}
              </p>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
