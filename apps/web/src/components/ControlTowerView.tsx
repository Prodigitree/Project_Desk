import {
  AlertTriangle,
  ArrowRight,
  CalendarDays,
  CheckCircle2,
  Circle,
  Clock,
  MessageSquare,
  Zap,
} from "lucide-react";
import type { Task } from "@project-desk/shared";
import type {
  AppSettings,
  CollabDispatchStatus,
  CollabMessage,
  SnapshotResponse,
  ViewKey,
} from "../lib/types";
import { PRIORITY_META, resolveActorLabel } from "../lib/types";
import { formatWeekdayZh, todayYmdInTz } from "../lib/time";

interface ControlTowerViewProps {
  snapshot: SnapshotResponse;
  collabMessages: CollabMessage[];
  settings: AppSettings;
  onSelectTask: (task: Task) => void;
  onUpdateTask: (id: string, patch: Partial<Task>) => Promise<void>;
  onUpdateCollabStatus: (id: string, status: CollabDispatchStatus) => Promise<void>;
  onNavigate: (view: ViewKey) => void;
}

function formatWaitDuration(iso: string | null | undefined): string {
  if (!iso) return "";
  const ms = Date.now() - Date.parse(iso);
  if (!Number.isFinite(ms) || ms < 60_000) return "刚刚";
  const hours = Math.floor(ms / 3_600_000);
  if (hours < 1) return `${Math.floor(ms / 60_000)}m`;
  if (hours < 24) return `${hours}h`;
  return `${Math.floor(hours / 24)}天`;
}

function getSourceBadge(source?: string): { label: string; cls: string } {
  if (source === "feishu") {
    return {
      label: "飞书",
      cls: "bg-sky-50 text-sky-700 dark:bg-sky-950/60 dark:text-sky-300",
    };
  }
  if (source === "wechat") {
    return {
      label: "微信",
      cls: "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300",
    };
  }
  if (source === "mcp") {
    return {
      label: "MCP",
      cls: "bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300",
    };
  }
  if (source === "api") {
    return {
      label: "模型",
      cls: "bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300",
    };
  }
  return {
    label: "网页",
    cls: "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300",
  };
}

export function ControlTowerView({
  snapshot,
  collabMessages,
  settings,
  onSelectTask,
  onUpdateTask,
  onUpdateCollabStatus,
  onNavigate,
}: ControlTowerViewProps) {
  const todayYmd = todayYmdInTz(settings.timeZone);
  const todayInfo =
    snapshot.calendar.days.find((d) => d.date === todayYmd) ?? snapshot.calendar.days[0];
  const todayWeekday = formatWeekdayZh(todayYmd);

  const todayEvents = snapshot.calendar.events.filter((e) =>
    e.start_at.startsWith(todayYmd)
  );

  const inProgressTasks = snapshot.tasks.filter((t) => t.status === "in_progress");
  const blockedTasks = snapshot.tasks.filter(
    (t) => t.status === "blocked" || (t.status !== "done" && t.blocker.trim() !== "")
  );
  const activeCollab = collabMessages.filter(
    (m) => m.dispatch_status === "pending" || m.dispatch_status === "in_progress"
  );

  const longestWaitIso = blockedTasks.reduce<string | null>((oldest, task) => {
    const t = task.updated_at;
    if (!oldest || Date.parse(t) < Date.parse(oldest)) return t;
    return oldest;
  }, null);

  // Group in-progress tasks by owner_ai
  const groupedInProgress = new Map<string, Task[]>();
  for (const task of inProgressTasks) {
    const owner = resolveActorLabel(task.owner_ai, settings.actorProfiles) || "未分配";
    const list = groupedInProgress.get(owner) ?? [];
    list.push(task);
    groupedInProgress.set(owner, list);
  }

  return (
    <div className="space-y-5">
      {/* Top 4 auto-aggregated metrics */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <button
          type="button"
          onClick={() => onNavigate("calendar")}
          className="group rounded-2xl border border-desk-border bg-desk-surface p-4 text-left shadow-sm transition hover:-translate-y-0.5 hover:border-sky-300/70 hover:shadow-md dark:hover:border-sky-700/70"
        >
          <div className="flex items-center gap-2 text-xs font-medium text-desk-muted">
            <span className="inline-flex h-6 w-6 items-center justify-center rounded-lg bg-sky-50 text-sky-600 dark:bg-sky-950/60 dark:text-sky-400">
              <CalendarDays className="h-3.5 w-3.5" />
            </span>
            今日节奏
          </div>
          <div className="mt-2.5 flex items-baseline gap-2">
            <span className="text-xl font-bold tracking-tight text-desk-ink">
              {todayYmd.slice(5)} {todayWeekday}
            </span>
          </div>
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
            {todayInfo && (
              <span
                className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                  todayInfo.is_workday
                    ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300"
                    : "bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300"
                }`}
              >
                {todayInfo.is_workday ? "工作日" : "非工作日"}
              </span>
            )}
            <span className="text-[11px] text-desk-muted">
              {todayEvents.length} 项日程
            </span>
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate("table")}
          className="group rounded-2xl border border-desk-border bg-desk-surface p-4 text-left shadow-sm transition hover:-translate-y-0.5 hover:border-indigo-300/70 hover:shadow-md dark:hover:border-indigo-700/70"
        >
          <div className="flex items-center gap-2 text-xs font-medium text-desk-muted">
            <span className="inline-flex h-6 w-6 items-center justify-center rounded-lg bg-indigo-50 text-indigo-600 dark:bg-indigo-950/60 dark:text-indigo-400">
              <Zap className="h-3.5 w-3.5" />
            </span>
            推进中
          </div>
          <div className="mt-2.5 text-2xl font-bold tabular-nums tracking-tight text-desk-ink">
            {inProgressTasks.length}
          </div>
          <div className="mt-1 text-[11px] text-desk-muted">
            {groupedInProgress.size} 个执行方正在处理
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate("table")}
          className="group rounded-2xl border border-desk-border bg-desk-surface p-4 text-left shadow-sm transition hover:-translate-y-0.5 hover:border-rose-300/70 hover:shadow-md dark:hover:border-rose-700/70"
        >
          <div className="flex items-center gap-2 text-xs font-medium text-desk-muted">
            <span className="inline-flex h-6 w-6 items-center justify-center rounded-lg bg-rose-50 text-rose-600 dark:bg-rose-950/60 dark:text-rose-400">
              <AlertTriangle className="h-3.5 w-3.5" />
            </span>
            卡点与等待
          </div>
          <div className="mt-2.5 text-2xl font-bold tabular-nums tracking-tight text-desk-ink">
            {blockedTasks.length}
          </div>
          <div className="mt-1 text-[11px] text-desk-muted">
            {longestWaitIso ? `最长等待 ${formatWaitDuration(longestWaitIso)}` : "当前无阻塞"}
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate("collab")}
          className="group rounded-2xl border border-desk-border bg-desk-surface p-4 text-left shadow-sm transition hover:-translate-y-0.5 hover:border-amber-300/70 hover:shadow-md dark:hover:border-amber-700/70"
        >
          <div className="flex items-center gap-2 text-xs font-medium text-desk-muted">
            <span className="inline-flex h-6 w-6 items-center justify-center rounded-lg bg-amber-50 text-amber-600 dark:bg-amber-950/60 dark:text-amber-400">
              <MessageSquare className="h-3.5 w-3.5" />
            </span>
            待处理协同
          </div>
          <div className="mt-2.5 text-2xl font-bold tabular-nums tracking-tight text-desk-ink">
            {activeCollab.length}
          </div>
          <div className="mt-1 text-[11px] text-desk-muted">
            {collabMessages.length} 条近期消息
          </div>
        </button>
      </div>

      {/* Main 2-column grid */}
      <div className="grid gap-4 lg:grid-cols-12">
        {/* Left: In-progress grouped by owner AI */}
        <div className="rounded-2xl border border-desk-border bg-desk-surface p-4 shadow-sm sm:p-5 lg:col-span-7">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              推进中任务
            </h2>
            <button
              type="button"
              onClick={() => onNavigate("table")}
              className="inline-flex items-center gap-1 text-xs font-medium text-sky-600 hover:text-sky-700 dark:text-sky-400"
            >
              查看任务表
              <ArrowRight className="h-3 w-3" />
            </button>
          </div>

          {inProgressTasks.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-200 py-10 text-center text-xs text-slate-400 dark:border-slate-800">
              当前没有进行中的任务
            </div>
          ) : (
            <div className="space-y-4">
              {Array.from(groupedInProgress.entries()).map(([owner, tasks]) => (
                <div key={owner}>
                  <div className="mb-1.5 flex items-center gap-2">
                    <span className="rounded-md bg-indigo-50 px-2 py-0.5 text-[11px] font-semibold text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300">
                      {owner}
                    </span>
                    <span className="text-[11px] text-slate-400">{tasks.length}</span>
                  </div>
                  <div className="divide-y divide-slate-100 rounded-xl border border-slate-100 dark:divide-slate-800 dark:border-slate-800">
                    {tasks.map((task) => {
                      const pri = PRIORITY_META[task.priority];
                      return (
                        <div
                          key={task.id}
                          className="flex items-start gap-2.5 px-3 py-2.5 transition hover:bg-slate-50 dark:hover:bg-slate-800/50"
                        >
                          <button
                            type="button"
                            onClick={() => void onUpdateTask(task.id, { status: "done" })}
                            className="mt-0.5 text-slate-300 hover:text-emerald-500"
                            title="标记完成"
                          >
                            <Circle className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => onSelectTask(task)}
                            className="min-w-0 flex-1 text-left"
                          >
                            <div className="flex items-center gap-2">
                              <span className="truncate text-sm font-medium text-slate-800 dark:text-slate-100">
                                {task.title}
                              </span>
                              <span
                                className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium ${pri.badge}`}
                              >
                                {pri.label}
                              </span>
                            </div>
                            {task.next_action && (
                              <p className="mt-0.5 truncate text-xs text-slate-500 dark:text-slate-400">
                                下一步：{task.next_action}
                              </p>
                            )}
                          </button>
                          <span className="shrink-0 text-[11px] text-slate-400">
                            {formatWaitDuration(task.updated_at)}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Right: Blockers + Active Collab Threads */}
        <div className="space-y-4 lg:col-span-5">
          {/* Blockers */}
          <div className="rounded-2xl border border-desk-border bg-desk-surface p-4 shadow-sm sm:p-5">
            <h2 className="mb-3 text-sm font-semibold text-slate-900 dark:text-slate-100">
              卡点与等待
            </h2>
            {blockedTasks.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-200 py-6 text-center text-xs text-slate-400 dark:border-slate-800">
                当前没有阻塞项
              </div>
            ) : (
              <div className="space-y-2">
                {blockedTasks.slice(0, 6).map((task) => (
                  <button
                    key={task.id}
                    type="button"
                    onClick={() => onSelectTask(task)}
                    className="block w-full rounded-xl border border-rose-100 bg-rose-50/40 px-3 py-2.5 text-left transition hover:border-rose-200 dark:border-rose-950/60 dark:bg-rose-950/20"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-xs font-semibold text-slate-800 dark:text-slate-100">
                        {task.title}
                      </span>
                      <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-rose-100 px-2 py-0.5 text-[10px] font-medium text-rose-700 dark:bg-rose-950 dark:text-rose-300">
                        <Clock className="h-2.5 w-2.5" />
                        {formatWaitDuration(task.updated_at)}
                      </span>
                    </div>
                    {task.blocker && (
                      <p className="mt-1 truncate text-[11px] text-rose-700/80 dark:text-rose-300/80">
                        {task.blocker}
                      </p>
                    )}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Active Collab Threads */}
          <div className="rounded-2xl border border-desk-border bg-desk-surface p-4 shadow-sm sm:p-5">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                活跃协同链路
              </h2>
              <button
                type="button"
                onClick={() => onNavigate("collab")}
                className="inline-flex items-center gap-1 text-xs font-medium text-sky-600 hover:text-sky-700 dark:text-sky-400"
              >
                进入协作室
                <ArrowRight className="h-3 w-3" />
              </button>
            </div>
            {activeCollab.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-200 py-6 text-center text-xs text-slate-400 dark:border-slate-800">
                暂无待处理协同消息
              </div>
            ) : (
              <div className="space-y-2">
                {activeCollab.slice(0, 5).map((msg) => {
                  const src = getSourceBadge(msg.source);
                  const senderLabel =
                    resolveActorLabel(msg.sender, settings.actorProfiles) || msg.sender;
                  return (
                    <div
                      key={msg.id}
                      className="rounded-xl border border-slate-100 bg-slate-50/60 px-3 py-2.5 dark:border-slate-800 dark:bg-slate-800/40"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex min-w-0 items-center gap-1.5">
                          <span
                            className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium ${src.cls}`}
                          >
                            {src.label}
                          </span>
                          <span className="truncate text-[11px] font-semibold text-slate-700 dark:text-slate-200">
                            {senderLabel}
                          </span>
                          <span className="text-[10px] text-slate-400">
                            · 等待 {formatWaitDuration(msg.created_at)}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => void onUpdateCollabStatus(msg.id, "done")}
                          className="inline-flex shrink-0 items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-0.5 text-[10px] font-medium text-slate-600 hover:border-emerald-300 hover:text-emerald-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
                        >
                          <CheckCircle2 className="h-3 w-3" />
                          标记解决
                        </button>
                      </div>
                      <p className="mt-1 line-clamp-2 text-xs text-slate-600 dark:text-slate-300">
                        {msg.content}
                      </p>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
