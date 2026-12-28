import { z } from "zod";

export const DateStringSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Date must be YYYY-MM-DD");

export const ActorSchema = z.string().min(1).max(64).default("human");

export const ProjectStatusSchema = z.enum([
  "active",
  "paused",
  "completed",
  "archived",
]);
export type ProjectStatus = z.infer<typeof ProjectStatusSchema>;

export const TaskStatusSchema = z.enum([
  "inbox",
  "todo",
  "in_progress",
  "blocked",
  "review",
  "done",
]);
export type TaskStatus = z.infer<typeof TaskStatusSchema>;

export const TaskPrioritySchema = z.enum(["p0", "p1", "p2", "p3"]);
export type TaskPriority = z.infer<typeof TaskPrioritySchema>;

export const RecurrenceRuleSchema = z.enum([
  "daily",
  "weekly",
  "monthly",
  "workdays",
]);
export type RecurrenceRule = z.infer<typeof RecurrenceRuleSchema>;

export const EventTypeSchema = z.enum([
  "meeting",
  "exam",
  "milestone",
  "other",
]);
export type EventType = z.infer<typeof EventTypeSchema>;

export const OverrideDayTypeSchema = z.enum([
  "leave",
  "workday",
  "holiday",
  "rest",
]);
export type OverrideDayType = z.infer<typeof OverrideDayTypeSchema>;

export const ResolvedDayTypeSchema = z.enum([
  "workday",
  "weekend",
  "holiday",
  "adjusted_workday",
  "leave",
  "rest",
]);
export type ResolvedDayType = z.infer<typeof ResolvedDayTypeSchema>;

export const LogEntityTypeSchema = z.enum([
  "group",
  "project",
  "decision",
  "task",
  "event",
  "calendar_override",
  "reminder",
  "memory",
  "collab",
]);
export type LogEntityType = z.infer<typeof LogEntityTypeSchema>;

export const ReminderTargetTypeSchema = z.enum(["task", "event"]);
export type ReminderTargetType = z.infer<typeof ReminderTargetTypeSchema>;

export const ReminderAckActionSchema = z.enum(["dismissed", "snoozed", "done"]);
export type ReminderAckAction = z.infer<typeof ReminderAckActionSchema>;

export const ReminderRoutingModeSchema = z.enum([
  "active_device",
  "primary_device",
  "all_devices",
]);
export type ReminderRoutingMode = z.infer<typeof ReminderRoutingModeSchema>;

export const SubtaskSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1).max(200),
  done: z.boolean().default(false),
});
export type Subtask = z.infer<typeof SubtaskSchema>;

// ===== Domain Entities =====

export const ProjectGroupSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string().default(""),
  color: z.string().default("#64748b"),
  sort_order: z.number().int().default(0),
  archived: z.boolean().default(false),
  created_at: z.string(),
  updated_at: z.string(),
});
export type ProjectGroup = z.infer<typeof ProjectGroupSchema>;

export const ProjectSchema = z.object({
  id: z.string(),
  group_id: z.string(),
  name: z.string(),
  status: ProjectStatusSchema.default("active"),
  brief: z.string().default(""),
  repo_url: z.string().nullable().default(null),
  workspace_path: z.string().nullable().default(null),
  sort_order: z.number().int().default(0),
  created_at: z.string(),
  updated_at: z.string(),
});
export type Project = z.infer<typeof ProjectSchema>;

export const ProjectDecisionSchema = z.object({
  id: z.string(),
  project_id: z.string(),
  title: z.string(),
  decision: z.string(),
  rationale: z.string().default(""),
  decided_by: z.string().default("human"),
  created_at: z.string(),
});
export type ProjectDecision = z.infer<typeof ProjectDecisionSchema>;

export const TaskSchema = z.object({
  id: z.string(),
  group_id: z.string(),
  project_id: z.string().nullable().default(null),
  parent_id: z.string().nullable().default(null),
  title: z.string(),
  status: TaskStatusSchema.default("todo"),
  priority: TaskPrioritySchema.default("p2"),
  owner_ai: z.string().nullable().default(null),
  next_action: z.string().default(""),
  blocker: z.string().default(""),
  detail_notes: z.string().default(""),
  due_at: z.string().nullable().default(null),
  remind_at: z.string().nullable().default(null),
  recurrence_rule: RecurrenceRuleSchema.nullable().default(null),
  subtasks: z.array(SubtaskSchema).default([]),
  sort_order: z.number().int().default(0),
  completed_at: z.string().nullable().default(null),
  created_at: z.string(),
  updated_at: z.string(),
});
export type Task = z.infer<typeof TaskSchema>;

export const ScheduleEventSchema = z.object({
  id: z.string(),
  title: z.string(),
  event_type: EventTypeSchema.default("meeting"),
  start_at: z.string(),
  end_at: z.string().nullable().default(null),
  group_id: z.string().nullable().default(null),
  project_id: z.string().nullable().default(null),
  notes: z.string().default(""),
  remind_at: z.string().nullable().default(null),
  created_at: z.string(),
  updated_at: z.string(),
});
export type ScheduleEvent = z.infer<typeof ScheduleEventSchema>;

export const CalendarOverrideSchema = z.object({
  date: DateStringSchema,
  day_type: OverrideDayTypeSchema,
  note: z.string().default(""),
  updated_by: z.string().default("human"),
  updated_at: z.string(),
});
export type CalendarOverride = z.infer<typeof CalendarOverrideSchema>;

export const ReadableLogSchema = z.object({
  id: z.string(),
  entity_type: LogEntityTypeSchema,
  entity_id: z.string(),
  group_id: z.string().nullable().default(null),
  project_id: z.string().nullable().default(null),
  actor: z.string(),
  summary: z.string(),
  created_at: z.string(),
});
export type ReadableLog = z.infer<typeof ReadableLogSchema>;

export const AiLogSchema = z.object({
  id: z.string(),
  entity_type: LogEntityTypeSchema,
  entity_id: z.string(),
  group_id: z.string().nullable().default(null),
  project_id: z.string().nullable().default(null),
  actor: z.string(),
  action: z.string(),
  before_json: z.string().nullable().default(null),
  after_json: z.string().nullable().default(null),
  context_json: z.string().nullable().default(null),
  created_at: z.string(),
});
export type AiLog = z.infer<typeof AiLogSchema>;

export const ReminderAckSchema = z.object({
  target_type: ReminderTargetTypeSchema,
  target_id: z.string(),
  remind_at: z.string(),
  action: ReminderAckActionSchema,
  snooze_until: z.string().nullable().default(null),
  device_id: z.string().default("unknown"),
  actor: z.string().default("human"),
  acked_at: z.string(),
});
export type ReminderAck = z.infer<typeof ReminderAckSchema>;

export const DevicePreferenceSchema = z.object({
  device_id: z.string(),
  device_name: z.string(),
  platform: z.string().default("web"),
  routing_mode: ReminderRoutingModeSchema.default("active_device"),
  is_primary: z.boolean().default(false),
  last_active_at: z.string(),
});
export type DevicePreference = z.infer<typeof DevicePreferenceSchema>;

// ===== Input Schemas =====

const LogMetaFields = {
  actor: ActorSchema.optional(),
  context: z.record(z.unknown()).optional(),
};

export const CreateGroupInputSchema = z.object({
  name: z.string().min(1).max(80),
  description: z.string().max(500).optional(),
  color: z.string().max(32).optional(),
  sort_order: z.number().int().optional(),
  ...LogMetaFields,
});

export const UpdateGroupInputSchema = z.object({
  name: z.string().min(1).max(80).optional(),
  description: z.string().max(500).optional(),
  color: z.string().max(32).optional(),
  sort_order: z.number().int().optional(),
  archived: z.boolean().optional(),
  ...LogMetaFields,
});

export const CreateProjectInputSchema = z.object({
  group_id: z.string().min(1),
  name: z.string().min(1).max(120),
  status: ProjectStatusSchema.optional(),
  brief: z.string().max(2000).optional(),
  repo_url: z.string().max(500).nullable().optional(),
  workspace_path: z.string().max(500).nullable().optional(),
  sort_order: z.number().int().optional(),
  ...LogMetaFields,
});

export const UpdateProjectInputSchema = z.object({
  group_id: z.string().min(1).optional(),
  name: z.string().min(1).max(120).optional(),
  status: ProjectStatusSchema.optional(),
  brief: z.string().max(2000).optional(),
  repo_url: z.string().max(500).nullable().optional(),
  workspace_path: z.string().max(500).nullable().optional(),
  sort_order: z.number().int().optional(),
  ...LogMetaFields,
});

export const CreateDecisionInputSchema = z.object({
  title: z.string().min(1).max(160),
  decision: z.string().min(1).max(1000),
  rationale: z.string().max(2000).optional(),
  decided_by: z.string().min(1).max(64).optional(),
  ...LogMetaFields,
});

export const CreateTaskInputSchema = z.object({
  group_id: z.string().min(1),
  project_id: z.string().min(1).nullable().optional(),
  parent_id: z.string().min(1).nullable().optional(),
  title: z.string().min(1).max(160),
  status: TaskStatusSchema.optional(),
  priority: TaskPrioritySchema.optional(),
  owner_ai: z.string().max(64).nullable().optional(),
  next_action: z.string().max(300).optional(),
  blocker: z.string().max(300).optional(),
  detail_notes: z.string().max(10000).optional(),
  due_at: z.string().nullable().optional(),
  remind_at: z.string().nullable().optional(),
  recurrence_rule: RecurrenceRuleSchema.nullable().optional(),
  subtasks: z.array(SubtaskSchema).optional(),
  sort_order: z.number().int().optional(),
  ...LogMetaFields,
});

export const UpdateTaskInputSchema = z.object({
  group_id: z.string().min(1).optional(),
  project_id: z.string().min(1).nullable().optional(),
  parent_id: z.string().min(1).nullable().optional(),
  title: z.string().min(1).max(160).optional(),
  status: TaskStatusSchema.optional(),
  priority: TaskPrioritySchema.optional(),
  owner_ai: z.string().max(64).nullable().optional(),
  next_action: z.string().max(300).optional(),
  blocker: z.string().max(300).optional(),
  detail_notes: z.string().max(10000).optional(),
  due_at: z.string().nullable().optional(),
  remind_at: z.string().nullable().optional(),
  recurrence_rule: RecurrenceRuleSchema.nullable().optional(),
  subtasks: z.array(SubtaskSchema).optional(),
  sort_order: z.number().int().optional(),
  summary: z.string().max(300).optional(),
  ...LogMetaFields,
});

export const CreateEventInputSchema = z.object({
  title: z.string().min(1).max(160),
  event_type: EventTypeSchema.optional(),
  start_at: z.string().min(1),
  end_at: z.string().nullable().optional(),
  group_id: z.string().min(1).nullable().optional(),
  project_id: z.string().min(1).nullable().optional(),
  notes: z.string().max(2000).optional(),
  remind_at: z.string().nullable().optional(),
  ...LogMetaFields,
});

export const UpdateEventInputSchema = z.object({
  title: z.string().min(1).max(160).optional(),
  event_type: EventTypeSchema.optional(),
  start_at: z.string().min(1).optional(),
  end_at: z.string().nullable().optional(),
  group_id: z.string().min(1).nullable().optional(),
  project_id: z.string().min(1).nullable().optional(),
  notes: z.string().max(2000).optional(),
  remind_at: z.string().nullable().optional(),
  ...LogMetaFields,
});

export const UpsertCalendarOverrideInputSchema = z.object({
  day_type: OverrideDayTypeSchema,
  note: z.string().max(200).optional(),
  ...LogMetaFields,
});

export const ReminderAckInputSchema = z.object({
  target_type: ReminderTargetTypeSchema,
  target_id: z.string().min(1),
  remind_at: z.string().min(1),
  action: ReminderAckActionSchema,
  snooze_until: z.string().nullable().optional(),
  device_id: z.string().min(1).max(100),
  ...LogMetaFields,
});

export const MemoryScopeSchema = z.enum(["global", "group", "project"]);
export type MemoryScope = z.infer<typeof MemoryScopeSchema>;

export const MemoryCategorySchema = z.enum([
  "preference",
  "constraint",
  "fact",
  "pitfall",
  "context",
]);
export type MemoryCategory = z.infer<typeof MemoryCategorySchema>;

export const MemorySchema = z.object({
  id: z.string(),
  scope: MemoryScopeSchema.default("global"),
  group_id: z.string().nullable().default(null),
  project_id: z.string().nullable().default(null),
  category: MemoryCategorySchema.default("context"),
  title: z.string(),
  content: z.string(),
  tags: z.array(z.string()).default([]),
  source_actor: z.string().default("antigravity"),
  created_at: z.string(),
  updated_at: z.string(),
});
export type Memory = z.infer<typeof MemorySchema>;

export const CreateMemoryInputSchema = z.object({
  scope: MemoryScopeSchema.optional().default("global"),
  group_id: z.string().min(1).nullable().optional(),
  project_id: z.string().min(1).nullable().optional(),
  category: MemoryCategorySchema.optional().default("context"),
  title: z.string().min(1).max(160),
  content: z.string().min(1).max(8000),
  tags: z.array(z.string().min(1).max(40)).max(20).optional().default([]),
  source_actor: z.string().min(1).max(64).optional(),
  ...LogMetaFields,
});

export const UpdateMemoryInputSchema = z.object({
  scope: MemoryScopeSchema.optional(),
  group_id: z.string().min(1).nullable().optional(),
  project_id: z.string().min(1).nullable().optional(),
  category: MemoryCategorySchema.optional(),
  title: z.string().min(1).max(160).optional(),
  content: z.string().min(1).max(8000).optional(),
  tags: z.array(z.string().min(1).max(40)).max(20).optional(),
  ...LogMetaFields,
});

export const DeviceHeartbeatInputSchema = z.object({
  device_id: z.string().min(1).max(100),
  device_name: z.string().min(1).max(100),
  platform: z.string().min(1).max(32).default("web"),
  routing_mode: ReminderRoutingModeSchema.optional(),
  is_primary: z.boolean().optional(),
});

// ===== @Multi-AI Collaborative Discussion Room =====

export const CollabStageSchema = z.enum(["proposal", "review", "action", "note"]);
export type CollabStage = z.infer<typeof CollabStageSchema>;

export const CollabRecommendationSchema = z.enum(["go", "revise", "defer", "drop"]);
export type CollabRecommendation = z.infer<typeof CollabRecommendationSchema>;

export const CollabSourceSchema = z.enum(["web", "mcp", "feishu", "wechat", "api"]);
export type CollabSource = z.infer<typeof CollabSourceSchema>;

export const CollabDispatchStatusSchema = z.enum([
  "none",
  "pending",
  "in_progress",
  "review",
  "failed",
  "done",
]);
export type CollabDispatchStatus = z.infer<typeof CollabDispatchStatusSchema>;

export const CollabAttachmentKindSchema = z.enum(["image", "video", "audio", "file"]);
export type CollabAttachmentKind = z.infer<typeof CollabAttachmentKindSchema>;

export const CollabAttachmentSchema = z.object({
  id: z.string(),
  kind: CollabAttachmentKindSchema,
  name: z.string().optional(),
  mime: z.string().optional(),
  url: z.string().optional(),
  key: z.string().optional(),
  width: z.number().optional(),
  height: z.number().optional(),
  caption: z.string().optional(),
});
export type CollabAttachment = z.infer<typeof CollabAttachmentSchema>;

export const CollabTriageActionTypeSchema = z.enum([
  "create_task",
  "dispatch_ai",
  "save_memory",
  "chat_only",
]);
export type CollabTriageActionType = z.infer<typeof CollabTriageActionTypeSchema>;

export const CollabTriageActionStatusSchema = z.enum([
  "pending",
  "confirmed",
  "dismissed",
  "reverted",
]);
export type CollabTriageActionStatus = z.infer<typeof CollabTriageActionStatusSchema>;

export const CollabTriageActionSchema = z.object({
  id: z.string().optional(),
  action: CollabTriageActionTypeSchema,
  title: z.string().optional(),
  project_id: z.string().nullable().optional(),
  group_id: z.string().nullable().optional(),
  priority: TaskPrioritySchema.optional(),
  due_at: z.string().nullable().optional(),
  target_ai: z.string().optional(),
  summary: z.string().optional(),
  reason: z.string().optional(),
  status: CollabTriageActionStatusSchema.optional().default("pending"),
  created_entity_id: z.string().nullable().optional(),
});
export type CollabTriageAction = z.infer<typeof CollabTriageActionSchema>;

export const CollabDispatchDetailSchema = z.object({
  status: z.string(),
  error: z.string().optional(),
  updated_at: z.string().optional(),
});
export type CollabDispatchDetail = z.infer<typeof CollabDispatchDetailSchema>;

export const CollabMergedChatSchema = z.object({
  title: z.string().optional(),
  nodes: z.array(z.record(z.unknown())).default([]),
});
export type CollabMergedChat = z.infer<typeof CollabMergedChatSchema>;

export const CollabProgressEventSchema = z.object({
  ts: z.string(),
  kind: z.enum(["status", "tool", "text", "error"]),
  text: z.string(),
});
export type CollabProgressEvent = z.infer<typeof CollabProgressEventSchema>;

export const CollabLiveStateSchema = z.object({
  actor: z.string().optional(),
  started_at: z.string().optional(),
  updated_at: z.string().optional(),
  finished_at: z.string().optional(),
  phase: z.string().optional(),
  events: z.array(CollabProgressEventSchema).default([]),
  partial_text: z.string().optional(),
});
export type CollabLiveState = z.infer<typeof CollabLiveStateSchema>;

export const CollabMetadataSchema = z.object({
  attachments: z.array(CollabAttachmentSchema).optional(),
  merged_chat: CollabMergedChatSchema.optional(),
  triage: z.array(CollabTriageActionSchema).optional(),
  dispatch: z.record(CollabDispatchDetailSchema).optional(),
  live: CollabLiveStateSchema.optional(),
});
export type CollabMetadata = z.infer<typeof CollabMetadataSchema>;

export const CollabVerdictSchema = z.object({
  rationality: z.string().default(""),
  feasibility: z.string().default(""),
  value_delta: z.string().default(""),
  recommendation: CollabRecommendationSchema.default("go"),
  suggested_owners: z.array(z.string()).default([]),
});
export type CollabVerdict = z.infer<typeof CollabVerdictSchema>;

export const CollabMessageSchema = z.object({
  id: z.string(),
  thread_id: z.string().default("main"),
  sender: z.string(),
  source: CollabSourceSchema.default("web"),
  device_name: z.string().nullable().default(null),
  mentions: z.array(z.string()).default([]),
  stage: CollabStageSchema.default("proposal"),
  dispatch_status: CollabDispatchStatusSchema.default("none"),
  dispatch_error: z.string().nullable().default(null),
  reply_to_id: z.string().nullable().default(null),
  metadata: CollabMetadataSchema.nullable().default(null),
  content: z.string(),
  verdict: CollabVerdictSchema.nullable().default(null),
  linked_task_id: z.string().nullable().default(null),
  created_at: z.string(),
});
export type CollabMessage = z.infer<typeof CollabMessageSchema>;

export const CreateCollabMessageInputSchema = z.object({
  thread_id: z.string().min(1).max(120).optional().default("main"),
  sender: z.string().min(1).max(64).default("human"),
  source: CollabSourceSchema.optional().default("web"),
  device_name: z.string().max(80).nullable().optional(),
  content: z.string().min(1).max(16000),
  stage: CollabStageSchema.optional().default("proposal"),
  dispatch_status: CollabDispatchStatusSchema.optional(),
  dispatch_error: z.string().max(1000).nullable().optional(),
  reply_to_id: z.string().min(1).nullable().optional(),
  metadata: CollabMetadataSchema.nullable().optional(),
  mentions: z.array(z.string().min(1).max(64)).max(20).optional(),
  verdict: CollabVerdictSchema.nullable().optional(),
  linked_task_id: z.string().min(1).nullable().optional(),
  skip_dispatch: z.boolean().optional(),
  ...LogMetaFields,
});

export const UpdateCollabMessageInputSchema = z.object({
  dispatch_status: CollabDispatchStatusSchema.optional(),
  dispatch_error: z.string().max(1000).nullable().optional(),
  reply_to_id: z.string().min(1).nullable().optional(),
  metadata: CollabMetadataSchema.nullable().optional(),
  linked_task_id: z.string().min(1).nullable().optional(),
  stage: CollabStageSchema.optional(),
  ...LogMetaFields,
});
