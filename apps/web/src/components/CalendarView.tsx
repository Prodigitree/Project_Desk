import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Clock,
  Pencil,
  Plus,
  RotateCcw,
  Trash2,
  X,
} from "lucide-react";
import type { AppSettings, DayInfo, ScheduleEvent } from "../lib/types";
import { EVENT_TYPE_LABELS } from "../lib/types";
import {
  dateTimeLocalInTzToIso,
  formatDateTimeInTz,
  formatWeekdayZh,
  todayYmdInTz,
} from "../lib/time";
import { RoundedSelect } from "./RoundedSelect";
import type { EventType, OverrideDayType } from "@project-desk/shared";

interface CalendarViewProps {
  settings: AppSettings;
  offline: boolean;
  initialDays?: DayInfo[];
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
  onUpdateEvent: (
    id: string,
    input: {
      title?: string;
      event_type?: EventType;
      start_at?: string;
      remind_at?: string | null;
      notes?: string;
    }
  ) => Promise<void>;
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

function addDays(ymd: string, delta: number): string {
  const [y, m, d] = ymd.split("-").map(Number);
  const dt = new Date(y, m - 1, d + delta);
  return toYmd(dt);
}

function startOfWeekYmd(ymd: string, weekStartsOn: 1 | 0): string {
  const [y, m, d] = ymd.split("-").map(Number);
  const dt = new Date(y, m - 1, d);
  const diff = (dt.getDay() - weekStartsOn + 7) % 7;
  dt.setDate(dt.getDate() - diff);
  return toYmd(dt);
}

function formatCleanDayLabel(d: DayInfo): string {
  const raw = (d.label || "").trim();
  if (!raw || raw === "工作日") return "";
  // Remove redundant "请假（请假）" -> "请假"
  const parenMatch = raw.match(/^(.+?)[（(](.+?)[）)]$/);
  if (parenMatch) {
    const head = parenMatch[1].trim();
    const note = parenMatch[2].trim();
    if (!note || note === head) return head;
    return `${head} · ${note}`;
  }
  return raw;
}

const CALENDAR_CACHE_KEY = "project_desk_calendar_cache_v1";

function loadCalendarCache(): { days: DayInfo[]; events: ScheduleEvent[] } | null {
  try {
    const raw = localStorage.getItem(CALENDAR_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { days?: DayInfo[]; events?: ScheduleEvent[] };
    if (!Array.isArray(parsed.days) && !Array.isArray(parsed.events)) return null;
    return {
      days: Array.isArray(parsed.days) ? parsed.days : [],
      events: Array.isArray(parsed.events) ? parsed.events : [],
    };
  } catch {
    return null;
  }
}

function saveCalendarCache(
  dayMap: Map<string, DayInfo>,
  eventMap: Map<string, ScheduleEvent>
) {
  try {
    localStorage.setItem(
      CALENDAR_CACHE_KEY,
      JSON.stringify({
        days: Array.from(dayMap.values()),
        events: Array.from(eventMap.values()),
      })
    );
  } catch {
    // ignore storage quota errors
  }
}

export function CalendarView({
  settings,
  offline,
  initialDays,
  onFetchRange,
  onSetOverride,
  onClearOverride,
  onCreateEvent,
  onUpdateEvent,
  onDeleteEvent,
}: CalendarViewProps) {
  const todayStr = todayYmdInTz(settings.timeZone);
  const currentWeekStart = useMemo(
    () => startOfWeekYmd(todayStr, settings.weekStartsOn),
    [todayStr, settings.weekStartsOn]
  );

  // Continuous scrolling week range: starts 6 weeks before today's week through 10 weeks after (17 weeks)
  const [rangeStart, setRangeStart] = useState<string>(() =>
    addDays(startOfWeekYmd(todayStr, settings.weekStartsOn), -42)
  );
  const [rangeEnd, setRangeEnd] = useState<string>(() =>
    addDays(startOfWeekYmd(todayStr, settings.weekStartsOn), 76)
  );

  const [dayMap, setDayMap] = useState<Map<string, DayInfo>>(() => {
    const map = new Map<string, DayInfo>();
    const cached = loadCalendarCache();
    if (cached) {
      for (const d of cached.days) map.set(d.date, d);
    }
    if (initialDays) {
      for (const d of initialDays) map.set(d.date, d);
    }
    return map;
  });
  const [eventMap, setEventMap] = useState<Map<string, ScheduleEvent>>(() => {
    const map = new Map<string, ScheduleEvent>();
    const cached = loadCalendarCache();
    if (cached) {
      for (const ev of cached.events) map.set(ev.id, ev);
    }
    return map;
  });
  const fetchedRangesRef = useRef<Set<string>>(new Set());
  const loadingMoreRef = useRef(false);

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const didInitialScrollRef = useRef(false);
  const prependAdjustRef = useRef<number | null>(null);

  const [activeYearMonth, setActiveYearMonth] = useState<string>(() =>
    todayStr.slice(0, 7)
  );
  const [visibleMonthTitle, setVisibleMonthTitle] = useState<string>(() => {
    const [y, m] = todayStr.split("-").map(Number);
    return `${y} 年 ${m} 月`;
  });

  // Option B: Right Slide-Over Drawer (closed by default so calendar is 100% full width)
  const [drawerOpen, setDrawerOpen] = useState(false);

  useEffect(() => {
    if (!drawerOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setDrawerOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [drawerOpen]);
  const [selectedDate, setSelectedDate] = useState<string>(todayStr);
  const [overrideType, setOverrideType] = useState<OverrideDayType>("leave");
  const [overrideNote, setOverrideNote] = useState(settings.defaultLeaveNote || "请假");
  const [evTitle, setEvTitle] = useState("");
  const [evType, setEvType] = useState<EventType>("meeting");
  const [evTime, setEvTime] = useState("10:00");
  const [evRemindOffset, setEvRemindOffset] = useState("none");
  const [evNotes, setEvNotes] = useState("");
  const [editingEvId, setEditingEvId] = useState<string | null>(null);
  const [editEvTitle, setEditEvTitle] = useState("");
  const [editEvType, setEditEvType] = useState<EventType>("meeting");
  const [editEvTime, setEditEvTime] = useState("10:00");
  const [editEvNotes, setEditEvNotes] = useState("");

  const fetchAndMergeRange = useCallback(
    async (start: string, end: string, force = false) => {
      const key = `${start}_${end}`;
      if (!force && fetchedRangesRef.current.has(key)) return;
      try {
        const res = await onFetchRange(start, end);
        fetchedRangesRef.current.add(key);
        let nextDayMap: Map<string, DayInfo> | null = null;
        let nextEventMap: Map<string, ScheduleEvent> | null = null;
        setDayMap((prev) => {
          const next = new Map(prev);
          for (const d of res.days) next.set(d.date, d);
          nextDayMap = next;
          if (nextEventMap) saveCalendarCache(nextDayMap, nextEventMap);
          return next;
        });
        setEventMap((prev) => {
          const next = new Map(prev);
          for (const ev of res.events) next.set(ev.id, ev);
          nextEventMap = next;
          if (nextDayMap) saveCalendarCache(nextDayMap, nextEventMap);
          return next;
        });
      } catch {
        // ignore when offline
      }
    },
    [onFetchRange]
  );

  useEffect(() => {
    fetchedRangesRef.current.clear();
    void fetchAndMergeRange(rangeStart, rangeEnd, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings.holidayCountry, settings.followAdjustedWorkdays]);

  useEffect(() => {
    void fetchAndMergeRange(rangeStart, rangeEnd);
  }, [rangeStart, rangeEnd, fetchAndMergeRange]);

  const weeks = useMemo(() => {
    const list: string[][] = [];
    let cursor = rangeStart;
    while (cursor <= rangeEnd) {
      const row: string[] = [];
      for (let i = 0; i < 7; i += 1) {
        row.push(cursor);
        cursor = addDays(cursor, 1);
      }
      list.push(row);
    }
    return list;
  }, [rangeStart, rangeEnd]);

  const eventsByDate = useMemo(() => {
    const map = new Map<string, ScheduleEvent[]>();
    for (const ev of eventMap.values()) {
      const dateKey = ev.start_at.slice(0, 10);
      const list = map.get(dateKey) ?? [];
      list.push(ev);
      map.set(dateKey, list);
    }
    for (const list of map.values()) {
      list.sort((a, b) => a.start_at.localeCompare(b.start_at));
    }
    return map;
  }, [eventMap]);

  const scrollToWeek = useCallback((weekStartYmd: string, behavior: ScrollBehavior = "smooth") => {
    const container = scrollRef.current;
    if (!container) return;
    const rowEl = container.querySelector<HTMLElement>(`[data-week="${weekStartYmd}"]`);
    if (!rowEl) return;
    // Place target week on row 2 (show 1 week above for context) flush with sticky header
    const headerEl = container.querySelector<HTMLElement>("[data-cal-header]");
    const headerHeight = headerEl?.offsetHeight ?? 38;
    const rowHeight = rowEl.offsetHeight || 126;
    const targetTop = Math.max(0, rowEl.offsetTop - headerHeight - rowHeight);
    container.scrollTo({ top: targetTop, behavior });
  }, []);

  // Center today's week on row 2 on initial render
  useEffect(() => {
    if (didInitialScrollRef.current || weeks.length === 0) return;
    const id = window.requestAnimationFrame(() => {
      scrollToWeek(currentWeekStart, "auto");
      didInitialScrollRef.current = true;
    });
    return () => window.cancelAnimationFrame(id);
  }, [weeks.length, currentWeekStart, scrollToWeek]);

  // Preserve scroll position when prepending earlier weeks
  useEffect(() => {
    if (prependAdjustRef.current === null || !scrollRef.current) return;
    const container = scrollRef.current;
    const addedHeight = container.scrollHeight - prependAdjustRef.current;
    if (addedHeight > 0) {
      container.scrollTop += addedHeight;
    }
    prependAdjustRef.current = null;
    loadingMoreRef.current = false;
  }, [rangeStart]);

  // ESC closes drawer
  useEffect(() => {
    if (!drawerOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setDrawerOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [drawerOpen]);

  const handleScroll = () => {
    const container = scrollRef.current;
    if (!container) return;

    // Update visible month title dynamically based on the middle visible row
    const rows = Array.from(container.querySelectorAll<HTMLElement>("[data-week]"));
    const midY = container.scrollTop + container.clientHeight * 0.4;
    for (const r of rows) {
      const top = r.offsetTop;
      const bottom = top + r.offsetHeight;
      if (midY >= top && midY <= bottom) {
        const w = r.dataset.week;
        if (w) {
          const midDay = addDays(w, 3);
          const ym = midDay.slice(0, 7);
          const [yy, mm] = ym.split("-").map(Number);
          setActiveYearMonth(ym);
          setVisibleMonthTitle(`${yy} 年 ${mm} 月`);
        }
        break;
      }
    }

    // Infinite scroll: prepend/append 6 weeks near edges
    if (loadingMoreRef.current) return;
    if (container.scrollTop < 260) {
      loadingMoreRef.current = true;
      prependAdjustRef.current = container.scrollHeight;
      const nextStart = addDays(rangeStart, -42);
      setRangeStart(nextStart);
      void fetchAndMergeRange(nextStart, addDays(rangeStart, -1));
    } else if (
      container.scrollHeight - container.scrollTop - container.clientHeight <
      320
    ) {
      loadingMoreRef.current = true;
      const nextEnd = addDays(rangeEnd, 42);
      setRangeEnd(nextEnd);
      void fetchAndMergeRange(addDays(rangeEnd, 1), nextEnd).finally(() => {
        loadingMoreRef.current = false;
      });
    }
  };

  const shiftMonth = (dir: -1 | 1) => {
    const container = scrollRef.current;
    if (!container) return;
    container.scrollBy({ top: dir * 500, behavior: "smooth" });
  };

  const openDayDrawer = (ymd: string) => {
    const info = dayMap.get(ymd);
    setSelectedDate(ymd);
    setOverrideType(
      info?.day_type === "leave" ? "leave" : info?.is_workday ? "leave" : "workday"
    );
    setOverrideNote(info?.override_note || settings.defaultLeaveNote || "请假");
    setDrawerOpen(true);
  };

  const refreshSelectedDayRange = async (ymd: string) => {
    const ws = startOfWeekYmd(ymd, settings.weekStartsOn);
    await fetchAndMergeRange(ws, addDays(ws, 6), true);
  };

  const weekdayHeaders =
    settings.weekStartsOn === 1
      ? ["一", "二", "三", "四", "五", "六", "日"]
      : ["日", "一", "二", "三", "四", "五", "六"];

  const selectedDayInfo = dayMap.get(selectedDate) ?? null;
  const selectedDayEvents = eventsByDate.get(selectedDate) ?? [];

  return (
    <div className="mx-auto max-w-[1440px] space-y-3">
      {/* Compact Header Toolbar */}
      <div className="desk-glass flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-desk-border px-4 py-2.5 shadow-sm">
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center overflow-hidden rounded-xl border border-desk-border bg-desk-surface">
            <button
              type="button"
              onClick={() => shiftMonth(-1)}
              title="向上滚动"
              className="px-2.5 py-1.5 text-desk-muted hover:bg-desk-surfaceMuted hover:text-desk-ink"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => {
                setActiveYearMonth(todayStr.slice(0, 7));
                const [y, m] = todayStr.split("-").map(Number);
                setVisibleMonthTitle(`${y} 年 ${m} 月`);
                scrollToWeek(currentWeekStart, "smooth");
                setSelectedDate(todayStr);
              }}
              className="border-x border-desk-border px-3 py-1.5 text-xs font-medium text-desk-ink hover:bg-desk-surfaceMuted"
            >
              回到今天
            </button>
            <button
              type="button"
              onClick={() => shiftMonth(1)}
              title="向下滚动"
              className="px-2.5 py-1.5 text-desk-muted hover:bg-desk-surfaceMuted hover:text-desk-ink"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
          <h2 className="ml-1 text-base font-bold tracking-tight text-desk-ink tabular-nums">
            {visibleMonthTitle}
          </h2>
        </div>

        <div className="hidden items-center gap-3 text-[11px] text-desk-muted sm:flex">
          <span className="inline-flex items-center gap-1">
            <span className="h-2 w-2 rounded-full bg-rose-500" />
            法定节假日
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-2 w-2 rounded-full bg-slate-400" />
            周末
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-2 w-2 rounded-full bg-amber-500" />
            请假
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-2 w-2 rounded-full bg-sky-500" />
            补班 / 日程
          </span>
        </div>
      </div>

      {/* Full-Width Continuous Vertical Scroll Calendar */}
      <div className="relative">
        <div
          ref={scrollRef}
          onScroll={handleScroll}
          className="scrollbar-thin h-[calc(100vh-11.2rem)] min-h-[560px] overflow-y-auto rounded-2xl border border-desk-border bg-desk-surface shadow-sm"
        >
        {/* Sticky Weekday Header */}
        <div
          data-cal-header="1"
          className="sticky top-0 z-10 grid grid-cols-7 border-b border-desk-border bg-desk-surfaceMuted/95 text-center text-xs font-semibold tracking-wider text-desk-muted backdrop-blur-md"
        >
          {weekdayHeaders.map((w) => (
            <div key={w} className="py-2.5">
              周{w}
            </div>
          ))}
        </div>

        {/* Continuous Week Rows */}
        <div className="divide-y divide-desk-border/60">
          {weeks.map((weekDates) => {
            const isCurrentWeek = weekDates[0] === currentWeekStart;
            return (
              <div
                key={weekDates[0]}
                data-week={weekDates[0]}
                className={`grid grid-cols-7 divide-x divide-desk-border/60 ${
                  isCurrentWeek ? "bg-sky-50/20 dark:bg-sky-950/15" : ""
                }`}
              >
                {weekDates.map((ymd) => {
                  const d = dayMap.get(ymd);
                  const isToday = ymd === todayStr;
                  const isSelected = drawerOpen && ymd === selectedDate;
                  const dayNum = Number(ymd.slice(8, 10));
                  const monthNum = Number(ymd.slice(5, 7));
                  const isFirstOfMonth = dayNum === 1;
                  const dayEvents = eventsByDate.get(ymd) ?? [];
                  const visibleEvents = dayEvents.slice(0, 3);
                  const extraCount = dayEvents.length - visibleEvents.length;
                  const isActiveMonth = ymd.slice(0, 7) === activeYearMonth;
                  const cleanLabel = d ? formatCleanDayLabel(d) : "";

                  const cellBg = isSelected
                    ? "bg-sky-50/95 dark:bg-sky-950/60 shadow-inner"
                    : !isActiveMonth
                      ? "bg-slate-100/80 opacity-45 hover:opacity-75 dark:bg-slate-950/75 dark:opacity-40 dark:hover:opacity-70"
                      : d?.day_type === "holiday"
                        ? "bg-rose-50/85 hover:bg-rose-100/60 dark:bg-rose-950/35 dark:hover:bg-rose-950/50"
                        : d?.day_type === "leave"
                          ? "bg-amber-50/80 hover:bg-amber-100/60 dark:bg-amber-950/30 dark:hover:bg-amber-950/45"
                          : d?.day_type === "weekend"
                            ? "bg-slate-100/90 hover:bg-slate-200/60 dark:bg-slate-800/60 dark:hover:bg-slate-800/80"
                            : "bg-white hover:bg-slate-50/80 dark:bg-slate-900/45 dark:hover:bg-slate-800/45";

                  return (
                    <button
                      key={ymd}
                      type="button"
                      onClick={() => openDayDrawer(ymd)}
                      className={`flex min-h-[126px] flex-col items-start p-2.5 text-left transition ${cellBg} ${
                        isSelected ? "ring-2 ring-inset ring-sky-500" : ""
                      }`}
                    >
                      <div className="flex w-full items-center justify-between gap-1">
                        <span
                          className={`inline-flex h-6 min-w-[24px] items-center justify-center rounded-full px-1.5 text-xs font-semibold tabular-nums ${
                            isToday
                              ? "bg-desk-accent text-desk-accentFg shadow-sm"
                              : isFirstOfMonth
                                ? "bg-sky-100 text-sky-800 dark:bg-sky-950/80 dark:text-sky-200"
                                : isActiveMonth
                                  ? "text-desk-ink"
                                  : "text-desk-muted"
                          }`}
                        >
                          {isFirstOfMonth && !isToday ? `${monthNum}月1日` : dayNum}
                        </span>

                        {d && (settings.showHolidays || d.is_overridden) && cleanLabel && (
                          <span
                            className={`max-w-[68%] truncate rounded-md px-1.5 py-0.5 text-[10px] font-medium ${
                              d.day_type === "holiday"
                                ? "bg-rose-100 text-rose-700 dark:bg-rose-900/70 dark:text-rose-200"
                                : d.day_type === "leave"
                                  ? "bg-amber-100 text-amber-800 dark:bg-amber-950/80 dark:text-amber-300"
                                  : d.day_type === "adjusted_workday"
                                    ? "bg-sky-100 text-sky-700 dark:bg-sky-950/80 dark:text-sky-300"
                                    : d.day_type === "weekend"
                                      ? "bg-slate-200/80 text-slate-600 dark:bg-slate-700/70 dark:text-slate-300"
                                      : "bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300"
                            }`}
                          >
                            {d.day_type === "adjusted_workday" ? "补班" : cleanLabel}
                          </span>
                        )}
                      </div>

                      <div className="mt-2 w-full space-y-1">
                        {visibleEvents.map((ev) => (
                          <div
                            key={ev.id}
                            className={`truncate rounded-md px-1.5 py-0.5 text-[11px] font-medium ${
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
            );
          })}
          </div>
        </div>

        {/* Floating Rounded Right Day Card (confined below weekday header inside scrollable area) */}
        {drawerOpen && (
          <aside
            className="animate-desk-pop-in absolute right-3 top-[2.875rem] bottom-3 z-20 flex w-[calc(100%-1.5rem)] max-w-[380px] flex-col overflow-hidden rounded-2xl border border-desk-border bg-desk-surface/95 shadow-2xl backdrop-blur-xl"
          >
            <div className="flex items-center justify-between border-b border-desk-border px-5 py-3.5">
              <div className="flex items-center gap-2">
                <CalendarDays className="h-4 w-4 text-sky-500" />
                <h3 className="text-sm font-bold tabular-nums text-desk-ink">
                  {selectedDate}
                </h3>
                <span className="text-xs font-medium text-desk-muted">
                  {formatWeekdayZh(selectedDate)}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                className="rounded-lg p-1.5 text-desk-muted hover:bg-desk-surfaceMuted hover:text-desk-ink"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="scrollbar-thin flex-1 space-y-5 overflow-y-auto p-5">
              {/* Day Attribute Override */}
              <section className="space-y-3 rounded-2xl border border-desk-border bg-desk-surfaceMuted/35 p-4">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-desk-ink">日期属性</span>
                  {selectedDayInfo && (
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                        selectedDayInfo.day_type === "leave"
                          ? "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300"
                          : selectedDayInfo.is_workday
                            ? "bg-sky-100 text-sky-700 dark:bg-sky-950 dark:text-sky-300"
                            : "bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300"
                      }`}
                    >
                      {formatCleanDayLabel(selectedDayInfo) ||
                        (selectedDayInfo.is_workday ? "工作日" : "非工作日")}
                    </span>
                  )}
                </div>

                <div className="grid grid-cols-4 gap-1 rounded-xl border border-desk-border bg-desk-surface p-0.5 text-xs">
                  {OVERRIDE_OPTIONS.map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => setOverrideType(opt.value)}
                      className={`rounded-lg py-1.5 font-medium transition ${
                        overrideType === opt.value
                          ? "bg-desk-surfaceMuted text-desk-ink shadow-sm ring-1 ring-desk-border"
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
                  placeholder="备注（如：年假、调休）"
                  className="w-full rounded-xl border border-desk-border bg-desk-surface px-3 py-2 text-xs text-desk-ink outline-none focus:border-sky-500"
                />

                <div className="flex items-center gap-2">
                  <button
                    disabled={offline}
                    onClick={async () => {
                      await onSetOverride(selectedDate, overrideType, overrideNote);
                      await refreshSelectedDayRange(selectedDate);
                    }}
                    className="flex-1 rounded-xl bg-desk-accent px-3 py-2 text-xs font-semibold text-desk-accentFg hover:opacity-90 disabled:opacity-50"
                  >
                    保存属性覆盖
                  </button>
                  {selectedDayInfo?.is_overridden && (
                    <button
                      disabled={offline}
                      onClick={async () => {
                        await onClearOverride(selectedDate);
                        await refreshSelectedDayRange(selectedDate);
                      }}
                      className="inline-flex items-center gap-1 rounded-xl border border-desk-border bg-desk-surface px-3 py-2 text-xs font-medium text-desk-muted hover:text-desk-ink"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      恢复
                    </button>
                  )}
                </div>
              </section>

              {/* Selected Day Events */}
              <section className="space-y-3">
                <div className="flex items-center justify-between">
                  <h4 className="text-xs font-bold text-desk-ink">当天日程</h4>
                  <span className="rounded-full bg-desk-surfaceMuted px-2 py-0.5 text-[10px] font-medium text-desk-muted">
                    {selectedDayEvents.length}
                  </span>
                </div>

                {selectedDayEvents.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-desk-border py-5 text-center text-xs text-desk-muted">
                    当天暂无固定日程
                  </div>
                ) : (
                  <div className="space-y-2">
                    {selectedDayEvents.map((ev) => (
                      <div
                        key={ev.id}
                        className="rounded-xl border border-desk-border bg-desk-surfaceMuted/40 p-3 text-xs"
                      >
                        {editingEvId === ev.id ? (
                          <div className="space-y-2">
                            <input
                              value={editEvTitle}
                              onChange={(e) => setEditEvTitle(e.target.value)}
                              placeholder="日程标题…"
                              className="w-full rounded-xl border border-desk-border bg-desk-surface px-2.5 py-1.5 text-xs text-desk-ink outline-none focus:border-sky-500"
                            />
                            <div className="grid grid-cols-2 gap-2">
                              <RoundedSelect
                                value={editEvType}
                                onChange={(v) => setEditEvType(v as EventType)}
                                options={[
                                  { value: "meeting", label: "会议" },
                                  { value: "exam", label: "考试" },
                                  { value: "milestone", label: "节点" },
                                  { value: "other", label: "日程" },
                                ]}
                              />
                              <input
                                type="time"
                                value={editEvTime}
                                onChange={(e) => setEditEvTime(e.target.value)}
                                className="rounded-xl border border-desk-border bg-desk-surface px-2 py-1.5 text-xs text-desk-ink outline-none focus:border-sky-500"
                              />
                            </div>
                            <input
                              value={editEvNotes}
                              onChange={(e) => setEditEvNotes(e.target.value)}
                              placeholder="补充备注（可选）"
                              className="w-full rounded-xl border border-desk-border bg-desk-surface px-2.5 py-1.5 text-xs text-desk-ink outline-none focus:border-sky-500"
                            />
                            <div className="flex justify-end gap-2">
                              <button
                                type="button"
                                onClick={() => setEditingEvId(null)}
                                className="text-[11px] text-desk-muted"
                              >
                                取消
                              </button>
                              <button
                                type="button"
                                disabled={offline || !editEvTitle.trim()}
                                onClick={async () => {
                                  const startIso = dateTimeLocalInTzToIso(
                                    `${selectedDate}T${editEvTime}`,
                                    settings.timeZone
                                  );
                                  if (!startIso) return;
                                  await onUpdateEvent(ev.id, {
                                    title: editEvTitle.trim(),
                                    event_type: editEvType,
                                    start_at: startIso,
                                    notes: editEvNotes.trim(),
                                  });
                                  setEditingEvId(null);
                                  await refreshSelectedDayRange(selectedDate);
                                }}
                                className="rounded-lg bg-desk-accent px-2.5 py-1 text-[11px] font-semibold text-desk-accentFg disabled:opacity-50"
                              >
                                保存
                              </button>
                            </div>
                          </div>
                        ) : (
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0 space-y-1">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span
                                  className={`rounded-md px-1.5 py-0.5 text-[10px] font-medium ${
                                    EVENT_PILL_CLASS[ev.event_type] ?? EVENT_PILL_CLASS.other
                                  }`}
                                >
                                  {EVENT_TYPE_LABELS[ev.event_type]}
                                </span>
                                <span className="font-semibold text-desk-ink">{ev.title}</span>
                              </div>
                              <div className="inline-flex items-center gap-1 text-[11px] text-desk-muted">
                                <Clock className="h-3 w-3" />
                                {formatDateTimeInTz(ev.start_at, settings.timeZone, "time")}
                              </div>
                              {ev.notes && (
                                <p className="text-[11px] leading-relaxed text-desk-muted">
                                  {ev.notes}
                                </p>
                              )}
                            </div>
                            <div className="flex shrink-0 items-center gap-0.5">
                              <button
                                type="button"
                                disabled={offline}
                                onClick={() => {
                                  setEditingEvId(ev.id);
                                  setEditEvTitle(ev.title);
                                  setEditEvType(ev.event_type);
                                  setEditEvTime(
                                    formatDateTimeInTz(ev.start_at, settings.timeZone, "time")
                                  );
                                  setEditEvNotes(ev.notes ?? "");
                                }}
                                className="rounded-lg p-1 text-desk-muted hover:bg-desk-surface hover:text-desk-ink"
                                title="编辑日程"
                              >
                                <Pencil className="h-3.5 w-3.5" />
                              </button>
                              <button
                                disabled={offline}
                                onClick={async () => {
                                  await onDeleteEvent(ev.id);
                                  setEventMap((prev) => {
                                    const next = new Map(prev);
                                    next.delete(ev.id);
                                    return next;
                                  });
                                }}
                                className="rounded-lg p-1 text-desk-muted hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/60"
                                title="删除"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </section>

              {/* Add Event Form */}
              <section className="space-y-2.5 border-t border-desk-border pt-4">
                <h4 className="text-xs font-bold text-desk-ink">新增日程</h4>
                <input
                  value={evTitle}
                  onChange={(e) => setEvTitle(e.target.value)}
                  placeholder="日程标题…"
                  className="w-full rounded-xl border border-desk-border bg-desk-surfaceMuted/50 px-3 py-2 text-xs text-desk-ink outline-none focus:border-sky-500 focus:bg-desk-surface"
                />
                <div className="grid grid-cols-2 gap-2">
                  <RoundedSelect
                    value={evType}
                    onChange={(v) => setEvType(v as EventType)}
                    options={[
                      { value: "meeting", label: "会议" },
                      { value: "exam", label: "考试" },
                      { value: "milestone", label: "节点" },
                      { value: "other", label: "日程" },
                    ]}
                  />
                  <input
                    type="time"
                    value={evTime}
                    onChange={(e) => setEvTime(e.target.value)}
                    className="rounded-xl border border-desk-border bg-desk-surfaceMuted/50 px-2.5 py-2 text-xs text-desk-ink outline-none focus:border-sky-500"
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
                  className="w-full rounded-xl border border-desk-border bg-desk-surfaceMuted/50 px-3 py-2 text-xs text-desk-ink outline-none focus:border-sky-500 focus:bg-desk-surface"
                />
                <button
                  disabled={offline || !evTitle.trim()}
                  onClick={async () => {
                    const startIso = dateTimeLocalInTzToIso(
                      `${selectedDate}T${evTime}`,
                      settings.timeZone
                    );
                    if (!startIso) return;
                    const remindIso =
                      evRemindOffset === "none"
                        ? null
                        : new Date(
                            new Date(startIso).getTime() - Number(evRemindOffset) * 60_000
                          ).toISOString();
                    await onCreateEvent({
                      title: evTitle.trim(),
                      event_type: evType,
                      start_at: startIso,
                      remind_at: remindIso,
                      notes: evNotes.trim(),
                    });
                    setEvTitle("");
                    setEvNotes("");
                    await refreshSelectedDayRange(selectedDate);
                  }}
                  className="inline-flex w-full items-center justify-center gap-1 rounded-xl bg-desk-accent px-3 py-2 text-xs font-semibold text-desk-accentFg hover:opacity-90 disabled:opacity-50"
                >
                  <Plus className="h-3.5 w-3.5" />
                  添加到 {selectedDate.slice(5)}
                </button>
              </section>
            </div>
          </aside>
        )}
      </div>
    </div>
  );
}
