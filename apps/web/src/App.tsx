import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Kanban,
  ListTodo,
  FolderKanban,
  CalendarClock,
  RefreshCw,
  Settings,
  Sun,
  Moon,
  WifiOff,
  CheckCircle2,
  PanelRight,
} from "lucide-react";
import type {
  AiLog,
  AppSettings,
  PendingReminder,
  SnapshotResponse,
  Task,
} from "./lib/types";
import { createApiClient } from "./lib/api";
import {
  loadCachedSnapshot,
  loadSettings,
  saveCachedSnapshot,
  saveSettings,
} from "./lib/storage";
import type {
  EventType,
  OverrideDayType,
  ReminderAckAction,
  TaskPriority,
  TaskStatus,
} from "@project-desk/shared";
import { KanbanView } from "./components/KanbanView";
import { TodoView } from "./components/TodoView";
import { ProjectsView } from "./components/ProjectsView";
import { CalendarLogsView } from "./components/CalendarLogsView";
import { TaskDrawer } from "./components/TaskDrawer";
import { SettingsModal } from "./components/SettingsModal";
import { ReminderToast } from "./components/ReminderToast";
import { WidgetView } from "./components/WidgetView";

type ViewKey = "kanban" | "todo" | "projects" | "calendar";

const EMPTY_SNAPSHOT: SnapshotResponse = {
  generated_at: "",
  scope: { group_id: null, project_id: null, include_done: true },
  groups: [],
  projects: [],
  tasks: [],
  calendar: { start: "", end: "", days: [], events: [] },
  recent_logs: [],
};

export function App() {
  const [settings, setSettings] = useState<AppSettings>(() => loadSettings());
  const [widgetMode, setWidgetMode] = useState<boolean>(
    () => new URLSearchParams(window.location.search).get("mode") === "widget"
  );
  const [view, setView] = useState<ViewKey>("kanban");
  const [snapshot, setSnapshot] = useState<SnapshotResponse>(
    () => loadCachedSnapshot() ?? EMPTY_SNAPSHOT
  );
  const [aiLogs, setAiLogs] = useState<AiLog[]>([]);
  const [offline, setOffline] = useState(false);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [activeTask, setActiveTask] = useState<Task | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [pendingReminders, setPendingReminders] = useState<PendingReminder[]>([]);
  const [toast, setToast] = useState<string | null>(null);

  const api = useMemo(() => createApiClient(settings), [settings]);

  useEffect(() => {
    const root = document.documentElement;
    if (settings.theme === "dark") {
      root.classList.add("dark");
    } else {
      root.classList.remove("dark");
    }
  }, [settings.theme]);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 2200);
  }, []);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const data = await api.getSnapshot(true, 14);
      setSnapshot(data);
      saveCachedSnapshot(data);
      setOffline(false);
      setErrorMsg(null);
    } catch (err) {
      setOffline(true);
      setErrorMsg(err instanceof Error ? err.message : "连接后端失败");
    } finally {
      setLoading(false);
    }
  }, [api]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // Heartbeat every 60s + reminder poll every 30s
  useEffect(() => {
    let active = true;
    const tickHeartbeat = () => {
      if (!offline) {
        api.heartbeat().catch(() => {});
      }
    };
    const tickReminders = async () => {
      try {
        const res = await api.getPendingReminders();
        if (!active) return;
        if (res.should_notify_this_device) {
          setPendingReminders(res.reminders);
        } else {
          setPendingReminders([]);
        }
      } catch {
        // ignore poll failure when offline
      }
    };

    tickHeartbeat();
    void tickReminders();
    const hbTimer = window.setInterval(tickHeartbeat, 60_000);
    const remTimer = window.setInterval(() => void tickReminders(), 30_000);
    return () => {
      active = false;
      window.clearInterval(hbTimer);
      window.clearInterval(remTimer);
    };
  }, [api, offline]);

  const todayInfo = snapshot.calendar.days[0];

  const handleSaveSettings = (next: AppSettings) => {
    setSettings(next);
    saveSettings(next);
    showToast("设置已保存");
  };

  const handleToggleTheme = () => {
    const next: AppSettings = {
      ...settings,
      theme: settings.theme === "dark" ? "light" : "dark",
    };
    setSettings(next);
    saveSettings(next);
  };

  const handleQuickCreateKanban = async (groupId: string, status: TaskStatus) => {
    const title = window.prompt("请输入新任务短标题：");
    if (!title?.trim()) return;
    await api.createTask({ group_id: groupId, title: title.trim(), status });
    await refresh();
    showToast("已创建任务");
  };

  const handleMoveStatus = async (task: Task, status: TaskStatus) => {
    await api.updateTask(task.id, { status });
    await refresh();
  };

  const handleToggleDone = async (task: Task) => {
    await api.updateTask(task.id, {
      status: task.status === "done" ? "todo" : "done",
    });
    await refresh();
  };

  const handleQuickAddTodo = async (input: {
    group_id: string;
    project_id?: string | null;
    title: string;
    priority: TaskPriority;
    owner_ai?: string | null;
    status: "inbox" | "todo";
  }) => {
    await api.createTask(input);
    await refresh();
    showToast("已添加待办");
  };

  const handleCopySnapshot = async (projectId?: string, groupId?: string) => {
    const md = await api.getSnapshotMarkdown({
      projectId,
      groupId,
      includeDone: false,
    });
    await navigator.clipboard.writeText(md);
    showToast("已复制 Markdown 快照");
  };

  const handleAckReminder = async (
    reminder: PendingReminder,
    action: ReminderAckAction,
    snoozeMinutes?: number
  ) => {
    const snoozeUntil = snoozeMinutes
      ? new Date(Date.now() + snoozeMinutes * 60_000).toISOString()
      : null;
    await api.ackReminder({
      target_type: reminder.target_type,
      target_id: reminder.id,
      remind_at: reminder.remind_at,
      action,
      snooze_until: snoozeUntil,
    });
    setPendingReminders((prev) =>
      prev.filter(
        (r) =>
          !(
            r.target_type === reminder.target_type &&
            r.id === reminder.id &&
            r.remind_at === reminder.remind_at
          )
      )
    );
  };

  const navItems: { key: ViewKey; label: string; icon: typeof Kanban }[] = [
    { key: "kanban", label: "项目看板", icon: Kanban },
    { key: "todo", label: "日常待办", icon: ListTodo },
    { key: "projects", label: "项目与决策", icon: FolderKanban },
    { key: "calendar", label: "日程与日志", icon: CalendarClock },
  ];

  if (widgetMode) {
    return (
      <WidgetView
        groups={snapshot.groups}
        tasks={snapshot.tasks}
        events={snapshot.calendar.events}
        todayInfo={todayInfo}
        offline={offline}
        loading={loading}
        onRefresh={() => void refresh()}
        onCompleteTask={async (task) => {
          await api.updateTask(task.id, { status: "done" });
          await refresh();
        }}
        onQuickCapture={async (groupId, title) => {
          await api.createTask({ group_id: groupId, title, status: "inbox" });
          await refresh();
        }}
        onOpenMain={() => setWidgetMode(false)}
      />
    );
  }

  return (
    <div className="flex min-h-screen flex-col">
      {/* Header */}
      <header className="sticky top-0 z-30 border-b border-slate-200/80 bg-white/85 backdrop-blur dark:border-slate-800 dark:bg-slate-950/85">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-2.5 sm:px-6">
          <div className="flex items-center gap-3">
            <img src="/icon.svg" alt="Project Desk" className="h-7 w-7 rounded-lg" />
            <div>
              <h1 className="text-sm font-bold leading-tight text-slate-900 dark:text-slate-100">
                Daily: Project Desk
              </h1>
              <div className="flex items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                <span>v0.4.2</span>
                {todayInfo && (
                  <span
                    className={`rounded px-1.5 py-0.2 font-medium ${
                      todayInfo.is_workday
                        ? "bg-sky-50 text-sky-700 dark:bg-sky-950 dark:text-sky-300"
                        : "bg-emerald-50 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300"
                    }`}
                  >
                    今天 {todayInfo.date.slice(5)} · {todayInfo.label}
                  </span>
                )}
              </div>
            </div>
          </div>

          <nav className="flex items-center gap-1 overflow-x-auto">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = view === item.key;
              return (
                <button
                  key={item.key}
                  onClick={() => setView(item.key)}
                  className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                    active
                      ? "bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900"
                      : "text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  {item.label}
                </button>
              );
            })}
          </nav>

          <div className="flex items-center gap-1.5">
            <button
              onClick={() => setWidgetMode(true)}
              title="切换桌面小组件预览"
              className="rounded-lg p-2 text-slate-500 transition hover:bg-slate-100 hover:text-slate-800 dark:hover:bg-slate-800 dark:hover:text-slate-200"
            >
              <PanelRight className="h-4 w-4" />
            </button>
            <button
              onClick={() => void refresh()}
              disabled={loading}
              title="刷新同步"
              className="rounded-lg p-2 text-slate-500 transition hover:bg-slate-100 hover:text-slate-800 dark:hover:bg-slate-800 dark:hover:text-slate-200"
            >
              <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
            </button>
            <button
              onClick={handleToggleTheme}
              title="切换深浅色"
              className="rounded-lg p-2 text-slate-500 transition hover:bg-slate-100 hover:text-slate-800 dark:hover:bg-slate-800 dark:hover:text-slate-200"
            >
              {settings.theme === "dark" ? (
                <Sun className="h-4 w-4" />
              ) : (
                <Moon className="h-4 w-4" />
              )}
            </button>
            <button
              onClick={() => setSettingsOpen(true)}
              title="连接与提醒设置"
              className="rounded-lg p-2 text-slate-500 transition hover:bg-slate-100 hover:text-slate-800 dark:hover:bg-slate-800 dark:hover:text-slate-200"
            >
              <Settings className="h-4 w-4" />
            </button>
          </div>
        </div>
      </header>

      {/* Offline read-only banner */}
      {offline && (
        <div className="border-b border-amber-200 bg-amber-50 px-4 py-2 text-center text-xs text-amber-800 dark:border-amber-900 dark:bg-amber-950/60 dark:text-amber-200">
          <WifiOff className="mr-1.5 inline h-3.5 w-3.5" />
          当前离线（只读缓存模式），暂不支持写入。
          {errorMsg ? `（${errorMsg}）` : ""}
        </div>
      )}

      {/* Main Content */}
      <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-5 sm:px-6">
        {view === "kanban" && (
          <KanbanView
            groups={snapshot.groups}
            tasks={snapshot.tasks}
            offline={offline}
            onSelectTask={setActiveTask}
            onQuickCreate={(gid, st) => void handleQuickCreateKanban(gid, st)}
            onMoveStatus={(t, st) => void handleMoveStatus(t, st)}
          />
        )}

        {view === "todo" && (
          <TodoView
            groups={snapshot.groups}
            projects={snapshot.projects}
            tasks={snapshot.tasks}
            offline={offline}
            onSelectTask={setActiveTask}
            onToggleDone={(t) => void handleToggleDone(t)}
            onQuickAdd={handleQuickAddTodo}
          />
        )}

        {view === "projects" && (
          <ProjectsView
            groups={snapshot.groups}
            projects={snapshot.projects}
            offline={offline}
            onCreateGroup={async (input) => {
              await api.createGroup(input);
              await refresh();
              showToast("已创建项目组");
            }}
            onCreateProject={async (input) => {
              await api.createProject(input);
              await refresh();
              showToast("已创建项目");
            }}
            onAddDecision={async (pid, input) => {
              await api.addDecision(pid, input);
              await refresh();
              showToast("已记录决策");
            }}
            onCopySnapshot={handleCopySnapshot}
          />
        )}

        {view === "calendar" && (
          <CalendarLogsView
            days={snapshot.calendar.days}
            events={snapshot.calendar.events}
            readableLogs={snapshot.recent_logs}
            aiLogs={aiLogs}
            offline={offline}
            onSetOverride={async (date: string, dayType: OverrideDayType, note: string) => {
              await api.setDayOverride(date, dayType, note);
              await refresh();
              showToast(`已覆盖 ${date}`);
            }}
            onClearOverride={async (date: string) => {
              await api.deleteDayOverride(date);
              await refresh();
              showToast(`已恢复 ${date} 默认状态`);
            }}
            onCreateEvent={async (input: {
              title: string;
              event_type: EventType;
              start_at: string;
              notes: string;
            }) => {
              await api.createEvent(input);
              await refresh();
              showToast("已新增日程");
            }}
            onDeleteEvent={async (id: string) => {
              await api.deleteEvent(id);
              await refresh();
            }}
            onLoadAiLogs={async () => {
              if (offline) return;
              const res = await api.getAiLogs({ limit: 40 });
              setAiLogs(res.logs);
            }}
          />
        )}
      </main>

      {/* Slide-over detail drawer */}
      <TaskDrawer
        task={activeTask}
        groups={snapshot.groups}
        projects={snapshot.projects}
        offline={offline}
        onClose={() => setActiveTask(null)}
        onSave={async (id, updates) => {
          await api.updateTask(id, updates);
          await refresh();
          showToast("已保存任务");
        }}
        onDelete={async (id) => {
          await api.deleteTask(id);
          await refresh();
          showToast("已删除任务");
        }}
        onFetchLogs={async (entityId) => {
          const [r, a] = await Promise.all([
            api.getReadableLogs({ entityId, limit: 20 }),
            api.getAiLogs({ entityId, limit: 20 }),
          ]);
          return { readable: r.logs, ai: a.logs };
        }}
      />

      <SettingsModal
        open={settingsOpen}
        settings={settings}
        onClose={() => setSettingsOpen(false)}
        onSave={handleSaveSettings}
      />

      <ReminderToast
        reminders={pendingReminders}
        onAck={(r, action, snooze) => void handleAckReminder(r, action, snooze)}
      />

      {toast && (
        <div className="fixed left-1/2 top-16 z-50 flex -translate-x-1/2 items-center gap-1.5 rounded-full bg-slate-900 px-4 py-1.5 text-xs font-medium text-white shadow-lg dark:bg-slate-100 dark:text-slate-900">
          <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400 dark:text-emerald-600" />
          {toast}
        </div>
      )}
    </div>
  );
}
