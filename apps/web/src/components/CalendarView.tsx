import { useEffect, useMemo, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Plus,
  Trash2,
} from "lucide-react";
import type { AppSettings, DayInfo, ScheduleEvent } from "../lib/types";
import { EVENT_TYPE_LABELS } from "../lib/types";
import { formatDateTimeInTz, todayYmdInTz, dateTimeLocalInTzToIso } from "../lib/time";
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
  const [selectedDate, setSelectedDate] = useState<string>(() => todayYmdInTz(settings.timeZone));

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
        headerTitle: `近两周（${toYmd(start).slice(5)} ~ ${toYmd(end).slice(5)}）`,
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
    <div className="mx-auto max-w-6xl space-y-5">
      {/* Calendar Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center gap-2">
          <button
            onClick={() => shift(-1)}
            className="rounded-lg border border-slate-200 p-1.5 hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <h2 className="min-w-[180px] text-center text-sm font-semibold text-slate-900 dark:text-slate-100">
            {headerTitle}
          </h2>
          <button
            onClick={() => shift(1)}
            className="rounded-lg border border-slate-200 p-1.5 hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
          <button
            onClick={() => {
              const now = new Date();
              setAnchorDate(now);
              setSelectedDate(toYmd(now));
            }}
            className="ml-1 rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800"
          >
            回到今天
          </button>
        </div>

        <div className="flex items-center gap-2">
          <span className="text-[11px] text-slate-400">
            每周从{settings.weekStartsOn === 1 ? "周一" : "周日"}开始
          </span>
          <div className="flex rounded-lg bg-slate-100 p-0.5 text-xs dark:bg-slate-800">
            <button
              onClick={() => setMode("two_weeks")}
              className={`rounded-md px-3 py-1 font-medium transition ${
                mode === "two_weeks"
                  ? "bg-white text-slate-900 shadow-sm dark:bg-slate-900 dark:text-slate-100"
                  : "text-slate-500"
              }`}
            >
              近两周
            </button>
            <button
              onClick={() => setMode("month")}
              className={`rounded-md px-3 py-1 font-medium transition ${
                mode === "month"
                  ? "bg-white text-slate-900 shadow-sm dark:bg-slate-900 dark:text-slate-100"
                  : "text-slate-500"
              }`}
            >
              整月
            </button>
          </div>
        </div>
      </div>

      {/* Standard 7-column Calendar Grid */}
      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <div className="grid grid-cols-7 border-b border-slate-200 bg-slate-50 text-center text-xs font-semibold text-slate-500 dark:border-slate-800 dark:bg-slate-800/50">
          {weekdayHeaders.map((w) => (
            <div key={w} className="py-2">
              {w}
            </div>
          ))}
        </div>

        <div className="grid grid-cols-7 divide-x divide-y divide-slate-100 dark:divide-slate-800">
          {days.map((d) => {
            const isToday = d.date === todayStr;
            const isSelected = d.date === selectedDate;
            const inCurrentMonth =
              mode === "two_weeks" ||
              Number(d.date.slice(5, 7)) === anchorDate.getMonth() + 1;
            const dayEvents = events.filter((e) => e.start_at.slice(0, 10) === d.date);

            return (
              <button
                key={d.date}
                onClick={() => {
                  setSelectedDate(d.date);
                  setOverrideType(d.day_type === "leave" ? "leave" : d.is_workday ? "leave" : "workday");
                  setOverrideNote(d.override_note || settings.defaultLeaveNote || "请假");
                }}
                className={`flex min-h-[104px] flex-col items-start p-2 text-left transition ${
                  isSelected
                    ? "bg-sky-50/70 ring-2 ring-inset ring-sky-500 dark:bg-sky-950/30"
                    : "hover:bg-slate-50 dark:hover:bg-slate-800/40"
                } ${!inCurrentMonth ? "opacity-45" : ""}`}
              >
                <div className="flex w-full items-center justify-between gap-1">
                  <span
                    className={`inline-flex h-6 w-6 items-center justify-center rounded-full text-xs font-semibold ${
                      isToday
                        ? "bg-slate-900 text-white dark:bg-sky-500 dark:text-slate-950"
                        : "text-slate-800 dark:text-slate-200"
                    }`}
                  >
                    {Number(d.date.slice(8, 10))}
                  </span>

                  {(settings.showHolidays || d.is_overridden) && (
                    <span
                      className={`truncate rounded px-1.5 py-0.5 text-[10px] font-medium ${
                        d.day_type === "leave"
                          ? "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300"
                          : d.is_workday
                            ? "bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400"
                            : "bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300"
                      }`}
                    >
                      {d.label}
                    </span>
                  )}
                </div>

                <div className="mt-2 w-full space-y-1">
                  {dayEvents.map((ev) => (
                    <div
                      key={ev.id}
                      className="truncate rounded bg-indigo-50 px-1.5 py-0.5 text-[11px] font-medium text-indigo-700 dark:bg-indigo-950/70 dark:text-indigo-300"
                    >
                      {formatDateTimeInTz(ev.start_at, settings.timeZone, "time")} {ev.title}
                    </div>
                  ))}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Selected Day Inspector */}
      <div className="grid gap-4 md:grid-cols-2">
        <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900">
          <h3 className="mb-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
            {selectedDate} · 工作日设置
            {selectedDayInfo ? `（当前：${selectedDayInfo.label}）` : ""}
          </h3>
          {!offline ? (
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <RoundedSelect
                value={overrideType}
                onChange={(v) => setOverrideType(v as OverrideDayType)}
                options={[
                  { value: "leave", label: "请假（非工作日）" },
                  { value: "workday", label: "工作日" },
                  { value: "rest", label: "休息" },
                  { value: "holiday", label: "节假日" },
                ]}
              />
              <input
                value={overrideNote}
                onChange={(e) => setOverrideNote(e.target.value)}
                placeholder="备注（如：考试请假）"
                className="flex-1 min-w-[140px] rounded-lg border border-slate-200 px-3 py-1.5 outline-none dark:border-slate-700 dark:bg-slate-800"
              />
              <button
                onClick={async () => {
                  await onSetOverride(selectedDate, overrideType, overrideNote.trim());
                  await loadRange();
                }}
                className="rounded-lg bg-slate-900 px-3 py-1.5 font-medium text-white dark:bg-sky-500 dark:text-slate-950"
              >
                保存覆盖
              </button>
              {selectedDayInfo?.is_overridden && (
                <button
                  onClick={async () => {
                    await onClearOverride(selectedDate);
                    await loadRange();
                  }}
                  className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300"
                >
                  恢复默认
                </button>
              )}
            </div>
          ) : (
            <p className="text-xs text-slate-400">离线只读模式无法修改日期覆盖。</p>
          )}
        </section>

        <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900">
          <h3 className="mb-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
            {selectedDate} · 确定日程（会议 / 考试）
          </h3>
          <div className="mb-3 space-y-1.5">
            {selectedDayEvents.map((ev) => (
              <div
                key={ev.id}
                className="flex items-center justify-between rounded-lg bg-slate-50 px-3 py-2 text-xs dark:bg-slate-800/60"
              >
                <div>
                  <span className="mr-2 rounded bg-indigo-100 px-1.5 py-0.5 text-[10px] font-medium text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300">
                    {EVENT_TYPE_LABELS[ev.event_type] ?? ev.event_type}
                  </span>
                  <span className="font-medium text-slate-900 dark:text-slate-100">
                    {formatDateTimeInTz(ev.start_at, settings.timeZone, "time")} {ev.title}
                  </span>
                  {ev.notes && (
                    <p className="mt-0.5 text-[11px] text-slate-500">{ev.notes}</p>
                  )}
                </div>
                {!offline && (
                  <button
                    onClick={async () => {
                      await onDeleteEvent(ev.id);
                      await loadRange();
                    }}
                    className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            ))}
            {selectedDayEvents.length === 0 && (
              <p className="text-xs text-slate-400">当天暂无固定日程</p>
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
                    remindAt = new Date(new Date(startIso).getTime() - mins * 60_000).toISOString();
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
              className="flex flex-wrap items-center gap-2 text-xs"
            >
              <input
                value={evTitle}
                onChange={(e) => setEvTitle(e.target.value)}
                placeholder="新增当天日程..."
                className="flex-1 min-w-[120px] rounded-lg border border-slate-200 px-2.5 py-1.5 outline-none dark:border-slate-700 dark:bg-slate-800"
              />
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
                className="rounded-lg border border-slate-200 px-2 py-1.5 dark:border-slate-700 dark:bg-slate-800"
              />
              <RoundedSelect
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
              <button
                type="submit"
                className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-3 py-1.5 font-medium text-white dark:bg-sky-500 dark:text-slate-950"
              >
                <Plus className="h-3.5 w-3.5" />
                添加
              </button>
            </form>
          )}
        </section>
      </div>
    </div>
  );
}
