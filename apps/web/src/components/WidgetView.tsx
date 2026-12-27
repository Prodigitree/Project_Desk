import { useMemo, useState } from "react";
import {
  AlertTriangle,
  CalendarDays,
  Circle,
  Maximize2,
  Plus,
  RefreshCw,
} from "lucide-react";
import type { AppSettings, DayInfo, ProjectGroup, ScheduleEvent, Task } from "../lib/types";
import { EVENT_TYPE_LABELS, resolveActorLabel } from "../lib/types";
import { formatDateTimeInTz, formatWeekdayZh } from "../lib/time";

interface WidgetViewProps {
  groups: ProjectGroup[];
  tasks: Task[];
  events: ScheduleEvent[];
  todayInfo?: DayInfo;
  settings: AppSettings;
  offline: boolean;
  loading: boolean;
  onRefresh: () => void;
  onCompleteTask: (task: Task) => Promise<void>;
  onQuickCapture: (groupId: string, title: string) => Promise<void>;
  onOpenMain: () => void;
}

const STATUS_WEIGHT: Record<string, number> = {
  blocked: 0,
  in_progress: 1,
  review: 2,
  todo: 3,
  inbox: 4,
  done: 9,
};

export function WidgetView({
  groups,
  tasks,
  events,
  todayInfo,
  settings,
  offline,
  loading,
  onRefresh,
  onCompleteTask,
  onQuickCapture,
  onOpenMain,
}: WidgetViewProps) {
  const [groupFilter, setGroupFilter] = useState<string>("all");
  const [draft, setDraft] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const groupMap = useMemo(() => new Map(groups.map((g) => [g.id, g])), [groups]);
  const taskMap = useMemo(() => new Map(tasks.map((t) => [t.id, t])), [tasks]);

  const activeTasks = useMemo(() => {
    return tasks
      .filter((t) => t.status !== "done")
      .filter((t) => groupFilter === "all" || t.group_id === groupFilter)
      .sort((a, b) => (STATUS_WEIGHT[a.status] ?? 5) - (STATUS_WEIGHT[b.status] ?? 5))
      .slice(0, 6);
  }, [tasks, groupFilter]);

  const upcomingEvents = useMemo(() => events.slice(0, 2), [events]);

  const targetGroupId =
    groupFilter !== "all" ? groupFilter : (groups[0]?.id ?? "");

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!draft.trim() || !targetGroupId || offline) return;
    setSubmitting(true);
    try {
      await onQuickCapture(targetGroupId, draft.trim());
      setDraft("");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="mx-auto flex min-h-screen w-full max-w-sm flex-col bg-white text-slate-900 shadow-2xl dark:bg-slate-950 dark:text-slate-100">
      {/* Draggable Title Bar (Tauri frameless window) */}
      <div
        data-tauri-drag-region
        className="flex items-center justify-between border-b border-slate-200 bg-slate-900 px-3.5 py-2.5 text-white dark:border-slate-800"
      >
        <div className="flex items-center gap-2" data-tauri-drag-region>
          <img src="/icon.svg" alt="" className="h-5 w-5 rounded" />
          <span className="text-xs font-bold tracking-wide">Project Desk</span>
          {todayInfo && (
            <span
              className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                todayInfo.is_workday
                  ? "bg-sky-500/25 text-sky-200"
                  : "bg-emerald-500/25 text-emerald-200"
              }`}
            >
              {formatWeekdayZh(todayInfo.date)} · {todayInfo.is_workday ? "工作日" : "非工作日"}
            </span>
          )}
        </div>
        <div className="flex items-center gap-1">
          <button
            onClick={onRefresh}
            disabled={loading}
            title="刷新同步"
            className="rounded p-1 text-slate-300 hover:bg-white/10 hover:text-white"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          </button>
          <button
            onClick={onOpenMain}
            title="返回完整主界面"
            className="rounded p-1 text-slate-300 hover:bg-white/10 hover:text-white"
          >
            <Maximize2 className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Group filter pills */}
      <div className="flex items-center gap-1.5 overflow-x-auto border-b border-slate-100 px-3 py-2 dark:border-slate-800">
        <button
          onClick={() => setGroupFilter("all")}
          className={`shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-medium transition ${
            groupFilter === "all"
              ? "bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900"
              : "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300"
          }`}
        >
          全部
        </button>
        {groups.map((g) => (
          <button
            key={g.id}
            onClick={() => setGroupFilter(g.id)}
            className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-medium transition ${
              groupFilter === g.id
                ? "bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900"
                : "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300"
            }`}
          >
            <span
              className="h-1.5 w-1.5 rounded-full"
              style={{ backgroundColor: g.color || "#64748b" }}
            />
            {g.name}
          </button>
        ))}
      </div>

      {/* Upcoming schedule strip */}
      {upcomingEvents.length > 0 && (
        <div className="space-y-1 border-b border-slate-100 bg-slate-50/70 px-3 py-2 dark:border-slate-800 dark:bg-slate-900/60">
          {upcomingEvents.map((ev) => (
            <div key={ev.id} className="flex items-center gap-1.5 text-[11px]">
              <CalendarDays className="h-3 w-3 shrink-0 text-sky-500" />
              <span className="font-medium text-slate-500">
                {formatDateTimeInTz(ev.start_at, settings.timeZone, "short")}
              </span>
              <span className="rounded bg-slate-200/70 px-1 text-[10px] text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                {EVENT_TYPE_LABELS[ev.event_type] ?? ev.event_type}
              </span>
              <span className="truncate font-medium text-slate-800 dark:text-slate-200">
                {ev.title}
              </span>
            </div>
          ))}
        </div>
      )}

      {/* Priority tasks list */}
      <div className="scrollbar-thin flex-1 divide-y divide-slate-100 overflow-y-auto dark:divide-slate-800">
        {activeTasks.map((t) => {
          const group = groupMap.get(t.group_id);
          const parent = t.parent_id ? taskMap.get(t.parent_id) : undefined;
          return (
            <div
              key={t.id}
              className="flex items-start gap-2.5 px-3 py-2.5 hover:bg-slate-50 dark:hover:bg-slate-900/60"
            >
              <button
                disabled={offline}
                onClick={() => void onCompleteTask(t)}
                title="一键完成"
                className="mt-0.5 shrink-0 text-slate-300 transition hover:text-emerald-500 disabled:cursor-not-allowed"
              >
                <Circle className="h-4 w-4" />
              </button>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5">
                  <span className="truncate text-xs font-medium text-slate-900 dark:text-slate-100">
                    {t.title}
                  </span>
                </div>
                {t.blocker ? (
                  <div className="mt-0.5 flex items-center gap-1 text-[11px] text-rose-600 dark:text-rose-400">
                    <AlertTriangle className="h-3 w-3 shrink-0" />
                    <span className="truncate">{t.blocker}</span>
                  </div>
                ) : t.next_action ? (
                  <div className="mt-0.5 truncate text-[11px] text-slate-500 dark:text-slate-400">
                    {t.next_action}
                  </div>
                ) : null}
                <div className="mt-1 flex flex-wrap items-center gap-1">
                  {group && (
                    <span className="rounded bg-slate-100 px-1.5 py-0.2 text-[10px] text-slate-500 dark:bg-slate-800 dark:text-slate-400">
                      {group.name}
                    </span>
                  )}
                  {parent && (
                    <span className="max-w-[110px] truncate rounded bg-sky-50 px-1.5 py-0.2 text-[10px] text-sky-700 dark:bg-sky-950/60 dark:text-sky-300">
                      ↳ {parent.title}
                    </span>
                  )}
                  {t.owner_ai && (
                    <span className="rounded bg-indigo-50 px-1.5 py-0.2 text-[10px] font-medium text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300">
                      @{resolveActorLabel(t.owner_ai, settings.actorProfiles)}
                    </span>
                  )}
                </div>
              </div>
            </div>
          );
        })}
        {activeTasks.length === 0 && (
          <div className="py-12 text-center text-xs text-slate-400">
            {offline ? "离线只读 · 暂无缓存任务" : "当前没有待推进的任务"}
          </div>
        )}
      </div>

      {/* Bottom quick-capture bar */}
      <form
        onSubmit={handleSubmit}
        className="flex items-center gap-1.5 border-t border-slate-200 bg-slate-50 p-2.5 dark:border-slate-800 dark:bg-slate-900"
      >
        <input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          disabled={offline || !targetGroupId}
          placeholder={
            offline
              ? "离线只读模式"
              : !targetGroupId
                ? "请先创建项目组"
                : "添加到收集箱..."
          }
          className="flex-1 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs outline-none focus:ring-2 focus:ring-sky-500 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-950"
        />
        <button
          type="submit"
          disabled={offline || submitting || !draft.trim() || !targetGroupId}
          className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-slate-900 text-white hover:bg-slate-800 disabled:opacity-40 dark:bg-sky-500 dark:text-slate-950"
        >
          <Plus className="h-3.5 w-3.5" />
        </button>
      </form>
    </div>
  );
}
