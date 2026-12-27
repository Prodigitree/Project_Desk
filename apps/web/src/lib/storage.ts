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

export function loadSettings(): AppSettings {
  const defaults: AppSettings = {
    apiUrl: "",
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
