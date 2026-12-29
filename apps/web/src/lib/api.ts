import type {
  AiLog,
  AppSettings,
  CollabDispatchStatus,
  CollabMessage,
  CollabPingResponse,
  CollabSource,
  CollabStage,
  CollabVerdict,
  DayInfo,
  HolidaySyncStatus,
  LlmBillingInfo,
  LlmModelInfo,
  LlmUsageInfo,
  Memory,
  PendingRemindersResponse,
  ProjectGroup,
  ReadableLog,
  ScheduleEvent,
  SnapshotResponse,
  Task,
} from "./types";
import type {
  EventType,
  MemoryCategory,
  MemoryScope,
  OverrideDayType,
  Project,
  ProjectDecision,
  ProjectStatus,
  RecurrenceRule,
  ReminderAckAction,
  Subtask,
  TaskPriority,
  TaskStatus,
} from "@project-desk/shared";

export class DeskApiError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

function buildUrl(base: string, path: string): string {
  const cleanBase = base.trim().replace(/\/+$/, "");
  return `${cleanBase}${path}`;
}

export function createApiClient(settings: AppSettings) {
  const headers = (hasBody = false): Record<string, string> => {
    const h: Record<string, string> = {};
    if (settings.apiToken.trim()) {
      h["Authorization"] = `Bearer ${settings.apiToken.trim()}`;
    }
    if (hasBody) {
      h["Content-Type"] = "application/json";
    }
    return h;
  };

  const reqJson = async <T>(
    path: string,
    options: { method?: string; body?: unknown } = {}
  ): Promise<T> => {
    const method = options.method ?? "GET";
    const hasBody = options.body !== undefined;
    const res = await fetch(buildUrl(settings.apiUrl, path), {
      method,
      headers: headers(hasBody),
      body: hasBody ? JSON.stringify(options.body) : undefined,
    });
    const text = await res.text();
    if (!res.ok) {
      throw new DeskApiError(res.status, text || `HTTP ${res.status}`);
    }
    return JSON.parse(text) as T;
  };

  const reqText = async (path: string): Promise<string> => {
    const res = await fetch(buildUrl(settings.apiUrl, path), {
      headers: headers(false),
    });
    const text = await res.text();
    if (!res.ok) {
      throw new DeskApiError(res.status, text || `HTTP ${res.status}`);
    }
    return text;
  };

  return {
    getSnapshot: (includeDone = true, days = 14) =>
      reqJson<SnapshotResponse>(
        `/api/v1/snapshot?include_done=${includeDone}&days=${days}&format=json`
      ),

    getSnapshotMarkdown: (params: {
      groupId?: string;
      projectId?: string;
      includeDone?: boolean;
    }) => {
      const qs = new URLSearchParams({ format: "markdown" });
      if (params.groupId) qs.set("group_id", params.groupId);
      if (params.projectId) qs.set("project_id", params.projectId);
      if (params.includeDone !== undefined) {
        qs.set("include_done", String(params.includeDone));
      }
      return reqText(`/api/v1/snapshot?${qs.toString()}`);
    },

    createGroup: (input: { name: string; description?: string; color?: string }) =>
      reqJson<{ group: ProjectGroup }>("/api/v1/groups", {
        method: "POST",
        body: { ...input, actor: "human" },
      }),

    updateGroup: (
      id: string,
      input: Partial<{
        name: string;
        description: string;
        color: string;
        sort_order: number;
        archived: boolean;
      }>
    ) =>
      reqJson<{ group: ProjectGroup }>(`/api/v1/groups/${encodeURIComponent(id)}`, {
        method: "PATCH",
        body: { ...input, actor: "human" },
      }),

    deleteGroup: (id: string) =>
      reqJson<{ ok: boolean; id: string }>(
        `/api/v1/groups/${encodeURIComponent(id)}?actor=human`,
        { method: "DELETE" }
      ),

    createProject: (input: {
      group_id: string;
      name: string;
      brief?: string;
      repo_url?: string | null;
      workspace_path?: string | null;
      status?: ProjectStatus;
    }) =>
      reqJson<{ project: Project }>("/api/v1/projects", {
        method: "POST",
        body: { ...input, actor: "human" },
      }),

    updateProject: (
      id: string,
      input: Partial<{
        group_id: string;
        name: string;
        status: ProjectStatus;
        brief: string;
        repo_url: string | null;
        workspace_path: string | null;
      }>
    ) =>
      reqJson<{ project: Project }>(`/api/v1/projects/${encodeURIComponent(id)}`, {
        method: "PATCH",
        body: { ...input, actor: "human" },
      }),

    deleteProject: (id: string) =>
      reqJson<{ ok: boolean; id: string }>(
        `/api/v1/projects/${encodeURIComponent(id)}?actor=human`,
        { method: "DELETE" }
      ),

    addDecision: (
      projectId: string,
      input: { title: string; decision: string; rationale?: string }
    ) =>
      reqJson<{ decision: ProjectDecision }>(
        `/api/v1/projects/${encodeURIComponent(projectId)}/decisions`,
        {
          method: "POST",
          body: { ...input, decided_by: "human", actor: "human" },
        }
      ),

    updateDecision: (
      id: string,
      input: Partial<{ title: string; decision: string; rationale: string }>
    ) =>
      reqJson<{ decision: ProjectDecision }>(
        `/api/v1/decisions/${encodeURIComponent(id)}`,
        {
          method: "PATCH",
          body: { ...input, actor: "human" },
        }
      ),

    deleteDecision: (id: string) =>
      reqJson<{ ok: boolean; id: string }>(
        `/api/v1/decisions/${encodeURIComponent(id)}?actor=human`,
        { method: "DELETE" }
      ),

    createTask: (input: {
      group_id: string;
      project_id?: string | null;
      parent_id?: string | null;
      title: string;
      status?: TaskStatus;
      priority?: TaskPriority;
      owner_ai?: string | null;
      next_action?: string;
      blocker?: string;
      detail_notes?: string;
      due_at?: string | null;
      remind_at?: string | null;
      recurrence_rule?: RecurrenceRule | null;
      subtasks?: Subtask[];
    }) =>
      reqJson<{ task: Task }>("/api/v1/tasks", {
        method: "POST",
        body: { ...input, actor: "human" },
      }),

    updateTask: (
      id: string,
      input: Partial<{
        group_id: string;
        project_id: string | null;
        parent_id: string | null;
        title: string;
        status: TaskStatus;
        priority: TaskPriority;
        owner_ai: string | null;
        next_action: string;
        blocker: string;
        detail_notes: string;
        due_at: string | null;
        remind_at: string | null;
        recurrence_rule: RecurrenceRule | null;
        subtasks: Subtask[];
        summary: string;
      }>
    ) =>
      reqJson<{ task: Task }>(`/api/v1/tasks/${encodeURIComponent(id)}`, {
        method: "PATCH",
        body: { ...input, actor: "human" },
      }),

    deleteTask: (id: string) =>
      reqJson<{ ok: boolean; id: string }>(
        `/api/v1/tasks/${encodeURIComponent(id)}?actor=human`,
        { method: "DELETE" }
      ),

    getCalendarDays: (start: string, end: string) =>
      reqJson<{
        start: string;
        end: string;
        days: DayInfo[];
        events: ScheduleEvent[];
      }>(
        `/api/v1/calendar/days?start=${encodeURIComponent(start)}&end=${encodeURIComponent(end)}`
      ),

    getHolidayStatus: (country?: string) =>
      reqJson<HolidaySyncStatus>(
        `/api/v1/calendar/holidays/status${country ? `?country=${encodeURIComponent(country)}` : ""}`
      ),

    syncHolidays: (input: { country: string; years?: number[] }) =>
      reqJson<HolidaySyncStatus>("/api/v1/calendar/holidays/sync", {
        method: "POST",
        body: input,
      }),

    setDayOverride: (date: string, day_type: OverrideDayType, note = "") =>
      reqJson(`/api/v1/calendar/overrides/${encodeURIComponent(date)}`, {
        method: "PUT",
        body: { day_type, note, actor: "human" },
      }),

    deleteDayOverride: (date: string) =>
      reqJson(`/api/v1/calendar/overrides/${encodeURIComponent(date)}?actor=human`, {
        method: "DELETE",
      }),

    createEvent: (input: {
      title: string;
      event_type: EventType;
      start_at: string;
      notes?: string;
      remind_at?: string | null;
    }) =>
      reqJson<{ event: ScheduleEvent }>("/api/v1/schedule/events", {
        method: "POST",
        body: { ...input, actor: "human" },
      }),

    updateEvent: (
      id: string,
      input: Partial<{
        title: string;
        event_type: EventType;
        start_at: string;
        notes: string;
        remind_at: string | null;
      }>
    ) =>
      reqJson<{ event: ScheduleEvent }>(
        `/api/v1/schedule/events/${encodeURIComponent(id)}`,
        {
          method: "PATCH",
          body: { ...input, actor: "human" },
        }
      ),

    deleteEvent: (id: string) =>
      reqJson(`/api/v1/schedule/events/${encodeURIComponent(id)}?actor=human`, {
        method: "DELETE",
      }),

    getReadableLogs: (params: { entityId?: string; limit?: number } = {}) => {
      const qs = new URLSearchParams({ limit: String(params.limit ?? 50) });
      if (params.entityId) qs.set("entity_id", params.entityId);
      return reqJson<{ logs: ReadableLog[] }>(`/api/v1/logs/readable?${qs.toString()}`);
    },

    getAiLogs: (params: { entityId?: string; limit?: number } = {}) => {
      const qs = new URLSearchParams({ limit: String(params.limit ?? 50) });
      if (params.entityId) qs.set("entity_id", params.entityId);
      return reqJson<{ logs: AiLog[] }>(`/api/v1/logs/ai?${qs.toString()}`);
    },

    createMemory: (input: {
      scope: MemoryScope;
      category: MemoryCategory;
      title: string;
      content: string;
      group_id?: string | null;
      project_id?: string | null;
      tags?: string[];
    }) =>
      reqJson<{ memory: Memory }>("/api/v1/memories", {
        method: "POST",
        body: { ...input, source_actor: "human", actor: "human" },
      }),

    updateMemory: (
      id: string,
      input: {
        scope?: MemoryScope;
        category?: MemoryCategory;
        title?: string;
        content?: string;
        group_id?: string | null;
        project_id?: string | null;
        tags?: string[];
      }
    ) =>
      reqJson<{ memory: Memory }>(`/api/v1/memories/${encodeURIComponent(id)}`, {
        method: "PATCH",
        body: { ...input, actor: "human" },
      }),

    deleteMemory: (id: string) =>
      reqJson(`/api/v1/memories/${encodeURIComponent(id)}?actor=human`, {
        method: "DELETE",
      }),

    getCollabMessages: (
      params: { threadId?: string; mention?: string; source?: string; limit?: number } = {}
    ) => {
      const qs = new URLSearchParams();
      if (params.threadId) qs.set("thread_id", params.threadId);
      if (params.mention) qs.set("mention", params.mention);
      if (params.source) qs.set("source", params.source);
      if (params.limit) qs.set("limit", String(params.limit));
      const s = qs.toString();
      return reqJson<{ messages: CollabMessage[] }>(`/api/v1/collab${s ? `?${s}` : ""}`);
    },

    postCollabMessage: (input: {
      thread_id?: string;
      sender: string;
      source?: CollabSource;
      device_name?: string | null;
      content: string;
      stage?: CollabStage;
      dispatch_status?: CollabDispatchStatus;
      verdict?: CollabVerdict | null;
      linked_task_id?: string | null;
    }) =>
      reqJson<{ message: CollabMessage }>("/api/v1/collab", {
        method: "POST",
        body: { ...input, actor: input.sender },
      }),

    streamCollabMessage: async (
      input: {
        thread_id?: string;
        sender: string;
        source?: CollabSource;
        device_name?: string | null;
        content: string;
        stage?: CollabStage;
      },
      callbacks: {
        onMessage?: (msg: CollabMessage) => void;
        onProgress?: (data: {
          message_id: string;
          event: { ts: string; kind: "status" | "tool" | "text" | "error"; text: string };
          phase?: string;
        }) => void;
        onDelta?: (data: { message_id: string; text: string }) => void;
        onComplete?: (data: { message: CollabMessage; reply: CollabMessage | null }) => void;
        onError?: (data: { message_id: string; error: string }) => void;
      }
    ) => {
      const res = await fetch(buildUrl(settings.apiUrl, "/api/v1/collab/stream"), {
        method: "POST",
        headers: headers(true),
        body: JSON.stringify({ ...input, actor: input.sender }),
      });
      if (!res.ok || !res.body) {
        const text = await res.text().catch(() => "");
        throw new DeskApiError(res.status, text || `HTTP ${res.status}`);
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = "";
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        const blocks = buf.split(/\r?\n\r?\n/);
        buf = blocks.pop() ?? "";
        for (const block of blocks) {
          let eventName = "message";
          let dataRaw = "";
          for (const line of block.split(/\r?\n/)) {
            if (line.startsWith("event:")) eventName = line.slice(6).trim();
            else if (line.startsWith("data:")) dataRaw += line.slice(5).trim();
          }
          if (!dataRaw) continue;
          try {
            const payload = JSON.parse(dataRaw) as any;
            if (eventName === "message" && payload.message) callbacks.onMessage?.(payload.message);
            else if (eventName === "progress") callbacks.onProgress?.(payload);
            else if (eventName === "delta") callbacks.onDelta?.(payload);
            else if (eventName === "complete") callbacks.onComplete?.(payload);
            else if (eventName === "error") callbacks.onError?.(payload);
          } catch {
            // ignore malformed SSE block
          }
        }
      }
    },

    updateCollabMessage: (
      id: string,
      patch: {
        dispatch_status?: CollabDispatchStatus;
        linked_task_id?: string | null;
        stage?: CollabStage;
      }
    ) =>
      reqJson<{ message: CollabMessage }>(`/api/v1/collab/${encodeURIComponent(id)}`, {
        method: "PATCH",
        body: { ...patch, actor: "human" },
      }),

    runCollabReview: (input: {
      thread_id?: string;
      content: string;
      mentions?: string[];
      llm_endpoint?: string;
      llm_api_key?: string;
      llm_model?: string;
      system_context?: string;
    }) =>
      reqJson<{
        message: CollabMessage;
        model?: string;
        usage?: LlmUsageInfo | null;
      }>("/api/v1/collab/review", {
        method: "POST",
        body: input,
      }),

    fetchLlmModels: (input?: {
      llm_endpoint?: string;
      llm_api_key?: string;
      pool_id?: string;
    }) =>
      reqJson<{
        ok: boolean;
        models: LlmModelInfo[];
        billing: LlmBillingInfo | null;
      }>("/api/v1/collab/models", {
        method: "POST",
        body: input ?? {},
      }),

    pingCollabStatus: () =>
      reqJson<CollabPingResponse>("/api/v1/collab/ping", {
        method: "POST",
        body: {},
      }),

    uploadMediaBase64: (input: {
      name: string;
      mime: string;
      data_base64: string;
    }) =>
      reqJson<{ ok: boolean; id: string; url: string }>("/api/v1/media", {
        method: "POST",
        body: input,
      }),

    dispatchDevinSession: (input: {
      prompt: string;
      title?: string;
      thread_id?: string;
      linked_task_id?: string | null;
      max_acu_limit?: number;
    }) =>
      reqJson<{
        ok: boolean;
        session: {
          session_id: string;
          url: string;
          status: string;
          acus_consumed: number | null;
        };
        message: CollabMessage;
      }>("/api/v1/collab/devin/session", {
        method: "POST",
        body: input,
      }),

    messageDevinSession: (
      sessionId: string,
      input: { message: string; thread_id?: string }
    ) =>
      reqJson<{ ok: boolean }>(`/api/v1/collab/devin/session/${encodeURIComponent(sessionId)}/message`, {
        method: "POST",
        body: input,
      }),

    deleteCollabMessage: (id: string) =>
      reqJson(`/api/v1/collab/${encodeURIComponent(id)}?actor=human`, {
        method: "DELETE",
      }),

    retryCollabMessage: (id: string) =>
      reqJson<{ ok: boolean; message: CollabMessage }>(
        `/api/v1/collab/${encodeURIComponent(id)}/retry`,
        { method: "POST" }
      ),

    triageCollabMessage: (id: string) =>
      reqJson<{ ok: boolean; message: CollabMessage; actions: unknown[] }>(
        `/api/v1/collab/${encodeURIComponent(id)}/triage`,
        { method: "POST" }
      ),

    confirmCollabTriage: (id: string, actionId: string) =>
      reqJson<{ ok: boolean; message: CollabMessage }>(
        `/api/v1/collab/${encodeURIComponent(id)}/triage/confirm`,
        { method: "POST", body: { action_id: actionId, actor: "human" } }
      ),

    revertCollabTriage: (id: string, actionId: string) =>
      reqJson<{ ok: boolean; message: CollabMessage }>(
        `/api/v1/collab/${encodeURIComponent(id)}/triage/revert`,
        { method: "POST", body: { action_id: actionId } }
      ),

    heartbeat: () =>
      reqJson("/api/v1/devices/heartbeat", {
        method: "POST",
        body: {
          device_id: settings.deviceId,
          device_name: settings.deviceName,
          platform: "web",
          routing_mode: settings.routingMode,
          is_primary: settings.isPrimary,
        },
      }),

    getPendingReminders: () =>
      reqJson<PendingRemindersResponse>(
        `/api/v1/reminders/pending?device_id=${encodeURIComponent(settings.deviceId)}`
      ),

    ackReminder: (input: {
      target_type: "task" | "event";
      target_id: string;
      remind_at: string;
      action: ReminderAckAction;
      snooze_until?: string | null;
    }) =>
      reqJson("/api/v1/reminders/ack", {
        method: "POST",
        body: { ...input, device_id: settings.deviceId, actor: "human" },
      }),

    checkUpdates: async (): Promise<{
      version: string | null;
      tag: string | null;
      notes: string;
      downloadUrl: string | null;
      directUrl: string | null;
    }> => {
      try {
        const res = await reqJson<{
          version: string;
          tag: string;
          notes: string;
          download_url: string | null;
          direct_url: string | null;
        }>("/updates/android.json");
        return {
          version: res.version,
          tag: res.tag,
          notes: res.notes,
          downloadUrl: res.download_url,
          directUrl: res.direct_url,
        };
      } catch {
        return {
          version: null,
          tag: null,
          notes: "",
          downloadUrl: null,
          directUrl: null,
        };
      }
    },

    exportBackup: () => reqText("/api/v1/export"),

    getCloudSettings: () =>
      reqJson<{ settings: Partial<AppSettings> | null; updated_at: string | null }>(
        "/api/v1/settings"
      ),

    testFeishuConnection: (input: { app_id?: string; app_secret?: string }) =>
      reqJson<{ ok: boolean; error?: string }>("/api/v1/feishu/test", {
        method: "POST",
        body: input,
      }),

    saveCloudSettings: (settingsPayload: Partial<AppSettings>) =>
      reqJson<{ ok: boolean; settings: Partial<AppSettings>; updated_at: string }>(
        "/api/v1/settings",
        {
          method: "PUT",
          body: { settings: settingsPayload },
        }
      ),
  };
}

export type DeskApiClient = ReturnType<typeof createApiClient>;
