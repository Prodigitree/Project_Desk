import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Table2,
  MessageSquare,
  FolderKanban,
  CalendarDays,
  ScrollText,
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
  ViewKey,
} from "./lib/types";
import { createApiClient } from "./lib/api";
import {
  loadCachedSnapshot,
  loadSettings,
  mergeCloudSettings,
  pickCloudSettings,
  saveCachedSnapshot,
  saveSettings,
} from "./lib/storage";
import type {
  EventType,
  MemoryCategory,
  MemoryScope,
  OverrideDayType,
  ProjectStatus,
  ReminderAckAction,
  TaskPriority,
  TaskStatus,
} from "@project-desk/shared";
import { TaskTableView } from "./components/TaskTableView";
import { formatWeekdayZh, todayYmdInTz } from "./lib/time";
import { CollabView } from "./components/CollabView";
import { ProjectsView } from "./components/ProjectsView";
import { CalendarView } from "./components/CalendarView";
import { LogsView } from "./components/LogsView";
import { TaskDrawer } from "./components/TaskDrawer";
import { SettingsModal } from "./components/SettingsModal";
import { ReminderToast } from "./components/ReminderToast";
import { WidgetView } from "./components/WidgetView";

const EMPTY_SNAPSHOT: SnapshotResponse = {
  generated_at: "",
  scope: { group_id: null, project_id: null, include_done: true },
  groups: [],
  projects: [],
  tasks: [],
  memories: [],
  calendar: { start: "", end: "", days: [], events: [] },
  recent_logs: [],
};

export function App() {
  const [settings, setSettings] = useState<AppSettings>(() => loadSettings());
  const [widgetMode, setWidgetMode] = useState<boolean>(
    () => new URLSearchParams(window.location.search).get("mode") === "widget"
  );
  const [view, setView] = useState<ViewKey>(() => loadSettings().defaultView);
  const [snapshot, setSnapshot] = useState<SnapshotResponse>(() => {
    const cached = loadCachedSnapshot();
    return cached ? { ...EMPTY_SNAPSHOT, ...cached, memories: cached.memories ?? [] } : EMPTY_SNAPSHOT;
  });
  const [aiLogs, setAiLogs] = useState<AiLog[]>([]);
  const [offline, setOffline] = useState(false);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [activeTask, setActiveTask] = useState<Task | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [pendingReminders, setPendingReminders] = useState<PendingReminder[]>([]);
  const [toast, setToast] = useState<string | null>(null);

  const api = useMemo(() => createApiClient(settings), [settings]);
  const lastPulledConnRef = useRef<string | null>(null);

  useEffect(() => {
    const root = document.documentElement;
    const prefersDark =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-color-scheme: dark)").matches;
    const useDark =
      settings.theme === "dark" || (settings.theme === "system" && prefersDark);
    if (useDark) {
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
      const normalized = { ...data, memories: data.memories ?? [] };
      setSnapshot(normalized);
      saveCachedSnapshot(normalized);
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

  // Pull cloud settings from private D1 once per connection key (apiUrl + apiToken)
  useEffect(() => {
    const connKey = `${settings.apiUrl.trim()}|${settings.apiToken.trim()}`;
    if (!settings.apiToken.trim() && window.location.hostname.endsWith(".pages.dev")) {
      return;
    }
    if (lastPulledConnRef.current === connKey) return;
    lastPulledConnRef.current = connKey;

    let cancelled = false;
    api
      .getCloudSettings()
      .then((res) => {
        if (cancelled || !res.settings) return;
        setSettings((prev) => {
          const merged = mergeCloudSettings(prev, res.settings);
          saveSettings(merged);
          return merged;
        });
      })
      .catch(() => {
        // Ignore when offline or unauthenticated
      });
    return () => {
      cancelled = true;
    };
  }, [api, settings.apiUrl, settings.apiToken]);

  // Heartbeat every 60s + reminder poll every 30s (respects quiet hours)
  useEffect(() => {
    let active = true;
    const inQuietHours = () => {
      if (!settings.quietHoursEnabled) return false;
      const now = new Date();
      const cur = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
      const start = settings.quietHoursStart;
      const end = settings.quietHoursEnd;
      if (start <= end) return cur >= start && cur <= end;
      return cur >= start || cur <= end;
    };

    const tickHeartbeat = () => {
      if (!offline) api.heartbeat().catch(() => {});
    };
    const tickReminders = async () => {
      if (inQuietHours()) {
        setPendingReminders([]);
        return;
      }
      try {
        const res = await api.getPendingReminders();
        if (!active) return;
        setPendingReminders(res.should_notify_this_device ? res.reminders : []);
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
  }, [api, offline, settings.quietHoursEnabled, settings.quietHoursStart, settings.quietHoursEnd]);

  const todayYmd = todayYmdInTz(settings.timeZone);
  const todayInfo =
    snapshot.calendar.days.find((d) => d.date === todayYmd) ?? snapshot.calendar.days[0];

  const handleSaveSettings = (next: AppSettings) => {
    setSettings(next);
    saveSettings(next);
    const nextApi = createApiClient(next);
    nextApi
      .saveCloudSettings(pickCloudSettings(next))
      .then(() => showToast("设置已同步云端"))
      .catch(() => showToast("设置已保存本地"));
  };

  const handleToggleTheme = () => {
    const next: AppSettings = {
      ...settings,
      theme: settings.theme === "dark" ? "light" : "dark",
    };
    setSettings(next);
    saveSettings(next);
    api.saveCloudSettings(pickCloudSettings(next)).catch(() => {});
  };

  const handleUpdateTask = async (id: string, patch: Partial<Task>) => {
    await api.updateTask(id, patch);
    await refresh();
  };

  const handleCreateTask = async (input: {
    group_id: string;
    project_id?: string | null;
    parent_id?: string | null;
    title: string;
    status?: TaskStatus;
    priority?: TaskPriority;
    owner_ai?: string | null;
  }) => {
    await api.createTask(input);
    await refresh();
    showToast("已添加任务");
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

  const navItems: { key: ViewKey; label: string; icon: typeof Table2 }[] = [
    { key: "table", label: "任务表", icon: Table2 },
    { key: "collab", label: "协作讨论", icon: MessageSquare },
    { key: "projects", label: "项目与记忆", icon: FolderKanban },
    { key: "calendar", label: "日历", icon: CalendarDays },
    { key: "logs", label: "日志", icon: ScrollText },
  ];

  if (widgetMode) {
    return (
      <WidgetView
        groups={snapshot.groups}
        tasks={snapshot.tasks}
        events={snapshot.calendar.events}
        todayInfo={todayInfo}
        settings={settings}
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
      <header className="sticky top-0 z-30 border-b border-slate-200/80 bg-white/90 backdrop-blur dark:border-slate-800 dark:bg-slate-950/90">
        <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-3 px-4 py-2.5 sm:px-6">
          <div className="flex items-center gap-3">
            <img src="/icon.svg" alt="Project Desk" className="h-7 w-7 rounded-lg" />
            <div>
              <h1 className="text-sm font-bold leading-tight text-slate-900 dark:text-slate-100">
                Daily: Project Desk
              </h1>
              <div className="flex items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                <span>v0.12.0</span>
                {todayInfo && (
                  <>
                    <span className="text-slate-600 dark:text-slate-300">
                      今天 {todayInfo.date.slice(5)} {formatWeekdayZh(todayInfo.date)}
                    </span>
                    <span
                      className={`rounded px-1.5 font-medium ${
                        todayInfo.is_workday
                          ? "bg-sky-50 text-sky-700 dark:bg-sky-950 dark:text-sky-300"
                          : "bg-emerald-50 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300"
                      }`}
                    >
                      {todayInfo.is_workday ? "工作日" : "非工作日"}
                      {todayInfo.label &&
                      todayInfo.label !== "工作日" &&
                      todayInfo.label !== "周末"
                        ? ` · ${todayInfo.label}`
                        : ""}
                    </span>
                  </>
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
                  className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-medium transition ${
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
              title="设置中心"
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
          当前离线，仅支持只读浏览。
          {errorMsg ? ` ${errorMsg}` : ""}
        </div>
      )}

      {/* Main Content */}
      <main className="mx-auto w-full max-w-[1440px] flex-1 px-4 py-5 sm:px-6">
        {view === "table" && (
          <TaskTableView
            groups={snapshot.groups}
            projects={snapshot.projects}
            tasks={snapshot.tasks}
            settings={settings}
            offline={offline}
            onSelectTask={setActiveTask}
            onUpdateTask={handleUpdateTask}
            onCreateTask={handleCreateTask}
          />
        )}

        {view === "collab" && (
          <CollabView
            groups={snapshot.groups}
            projects={snapshot.projects}
            settings={settings}
            offline={offline}
            onFetchMessages={async (params) => {
              const res = await api.getCollabMessages(params);
              return res.messages;
            }}
            onPostMessage={async (input) => {
              const res = await api.postCollabMessage(input);
              return res.message;
            }}
            onRunReview={async (input) => {
              const res = await api.runCollabReview(input);
              return res.message;
            }}
            onDeleteMessage={async (id) => {
              await api.deleteCollabMessage(id);
              showToast("已删除协作消息");
            }}
            onCreateTaskFromMsg={async (input) => {
              await api.createTask(input);
              await refresh();
              showToast("已转为任务");
            }}
            onCreateMemoryFromMsg={async (input) => {
              await api.createMemory(input);
              await refresh();
              showToast("已存入共享记忆");
            }}
            onOpenSettings={() => setSettingsOpen(true)}
            onNotify={showToast}
          />
        )}

        {view === "projects" && (
          <ProjectsView
            groups={snapshot.groups}
            projects={snapshot.projects}
            memories={snapshot.memories}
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
            onUpdateProject={async (
              id: string,
              input: {
                name?: string;
                status?: ProjectStatus;
                brief?: string;
                repo_url?: string | null;
              }
            ) => {
              await api.updateProject(id, input);
              await refresh();
              showToast("已更新项目");
            }}
            onAddDecision={async (pid, input) => {
              await api.addDecision(pid, input);
              await refresh();
              showToast("已记录决策");
            }}
            onCreateMemory={async (input: {
              scope: MemoryScope;
              category: MemoryCategory;
              title: string;
              content: string;
            }) => {
              await api.createMemory(input);
              await refresh();
              showToast("已新增共享记忆");
            }}
            onDeleteMemory={async (id: string) => {
              await api.deleteMemory(id);
              await refresh();
              showToast("已删除共享记忆");
            }}
            onCopySnapshot={handleCopySnapshot}
          />
        )}

        {view === "calendar" && (
          <CalendarView
            settings={settings}
            offline={offline}
            onFetchRange={(start, end) => api.getCalendarDays(start, end)}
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
              remind_at?: string | null;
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
          />
        )}

        {view === "logs" && (
          <LogsView
            readableLogs={snapshot.recent_logs}
            aiLogs={aiLogs}
            settings={settings}
            offline={offline}
            onLoadAiLogs={async () => {
              if (offline) return;
              const res = await api.getAiLogs({ limit: 60 });
              setAiLogs(res.logs);
            }}
          />
        )}
      </main>

      {/* Slide-over detail drawer */}
      <TaskDrawer
        task={activeTask}
        allTasks={snapshot.tasks}
        groups={snapshot.groups}
        projects={snapshot.projects}
        settings={settings}
        offline={offline}
        onClose={() => setActiveTask(null)}
        onSave={handleUpdateTask}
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
