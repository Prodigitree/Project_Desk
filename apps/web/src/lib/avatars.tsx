import type { AppSettings } from "./types";

export type AvatarPresetKey =
  | "antigravity"
  | "openai"
  | "claude"
  | "devin"
  | "gemini"
  | "deepseek"
  | "qwen"
  | "kimi"
  | "glm"
  | "minimax"
  | "doubao"
  | "mistral"
  | "meta"
  | "grok"
  | "feishu"
  | "wechat"
  | "human";

export interface AvatarPresetMeta {
  key: AvatarPresetKey;
  label: string;
  bg: string;
  fg: string;
  svg: string;
}

export const AVATAR_PRESETS: Record<AvatarPresetKey, AvatarPresetMeta> = {
  antigravity: {
    key: "antigravity",
    label: "Antigravity",
    bg: "#0f172a",
    fg: "#38bdf8",
    svg: `<path d="M12 3l7.5 14h-4.1l-3.4-6.7L8.6 17H4.5L12 3z" fill="currentColor"/><circle cx="12" cy="18.5" r="2" fill="#818cf8"/>`,
  },
  openai: {
    key: "openai",
    label: "OpenAI / Codex",
    bg: "#10a37f",
    fg: "#ffffff",
    svg: `<path d="M12 4.5a3.5 3.5 0 0 1 3 1.7 3.5 3.5 0 0 1 3.7 4.7 3.5 3.5 0 0 1-1.6 4.8 3.5 3.5 0 0 1-5.1 2.7A3.5 3.5 0 0 1 7.2 16a3.5 3.5 0 0 1-1.4-4.9 3.5 3.5 0 0 1 2.2-5 3.5 3.5 0 0 1 4-1.6z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><circle cx="12" cy="12" r="2.2" fill="currentColor"/>`,
  },
  claude: {
    key: "claude",
    label: "Claude",
    bg: "#d97757",
    fg: "#ffffff",
    svg: `<path d="M12 4v16M4 12h16M6.3 6.3l11.4 11.4M17.7 6.3L6.3 17.7" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>`,
  },
  devin: {
    key: "devin",
    label: "Devin",
    bg: "#1e293b",
    fg: "#67e8f9",
    svg: `<path d="M8 5h4a7 7 0 0 1 0 14H8V5z" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linejoin="round"/><circle cx="11.5" cy="12" r="1.8" fill="currentColor"/>`,
  },
  gemini: {
    key: "gemini",
    label: "Gemini",
    bg: "#1d4ed8",
    fg: "#ffffff",
    svg: `<path d="M12 3.5c.8 4.4 4.1 7.7 8.5 8.5-4.4.8-7.7 4.1-8.5 8.5-.8-4.4-4.1-7.7-8.5-8.5 4.4-.8 7.7-4.1 8.5-8.5z" fill="currentColor"/>`,
  },
  deepseek: {
    key: "deepseek",
    label: "DeepSeek",
    bg: "#2563eb",
    fg: "#ffffff",
    svg: `<path d="M5.5 14.5c1.2-4.2 5-6.5 9.2-5.5 2 .5 3.4 1.8 4.1 3.3-1.6.1-2.8.8-3.5 1.8-2.2 3-7.2 3.6-9.8.4z" fill="currentColor"/><circle cx="14.2" cy="10.8" r="1.1" fill="#2563eb"/>`,
  },
  qwen: {
    key: "qwen",
    label: "Qwen",
    bg: "#6d28d9",
    fg: "#ffffff",
    svg: `<circle cx="12" cy="12" r="5.5" fill="none" stroke="currentColor" stroke-width="2.2"/><path d="M13.8 14.2l4 3.8" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>`,
  },
  kimi: {
    key: "kimi",
    label: "Kimi",
    bg: "#111827",
    fg: "#f8fafc",
    svg: `<path d="M15.5 5.2a7 7 0 1 0 3.3 12.1A5.8 5.8 0 0 1 15.5 5.2z" fill="currentColor"/>`,
  },
  glm: {
    key: "glm",
    label: "GLM",
    bg: "#3b82f6",
    fg: "#ffffff",
    svg: `<path d="M6.5 7.5h11l-11 9h11" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>`,
  },
  minimax: {
    key: "minimax",
    label: "MiniMax",
    bg: "#e11d48",
    fg: "#ffffff",
    svg: `<path d="M5 16V8l3.5 4L12 8l3.5 4L19 8v8" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"/>`,
  },
  doubao: {
    key: "doubao",
    label: "Doubao",
    bg: "#0284c7",
    fg: "#ffffff",
    svg: `<circle cx="12" cy="12" r="6.5" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="9.8" cy="11" r="1" fill="currentColor"/><circle cx="14.2" cy="11" r="1" fill="currentColor"/><path d="M9.5 14.2c1.2 1.1 3.8 1.1 5 0" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>`,
  },
  mistral: {
    key: "mistral",
    label: "Mistral",
    bg: "#f97316",
    fg: "#ffffff",
    svg: `<path d="M5.5 6.5h3v3h-3zM15.5 6.5h3v3h-3zM5.5 10.5h13v3h-13zM5.5 14.5h3v3h-3zM10.5 14.5h3v3h-3zM15.5 14.5h3v3h-3z" fill="currentColor"/>`,
  },
  meta: {
    key: "meta",
    label: "Meta / Llama",
    bg: "#0668e1",
    fg: "#ffffff",
    svg: `<path d="M6.2 15.5c-1.8-2.2-1.8-6 .2-7.6 2-1.6 4.1.6 5.6 3.5 1.5-2.9 3.6-5.1 5.6-3.5 2 1.6 2 5.4.2 7.6-1.8 2.1-3.9.2-5.8-3.1-1.9 3.3-4 5.2-5.8 3.1z" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round"/>`,
  },
  grok: {
    key: "grok",
    label: "Grok",
    bg: "#09090b",
    fg: "#ffffff",
    svg: `<path d="M18.5 5.5l-13 13M8 6.5a6.5 6.5 0 1 1 8.5 9.8" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>`,
  },
  feishu: {
    key: "feishu",
    label: "飞书",
    bg: "#1456f0",
    fg: "#ffffff",
    svg: `<path d="M5.5 11.5L13 6l5.5 3-3.5 3.5 3 4.5-6.5-2-6 1.5 2.5-3.2z" fill="currentColor"/>`,
  },
  wechat: {
    key: "wechat",
    label: "微信",
    bg: "#07c160",
    fg: "#ffffff",
    svg: `<path d="M9.5 6.5c-3.1 0-5.5 2-5.5 4.5 0 1.3.7 2.5 1.9 3.3L5.2 16.5l2.4-1.2c.6.2 1.2.2 1.9.2 3.1 0 5.5-2 5.5-4.5S12.6 6.5 9.5 6.5z" fill="currentColor"/><path d="M15.8 11c-2.2 0-4 1.4-4 3.2 0 1.8 1.8 3.2 4 3.2.5 0 1-.1 1.4-.2l1.8.9-.5-1.6c.8-.6 1.3-1.4 1.3-2.3 0-1.8-1.8-3.2-4-3.2z" fill="#d1fae5"/>`,
  },
  human: {
    key: "human",
    label: "本人",
    bg: "#334155",
    fg: "#f8fafc",
    svg: `<circle cx="12" cy="9" r="3.2" fill="currentColor"/><path d="M6 18.5c0-3 2.7-4.8 6-4.8s6 1.8 6 4.8" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>`,
  },
};

export const AVATAR_PRESET_LIST: AvatarPresetMeta[] = [
  AVATAR_PRESETS.antigravity,
  AVATAR_PRESETS.openai,
  AVATAR_PRESETS.claude,
  AVATAR_PRESETS.devin,
  AVATAR_PRESETS.gemini,
  AVATAR_PRESETS.deepseek,
  AVATAR_PRESETS.qwen,
  AVATAR_PRESETS.kimi,
  AVATAR_PRESETS.glm,
  AVATAR_PRESETS.minimax,
  AVATAR_PRESETS.doubao,
  AVATAR_PRESETS.mistral,
  AVATAR_PRESETS.meta,
  AVATAR_PRESETS.grok,
  AVATAR_PRESETS.feishu,
  AVATAR_PRESETS.wechat,
  AVATAR_PRESETS.human,
];

export interface AvatarHint {
  avatar?: string;
  source?: string;
  id?: string;
  modelId?: string;
  label?: string;
}

function isCustomImageUrl(value?: string): boolean {
  if (!value) return false;
  const v = value.trim();
  return (
    /^https?:\/\//i.test(v) ||
    v.startsWith("/api/v1/media/") ||
    v.startsWith("data:image/")
  );
}

export function resolveAvatarImageUrl(
  rawUrl: string | undefined,
  settings?: AppSettings
): string | null {
  if (!isCustomImageUrl(rawUrl)) return null;
  const trimmed = rawUrl!.trim();
  if (/^https?:\/\//i.test(trimmed) || trimmed.startsWith("data:")) {
    return trimmed;
  }
  const base = (settings?.apiUrl || "").trim().replace(/\/+$/, "");
  const full = `${base}${trimmed.startsWith("/") ? trimmed : `/${trimmed}`}`;
  const token = (settings?.apiToken || "").trim();
  if (!token || !trimmed.startsWith("/api/v1/media/")) return full;
  const sep = full.includes("?") ? "&" : "?";
  return `${full}${sep}token=${encodeURIComponent(token)}`;
}

export function resolveAvatarPreset(hint: AvatarHint): AvatarPresetKey | null {
  // WeChat & Feishu messages always use platform icons (never fetch sender avatars)
  const src = (hint.source || "").trim().toLowerCase();
  if (src === "wechat") return "wechat";
  if (src === "feishu") return "feishu";

  const av = (hint.avatar || "").trim().toLowerCase();
  if (av && av in AVATAR_PRESETS) {
    return av as AvatarPresetKey;
  }

  const hay = `${hint.modelId || ""} ${hint.id || ""} ${hint.label || ""}`
    .trim()
    .toLowerCase();
  if (!hay) return null;
  if (hay.includes("deepseek")) return "deepseek";
  if (hay.includes("claude") || hay.includes("anthropic")) return "claude";
  if (hay.includes("devin")) return "devin";
  if (hay.includes("gemini")) return "gemini";
  if (hay.includes("antigravity")) return "antigravity";
  if (
    hay.includes("codex") ||
    hay.includes("openai") ||
    hay.includes("gpt") ||
    hay.includes("chatgpt") ||
    /\bo[134]\b/.test(hay)
  ) {
    return "openai";
  }
  if (hay.includes("qwen") || hay.includes("tongyi")) return "qwen";
  if (hay.includes("kimi") || hay.includes("moonshot")) return "kimi";
  if (hay.includes("glm") || hay.includes("zhipu")) return "glm";
  if (hay.includes("minimax")) return "minimax";
  if (hay.includes("doubao") || hay.includes("ark")) return "doubao";
  if (hay.includes("mistral")) return "mistral";
  if (hay.includes("llama") || hay.includes("meta")) return "meta";
  if (hay.includes("grok") || hay.includes("xai")) return "grok";
  if (hay.includes("feishu") || hay.includes("lark")) return "feishu";
  if (hay.includes("wechat") || hay.includes("clawbot")) return "wechat";
  if (hay.includes("human") || hay.includes("我自己") || hay.includes("本人")) return "human";
  return null;
}

const SIZE_CLASSES: Record<"xs" | "sm" | "md" | "lg", string> = {
  xs: "h-5 w-5 rounded-md",
  sm: "h-6 w-6 rounded-lg",
  md: "h-8 w-8 rounded-xl",
  lg: "h-10 w-10 rounded-xl",
};

const ICON_SIZE_CLASSES: Record<"xs" | "sm" | "md" | "lg", string> = {
  xs: "h-3.5 w-3.5",
  sm: "h-4 w-4",
  md: "h-5 w-5",
  lg: "h-6 w-6",
};

export function EntityAvatar({
  hint,
  settings,
  size = "md",
  className = "",
}: {
  hint: AvatarHint;
  settings?: AppSettings;
  size?: "xs" | "sm" | "md" | "lg";
  className?: string;
}) {
  const src = (hint.source || "").trim().toLowerCase();
  const isPlatformIcon = src === "wechat" || src === "feishu";
  const customUrl = !isPlatformIcon
    ? resolveAvatarImageUrl(hint.avatar, settings)
    : null;

  if (customUrl) {
    return (
      <img
        src={customUrl}
        alt={hint.label || hint.id || "avatar"}
        className={`${SIZE_CLASSES[size]} shrink-0 object-cover ring-1 ring-desk-border ${className}`}
      />
    );
  }

  const presetKey = resolveAvatarPreset(hint);
  if (presetKey) {
    const preset = AVATAR_PRESETS[presetKey];
    return (
      <span
        className={`${SIZE_CLASSES[size]} inline-flex shrink-0 items-center justify-center shadow-sm ring-1 ring-black/10 ${className}`}
        style={{ backgroundColor: preset.bg, color: preset.fg }}
        title={hint.label || preset.label}
      >
        <svg
          viewBox="0 0 24 24"
          className={ICON_SIZE_CLASSES[size]}
          aria-hidden="true"
          dangerouslySetInnerHTML={{ __html: preset.svg }}
        />
      </span>
    );
  }

  const fallbackText = (hint.label || hint.id || "AI").trim().slice(0, 1).toUpperCase();
  return (
    <span
      className={`${SIZE_CLASSES[size]} inline-flex shrink-0 items-center justify-center bg-desk-surfaceMuted text-[11px] font-bold text-desk-ink ring-1 ring-desk-border ${className}`}
      title={hint.label || hint.id}
    >
      {fallbackText}
    </span>
  );
}
