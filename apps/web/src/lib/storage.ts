import type { ActorProfile, AppSettings, SnapshotResponse } from "./types";

const DEFAULT_ACTOR_PROFILES: ActorProfile[] = [
  { id: "antigravity", label: "Antigravity", aliases: ["ag"] },
  { id: "gemini", label: "Gemini", aliases: [] },
  { id: "codex", label: "Codex", aliases: ["chatgpt", "gpt"] },
  { id: "deepseek", label: "DeepSeek", aliases: ["ds"] },
  { id: "human", label: "我自己", aliases: [] },
];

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
  return {
    theme: settings.theme,
    density: settings.density,
    defaultView: settings.defaultView,
    weekStartsOn: settings.weekStartsOn,
    timeZone: settings.timeZone,
    showHolidays: settings.showHolidays,
    defaultLeaveNote: settings.defaultLeaveNote,
    actorProfiles: settings.actorProfiles,
    aiActors: settings.actorProfiles.map((p) => p.id),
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
  const profiles =
    Array.isArray(cloud.actorProfiles) && cloud.actorProfiles.length > 0
      ? cloud.actorProfiles
      : local.actorProfiles;
  return {
    ...local,
    theme: cloud.theme ?? local.theme,
    density: cloud.density ?? local.density,
    defaultView: cloud.defaultView ?? local.defaultView,
    weekStartsOn:
      cloud.weekStartsOn === 0 || cloud.weekStartsOn === 1
        ? cloud.weekStartsOn
        : local.weekStartsOn,
    timeZone: cloud.timeZone || local.timeZone,
    showHolidays:
      typeof cloud.showHolidays === "boolean" ? cloud.showHolidays : local.showHolidays,
    defaultLeaveNote:
      typeof cloud.defaultLeaveNote === "string"
        ? cloud.defaultLeaveNote
        : local.defaultLeaveNote,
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
    density: "comfortable",
    defaultView: "table",
    weekStartsOn: 1,
    timeZone: "Asia/Shanghai",
    showHolidays: true,
    defaultLeaveNote: "请假",
    deviceId: makeDeviceId(),
    deviceName: detectDefaultDeviceName(),
    routingMode: "active_device",
    isPrimary: false,
    quietHoursEnabled: false,
    quietHoursStart: "23:00",
    quietHoursEnd: "08:00",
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
    const profiles =
      Array.isArray(parsed.actorProfiles) && parsed.actorProfiles.length > 0
        ? parsed.actorProfiles
        : defaults.actorProfiles;
    return {
      ...defaults,
      ...parsed,
      apiUrl: parsed.apiUrl || defaults.apiUrl,
      deviceId: parsed.deviceId || defaults.deviceId,
      weekStartsOn: parsed.weekStartsOn === 0 ? 0 : 1,
      timeZone: parsed.timeZone || "Asia/Shanghai",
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
