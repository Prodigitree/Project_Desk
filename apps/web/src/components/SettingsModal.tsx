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
  Laptop,
  Palette,
  Plus,
  RefreshCw,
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

const CURRENT_VERSION = "0.20.0";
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
    }
  }, [open, settings]);

  if (!open) return null;

  const tabs: { key: SettingsTab; label: string; icon: typeof Wifi }[] = [
    { key: "appearance", label: "外观与阅读", icon: Palette },
    { key: "calendar", label: "日历与时区", icon: CalendarDays },
    { key: "ai", label: "AI 与通道", icon: Bot },
    { key: "reminders", label: "提醒与设备", icon: Bell },
    { key: "connection", label: "连接与同步", icon: Wifi },
    { key: "about", label: "关于与文档", icon: BookOpen },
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

  const removeMember = (id: string) => {
    setDraft((prev) => {
      const nextMembers = prev.aiMembers.filter((m) => m.id !== id);
      return {
        ...prev,
        aiMembers: nextMembers,
        actorProfiles: syncActorProfilesFromMembers(nextMembers),
        aiActors: nextMembers.map((m) => m.id),
      };
    });
  };

  const addLocalMember = () => {
    const cleanId = newMemberId.trim().toLowerCase().replace(/[^a-z0-9_-]/g, "");
    if (!cleanId) {
      setMemberError("请输入有效的英文 ID（仅字母、数字、-、_）");
      return;
    }
    if (draft.aiMembers.some((m) => m.id.toLowerCase() === cleanId)) {
      setMemberError(`ID "${cleanId}" 已存在，请换一个唯一 ID`);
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

  const insertModelAsMember = (model: LlmModelInfo) => {
    const baseSlug = model.id
      .toLowerCase()
      .split("/")
      .pop()!
      .replace(/[^a-z0-9_-]/g, "-")
      .replace(/-+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 28);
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
    const next: AppSettings = {
      ...draft,
      actorProfiles: syncActorProfilesFromMembers(draft.aiMembers),
      aiActors: draft.aiMembers.map((m) => m.id),
    };
    onSave(next);
    if (!embedded) onClose();
  };

  const localMembers = draft.aiMembers.filter((m) => m.runtime === "local");
  const cloudMembers = draft.aiMembers.filter((m) => m.runtime === "cloud");
  const devinMember = cloudMembers.find((m) => m.transport === "bot_webhook");
  const triageOptions = [
    { value: "", label: "未启用自动评审" },
    ...cloudMembers
      .filter((m) => m.transport === "openai_api")
      .map((m) => ({ value: m.id, label: `${m.label} (@${m.id})` })),
    ...fetchedModels.map((m) => ({ value: m.id, label: `路由模型：${m.id}` })),
  ];

  const renderPanelContent = () => (
    <div className="flex flex-col md:flex-row flex-1 min-h-0 overflow-hidden">
      {/* Left Nav */}
      <nav className="md:w-48 shrink-0 border-b md:border-b-0 md:border-r border-desk-border bg-desk-bg/40 p-2 flex md:flex-col gap-1 overflow-x-auto">
        {tabs.map((item) => {
          const Icon = item.icon;
          const active = tab === item.key;
          return (
            <button
              key={item.key}
              type="button"
              onClick={() => setTab(item.key)}
              className={`flex items-center gap-2 px-3 py-2 rounded-lg text-sm whitespace-nowrap transition-colors ${
                active
                  ? "bg-desk-surface text-desk-ink font-medium shadow-sm border border-desk-border"
                  : "text-desk-muted hover:text-desk-ink hover:bg-desk-surface/60"
              }`}
            >
              <Icon className="w-4 h-4 shrink-0" />
              <span>{item.label}</span>
            </button>
          );
        })}
      </nav>

      {/* Content */}
      <div className="flex-1 overflow-y-auto p-5 space-y-5 text-sm">
        {tab === "appearance" && (
          <div className="space-y-4 max-w-xl">
            <h3 className="text-base font-semibold text-desk-ink">外观与阅读</h3>
            <div>
              <label className="block text-xs text-desk-muted mb-1.5">界面主题</label>
              <div className="grid grid-cols-3 gap-2">
                {(["light", "dark", "system"] as const).map((themeVal) => (
                  <button
                    key={themeVal}
                    type="button"
                    onClick={() => setDraft((p) => ({ ...p, theme: themeVal }))}
                    className={`px-3 py-2 rounded-lg border text-sm ${
                      draft.theme === themeVal
                        ? "border-desk-accent bg-desk-accent/10 text-desk-accent font-medium"
                        : "border-desk-border text-desk-muted hover:text-desk-ink"
                    }`}
                  >
                    {themeVal === "light" ? "浅色" : themeVal === "dark" ? "深色" : "跟随系统"}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <label className="block text-xs text-desk-muted mb-1.5">排版密度</label>
              <RoundedSelect
                value={draft.density}
                onChange={(v) =>
                  setDraft((p) => ({ ...p, density: v as AppSettings["density"] }))
                }
                options={[
                  { value: "comfortable", label: "舒适" },
                  { value: "normal", label: "标准" },
                  { value: "compact", label: "紧凑" },
                ]}
              />
            </div>
            <div>
              <label className="block text-xs text-desk-muted mb-1.5">默认打开视图</label>
              <RoundedSelect
                value={draft.defaultView}
                onChange={(v) => setDraft((p) => ({ ...p, defaultView: v as ViewKey }))}
                options={[
                  { value: "tower", label: "总览" },
                  { value: "table", label: "表格" },
                  { value: "collab", label: "协作讨论" },
                  { value: "projects", label: "项目与记忆" },
                  { value: "calendar", label: "工作日历" },
                  { value: "logs", label: "变更日志" },
                ]}
              />
            </div>
          </div>
        )}

        {tab === "calendar" && (
          <div className="space-y-4 max-w-xl">
            <h3 className="text-base font-semibold text-desk-ink">日历与时区</h3>
            <div>
              <label className="block text-xs text-desk-muted mb-1.5">每周起始日</label>
              <RoundedSelect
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
              <label className="block text-xs text-desk-muted mb-1.5">时区</label>
              <RoundedSelect
                value={draft.timeZone}
                onChange={(v) => setDraft((p) => ({ ...p, timeZone: v }))}
                options={COMMON_TIMEZONES.map((tz) => ({
                  value: tz.value,
                  label: tz.label,
                }))}
              />
            </div>
            <label className="flex items-center gap-2 text-desk-ink">
              <input
                type="checkbox"
                checked={draft.showHolidays}
                onChange={(e) =>
                  setDraft((p) => ({ ...p, showHolidays: e.target.checked }))
                }
              />
              显示法定节假日与调休标记
            </label>
            <div>
              <label className="block text-xs text-desk-muted mb-1.5">请假默认备注</label>
              <input
                type="text"
                value={draft.defaultLeaveNote}
                onChange={(e) =>
                  setDraft((p) => ({ ...p, defaultLeaveNote: e.target.value }))
                }
                className="w-full px-3 py-2 rounded-lg border border-desk-border bg-desk-surface text-desk-ink"
              />
            </div>
          </div>
        )}

        {tab === "ai" && (
          <div className="space-y-4">
            {/* Compact 3 sub-tabs */}
            <div className="flex items-center gap-1 p-1 rounded-xl bg-desk-bg border border-desk-border w-fit">
              {(
                [
                  { key: "local", label: "本地工作台", icon: Laptop },
                  { key: "cloud", label: "云端 AI", icon: Cloud },
                  { key: "channels", label: "消息入口", icon: Inbox },
                ] as const
              ).map((s) => {
                const Icon = s.icon;
                const active = aiSubTab === s.key;
                return (
                  <button
                    key={s.key}
                    type="button"
                    onClick={() => setAiSubTab(s.key)}
                    className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                      active
                        ? "bg-desk-surface text-desk-ink shadow-sm border border-desk-border"
                        : "text-desk-muted hover:text-desk-ink"
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    {s.label}
                  </button>
                );
              })}
            </div>

            {aiSubTab === "local" && (
              <div className="space-y-4 max-w-2xl">
                <p className="text-xs text-desk-muted">
                  本地工作台需要电脑和应用保持开启，通过本地 MCP 读写共享任务与记忆，并可使用
                  <code className="mx-1 px-1 py-0.5 rounded bg-desk-bg border border-desk-border">
                    desk_sync_local_projects
                  </code>
                  自动对齐 Antigravity / Codex / Project Desk 三边项目路径。
                </p>

                <div className="space-y-2">
                  {localMembers.map((m) => (
                    <div
                      key={m.id}
                      className="p-3 rounded-xl border border-desk-border bg-desk-surface flex flex-wrap items-center gap-2 justify-between"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <input
                          type="checkbox"
                          checked={m.enabled}
                          onChange={(e) =>
                            updateMember(m.id, { enabled: e.target.checked })
                          }
                        />
                        <input
                          type="text"
                          value={m.label}
                          onChange={(e) => updateMember(m.id, { label: e.target.value })}
                          className="w-32 px-2 py-1 rounded border border-desk-border bg-desk-bg text-xs text-desk-ink"
                        />
                        <span className="text-xs text-desk-muted">@{m.id}</span>
                        <input
                          type="text"
                          value={m.role}
                          onChange={(e) => updateMember(m.id, { role: e.target.value })}
                          placeholder="角色"
                          className="w-24 px-2 py-1 rounded border border-desk-border bg-desk-bg text-xs text-desk-ink"
                        />
                      </div>
                      <div className="flex items-center gap-2">
                        <label className="inline-flex items-center gap-1 text-[11px] text-desk-muted cursor-pointer">
                          <input
                            type="checkbox"
                            checked={Boolean(m.autoReply)}
                            onChange={(e) =>
                              updateMember(m.id, { autoReply: e.target.checked })
                            }
                          />
                          自动响应
                        </label>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[11px] ${
                            m.autoReply
                              ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300"
                              : "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300"
                          }`}
                        >
                          {m.autoReply ? "🟢 自动响应（本地 CLI）" : "⚪ 共享读写（MCP）"}
                        </span>
                        <button
                          type="button"
                          onClick={() => removeMember(m.id)}
                          className="p-1 text-desk-muted hover:text-red-500"
                          title="移除"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>

                {/* Add local member */}
                <div className="flex flex-wrap gap-2 items-center pt-1">
                  <input
                    type="text"
                    placeholder="唯一 ID (如 gemini-cli)"
                    value={newMemberId}
                    onChange={(e) => setNewMemberId(e.target.value)}
                    className="w-40 px-2.5 py-1.5 rounded-lg border border-desk-border bg-desk-surface text-xs"
                  />
                  <input
                    type="text"
                    placeholder="显示名称"
                    value={newMemberLabel}
                    onChange={(e) => setNewMemberLabel(e.target.value)}
                    className="w-32 px-2.5 py-1.5 rounded-lg border border-desk-border bg-desk-surface text-xs"
                  />
                  <input
                    type="text"
                    placeholder="角色"
                    value={newMemberRole}
                    onChange={(e) => setNewMemberRole(e.target.value)}
                    className="w-28 px-2.5 py-1.5 rounded-lg border border-desk-border bg-desk-surface text-xs"
                  />
                  <button
                    type="button"
                    onClick={addLocalMember}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-desk-accent text-white text-xs"
                  >
                    <Plus className="w-3.5 h-3.5" /> 添加本地工具
                  </button>
                </div>
                {memberError && <p className="text-xs text-red-500">{memberError}</p>}

                {/* Collapsible 3-step MCP guide */}
                <div className="rounded-xl border border-desk-border bg-desk-bg/50">
                  <button
                    type="button"
                    onClick={() => setShowLocalGuide((v) => !v)}
                    className="w-full px-3 py-2.5 flex items-center justify-between text-xs font-medium text-desk-ink"
                  >
                    <span>3 步接入本地 MCP（Antigravity / Codex）</span>
                    {showLocalGuide ? (
                      <ChevronDown className="w-4 h-4" />
                    ) : (
                      <ChevronRight className="w-4 h-4" />
                    )}
                  </button>
                  {showLocalGuide && (
                    <div className="px-3 pb-3 space-y-2 text-xs text-desk-muted">
                      <p>1. 构建本地 MCP：`npm --workspace @project-desk/mcp-server run build`</p>
                      <p>2. 配置 `PROJECT_DESK_API_URL` 与 `PROJECT_DESK_API_TOKEN` 环境变量。</p>
                      <p>3. 启动本地 CLI 自动监听守护进程（可选）：</p>
                      <div className="flex items-center gap-2">
                        <code className="flex-1 truncate px-2 py-1 rounded bg-desk-surface border border-desk-border">
                          npm run start:local-daemon
                        </code>
                        <button
                          type="button"
                          onClick={() => copyText("localDaemon", "npm run start:local-daemon")}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded border border-desk-border bg-desk-surface"
                        >
                          {copiedKey === "localDaemon" ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                          复制命令
                        </button>
                      </div>
                      <div className="flex items-center gap-2">
                        <code className="flex-1 truncate px-2 py-1 rounded bg-desk-surface border border-desk-border">
                          {apiBase}
                        </code>
                        <button
                          type="button"
                          onClick={() => copyText("apiBase", apiBase)}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded border border-desk-border bg-desk-surface"
                        >
                          {copiedKey === "apiBase" ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                          复制 API
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}

            {aiSubTab === "cloud" && (
              <div className="space-y-4 max-w-2xl">
                {/* 1. Cloud AI member registry cards */}
                <div className="space-y-2">
                  <div className="text-xs font-medium text-desk-ink">云端 AI 成员（24×7 在线）</div>
                  {cloudMembers.map((m) => (
                    <div
                      key={m.id}
                      className="p-3 rounded-xl border border-desk-border bg-desk-surface space-y-2"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <input
                            type="checkbox"
                            checked={m.enabled}
                            onChange={(e) =>
                              updateMember(m.id, { enabled: e.target.checked })
                            }
                          />
                          <input
                            type="text"
                            value={m.label}
                            onChange={(e) => updateMember(m.id, { label: e.target.value })}
                            className="w-36 px-2 py-1 rounded border border-desk-border bg-desk-bg text-xs text-desk-ink font-medium"
                          />
                          <span className="text-xs text-desk-muted">@{m.id}</span>
                        </div>
                        <div className="flex items-center gap-2">
                          <span
                            className={`px-2 py-0.5 rounded-full text-[11px] ${
                              m.transport === "mcp_remote"
                                ? "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300"
                                : "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300"
                            }`}
                          >
                            {m.transport === "mcp_remote"
                              ? "⚪ 共享读写（MCP）"
                              : m.transport === "bot_webhook"
                                ? "🟢 自动响应（Webhook）"
                                : "🟢 自动响应（API）"}
                          </span>
                          {m.transport === "openai_api" && (
                            <button
                              type="button"
                              onClick={() => removeMember(m.id)}
                              className="p-1 text-desk-muted hover:text-red-500"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>

                      {m.transport === "bot_webhook" && (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                          <input
                            type="text"
                            placeholder="Bot Webhook URL (如 Devin 自动化地址)"
                            value={m.webhookUrl ?? ""}
                            onChange={(e) =>
                              updateMember(m.id, { webhookUrl: e.target.value })
                            }
                            className="px-2.5 py-1.5 rounded-lg border border-desk-border bg-desk-bg text-xs"
                          />
                          <input
                            type="password"
                            placeholder="Webhook Secret（留空保存不覆盖）"
                            value={m.webhookSecret ?? ""}
                            onChange={(e) =>
                              updateMember(m.id, { webhookSecret: e.target.value })
                            }
                            className="px-2.5 py-1.5 rounded-lg border border-desk-border bg-desk-bg text-xs"
                          />
                        </div>
                      )}

                      {m.transport === "mcp_remote" && (
                        <div className="flex items-center gap-2 pt-1">
                          <code className="flex-1 truncate px-2 py-1 rounded bg-desk-bg border border-desk-border text-[11px]">
                            {onlineMcpTokenUrl}
                          </code>
                          <button
                            type="button"
                            onClick={() => copyText("geminiMcp", onlineMcpTokenUrl)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-desk-border bg-desk-bg text-xs"
                          >
                            {copiedKey === "geminiMcp" ? (
                              <Check className="w-3 h-3" />
                            ) : (
                              <Copy className="w-3 h-3" />
                            )}
                            复制 URL
                          </button>
                        </div>
                      )}
                    </div>
                  ))}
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
                      className="text-xs text-desk-accent hover:underline"
                    >
                      + 添加 Devin 幕僚长 Webhook
                    </button>
                  )}
                </div>

                {/* Collapsible Devin bot automation hint */}
                <div className="rounded-xl border border-desk-border bg-desk-bg/50">
                  <button
                    type="button"
                    onClick={() => setShowDevinGuide((v) => !v)}
                    className="w-full px-3 py-2 flex items-center justify-between text-xs font-medium text-desk-ink"
                  >
                    <span>Devin 幕僚长接入说明（使用现有机器人自动化）</span>
                    {showDevinGuide ? (
                      <ChevronDown className="w-4 h-4" />
                    ) : (
                      <ChevronRight className="w-4 h-4" />
                    )}
                  </button>
                  {showDevinGuide && (
                    <p className="px-3 pb-3 text-xs text-desk-muted leading-relaxed">
                      请在 Devin Bot 的「自动化」中选择「Webhook 传入 → 向现有机器人发送消息」，
                      将生成的 Webhook URL 与 Secret 填入上方卡片。系统会在 `@devin` 时直接触发幕僚长，不再创建空白单会话。
                    </p>
                  )}
                </div>

                {/* 2. OpenAI-compatible multi-model router pool */}
                <div className="p-3.5 rounded-xl border border-desk-border bg-desk-surface space-y-3">
                  <div className="text-xs font-medium text-desk-ink">
                    OpenAI 兼容多模型路由池
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <input
                      type="text"
                      placeholder="API Base URL (如 https://example.com/v1)"
                      value={draft.collabLlmEndpoint}
                      onChange={(e) =>
                        setDraft((p) => ({ ...p, collabLlmEndpoint: e.target.value }))
                      }
                      className="px-2.5 py-1.5 rounded-lg border border-desk-border bg-desk-bg text-xs"
                    />
                    <input
                      type="password"
                      placeholder="API Key（保存时留空不覆盖）"
                      value={draft.collabLlmApiKey}
                      onChange={(e) =>
                        setDraft((p) => ({ ...p, collabLlmApiKey: e.target.value }))
                      }
                      className="px-2.5 py-1.5 rounded-lg border border-desk-border bg-desk-bg text-xs"
                    />
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={handleFetchModels}
                      disabled={fetchingModels}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-desk-accent text-white text-xs disabled:opacity-60"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${fetchingModels ? "animate-spin" : ""}`} />
                      拉取模型与余额
                    </button>
                    {fetchedBilling && (
                      <span className="text-xs text-desk-muted">
                        余额：
                        {fetchedBilling.remaining ?? "—"} / 已用：
                        {fetchedBilling.usage ?? "—"} / 限额：
                        {fetchedBilling.limit ?? fetchedBilling.hard_limit_usd ?? "—"}
                      </span>
                    )}
                  </div>
                  {modelsMsg && (
                    <p className={`text-xs ${modelsMsg.ok ? "text-emerald-600" : "text-red-500"}`}>
                      {modelsMsg.text}
                    </p>
                  )}
                  {fetchedModels.length > 0 && (
                    <div className="max-h-40 overflow-y-auto space-y-1 border-t border-desk-border pt-2">
                      {fetchedModels.map((m) => (
                        <div
                          key={m.id}
                          className="flex items-center justify-between gap-2 px-2 py-1 rounded hover:bg-desk-bg text-xs"
                        >
                          <span className="truncate font-mono">{m.id}</span>
                          <button
                            type="button"
                            onClick={() => insertModelAsMember(m)}
                            className="shrink-0 px-2 py-0.5 rounded border border-desk-border text-[11px] hover:bg-desk-surface"
                          >
                            + 插入成员
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* 3. Default triage/review model */}
                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-desk-ink">
                    默认在线评审 / 分诊模型
                  </label>
                  <RoundedSelect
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

            {aiSubTab === "channels" && (
              <div className="space-y-4 max-w-2xl">
                {/* Unified IM routing rules */}
                <div className="p-3.5 rounded-xl border border-desk-border bg-desk-surface space-y-3">
                  <div className="text-xs font-medium text-desk-ink">
                    入站分流规则（微信 / 飞书共用）
                  </div>
                  <div>
                    <label className="block text-xs text-desk-muted mb-1">
                      普通消息处理方式（默认不自动塞进任何业务部门）
                    </label>
                    <RoundedSelect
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
                  <label className="flex items-center gap-2 text-xs text-desk-ink">
                    <input
                      type="checkbox"
                      checked={draft.imAutoDispatchMentions}
                      onChange={(e) =>
                        setDraft((p) => ({
                          ...p,
                          imAutoDispatchMentions: e.target.checked,
                        }))
                      }
                    />
                    消息中显式 `@云端AI` 时自动触发响应
                  </label>
                </div>

                {/* Feishu Bot */}
                <div className="p-3.5 rounded-xl border border-desk-border bg-desk-surface space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium text-desk-ink">飞书机器人（24×7 Webhook）</span>
                    <button
                      type="button"
                      onClick={() => copyText("feishuHook", feishuWebhookUrl)}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-desk-border text-[11px]"
                    >
                      {copiedKey === "feishuHook" ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                      复制 Webhook
                    </button>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <input
                      type="text"
                      placeholder="App ID"
                      value={draft.feishuAppId}
                      onChange={(e) => setDraft((p) => ({ ...p, feishuAppId: e.target.value }))}
                      className="px-2.5 py-1.5 rounded-lg border border-desk-border bg-desk-bg text-xs"
                    />
                    <input
                      type="password"
                      placeholder="App Secret"
                      value={draft.feishuAppSecret}
                      onChange={(e) =>
                        setDraft((p) => ({ ...p, feishuAppSecret: e.target.value }))
                      }
                      className="px-2.5 py-1.5 rounded-lg border border-desk-border bg-desk-bg text-xs"
                    />
                    <input
                      type="password"
                      placeholder="Verification Token"
                      value={draft.feishuVerificationToken}
                      onChange={(e) =>
                        setDraft((p) => ({ ...p, feishuVerificationToken: e.target.value }))
                      }
                      className="px-2.5 py-1.5 rounded-lg border border-desk-border bg-desk-bg text-xs"
                    />
                    <input
                      type="password"
                      placeholder="Encrypt Key（可选）"
                      value={draft.feishuEncryptKey}
                      onChange={(e) =>
                        setDraft((p) => ({ ...p, feishuEncryptKey: e.target.value }))
                      }
                      className="px-2.5 py-1.5 rounded-lg border border-desk-border bg-desk-bg text-xs"
                    />
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={handleTestFeishu}
                      disabled={testingFeishu}
                      className="px-2.5 py-1 rounded border border-desk-border text-xs hover:bg-desk-bg"
                    >
                      {testingFeishu ? "验证中…" : "测试飞书连接"}
                    </button>
                    {feishuMsg && (
                      <span className={`text-xs ${feishuMsg.ok ? "text-emerald-600" : "text-red-500"}`}>
                        {feishuMsg.text}
                      </span>
                    )}
                  </div>
                </div>

                {/* WeChat ClawBot */}
                <div className="p-3.5 rounded-xl border border-desk-border bg-desk-surface space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium text-desk-ink">
                      微信 ClawBot（iLink 官方长轮询）
                    </span>
                    <button
                      type="button"
                      onClick={() => copyText("wechatRelay", wechatRelayUrl)}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-desk-border text-[11px]"
                    >
                      {copiedKey === "wechatRelay" ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                      复制 Relay 地址
                    </button>
                  </div>
                  <p className="text-xs text-desk-muted">
                    由轻量守护进程 `project-desk-wechat` 维持 24×7 收信，转发至 `{wechatRelayUrl}`。
                  </p>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={handleTestRelay}
                      disabled={testingRelay}
                      className="px-2.5 py-1 rounded border border-desk-border text-xs hover:bg-desk-bg"
                    >
                      {testingRelay ? "发送中…" : "发送测试消息"}
                    </button>
                    {relayMsg && <span className="text-xs text-desk-muted">{relayMsg}</span>}
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowWecomLegacy((v) => !v)}
                    className="text-[11px] text-desk-muted hover:text-desk-ink pt-1"
                  >
                    {showWecomLegacy ? "▾ 收起" : "▸ 展开"}旧版企微客服说明（需企业认证，已弃用）
                  </button>
                  {showWecomLegacy && (
                    <p className="text-[11px] text-desk-muted">
                      未认证企业无法使用企微客服，推荐使用上方个人微信 ClawBot iLink 通道。
                    </p>
                  )}
                </div>
              </div>
            )}
          </div>
        )}

        {tab === "reminders" && (
          <div className="space-y-4 max-w-xl">
            <h3 className="text-base font-semibold text-desk-ink">提醒与设备</h3>
            <div>
              <label className="block text-xs text-desk-muted mb-1">当前设备名称</label>
              <input
                type="text"
                value={draft.deviceName}
                onChange={(e) => setDraft((p) => ({ ...p, deviceName: e.target.value }))}
                className="w-full px-3 py-2 rounded-lg border border-desk-border bg-desk-surface"
              />
            </div>
            <div>
              <label className="block text-xs text-desk-muted mb-1">提醒路由模式</label>
              <RoundedSelect
                value={draft.routingMode}
                onChange={(v) =>
                  setDraft((p) => ({ ...p, routingMode: v as ReminderRoutingMode }))
                }
                options={[
                  { value: "active_device", label: "仅当前活跃设备" },
                  { value: "primary_device", label: "仅主设备" },
                  { value: "all_devices", label: "全部设备" },
                ]}
              />
            </div>
            <label className="flex items-center gap-2 text-desk-ink">
              <input
                type="checkbox"
                checked={draft.isPrimary}
                onChange={(e) => setDraft((p) => ({ ...p, isPrimary: e.target.checked }))}
              />
              将此设备设为提醒主设备
            </label>
            <label className="flex items-center gap-2 text-desk-ink">
              <input
                type="checkbox"
                checked={draft.quietHoursEnabled}
                onChange={(e) =>
                  setDraft((p) => ({ ...p, quietHoursEnabled: e.target.checked }))
                }
              />
              启用免打扰时段
            </label>
            {draft.quietHoursEnabled && (
              <div className="flex items-center gap-2">
                <input
                  type="time"
                  value={draft.quietHoursStart}
                  onChange={(e) =>
                    setDraft((p) => ({ ...p, quietHoursStart: e.target.value }))
                  }
                  className="px-2 py-1 rounded border border-desk-border bg-desk-surface"
                />
                <span>至</span>
                <input
                  type="time"
                  value={draft.quietHoursEnd}
                  onChange={(e) =>
                    setDraft((p) => ({ ...p, quietHoursEnd: e.target.value }))
                  }
                  className="px-2 py-1 rounded border border-desk-border bg-desk-surface"
                />
              </div>
            )}
          </div>
        )}

        {tab === "connection" && (
          <div className="space-y-4 max-w-xl">
            <h3 className="text-base font-semibold text-desk-ink">连接与同步</h3>
            <div>
              <label className="block text-xs text-desk-muted mb-1">API 地址</label>
              <input
                type="text"
                value={draft.apiUrl}
                onChange={(e) => setDraft((p) => ({ ...p, apiUrl: e.target.value }))}
                placeholder="https://desk.prodigitree.cc"
                className="w-full px-3 py-2 rounded-lg border border-desk-border bg-desk-surface"
              />
            </div>
            <div>
              <label className="block text-xs text-desk-muted mb-1">API Token</label>
              <div className="flex items-center gap-2">
                <input
                  type={showToken ? "text" : "password"}
                  value={draft.apiToken}
                  onChange={(e) => setDraft((p) => ({ ...p, apiToken: e.target.value }))}
                  className="flex-1 px-3 py-2 rounded-lg border border-desk-border bg-desk-surface"
                />
                <button
                  type="button"
                  onClick={() => setShowToken((v) => !v)}
                  className="p-2 rounded-lg border border-desk-border bg-desk-surface"
                >
                  {showToken ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 pt-2">
              <button
                type="button"
                onClick={handleExportBackup}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-desk-border bg-desk-surface text-xs"
              >
                <Download className="w-3.5 h-3.5" /> 导出 JSON 备份
              </button>
              <button
                type="button"
                onClick={() => {
                  clearCachedSnapshot();
                  setCacheCleared(true);
                  window.setTimeout(() => setCacheCleared(false), 1800);
                }}
                className="px-3 py-1.5 rounded-lg border border-desk-border bg-desk-surface text-xs"
              >
                {cacheCleared ? "已清理缓存" : "清理本地快照缓存"}
              </button>
            </div>
          </div>
        )}

        {tab === "about" && (
          <div className="space-y-4 max-w-xl">
            <h3 className="text-base font-semibold text-desk-ink">关于与文档</h3>
            <div className="p-4 rounded-xl border border-desk-border bg-desk-surface space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-medium text-desk-ink">Daily: Project Desk</span>
                <span className="px-2 py-0.5 rounded-full text-xs bg-desk-bg border border-desk-border">
                  v{CURRENT_VERSION}
                </span>
              </div>
              <p className="text-xs text-desk-muted">
                人机协作与多通道项目中枢：统一管理本地工作台、云端 AI、飞书与微信消息入口。
              </p>
              <div className="flex items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={handleCheckUpdate}
                  disabled={checking}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-desk-border bg-desk-bg text-xs"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${checking ? "animate-spin" : ""}`} />
                  检查更新
                </button>
                {updateInfo.checked && (
                  <span className="text-xs text-desk-muted">
                    {updateInfo.version ? `最新版本：v${updateInfo.version}` : "已是最新版本"}
                  </span>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
              <a
                href={`https://github.com/${GITHUB_REPO}`}
                target="_blank"
                rel="noreferrer"
                className="p-3 rounded-xl border border-desk-border bg-desk-surface hover:border-desk-accent flex items-center justify-between"
              >
                <span>GitHub 仓库与部署教程</span>
                <ExternalLink className="w-3.5 h-3.5 text-desk-muted" />
              </a>
              <a
                href={`https://github.com/${GITHUB_REPO}/releases`}
                target="_blank"
                rel="noreferrer"
                className="p-3 rounded-xl border border-desk-border bg-desk-surface hover:border-desk-accent flex items-center justify-between"
              >
                <span>Releases 版本发布</span>
                <ExternalLink className="w-3.5 h-3.5 text-desk-muted" />
              </a>
              <a
                href={`https://github.com/${GITHUB_REPO}/issues`}
                target="_blank"
                rel="noreferrer"
                className="p-3 rounded-xl border border-desk-border bg-desk-surface hover:border-desk-accent flex items-center justify-between"
              >
                <span>Issues 问题反馈</span>
                <ExternalLink className="w-3.5 h-3.5 text-desk-muted" />
              </a>
              <button
                type="button"
                onClick={() => copyText("onlineMcp", onlineMcpUrl)}
                className="p-3 rounded-xl border border-desk-border bg-desk-surface hover:border-desk-accent flex items-center justify-between text-left"
              >
                <span>复制在线 MCP 端点</span>
                {copiedKey === "onlineMcp" ? (
                  <Check className="w-3.5 h-3.5 text-emerald-500" />
                ) : (
                  <Copy className="w-3.5 h-3.5 text-desk-muted" />
                )}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );

  const footer = (
    <div className="shrink-0 px-5 py-3 border-t border-desk-border flex items-center justify-end gap-2 bg-desk-surface">
      {!embedded && (
        <button
          type="button"
          onClick={onClose}
          className="px-4 py-1.5 rounded-lg border border-desk-border text-sm text-desk-muted hover:text-desk-ink"
        >
          取消
        </button>
      )}
      <button
        type="button"
        onClick={handleSave}
        className="px-4 py-1.5 rounded-lg bg-desk-accent text-white text-sm font-medium hover:opacity-90"
      >
        保存设置
      </button>
    </div>
  );

  if (embedded) {
    return (
      <div className="flex flex-col h-full bg-desk-surface rounded-2xl border border-desk-border overflow-hidden">
        {renderPanelContent()}
        {footer}
      </div>
    );
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-4xl h-[82vh] bg-desk-surface rounded-2xl border border-desk-border shadow-2xl flex flex-col overflow-hidden">
        <div className="px-5 py-3 border-b border-desk-border flex items-center justify-between">
          <h2 className="text-base font-semibold text-desk-ink">设置中心</h2>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-desk-muted hover:text-desk-ink hover:bg-desk-bg"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        {renderPanelContent()}
        {footer}
      </div>
    </div>
  );
}
