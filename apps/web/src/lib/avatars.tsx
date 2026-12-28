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
  iconSrc?: string;
  fullBleed?: boolean;
  invertInDark?: boolean;
}

export const AVATAR_PRESETS: Record<AvatarPresetKey, AvatarPresetMeta> = {
  antigravity: {
    key: "antigravity",
    label: "Antigravity",
    iconSrc: "/icons/brands/antigravity.svg",
  },
  openai: {
    key: "openai",
    label: "OpenAI / Codex",
    iconSrc: "/icons/brands/openai.svg",
    invertInDark: true,
  },
  claude: {
    key: "claude",
    label: "Claude",
    iconSrc: "/icons/brands/claude.svg",
  },
  devin: {
    key: "devin",
    label: "Devin",
    iconSrc: "/icons/brands/devin.svg",
  },
  gemini: {
    key: "gemini",
    label: "Gemini",
    iconSrc: "/icons/brands/gemini.svg",
  },
  deepseek: {
    key: "deepseek",
    label: "DeepSeek",
    iconSrc: "/icons/brands/deepseek.svg",
  },
  qwen: {
    key: "qwen",
    label: "Qwen",
    iconSrc: "/icons/brands/qwen.svg",
  },
  kimi: {
    key: "kimi",
    label: "Kimi",
    iconSrc: "/icons/brands/kimi.svg",
    invertInDark: true,
  },
  glm: {
    key: "glm",
    label: "GLM",
    iconSrc: "/icons/brands/glm.svg",
  },
  minimax: {
    key: "minimax",
    label: "MiniMax",
    iconSrc: "/icons/brands/minimax.svg",
  },
  doubao: {
    key: "doubao",
    label: "Doubao",
    iconSrc: "/icons/brands/doubao.svg",
  },
  mistral: {
    key: "mistral",
    label: "Mistral",
    iconSrc: "/icons/brands/mistral.svg",
  },
  meta: {
    key: "meta",
    label: "Meta / Llama",
    iconSrc: "/icons/brands/meta.svg",
  },
  grok: {
    key: "grok",
    label: "Grok",
    iconSrc: "/icons/brands/grok.svg",
    invertInDark: true,
  },
  feishu: {
    key: "feishu",
    label: "飞书",
    iconSrc: "/icons/brands/feishu.svg",
  },
  wechat: {
    key: "wechat",
    label: "微信",
    iconSrc: "/icons/brands/wechat.svg",
  },
  human: {
    key: "human",
    label: "本人",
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
  // WeChat & Feishu messages always use official platform icons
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
    if (preset.iconSrc) {
      return (
        <span
          className={`${SIZE_CLASSES[size]} inline-flex shrink-0 items-center justify-center overflow-hidden bg-desk-surface dark:bg-slate-800/90 shadow-sm ring-1 ring-desk-border ${
            preset.fullBleed ? "p-0" : "p-1"
          } ${className}`}
          title={hint.label || preset.label}
        >
          <img
            src={preset.iconSrc}
            alt={hint.label || preset.label}
            className={`h-full w-full ${preset.fullBleed ? "object-cover" : "object-contain"} ${
              preset.invertInDark ? "dark:invert" : ""
            }`}
          />
        </span>
      );
    }

    return (
      <span
        className={`${SIZE_CLASSES[size]} inline-flex shrink-0 items-center justify-center bg-slate-100 text-slate-700 ring-1 ring-slate-200 dark:bg-slate-800 dark:text-slate-200 dark:ring-slate-700 shadow-sm ${className}`}
        title={hint.label || preset.label}
      >
        <svg viewBox="0 0 24 24" className={ICON_SIZE_CLASSES[size]} aria-hidden="true">
          <circle cx="12" cy="9" r="3.2" fill="currentColor" />
          <path
            d="M6 18.5c0-3 2.7-4.8 6-4.8s6 1.8 6 4.8"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
          />
        </svg>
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
