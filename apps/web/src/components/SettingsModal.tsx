import { useEffect, useState } from "react";
import {
  Bell,
  BookOpen,
  Bot,
  CalendarDays,
  Check,
  ChevronDown,
  ChevronRight,
  Cloud,
  Copy,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  Inbox,
  KeyRound,
  Laptop,
  Palette,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Wifi,
  X,
} from "lucide-react";
import type {
  AiMemberProfile,
  AppSettings,
  LlmBillingInfo,
  LlmModelInfo,
  ViewKey,
} from "../lib/types";
import { createApiClient } from "../lib/api";
import {
  clearCachedSnapshot,
  syncActorProfilesFromMembers,
} from "../lib/storage";
import { COMMON_TIMEZONES } from "../lib/time";
import { RoundedSelect } from "./RoundedSelect";
import type { ReminderRoutingMode } from "@project-desk/shared";

const CURRENT_VERSION = "0.22.0";
const GITHUB_REPO = "Prodigitree/Project_Desk";

type SettingsTab =
  | "appearance"
  | "calendar"
  | "ai"
  | "reminders"
  | "connection"
  | "about";

type AiSubTab = "local" | "cloud" | "channels";

interface SettingsModalProps {
  open: boolean;
  embedded?: boolean;
  settings: AppSettings;
  onClose: () => void;
  onSave: (next: AppSettings) => void;
}

const INPUT_CLS =
  "w-full rounded-xl border border-desk-border bg-desk-surfaceMuted/50 px-3 py-2 text-xs text-desk-ink outline-none transition focus:border-sky-500 focus:bg-desk-surface focus:ring-2 focus:ring-sky-500/20";

const COMPACT_INPUT_CLS =
  "rounded-lg border border-desk-border bg-desk-surfaceMuted/50 px-2.5 py-1.5 text-xs text-desk-ink outline-none transition focus:border-sky-500 focus:bg-desk-surface focus:ring-2 focus:ring-sky-500/20";

const CARD_CLS =
  "rounded-2xl border border-desk-border bg-desk-surface p-4 sm:p-5 shadow-sm";

function parseAliases(raw: string): string[] {
  return Array.from(
    new Set(
      raw
        .split(/[,，\s]+/)
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean)
    )
  );
}

function sanitizeMemberId(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 32);
}

export function SettingsModal({
  open,
  embedded = false,
  settings,
  onClose,
  onSave,
}: SettingsModalProps) {
  const [tab, setTab] = useState<SettingsTab>("appearance");
  const [aiSubTab, setAiSubTab] = useState<AiSubTab>("cloud");
  const [draft, setDraft] = useState<AppSettings>(settings);
  const [showToken, setShowToken] = useState(false);
  const [showLocalGuide, setShowLocalGuide] = useState(false);
  const [showDevinGuide, setShowDevinGuide] = useState(false);
  const [showWecomLegacy, setShowWecomLegacy] = useState(false);

  // Track raw text while editing comma-separated aliases & member IDs
  const [aliasDrafts, setAliasDrafts] = useState<Record<string, string>>({});
  const [idDrafts, setIdDrafts] = useState<Record<string, string>>({});
  const [expandedOverrides, setExpandedOverrides] = useState<Record<string, boolean>>({});
  const [openaiError, setOpenaiError] = useState<string | null>(null);

  const [newMemberId, setNewMemberId] = useState("");
  const [newMemberLabel, setNewMemberLabel] = useState("");
  const [newMemberRole, setNewMemberRole] = useState("专项开发");
  const [memberError, setMemberError] = useState<string | null>(null);

  const [checking, setChecking] = useState(false);
  const [cacheCleared, setCacheCleared] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [testingRelay, setTestingRelay] = useState(false);
  const [relayMsg, setRelayMsg] = useState<string | null>(null);
  const [testingFeishu, setTestingFeishu] = useState(false);
  const [feishuMsg, setFeishuMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [fetchingModels, setFetchingModels] = useState(false);
  const [fetchedModels, setFetchedModels] = useState<LlmModelInfo[]>([]);
  const [fetchedBilling, setFetchedBilling] = useState<LlmBillingInfo | null>(null);
  const [modelsMsg, setModelsMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [updateInfo, setUpdateInfo] = useState<{
    checked: boolean;
    version: string | null;
    downloadUrl: string | null;
  }>({ checked: false, version: null, downloadUrl: null });

  useEffect(() => {
    if (open) {
      setDraft(settings);
      setAliasDrafts({});
      setIdDrafts({});
      setOpenaiError(null);
      setMemberError(null);
    }
  }, [open, settings]);

  if (!open) return null;

  const tabs: { key: SettingsTab; label: string; desc: string; icon: typeof Wifi }[] = [
    { key: "appearance", label: "外观与阅读", desc: "主题与密度", icon: Palette },
    { key: "calendar", label: "日历与时区", desc: "节假日与起始日", icon: CalendarDays },
    { key: "ai", label: "AI 与通道", desc: "模型与外部入口", icon: Bot },
    { key: "reminders", label: "提醒与设备", desc: "路由与免打扰", icon: Bell },
    { key: "connection", label: "连接与同步", desc: "API 与备份", icon: Wifi },
    { key: "about", label: "关于与文档", desc: "版本与教程", icon: BookOpen },
  ];

  const copyText = (key: string, value: string) => {
    navigator.clipboard?.writeText(value);
    setCopiedKey(key);
    window.setTimeout(() => setCopiedKey(null), 1600);
  };

  const apiBase = (
    draft.apiUrl || (typeof window !== "undefined" ? window.location.origin : "")
  ).replace(/\/+$/, "");
  const feishuWebhookUrl = `${apiBase}/webhooks/feishu`;
  const wechatRelayUrl = `${apiBase}/webhooks/wechat/relay`;
  const onlineMcpUrl = `${apiBase}/mcp`;
  const onlineMcpTokenUrl = draft.apiToken.trim()
    ? `${onlineMcpUrl}?token=${encodeURIComponent(draft.apiToken.trim())}`
    : onlineMcpUrl;

  const updateMember = (id: string, patch: Partial<AiMemberProfile>) => {
    setDraft((prev) => {
      const nextMembers = prev.aiMembers.map((m) =>
        m.id === id ? { ...m, ...patch } : m
      );
      return {
        ...prev,
        aiMembers: nextMembers,
        actorProfiles: syncActorProfilesFromMembers(nextMembers),
        aiActors: nextMembers.map((m) => m.id),
      };
    });
  };

  const commitAliasDraft = (id: string, raw: string) => {
    updateMember(id, { aliases: parseAliases(raw) });
  };

  const commitMemberId = (oldId: string, rawNewId: string) => {
    const clean = sanitizeMemberId(rawNewId);
    if (!clean) {
      setOpenaiError("ID 不能为空，请使用英文字母、数字、- 或 _");
      setIdDrafts((prev) => ({ ...prev, [oldId]: oldId }));
      return;
    }
    if (clean === oldId) {
      setOpenaiError(null);
      return;
    }
    if (draft.aiMembers.some((m) => m.id.toLowerCase() === clean)) {
      setOpenaiError(`ID "@${clean}" 已存在，请换一个唯一名称`);
      setIdDrafts((prev) => ({ ...prev, [oldId]: oldId }));
      return;
    }
    setOpenaiError(null);
    setDraft((prev) => {
      const nextMembers = prev.aiMembers.map((m) =>
        m.id === oldId ? { ...m, id: clean } : m
      );
      return {
        ...prev,
        aiMembers: nextMembers,
        triageModelMemberId:
          prev.triageModelMemberId === oldId ? clean : prev.triageModelMemberId,
        actorProfiles: syncActorProfilesFromMembers(nextMembers),
        aiActors: nextMembers.map((m) => m.id),
      };
    });
    setAliasDrafts((prev) => {
      if (!(oldId in prev)) return prev;
      const next = { ...prev, [clean]: prev[oldId] };
      delete next[oldId];
      return next;
    });
    setIdDrafts((prev) => {
      const next = { ...prev };
      delete next[oldId];
      return next;
    });
    setExpandedOverrides((prev) => {
      if (!(oldId in prev)) return prev;
      const next = { ...prev, [clean]: prev[oldId] };
      delete next[oldId];
      return next;
    });
  };

  const removeMember = (id: string) => {
    setDraft((prev) => {
      const nextMembers = prev.aiMembers.filter((m) => m.id !== id);
      return {
        ...prev,
        aiMembers: nextMembers,
        triageModelMemberId:
          prev.triageModelMemberId === id ? "" : prev.triageModelMemberId,
        actorProfiles: syncActorProfilesFromMembers(nextMembers),
        aiActors: nextMembers.map((m) => m.id),
      };
    });
  };

  const addLocalMember = () => {
    const cleanId = sanitizeMemberId(newMemberId);
    if (!cleanId) {
      setMemberError("请输入有效的英文 ID（仅字母、数字、-、_）");
      return;
    }
    if (draft.aiMembers.some((m) => m.id.toLowerCase() === cleanId)) {
      setMemberError(`ID "@${cleanId}" 已存在，请换一个唯一 ID`);
      return;
    }
    setMemberError(null);
    const nextMembers: AiMemberProfile[] = [
      ...draft.aiMembers,
      {
        id: cleanId,
        label: newMemberLabel.trim() || cleanId,
        role: newMemberRole.trim() || "本地工具",
        aliases: [],
        enabled: true,
        runtime: "local",
        transport: "mcp_stdio",
        autoReply: false,
      },
    ];
    setDraft((prev) => ({
      ...prev,
      aiMembers: nextMembers,
      actorProfiles: syncActorProfilesFromMembers(nextMembers),
      aiActors: nextMembers.map((m) => m.id),
    }));
    setNewMemberId("");
    setNewMemberLabel("");
  };

  const addBlankOpenAiEntry = () => {
    let idx = 1;
    let candidate = `openai-${idx}`;
    while (draft.aiMembers.some((m) => m.id.toLowerCase() === candidate)) {
      idx += 1;
      candidate = `openai-${idx}`;
    }
    setOpenaiError(null);
    const nextMembers: AiMemberProfile[] = [
      ...draft.aiMembers,
      {
        id: candidate,
        label: `自定义模型 ${idx}`,
        role: "云端模型",
        aliases: [],
        enabled: true,
        runtime: "cloud",
        transport: "openai_api",
        autoReply: true,
        modelId: "",
        endpoint: "",
        apiKey: "",
      },
    ];
    setDraft((prev) => ({
      ...prev,
      aiMembers: nextMembers,
      actorProfiles: syncActorProfilesFromMembers(nextMembers),
      aiActors: nextMembers.map((m) => m.id),
    }));
    setExpandedOverrides((prev) => ({ ...prev, [candidate]: true }));
  };

  const insertModelAsMember = (model: LlmModelInfo) => {
    const baseSlug = sanitizeMemberId(model.id.split("/").pop() || "cloud-model");
    let candidate = baseSlug || "cloud-model";
    let suffix = 2;
    while (draft.aiMembers.some((m) => m.id.toLowerCase() === candidate)) {
      candidate = `${baseSlug}-${suffix++}`;
    }
    const nextMembers: AiMemberProfile[] = [
      ...draft.aiMembers,
      {
        id: candidate,
        label: model.id.split("/").pop() || model.id,
        role: "云端模型",
        aliases: [],
        enabled: true,
        runtime: "cloud",
        transport: "openai_api",
        autoReply: true,
        modelId: model.id,
        endpoint: "",
        apiKey: "",
      },
    ];
    setDraft((prev) => ({
      ...prev,
      aiMembers: nextMembers,
      actorProfiles: syncActorProfilesFromMembers(nextMembers),
      aiActors: nextMembers.map((m) => m.id),
    }));
    setModelsMsg({ ok: true, text: `已将 ${model.id} 添加为聊天室成员 @${candidate}` });
  };

  const handleFetchModels = async () => {
    setFetchingModels(true);
    setModelsMsg(null);
    try {
      const api = createApiClient(draft);
      const res = await api.fetchLlmModels({
        llm_endpoint: draft.collabLlmEndpoint.trim() || undefined,
        llm_api_key: draft.collabLlmApiKey.trim() || undefined,
      });
      setFetchedModels(res.models ?? []);
      setFetchedBilling(res.billing ?? null);
      setModelsMsg({
        ok: true,
        text: `成功拉取 ${res.models?.length ?? 0} 个可用模型`,
      });
    } catch (err) {
      setModelsMsg({
        ok: false,
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setFetchingModels(false);
    }
  };

  const handleTestFeishu = async () => {
    setTestingFeishu(true);
    setFeishuMsg(null);
    try {
      const api = createApiClient(draft);
      const res = await api.testFeishuConnection({
        app_id: draft.feishuAppId.trim(),
        app_secret: draft.feishuAppSecret.trim(),
      });
      setFeishuMsg({
        ok: res.ok,
        text: res.ok ? "飞书凭证验证成功" : res.error || "验证失败",
      });
    } catch (err) {
      setFeishuMsg({
        ok: false,
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setTestingFeishu(false);
    }
  };

  const handleTestRelay = async () => {
    setTestingRelay(true);
    setRelayMsg(null);
    try {
      const res = await fetch(wechatRelayUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(draft.apiToken.trim()
            ? { Authorization: `Bearer ${draft.apiToken.trim()}` }
            : {}),
        },
        body: JSON.stringify({
          raw_text: "测试消息：Project Desk 微信中转连通性校验",
          device_name: "设置页自检",
        }),
      });
      setRelayMsg(res.ok ? "已写入协作室，请前往协作讨论查看" : `HTTP ${res.status}`);
    } catch (err) {
      setRelayMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setTestingRelay(false);
    }
  };

  const handleCheckUpdate = async () => {
    setChecking(true);
    try {
      const api = createApiClient(draft);
      const info = await api.checkUpdates();
      setUpdateInfo({
        checked: true,
        version: info.version,
        downloadUrl: info.downloadUrl ?? info.directUrl,
      });
    } finally {
      setChecking(false);
    }
  };

  const handleExportBackup = async () => {
    const api = createApiClient(draft);
    const jsonText = await api.exportBackup();
    const blob = new Blob([jsonText], { type: "application/json;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `project-desk-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleSave = () => {
    const nextMembers = draft.aiMembers.map((m) => ({
      ...m,
      aliases:
        m.id in aliasDrafts ? parseAliases(aliasDrafts[m.id]) : m.aliases,
    }));
    const next: AppSettings = {
      ...draft,
      aiMembers: nextMembers,
      actorProfiles: syncActorProfilesFromMembers(nextMembers),
      aiActors: nextMembers.map((m) => m.id),
    };
    onSave(next);
    if (!embedded) onClose();
  };

  const localMembers = draft.aiMembers.filter((m) => m.runtime === "local");
  const cloudCoreMembers = draft.aiMembers.filter(
    (m) => m.runtime === "cloud" && m.transport !== "openai_api"
  );
  const openAiMembers = draft.aiMembers.filter(
    (m) => m.runtime === "cloud" && m.transport === "openai_api"
  );
  const devinMember = cloudCoreMembers.find((m) => m.transport === "bot_webhook");
  const triageOptions = [
    { value: "", label: "未启用自动评审" },
    ...openAiMembers.map((m) => ({
      value: m.id,
      label: `${m.label} (@${m.id})`,
    })),
    ...fetchedModels.map((m) => ({ value: m.id, label: `路由模型：${m.id}` })),
  ];

  const renderPanelContent = () => (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden md:flex-row">
      {/* Left Navigation Rail */}
      <nav className="flex shrink-0 gap-1 overflow-x-auto border-b border-desk-border bg-desk-surfaceMuted/60 p-2.5 md:w-56 md:flex-col md:overflow-y-auto md:border-b-0 md:border-r md:p-3">
        {tabs.map((item) => {
          const Icon = item.icon;
          const active = tab === item.key;
          return (
            <button
              key={item.key}
              type="button"
              onClick={() => setTab(item.key)}
              className={`flex shrink-0 items-center gap-2.5 rounded-xl px-3 py-2.5 text-left transition ${
                active
                  ? "bg-desk-surface text-desk-ink shadow-sm ring-1 ring-desk-border"
                  : "text-desk-muted hover:bg-desk-surface/60 hover:text-desk-ink"
              }`}
            >
              <span
                className={`inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${
                  active
                    ? "bg-desk-accent text-desk-accentFg"
                    : "bg-desk-bg text-desk-muted"
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
              </span>
              <span className="min-w-0">
                <span className="block whitespace-nowrap text-xs font-semibold">
                  {item.label}
                </span>
                <span className="hidden truncate text-[10px] text-desk-muted md:block">
                  {item.desc}
                </span>
              </span>
            </button>
          );
        })}
      </nav>

      {/* Main Content Pane */}
      <div className="scrollbar-thin flex-1 overflow-y-auto bg-desk-bg/40 p-4 sm:p-6">
        {tab === "appearance" && (
          <div className="mx-auto max-w-2xl space-y-4">
            <div>
              <h3 className="text-base font-bold text-desk-ink">外观与阅读</h3>
              <p className="mt-0.5 text-xs text-desk-muted">
                自定义全局配色主题、表格密度与启动默认视图。
              </p>
            </div>
            <div className={`${CARD_CLS} space-y-5`}>
              <div>
                <label className="mb-2 block text-xs font-semibold text-desk-ink">
                  界面主题
                </label>
                <div className="grid grid-cols-3 gap-2">
                  {(["light", "dark", "system"] as const).map((themeVal) => (
                    <button
                      key={themeVal}
                      type="button"
                      onClick={() => setDraft((p) => ({ ...p, theme: themeVal }))}
                      className={`rounded-xl border px-3 py-2.5 text-xs font-medium transition ${
                        draft.theme === themeVal
                          ? "border-sky-500 bg-sky-50 text-sky-700 ring-1 ring-sky-500/30 dark:bg-sky-950/60 dark:text-sky-300"
                          : "border-desk-border bg-desk-surfaceMuted/50 text-desk-muted hover:text-desk-ink"
                      }`}
                    >
                      {themeVal === "light"
                        ? "浅色模式"
                        : themeVal === "dark"
                          ? "深色模式"
                          : "跟随系统"}
                    </button>
                  ))}
                </div>
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-desk-ink">
                    排版密度
                  </label>
                  <RoundedSelect
                    className="w-full"
                    value={draft.density}
                    onChange={(v) =>
                      setDraft((p) => ({ ...p, density: v as AppSettings["density"] }))
                    }
                    options={[
                      { value: "comfortable", label: "舒适（推荐）" },
                      { value: "normal", label: "标准" },
                      { value: "compact", label: "紧凑" },
                    ]}
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-desk-ink">
                    默认打开视图
                  </label>
                  <RoundedSelect
                    className="w-full"
                    value={draft.defaultView}
                    onChange={(v) => setDraft((p) => ({ ...p, defaultView: v as ViewKey }))}
                    options={[
                      { value: "tower", label: "控制塔" },
                      { value: "table", label: "任务表" },
                      { value: "collab", label: "协作讨论" },
                      { value: "projects", label: "项目与记忆" },
                      { value: "calendar", label: "日历" },
                      { value: "logs", label: "日志" },
                    ]}
                  />
                </div>
              </div>
            </div>
          </div>
        )}

        {tab === "calendar" && (
          <div className="mx-auto max-w-2xl space-y-4">
            <div>
              <h3 className="text-base font-bold text-desk-ink">日历与时区</h3>
              <p className="mt-0.5 text-xs text-desk-muted">
                影响任务截止时间、日志显示和工作日节假日标记。
              </p>
            </div>
            <div className={`${CARD_CLS} space-y-4`}>
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-desk-ink">
                    每周起始日
                  </label>
                  <RoundedSelect
                    className="w-full"
                    value={String(draft.weekStartsOn)}
                    onChange={(v) =>
                      setDraft((p) => ({ ...p, weekStartsOn: v === "0" ? 0 : 1 }))
                    }
                    options={[
                      { value: "1", label: "周一（默认）" },
                      { value: "0", label: "周日" },
                    ]}
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-desk-ink">
                    显示时区
                  </label>
                  <RoundedSelect
                    className="w-full"
                    value={draft.timeZone}
                    onChange={(v) => setDraft((p) => ({ ...p, timeZone: v }))}
                    options={COMMON_TIMEZONES.map((tz) => ({
                      value: tz.value,
                      label: tz.label,
                    }))}
                  />
                </div>
              </div>

              <label className="flex cursor-pointer items-center justify-between rounded-xl border border-desk-border bg-desk-surfaceMuted/50 px-3.5 py-2.5 text-xs">
                <span>
                  <span className="block font-semibold text-desk-ink">
                    显示法定节假日与调休标记
                  </span>
                  <span className="text-[11px] text-desk-muted">
                    在日历格子内自动标注休假、调休和请假状态
                  </span>
                </span>
                <input
                  type="checkbox"
                  checked={draft.showHolidays}
                  onChange={(e) =>
                    setDraft((p) => ({ ...p, showHolidays: e.target.checked }))
                  }
                  className="h-4 w-4 accent-sky-600"
                />
              </label>

              <div>
                <label className="mb-1.5 block text-xs font-semibold text-desk-ink">
                  请假默认备注
                </label>
                <input
                  type="text"
                  value={draft.defaultLeaveNote}
                  onChange={(e) =>
                    setDraft((p) => ({ ...p, defaultLeaveNote: e.target.value }))
                  }
                  className={INPUT_CLS}
                />
              </div>
            </div>
          </div>
        )}

        {tab === "ai" && (
          <div className="mx-auto max-w-3xl space-y-5">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-desk-ink">AI 与通道</h3>
                <p className="mt-0.5 text-xs text-desk-muted">
                  统一管理本地工作台、云端 AI、OpenAI 兼容接口和外部消息入口。协作室的 `@` 提及直接读取这里。
                </p>
              </div>
              <div className="flex items-center gap-1 rounded-xl border border-desk-border bg-desk-surfaceMuted p-1">
                {(
                  [
                    { key: "local", label: "本地工作台", icon: Laptop },
                    { key: "cloud", label: "云端 AI 与接口", icon: Cloud },
                    { key: "channels", label: "外部消息通道", icon: Inbox },
                  ] as const
                ).map((s) => {
                  const Icon = s.icon;
                  const active = aiSubTab === s.key;
                  return (
                    <button
                      key={s.key}
                      type="button"
                      onClick={() => setAiSubTab(s.key)}
                      className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                        active
                          ? "bg-desk-surface text-desk-ink shadow-sm ring-1 ring-desk-border"
                          : "text-desk-muted hover:text-desk-ink"
                      }`}
                    >
                      <Icon className="h-3.5 w-3.5" />
                      {s.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* SUB-TAB 1: LOCAL */}
            {aiSubTab === "local" && (
              <div className="space-y-4">
                <div className={CARD_CLS}>
                  <div className="mb-3 flex items-center justify-between">
                    <div>
                      <h4 className="text-sm font-bold text-desk-ink">本地桌面工具</h4>
                      <p className="text-[11px] text-desk-muted">
                        需电脑与应用在线，通过本地 MCP 或 CLI 守护进程读写项目与任务。
                      </p>
                    </div>
                    <span className="rounded-full bg-desk-surfaceMuted px-2.5 py-0.5 text-[11px] font-medium text-desk-muted ring-1 ring-desk-border">
                      {localMembers.length} 项
                    </span>
                  </div>

                  <div className="space-y-2.5">
                    {localMembers.map((m) => (
                      <div
                        key={m.id}
                        className="rounded-xl border border-desk-border bg-desk-surfaceMuted/40 p-3.5 space-y-2.5"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <input
                              type="checkbox"
                              checked={m.enabled}
                              onChange={(e) =>
                                updateMember(m.id, { enabled: e.target.checked })
                              }
                              className="h-4 w-4 accent-sky-600"
                            />
                            <span className="rounded-md bg-desk-bg px-2 py-0.5 font-mono text-[11px] font-medium text-desk-muted ring-1 ring-desk-border">
                              @{m.id}
                            </span>
                            <span
                              className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                                m.autoReply
                                  ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300"
                                  : "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300"
                              }`}
                            >
                              {m.autoReply ? "自动响应（本地 CLI）" : "共享读写（MCP）"}
                            </span>
                          </div>
                          <div className="flex items-center gap-3">
                            <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] text-desk-muted">
                              <input
                                type="checkbox"
                                checked={Boolean(m.autoReply)}
                                onChange={(e) =>
                                  updateMember(m.id, { autoReply: e.target.checked })
                                }
                                className="h-3.5 w-3.5 accent-sky-600"
                              />
                              自动响应
                            </label>
                            <button
                              type="button"
                              onClick={() => removeMember(m.id)}
                              className="rounded-lg p-1 text-desk-muted hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/60"
                              title="移除"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>

                        <div className="grid gap-2 sm:grid-cols-3">
                          <label className="space-y-1">
                            <span className="block text-[10px] font-medium text-desk-muted">
                              显示名称
                            </span>
                            <input
                              type="text"
                              value={m.label}
                              onChange={(e) =>
                                updateMember(m.id, { label: e.target.value })
                              }
                              className={`${COMPACT_INPUT_CLS} w-full`}
                            />
                          </label>
                          <label className="space-y-1">
                            <span className="block text-[10px] font-medium text-desk-muted">
                              角色定位
                            </span>
                            <input
                              type="text"
                              value={m.role}
                              onChange={(e) =>
                                updateMember(m.id, { role: e.target.value })
                              }
                              placeholder="如 全能执行 / 专项开发"
                              className={`${COMPACT_INPUT_CLS} w-full`}
                            />
                          </label>
                          <label className="space-y-1">
                            <span className="block text-[10px] font-medium text-desk-muted">
                              别名（逗号分隔，用于 @ 匹配）
                            </span>
                            <input
                              type="text"
                              value={
                                m.id in aliasDrafts
                                  ? aliasDrafts[m.id]
                                  : m.aliases.join(", ")
                              }
                              onChange={(e) =>
                                setAliasDrafts((prev) => ({
                                  ...prev,
                                  [m.id]: e.target.value,
                                }))
                              }
                              onBlur={(e) => commitAliasDraft(m.id, e.target.value)}
                              placeholder="如 ag, gpt, chatgpt"
                              className={`${COMPACT_INPUT_CLS} w-full`}
                            />
                          </label>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Add Local Member Card */}
                <div className={`${CARD_CLS} space-y-3`}>
                  <h4 className="text-sm font-bold text-desk-ink">添加本地工具</h4>
                  <div className="grid gap-2 sm:grid-cols-4">
                    <input
                      type="text"
                      placeholder="英文 ID（如 gemini-cli）"
                      value={newMemberId}
                      onChange={(e) => setNewMemberId(e.target.value)}
                      className={COMPACT_INPUT_CLS}
                    />
                    <input
                      type="text"
                      placeholder="显示名称"
                      value={newMemberLabel}
                      onChange={(e) => setNewMemberLabel(e.target.value)}
                      className={COMPACT_INPUT_CLS}
                    />
                    <input
                      type="text"
                      placeholder="角色定位"
                      value={newMemberRole}
                      onChange={(e) => setNewMemberRole(e.target.value)}
                      className={COMPACT_INPUT_CLS}
                    />
                    <button
                      type="button"
                      onClick={addLocalMember}
                      className="inline-flex items-center justify-center gap-1 rounded-lg bg-desk-accent px-3 py-1.5 text-xs font-medium text-desk-accentFg hover:opacity-90"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      添加工具
                    </button>
                  </div>
                  {memberError && <p className="text-xs text-rose-500">{memberError}</p>}
                </div>

                {/* Collapsible 3-step guide */}
                <div className="rounded-2xl border border-desk-border bg-desk-surface">
                  <button
                    type="button"
                    onClick={() => setShowLocalGuide((v) => !v)}
                    className="flex w-full items-center justify-between px-4 py-3 text-xs font-semibold text-desk-ink"
                  >
                    <span>3 步接入本地 MCP（Antigravity / Codex）</span>
                    {showLocalGuide ? (
                      <ChevronDown className="h-4 w-4 text-desk-muted" />
                    ) : (
                      <ChevronRight className="h-4 w-4 text-desk-muted" />
                    )}
                  </button>
                  {showLocalGuide && (
                    <div className="space-y-2 border-t border-desk-border px-4 py-3 text-xs text-desk-muted">
                      <p>
                        1. 构建 MCP 服务：
                        <code className="ml-1 rounded bg-desk-surfaceMuted px-1.5 py-0.5 text-desk-ink">
                          npm --workspace @project-desk/mcp-server run build
                        </code>
                      </p>
                      <p>
                        2. 配置 <code className="text-desk-ink">PROJECT_DESK_API_URL</code>{" "}
                        与 <code className="text-desk-ink">PROJECT_DESK_API_TOKEN</code> 环境变量。
                      </p>
                      <div className="flex items-center gap-2 pt-1">
                        <code className="flex-1 truncate rounded-lg border border-desk-border bg-desk-surfaceMuted px-2.5 py-1.5 text-desk-ink">
                          {apiBase}
                        </code>
                        <button
                          type="button"
                          onClick={() => copyText("apiBase", apiBase)}
                          className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-desk-border bg-desk-surface px-2.5 py-1.5 text-desk-ink hover:bg-desk-surfaceMuted"
                        >
                          {copiedKey === "apiBase" ? (
                            <Check className="h-3.5 w-3.5 text-emerald-500" />
                          ) : (
                            <Copy className="h-3.5 w-3.5" />
                          )}
                          复制 API
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* SUB-TAB 2: CLOUD AI & OPENAI ENTRIES */}
            {aiSubTab === "cloud" && (
              <div className="space-y-4">
                {/* Group 1: Core Cloud Agents (Devin / Gemini MCP) */}
                <div className={`${CARD_CLS} space-y-3`}>
                  <div className="flex items-center justify-between">
                    <div>
                      <h4 className="text-sm font-bold text-desk-ink">
                        云端协作成员（24×7 在线）
                      </h4>
                      <p className="text-[11px] text-desk-muted">
                        Devin 幕僚长通过现有 Bot 自动化触发；Gemini 通过在线远程 MCP 共享读写。
                      </p>
                    </div>
                    {!devinMember && (
                      <button
                        type="button"
                        onClick={() => {
                          const nextMembers: AiMemberProfile[] = [
                            ...draft.aiMembers,
                            {
                              id: "devin",
                              label: "幕僚长 (Devin)",
                              role: "架构审校",
                              aliases: ["chief", "claude"],
                              enabled: true,
                              runtime: "cloud",
                              transport: "bot_webhook",
                              autoReply: true,
                              webhookUrl: "",
                              webhookSecret: "",
                            },
                          ];
                          setDraft((p) => ({ ...p, aiMembers: nextMembers }));
                        }}
                        className="inline-flex items-center gap-1 rounded-lg border border-desk-border bg-desk-surfaceMuted px-2.5 py-1 text-xs font-medium text-desk-ink hover:bg-desk-bg"
                      >
                        <Plus className="h-3.5 w-3.5" /> 添加幕僚长
                      </button>
                    )}
                  </div>

                  <div className="space-y-2.5">
                    {cloudCoreMembers.map((m) => (
                      <div
                        key={m.id}
                        className="space-y-2.5 rounded-xl border border-desk-border bg-desk-surfaceMuted/40 p-3.5"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <input
                              type="checkbox"
                              checked={m.enabled}
                              onChange={(e) =>
                                updateMember(m.id, { enabled: e.target.checked })
                              }
                              className="h-4 w-4 accent-sky-600"
                            />
                            <span className="rounded-md bg-desk-bg px-2 py-0.5 font-mono text-[11px] font-medium text-desk-muted ring-1 ring-desk-border">
                              @{m.id}
                            </span>
                          </div>
                          <span
                            className={`rounded-full px-2.5 py-0.5 text-[10px] font-medium ${
                              m.transport === "mcp_remote"
                                ? "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300"
                                : "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300"
                            }`}
                          >
                            {m.transport === "mcp_remote"
                              ? "共享读写（远程 MCP）"
                              : "自动响应（Bot Webhook）"}
                          </span>
                        </div>

                        <div className="grid gap-2 sm:grid-cols-3">
                          <label className="space-y-1">
                            <span className="block text-[10px] font-medium text-desk-muted">
                              显示名称
                            </span>
                            <input
                              type="text"
                              value={m.label}
                              onChange={(e) =>
                                updateMember(m.id, { label: e.target.value })
                              }
                              className={`${COMPACT_INPUT_CLS} w-full`}
                            />
                          </label>
                          <label className="space-y-1">
                            <span className="block text-[10px] font-medium text-desk-muted">
                              角色定位
                            </span>
                            <input
                              type="text"
                              value={m.role}
                              onChange={(e) =>
                                updateMember(m.id, { role: e.target.value })
                              }
                              className={`${COMPACT_INPUT_CLS} w-full`}
                            />
                          </label>
                          <label className="space-y-1">
                            <span className="block text-[10px] font-medium text-desk-muted">
                              别名（逗号分隔）
                            </span>
                            <input
                              type="text"
                              value={
                                m.id in aliasDrafts
                                  ? aliasDrafts[m.id]
                                  : m.aliases.join(", ")
                              }
                              onChange={(e) =>
                                setAliasDrafts((prev) => ({
                                  ...prev,
                                  [m.id]: e.target.value,
                                }))
                              }
                              onBlur={(e) => commitAliasDraft(m.id, e.target.value)}
                              placeholder="如 chief, claude"
                              className={`${COMPACT_INPUT_CLS} w-full`}
                            />
                          </label>
                        </div>

                        {m.transport === "bot_webhook" && (
                          <div className="grid gap-2 sm:grid-cols-2">
                            <input
                              type="text"
                              placeholder="Bot Webhook URL（Devin 自动化地址）"
                              value={m.webhookUrl ?? ""}
                              onChange={(e) =>
                                updateMember(m.id, { webhookUrl: e.target.value })
                              }
                              className={COMPACT_INPUT_CLS}
                            />
                            <input
                              type="password"
                              placeholder="Webhook Secret（留空保存不覆盖）"
                              value={m.webhookSecret ?? ""}
                              onChange={(e) =>
                                updateMember(m.id, { webhookSecret: e.target.value })
                              }
                              className={COMPACT_INPUT_CLS}
                            />
                          </div>
                        )}

                        {m.transport === "mcp_remote" && (
                          <div className="flex items-center gap-2">
                            <code className="flex-1 truncate rounded-lg border border-desk-border bg-desk-bg px-2.5 py-1.5 font-mono text-[11px] text-desk-ink">
                              {onlineMcpTokenUrl}
                            </code>
                            <button
                              type="button"
                              onClick={() => copyText("geminiMcp", onlineMcpTokenUrl)}
                              className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-desk-border bg-desk-surface px-2.5 py-1.5 text-xs font-medium text-desk-ink hover:bg-desk-surfaceMuted"
                            >
                              {copiedKey === "geminiMcp" ? (
                                <Check className="h-3.5 w-3.5 text-emerald-500" />
                              ) : (
                                <Copy className="h-3.5 w-3.5" />
                              )}
                              复制 URL
                            </button>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>

                  <button
                    type="button"
                    onClick={() => setShowDevinGuide((v) => !v)}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-desk-muted hover:text-desk-ink"
                  >
                    {showDevinGuide ? (
                      <ChevronDown className="h-3.5 w-3.5" />
                    ) : (
                      <ChevronRight className="h-3.5 w-3.5" />
                    )}
                    Devin 幕僚长接入说明
                  </button>
                  {showDevinGuide && (
                    <p className="rounded-xl border border-desk-border bg-desk-surfaceMuted/50 p-3 text-xs leading-relaxed text-desk-muted">
                      请在 Devin Bot 的「自动化」中选择「Webhook 传入 → 向现有机器人发送消息」，
                      将生成的 Webhook URL 与 Secret 填入上方卡片。系统会在 `@devin` 时直接触发幕僚长，不再创建空白单会话。
                    </p>
                  )}
                </div>

                {/* Group 2: OpenAI-Compatible Router Pool + Manual Custom Entries */}
                <div className={`${CARD_CLS} space-y-4`}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h4 className="text-sm font-bold text-desk-ink">
                        OpenAI 兼容接口与模型条目
                      </h4>
                      <p className="text-[11px] text-desk-muted">
                        可配置共享路由池批量拉取模型，也可点击右侧按钮一键新增独立接口条目并手动编辑名称与别名。
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={addBlankOpenAiEntry}
                      className="inline-flex items-center gap-1 rounded-xl bg-desk-accent px-3 py-1.5 text-xs font-medium text-desk-accentFg shadow-sm hover:opacity-90"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      新增 OpenAI 接口
                    </button>
                  </div>

                  {/* Shared router pool */}
                  <div className="space-y-3 rounded-xl border border-desk-border bg-desk-surfaceMuted/50 p-3.5">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-desk-ink">
                      <KeyRound className="h-3.5 w-3.5 text-sky-500" />
                      共享路由池（默认凭证，单个条目留空时自动继承）
                    </div>
                    <div className="grid gap-2 sm:grid-cols-2">
                      <input
                        type="text"
                        placeholder="API Base URL（如 https://example.com/v1）"
                        value={draft.collabLlmEndpoint}
                        onChange={(e) =>
                          setDraft((p) => ({ ...p, collabLlmEndpoint: e.target.value }))
                        }
                        className={INPUT_CLS}
                      />
                      <input
                        type="password"
                        placeholder="API Key（留空保存不覆盖）"
                        value={draft.collabLlmApiKey}
                        onChange={(e) =>
                          setDraft((p) => ({ ...p, collabLlmApiKey: e.target.value }))
                        }
                        className={INPUT_CLS}
                      />
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={handleFetchModels}
                        disabled={fetchingModels}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-desk-border bg-desk-surface px-3 py-1.5 text-xs font-medium text-desk-ink hover:bg-desk-bg disabled:opacity-60"
                      >
                        <RefreshCw
                          className={`h-3.5 w-3.5 ${fetchingModels ? "animate-spin" : ""}`}
                        />
                        拉取模型与余额
                      </button>
                      {fetchedBilling && (
                        <span className="rounded-lg bg-desk-bg px-2 py-1 text-[11px] text-desk-muted ring-1 ring-desk-border">
                          余额：{fetchedBilling.remaining ?? "—"} / 已用：
                          {fetchedBilling.usage ?? "—"} / 限额：
                          {fetchedBilling.limit ?? fetchedBilling.hard_limit_usd ?? "—"}
                        </span>
                      )}
                    </div>
                    {modelsMsg && (
                      <p
                        className={`text-xs ${
                          modelsMsg.ok ? "text-emerald-600 dark:text-emerald-400" : "text-rose-500"
                        }`}
                      >
                        {modelsMsg.text}
                      </p>
                    )}
                    {fetchedModels.length > 0 && (
                      <div className="scrollbar-thin max-h-40 space-y-1 overflow-y-auto border-t border-desk-border pt-2">
                        {fetchedModels.map((m) => (
                          <div
                            key={m.id}
                            className="flex items-center justify-between gap-2 rounded-lg px-2 py-1 text-xs hover:bg-desk-surface"
                          >
                            <span className="truncate font-mono text-desk-ink">{m.id}</span>
                            <button
                              type="button"
                              onClick={() => insertModelAsMember(m)}
                              className="shrink-0 rounded-md border border-desk-border bg-desk-surface px-2 py-0.5 text-[11px] font-medium text-desk-ink hover:bg-desk-bg"
                            >
                              + 插入成员
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {openaiError && (
                    <p className="rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-600 dark:bg-rose-950/50 dark:text-rose-300">
                      {openaiError}
                    </p>
                  )}

                  {/* Editable OpenAI member entries */}
                  <div className="space-y-2.5">
                    {openAiMembers.length === 0 ? (
                      <div className="rounded-xl border border-dashed border-desk-border py-6 text-center text-xs text-desk-muted">
                        暂无 OpenAI 兼容模型条目，点击右上角「新增 OpenAI 接口」或从上方拉取后插入。
                      </div>
                    ) : (
                      openAiMembers.map((m) => {
                        const showOverride = Boolean(
                          expandedOverrides[m.id] || m.endpoint || m.apiKey
                        );
                        return (
                          <div
                            key={m.id}
                            className="space-y-2.5 rounded-xl border border-desk-border bg-desk-surfaceMuted/40 p-3.5"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex items-center gap-2">
                                <input
                                  type="checkbox"
                                  checked={m.enabled}
                                  onChange={(e) =>
                                    updateMember(m.id, { enabled: e.target.checked })
                                  }
                                  className="h-4 w-4 accent-sky-600"
                                />
                                <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-medium text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
                                  OpenAI 兼容 · 流式
                                </span>
                              </div>
                              <div className="flex items-center gap-2">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setExpandedOverrides((prev) => ({
                                      ...prev,
                                      [m.id]: !showOverride,
                                    }))
                                  }
                                  className="text-[11px] font-medium text-sky-600 hover:underline dark:text-sky-400"
                                >
                                  {showOverride ? "收起独立密钥" : "独立 Endpoint / Key"}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => removeMember(m.id)}
                                  className="rounded-lg p-1 text-desk-muted hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/60"
                                  title="删除条目"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              </div>
                            </div>

                            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                              <label className="space-y-1">
                                <span className="block text-[10px] font-medium text-desk-muted">
                                  显示名称
                                </span>
                                <input
                                  type="text"
                                  value={m.label}
                                  onChange={(e) =>
                                    updateMember(m.id, { label: e.target.value })
                                  }
                                  placeholder="如 DeepSeek R1"
                                  className={`${COMPACT_INPUT_CLS} w-full`}
                                />
                              </label>
                              <label className="space-y-1">
                                <span className="block text-[10px] font-medium text-desk-muted">
                                  @ID（唯一标识）
                                </span>
                                <input
                                  type="text"
                                  value={m.id in idDrafts ? idDrafts[m.id] : m.id}
                                  onChange={(e) =>
                                    setIdDrafts((prev) => ({
                                      ...prev,
                                      [m.id]: e.target.value,
                                    }))
                                  }
                                  onBlur={(e) => commitMemberId(m.id, e.target.value)}
                                  placeholder="如 ds-r1"
                                  className={`${COMPACT_INPUT_CLS} w-full font-mono`}
                                />
                              </label>
                              <label className="space-y-1">
                                <span className="block text-[10px] font-medium text-desk-muted">
                                  别名（逗号分隔）
                                </span>
                                <input
                                  type="text"
                                  value={
                                    m.id in aliasDrafts
                                      ? aliasDrafts[m.id]
                                      : m.aliases.join(", ")
                                  }
                                  onChange={(e) =>
                                    setAliasDrafts((prev) => ({
                                      ...prev,
                                      [m.id]: e.target.value,
                                    }))
                                  }
                                  onBlur={(e) => commitAliasDraft(m.id, e.target.value)}
                                  placeholder="如 ds, r1"
                                  className={`${COMPACT_INPUT_CLS} w-full`}
                                />
                              </label>
                              <label className="space-y-1">
                                <span className="block text-[10px] font-medium text-desk-muted">
                                  角色定位
                                </span>
                                <input
                                  type="text"
                                  value={m.role}
                                  onChange={(e) =>
                                    updateMember(m.id, { role: e.target.value })
                                  }
                                  placeholder="如 推理 / 分诊"
                                  className={`${COMPACT_INPUT_CLS} w-full`}
                                />
                              </label>
                            </div>

                            <label className="block space-y-1">
                              <span className="block text-[10px] font-medium text-desk-muted">
                                模型名称（model）
                              </span>
                              <input
                                type="text"
                                value={m.modelId ?? ""}
                                onChange={(e) =>
                                  updateMember(m.id, { modelId: e.target.value })
                                }
                                placeholder="如 deepseek-chat / gpt-4o / qwen-max"
                                className={`${COMPACT_INPUT_CLS} w-full font-mono`}
                              />
                            </label>

                            {showOverride && (
                              <div className="grid gap-2 border-t border-desk-border/70 pt-2.5 sm:grid-cols-2">
                                <label className="space-y-1">
                                  <span className="block text-[10px] font-medium text-desk-muted">
                                    独立 Base URL（可选）
                                  </span>
                                  <input
                                    type="text"
                                    value={m.endpoint ?? ""}
                                    onChange={(e) =>
                                      updateMember(m.id, { endpoint: e.target.value })
                                    }
                                    placeholder="留空继承上方共享路由池"
                                    className={`${COMPACT_INPUT_CLS} w-full`}
                                  />
                                </label>
                                <label className="space-y-1">
                                  <span className="block text-[10px] font-medium text-desk-muted">
                                    独立 API Key（可选）
                                  </span>
                                  <input
                                    type="password"
                                    value={m.apiKey ?? ""}
                                    onChange={(e) =>
                                      updateMember(m.id, { apiKey: e.target.value })
                                    }
                                    placeholder="留空继承上方共享路由池"
                                    className={`${COMPACT_INPUT_CLS} w-full`}
                                  />
                                </label>
                              </div>
                            )}
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>

                {/* Group 3: Default Triage Model */}
                <div className={`${CARD_CLS} space-y-2`}>
                  <label className="block text-sm font-bold text-desk-ink">
                    默认在线评审 / 分诊模型
                  </label>
                  <RoundedSelect
                    className="w-full"
                    value={draft.triageModelMemberId}
                    onChange={(v) => setDraft((p) => ({ ...p, triageModelMemberId: v }))}
                    options={triageOptions}
                  />
                  <p className="text-[11px] text-desk-muted">
                    用于将微信 / 飞书的普通消息与合并转发拆解为「创建任务 / 指派 AI / 沉淀记忆 / 仅作记录」。
                  </p>
                </div>
              </div>
            )}

            {/* SUB-TAB 3: EXTERNAL CHANNELS */}
            {aiSubTab === "channels" && (
              <div className="space-y-4">
                {/* Routing Rules */}
                <div className={`${CARD_CLS} space-y-3`}>
                  <div className="flex items-center gap-2">
                    <ShieldCheck className="h-4 w-4 text-sky-500" />
                    <h4 className="text-sm font-bold text-desk-ink">
                      入站分流规则（微信 / 飞书共用）
                    </h4>
                  </div>
                  <div>
                    <label className="mb-1.5 block text-xs text-desk-muted">
                      普通消息处理方式（默认不自动塞进任何业务部门）
                    </label>
                    <RoundedSelect
                      className="w-full"
                      value={draft.imIngestMode}
                      onChange={(v) =>
                        setDraft((p) => ({
                          ...p,
                          imIngestMode: v as AppSettings["imIngestMode"],
                        }))
                      }
                      options={[
                        { value: "chat_only", label: "仅进入协作讨论流" },
                        { value: "triage_confirm", label: "评审后生成待确认卡片（推荐）" },
                        { value: "triage_auto", label: "评审后自动入库（支持一键撤销）" },
                      ]}
                    />
                  </div>
                  <label className="flex cursor-pointer items-center justify-between rounded-xl border border-desk-border bg-desk-surfaceMuted/50 px-3.5 py-2.5 text-xs">
                    <span className="font-medium text-desk-ink">
                      消息中显式 `@云端AI` 时自动触发响应
                    </span>
                    <input
                      type="checkbox"
                      checked={draft.imAutoDispatchMentions}
                      onChange={(e) =>
                        setDraft((p) => ({
                          ...p,
                          imAutoDispatchMentions: e.target.checked,
                        }))
                      }
                      className="h-4 w-4 accent-sky-600"
                    />
                  </label>
                </div>

                {/* Feishu Bot */}
                <div className={`${CARD_CLS} space-y-3`}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h4 className="text-sm font-bold text-desk-ink">
                        飞书机器人（24×7 Webhook）
                      </h4>
                      <p className="text-[11px] text-desk-muted">
                        支持文字、图片、视频、富文本 post 及合并转发聊天记录。
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => copyText("feishuHook", feishuWebhookUrl)}
                      className="inline-flex items-center gap-1 rounded-lg border border-desk-border bg-desk-surfaceMuted px-2.5 py-1 text-[11px] font-medium text-desk-ink hover:bg-desk-bg"
                    >
                      {copiedKey === "feishuHook" ? (
                        <Check className="h-3.5 w-3.5 text-emerald-500" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                      复制 Webhook
                    </button>
                  </div>
                  <div className="grid gap-2 sm:grid-cols-2">
                    <input
                      type="text"
                      placeholder="App ID"
                      value={draft.feishuAppId}
                      onChange={(e) =>
                        setDraft((p) => ({ ...p, feishuAppId: e.target.value }))
                      }
                      className={INPUT_CLS}
                    />
                    <input
                      type="password"
                      placeholder="App Secret"
                      value={draft.feishuAppSecret}
                      onChange={(e) =>
                        setDraft((p) => ({ ...p, feishuAppSecret: e.target.value }))
                      }
                      className={INPUT_CLS}
                    />
                    <input
                      type="password"
                      placeholder="Verification Token"
                      value={draft.feishuVerificationToken}
                      onChange={(e) =>
                        setDraft((p) => ({
                          ...p,
                          feishuVerificationToken: e.target.value,
                        }))
                      }
                      className={INPUT_CLS}
                    />
                    <input
                      type="password"
                      placeholder="Encrypt Key（可选）"
                      value={draft.feishuEncryptKey}
                      onChange={(e) =>
                        setDraft((p) => ({ ...p, feishuEncryptKey: e.target.value }))
                      }
                      className={INPUT_CLS}
                    />
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={handleTestFeishu}
                      disabled={testingFeishu}
                      className="rounded-lg border border-desk-border bg-desk-surfaceMuted px-3 py-1.5 text-xs font-medium text-desk-ink hover:bg-desk-bg"
                    >
                      {testingFeishu ? "验证中…" : "测试飞书连接"}
                    </button>
                    {feishuMsg && (
                      <span
                        className={`text-xs ${
                          feishuMsg.ok ? "text-emerald-600 dark:text-emerald-400" : "text-rose-500"
                        }`}
                      >
                        {feishuMsg.text}
                      </span>
                    )}
                  </div>
                </div>

                {/* WeChat ClawBot */}
                <div className={`${CARD_CLS} space-y-3`}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h4 className="text-sm font-bold text-desk-ink">
                        微信 ClawBot（iLink 官方长轮询）
                      </h4>
                      <p className="text-[11px] text-desk-muted">
                        由常驻服务维持 24×7 收信并转发至中继地址。收到无转写文字的语音时自动提示「请转文字」。
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => copyText("wechatRelay", wechatRelayUrl)}
                      className="inline-flex items-center gap-1 rounded-lg border border-desk-border bg-desk-surfaceMuted px-2.5 py-1 text-[11px] font-medium text-desk-ink hover:bg-desk-bg"
                    >
                      {copiedKey === "wechatRelay" ? (
                        <Check className="h-3.5 w-3.5 text-emerald-500" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                      复制 Relay 地址
                    </button>
                  </div>
                  <code className="block truncate rounded-xl border border-desk-border bg-desk-surfaceMuted px-3 py-2 font-mono text-[11px] text-desk-ink">
                    {wechatRelayUrl}
                  </code>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={handleTestRelay}
                      disabled={testingRelay}
                      className="rounded-lg border border-desk-border bg-desk-surfaceMuted px-3 py-1.5 text-xs font-medium text-desk-ink hover:bg-desk-bg"
                    >
                      {testingRelay ? "发送中…" : "发送测试消息"}
                    </button>
                    {relayMsg && <span className="text-xs text-desk-muted">{relayMsg}</span>}
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowWecomLegacy((v) => !v)}
                    className="inline-flex items-center gap-1 text-[11px] text-desk-muted hover:text-desk-ink"
                  >
                    {showWecomLegacy ? "▾ 收起" : "▸ 展开"}旧版企微客服说明（需企业认证，已弃用）
                  </button>
                  {showWecomLegacy && (
                    <p className="rounded-xl bg-desk-surfaceMuted/60 p-2.5 text-[11px] text-desk-muted">
                      未认证企业无法使用企微客服，推荐使用上方个人微信 ClawBot iLink 通道。
                    </p>
                  )}
                </div>
              </div>
            )}
          </div>
        )}

        {tab === "reminders" && (
          <div className="mx-auto max-w-2xl space-y-4">
            <div>
              <h3 className="text-base font-bold text-desk-ink">提醒与设备</h3>
              <p className="mt-0.5 text-xs text-desk-muted">
                控制多端弹窗提醒的投递策略与夜间免打扰时段。
              </p>
            </div>
            <div className={`${CARD_CLS} space-y-4`}>
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-desk-ink">
                    当前设备名称
                  </label>
                  <input
                    type="text"
                    value={draft.deviceName}
                    onChange={(e) =>
                      setDraft((p) => ({ ...p, deviceName: e.target.value }))
                    }
                    className={INPUT_CLS}
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-desk-ink">
                    提醒路由模式
                  </label>
                  <RoundedSelect
                    className="w-full"
                    value={draft.routingMode}
                    onChange={(v) =>
                      setDraft((p) => ({
                        ...p,
                        routingMode: v as ReminderRoutingMode,
                      }))
                    }
                    options={[
                      { value: "active_device", label: "仅当前活跃设备" },
                      { value: "primary_device", label: "仅主设备" },
                      { value: "all_devices", label: "全部设备" },
                    ]}
                  />
                </div>
              </div>

              <label className="flex cursor-pointer items-center justify-between rounded-xl border border-desk-border bg-desk-surfaceMuted/50 px-3.5 py-2.5 text-xs">
                <span className="font-medium text-desk-ink">
                  将此设备设为提醒主设备
                </span>
                <input
                  type="checkbox"
                  checked={draft.isPrimary}
                  onChange={(e) =>
                    setDraft((p) => ({ ...p, isPrimary: e.target.checked }))
                  }
                  className="h-4 w-4 accent-sky-600"
                />
              </label>

              <div className="space-y-3 rounded-xl border border-desk-border bg-desk-surfaceMuted/50 p-3.5">
                <label className="flex cursor-pointer items-center justify-between text-xs">
                  <span className="font-medium text-desk-ink">启用免打扰时段</span>
                  <input
                    type="checkbox"
                    checked={draft.quietHoursEnabled}
                    onChange={(e) =>
                      setDraft((p) => ({ ...p, quietHoursEnabled: e.target.checked }))
                    }
                    className="h-4 w-4 accent-sky-600"
                  />
                </label>
                {draft.quietHoursEnabled && (
                  <div className="flex items-center gap-2 text-xs">
                    <input
                      type="time"
                      value={draft.quietHoursStart}
                      onChange={(e) =>
                        setDraft((p) => ({ ...p, quietHoursStart: e.target.value }))
                      }
                      className={COMPACT_INPUT_CLS}
                    />
                    <span className="text-desk-muted">至</span>
                    <input
                      type="time"
                      value={draft.quietHoursEnd}
                      onChange={(e) =>
                        setDraft((p) => ({ ...p, quietHoursEnd: e.target.value }))
                      }
                      className={COMPACT_INPUT_CLS}
                    />
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {tab === "connection" && (
          <div className="mx-auto max-w-2xl space-y-4">
            <div>
              <h3 className="text-base font-bold text-desk-ink">连接与同步</h3>
              <p className="mt-0.5 text-xs text-desk-muted">
                配置云端 API 端点、访问令牌以及本地快照备份工具。
              </p>
            </div>
            <div className={`${CARD_CLS} space-y-4`}>
              <div>
                <label className="mb-1.5 block text-xs font-semibold text-desk-ink">
                  API 地址
                </label>
                <input
                  type="text"
                  value={draft.apiUrl}
                  onChange={(e) => setDraft((p) => ({ ...p, apiUrl: e.target.value }))}
                  placeholder="https://desk.prodigitree.cc"
                  className={`${INPUT_CLS} font-mono`}
                />
              </div>
              <div>
                <label className="mb-1.5 block text-xs font-semibold text-desk-ink">
                  API Token
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type={showToken ? "text" : "password"}
                    value={draft.apiToken}
                    onChange={(e) =>
                      setDraft((p) => ({ ...p, apiToken: e.target.value }))
                    }
                    className={`${INPUT_CLS} flex-1 font-mono`}
                  />
                  <button
                    type="button"
                    onClick={() => setShowToken((v) => !v)}
                    className="rounded-xl border border-desk-border bg-desk-surfaceMuted p-2 text-desk-muted hover:text-desk-ink"
                    title={showToken ? "隐藏" : "显示"}
                  >
                    {showToken ? (
                      <EyeOff className="h-4 w-4" />
                    ) : (
                      <Eye className="h-4 w-4" />
                    )}
                  </button>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2 border-t border-desk-border pt-3">
                <button
                  type="button"
                  onClick={handleExportBackup}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-desk-border bg-desk-surfaceMuted px-3.5 py-2 text-xs font-medium text-desk-ink hover:bg-desk-bg"
                >
                  <Download className="h-3.5 w-3.5" /> 导出 JSON 备份
                </button>
                <button
                  type="button"
                  onClick={() => {
                    clearCachedSnapshot();
                    setCacheCleared(true);
                    window.setTimeout(() => setCacheCleared(false), 1800);
                  }}
                  className="rounded-xl border border-desk-border bg-desk-surfaceMuted px-3.5 py-2 text-xs font-medium text-desk-ink hover:bg-desk-bg"
                >
                  {cacheCleared ? "已清理本地缓存" : "清理本地快照缓存"}
                </button>
              </div>
            </div>
          </div>
        )}

        {tab === "about" && (
          <div className="mx-auto max-w-2xl space-y-4">
            <div>
              <h3 className="text-base font-bold text-desk-ink">关于与文档</h3>
              <p className="mt-0.5 text-xs text-desk-muted">
                版本信息、更新检查与项目开源文档入口。
              </p>
            </div>
            <div className={`${CARD_CLS} space-y-3`}>
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-3">
                  <img
                    src="/icon.svg"
                    alt="Project Desk"
                    className="h-10 w-10 rounded-xl shadow-sm"
                  />
                  <div>
                    <div className="text-sm font-bold text-desk-ink">
                      Daily: Project Desk
                    </div>
                    <div className="text-[11px] text-desk-muted">
                      人机协作与多通道项目中枢
                    </div>
                  </div>
                </div>
                <span className="rounded-full border border-desk-border bg-desk-surfaceMuted px-2.5 py-0.5 font-mono text-xs font-medium text-desk-ink">
                  v{CURRENT_VERSION}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={handleCheckUpdate}
                  disabled={checking}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-desk-border bg-desk-surfaceMuted px-3.5 py-1.5 text-xs font-medium text-desk-ink hover:bg-desk-bg"
                >
                  <RefreshCw
                    className={`h-3.5 w-3.5 ${checking ? "animate-spin" : ""}`}
                  />
                  检查更新
                </button>
                {updateInfo.checked && (
                  <span className="text-xs text-desk-muted">
                    {updateInfo.version
                      ? `最新版本：v${updateInfo.version}`
                      : "已是最新版本"}
                  </span>
                )}
              </div>
            </div>

            <div className="grid gap-2.5 sm:grid-cols-2">
              <a
                href={`https://github.com/${GITHUB_REPO}`}
                target="_blank"
                rel="noreferrer"
                className="flex items-center justify-between rounded-2xl border border-desk-border bg-desk-surface p-3.5 text-xs font-medium text-desk-ink shadow-sm transition hover:border-sky-400"
              >
                <span>GitHub 仓库与部署教程</span>
                <ExternalLink className="h-3.5 w-3.5 text-desk-muted" />
              </a>
              <a
                href={`https://github.com/${GITHUB_REPO}/releases`}
                target="_blank"
                rel="noreferrer"
                className="flex items-center justify-between rounded-2xl border border-desk-border bg-desk-surface p-3.5 text-xs font-medium text-desk-ink shadow-sm transition hover:border-sky-400"
              >
                <span>Releases 版本发布</span>
                <ExternalLink className="h-3.5 w-3.5 text-desk-muted" />
              </a>
              <a
                href={`https://github.com/${GITHUB_REPO}/issues`}
                target="_blank"
                rel="noreferrer"
                className="flex items-center justify-between rounded-2xl border border-desk-border bg-desk-surface p-3.5 text-xs font-medium text-desk-ink shadow-sm transition hover:border-sky-400"
              >
                <span>Issues 问题反馈</span>
                <ExternalLink className="h-3.5 w-3.5 text-desk-muted" />
              </a>
              <button
                type="button"
                onClick={() => copyText("onlineMcp", onlineMcpUrl)}
                className="flex items-center justify-between rounded-2xl border border-desk-border bg-desk-surface p-3.5 text-left text-xs font-medium text-desk-ink shadow-sm transition hover:border-sky-400"
              >
                <span>复制在线 MCP 端点</span>
                {copiedKey === "onlineMcp" ? (
                  <Check className="h-3.5 w-3.5 text-emerald-500" />
                ) : (
                  <Copy className="h-3.5 w-3.5 text-desk-muted" />
                )}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );

  const footer = (
    <div className="desk-glass flex shrink-0 items-center justify-end gap-2 border-t border-desk-border px-5 py-3">
      {!embedded && (
        <button
          type="button"
          onClick={onClose}
          className="rounded-xl border border-desk-border bg-desk-surface px-4 py-1.5 text-xs font-medium text-desk-muted hover:text-desk-ink"
        >
          取消
        </button>
      )}
      <button
        type="button"
        onClick={handleSave}
        className="rounded-xl bg-desk-accent px-5 py-1.5 text-xs font-semibold text-desk-accentFg shadow-sm hover:opacity-90"
      >
        保存设置
      </button>
    </div>
  );

  if (embedded) {
    return (
      <div className="flex min-h-[calc(100vh-5rem)] flex-col overflow-hidden rounded-2xl border border-desk-border bg-desk-surface shadow-sm">
        {renderPanelContent()}
        {footer}
      </div>
    );
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 p-4 backdrop-blur-sm">
      <div className="flex h-[84vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-desk-border bg-desk-surface shadow-2xl">
        <div className="flex items-center justify-between border-b border-desk-border px-5 py-3">
          <h2 className="text-sm font-bold text-desk-ink">设置中心</h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-desk-muted hover:bg-desk-surfaceMuted hover:text-desk-ink"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        {renderPanelContent()}
        {footer}
      </div>
    </div>
  );
}
