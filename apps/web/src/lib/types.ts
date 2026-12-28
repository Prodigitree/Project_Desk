import type {
  AiLog,
  CollabDispatchStatus,
  CollabMessage,
  CollabSource,
  CollabStage,
  CollabVerdict,
  DayInfo,
  Memory,
  Project,
  ProjectDecision,
  ProjectGroup,
  ReadableLog,
  ReminderRoutingMode,
  ScheduleEvent,
  Task,
  TaskPriority,
  TaskStatus,
} from "@project-desk/shared";

export interface ProjectWithDecisions extends Project {
  decisions: ProjectDecision[];
}

export interface SnapshotResponse {
  generated_at: string;
  scope: {
    group_id: string | null;
    project_id: string | null;
    include_done: boolean;
  };
  groups: ProjectGroup[];
  projects: ProjectWithDecisions[];
  tasks: Task[];
  memories: Memory[];
  calendar: {
    start: string;
    end: string;
    days: DayInfo[];
    events: ScheduleEvent[];
  };
  recent_logs: ReadableLog[];
}

export interface PendingReminder {
  target_type: "task" | "event";
  id: string;
  title: string;
  remind_at: string;
  due_at?: string | null;
  start_at?: string;
  event_type?: string;
  group_id?: string | null;
  project_id?: string | null;
}

export interface PendingRemindersResponse {
  now: string;
  target_device_id: string | null;
  should_notify_this_device: boolean;
  reminders: PendingReminder[];
}

export type ViewKey =
  | "tower"
  | "table"
  | "collab"
  | "projects"
  | "calendar"
  | "logs"
  | "settings";

export interface LlmModelPricing {
  prompt?: string;
  completion?: string;
  unit?: string;
}

export interface LlmModelReasoningInfo {
  mandatory?: boolean;
  supported_efforts?: string[] | null;
  default_effort?: string | null;
  default_enabled?: boolean | null;
}

export interface LlmModelInfo {
  id: string;
  name?: string;
  owned_by?: string;
  pricing?: LlmModelPricing | null;
  reasoning?: LlmModelReasoningInfo | null;
}

export interface AiRouterPool {
  id: string;
  name: string;
  baseUrl: string;
  apiKey: string;
  models?: LlmModelInfo[];
  billing?: LlmBillingInfo | null;
}

export interface LlmBillingInfo {
  hard_limit_usd?: number | null;
  soft_limit_usd?: number | null;
  limit?: number | null;
  usage?: number | null;
  remaining?: number | null;
  currency?: string;
}

export interface LlmUsageInfo {
  prompt_tokens?: number;
  completion_tokens?: number;
  total_tokens?: number;
  cost?: number;
}

export type AiRuntime = "local" | "cloud";
export type AiTransport = "mcp_stdio" | "mcp_remote" | "openai_api" | "bot_webhook";

export type OnlineStatus = "online" | "offline" | "unconfigured";

export interface CollabPingDetail {
  configured: boolean;
  status: OnlineStatus;
  latency_ms?: number;
  reason: string;
}

export interface CollabPingResponse {
  ok: boolean;
  checked_at: string;
  members: Record<string, OnlineStatus>;
  pools: Record<string, OnlineStatus>;
  channels: {
    feishu: OnlineStatus;
    wechat: OnlineStatus;
  };
  details?: {
    members: Record<string, CollabPingDetail>;
    pools: Record<string, CollabPingDetail>;
    channels: {
      feishu: CollabPingDetail;
      wechat: CollabPingDetail;
    };
  };
}

export interface AiMemberProfile {
  id: string;
  label: string;
  role: string;
  aliases: string[];
  enabled: boolean;
  runtime: AiRuntime;
  transport: AiTransport;
  autoReply: boolean;
  avatar?: string;
  poolId?: string;
  modelId?: string;
  reasoningEffort?: string;
  customLabel?: boolean;
  availableModels?: LlmModelInfo[];
  endpoint?: string;
  apiKey?: string;
  webhookUrl?: string;
  webhookSecret?: string;
}

export interface ActorProfile {
  id: string;
  label: string;
  aliases: string[];
}

export function resolveActorLabel(
  rawActor: string | null | undefined,
  profiles: readonly (ActorProfile | AiMemberProfile)[]
): string {
  if (!rawActor) return "";
  const lower = rawActor.trim().toLowerCase();
  for (const p of profiles) {
    if (p.id.toLowerCase() === lower) return p.label;
    if (p.aliases.some((a) => a.toLowerCase() === lower)) return p.label;
  }
  return rawActor;
}

export interface HolidaySyncStatus {
  ok: boolean;
  country: string;
  years: number[];
  count: number;
  adjusted_count: number;
  synced_at: string | null;
}

export interface AppSettings {
  // 外观与阅读
  theme: "light" | "dark" | "system";
  density: "ultra_compact" | "compact" | "normal" | "comfortable" | "spacious";
  fontFamily?: "system" | "sans" | "serif" | "mono";
  fontSize?: "xs" | "sm" | "md" | "lg";
  collabShowSender?: boolean;
  collabShowSource?: boolean;
  collabShowTime?: boolean;
  collabRecordViewer?: "drawer" | "modal";
  defaultView: ViewKey;
  // 日历与时区
  weekStartsOn: 1 | 0; // 1 = 周一（默认）, 0 = 周日
  timeZone: string; // 默认 Asia/Shanghai
  showHolidays: boolean;
  holidayCountry: string; // 默认 CN，支持 NONE / HK / TW / US / JP / SG / GB
  followAdjustedWorkdays: boolean; // 默认 true
  defaultLeaveNote: string;
  // 统一 AI 成员名册与命名路由池（单一点事实源）
  aiMembers: AiMemberProfile[];
  aiPools: AiRouterPool[];
  showUnconfiguredAi?: boolean;
  triageModelMemberId: string;
  imIngestMode: "chat_only" | "triage_confirm" | "triage_auto";
  imAutoDispatchMentions: boolean;
  // AI 协作身份（向后兼容旧版配置）
  humanDisplayName?: string;
  humanAvatar?: string;
  aiActors: string[];
  actorProfiles: ActorProfile[];
  // 讨论室在线评审模型（OpenAI 兼容共享路由池）
  collabLlmEndpoint: string;
  collabLlmApiKey: string;
  collabLlmModel: string;
  // Devin 云端执行（向后兼容旧版字段）
  devinApiKey: string;
  devinOrgId: string;
  devinMaxAcuLimit: string;
  // 飞书机器人配置（同步到私有 D1）
  feishuAppId: string;
  feishuAppSecret: string;
  feishuVerificationToken: string;
  feishuEncryptKey: string;
  feishuDefaultGroup: string;
  // 提醒与设备
  deviceId: string;
  deviceName: string;
  routingMode: ReminderRoutingMode;
  isPrimary: boolean;
  quietHoursEnabled: boolean;
  quietHoursStart: string;
  quietHoursEnd: string;
  // 连接与同步
  apiUrl: string;
  apiToken: string;
}

export const STATUS_META: Record<
  TaskStatus,
  { label: string; dot: string; badge: string }
> = {
  inbox: {
    label: "收集箱",
    dot: "bg-slate-400",
    badge: "bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300",
  },
  todo: {
    label: "待办",
    dot: "bg-sky-500",
    badge: "bg-sky-50 text-sky-700 dark:bg-sky-950/60 dark:text-sky-300",
  },
  in_progress: {
    label: "进行中",
    dot: "bg-indigo-500",
    badge: "bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300",
  },
  blocked: {
    label: "已阻塞",
    dot: "bg-rose-500",
    badge: "bg-rose-50 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300",
  },
  review: {
    label: "待验收",
    dot: "bg-amber-500",
    badge: "bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300",
  },
  done: {
    label: "已完成",
    dot: "bg-emerald-500",
    badge: "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300",
  },
};

export const KANBAN_COLUMNS: TaskStatus[] = [
  "todo",
  "in_progress",
  "blocked",
  "review",
  "done",
];

export const PRIORITY_META: Record<
  TaskPriority,
  { label: string; badge: string }
> = {
  p0: {
    label: "P0 紧急",
    badge: "bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300",
  },
  p1: {
    label: "P1 高",
    badge: "bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300",
  },
  p2: {
    label: "P2 中",
    badge: "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300",
  },
  p3: {
    label: "P3 低",
    badge: "bg-slate-50 text-slate-500 dark:bg-slate-900 dark:text-slate-400",
  },
};

export const RECURRENCE_LABELS: Record<string, string> = {
  daily: "每日",
  weekly: "每周",
  monthly: "每月",
  workdays: "仅工作日",
};

export const EVENT_TYPE_LABELS: Record<string, string> = {
  meeting: "会议",
  exam: "考试",
  milestone: "节点",
  other: "日程",
};

export type {
  AiLog,
  CollabDispatchStatus,
  CollabMessage,
  CollabSource,
  CollabStage,
  CollabVerdict,
  ReadableLog,
  DayInfo,
  Memory,
  ProjectGroup,
  Task,
  ScheduleEvent,
};
