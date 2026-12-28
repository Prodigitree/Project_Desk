import { useEffect, useMemo, useState } from "react";
import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Clock,
  Plus,
  RotateCcw,
  Trash2,
} from "lucide-react";
import type { AppSettings, DayInfo, ScheduleEvent } from "../lib/types";
import { EVENT_TYPE_LABELS } from "../lib/types";
import {
  formatDateTimeInTz,
  formatWeekdayZh,
  todayYmdInTz,
  dateTimeLocalInTzToIso,
} from "../lib/time";
import { RoundedSelect } from "./RoundedSelect";
import type { EventType, OverrideDayType } from "@project-desk/shared";

interface CalendarViewProps {
  settings: AppSettings;
  offline: boolean;
  onFetchRange: (
    start: string,
    end: string
  ) => Promise<{ days: DayInfo[]; events: ScheduleEvent[] }>;
  onSetOverride: (date: string, dayType: OverrideDayType, note: string) => Promise<void>;
  onClearOverride: (date: string) => Promise<void>;
  onCreateEvent: (input: {
    title: string;
    event_type: EventType;
    start_at: string;
    remind_at?: string | null;
    notes: string;
  }) => Promise<void>;
  onDeleteEvent: (id: string) => Promise<void>;
}

const EVENT_PILL_CLASS: Record<EventType, string> = {
  meeting:
    "bg-sky-50 text-sky-700 ring-1 ring-sky-200/70 dark:bg-sky-950/60 dark:text-sky-300 dark:ring-sky-800/60",
  exam:
    "bg-rose-50 text-rose-700 ring-1 ring-rose-200/70 dark:bg-rose-950/60 dark:text-rose-300 dark:ring-rose-800/60",
  milestone:
    "bg-amber-50 text-amber-800 ring-1 ring-amber-200/70 dark:bg-amber-950/60 dark:text-amber-300 dark:ring-amber-800/60",
  other:
    "bg-slate-100 text-slate-700 ring-1 ring-slate-200/70 dark:bg-slate-800 dark:text-slate-300 dark:ring-slate-700",
};

const OVERRIDE_OPTIONS: { value: OverrideDayType; label: string }[] = [
  { value: "workday", label: "工作日" },
  { value: "leave", label: "请假" },
  { value: "rest", label: "休息" },
  { value: "holiday", label: "节假日" },
];

function toYmd(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function startOfWeek(d: Date, weekStartsOn: 1 | 0): Date {
  const out = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const diff = (out.getDay() - weekStartsOn + 7) % 7;
  out.setDate(out.getDate() - diff);
  return out;
}

export function CalendarView({
  settings,
  offline,
  onFetchRange,
  onSetOverride,
  onClearOverride,
  onCreateEvent,
  onDeleteEvent,
}: CalendarViewProps) {
  const [mode, setMode] = useState<"two_weeks" | "month">("two_weeks");
  const [anchorDate, setAnchorDate] = useState<Date>(() => new Date());
  const [days, setDays] = useState<DayInfo[]>([]);
  const [events, setEvents] = useState<ScheduleEvent[]>([]);
  const [selectedDate, setSelectedDate] = useState<string>(() =>
    todayYmdInTz(settings.timeZone)
  );

  const [overrideType, setOverrideType] = useState<OverrideDayType>("leave");
  const [overrideNote, setOverrideNote] = useState(settings.defaultLeaveNote || "请假");
  const [evTitle, setEvTitle] = useState("");
  const [evType, setEvType] = useState<EventType>("meeting");
  const [evTime, setEvTime] = useState("10:00");
  const [evRemindOffset, setEvRemindOffset] = useState("none");
  const [evNotes, setEvNotes] = useState("");

  const todayStr = todayYmdInTz(settings.timeZone);

  const { startStr, endStr, headerTitle } = useMemo(() => {
    if (mode === "two_weeks") {
      const start = startOfWeek(anchorDate, settings.weekStartsOn);
      const end = new Date(start);
      end.setDate(start.getDate() + 13);
      return {
        startStr: toYmd(start),
        endStr: toYmd(end),
        headerTitle: `${toYmd(start).slice(5)} ~ ${toYmd(end).slice(5)}`,
      };
    }
    const firstOfMonth = new Date(anchorDate.getFullYear(), anchorDate.getMonth(), 1);
    const lastOfMonth = new Date(anchorDate.getFullYear(), anchorDate.getMonth() + 1, 0);
    const start = startOfWeek(firstOfMonth, settings.weekStartsOn);
    const end = startOfWeek(lastOfMonth, settings.weekStartsOn);
    end.setDate(end.getDate() + 6);
    return {
      startStr: toYmd(start),
      endStr: toYmd(end),
      headerTitle: `${anchorDate.getFullYear()} 年 ${anchorDate.getMonth() + 1} 月`,
    };
  }, [mode, anchorDate, settings.weekStartsOn]);

  const loadRange = async () => {
    try {
      const res = await onFetchRange(startStr, endStr);
      setDays(res.days);
      setEvents(res.events);
    } catch {
      // ignore when offline
    }
  };

  useEffect(() => {
    void loadRange();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [startStr, endStr]);

  const weekdayHeaders =
    settings.weekStartsOn === 1
      ? ["一", "二", "三", "四", "五", "六", "日"]
      : ["日", "一", "二", "三", "四", "五", "六"];

  const selectedDayInfo = days.find((d) => d.date === selectedDate) ?? null;
  const selectedDayEvents = events.filter((e) => e.start_at.slice(0, 10) === selectedDate);

  const shift = (dir: -1 | 1) => {
    const next = new Date(anchorDate);
    if (mode === "two_weeks") {
      next.setDate(next.getDate() + dir * 14);
    } else {
      next.setMonth(next.getMonth() + dir);
    }
    setAnchorDate(next);
  };

  return (
    <div className="mx-auto max-w-[1360px] space-y-4">
      {/* Header Toolbar */}
      <div className="desk-glass flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-desk-border px-4 py-3 shadow-sm">
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center overflow-hidden rounded-xl border border-desk-border bg-desk-surface">
            <button
              type="button"
              onClick={() => shift(-1)}
              title="上一周期"
              className="px-2.5 py-1.5 text-desk-muted hover:bg-desk-surfaceMuted hover:text-desk-ink"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => {
                const now = new Date();
                setAnchorDate(now);
                setSelectedDate(toYmd(now));
              }}
              className="border-x border-desk-border px-3 py-1.5 text-xs font-medium text-desk-ink hover:bg-desk-surfaceMuted"
            >
              回到今天
            </button>
            <button
              type="button"
              onClick={() => shift(1)}
              title="下一周期"
              className="px-2.5 py-1.5 text-desk-muted hover:bg-desk-surfaceMuted hover:text-desk-ink"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
          <h2 className="ml-1 text-base font-bold tracking-tight text-desk-ink">
            {headerTitle}
          </h2>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {/* Legend */}
          <div className="hidden items-center gap-3 text-[11px] text-desk-muted sm:flex">
            <span className="inline-flex items-center gap-1">
              <span className="h-2 w-2 rounded-full bg-emerald-500" />
              休假 / 非工作日
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-2 w-2 rounded-full bg-amber-500" />
              请假
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-2 w-2 rounded-full bg-sky-500" />
              日程
            </span>
          </div>

          <div className="flex rounded-xl border border-desk-border bg-desk-surfaceMuted p-0.5 text-xs">
            <button
              type="button"
              onClick={() => setMode("two_weeks")}
              className={`rounded-lg px-3 py-1.5 font-medium transition ${
                mode === "two_weeks"
                  ? "bg-desk-surface text-desk-ink shadow-sm ring-1 ring-desk-border"
                  : "text-desk-muted hover:text-desk-ink"
              }`}
            >
              近两周
            </button>
            <button
              type="button"
              onClick={() => setMode("month")}
              className={`rounded-lg px-3 py-1.5 font-medium transition ${
                mode === "month"
                  ? "bg-desk-surface text-desk-ink shadow-sm ring-1 ring-desk-border"
                  : "text-desk-muted hover:text-desk-ink"
              }`}
            >
              整月
            </button>
          </div>
        </div>
      </div>

      {/* Main Layout: 8-col Grid + 4-col Sticky Inspector */}
      <div className="grid gap-4 lg:grid-cols-12">
        {/* Calendar Grid */}
        <div className="overflow-hidden rounded-2xl border border-desk-border bg-desk-surface shadow-sm lg:col-span-8">
          <div className="grid grid-cols-7 border-b border-desk-border bg-desk-surfaceMuted/80 text-center text-[11px] font-semibold tracking-wider text-desk-muted">
            {weekdayHeaders.map((w) => (
              <div key={w} className="py-2.5">
                周{w}
              </div>
            ))}
          </div>

          <div className="grid grid-cols-7 gap-px bg-desk-border/60">
            {days.map((d) => {
              const isToday = d.date === todayStr;
              const isSelected = d.date === selectedDate;
              const inCurrentMonth =
                mode === "two_weeks" ||
                Number(d.date.slice(5, 7)) === anchorDate.getMonth() + 1;
              const dayEvents = events.filter((e) => e.start_at.slice(0, 10) === d.date);
              const visibleEvents = dayEvents.slice(0, 3);
              const extraCount = dayEvents.length - visibleEvents.length;

              const cellBg = isSelected
                ? "bg-sky-50/75 dark:bg-sky-950/35"
                : !d.is_workday
                  ? "bg-desk-surfaceMuted/75 hover:bg-desk-surfaceMuted"
                  : "bg-desk-surface hover:bg-desk-surfaceMuted/50";

              return (
                <button
                  key={d.date}
                  type="button"
                  onClick={() => {
                    setSelectedDate(d.date);
                    setOverrideType(
                      d.day_type === "leave" ? "leave" : d.is_workday ? "leave" : "workday"
                    );
                    setOverrideNote(d.override_note || settings.defaultLeaveNote || "请假");
                  }}
                  className={`flex min-h-[108px] flex-col items-start p-2 text-left transition ${cellBg} ${
                    isSelected ? "ring-2 ring-inset ring-sky-500" : ""
                  } ${!inCurrentMonth ? "opacity-45" : ""}`}
                >
                  <div className="flex w-full items-center justify-between gap-1">
                    <span
                      className={`inline-flex h-6 min-w-[24px] items-center justify-center rounded-full px-1 text-xs font-semibold tabular-nums ${
                        isToday
                          ? "bg-desk-accent text-desk-accentFg shadow-sm"
                          : "text-desk-ink"
                      }`}
                    >
                      {Number(d.date.slice(8, 10))}
                    </span>

                    {(settings.showHolidays || d.is_overridden) &&
                      d.label &&
                      d.label !== "工作日" && (
                        <span
                          className={`truncate rounded-md px-1.5 py-0.5 text-[10px] font-medium ${
                            d.day_type === "leave"
                              ? "bg-amber-100 text-amber-800 dark:bg-amber-950/80 dark:text-amber-300"
                              : d.is_workday
                                ? "bg-sky-100 text-sky-700 dark:bg-sky-950/70 dark:text-sky-300"
                                : "bg-emerald-100 text-emerald-700 dark:bg-emerald-950/70 dark:text-emerald-300"
                          }`}
                        >
                          {d.label}
                        </span>
                      )}
                  </div>

                  <div className="mt-2 w-full space-y-1">
                    {visibleEvents.map((ev) => (
                      <div
                        key={ev.id}
                        className={`truncate rounded-md px-1.5 py-0.5 text-[10px] font-medium ${
                          EVENT_PILL_CLASS[ev.event_type] ?? EVENT_PILL_CLASS.other
                        }`}
                      >
                        {formatDateTimeInTz(ev.start_at, settings.timeZone, "time")}{" "}
                        {ev.title}
                      </div>
                    ))}
                    {extraCount > 0 && (
                      <div className="px-1 text-[10px] font-medium text-desk-muted">
                        +{extraCount} 更多
                      </div>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Selected Day Inspector */}
        <aside className="space-y-4 lg:sticky lg:top-6 lg:col-span-4 lg:self-start">
          {/* Date Header & Day Type Override */}
          <section className="rounded-2xl border border-desk-border bg-desk-surface p-4 shadow-sm">
            <div className="flex items-start justify-between gap-2 border-b border-desk-border pb-3">
              <div>
                <div className="flex items-center gap-2">
                  <CalendarDays className="h-4 w-4 text-sky-500" />
                  <h3 className="text-sm font-bold tabular-nums text-desk-ink">
                    {selectedDate}
                  </h3>
                  <span className="text-xs font-medium text-desk-muted">
                    {formatWeekdayZh(selectedDate)}
                  </span>
                </div>
                <p className="mt-1 text-[11px] text-desk-muted">
                  当前属性：{selectedDayInfo?.label ?? "工作日"}
                  {selectedDayInfo?.is_overridden ? "（已手动覆盖）" : ""}
                </p>
              </div>
              {selectedDayInfo && (
                <span
                  className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
                    selectedDayInfo.day_type === "leave"
                      ? "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300"
                      : selectedDayInfo.is_workday
                        ? "bg-sky-50 text-sky-700 dark:bg-sky-950/70 dark:text-sky-300"
                        : "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/70 dark:text-emerald-300"
                  }`}
                >
                  {selectedDayInfo.is_workday ? "工作日" : "非工作日"}
                </span>
              )}
            </div>

            {!offline ? (
              <div className="mt-3 space-y-2.5 text-xs">
                <div className="grid grid-cols-4 gap-1 rounded-xl border border-desk-border bg-desk-surfaceMuted p-1">
                  {OVERRIDE_OPTIONS.map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => setOverrideType(opt.value)}
                      className={`rounded-lg py-1.5 font-medium transition ${
                        overrideType === opt.value
                          ? "bg-desk-surface text-desk-ink shadow-sm ring-1 ring-desk-border"
                          : "text-desk-muted hover:text-desk-ink"
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
                <input
                  value={overrideNote}
                  onChange={(e) => setOverrideNote(e.target.value)}
                  placeholder="覆盖备注（如调休、年假、外勤）"
                  className="w-full rounded-xl border border-desk-border bg-desk-surfaceMuted/50 px-3 py-2 text-xs text-desk-ink outline-none focus:border-sky-500 focus:ring-2 focus:ring-sky-500/20"
                />
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={async () => {
                      await onSetOverride(selectedDate, overrideType, overrideNote.trim());
                      await loadRange();
                    }}
                    className="flex-1 rounded-xl bg-desk-accent px-3 py-2 font-medium text-desk-accentFg transition hover:opacity-90"
                  >
                    保存属性覆盖
                  </button>
                  {selectedDayInfo?.is_overridden && (
                    <button
                      type="button"
                      onClick={async () => {
                        await onClearOverride(selectedDate);
                        await loadRange();
                      }}
                      title="恢复默认"
                      className="inline-flex items-center gap-1 rounded-xl border border-desk-border bg-desk-surface px-3 py-2 text-desk-muted hover:text-desk-ink"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      恢复
                    </button>
                  )}
                </div>
              </div>
            ) : (
              <p className="mt-3 text-xs text-desk-muted">离线只读模式无法修改日期覆盖。</p>
            )}
          </section>

          {/* Events List + Add Form */}
          <section className="rounded-2xl border border-desk-border bg-desk-surface p-4 shadow-sm">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-sm font-bold text-desk-ink">当天日程</h3>
              <span className="rounded-full bg-desk-surfaceMuted px-2 py-0.5 text-[11px] font-medium text-desk-muted ring-1 ring-desk-border/70">
                {selectedDayEvents.length}
              </span>
            </div>

            <div className="mb-4 space-y-2">
              {selectedDayEvents.map((ev) => (
                <div
                  key={ev.id}
                  className="flex items-start justify-between gap-2 rounded-xl border border-desk-border/80 bg-desk-surfaceMuted/50 px-3 py-2.5 text-xs"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className={`rounded-md px-1.5 py-0.5 text-[10px] font-medium ${
                          EVENT_PILL_CLASS[ev.event_type] ?? EVENT_PILL_CLASS.other
                        }`}
                      >
                        {EVENT_TYPE_LABELS[ev.event_type] ?? ev.event_type}
                      </span>
                      <span className="inline-flex items-center gap-1 font-mono text-[11px] text-desk-muted">
                        <Clock className="h-3 w-3" />
                        {formatDateTimeInTz(ev.start_at, settings.timeZone, "time")}
                      </span>
                    </div>
                    <div className="font-medium text-desk-ink">{ev.title}</div>
                    {ev.notes && <p className="text-[11px] text-desk-muted">{ev.notes}</p>}
                  </div>
                  {!offline && (
                    <button
                      type="button"
                      onClick={async () => {
                        await onDeleteEvent(ev.id);
                        await loadRange();
                      }}
                      className="rounded-lg p-1 text-desk-muted hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/60"
                      title="删除日程"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              ))}
              {selectedDayEvents.length === 0 && (
                <div className="rounded-xl border border-dashed border-desk-border py-6 text-center text-xs text-desk-muted">
                  当天暂无固定日程
                </div>
              )}
            </div>

            {!offline && (
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (!evTitle.trim()) return;
                  const startIso =
                    dateTimeLocalInTzToIso(`${selectedDate}T${evTime}`, settings.timeZone) ??
                    `${selectedDate}T${evTime}:00+08:00`;
                  let remindAt: string | null = null;
                  if (evRemindOffset !== "none") {
                    const mins = Number(evRemindOffset);
                    if (Number.isFinite(mins)) {
                      remindAt = new Date(
                        new Date(startIso).getTime() - mins * 60_000
                      ).toISOString();
                    }
                  }
                  await onCreateEvent({
                    title: evTitle.trim(),
                    event_type: evType,
                    start_at: startIso,
                    remind_at: remindAt,
                    notes: evNotes.trim(),
                  });
                  setEvTitle("");
                  setEvNotes("");
                  setEvRemindOffset("none");
                  await loadRange();
                }}
                className="space-y-2 border-t border-desk-border pt-3 text-xs"
              >
                <div className="font-medium text-desk-ink">新增日程</div>
                <input
                  value={evTitle}
                  onChange={(e) => setEvTitle(e.target.value)}
                  placeholder="日程标题..."
                  className="w-full rounded-xl border border-desk-border bg-desk-surfaceMuted/50 px-3 py-2 text-xs text-desk-ink outline-none focus:border-sky-500 focus:ring-2 focus:ring-sky-500/20"
                />
                <div className="grid grid-cols-2 gap-2">
                  <RoundedSelect
                    value={evType}
                    onChange={(v) => setEvType(v as EventType)}
                    options={[
                      { value: "meeting", label: "会议" },
                      { value: "exam", label: "考试" },
                      { value: "milestone", label: "节点" },
                      { value: "other", label: "其他" },
                    ]}
                  />
                  <input
                    type="time"
                    value={evTime}
                    onChange={(e) => setEvTime(e.target.value)}
                    className="rounded-xl border border-desk-border bg-desk-surfaceMuted/50 px-2.5 py-1.5 text-xs text-desk-ink outline-none focus:border-sky-500"
                  />
                </div>
                <RoundedSelect
                  className="w-full"
                  value={evRemindOffset}
                  onChange={setEvRemindOffset}
                  options={[
                    { value: "none", label: "不提醒" },
                    { value: "0", label: "准时提醒" },
                    { value: "15", label: "提前 15 分钟" },
                    { value: "30", label: "提前 30 分钟" },
                    { value: "60", label: "提前 1 小时" },
                  ]}
                />
                <input
                  value={evNotes}
                  onChange={(e) => setEvNotes(e.target.value)}
                  placeholder="补充备注（可选）"
                  className="w-full rounded-xl border border-desk-border bg-desk-surfaceMuted/50 px-3 py-2 text-xs text-desk-ink outline-none focus:border-sky-500 focus:ring-2 focus:ring-sky-500/20"
                />
                <button
                  type="submit"
                  className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-desk-accent px-3 py-2 font-medium text-desk-accentFg transition hover:opacity-90"
                >
                  <Plus className="h-3.5 w-3.5" />
                  添加到 {selectedDate.slice(5)}
                </button>
              </form>
            )}
          </section>
        </aside>
      </div>
    </div>
  );
}
