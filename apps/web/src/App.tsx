import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  LayoutDashboard,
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
  Menu,
  X,
} from "lucide-react";
import type {
  AiLog,
  AppSettings,
  CollabDispatchStatus,
  CollabMessage,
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
import { ControlTowerView } from "./components/ControlTowerView";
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
  const [collabMessages, setCollabMessages] = useState<CollabMessage[]>([]);
  const [offline, setOffline] = useState(false);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [activeTask, setActiveTask] = useState<Task | null>(null);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [pendingReminders, setPendingReminders] = useState<PendingReminder[]>([]);
  const [toast, setToast] = useState<string | null>(null);

  const api = useMemo(() => createApiClient(settings), [settings]);
  const lastPulledConnRef = useRef<string | null>(null);
  const silentBusyRef = useRef(false);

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

  useEffect(() => {
    const root = document.documentElement;
    root.dataset.font = settings.fontFamily || "system";
    const sizeMap: Record<string, string> = {
      xs: "14.5px",
      sm: "15.25px",
      md: "16px",
      lg: "17.5px",
    };
    root.style.fontSize = sizeMap[settings.fontSize || "md"] || "16px";
  }, [settings.fontFamily, settings.fontSize]);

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
      api
        .getCollabMessages()
        .then((res) => setCollabMessages(res.messages ?? []))
        .catch(() => {});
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

  // Silent auto-refresh every 15s while page is visible
  const silentRefresh = useCallback(async () => {
    if (silentBusyRef.current || document.visibilityState !== "visible") return;
    silentBusyRef.current = true;
    try {
      const data = await api.getSnapshot(true, 14);
      const normalized = { ...data, memories: data.memories ?? [] };
      setSnapshot(normalized);
      saveCachedSnapshot(normalized);
      setOffline(false);
      setErrorMsg(null);
      api
        .getCollabMessages()
        .then((res) => setCollabMessages(res.messages ?? []))
        .catch(() => {});
    } catch {
      // Keep UI calm during transient background poll errors
    } finally {
      silentBusyRef.current = false;
    }
  }, [api]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      void silentRefresh();
    }, 15_000);
    const onVisChange = () => {
      if (document.visibilityState === "visible") {
        void silentRefresh();
      }
    };
    document.addEventListener("visibilitychange", onVisChange);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisChange);
    };
  }, [silentRefresh]);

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
        if (!cancelled) {
          lastPulledConnRef.current = null;
        }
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

  const handleSaveSettings = (next: AppSettings, options?: { silent?: boolean }) => {
    const silent = Boolean(options?.silent);
    const prevConnKey = `${settings.apiUrl.trim()}|${settings.apiToken.trim()}`;
    const nextConnKey = `${next.apiUrl.trim()}|${next.apiToken.trim()}`;
    setSettings(next);
    saveSettings(next);
    const nextApi = createApiClient(next);

    if (nextConnKey !== prevConnKey && next.apiToken.trim()) {
      nextApi
        .getCloudSettings()
        .then((res) => {
          if (res.settings) {
            const merged = mergeCloudSettings(next, res.settings);
            const finalSettings: AppSettings = {
              ...merged,
              feishuAppId: next.feishuAppId.trim() || merged.feishuAppId,
              feishuAppSecret: next.feishuAppSecret.trim() || merged.feishuAppSecret,
              feishuVerificationToken:
                next.feishuVerificationToken.trim() || merged.feishuVerificationToken,
              feishuEncryptKey: next.feishuEncryptKey.trim() || merged.feishuEncryptKey,
              collabLlmApiKey: next.collabLlmApiKey.trim() || merged.collabLlmApiKey,
              devinApiKey: next.devinApiKey.trim() || merged.devinApiKey,
            };
            lastPulledConnRef.current = nextConnKey;
            setSettings(finalSettings);
            saveSettings(finalSettings);
            if (!silent) showToast("已连接并同步云端设置");
            return;
          }
          return nextApi.saveCloudSettings(pickCloudSettings(next)).then(() => {
            lastPulledConnRef.current = nextConnKey;
            if (!silent) showToast("设置已同步云端");
          });
        })
        .catch(() => {
          if (!silent) showToast("设置已保存本地");
        });
      return;
    }

    nextApi
      .saveCloudSettings(pickCloudSettings(next))
      .then((res) => {
        if (res?.settings) {
          const merged = mergeCloudSettings(next, res.settings);
          setSettings(merged);
          saveSettings(merged);
        }
        if (!silent) showToast("设置已同步云端");
      })
      .catch(() => {
        if (!silent) showToast("设置已保存本地");
      });
  };

  const [widgetInfo, setWidgetInfo] = useState<{
    supported: boolean;
    visible: boolean;
    show_on_startup: boolean;
  } | null>(null);

  const getTauriInvoke = () => {
    if (typeof window === "undefined") return null;
    const inv = (window as unknown as {
      __TAURI_INTERNALS__?: {
        invoke?: <T = unknown>(cmd: string, args?: Record<string, unknown>) => Promise<T>;
      };
    }).__TAURI_INTERNALS__?.invoke;
    return typeof inv === "function" ? inv : null;
  };

  useEffect(() => {
    const inv = getTauriInvoke();
    if (!inv) return;
    void inv<{ supported: boolean; visible: boolean; show_on_startup: boolean }>(
      "widget_get_state"
    )
      .then((res) => setWidgetInfo(res))
      .catch(() => {});
  }, []);

  // Auto-start local-daemon on desktop launch when enabled in preferences
  const didAutoStartDaemonRef = useRef(false);
  useEffect(() => {
    if (didAutoStartDaemonRef.current) return;
    const inv = getTauriInvoke();
    if (!inv || !settings.apiUrl?.trim() || !settings.apiToken?.trim()) return;
    didAutoStartDaemonRef.current = true;
    void inv<{ supported: boolean; running: boolean; node_available: boolean; auto_start?: boolean }>(
      "daemon_status"
    )
      .then((st) => {
        if (st.supported && st.auto_start && st.node_available && !st.running) {
          return inv("daemon_start", {
            apiUrl: settings.apiUrl.trim(),
            apiToken: settings.apiToken.trim(),
          });
        }
        return undefined;
      })
      .catch(() => {});
  }, [settings.apiUrl, settings.apiToken]);

  const handleToggleDesktopWidget = async () => {
    const inv = getTauriInvoke();
    if (!inv) {
      setWidgetMode(true);
      return;
    }
    try {
      const next = await inv<{
        supported: boolean;
        visible: boolean;
        show_on_startup: boolean;
      }>("widget_toggle");
      setWidgetInfo(next);
    } catch {
      setWidgetMode(true);
    }
  };

  const handleToggleWidgetStartup = async () => {
    const inv = getTauriInvoke();
    if (!inv || !widgetInfo) return;
    try {
      const next = await inv<{
        supported: boolean;
        visible: boolean;
        show_on_startup: boolean;
      }>("widget_set_startup", { enabled: !widgetInfo.show_on_startup });
      setWidgetInfo(next);
      showToast(next.show_on_startup ? "已设为启动时显示小组件" : "已设为启动时默认隐藏小组件");
    } catch {
      // ignore
    }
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
    { key: "tower", label: "控制塔", icon: LayoutDashboard },
    { key: "table", label: "任务表", icon: Table2 },
    { key: "collab", label: "协作讨论", icon: MessageSquare },
    { key: "projects", label: "项目与记忆", icon: FolderKanban },
    { key: "calendar", label: "日历", icon: CalendarDays },
    { key: "logs", label: "日志", icon: ScrollText },
    { key: "settings", label: "设置", icon: Settings },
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

  const renderSidebarContent = () => (
    <div className="flex h-full flex-col justify-between p-4">
      <div className="space-y-5">
        {/* Brand */}
        <div className="flex items-center justify-between gap-2 px-1">
          <div className="flex items-center gap-2.5">
            <img
              src="/icon-light.svg"
              alt="Project Desk"
              className="h-8 w-8 rounded-xl shadow-sm dark:hidden"
            />
            <img
              src="/icon-dark.svg"
              alt="Project Desk"
              className="hidden h-8 w-8 rounded-xl shadow-sm dark:block"
            />
            <div>
              <h1 className="text-sm font-bold leading-tight text-slate-900 dark:text-slate-100">
                Project Desk
              </h1>
              <span className="text-[11px] font-medium text-desk-muted">v0.25.24</span>
            </div>
          </div>
          <button
            onClick={() => setMobileNavOpen(false)}
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 lg:hidden dark:hover:bg-slate-800"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Today pill */}
        {todayInfo && (
          <div className="rounded-xl border border-desk-border/80 bg-desk-surfaceMuted/80 px-3 py-2.5">
            <div className="text-xs font-semibold text-desk-ink">
              {todayInfo.date.slice(5)} {formatWeekdayZh(todayInfo.date)}
            </div>
            <div className="mt-1 flex items-center gap-1.5">
              <span
                className={`inline-block h-1.5 w-1.5 rounded-full ${
                  todayInfo.is_workday ? "bg-sky-500" : "bg-emerald-500"
                }`}
              />
              <span className="text-[11px] font-medium text-desk-muted">
                {todayInfo.is_workday ? "工作日" : "非工作日"}
                {todayInfo.label &&
                todayInfo.label !== "工作日" &&
                todayInfo.label !== "周末"
                  ? ` · ${todayInfo.label}`
                  : ""}
              </span>
            </div>
          </div>
        )}

        {/* Nav items */}
        <nav className="space-y-1">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = view === item.key;
            return (
              <button
                key={item.key}
                onClick={() => {
                  setView(item.key);
                  setMobileNavOpen(false);
                }}
                className={`flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-[13px] font-medium transition ${
                  active
                    ? "bg-desk-accent text-desk-accentFg shadow-sm"
                    : "text-desk-muted hover:bg-desk-surfaceMuted hover:text-desk-ink"
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" />
                {item.label}
              </button>
            );
          })}
        </nav>
      </div>

      {/* Bottom utilities */}
      <div className="space-y-1 border-t border-slate-200/70 pt-3 dark:border-slate-800">
        <div className="flex items-center gap-1">
          <button
            onClick={() => void handleToggleDesktopWidget()}
            className="flex min-w-0 flex-1 items-center justify-between gap-2 rounded-xl px-3 py-2 text-xs font-medium text-slate-500 transition hover:bg-slate-100 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-slate-900 dark:hover:text-slate-200"
          >
            <span className="flex items-center gap-2.5 truncate">
              <PanelRight className="h-4 w-4 shrink-0" />
              桌面小组件
            </span>
            {widgetInfo?.supported && (
              <span
                className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                  widgetInfo.visible ? "bg-emerald-500" : "bg-slate-400/50"
                }`}
                title={widgetInfo.visible ? "显示中" : "已隐藏"}
              />
            )}
          </button>
          {widgetInfo?.supported && (
            <button
              type="button"
              onClick={() => void handleToggleWidgetStartup()}
              title={
                widgetInfo.show_on_startup
                  ? "启动时默认显示（点击改为隐藏）"
                  : "启动时默认隐藏（点击改为显示）"
              }
              className={`shrink-0 rounded-lg px-1.5 py-1 text-[10px] font-medium transition ${
                widgetInfo.show_on_startup
                  ? "bg-sky-500/15 text-sky-600 dark:text-sky-400"
                  : "text-slate-400 hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-slate-900"
              }`}
            >
              {widgetInfo.show_on_startup ? "自启" : "隐藏"}
            </button>
          )}
        </div>
        <button
          onClick={() => void refresh()}
          disabled={loading}
          className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-medium text-slate-500 transition hover:bg-slate-100 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-slate-900 dark:hover:text-slate-200"
        >
          <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
          刷新同步
        </button>
        <button
          onClick={handleToggleTheme}
          className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-medium text-slate-500 transition hover:bg-slate-100 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-slate-900 dark:hover:text-slate-200"
        >
          {settings.theme === "dark" ? (
            <Sun className="h-4 w-4" />
          ) : (
            <Moon className="h-4 w-4" />
          )}
          {settings.theme === "dark" ? "浅色模式" : "深色模式"}
        </button>
      </div>
    </div>
  );

  const isFullBleed = view === "collab" || view === "settings";

  return (
    <div
      className={
        isFullBleed
          ? "flex h-screen overflow-hidden bg-desk-bg text-desk-ink"
          : "flex min-h-screen bg-desk-bg text-desk-ink"
      }
    >
      {/* Desktop Sidebar */}
      <aside className="desk-glass hidden w-60 shrink-0 border-r border-desk-border lg:sticky lg:top-0 lg:block lg:h-screen">
        {renderSidebarContent()}
      </aside>

      {/* Mobile Drawer */}
      {mobileNavOpen && (
        <div
          className="fixed inset-0 z-40 flex bg-slate-950/40 backdrop-blur-sm lg:hidden"
          onClick={() => setMobileNavOpen(false)}
        >
          <aside
            className="desk-glass h-full w-64 border-r border-desk-border shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            {renderSidebarContent()}
          </aside>
        </div>
      )}

      {/* Main Column */}
      <div
        className={
          isFullBleed
            ? "flex min-w-0 min-h-0 flex-1 flex-col overflow-hidden"
            : "flex min-w-0 flex-1 flex-col"
        }
      >
        {/* Mobile Top Bar */}
        <header className="desk-glass sticky top-0 z-30 flex items-center justify-between border-b border-desk-border px-4 py-2.5 lg:hidden">
          <div className="flex items-center gap-2.5">
            <button
              onClick={() => setMobileNavOpen(true)}
              className="rounded-lg p-1.5 text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              <Menu className="h-5 w-5" />
            </button>
            <span className="text-sm font-bold text-slate-900 dark:text-slate-100">
              {navItems.find((n) => n.key === view)?.label ?? "Project Desk"}
            </span>
          </div>
          {todayInfo && (
            <span
              className={`rounded-lg px-2 py-0.5 text-[11px] font-medium ${
                todayInfo.is_workday
                  ? "bg-sky-50 text-sky-700 dark:bg-sky-950 dark:text-sky-300"
                  : "bg-emerald-50 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300"
              }`}
            >
              {formatWeekdayZh(todayInfo.date)} · {todayInfo.is_workday ? "工作日" : "非工作日"}
            </span>
          )}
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
        <main
          className={
            isFullBleed
              ? "w-full min-h-0 flex-1 overflow-hidden"
              : "mx-auto w-full max-w-[1440px] flex-1 px-4 py-6 sm:px-6 lg:px-8"
          }
        >
        {view === "tower" && (
          <ControlTowerView
            snapshot={snapshot}
            collabMessages={collabMessages}
            settings={settings}
            onSelectTask={setActiveTask}
            onUpdateTask={handleUpdateTask}
            onUpdateCollabStatus={async (id: string, status: CollabDispatchStatus) => {
              await api.updateCollabMessage(id, { dispatch_status: status });
              const res = await api.getCollabMessages();
              setCollabMessages(res.messages ?? []);
              showToast("已更新协同状态");
            }}
            onNavigate={setView}
          />
        )}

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
            onStreamMessage={api.streamCollabMessage}
            onRunReview={async (input) => {
              return api.runCollabReview(input);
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
            onUpdateMessage={async (id, patch) => {
              const res = await api.updateCollabMessage(id, patch);
              return res.message;
            }}
            onOpenSettings={() => setView("settings")}
            onNotify={showToast}
            onDispatchDevin={async (input) => {
              await api.dispatchDevinSession(input);
              await refresh();
              showToast("已派发至 Devin Cloud");
            }}
            onMessageDevin={async (sessionId, input) => {
              await api.messageDevinSession(sessionId, input);
              await refresh();
              showToast("已向 Devin 发送追问");
            }}
            onRetryMessage={async (id) => {
              const res = await api.retryCollabMessage(id);
              return res.message;
            }}
            onTriageMessage={async (id) => {
              const res = await api.triageCollabMessage(id);
              showToast("已完成在线评审拆解");
              return res.message;
            }}
            onConfirmTriage={async (id, actionId) => {
              const res = await api.confirmCollabTriage(id, actionId);
              await refresh();
              showToast("已确认入库");
              return res.message;
            }}
            onRevertTriage={async (id, actionId) => {
              const res = await api.revertCollabTriage(id, actionId);
              await refresh();
              showToast("已撤销入库");
              return res.message;
            }}
          />
        )}

        {view === "settings" && (
          <SettingsModal
            open={true}
            embedded={true}
            settings={settings}
            onClose={() => setView("table")}
            onSave={handleSaveSettings}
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
            onUpdateGroup={async (id, input) => {
              await api.updateGroup(id, input);
              await refresh();
              showToast("已更新项目组");
            }}
            onDeleteGroup={async (id) => {
              await api.deleteGroup(id);
              await refresh();
              showToast("已删除项目组");
            }}
            onCreateProject={async (input) => {
              await api.createProject(input);
              await refresh();
              showToast("已创建项目");
            }}
            onUpdateProject={async (
              id: string,
              input: {
                group_id?: string;
                name?: string;
                status?: ProjectStatus;
                brief?: string;
                repo_url?: string | null;
                workspace_path?: string | null;
              }
            ) => {
              await api.updateProject(id, input);
              await refresh();
              showToast("已更新项目");
            }}
            onDeleteProject={async (id) => {
              await api.deleteProject(id);
              await refresh();
              showToast("已删除项目");
            }}
            onAddDecision={async (pid, input) => {
              await api.addDecision(pid, input);
              await refresh();
              showToast("已记录决策");
            }}
            onUpdateDecision={async (id, input) => {
              await api.updateDecision(id, input);
              await refresh();
              showToast("已更新决策");
            }}
            onDeleteDecision={async (id) => {
              await api.deleteDecision(id);
              await refresh();
              showToast("已删除决策");
            }}
            onCreateMemory={async (input: {
              scope: MemoryScope;
              category: MemoryCategory;
              title: string;
              content: string;
              group_id?: string | null;
              project_id?: string | null;
            }) => {
              await api.createMemory(input);
              await refresh();
              showToast("已新增共享记忆");
            }}
            onUpdateMemory={async (
              id: string,
              input: {
                scope?: MemoryScope;
                category?: MemoryCategory;
                title?: string;
                content?: string;
                group_id?: string | null;
                project_id?: string | null;
              }
            ) => {
              await api.updateMemory(id, input);
              await refresh();
              showToast("已更新共享记忆");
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
            initialDays={snapshot.calendar.days}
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
            onUpdateEvent={async (id, input) => {
              await api.updateEvent(id, input);
              await refresh();
              showToast("已更新日程");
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
      </div>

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
        onDispatchDevin={async (task) => {
          const prompt = [
            `任务：${task.title}`,
            task.next_action ? `下一步：${task.next_action}` : "",
            task.detail_notes ? `\n补充详情：\n${task.detail_notes}` : "",
          ]
            .filter(Boolean)
            .join("\n");
          await api.dispatchDevinSession({
            prompt,
            title: task.title,
            linked_task_id: task.id,
          });
          await refresh();
          showToast("已派发至 Devin Cloud");
        }}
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
