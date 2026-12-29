import { useEffect, useRef, useState } from "react";
import { LocalDaemonCard } from "./LocalDaemonCard";
import {
  Bell,
  BookOpen,
  Bot,
  CalendarDays,
  Check,
  Copy,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  Inbox,
  Palette,
  Plus,
  RefreshCw,
  Trash2,
  Upload,
  Wifi,
  X,
} from "lucide-react";
import type {
  AiMemberProfile,
  AiRouterPool,
  AiTransport,
  AppSettings,
  CollabPingResponse,
  HolidaySyncStatus,
  LlmBillingInfo,
  LlmModelInfo,
  LlmModelReasoningInfo,
  OnlineStatus,
  ViewKey,
} from "../lib/types";
import { AVATAR_PRESET_LIST, EntityAvatar } from "../lib/avatars";
import { createApiClient } from "../lib/api";
import {
  clearCachedSnapshot,
  syncActorProfilesFromMembers,
} from "../lib/storage";
import { COMMON_TIMEZONES, formatDateTimeInTz } from "../lib/time";
import { RoundedSelect } from "./RoundedSelect";
import type { ReminderRoutingMode } from "@project-desk/shared";

const CURRENT_VERSION = "0.25.21";
const GITHUB_REPO = "Prodigitree/Project_Desk";

type SettingsTab =
  | "appearance"
  | "calendar"
  | "ai"
  | "reminders"
  | "connection"
  | "about";

type AiSubTab = "members" | "channels";

interface SettingsModalProps {
  open: boolean;
  embedded?: boolean;
  settings: AppSettings;
  onClose: () => void;
  onSave: (next: AppSettings, options?: { silent?: boolean }) => void;
}

const INPUT_CLS =
  "w-full rounded-xl border border-desk-border bg-desk-surfaceMuted/50 px-3 py-2 text-xs text-desk-ink outline-none transition focus:border-sky-500 focus:bg-desk-surface focus:ring-2 focus:ring-sky-500/20";

const COMPACT_INPUT_CLS =
  "rounded-lg border border-desk-border bg-desk-surfaceMuted/50 px-2.5 py-1.5 text-xs text-desk-ink outline-none transition focus:border-sky-500 focus:bg-desk-surface focus:ring-2 focus:ring-sky-500/20";

const CARD_CLS =
  "rounded-2xl border border-desk-border bg-desk-surface p-4 sm:p-5 shadow-sm";

const ALL_EFFORTS = ["none", "minimal", "low", "medium", "high", "xhigh", "max"] as const;
const EFFORT_LABELS: Record<string, string> = {
  default: "默认",
  none: "不思考",
  minimal: "极低",
  low: "低",
  medium: "中",
  high: "高",
  xhigh: "极高",
  max: "最大",
};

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

function getEffortOptionsForReasoning(
  reasoning: LlmModelReasoningInfo | null | undefined
): Array<{ value: string; label: string }> {
  if (!reasoning) return [];
  const defaultLabel =
    reasoning.default_effort && EFFORT_LABELS[reasoning.default_effort]
      ? `默认 (${EFFORT_LABELS[reasoning.default_effort]})`
      : EFFORT_LABELS.default;

  let allowed: string[];
  if (Array.isArray(reasoning.supported_efforts) && reasoning.supported_efforts.length > 0) {
    allowed = reasoning.supported_efforts.filter((e) =>
      (ALL_EFFORTS as readonly string[]).includes(e)
    );
  } else {
    allowed = [...ALL_EFFORTS];
  }

  if (reasoning.mandatory) {
    allowed = allowed.filter((e) => e !== "none");
  }

  return [
    { value: "default", label: defaultLabel },
    ...allowed.map((e) => ({ value: e, label: EFFORT_LABELS[e] || e })),
  ];
}

function formatEffortShortLabel(
  effort: string | undefined,
  reasoning: LlmModelReasoningInfo | null | undefined
): string {
  const clean = (effort || "").trim().toLowerCase();
  if (!clean || clean === "default") {
    if (reasoning?.default_effort && EFFORT_LABELS[reasoning.default_effort]) {
      return EFFORT_LABELS[reasoning.default_effort];
    }
    return "";
  }
  return EFFORT_LABELS[clean] || clean;
}

function formatPoolMemberDisplayName(
  member: AiMemberProfile,
  modelMeta: LlmModelInfo | undefined
): string {
  if (member.customLabel && member.label.trim()) {
    return member.label.trim();
  }
  const baseName =
    modelMeta?.name?.trim() || member.modelId?.trim() || "未选模型";
  if (modelMeta?.reasoning) {
    const effortText = formatEffortShortLabel(
      member.reasoningEffort,
      modelMeta.reasoning
    );
    if (effortText) return `${baseName} · ${effortText}`;
  }
  return baseName;
}

function formatBillingSummary(billing: LlmBillingInfo | null | undefined): string {
  if (!billing) return "";
  const parts: string[] = [];
  if (typeof billing.remaining === "number") {
    parts.push(`余额 ${billing.remaining.toFixed(2)}`);
  }
  if (typeof billing.usage === "number") {
    parts.push(`已用 ${billing.usage.toFixed(2)}`);
  }
  if (parts.length === 0 && typeof billing.hard_limit_usd === "number") {
    parts.push(`额度 ${billing.hard_limit_usd.toFixed(2)}`);
  }
  return parts.join(" / ");
}

function OnlineStatusPill({
  status,
  dimmed = false,
}: {
  status: OnlineStatus | undefined;
  dimmed?: boolean;
}) {
  if (status === "online") {
    return (
      <span
        className={`rounded-full bg-desk-surfaceMuted px-2.5 py-0.5 text-[11px] font-medium ring-1 ring-desk-border ${
          dimmed
            ? "text-desk-muted opacity-55"
            : "text-emerald-600 dark:text-emerald-400"
        }`}
      >
        ● 在线
      </span>
    );
  }
  if (status === "unconfigured") {
    return (
      <span
        className={`rounded-full bg-desk-surfaceMuted px-2.5 py-0.5 text-[11px] font-medium text-desk-muted ring-1 ring-desk-border ${
          dimmed ? "opacity-55" : ""
        }`}
      >
        ○ 未配置
      </span>
    );
  }
  return (
    <span
      className={`rounded-full bg-desk-surfaceMuted px-2.5 py-0.5 text-[11px] font-medium text-desk-muted ring-1 ring-desk-border ${
        dimmed ? "opacity-55" : ""
      }`}
    >
      ○ 离线
    </span>
  );
}

function AvatarPickerInline({
  value,
  onChange,
  settings,
  onUploadFile,
  uploading,
}: {
  value?: string;
  onChange: (next: string) => void;
  settings: AppSettings;
  onUploadFile: (file: File) => void;
  uploading?: boolean;
}) {
  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-center gap-1.5">
        {AVATAR_PRESET_LIST.map((preset) => {
          const active = value === preset.key;
          return (
            <button
              key={preset.key}
              type="button"
              onClick={() => onChange(preset.key)}
              title={preset.label}
              className={`rounded-lg p-0.5 transition ${
                active
                  ? "ring-2 ring-sky-500"
                  : "opacity-75 hover:opacity-100"
              }`}
            >
              <EntityAvatar
                hint={{ avatar: preset.key, label: preset.label }}
                settings={settings}
                size="sm"
              />
            </button>
          );
        })}
        <label className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-desk-border bg-desk-surface px-2 py-1 text-[11px] font-medium text-desk-ink hover:bg-desk-bg">
          <Upload className="h-3 w-3" />
          {uploading ? "上传中…" : "上传"}
          <input
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) onUploadFile(f);
              e.target.value = "";
            }}
          />
        </label>
        {value && (
          <button
            type="button"
            onClick={() => onChange("")}
            className="rounded-lg px-1.5 py-1 text-[11px] text-desk-muted hover:text-desk-ink"
          >
            恢复默认
          </button>
        )}
      </div>
    </div>
  );
}

function ToggleSwitch({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label?: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label || (checked ? "已启用" : "未启用")}
      title={checked ? "已启用" : "未启用"}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full transition-colors focus:outline-none focus:ring-2 focus:ring-sky-500/30 ${
        checked ? "bg-sky-500" : "bg-desk-border"
      }`}
    >
      <span
        className={`inline-block h-4 w-4 transform rounded-full bg-white shadow-sm transition-transform ${
          checked ? "translate-x-[18px]" : "translate-x-0.5"
        }`}
      />
    </button>
  );
}

export function SettingsModal({
  open,
  embedded = false,
  settings,
  onClose,
  onSave,
}: SettingsModalProps) {
  const [tab, setTab] = useState<SettingsTab>("appearance");
  const [aiSubTab, setAiSubTab] = useState<AiSubTab>("members");
  const [draft, setDraft] = useState<AppSettings>(settings);
  const [showToken, setShowToken] = useState(false);

  // Member & Pool UI states
  const [aliasDrafts, setAliasDrafts] = useState<Record<string, string>>({});
  const [idDrafts, setIdDrafts] = useState<Record<string, string>>({});
  const [expandedMemberId, setExpandedMemberId] = useState<string | null>(null);
  const [expandedPoolCreds, setExpandedPoolCreds] = useState<Record<string, boolean>>({});
  const [expandedPoolModelIds, setExpandedPoolModelIds] = useState<Record<string, boolean>>({});
  const [fetchingPoolIds, setFetchingPoolIds] = useState<Record<string, boolean>>({});
  const [poolMessages, setPoolMessages] = useState<Record<string, { ok: boolean; text: string }>>({});
  const [memberError, setMemberError] = useState<string | null>(null);

  // Add independent member drawer
  const [showAddMember, setShowAddMember] = useState(false);
  const [newMemberProto, setNewMemberProto] = useState<"mcp_stdio" | "bot_webhook" | "mcp_remote">("mcp_stdio");
  const [newMemberId, setNewMemberId] = useState("");
  const [newMemberLabel, setNewMemberLabel] = useState("");
  const [newMemberModel, setNewMemberModel] = useState("");

  // Collapsible IM cards (collapsed by default)
  const [feishuOpen, setFeishuOpen] = useState(false);
  const [wechatOpen, setWechatOpen] = useState(false);

  // Real online ping & avatar upload state
  const [pinging, setPinging] = useState(false);
  const [pingResult, setPingResult] = useState<CollabPingResponse | null>(null);
  const [healthExpanded, setHealthExpanded] = useState(true);
  const [uploadingAvatarKey, setUploadingAvatarKey] = useState<string | null>(null);
  const [autoSyncState, setAutoSyncState] = useState<"idle" | "saving" | "saved">("idle");
  const lastSavedJsonRef = useRef<string>(JSON.stringify(settings));

  // Holiday network sync state
  const [syncingHolidays, setSyncingHolidays] = useState(false);
  const [holidayStatus, setHolidayStatus] = useState<HolidaySyncStatus | null>(null);
  const [holidayMsg, setHolidayMsg] = useState<{ ok: boolean; text: string } | null>(null);

  // Tests & misc
  const [checking, setChecking] = useState(false);
  const [cacheCleared, setCacheCleared] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [testingRelay, setTestingRelay] = useState(false);
  const [relayMsg, setRelayMsg] = useState<string | null>(null);
  const [testingFeishu, setTestingFeishu] = useState(false);
  const [feishuMsg, setFeishuMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [updateInfo, setUpdateInfo] = useState<{
    checked: boolean;
    available: boolean;
    version: string | null;
    downloadUrl: string | null;
    error?: string | null;
  }>({ checked: false, available: false, version: null, downloadUrl: null, error: null });
  const [installingUpdate, setInstallingUpdate] = useState(false);

  useEffect(() => {
    if (open) {
      setDraft(settings);
      setAliasDrafts({});
      setIdDrafts({});
      setMemberError(null);
      setPoolMessages({});
    }
  }, [open, settings]);

  const runOnlinePing = async (targetSettings: AppSettings = draft) => {
    setPinging(true);
    try {
      const api = createApiClient(targetSettings);
      const res = await api.pingCollabStatus();
      setPingResult(res);
    } catch {
      // ignore offline errors
    } finally {
      setPinging(false);
    }
  };

  useEffect(() => {
    if (open && tab === "ai" && !pingResult && !pinging) {
      void runOnlinePing(draft);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, tab]);

  useEffect(() => {
    if (open && tab === "calendar") {
      const api = createApiClient(draft);
      api
        .getHolidayStatus(draft.holidayCountry || "CN")
        .then((res) => setHolidayStatus(res))
        .catch(() => {});
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, tab, draft.holidayCountry]);

  const handleSyncHolidays = async () => {
    setSyncingHolidays(true);
    setHolidayMsg(null);
    try {
      const api = createApiClient(draft);
      const res = await api.syncHolidays({ country: draft.holidayCountry || "CN" });
      setHolidayStatus(res);
      setHolidayMsg({
        ok: true,
        text:
          res.country === "NONE"
            ? "已关闭法定节假日"
            : `已同步 ${res.years.join("、")} 年 · 共 ${res.count} 天节假日`,
      });
    } catch (err) {
      setHolidayMsg({
        ok: false,
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setSyncingHolidays(false);
    }
  };

  const handleUploadAvatar = async (key: string, file: File, onDone: (url: string) => void) => {
    setUploadingAvatarKey(key);
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ""));
        reader.onerror = () => reject(new Error("读取图片失败"));
        reader.readAsDataURL(file);
      });
      const api = createApiClient(draft);
      const uploaded = await api.uploadMediaBase64({
        name: file.name || "avatar.png",
        mime: file.type || "image/png",
        data_base64: dataUrl,
      });
      if (uploaded.url) onDone(uploaded.url);
    } catch (err) {
      setMemberError(err instanceof Error ? err.message : String(err));
    } finally {
      setUploadingAvatarKey(null);
    }
  };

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

  const commitAliasDraft = (id: string, raw: string) => {
    updateMember(id, { aliases: parseAliases(raw) });
  };

  const commitMemberId = (oldId: string, rawNewId: string) => {
    const clean = sanitizeMemberId(rawNewId);
    if (!clean) {
      setMemberError("ID 不能为空，请使用英文字母、数字、- 或 _");
      setIdDrafts((prev) => ({ ...prev, [oldId]: oldId }));
      return;
    }
    if (clean === oldId) {
      setMemberError(null);
      return;
    }
    if (draft.aiMembers.some((m) => m.id.toLowerCase() === clean)) {
      setMemberError(`ID "@${clean}" 已存在`);
      setIdDrafts((prev) => ({ ...prev, [oldId]: oldId }));
      return;
    }
    setMemberError(null);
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
    if (expandedMemberId === oldId) setExpandedMemberId(clean);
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
    setExpandedPoolModelIds((prev) => {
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
    if (expandedMemberId === id) setExpandedMemberId(null);
  };

  const addIndependentMember = () => {
    const cleanId = sanitizeMemberId(newMemberId);
    if (!cleanId) {
      setMemberError("请输入有效的英文 @ID");
      return;
    }
    if (draft.aiMembers.some((m) => m.id.toLowerCase() === cleanId)) {
      setMemberError(`ID "@${cleanId}" 已存在`);
      return;
    }
    setMemberError(null);
    const transport: AiTransport = newMemberProto;
    const isLocal = transport === "mcp_stdio";
    const nextMembers: AiMemberProfile[] = [
      ...draft.aiMembers,
      {
        id: cleanId,
        label: newMemberLabel.trim() || cleanId,
        role:
          transport === "mcp_stdio"
            ? "本地执行"
            : transport === "bot_webhook"
              ? "Webhook 协作"
              : "云端分析",
        aliases: [],
        enabled: true,
        runtime: isLocal ? "local" : "cloud",
        transport,
        autoReply: transport !== "mcp_remote",
        modelId: transport === "mcp_stdio" ? newMemberModel.trim() || undefined : undefined,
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
    setNewMemberModel("");
    setShowAddMember(false);
  };

  const addPool = () => {
    let idx = draft.aiPools.length + 1;
    let poolId = `pool-${idx}`;
    while (draft.aiPools.some((p) => p.id === poolId)) {
      idx += 1;
      poolId = `pool-${idx}`;
    }
    const newPool: AiRouterPool = {
      id: poolId,
      name: `路由池 ${idx}`,
      baseUrl: "",
      apiKey: "",
      models: [],
      billing: null,
    };
    setDraft((prev) => ({
      ...prev,
      aiPools: [...prev.aiPools, newPool],
    }));
    setExpandedPoolCreds((prev) => ({ ...prev, [poolId]: true }));
  };

  const updatePool = (poolId: string, patch: Partial<AiRouterPool>) => {
    setDraft((prev) => ({
      ...prev,
      aiPools: prev.aiPools.map((p) =>
        p.id === poolId ? { ...p, ...patch } : p
      ),
    }));
  };

  const removePool = (poolId: string) => {
    setDraft((prev) => {
      const removedMemberIds = new Set(
        prev.aiMembers
          .filter((m) => m.transport === "openai_api" && m.poolId === poolId)
          .map((m) => m.id)
      );
      const nextMembers = prev.aiMembers.filter((m) => !removedMemberIds.has(m.id));
      return {
        ...prev,
        aiPools: prev.aiPools.filter((p) => p.id !== poolId),
        aiMembers: nextMembers,
        triageModelMemberId: removedMemberIds.has(prev.triageModelMemberId)
          ? ""
          : prev.triageModelMemberId,
        actorProfiles: syncActorProfilesFromMembers(nextMembers),
        aiActors: nextMembers.map((m) => m.id),
      };
    });
  };

  const addPoolModelMember = (pool: AiRouterPool) => {
    const firstModel = pool.models?.[0];
    const slugBase = sanitizeMemberId(pool.name) || "pool";
    let idx = 1;
    let candidate = `${slugBase}-${idx}`;
    while (draft.aiMembers.some((m) => m.id.toLowerCase() === candidate)) {
      idx += 1;
      candidate = `${slugBase}-${idx}`;
    }
    const defaultEffort = firstModel?.reasoning ? "default" : undefined;
    const autoLabel = firstModel
      ? formatPoolMemberDisplayName(
          {
            id: candidate,
            label: "",
            role: "云端模型",
            aliases: [],
            enabled: true,
            runtime: "cloud",
            transport: "openai_api",
            autoReply: true,
            poolId: pool.id,
            modelId: firstModel.id,
            reasoningEffort: defaultEffort,
            customLabel: false,
          },
          firstModel
        )
      : "未选模型";

    const newMember: AiMemberProfile = {
      id: candidate,
      label: autoLabel,
      role: "云端模型",
      aliases: [],
      enabled: true,
      runtime: "cloud",
      transport: "openai_api",
      autoReply: true,
      poolId: pool.id,
      modelId: firstModel?.id || "",
      reasoningEffort: defaultEffort,
      customLabel: false,
    };

    setDraft((prev) => {
      const nextMembers = [...prev.aiMembers, newMember];
      return {
        ...prev,
        aiMembers: nextMembers,
        actorProfiles: syncActorProfilesFromMembers(nextMembers),
        aiActors: nextMembers.map((m) => m.id),
      };
    });
  };

  const handleFetchPoolModels = async (pool: AiRouterPool) => {
    setFetchingPoolIds((prev) => ({ ...prev, [pool.id]: true }));
    setPoolMessages((prev) => {
      const next = { ...prev };
      delete next[pool.id];
      return next;
    });
    try {
      const api = createApiClient(draft);
      const res = await api.fetchLlmModels({
        llm_endpoint: pool.baseUrl.trim() || undefined,
        llm_api_key: pool.apiKey.trim() || undefined,
        pool_id: pool.id,
      });
      const models = res.models ?? [];
      updatePool(pool.id, {
        models,
        billing: res.billing ?? null,
      });
      // Sync auto-derived display names with fresh metadata
      setDraft((prev) => {
        const modelMap = new Map(models.map((item) => [item.id, item]));
        const nextMembers = prev.aiMembers.map((m) => {
          if (m.transport !== "openai_api" || m.poolId !== pool.id) return m;
          const meta = m.modelId ? modelMap.get(m.modelId) : undefined;
          const validEfforts = meta?.reasoning
            ? getEffortOptionsForReasoning(meta.reasoning).map((o) => o.value)
            : [];
          const nextEffort =
            meta?.reasoning && m.reasoningEffort && validEfforts.includes(m.reasoningEffort)
              ? m.reasoningEffort
              : meta?.reasoning
                ? "default"
                : undefined;
          const nextMember: AiMemberProfile = { ...m, reasoningEffort: nextEffort };
          if (!m.customLabel) {
            nextMember.label = formatPoolMemberDisplayName(nextMember, meta);
          }
          return nextMember;
        });
        return {
          ...prev,
          aiMembers: nextMembers,
          actorProfiles: syncActorProfilesFromMembers(nextMembers),
          aiActors: nextMembers.map((m) => m.id),
        };
      });
      setPoolMessages((prev) => ({
        ...prev,
        [pool.id]: { ok: true, text: `已拉取 ${models.length} 个模型` },
      }));
    } catch (err) {
      setPoolMessages((prev) => ({
        ...prev,
        [pool.id]: {
          ok: false,
          text: err instanceof Error ? err.message : String(err),
        },
      }));
    } finally {
      setFetchingPoolIds((prev) => ({ ...prev, [pool.id]: false }));
    }
  };

  const handlePoolModelChange = (
    pool: AiRouterPool,
    member: AiMemberProfile,
    nextModelId: string
  ) => {
    const meta = (pool.models ?? []).find((item) => item.id === nextModelId);
    const validEfforts = meta?.reasoning
      ? getEffortOptionsForReasoning(meta.reasoning).map((o) => o.value)
      : [];
    const nextEffort = meta?.reasoning
      ? member.reasoningEffort && validEfforts.includes(member.reasoningEffort)
        ? member.reasoningEffort
        : "default"
      : undefined;
    const patch: Partial<AiMemberProfile> = {
      modelId: nextModelId,
      reasoningEffort: nextEffort,
    };
    if (!member.customLabel) {
      patch.label = formatPoolMemberDisplayName(
        { ...member, ...patch },
        meta
      );
    }
    updateMember(member.id, patch);
  };

  const handlePoolEffortChange = (
    pool: AiRouterPool,
    member: AiMemberProfile,
    nextEffort: string
  ) => {
    const meta = (pool.models ?? []).find((item) => item.id === member.modelId);
    const patch: Partial<AiMemberProfile> = { reasoningEffort: nextEffort };
    if (!member.customLabel) {
      patch.label = formatPoolMemberDisplayName(
        { ...member, ...patch },
        meta
      );
    }
    updateMember(member.id, patch);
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
      const invoke = (
        window as unknown as {
          __TAURI_INTERNALS__?: {
            invoke?: <T = unknown>(cmd: string, args?: Record<string, unknown>) => Promise<T>;
          };
        }
      ).__TAURI_INTERNALS__?.invoke;

      if (typeof invoke === "function") {
        try {
          const res = await invoke<{
            available: boolean;
            current_version: string;
            version: string | null;
            body: string | null;
          }>("desktop_check_update");
          setUpdateInfo({
            checked: true,
            available: Boolean(res.available && res.version),
            version: res.version,
            downloadUrl: null,
            error: null,
          });
          return;
        } catch (err) {
          // Fall back to API check below when on mobile or if updater endpoint fails
          const msg = err instanceof Error ? err.message : String(err);
          if (!msg.includes("移动端")) {
            setUpdateInfo({
              checked: true,
              available: false,
              version: null,
              downloadUrl: null,
              error: msg,
            });
            return;
          }
        }
      }

      const api = createApiClient(draft);
      const info = await api.checkUpdates();
      setUpdateInfo({
        checked: true,
        available: Boolean(info.version && info.version !== CURRENT_VERSION),
        version: info.version,
        downloadUrl: info.downloadUrl ?? info.directUrl,
        error: null,
      });
    } finally {
      setChecking(false);
    }
  };

  const handleInstallDesktopUpdate = async () => {
    const invoke = (
      window as unknown as {
        __TAURI_INTERNALS__?: {
          invoke?: <T = unknown>(cmd: string, args?: Record<string, unknown>) => Promise<T>;
        };
      }
    ).__TAURI_INTERNALS__?.invoke;
    if (typeof invoke !== "function") return;
    setInstallingUpdate(true);
    try {
      await invoke("desktop_install_update");
    } catch (err) {
      setUpdateInfo((prev) => ({
        ...prev,
        error: err instanceof Error ? err.message : String(err),
      }));
    } finally {
      setInstallingUpdate(false);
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

  const buildNormalizedSettings = (): AppSettings => {
    const nextMembers = draft.aiMembers.map((m) => {
      const nextAliases =
        m.id in aliasDrafts ? parseAliases(aliasDrafts[m.id]) : m.aliases;
      if (m.transport === "openai_api" && !m.customLabel) {
        const pool = draft.aiPools.find((p) => p.id === m.poolId);
        const meta = pool?.models?.find((item) => item.id === m.modelId);
        return {
          ...m,
          aliases: nextAliases,
          label: formatPoolMemberDisplayName(m, meta),
        };
      }
      return { ...m, aliases: nextAliases };
    });

    return {
      ...draft,
      aiMembers: nextMembers,
      actorProfiles: syncActorProfilesFromMembers(nextMembers),
      aiActors: nextMembers.map((m) => m.id),
    };
  };

  useEffect(() => {
    if (!embedded || !open) return;
    // Never auto-sync while connection credentials are actively being edited
    if (draft.apiUrl !== settings.apiUrl || draft.apiToken !== settings.apiToken) return;
    const next = buildNormalizedSettings();
    const serialized = JSON.stringify(next);
    if (serialized === lastSavedJsonRef.current) return;
    setAutoSyncState("saving");
    const timer = window.setTimeout(() => {
      lastSavedJsonRef.current = serialized;
      onSave(next, { silent: true });
      setAutoSyncState("saved");
    }, 800);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft, aliasDrafts, embedded, open]);

  const handleSave = () => {
    const next = buildNormalizedSettings();
    lastSavedJsonRef.current = JSON.stringify(next);
    onSave(next);
    setAutoSyncState("saved");
    if (!embedded) onClose();
  };

  const independentMembers = draft.aiMembers.filter(
    (m) => m.transport !== "openai_api"
  );
  const poolTriageOptions: Array<{ value: string; label: string }> = [
    { value: "", label: "未启用自动评审" },
    ...draft.aiPools.flatMap((pool) =>
      draft.aiMembers
        .filter(
          (m) =>
            m.transport === "openai_api" &&
            m.poolId === pool.id &&
            m.enabled !== false
        )
        .map((m) => {
          const meta = pool.models?.find((item) => item.id === m.modelId);
          return {
            value: m.id,
            label: `${pool.name} / ${formatPoolMemberDisplayName(m, meta)}`,
          };
        })
    ),
  ];
  const feishuConfigured = Boolean(
    draft.feishuAppId.trim() || draft.feishuAppSecret.trim()
  );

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
              className={`flex shrink-0 items-center gap-2.5 rounded-xl px-3 py-2 text-left transition ${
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
              </span>
            </button>
          );
        })}
      </nav>

      {/* Main Content Pane */}
      <div className="scrollbar-thin flex-1 overflow-y-auto bg-desk-bg/40 p-4 sm:p-6">
        {tab === "appearance" && (
          <div className="mx-auto max-w-4xl space-y-4">
            <div>
              <h3 className="text-base font-bold text-desk-ink">外观与阅读</h3>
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

              <div>
                <label className="mb-2 block text-xs font-semibold text-desk-ink">
                  排版密度
                </label>
                <div className="grid grid-cols-5 gap-1.5">
                  {(
                    [
                      { key: "ultra_compact", label: "极紧" },
                      { key: "compact", label: "紧凑" },
                      { key: "normal", label: "标准（推荐）" },
                      { key: "comfortable", label: "舒适" },
                      { key: "spacious", label: "宽松" },
                    ] as const
                  ).map((densityOpt) => (
                    <button
                      key={densityOpt.key}
                      type="button"
                      onClick={() =>
                        setDraft((p) => ({ ...p, density: densityOpt.key }))
                      }
                      className={`rounded-xl border px-2 py-2.5 text-xs font-medium transition ${
                        draft.density === densityOpt.key
                          ? "border-sky-500 bg-sky-50 text-sky-700 ring-1 ring-sky-500/30 dark:bg-sky-950/60 dark:text-sky-300"
                          : "border-desk-border bg-desk-surfaceMuted/50 text-desk-muted hover:text-desk-ink"
                      }`}
                    >
                      {densityOpt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="mb-2 block text-xs font-semibold text-desk-ink">
                  界面字体
                </label>
                <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
                  {(
                    [
                      { key: "system", label: "系统默认" },
                      { key: "sans", label: "现代清晰" },
                      { key: "serif", label: "人文衬线" },
                      { key: "mono", label: "等宽极客" },
                    ] as const
                  ).map((fontOpt) => (
                    <button
                      key={fontOpt.key}
                      type="button"
                      onClick={() =>
                        setDraft((p) => ({ ...p, fontFamily: fontOpt.key }))
                      }
                      className={`rounded-xl border px-2.5 py-2.5 text-xs font-medium transition ${
                        (draft.fontFamily || "system") === fontOpt.key
                          ? "border-sky-500 bg-sky-50 text-sky-700 ring-1 ring-sky-500/30 dark:bg-sky-950/60 dark:text-sky-300"
                          : "border-desk-border bg-desk-surfaceMuted/50 text-desk-muted hover:text-desk-ink"
                      }`}
                    >
                      {fontOpt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="mb-2 block text-xs font-semibold text-desk-ink">
                  全局字号
                </label>
                <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
                  {(
                    [
                      { key: "xs", label: "偏小" },
                      { key: "sm", label: "紧凑" },
                      { key: "md", label: "标准（推荐）" },
                      { key: "lg", label: "舒适大" },
                    ] as const
                  ).map((sizeOpt) => (
                    <button
                      key={sizeOpt.key}
                      type="button"
                      onClick={() =>
                        setDraft((p) => ({ ...p, fontSize: sizeOpt.key }))
                      }
                      className={`rounded-xl border px-2.5 py-2.5 text-xs font-medium transition ${
                        (draft.fontSize || "md") === sizeOpt.key
                          ? "border-sky-500 bg-sky-50 text-sky-700 ring-1 ring-sky-500/30 dark:bg-sky-950/60 dark:text-sky-300"
                          : "border-desk-border bg-desk-surfaceMuted/50 text-desk-muted hover:text-desk-ink"
                      }`}
                    >
                      {sizeOpt.label}
                    </button>
                  ))}
                </div>
                <p className="mt-2 rounded-lg border border-desk-border/70 bg-desk-surfaceMuted/40 px-3 py-2 text-[0.8125rem] text-desk-ink/90">
                  预览：Project Desk 协同工作台 · 统一字号基准与可读性预览 123456
                </p>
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

            <div className={`${CARD_CLS} space-y-4`}>
              <div className="text-xs font-bold text-desk-ink">协作讨论显示</div>
              <div className="grid gap-2 sm:grid-cols-3">
                {(
                  [
                    { key: "collabShowSender", label: "显示发送者名称" },
                    { key: "collabShowSource", label: "显示来源标签" },
                    { key: "collabShowTime", label: "显示发送时间" },
                  ] as const
                ).map((opt) => {
                  const checked = draft[opt.key] !== false;
                  return (
                    <div
                      key={opt.key}
                      className="flex items-center justify-between gap-2 rounded-xl border border-desk-border bg-desk-surfaceMuted/40 px-3 py-2 text-xs"
                    >
                      <span className="font-medium text-desk-ink">{opt.label}</span>
                      <ToggleSwitch
                        checked={checked}
                        onChange={(v) => setDraft((p) => ({ ...p, [opt.key]: v }))}
                        label={opt.label}
                      />
                    </div>
                  );
                })}
              </div>
              <div>
                <label className="mb-2 block text-xs font-semibold text-desk-ink">
                  聊天记录打开方式
                </label>
                <div className="grid grid-cols-2 gap-2">
                  {(
                    [
                      { key: "drawer", label: "右侧栏展开" },
                      { key: "modal", label: "居中弹窗查看" },
                    ] as const
                  ).map((mode) => (
                    <button
                      key={mode.key}
                      type="button"
                      onClick={() =>
                        setDraft((p) => ({ ...p, collabRecordViewer: mode.key }))
                      }
                      className={`rounded-xl border px-3 py-2.5 text-xs font-medium transition ${
                        (draft.collabRecordViewer || "drawer") === mode.key
                          ? "border-sky-500 bg-sky-50 text-sky-700 ring-1 ring-sky-500/30 dark:bg-sky-950/60 dark:text-sky-300"
                          : "border-desk-border bg-desk-surfaceMuted/50 text-desk-muted hover:text-desk-ink"
                      }`}
                    >
                      {mode.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}

        {tab === "calendar" && (
          <div className="mx-auto max-w-4xl space-y-4">
            <div>
              <h3 className="text-base font-bold text-desk-ink">日历与时区</h3>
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

              <div className="space-y-3 rounded-xl border border-desk-border bg-desk-surfaceMuted/40 p-3.5">
                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1.5 block text-xs font-semibold text-desk-ink">
                      国家 / 地区法定节假日
                    </label>
                    <RoundedSelect
                      className="w-full"
                      value={draft.holidayCountry || "CN"}
                      onChange={(v) =>
                        setDraft((p) => ({ ...p, holidayCountry: v }))
                      }
                      options={[
                        { value: "CN", label: "中国大陆 (CN)" },
                        { value: "HK", label: "中国香港 (HK)" },
                        { value: "TW", label: "中国台湾 (TW)" },
                        { value: "US", label: "美国 (US)" },
                        { value: "JP", label: "日本 (JP)" },
                        { value: "SG", label: "新加坡 (SG)" },
                        { value: "GB", label: "英国 (GB)" },
                        { value: "NONE", label: "不启用" },
                      ]}
                    />
                  </div>
                  <div className="flex flex-col justify-end gap-1.5">
                    <button
                      type="button"
                      disabled={syncingHolidays || draft.holidayCountry === "NONE"}
                      onClick={() => void handleSyncHolidays()}
                      className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-desk-border bg-desk-surface px-3 py-2 text-xs font-semibold text-desk-ink hover:bg-desk-bg disabled:opacity-50"
                    >
                      <RefreshCw
                        className={`h-3.5 w-3.5 ${syncingHolidays ? "animate-spin" : ""}`}
                      />
                      {syncingHolidays ? "同步中…" : "联网同步节假日"}
                    </button>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-desk-muted">
                  <span>
                    {holidayMsg ? (
                      <span
                        className={
                          holidayMsg.ok
                            ? "text-emerald-600 dark:text-emerald-400"
                            : "text-rose-500"
                        }
                      >
                        {holidayMsg.text}
                      </span>
                    ) : holidayStatus && holidayStatus.count > 0 ? (
                      `已同步 ${holidayStatus.years.join("–")} 年 · ${holidayStatus.count} 天节假日`
                    ) : draft.holidayCountry === "CN" ? (
                      "默认内置 2026–2027 中国大陆节假日，可联网更新"
                    ) : (
                      "点击「联网同步节假日」拉取该地区数据"
                    )}
                  </span>
                </div>

                <div className="flex items-center justify-between border-t border-desk-border pt-2.5 text-xs">
                  <span className="font-medium text-desk-ink">跟随法定调休补班</span>
                  <ToggleSwitch
                    checked={draft.followAdjustedWorkdays !== false}
                    onChange={(checked) =>
                      setDraft((p) => ({ ...p, followAdjustedWorkdays: checked }))
                    }
                    label="跟随法定调休补班"
                  />
                </div>
              </div>

              <label className="flex cursor-pointer items-center justify-between rounded-xl border border-desk-border bg-desk-surfaceMuted/50 px-3.5 py-2.5 text-xs">
                <span>
                  <span className="block font-semibold text-desk-ink">
                    显示法定节假日与调休标记
                  </span>
                  <span className="text-[11px] text-desk-muted">
                    在日历格子内自动标注节假日、补班和请假状态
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
          <div className="mx-auto max-w-4xl space-y-5">
            {/* Header & 2 Orthogonal Sub-tabs */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <h3 className="text-base font-bold text-desk-ink">AI 与通道</h3>
                <button
                  type="button"
                  disabled={pinging}
                  onClick={() => void runOnlinePing()}
                  className="inline-flex items-center gap-1 rounded-lg border border-desk-border bg-desk-surface px-2.5 py-1 text-[11px] font-medium text-desk-muted hover:text-desk-ink disabled:opacity-60"
                  title="探测在线状态"
                >
                  <RefreshCw className={`h-3 w-3 ${pinging ? "animate-spin" : ""}`} />
                  {pinging ? "检测中…" : "一键全部 Ping"}
                </button>
              </div>
              <div className="flex items-center gap-1 rounded-xl border border-desk-border bg-desk-surfaceMuted p-1">
                {(
                  [
                    { key: "members", label: "AI 成员与路由池", icon: Bot },
                    { key: "channels", label: "消息入口与分流", icon: Inbox },
                  ] as const
                ).map((s) => {
                  const Icon = s.icon;
                  const active = aiSubTab === s.key;
                  return (
                    <button
                      key={s.key}
                      type="button"
                      onClick={() => setAiSubTab(s.key)}
                      className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg px-3.5 py-1.5 text-xs font-medium transition ${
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

            {/* AI & Channels Health-Check Summary Card */}
            {(() => {
              const items: Array<{
                key: string;
                name: string;
                kind: string;
                configured: boolean;
                status: OnlineStatus;
                latencyMs?: number;
                reason: string;
              }> = [];

              for (const m of draft.aiMembers.filter((x) => x.enabled !== false)) {
                const d = pingResult?.details?.members?.[m.id];
                const localConfigured =
                  m.transport === "openai_api"
                    ? Boolean(
                        m.poolId &&
                          draft.aiPools.some(
                            (p) => p.id === m.poolId && p.baseUrl.trim() && p.apiKey.trim()
                          )
                      )
                    : m.transport === "bot_webhook"
                      ? Boolean((m.webhookUrl ?? "").trim())
                      : true;
                const status: OnlineStatus =
                  d?.status ?? pingResult?.members?.[m.id] ?? (localConfigured ? "offline" : "unconfigured");
                items.push({
                  key: `m-${m.id}`,
                  name: m.label || m.id,
                  kind:
                    m.transport === "openai_api"
                      ? "路由模型"
                      : m.transport === "bot_webhook"
                        ? "Webhook"
                        : m.transport === "mcp_remote"
                          ? "远程 MCP"
                          : "本地 CLI",
                  configured: d?.configured ?? localConfigured,
                  status,
                  latencyMs: d?.latency_ms,
                  reason:
                    d?.reason ||
                    (localConfigured ? "待探测（点击一键 Ping）" : "缺少必填配置"),
                });
              }

              for (const pool of draft.aiPools) {
                const d = pingResult?.details?.pools?.[pool.id];
                const localConfigured = Boolean(pool.baseUrl.trim() && pool.apiKey.trim());
                const status: OnlineStatus =
                  d?.status ?? pingResult?.pools?.[pool.id] ?? (localConfigured ? "offline" : "unconfigured");
                items.push({
                  key: `p-${pool.id}`,
                  name: pool.name || "未命名路由池",
                  kind: "路由池",
                  configured: d?.configured ?? localConfigured,
                  status,
                  latencyMs: d?.latency_ms,
                  reason:
                    d?.reason ||
                    (localConfigured ? "待探测" : "未填写接口地址或 API Key"),
                });
              }

              const feishuD = pingResult?.details?.channels?.feishu;
              items.push({
                key: "ch-feishu",
                name: "飞书机器人",
                kind: "消息入口",
                configured: feishuD?.configured ?? feishuConfigured,
                status:
                  feishuD?.status ??
                  pingResult?.channels?.feishu ??
                  (feishuConfigured ? "offline" : "unconfigured"),
                latencyMs: feishuD?.latency_ms,
                reason:
                  feishuD?.reason ||
                  (feishuConfigured ? "待探测" : "未配置 App ID / Secret"),
              });

              const wechatD = pingResult?.details?.channels?.wechat;
              items.push({
                key: "ch-wechat",
                name: "微信 ClawBot",
                kind: "消息入口",
                configured: wechatD?.configured ?? true,
                status: wechatD?.status ?? pingResult?.channels?.wechat ?? "offline",
                latencyMs: wechatD?.latency_ms,
                reason: wechatD?.reason || "待探测",
              });

              const configuredCount = items.filter((i) => i.configured).length;
              const onlineCount = items.filter((i) => i.status === "online").length;
              const unconfiguredCount = items.length - configuredCount;
              const showUnconfigured = draft.showUnconfiguredAi !== false;
              const visibleItems = showUnconfigured
                ? items
                : items.filter((i) => i.configured);

              return (
                <div className={`${CARD_CLS} space-y-3`}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="font-bold text-desk-ink">连接体检</span>
                      <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-700 dark:bg-slate-800 dark:text-slate-200">
                        已配置 {configuredCount}/{items.length}
                      </span>
                      <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300">
                        在线 {onlineCount}
                      </span>
                      {unconfiguredCount > 0 && (
                        <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-700 dark:bg-amber-950/50 dark:text-amber-300">
                          未配置 {unconfiguredCount}
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {pingResult?.checked_at && (
                        <span className="text-[11px] text-desk-muted tabular-nums">
                          上次检测 {formatDateTimeInTz(pingResult.checked_at, draft.timeZone)}
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={() =>
                          setDraft((p) => ({
                            ...p,
                            showUnconfiguredAi: !(p.showUnconfiguredAi !== false),
                          }))
                        }
                        className="rounded-lg border border-desk-border bg-desk-surface px-2 py-1 text-[11px] font-medium text-desk-muted hover:text-desk-ink"
                      >
                        {showUnconfigured ? "隐藏未配置" : "显示全部"}
                      </button>
                      <button
                        type="button"
                        onClick={() => setHealthExpanded((v) => !v)}
                        className="rounded-lg border border-desk-border bg-desk-surface px-2 py-1 text-[11px] font-medium text-desk-muted hover:text-desk-ink"
                      >
                        {healthExpanded ? "收起" : "展开"}
                      </button>
                      <button
                        type="button"
                        disabled={pinging}
                        onClick={() => void runOnlinePing()}
                        className="inline-flex items-center gap-1 rounded-lg bg-desk-accent px-2.5 py-1 text-[11px] font-semibold text-desk-accentFg hover:opacity-90 disabled:opacity-50"
                      >
                        <RefreshCw className={`h-3 w-3 ${pinging ? "animate-spin" : ""}`} />
                        {pinging ? "检测中…" : "一键 Ping"}
                      </button>
                    </div>
                  </div>
                  {healthExpanded && (
                    <div className="space-y-2">
                      {!showUnconfigured && unconfiguredCount > 0 && (
                        <div className="text-[11px] text-desk-muted">
                          已隐藏 {unconfiguredCount} 项未配置（协作讨论 `@` 列表中也将同步隐藏）
                        </div>
                      )}
                      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                        {visibleItems.map((item) => (
                      <div
                        key={item.key}
                        title={item.reason}
                        className="flex flex-col gap-1 rounded-xl border border-desk-border bg-desk-surfaceMuted/40 px-3 py-2"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="min-w-0 flex items-center gap-1.5">
                            <span className="truncate text-xs font-semibold text-desk-ink">
                              {item.name}
                            </span>
                            <span className="shrink-0 rounded bg-desk-surface px-1 py-0.2 text-[10px] text-desk-muted ring-1 ring-desk-border">
                              {item.kind}
                            </span>
                          </div>
                          <span
                            className={`shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-medium ${
                              item.configured
                                ? "bg-slate-200/70 text-slate-700 dark:bg-slate-800 dark:text-slate-300"
                                : "bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300"
                            }`}
                          >
                            {item.configured ? "已配置" : "未配置"}
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-2 text-[11px]">
                          <span
                            className={`inline-flex items-center gap-1 font-medium shrink-0 ${
                              item.status === "online"
                                ? "text-emerald-600 dark:text-emerald-400"
                                : item.status === "unconfigured"
                                  ? "text-amber-600 dark:text-amber-400"
                                  : "text-desk-muted"
                            }`}
                          >
                            <span>{item.status === "online" ? "●" : "○"}</span>
                            <span>
                              {item.status === "online"
                                ? "在线"
                                : item.status === "unconfigured"
                                  ? "未配置"
                                  : "离线"}
                              {typeof item.latencyMs === "number"
                                ? ` ${item.latencyMs}ms`
                                : ""}
                            </span>
                          </span>
                          <span className="truncate text-[10px] text-desk-muted">
                            {item.reason}
                          </span>
                        </div>
                      </div>
                    ))}
                      </div>
                    </div>
                  )}
                </div>
              );
            })()}

            <LocalDaemonCard
              apiUrl={draft.apiUrl}
              apiToken={draft.apiToken}
              cardClassName={CARD_CLS}
            />

            {memberError && (
              <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:border-rose-900 dark:bg-rose-950/60 dark:text-rose-300">
                {memberError}
              </div>
            )}

            {/* SUB-TAB 1: AI 成员与路由池 */}
            {aiSubTab === "members" && (
              <div className="space-y-6">
                {/* Human Identity in Collab */}
                <section className="rounded-2xl border border-desk-border bg-desk-surface p-3.5 shadow-sm">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5">
                      <EntityAvatar
                        hint={{
                          id: "human",
                          label: draft.humanDisplayName || "我自己",
                          avatar: draft.humanAvatar,
                        }}
                        settings={draft}
                        size="md"
                      />
                      <label className="flex items-center gap-2 text-xs">
                        <span className="shrink-0 font-semibold text-desk-ink">我的显示名</span>
                        <input
                          type="text"
                          value={draft.humanDisplayName ?? "我自己"}
                          onChange={(e) =>
                            setDraft((p) => ({
                              ...p,
                              humanDisplayName: e.target.value,
                            }))
                          }
                          className={`${COMPACT_INPUT_CLS} w-32`}
                        />
                      </label>
                    </div>
                    <AvatarPickerInline
                      value={draft.humanAvatar}
                      onChange={(next) =>
                        setDraft((p) => ({ ...p, humanAvatar: next }))
                      }
                      settings={draft}
                      uploading={uploadingAvatarKey === "human"}
                      onUploadFile={(f) =>
                        void handleUploadAvatar("human", f, (url) =>
                          setDraft((p) => ({ ...p, humanAvatar: url }))
                        )
                      }
                    />
                  </div>
                </section>

                {/* SECTION 1: 独立 AI 成员 */}
                <section className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h4 className="text-sm font-bold text-desk-ink">独立 AI 成员</h4>
                    <button
                      type="button"
                      onClick={() => setShowAddMember((v) => !v)}
                      className="inline-flex items-center gap-1 rounded-xl border border-desk-border bg-desk-surface px-3 py-1.5 text-xs font-semibold text-desk-ink hover:bg-desk-surfaceMuted"
                    >
                      <Plus className="h-3.5 w-3.5" /> 添加成员
                    </button>
                  </div>

                  {showAddMember && (
                    <div className="rounded-2xl border border-desk-border bg-desk-surface p-4 shadow-sm space-y-3">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-bold text-desk-ink">新增独立成员</span>
                        <button
                          type="button"
                          onClick={() => setShowAddMember(false)}
                          className="text-xs text-desk-muted hover:text-desk-ink"
                        >
                          取消
                        </button>
                      </div>
                      <div className="grid gap-2 sm:grid-cols-3">
                        {(
                          [
                            { key: "mcp_stdio", label: "CLI + MCP", sub: "随本机在线 · 可 @ 回复" },
                            { key: "bot_webhook", label: "Webhook + MCP", sub: "24h 在线 · 可 @ 回复" },
                            { key: "mcp_remote", label: "远程 MCP", sub: "24h 在线 · 仅读写" },
                          ] as const
                        ).map((opt) => (
                          <button
                            key={opt.key}
                            type="button"
                            onClick={() => setNewMemberProto(opt.key)}
                            className={`rounded-xl border p-2.5 text-left text-xs transition ${
                              newMemberProto === opt.key
                                ? "border-sky-500 bg-sky-50/70 ring-1 ring-sky-500/30 dark:bg-sky-950/50"
                                : "border-desk-border bg-desk-surfaceMuted/40 hover:bg-desk-surfaceMuted"
                            }`}
                          >
                            <div className="font-semibold text-desk-ink">{opt.label}</div>
                            <div className="text-[11px] text-desk-muted">{opt.sub}</div>
                          </button>
                        ))}
                      </div>
                      <div className="grid gap-2 sm:grid-cols-3">
                        <input
                          type="text"
                          placeholder="显示名称"
                          value={newMemberLabel}
                          onChange={(e) => setNewMemberLabel(e.target.value)}
                          className={INPUT_CLS}
                        />
                        <input
                          type="text"
                          placeholder="@ID（英文唯一）"
                          value={newMemberId}
                          onChange={(e) => setNewMemberId(e.target.value)}
                          className={`${INPUT_CLS} font-mono`}
                        />
                        {newMemberProto === "mcp_stdio" ? (
                          <input
                            type="text"
                            placeholder="默认模型（可选）"
                            value={newMemberModel}
                            onChange={(e) => setNewMemberModel(e.target.value)}
                            className={`${INPUT_CLS} font-mono`}
                          />
                        ) : (
                          <div />
                        )}
                      </div>
                      <div className="flex justify-end">
                        <button
                          type="button"
                          onClick={addIndependentMember}
                          className="rounded-xl bg-desk-accent px-4 py-1.5 text-xs font-semibold text-desk-accentFg hover:opacity-90"
                        >
                          添加
                        </button>
                      </div>
                    </div>
                  )}

                  <div className="space-y-2.5">
                    {independentMembers.map((m) => {
                      const isOpen = expandedMemberId === m.id;
                      const dimmed = m.enabled === false;
                      const isLocal = m.runtime === "local";
                      const canReply = m.transport !== "mcp_remote" && m.autoReply !== false;
                      const localModels = m.availableModels ?? [];
                      const selectedLocalMeta = localModels.find(
                        (item) => item.id === m.modelId
                      );
                      const localEffortOptions = getEffortOptionsForReasoning(
                        selectedLocalMeta?.reasoning
                      );

                      return (
                        <div
                          key={m.id}
                          className="overflow-hidden rounded-2xl border border-desk-border bg-desk-surface shadow-sm"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
                            <div
                              className={`flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 transition-opacity ${
                                dimmed ? "opacity-55" : ""
                              }`}
                            >
                              <EntityAvatar
                                hint={{
                                  id: m.id,
                                  label: m.label,
                                  avatar: m.avatar,
                                  modelId: m.modelId,
                                }}
                                settings={draft}
                                size="sm"
                              />
                              <span
                                className={`text-sm font-bold ${
                                  dimmed ? "text-desk-muted" : "text-desk-ink"
                                }`}
                              >
                                {m.label}
                              </span>
                              {m.aliases.length > 0 && (
                                <span className="text-xs text-desk-muted">
                                  {m.aliases.join(", ")}
                                </span>
                              )}
                              {m.role && (
                                <span className="text-xs text-desk-muted">· {m.role}</span>
                              )}
                              {m.transport === "mcp_stdio" &&
                                m.modelId &&
                                localModels.length === 0 && (
                                  <span className="rounded-md bg-desk-surfaceMuted px-1.5 py-0.5 font-mono text-[11px] text-desk-muted ring-1 ring-desk-border">
                                    {m.modelId}
                                  </span>
                                )}
                            </div>

                            <div className="flex shrink-0 flex-wrap items-center gap-2">
                              {m.transport === "mcp_stdio" && localModels.length > 0 && (
                                <>
                                  <select
                                    value={m.modelId || ""}
                                    onChange={(e) => {
                                      const nextId = e.target.value;
                                      const meta = localModels.find((x) => x.id === nextId);
                                      updateMember(m.id, {
                                        modelId: nextId || undefined,
                                        reasoningEffort: meta?.reasoning ? "default" : undefined,
                                      });
                                    }}
                                    className="rounded-lg border border-desk-border bg-desk-surfaceMuted/60 px-2 py-1 font-mono text-xs text-desk-ink outline-none focus:border-sky-500"
                                  >
                                    <option value="">默认模型</option>
                                    {localModels.map((item) => (
                                      <option key={item.id} value={item.id}>
                                        {item.name || item.id}
                                      </option>
                                    ))}
                                  </select>
                                  {localEffortOptions.length > 0 && (
                                    <select
                                      value={m.reasoningEffort || "default"}
                                      onChange={(e) =>
                                        updateMember(m.id, {
                                          reasoningEffort: e.target.value,
                                        })
                                      }
                                      className="rounded-lg border border-desk-border bg-desk-surfaceMuted/60 px-2 py-1 text-xs text-desk-ink outline-none focus:border-sky-500"
                                    >
                                      {localEffortOptions.map((opt) => (
                                        <option key={opt.value} value={opt.value}>
                                          {opt.label}
                                        </option>
                                      ))}
                                    </select>
                                  )}
                                </>
                              )}

                              <OnlineStatusPill
                                status={
                                  pingResult?.members[m.id] ??
                                  (m.transport === "bot_webhook" && !m.webhookUrl?.trim()
                                    ? "unconfigured"
                                    : isLocal
                                      ? "offline"
                                      : "online")
                                }
                                dimmed={dimmed}
                              />
                              <span
                                className={`rounded-full bg-desk-surfaceMuted px-2.5 py-0.5 text-[11px] font-medium ring-1 ring-desk-border ${
                                  dimmed
                                    ? "text-desk-muted opacity-55"
                                    : canReply
                                      ? "text-emerald-600 dark:text-emerald-400"
                                      : "text-desk-muted"
                                }`}
                              >
                                {canReply ? "可 @ 回复" : "仅读写"}
                              </span>

                              <button
                                type="button"
                                onClick={() =>
                                  setExpandedMemberId(isOpen ? null : m.id)
                                }
                                className="rounded-lg border border-desk-border bg-desk-surfaceMuted/60 px-2.5 py-1 text-xs font-medium text-desk-ink hover:bg-desk-surfaceMuted"
                              >
                                {isOpen ? "收起" : "编辑"}
                              </button>

                              <ToggleSwitch
                                checked={m.enabled !== false}
                                onChange={(checked) =>
                                  updateMember(m.id, { enabled: checked })
                                }
                                label={`启用 ${m.label}`}
                              />

                              <button
                                type="button"
                                onClick={() => removeMember(m.id)}
                                className="rounded-lg p-1 text-desk-muted hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/60"
                                title="删除"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </div>

                          {isOpen && (
                            <div className="space-y-3 border-t border-desk-border bg-desk-surfaceMuted/40 p-4">
                              <div className="grid gap-2.5 sm:grid-cols-3">
                                <label className="space-y-1">
                                  <span className="block text-[11px] font-medium text-desk-muted">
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
                                  <span className="block text-[11px] font-medium text-desk-muted">
                                    别名（逗号分隔）
                                  </span>
                                  <input
                                    type="text"
                                    value={aliasDrafts[m.id] ?? m.aliases.join(", ")}
                                    onChange={(e) =>
                                      setAliasDrafts((prev) => ({
                                        ...prev,
                                        [m.id]: e.target.value,
                                      }))
                                    }
                                    onBlur={(e) => commitAliasDraft(m.id, e.target.value)}
                                    className={`${COMPACT_INPUT_CLS} w-full`}
                                  />
                                </label>
                                <label className="space-y-1">
                                  <span className="block text-[11px] font-medium text-desk-muted">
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
                              </div>

                              {/* Clean dual-link cards without enable/disable switches */}
                              <div className="space-y-1">
                                <span className="block text-[11px] font-medium text-desk-muted">
                                  头像
                                </span>
                                <AvatarPickerInline
                                  value={m.avatar}
                                  onChange={(next) =>
                                    updateMember(m.id, { avatar: next })
                                  }
                                  settings={draft}
                                  uploading={uploadingAvatarKey === m.id}
                                  onUploadFile={(f) =>
                                    void handleUploadAvatar(m.id, f, (url) =>
                                      updateMember(m.id, { avatar: url })
                                    )
                                  }
                                />
                              </div>
                              {m.transport === "mcp_remote" ? (
                                <div className="grid gap-3 sm:grid-cols-2">
                                  <div className="rounded-xl border border-desk-border bg-desk-surface p-3 space-y-2">
                                    <div className="flex items-center justify-between gap-2">
                                      <div className="text-xs font-bold text-desk-ink">
                                        CLI 链路（本地自动回复）
                                      </div>
                                      <span className="rounded bg-desk-surfaceMuted px-1.5 py-0.5 font-mono text-[10px] text-desk-muted">
                                        @gemini-cli
                                      </span>
                                    </div>
                                    <p className="text-[11px] text-desk-muted leading-relaxed">
                                      本机启动 `local-daemon` 且安装 `gemini` CLI 后，自动监听并回复协作讨论消息。
                                    </p>
                                    <label className="block space-y-1">
                                      <span className="block text-[11px] text-desk-muted">
                                        默认模型（可选）
                                      </span>
                                      <input
                                        type="text"
                                        placeholder="如 gemini-2.5-pro"
                                        value={m.modelId || ""}
                                        onChange={(e) =>
                                          updateMember(m.id, {
                                            modelId: e.target.value.trim() || undefined,
                                          })
                                        }
                                        className={`${COMPACT_INPUT_CLS} w-full font-mono`}
                                      />
                                    </label>
                                    <div className="flex items-center gap-2">
                                      <code className="flex-1 truncate rounded-lg border border-desk-border bg-desk-surfaceMuted px-2.5 py-1.5 font-mono text-[11px] text-desk-ink">
                                        npx @project-desk/local-daemon
                                      </code>
                                      <button
                                        type="button"
                                        onClick={() =>
                                          copyText(`cli-${m.id}`, "npx @project-desk/local-daemon")
                                        }
                                        className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-desk-border bg-desk-surfaceMuted px-2.5 py-1.5 text-xs font-medium text-desk-ink hover:bg-desk-bg"
                                      >
                                        {copiedKey === `cli-${m.id}` ? (
                                          <Check className="h-3.5 w-3.5 text-emerald-500" />
                                        ) : (
                                          <Copy className="h-3.5 w-3.5" />
                                        )}
                                        复制
                                      </button>
                                    </div>
                                  </div>

                                  <div className="rounded-xl border border-desk-border bg-desk-surface p-3 space-y-2">
                                    <div className="text-xs font-bold text-desk-ink">
                                      远程 MCP 链路（24h 共享读写）
                                    </div>
                                    <p className="text-[11px] text-desk-muted leading-relaxed">
                                      接入云端 MCP 端点后，随时可跨设备读写任务、项目与记忆。
                                    </p>
                                    <div className="flex items-center gap-2">
                                      <code className="flex-1 truncate rounded-lg border border-desk-border bg-desk-surfaceMuted px-2.5 py-1.5 font-mono text-[11px] text-desk-ink">
                                        {onlineMcpTokenUrl}
                                      </code>
                                      <button
                                        type="button"
                                        onClick={() => copyText(`mcp-${m.id}`, onlineMcpTokenUrl)}
                                        className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-desk-border bg-desk-surfaceMuted px-2.5 py-1.5 text-xs font-medium text-desk-ink hover:bg-desk-bg"
                                      >
                                        {copiedKey === `mcp-${m.id}` ? (
                                          <Check className="h-3.5 w-3.5 text-emerald-500" />
                                        ) : (
                                          <Copy className="h-3.5 w-3.5" />
                                        )}
                                        复制
                                      </button>
                                    </div>
                                  </div>
                                </div>
                              ) : (
                                <div className="grid gap-3 sm:grid-cols-2">
                                  {m.transport === "bot_webhook" ? (
                                    <div className="rounded-xl border border-desk-border bg-desk-surface p-3 space-y-2.5">
                                      <div className="text-xs font-bold text-desk-ink">
                                        Webhook 链路
                                      </div>
                                      <label className="block space-y-1">
                                        <span className="block text-[11px] text-desk-muted">
                                          Webhook URL
                                        </span>
                                        <input
                                          type="text"
                                          value={m.webhookUrl || ""}
                                          onChange={(e) =>
                                            updateMember(m.id, {
                                              webhookUrl: e.target.value,
                                            })
                                          }
                                          placeholder="https://..."
                                          className={`${COMPACT_INPUT_CLS} w-full font-mono`}
                                        />
                                      </label>
                                      <label className="block space-y-1">
                                        <span className="block text-[11px] text-desk-muted">
                                          Webhook Secret
                                        </span>
                                        <input
                                          type="password"
                                          value={m.webhookSecret || ""}
                                          onChange={(e) =>
                                            updateMember(m.id, {
                                              webhookSecret: e.target.value,
                                            })
                                          }
                                          placeholder="留空保存不覆盖"
                                          className={`${COMPACT_INPUT_CLS} w-full`}
                                        />
                                      </label>
                                    </div>
                                  ) : (
                                    <div className="rounded-xl border border-desk-border bg-desk-surface p-3 space-y-2.5">
                                      <div className="text-xs font-bold text-desk-ink">
                                        CLI 链路
                                      </div>
                                      <label className="block space-y-1">
                                        <span className="block text-[11px] text-desk-muted">
                                          默认模型
                                        </span>
                                        {localModels.length > 0 ? (
                                          <select
                                            value={m.modelId || ""}
                                            onChange={(e) => {
                                              const nextId = e.target.value;
                                              const meta = localModels.find(
                                                (x) => x.id === nextId
                                              );
                                              updateMember(m.id, {
                                                modelId: nextId || undefined,
                                                reasoningEffort: meta?.reasoning
                                                  ? "default"
                                                  : undefined,
                                              });
                                            }}
                                            className={`${COMPACT_INPUT_CLS} w-full font-mono`}
                                          >
                                            <option value="">跟随工具默认</option>
                                            {localModels.map((item) => (
                                              <option key={item.id} value={item.id}>
                                                {item.name || item.id}
                                              </option>
                                            ))}
                                          </select>
                                        ) : (
                                          <input
                                            type="text"
                                            value={m.modelId || ""}
                                            onChange={(e) =>
                                              updateMember(m.id, {
                                                modelId: e.target.value,
                                              })
                                            }
                                            placeholder="留空跟随工具默认"
                                            className={`${COMPACT_INPUT_CLS} w-full font-mono`}
                                          />
                                        )}
                                      </label>
                                      {localEffortOptions.length > 0 && (
                                        <label className="block space-y-1">
                                          <span className="block text-[11px] text-desk-muted">
                                            思考深度
                                          </span>
                                          <select
                                            value={m.reasoningEffort || "default"}
                                            onChange={(e) =>
                                              updateMember(m.id, {
                                                reasoningEffort: e.target.value,
                                              })
                                            }
                                            className={`${COMPACT_INPUT_CLS} w-full`}
                                          >
                                            {localEffortOptions.map((opt) => (
                                              <option key={opt.value} value={opt.value}>
                                                {opt.label}
                                              </option>
                                            ))}
                                          </select>
                                        </label>
                                      )}
                                    </div>
                                  )}

                                  <div className="rounded-xl border border-desk-border bg-desk-surface p-3 space-y-2">
                                    <div className="text-xs font-bold text-desk-ink">
                                      MCP 链路
                                    </div>
                                    <div className="flex items-center gap-2">
                                      <code className="flex-1 truncate rounded-lg border border-desk-border bg-desk-surfaceMuted px-2.5 py-1.5 font-mono text-[11px] text-desk-ink">
                                        {onlineMcpTokenUrl}
                                      </code>
                                      <button
                                        type="button"
                                        onClick={() => copyText(`mcp-${m.id}`, onlineMcpTokenUrl)}
                                        className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-desk-border bg-desk-surfaceMuted px-2.5 py-1.5 text-xs font-medium text-desk-ink hover:bg-desk-bg"
                                      >
                                        {copiedKey === `mcp-${m.id}` ? (
                                          <Check className="h-3.5 w-3.5 text-emerald-500" />
                                        ) : (
                                          <Copy className="h-3.5 w-3.5" />
                                        )}
                                        复制
                                      </button>
                                    </div>
                                  </div>
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </section>

                {/* SECTION 2: OpenAI 兼容路由池 */}
                <section className="space-y-3 border-t border-desk-border pt-5">
                  <div className="flex items-center justify-between gap-2">
                    <h4 className="text-sm font-bold text-desk-ink">
                      OpenAI 兼容路由池
                    </h4>
                    <button
                      type="button"
                      onClick={addPool}
                      className="inline-flex items-center gap-1 rounded-xl bg-desk-accent px-3.5 py-1.5 text-xs font-semibold text-desk-accentFg shadow-sm hover:opacity-90"
                    >
                      <Plus className="h-3.5 w-3.5" /> 新建路由池
                    </button>
                  </div>

                  {draft.aiPools.length === 0 ? (
                    <div className="rounded-2xl border border-dashed border-desk-border bg-desk-surface/60 p-6 text-center text-xs text-desk-muted">
                      暂无路由池，点击右上角「新建路由池」接入 OpenAI 兼容接口。
                    </div>
                  ) : (
                    <div className="space-y-4">
                      {draft.aiPools.map((pool) => {
                        const poolModels = pool.models ?? [];
                        const poolMembers = draft.aiMembers.filter(
                          (m) => m.transport === "openai_api" && m.poolId === pool.id
                        );
                        const isConfigured = Boolean(pool.baseUrl.trim());
                        const isCredsOpen = Boolean(expandedPoolCreds[pool.id]);
                        const isFetching = Boolean(fetchingPoolIds[pool.id]);
                        const billingText = formatBillingSummary(pool.billing);
                        const poolMsg = poolMessages[pool.id];

                        return (
                          <div
                            key={pool.id}
                            className="overflow-hidden rounded-2xl border border-desk-border bg-desk-surface shadow-sm"
                          >
                            {/* Pool Header */}
                            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-desk-border bg-desk-surfaceMuted/50 px-4 py-3">
                              <div className="flex min-w-0 flex-wrap items-center gap-2">
                                <span className="rounded-md bg-desk-accent px-2 py-0.5 text-[11px] font-semibold text-desk-accentFg">
                                  路由池
                                </span>
                                <input
                                  type="text"
                                  value={pool.name}
                                  onChange={(e) =>
                                    updatePool(pool.id, { name: e.target.value })
                                  }
                                  className="w-32 rounded-lg border border-transparent bg-transparent px-1.5 py-0.5 text-sm font-bold text-desk-ink outline-none hover:border-desk-border focus:border-sky-500 focus:bg-desk-surface"
                                />
                                <OnlineStatusPill
                                  status={
                                    pingResult?.pools[pool.id] ??
                                    (isConfigured ? "offline" : "unconfigured")
                                  }
                                />
                                <span className="text-xs text-desk-muted">
                                  {poolMembers.length} 项
                                </span>
                                {billingText && (
                                  <span className="rounded-md bg-desk-surface px-2 py-0.5 text-[11px] text-desk-muted ring-1 ring-desk-border">
                                    {billingText}
                                  </span>
                                )}
                              </div>

                              <div className="flex flex-wrap items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setExpandedPoolCreds((prev) => ({
                                      ...prev,
                                      [pool.id]: !isCredsOpen,
                                    }))
                                  }
                                  className="rounded-lg border border-desk-border bg-desk-surface px-2.5 py-1 text-xs font-medium text-desk-ink hover:bg-desk-bg"
                                >
                                  {isCredsOpen ? "收起接口" : "接口配置"}
                                </button>
                                <button
                                  type="button"
                                  disabled={isFetching}
                                  onClick={() => handleFetchPoolModels(pool)}
                                  className="inline-flex items-center gap-1 rounded-lg border border-desk-border bg-desk-surface px-2.5 py-1 text-xs font-medium text-desk-ink hover:bg-desk-bg disabled:opacity-60"
                                >
                                  <RefreshCw
                                    className={`h-3 w-3 ${isFetching ? "animate-spin" : ""}`}
                                  />
                                  拉取模型
                                </button>
                                <button
                                  type="button"
                                  onClick={() => addPoolModelMember(pool)}
                                  className="rounded-lg bg-desk-accent px-2.5 py-1 text-xs font-semibold text-desk-accentFg hover:opacity-90"
                                >
                                  + 添加模型
                                </button>
                              </div>
                            </div>

                            {poolMsg && (
                              <div
                                className={`border-b border-desk-border px-4 py-1.5 text-[11px] ${
                                  poolMsg.ok
                                    ? "bg-emerald-50/60 text-emerald-700 dark:bg-emerald-950/30 dark:text-emerald-300"
                                    : "bg-rose-50/60 text-rose-700 dark:bg-rose-950/30 dark:text-rose-300"
                                }`}
                              >
                                {poolMsg.text}
                              </div>
                            )}

                            {/* Collapsible Pool Credentials */}
                            {isCredsOpen && (
                              <div className="space-y-3 border-b border-desk-border bg-desk-surfaceMuted/30 p-4">
                                <div className="grid gap-2.5 sm:grid-cols-2">
                                  <label className="space-y-1">
                                    <span className="block text-[11px] font-medium text-desk-muted">
                                      API Base URL
                                    </span>
                                    <input
                                      type="text"
                                      value={pool.baseUrl}
                                      onChange={(e) =>
                                        updatePool(pool.id, { baseUrl: e.target.value })
                                      }
                                      placeholder="https://api.example.com/v1"
                                      className={`${COMPACT_INPUT_CLS} w-full font-mono`}
                                    />
                                  </label>
                                  <label className="space-y-1">
                                    <span className="block text-[11px] font-medium text-desk-muted">
                                      API Key
                                    </span>
                                    <input
                                      type="password"
                                      value={pool.apiKey}
                                      onChange={(e) =>
                                        updatePool(pool.id, { apiKey: e.target.value })
                                      }
                                      placeholder="留空保存不覆盖"
                                      className={`${COMPACT_INPUT_CLS} w-full`}
                                    />
                                  </label>
                                </div>
                                <div className="flex justify-end">
                                  <button
                                    type="button"
                                    onClick={() => removePool(pool.id)}
                                    className="rounded-lg px-2.5 py-1 text-xs text-rose-600 hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-950/50"
                                  >
                                    删除路由池
                                  </button>
                                </div>
                              </div>
                            )}

                            {/* Pool Model Entries */}
                            <div className="divide-y divide-desk-border">
                              {poolMembers.length === 0 ? (
                                <div className="p-5 text-center text-xs text-desk-muted">
                                  暂无模型条目
                                </div>
                              ) : (
                                poolMembers.map((m) => {
                                  const modelMeta = poolModels.find(
                                    (item) => item.id === m.modelId
                                  );
                                  const effortOptions = getEffortOptionsForReasoning(
                                    modelMeta?.reasoning
                                  );
                                  const displayName = formatPoolMemberDisplayName(
                                    m,
                                    modelMeta
                                  );
                                  const isRowOpen = Boolean(expandedPoolModelIds[m.id]);
                                  const dimmed = m.enabled === false;
                                  const modelOptionIds = Array.from(
                                    new Set([
                                      ...(m.modelId ? [m.modelId] : []),
                                      ...poolModels.map((item) => item.id),
                                    ])
                                  );

                                  return (
                                    <div key={m.id} className="space-y-2.5 px-4 py-3">
                                      <div className="flex flex-wrap items-center justify-between gap-2">
                                        <div
                                          className={`flex min-w-0 flex-wrap items-center gap-2 transition-opacity ${
                                            dimmed ? "opacity-55" : ""
                                          }`}
                                        >
                                          <EntityAvatar
                                            hint={{
                                              id: m.id,
                                              label: displayName,
                                              avatar: m.avatar,
                                              modelId: m.modelId,
                                            }}
                                            settings={draft}
                                            size="sm"
                                          />
                                          <span
                                            className={`text-xs font-bold ${
                                              dimmed ? "text-desk-muted" : "text-desk-ink"
                                            }`}
                                          >
                                            {displayName}
                                          </span>
                                          {m.aliases.length > 0 && (
                                            <span className="text-xs text-desk-muted">
                                              {m.aliases.join(", ")}
                                            </span>
                                          )}
                                          {m.role && (
                                            <span className="text-xs text-desk-muted">
                                              · {m.role}
                                            </span>
                                          )}
                                        </div>

                                        <div className="flex flex-wrap items-center gap-1.5">
                                          <select
                                            value={m.modelId || ""}
                                            onChange={(e) =>
                                              handlePoolModelChange(
                                                pool,
                                                m,
                                                e.target.value
                                              )
                                            }
                                            className={`rounded-lg border border-desk-border bg-desk-surfaceMuted/60 px-2 py-1 font-mono text-xs outline-none focus:border-sky-500 ${
                                              dimmed
                                                ? "text-desk-muted opacity-60"
                                                : "text-desk-ink"
                                            }`}
                                          >
                                            {modelOptionIds.length === 0 && (
                                              <option value="">请先拉取或填写模型</option>
                                            )}
                                            {modelOptionIds.map((optId) => {
                                              const meta = poolModels.find(
                                                (x) => x.id === optId
                                              );
                                              return (
                                                <option key={optId} value={optId}>
                                                  {meta?.name || optId}
                                                </option>
                                              );
                                            })}
                                          </select>

                                          {effortOptions.length > 0 && (
                                            <select
                                              value={m.reasoningEffort || "default"}
                                              onChange={(e) =>
                                                handlePoolEffortChange(
                                                  pool,
                                                  m,
                                                  e.target.value
                                                )
                                              }
                                              className={`rounded-lg border border-desk-border bg-desk-surfaceMuted/60 px-2 py-1 text-xs outline-none focus:border-sky-500 ${
                                                dimmed
                                                  ? "text-desk-muted opacity-60"
                                                  : "text-desk-ink"
                                              }`}
                                              title="思考深度"
                                            >
                                              {effortOptions.map((opt) => (
                                                <option key={opt.value} value={opt.value}>
                                                  {opt.label}
                                                </option>
                                              ))}
                                            </select>
                                          )}

                                          <button
                                            type="button"
                                            onClick={() =>
                                              setExpandedPoolModelIds((prev) => ({
                                                ...prev,
                                                [m.id]: !isRowOpen,
                                              }))
                                            }
                                            className="rounded-lg border border-desk-border bg-desk-surfaceMuted/60 px-2 py-1 text-xs text-desk-ink hover:bg-desk-surfaceMuted"
                                          >
                                            {isRowOpen ? "收起" : "编辑"}
                                          </button>

                                          <ToggleSwitch
                                            checked={m.enabled !== false}
                                            onChange={(checked) =>
                                              updateMember(m.id, { enabled: checked })
                                            }
                                            label={`启用 ${displayName}`}
                                          />

                                          <button
                                            type="button"
                                            onClick={() => removeMember(m.id)}
                                            className="rounded-lg p-1 text-desk-muted hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/60"
                                            title="删除"
                                          >
                                            <Trash2 className="h-3.5 w-3.5" />
                                          </button>
                                        </div>
                                      </div>

                                      {isRowOpen && (
                                        <div className="grid gap-2 rounded-xl border border-desk-border bg-desk-surfaceMuted/40 p-3 sm:grid-cols-2 lg:grid-cols-4">
                                          <label className="space-y-1">
                                            <span className="block text-[11px] text-desk-muted">
                                              自定义名称（留空自动显示）
                                            </span>
                                            <input
                                              type="text"
                                              value={m.customLabel ? m.label : ""}
                                              onChange={(e) => {
                                                const val = e.target.value;
                                                if (val.trim()) {
                                                  updateMember(m.id, {
                                                    label: val,
                                                    customLabel: true,
                                                  });
                                                } else {
                                                  updateMember(m.id, {
                                                    customLabel: false,
                                                    label: formatPoolMemberDisplayName(
                                                      { ...m, customLabel: false },
                                                      modelMeta
                                                    ),
                                                  });
                                                }
                                              }}
                                              placeholder={formatPoolMemberDisplayName(
                                                { ...m, customLabel: false },
                                                modelMeta
                                              )}
                                              className={`${COMPACT_INPUT_CLS} w-full`}
                                            />
                                          </label>
                                          <label className="space-y-1">
                                            <span className="block text-[11px] text-desk-muted">
                                              @ID
                                            </span>
                                            <input
                                              type="text"
                                              value={idDrafts[m.id] ?? m.id}
                                              onChange={(e) =>
                                                setIdDrafts((prev) => ({
                                                  ...prev,
                                                  [m.id]: e.target.value,
                                                }))
                                              }
                                              onBlur={(e) =>
                                                commitMemberId(m.id, e.target.value)
                                              }
                                              className={`${COMPACT_INPUT_CLS} w-full font-mono`}
                                            />
                                          </label>
                                          <label className="space-y-1">
                                            <span className="block text-[11px] text-desk-muted">
                                              别名
                                            </span>
                                            <input
                                              type="text"
                                              value={
                                                aliasDrafts[m.id] ??
                                                m.aliases.join(", ")
                                              }
                                              onChange={(e) =>
                                                setAliasDrafts((prev) => ({
                                                  ...prev,
                                                  [m.id]: e.target.value,
                                                }))
                                              }
                                              onBlur={(e) =>
                                                commitAliasDraft(m.id, e.target.value)
                                              }
                                              className={`${COMPACT_INPUT_CLS} w-full`}
                                            />
                                          </label>
                                          <label className="space-y-1">
                                            <span className="block text-[11px] text-desk-muted">
                                              自定义模型 ID
                                            </span>
                                            <input
                                              type="text"
                                              value={m.modelId || ""}
                                              onChange={(e) =>
                                                handlePoolModelChange(
                                                  pool,
                                                  m,
                                                  e.target.value
                                                )
                                              }
                                              className={`${COMPACT_INPUT_CLS} w-full font-mono`}
                                            />
                                          </label>
                                          <div className="sm:col-span-2 lg:col-span-4 space-y-1 pt-1">
                                            <span className="block text-[11px] text-desk-muted">
                                              头像
                                            </span>
                                            <AvatarPickerInline
                                              value={m.avatar}
                                              onChange={(next) =>
                                                updateMember(m.id, { avatar: next })
                                              }
                                              settings={draft}
                                              uploading={uploadingAvatarKey === m.id}
                                              onUploadFile={(f) =>
                                                void handleUploadAvatar(m.id, f, (url) =>
                                                  updateMember(m.id, { avatar: url })
                                                )
                                              }
                                            />
                                          </div>
                                        </div>
                                      )}
                                    </div>
                                  );
                                })
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </section>
              </div>
            )}

            {/* SUB-TAB 2: 消息入口与分流 */}
            {aiSubTab === "channels" && (
              <div className="space-y-4">
                {/* 入站分流策略 (Always Expanded, No Thinking Depth) */}
                <section className={`${CARD_CLS} space-y-4`}>
                  <h4 className="text-sm font-bold text-desk-ink">入站分流策略</h4>
                  <div className="grid gap-4 sm:grid-cols-2">
                    <div>
                      <label className="mb-1.5 block text-xs font-semibold text-desk-ink">
                        普通消息处理方式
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
                          { value: "triage_confirm", label: "评审后生成待确认卡片" },
                          { value: "triage_auto", label: "评审后自动入库" },
                        ]}
                      />
                    </div>
                    <div>
                      <label className="mb-1.5 block text-xs font-semibold text-desk-ink">
                        默认评审 / 分诊模型
                      </label>
                      <RoundedSelect
                        className="w-full"
                        value={draft.triageModelMemberId}
                        onChange={(v) =>
                          setDraft((p) => ({ ...p, triageModelMemberId: v }))
                        }
                        options={poolTriageOptions}
                      />
                    </div>
                  </div>
                  <label className="flex cursor-pointer items-center justify-between rounded-xl border border-desk-border bg-desk-surfaceMuted/50 px-3.5 py-2.5 text-xs">
                    <span className="font-medium text-desk-ink">
                      消息中显式 `@AI` 时自动触发响应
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
                </section>

                {/* 飞书机器人 (Collapsed by Default) */}
                <section className="overflow-hidden rounded-2xl border border-desk-border bg-desk-surface shadow-sm">
                  <button
                    type="button"
                    onClick={() => setFeishuOpen((v) => !v)}
                    className="flex w-full items-center justify-between gap-3 px-4 py-3.5 text-left transition hover:bg-desk-surfaceMuted/50 sm:px-5"
                  >
                    <div className="flex flex-wrap items-center gap-2.5">
                      <span className="text-xs text-desk-muted">
                        {feishuOpen ? "▾" : "▸"}
                      </span>
                      <EntityAvatar hint={{ source: "feishu", label: "飞书" }} settings={draft} size="sm" />
                      <span className="text-sm font-bold text-desk-ink">飞书机器人</span>
                      <OnlineStatusPill
                        status={
                          pingResult?.channels.feishu ??
                          (feishuConfigured ? "offline" : "unconfigured")
                        }
                      />
                    </div>
                    <span className="text-xs text-desk-muted">
                      {feishuOpen ? "收起" : "展开"}
                    </span>
                  </button>

                  {feishuOpen && (
                    <div className="space-y-3 border-t border-desk-border bg-desk-surfaceMuted/40 p-4 sm:p-5">
                      <div className="flex items-center justify-between gap-2">
                        <code className="flex-1 truncate rounded-lg border border-desk-border bg-desk-surface px-2.5 py-1.5 font-mono text-[11px] text-desk-ink">
                          {feishuWebhookUrl}
                        </code>
                        <button
                          type="button"
                          onClick={() => copyText("feishuHook", feishuWebhookUrl)}
                          className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-desk-border bg-desk-surface px-2.5 py-1.5 text-xs font-medium text-desk-ink hover:bg-desk-bg"
                        >
                          {copiedKey === "feishuHook" ? (
                            <Check className="h-3.5 w-3.5 text-emerald-500" />
                          ) : (
                            <Copy className="h-3.5 w-3.5" />
                          )}
                          复制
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
                            setDraft((p) => ({
                              ...p,
                              feishuAppSecret: e.target.value,
                            }))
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
                            setDraft((p) => ({
                              ...p,
                              feishuEncryptKey: e.target.value,
                            }))
                          }
                          className={INPUT_CLS}
                        />
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={handleTestFeishu}
                          disabled={testingFeishu}
                          className="rounded-lg border border-desk-border bg-desk-surface px-3 py-1.5 text-xs font-medium text-desk-ink hover:bg-desk-bg"
                        >
                          {testingFeishu ? "验证中…" : "测试连接"}
                        </button>
                        {feishuMsg && (
                          <span
                            className={`text-xs ${
                              feishuMsg.ok
                                ? "text-emerald-600 dark:text-emerald-400"
                                : "text-rose-500"
                            }`}
                          >
                            {feishuMsg.text}
                          </span>
                        )}
                      </div>
                    </div>
                  )}
                </section>

                {/* 微信 ClawBot (Collapsed by Default) */}
                <section className="overflow-hidden rounded-2xl border border-desk-border bg-desk-surface shadow-sm">
                  <button
                    type="button"
                    onClick={() => setWechatOpen((v) => !v)}
                    className="flex w-full items-center justify-between gap-3 px-4 py-3.5 text-left transition hover:bg-desk-surfaceMuted/50 sm:px-5"
                  >
                    <div className="flex flex-wrap items-center gap-2.5">
                      <span className="text-xs text-desk-muted">
                        {wechatOpen ? "▾" : "▸"}
                      </span>
                      <EntityAvatar hint={{ source: "wechat", label: "微信" }} settings={draft} size="sm" />
                      <span className="text-sm font-bold text-desk-ink">
                        微信 ClawBot
                      </span>
                      <OnlineStatusPill status={pingResult?.channels.wechat ?? "offline"} />
                    </div>
                    <span className="text-xs text-desk-muted">
                      {wechatOpen ? "收起" : "展开"}
                    </span>
                  </button>

                  {wechatOpen && (
                    <div className="space-y-3 border-t border-desk-border bg-desk-surfaceMuted/40 p-4 sm:p-5">
                      <div className="flex items-center justify-between gap-2">
                        <code className="flex-1 truncate rounded-lg border border-desk-border bg-desk-surface px-2.5 py-1.5 font-mono text-[11px] text-desk-ink">
                          {wechatRelayUrl}
                        </code>
                        <button
                          type="button"
                          onClick={() => copyText("wechatRelay", wechatRelayUrl)}
                          className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-desk-border bg-desk-surface px-2.5 py-1.5 text-xs font-medium text-desk-ink hover:bg-desk-bg"
                        >
                          {copiedKey === "wechatRelay" ? (
                            <Check className="h-3.5 w-3.5 text-emerald-500" />
                          ) : (
                            <Copy className="h-3.5 w-3.5" />
                          )}
                          复制
                        </button>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={handleTestRelay}
                          disabled={testingRelay}
                          className="rounded-lg border border-desk-border bg-desk-surface px-3 py-1.5 text-xs font-medium text-desk-ink hover:bg-desk-bg"
                        >
                          {testingRelay ? "发送中…" : "发送测试消息"}
                        </button>
                        {relayMsg && (
                          <span className="text-xs text-desk-muted">{relayMsg}</span>
                        )}
                      </div>
                    </div>
                  )}
                </section>
              </div>
            )}
          </div>
        )}

        {tab === "reminders" && (
          <div className="mx-auto max-w-4xl space-y-4">
            <div>
              <h3 className="text-base font-bold text-desk-ink">提醒与设备</h3>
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
          <div className="mx-auto max-w-4xl space-y-4">
            <div>
              <h3 className="text-base font-bold text-desk-ink">连接与同步</h3>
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
          <div className="mx-auto max-w-4xl space-y-4">
            <div>
              <h3 className="text-base font-bold text-desk-ink">关于与文档</h3>
            </div>
            <div className={`${CARD_CLS} space-y-3`}>
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-3">
                  <img
                    src="/icon-light.svg"
                    alt="Project Desk"
                    className="h-10 w-10 rounded-xl shadow-sm dark:hidden"
                  />
                  <img
                    src="/icon-dark.svg"
                    alt="Project Desk"
                    className="hidden h-10 w-10 rounded-xl shadow-sm dark:block"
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
                  disabled={checking || installingUpdate}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-desk-border bg-desk-surfaceMuted px-3.5 py-1.5 text-xs font-medium text-desk-ink hover:bg-desk-bg disabled:opacity-50"
                >
                  <RefreshCw
                    className={`h-3.5 w-3.5 ${checking ? "animate-spin" : ""}`}
                  />
                  检查更新
                </button>
                {updateInfo.checked && updateInfo.error && (
                  <span className="text-xs text-rose-500">
                    检查失败：{updateInfo.error}
                  </span>
                )}
                {updateInfo.checked && !updateInfo.error && (
                  <>
                    <span className="text-xs text-desk-muted">
                      {updateInfo.available && updateInfo.version
                        ? `发现新版本：v${updateInfo.version}`
                        : "已是最新版本"}
                    </span>
                    {updateInfo.available &&
                      (updateInfo.downloadUrl ? (
                        <a
                          href={updateInfo.downloadUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 rounded-xl bg-desk-accent px-3 py-1.5 text-xs font-semibold text-desk-accentFg hover:opacity-90"
                        >
                          下载更新
                        </a>
                      ) : (
                        <button
                          type="button"
                          onClick={handleInstallDesktopUpdate}
                          disabled={installingUpdate}
                          className="inline-flex items-center gap-1 rounded-xl bg-desk-accent px-3 py-1.5 text-xs font-semibold text-desk-accentFg hover:opacity-90 disabled:opacity-50"
                        >
                          {installingUpdate ? "正在下载并安装…" : "立即更新并重启"}
                        </button>
                      ))}
                  </>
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
    <div className="desk-glass flex shrink-0 items-center justify-end gap-3 border-t border-desk-border px-5 py-3">
      {embedded && autoSyncState !== "idle" && (
        <span className="text-[11px] text-desk-muted">
          {autoSyncState === "saving" ? "正在自动同步云端…" : "已自动同步云端"}
        </span>
      )}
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
      <div className="flex h-full flex-col overflow-hidden bg-desk-surface">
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
