import type { ActorProfile, AiMemberProfile, AiRouterPool, AppSettings, SnapshotResponse } from "./types";

export const DEFAULT_AI_MEMBERS: AiMemberProfile[] = [
  {
    id: "antigravity",
    label: "Antigravity",
    role: "全能执行",
    aliases: ["anti", "ag"],
    enabled: true,
    runtime: "local",
    transport: "mcp_stdio",
    autoReply: true,
  },
  {
    id: "codex",
    label: "Codex",
    role: "专项开发",
    aliases: ["chatgpt", "gpt"],
    enabled: true,
    runtime: "local",
    transport: "mcp_stdio",
    autoReply: true,
  },
  {
    id: "devin",
    label: "Claude",
    role: "架构审校",
    aliases: ["devin", "chief", "chief-of-staff"],
    enabled: true,
    runtime: "cloud",
    transport: "bot_webhook",
    autoReply: true,
    webhookUrl: "",
    webhookSecret: "",
  },
  {
    id: "gemini",
    label: "Gemini",
    role: "云端分析",
    aliases: [],
    enabled: true,
    runtime: "cloud",
    transport: "mcp_remote",
    autoReply: false,
  },
];

const DEFAULT_ACTOR_PROFILES: ActorProfile[] = [
  { id: "antigravity", label: "Antigravity", aliases: ["anti", "ag"] },
  { id: "gemini", label: "Gemini", aliases: [] },
  { id: "codex", label: "Codex", aliases: ["chatgpt", "gpt"] },
  { id: "devin", label: "Claude", aliases: ["devin", "chief", "chief-of-staff"] },
  { id: "deepseek", label: "DeepSeek", aliases: ["ds"] },
  { id: "human", label: "我自己", aliases: [] },
];

export function migrateAiPools(
  members: AiMemberProfile[],
  pools: AiRouterPool[] | undefined,
  legacyEndpoint: string,
  legacyApiKey: string
): { aiPools: AiRouterPool[]; aiMembers: AiMemberProfile[] } {
  const cleanEndpoint = (legacyEndpoint || "").trim();
  const cleanApiKey = (legacyApiKey || "").trim();
  const hasOpenAiMembers = members.some((m) => m.transport === "openai_api");

  if (Array.isArray(pools) && pools.length > 0) {
    const firstPoolId = pools[0].id;
    return {
      aiPools: pools,
      aiMembers: members.map((m) =>
        m.transport === "openai_api" && !m.poolId ? { ...m, poolId: firstPoolId } : m
      ),
    };
  }

  if (cleanEndpoint || hasOpenAiMembers) {
    const defaultPoolId = "pool-default";
    const defaultPool: AiRouterPool = {
      id: defaultPoolId,
      name: "默认路由池",
      baseUrl: cleanEndpoint,
      apiKey: cleanApiKey,
      models: [],
      billing: null,
    };
    return {
      aiPools: [defaultPool],
      aiMembers: members.map((m) =>
        m.transport === "openai_api" && !m.poolId ? { ...m, poolId: defaultPoolId } : m
      ),
    };
  }

  return { aiPools: [], aiMembers: members };
}

export function deriveAiMembersFromLegacy(
  legacyProfiles: readonly ActorProfile[] | undefined
): AiMemberProfile[] {
  const byId = new Map<string, AiMemberProfile>();
  for (const def of DEFAULT_AI_MEMBERS) {
    byId.set(def.id, { ...def, aliases: [...def.aliases] });
  }
  if (Array.isArray(legacyProfiles)) {
    for (const p of legacyProfiles) {
      const id = p.id.trim().toLowerCase();
      if (!id || id === "human") continue;
      if (byId.has(id)) {
        const existing = byId.get(id)!;
        existing.label = p.label || existing.label;
        existing.aliases = Array.from(new Set([...existing.aliases, ...(p.aliases ?? [])]));
      } else {
        byId.set(id, {
          id,
          label: p.label || id,
          role: "协作助手",
          aliases: p.aliases ?? [],
          enabled: true,
          runtime: id === "deepseek" ? "cloud" : "local",
          transport: id === "deepseek" ? "openai_api" : "mcp_stdio",
          autoReply: id === "deepseek",
        });
      }
    }
  }
  return Array.from(byId.values());
}

export function syncActorProfilesFromMembers(members: readonly AiMemberProfile[]): ActorProfile[] {
  const out: ActorProfile[] = members.map((m) => ({
    id: m.id,
    label: m.label,
    aliases: m.aliases,
  }));
  if (!out.some((p) => p.id === "human")) {
    out.push({ id: "human", label: "我自己", aliases: [] });
  }
  return out;
}

const SETTINGS_KEY = "project_desk_settings_v1";
const SNAPSHOT_CACHE_KEY = "project_desk_snapshot_cache_v1";

function detectDefaultDeviceName(): string {
  const ua = typeof navigator !== "undefined" ? navigator.userAgent : "";
  if (/iPad/i.test(ua)) return "iPad 浏览器";
  if (/iPhone/i.test(ua)) return "iPhone 浏览器";
  if (/Android/i.test(ua)) return "Android 设备";
  if (/Macintosh/i.test(ua)) return "Mac 桌面";
  if (/Windows/i.test(ua)) return "Windows 桌面";
  return "Web 客户端";
}

function makeDeviceId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `web-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function detectDefaultApiUrl(): string {
  if (typeof window !== "undefined" && window.location.hostname.endsWith(".pages.dev")) {
    return "https://project-desk-api.prodigitree.workers.dev";
  }
  return "";
}

export function pickCloudSettings(settings: AppSettings): Partial<AppSettings> {
  const syncedProfiles = syncActorProfilesFromMembers(settings.aiMembers);
  return {
    theme: settings.theme,
    density: settings.density,
    fontFamily: settings.fontFamily || "system",
    fontSize: settings.fontSize || "md",
    collabShowSender: settings.collabShowSender !== false,
    collabShowSource: settings.collabShowSource !== false,
    collabShowTime: settings.collabShowTime !== false,
    collabRecordViewer: settings.collabRecordViewer || "drawer",
    defaultView: settings.defaultView,
    weekStartsOn: settings.weekStartsOn,
    timeZone: settings.timeZone,
    showHolidays: settings.showHolidays,
    holidayCountry: settings.holidayCountry || "CN",
    followAdjustedWorkdays: settings.followAdjustedWorkdays !== false,
    defaultLeaveNote: settings.defaultLeaveNote,
    aiMembers: settings.aiMembers,
    aiPools: settings.aiPools,
    showUnconfiguredAi: settings.showUnconfiguredAi !== false,
    humanDisplayName: settings.humanDisplayName || "我自己",
    humanAvatar: settings.humanAvatar || "",
    triageModelMemberId: settings.triageModelMemberId,
    imIngestMode: settings.imIngestMode,
    imAutoDispatchMentions: settings.imAutoDispatchMentions,
    actorProfiles: syncedProfiles,
    aiActors: syncedProfiles.map((p) => p.id),
    quietHoursEnabled: settings.quietHoursEnabled,
    quietHoursStart: settings.quietHoursStart,
    quietHoursEnd: settings.quietHoursEnd,
    collabLlmEndpoint: settings.collabLlmEndpoint,
    collabLlmModel: settings.collabLlmModel,
    collabLlmApiKey: settings.collabLlmApiKey,
    devinApiKey: settings.devinApiKey,
    devinOrgId: settings.devinOrgId,
    devinMaxAcuLimit: settings.devinMaxAcuLimit,
    feishuAppId: settings.feishuAppId,
    feishuAppSecret: settings.feishuAppSecret,
    feishuVerificationToken: settings.feishuVerificationToken,
    feishuEncryptKey: settings.feishuEncryptKey,
    feishuDefaultGroup: settings.feishuDefaultGroup,
  };
}

export function mergeCloudSettings(
  local: AppSettings,
  cloud: Partial<AppSettings> | null | undefined
): AppSettings {
  if (!cloud || typeof cloud !== "object") return local;
  const rawMembers =
    Array.isArray(cloud.aiMembers) && cloud.aiMembers.length > 0
      ? cloud.aiMembers
      : Array.isArray(cloud.actorProfiles) && cloud.actorProfiles.length > 0
        ? deriveAiMembersFromLegacy(cloud.actorProfiles)
        : local.aiMembers;
  const resolvedEndpoint =
    typeof cloud.collabLlmEndpoint === "string"
      ? cloud.collabLlmEndpoint
      : local.collabLlmEndpoint;
  const resolvedApiKey =
    typeof cloud.collabLlmApiKey === "string"
      ? cloud.collabLlmApiKey
      : local.collabLlmApiKey;
  const incomingPools =
    Array.isArray(cloud.aiPools) && cloud.aiPools.length > 0
      ? cloud.aiPools
      : local.aiPools;
  const migrated = migrateAiPools(
    rawMembers,
    incomingPools,
    resolvedEndpoint,
    resolvedApiKey
  );
  const members = migrated.aiMembers;
  const pools = migrated.aiPools;
  const profiles =
    Array.isArray(cloud.actorProfiles) && cloud.actorProfiles.length > 0
      ? cloud.actorProfiles
      : syncActorProfilesFromMembers(members);
  return {
    ...local,
    theme: cloud.theme ?? local.theme,
    density: cloud.density ?? local.density,
    fontFamily: cloud.fontFamily ?? local.fontFamily,
    fontSize: cloud.fontSize ?? local.fontSize,
    collabShowSender:
      typeof cloud.collabShowSender === "boolean"
        ? cloud.collabShowSender
        : local.collabShowSender,
    collabShowSource:
      typeof cloud.collabShowSource === "boolean"
        ? cloud.collabShowSource
        : local.collabShowSource,
    collabShowTime:
      typeof cloud.collabShowTime === "boolean"
        ? cloud.collabShowTime
        : local.collabShowTime,
    collabRecordViewer:
      cloud.collabRecordViewer === "modal" || cloud.collabRecordViewer === "drawer"
        ? cloud.collabRecordViewer
        : local.collabRecordViewer,
    defaultView: cloud.defaultView ?? local.defaultView,
    weekStartsOn:
      cloud.weekStartsOn === 0 || cloud.weekStartsOn === 1
        ? cloud.weekStartsOn
        : local.weekStartsOn,
    timeZone: cloud.timeZone || local.timeZone,
    showHolidays:
      typeof cloud.showHolidays === "boolean" ? cloud.showHolidays : local.showHolidays,
    holidayCountry:
      typeof cloud.holidayCountry === "string" && cloud.holidayCountry.trim()
        ? cloud.holidayCountry.trim().toUpperCase()
        : local.holidayCountry,
    followAdjustedWorkdays:
      typeof cloud.followAdjustedWorkdays === "boolean"
        ? cloud.followAdjustedWorkdays
        : local.followAdjustedWorkdays,
    defaultLeaveNote:
      typeof cloud.defaultLeaveNote === "string"
        ? cloud.defaultLeaveNote
        : local.defaultLeaveNote,
    aiMembers: members,
    aiPools: pools,
    showUnconfiguredAi:
      typeof cloud.showUnconfiguredAi === "boolean"
        ? cloud.showUnconfiguredAi
        : local.showUnconfiguredAi,
    humanDisplayName:
      typeof cloud.humanDisplayName === "string"
        ? cloud.humanDisplayName
        : local.humanDisplayName,
    humanAvatar:
      typeof cloud.humanAvatar === "string"
        ? cloud.humanAvatar
        : local.humanAvatar,
    triageModelMemberId:
      typeof cloud.triageModelMemberId === "string"
        ? cloud.triageModelMemberId
        : local.triageModelMemberId,
    imIngestMode:
      cloud.imIngestMode === "chat_only" ||
      cloud.imIngestMode === "triage_confirm" ||
      cloud.imIngestMode === "triage_auto"
        ? cloud.imIngestMode
        : local.imIngestMode,
    imAutoDispatchMentions:
      typeof cloud.imAutoDispatchMentions === "boolean"
        ? cloud.imAutoDispatchMentions
        : local.imAutoDispatchMentions,
    actorProfiles: profiles,
    aiActors: profiles.map((p) => p.id),
    quietHoursEnabled:
      typeof cloud.quietHoursEnabled === "boolean"
        ? cloud.quietHoursEnabled
        : local.quietHoursEnabled,
    quietHoursStart: cloud.quietHoursStart || local.quietHoursStart,
    quietHoursEnd: cloud.quietHoursEnd || local.quietHoursEnd,
    collabLlmEndpoint:
      typeof cloud.collabLlmEndpoint === "string"
        ? cloud.collabLlmEndpoint
        : local.collabLlmEndpoint,
    collabLlmModel:
      typeof cloud.collabLlmModel === "string"
        ? cloud.collabLlmModel
        : local.collabLlmModel,
    collabLlmApiKey:
      typeof cloud.collabLlmApiKey === "string"
        ? cloud.collabLlmApiKey
        : local.collabLlmApiKey,
    devinApiKey:
      typeof cloud.devinApiKey === "string" ? cloud.devinApiKey : local.devinApiKey,
    devinOrgId:
      typeof cloud.devinOrgId === "string" ? cloud.devinOrgId : local.devinOrgId,
    devinMaxAcuLimit:
      typeof cloud.devinMaxAcuLimit === "string"
        ? cloud.devinMaxAcuLimit
        : local.devinMaxAcuLimit,
    feishuAppId:
      typeof cloud.feishuAppId === "string"
        ? cloud.feishuAppId
        : local.feishuAppId,
    feishuAppSecret:
      typeof cloud.feishuAppSecret === "string"
        ? cloud.feishuAppSecret
        : local.feishuAppSecret,
    feishuVerificationToken:
      typeof cloud.feishuVerificationToken === "string"
        ? cloud.feishuVerificationToken
        : local.feishuVerificationToken,
    feishuEncryptKey:
      typeof cloud.feishuEncryptKey === "string"
        ? cloud.feishuEncryptKey
        : local.feishuEncryptKey,
    feishuDefaultGroup:
      typeof cloud.feishuDefaultGroup === "string"
        ? cloud.feishuDefaultGroup
        : local.feishuDefaultGroup,
  };
}

export function loadSettings(): AppSettings {
  const defaults: AppSettings = {
    apiUrl: detectDefaultApiUrl(),
    apiToken: "",
    theme: "light",
    density: "normal",
    fontFamily: "system",
    fontSize: "md",
    collabShowSender: true,
    collabShowSource: true,
    collabShowTime: true,
    collabRecordViewer: "drawer",
    defaultView: "table",
    weekStartsOn: 1,
    timeZone: "Asia/Shanghai",
    showHolidays: true,
    holidayCountry: "CN",
    followAdjustedWorkdays: true,
    defaultLeaveNote: "请假",
    deviceId: makeDeviceId(),
    deviceName: detectDefaultDeviceName(),
    routingMode: "active_device",
    isPrimary: false,
    quietHoursEnabled: false,
    quietHoursStart: "23:00",
    quietHoursEnd: "08:00",
    aiMembers: DEFAULT_AI_MEMBERS,
    aiPools: [],
    showUnconfiguredAi: true,
    humanDisplayName: "我自己",
    humanAvatar: "",
    triageModelMemberId: "",
    imIngestMode: "triage_confirm",
    imAutoDispatchMentions: true,
    aiActors: DEFAULT_ACTOR_PROFILES.map((p) => p.id),
    actorProfiles: DEFAULT_ACTOR_PROFILES,
    collabLlmEndpoint: "",
    collabLlmApiKey: "",
    collabLlmModel: "",
    devinApiKey: "",
    devinOrgId: "",
    devinMaxAcuLimit: "",
    feishuAppId: "",
    feishuAppSecret: "",
    feishuVerificationToken: "",
    feishuEncryptKey: "",
    feishuDefaultGroup: "",
  };
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(defaults));
      return defaults;
    }
    const parsed = JSON.parse(raw) as Partial<AppSettings>;
    const rawMembers =
      Array.isArray(parsed.aiMembers) && parsed.aiMembers.length > 0
        ? parsed.aiMembers
        : deriveAiMembersFromLegacy(parsed.actorProfiles);
    const migrated = migrateAiPools(
      rawMembers,
      parsed.aiPools,
      parsed.collabLlmEndpoint || "",
      parsed.collabLlmApiKey || ""
    );
    const members = migrated.aiMembers;
    const pools = migrated.aiPools;
    const profiles =
      Array.isArray(parsed.actorProfiles) && parsed.actorProfiles.length > 0
        ? parsed.actorProfiles
        : syncActorProfilesFromMembers(members);
    return {
      ...defaults,
      ...parsed,
      apiUrl: parsed.apiUrl || defaults.apiUrl,
      deviceId: parsed.deviceId || defaults.deviceId,
      weekStartsOn: parsed.weekStartsOn === 0 ? 0 : 1,
      timeZone: parsed.timeZone || "Asia/Shanghai",
      holidayCountry:
        typeof parsed.holidayCountry === "string" && parsed.holidayCountry.trim()
          ? parsed.holidayCountry.trim().toUpperCase()
          : "CN",
      followAdjustedWorkdays:
        typeof parsed.followAdjustedWorkdays === "boolean"
          ? parsed.followAdjustedWorkdays
          : true,
      aiMembers: members,
      aiPools: pools,
      triageModelMemberId: parsed.triageModelMemberId || "",
      imIngestMode:
        parsed.imIngestMode === "chat_only" ||
        parsed.imIngestMode === "triage_confirm" ||
        parsed.imIngestMode === "triage_auto"
          ? parsed.imIngestMode
          : "triage_confirm",
      imAutoDispatchMentions:
        typeof parsed.imAutoDispatchMentions === "boolean"
          ? parsed.imAutoDispatchMentions
          : true,
      actorProfiles: profiles,
      aiActors: profiles.map((p) => p.id),
    };
  } catch {
    return defaults;
  }
}

export function saveSettings(settings: AppSettings): void {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // ignore quota errors
  }
}

export function loadCachedSnapshot(): SnapshotResponse | null {
  try {
    const raw = localStorage.getItem(SNAPSHOT_CACHE_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as SnapshotResponse;
  } catch {
    return null;
  }
}

export function saveCachedSnapshot(snapshot: SnapshotResponse): void {
  try {
    localStorage.setItem(SNAPSHOT_CACHE_KEY, JSON.stringify(snapshot));
  } catch {
    // ignore quota errors
  }
}

export function clearCachedSnapshot(): void {
  try {
    localStorage.removeItem(SNAPSHOT_CACHE_KEY);
  } catch {
    // ignore
  }
}
