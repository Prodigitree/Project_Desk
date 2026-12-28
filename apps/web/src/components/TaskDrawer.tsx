import { useEffect, useMemo, useState } from "react";
import { X, Trash2, Plus, ChevronDown, ChevronRight } from "lucide-react";
import type { AiLog, AppSettings, ProjectGroup, ReadableLog, Task } from "../lib/types";
import { resolveActorLabel } from "../lib/types";
import {
  dateTimeLocalInTzToIso,
  formatDateTimeInTz,
  isoToDateTimeLocalInTz,
} from "../lib/time";
import { RoundedSelect } from "./RoundedSelect";
import type {
  Project,
  RecurrenceRule,
  Subtask,
  TaskPriority,
  TaskStatus,
} from "@project-desk/shared";

interface TaskDrawerProps {
  task: Task | null;
  allTasks: Task[];
  groups: ProjectGroup[];
  projects: Project[];
  settings: AppSettings;
  offline: boolean;
  onClose: () => void;
  onSave: (id: string, updates: Partial<Task>) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
  onFetchLogs: (entityId: string) => Promise<{ readable: ReadableLog[]; ai: AiLog[] }>;
  onDispatchDevin?: (task: Task) => Promise<void>;
}

export function TaskDrawer({
  task,
  allTasks,
  groups,
  projects,
  settings,
  offline,
  onClose,
  onSave,
  onDelete,
  onFetchLogs,
  onDispatchDevin,
}: TaskDrawerProps) {
  const [title, setTitle] = useState("");
  const [groupId, setGroupId] = useState("");
  const [projectId, setProjectId] = useState("");
  const [parentId, setParentId] = useState("");
  const [status, setStatus] = useState<TaskStatus>("todo");
  const [priority, setPriority] = useState<TaskPriority>("p2");
  const [ownerAi, setOwnerAi] = useState("");
  const [nextAction, setNextAction] = useState("");
  const [blocker, setBlocker] = useState("");
  const [dueAt, setDueAt] = useState("");
  const [remindAt, setRemindAt] = useState("");
  const [recurrence, setRecurrence] = useState<RecurrenceRule | "">("");
  const [detailNotes, setDetailNotes] = useState("");
  const [subtasks, setSubtasks] = useState<Subtask[]>([]);
  const [newSubtask, setNewSubtask] = useState("");
  const [showNotes, setShowNotes] = useState(false);
  const [showLogs, setShowLogs] = useState(false);
  const [logTab, setLogTab] = useState<"readable" | "ai">("readable");
  const [logs, setLogs] = useState<{ readable: ReadableLog[]; ai: AiLog[] }>({
    readable: [],
    ai: [],
  });
  const [saving, setSaving] = useState(false);
  const [dispatchingDevin, setDispatchingDevin] = useState(false);

  useEffect(() => {
    if (!task) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [task, onClose]);

  useEffect(() => {
    if (!task) return;
    setTitle(task.title);
    setGroupId(task.group_id);
    setProjectId(task.project_id ?? "");
    setParentId(task.parent_id ?? "");
    setStatus(task.status);
    setPriority(task.priority);
    setOwnerAi(task.owner_ai ?? "");
    setNextAction(task.next_action);
    setBlocker(task.blocker);
    setDueAt(isoToDateTimeLocalInTz(task.due_at, settings.timeZone));
    setRemindAt(isoToDateTimeLocalInTz(task.remind_at, settings.timeZone));
    setRecurrence(task.recurrence_rule ?? "");
    setDetailNotes(task.detail_notes);
    setSubtasks(task.subtasks ?? []);
    setShowNotes(Boolean(task.detail_notes));
    setShowLogs(false);
    setLogTab("readable");
    setLogs({ readable: [], ai: [] });
  }, [task, settings.timeZone]);

  // Exclude self and all descendants from parent_id options to prevent cycles
  const parentOptions = useMemo(() => {
    if (!task) return [{ value: "", label: "无" }];
    const forbidden = new Set<string>([task.id]);
    let changed = true;
    while (changed) {
      changed = false;
      for (const t of allTasks) {
        if (t.parent_id && forbidden.has(t.parent_id) && !forbidden.has(t.id)) {
          forbidden.add(t.id);
          changed = true;
        }
      }
    }
    const candidates = allTasks.filter(
      (t) =>
        !forbidden.has(t.id) &&
        t.group_id === groupId &&
        (!projectId || t.project_id === projectId)
    );
    return [
      { value: "", label: "无" },
      ...candidates.map((t) => ({ value: t.id, label: t.title })),
    ];
  }, [allTasks, task, groupId, projectId]);

  const ownerOptions = useMemo(() => {
    const base = [
      { value: "", label: "未分配" },
      ...settings.actorProfiles.map((p) => ({ value: p.id, label: p.label })),
    ];
    if (
      ownerAi &&
      !base.some((o) => o.value.toLowerCase() === ownerAi.trim().toLowerCase())
    ) {
      base.push({ value: ownerAi, label: resolveActorLabel(ownerAi, settings.actorProfiles) });
    }
    return base;
  }, [settings.actorProfiles, ownerAi]);

  if (!task) return null;

  const groupProjects = projects.filter((p) => p.group_id === groupId);

  const handleSave = async () => {
    if (!title.trim() || offline) return;
    setSaving(true);
    try {
      await onSave(task.id, {
        title: title.trim(),
        group_id: groupId,
        project_id: projectId || null,
        parent_id: parentId || null,
        status,
        priority,
        owner_ai: ownerAi.trim() || null,
        next_action: nextAction.trim(),
        blocker: blocker.trim(),
        due_at: dueAt ? dateTimeLocalInTzToIso(dueAt, settings.timeZone) : null,
        remind_at: remindAt ? dateTimeLocalInTzToIso(remindAt, settings.timeZone) : null,
        recurrence_rule: recurrence ? (recurrence as RecurrenceRule) : null,
        detail_notes: detailNotes,
        subtasks,
      });
      onClose();
    } finally {
      setSaving(false);
    }
  };

  const toggleLogs = async () => {
    const next = !showLogs;
    setShowLogs(next);
    if (next && !offline) {
      const fetched = await onFetchLogs(task.id);
      setLogs(fetched);
    }
  };

  return (
    <aside
      className="animate-desk-pop-in fixed right-5 top-5 bottom-5 z-50 flex w-[calc(100vw-2.5rem)] max-w-[440px] flex-col overflow-hidden rounded-2xl border border-desk-border bg-desk-surface/95 shadow-2xl backdrop-blur-xl"
    >
      <div className="flex items-center justify-between border-b border-desk-border px-5 py-3.5">
          <span className="text-sm font-semibold text-slate-800 dark:text-slate-100">
            任务详情
          </span>
          <div className="flex items-center gap-2">
            {!offline && (
              <button
                onClick={async () => {
                  await onDelete(task.id);
                  onClose();
                }}
                className="rounded p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                title="删除任务"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            )}
            <button
              onClick={onClose}
              className="rounded p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="scrollbar-thin flex-1 space-y-4 overflow-y-auto p-5 text-sm">
          <div>
            <label className="mb-1 block text-xs text-slate-500">短标题</label>
            <input
              value={title}
              disabled={offline}
              onChange={(e) => setTitle(e.target.value)}
              className="w-full rounded-lg border border-slate-200 px-3 py-2 font-medium outline-none focus:ring-2 focus:ring-sky-500 dark:border-slate-700 dark:bg-slate-800"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs text-slate-500">状态</label>
              <RoundedSelect
                className="w-full"
                size="md"
                value={status}
                onChange={(v) => setStatus(v as TaskStatus)}
                options={[
                  { value: "inbox", label: "收集箱" },
                  { value: "todo", label: "待办" },
                  { value: "in_progress", label: "进行中" },
                  { value: "blocked", label: "已阻塞" },
                  { value: "review", label: "待验收" },
                  { value: "done", label: "已完成" },
                ]}
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-slate-500">优先级</label>
              <RoundedSelect
                className="w-full"
                size="md"
                value={priority}
                onChange={(v) => setPriority(v as TaskPriority)}
                options={[
                  { value: "p0", label: "P0 紧急" },
                  { value: "p1", label: "P1 高" },
                  { value: "p2", label: "P2 中" },
                  { value: "p3", label: "P3 低" },
                ]}
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-slate-500">项目组</label>
              <RoundedSelect
                className="w-full"
                size="md"
                value={groupId}
                onChange={(v) => {
                  setGroupId(v);
                  setProjectId("");
                  setParentId("");
                }}
                options={groups.map((g) => ({ value: g.id, label: g.name }))}
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-slate-500">关联项目</label>
              <RoundedSelect
                className="w-full"
                size="md"
                value={projectId}
                onChange={(v) => {
                  setProjectId(v);
                  setParentId("");
                }}
                options={[
                  { value: "", label: "不关联" },
                  ...groupProjects.map((p) => ({ value: p.id, label: p.name })),
                ]}
              />
            </div>
            <div className="col-span-2">
              <label className="mb-1 block text-xs text-slate-500">父级任务</label>
              <RoundedSelect
                className="w-full"
                size="md"
                value={parentId}
                onChange={setParentId}
                options={parentOptions}
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-slate-500">主责 AI</label>
              <RoundedSelect
                className="w-full"
                size="md"
                value={ownerAi}
                onChange={setOwnerAi}
                options={ownerOptions}
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-slate-500">重复规则</label>
              <RoundedSelect
                className="w-full"
                size="md"
                value={recurrence}
                onChange={(v) => setRecurrence(v as RecurrenceRule | "")}
                options={[
                  { value: "", label: "不重复" },
                  { value: "daily", label: "每日" },
                  { value: "workdays", label: "仅工作日" },
                  { value: "weekly", label: "每周" },
                  { value: "monthly", label: "每月" },
                ]}
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-slate-500">
                截止时间
              </label>
              <input
                type="datetime-local"
                value={dueAt}
                disabled={offline}
                onChange={(e) => setDueAt(e.target.value)}
                className="w-full rounded-xl border border-slate-200 px-2.5 py-2 text-xs outline-none dark:border-slate-700 dark:bg-slate-800"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-slate-500">
                提醒时间
              </label>
              <input
                type="datetime-local"
                value={remindAt}
                disabled={offline}
                onChange={(e) => setRemindAt(e.target.value)}
                className="w-full rounded-xl border border-slate-200 px-2.5 py-2 text-xs outline-none dark:border-slate-700 dark:bg-slate-800"
              />
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs text-slate-500">下一步</label>
            <input
              value={nextAction}
              disabled={offline}
              onChange={(e) => setNextAction(e.target.value)}
              placeholder="填写下一步动作"
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs outline-none focus:ring-2 focus:ring-sky-500 dark:border-slate-700 dark:bg-slate-800"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs text-slate-500">当前卡点</label>
            <input
              value={blocker}
              disabled={offline}
              onChange={(e) => setBlocker(e.target.value)}
              placeholder="记录当前阻塞原因"
              className="w-full rounded-lg border border-rose-200 px-3 py-2 text-xs outline-none focus:ring-2 focus:ring-rose-500 dark:border-rose-900 dark:bg-slate-800"
            />
          </div>

          {/* Subtasks */}
          <div>
            <label className="mb-1.5 block text-xs text-slate-500">
              子任务 ({subtasks.filter((s) => s.done).length}/{subtasks.length})
            </label>
            <div className="space-y-1.5">
              {subtasks.map((s) => (
                <div key={s.id} className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={s.done}
                    disabled={offline}
                    onChange={() =>
                      setSubtasks((prev) =>
                        prev.map((x) => (x.id === s.id ? { ...x, done: !x.done } : x))
                      )
                    }
                  />
                  <span className={`flex-1 text-xs ${s.done ? "text-slate-400 line-through" : ""}`}>
                    {s.title}
                  </span>
                  {!offline && (
                    <button
                      onClick={() =>
                        setSubtasks((prev) => prev.filter((x) => x.id !== s.id))
                      }
                      className="text-slate-400 hover:text-rose-500"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              ))}
              {!offline && (
                <div className="flex gap-2 pt-1">
                  <input
                    value={newSubtask}
                    onChange={(e) => setNewSubtask(e.target.value)}
                    placeholder="添加子任务..."
                    className="flex-1 rounded border border-slate-200 px-2 py-1 text-xs outline-none dark:border-slate-700 dark:bg-slate-800"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      if (!newSubtask.trim()) return;
                      setSubtasks((prev) => [
                        ...prev,
                        { id: crypto.randomUUID(), title: newSubtask.trim(), done: false },
                      ]);
                      setNewSubtask("");
                    }}
                    className="rounded bg-slate-100 px-2 py-1 text-xs text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-200"
                  >
                    <Plus className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* Collapsible detail notes */}
          <div className="rounded-lg border border-slate-200 dark:border-slate-800">
            <button
              type="button"
              onClick={() => setShowNotes((v) => !v)}
              className="flex w-full items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-600 dark:text-slate-300"
            >
              {showNotes ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
              详细备注
            </button>
            {showNotes && (
              <div className="border-t border-slate-200 p-2 dark:border-slate-800">
                <textarea
                  value={detailNotes}
                  disabled={offline}
                  onChange={(e) => setDetailNotes(e.target.value)}
                  rows={5}
                  placeholder="补充说明或参考链接..."
                  className="w-full rounded border border-slate-200 p-2 text-xs outline-none dark:border-slate-700 dark:bg-slate-800"
                />
              </div>
            )}
          </div>

          {/* Collapsible entity logs */}
          <div className="rounded-lg border border-slate-200 dark:border-slate-800">
            <button
              type="button"
              onClick={toggleLogs}
              className="flex w-full items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-600 dark:text-slate-300"
            >
              {showLogs ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
              变更记录
            </button>
            {showLogs && (
              <div className="space-y-2 border-t border-slate-200 p-3 text-xs dark:border-slate-800">
                <div className="flex gap-1 rounded-lg bg-slate-100 p-0.5 text-[11px] dark:bg-slate-800">
                  <button
                    type="button"
                    onClick={() => setLogTab("readable")}
                    className={`flex-1 rounded-md py-1 font-medium transition ${
                      logTab === "readable"
                        ? "bg-white text-slate-900 shadow-sm dark:bg-slate-900 dark:text-slate-100"
                        : "text-slate-500"
                    }`}
                  >
                    可读日志 ({logs.readable.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setLogTab("ai")}
                    className={`flex-1 rounded-md py-1 font-medium transition ${
                      logTab === "ai"
                        ? "bg-white text-slate-900 shadow-sm dark:bg-slate-900 dark:text-slate-100"
                        : "text-slate-500"
                    }`}
                  >
                    原始 AI JSON ({logs.ai.length})
                  </button>
                </div>

                {logTab === "readable" ? (
                  <>
                    {logs.readable.map((l) => (
                      <div key={l.id} className="text-slate-600 dark:text-slate-300">
                        <span className="font-mono text-[10px] text-slate-400">
                          {formatDateTimeInTz(l.created_at, settings.timeZone, "short")}
                        </span>{" "}
                        · <span className="font-medium">{resolveActorLabel(l.actor, settings.actorProfiles)}</span> · {l.summary}
                      </div>
                    ))}
                    {logs.readable.length === 0 && (
                      <div className="text-slate-400">暂无记录</div>
                    )}
                  </>
                ) : (
                  <>
                    {logs.ai.map((l) => (
                      <div
                        key={l.id}
                        className="rounded-lg bg-slate-950 p-2 font-mono text-[10px] text-slate-200"
                      >
                        <div className="mb-1 text-slate-400">
                          {formatDateTimeInTz(l.created_at, settings.timeZone, "short")} · {l.action} ·{" "}
                          {resolveActorLabel(l.actor, settings.actorProfiles)}
                        </div>
                        <pre className="max-h-36 overflow-auto whitespace-pre-wrap break-all">
                          {JSON.stringify(
                            {
                              before: l.before_json ? JSON.parse(l.before_json) : null,
                              after: l.after_json ? JSON.parse(l.after_json) : null,
                            },
                            null,
                            2
                          )}
                        </pre>
                      </div>
                    ))}
                    {logs.ai.length === 0 && (
                      <div className="text-slate-400">暂无原始 AI 日志</div>
                    )}
                  </>
                )}
              </div>
            )}
          </div>
        </div>

        <div className="flex items-center justify-between gap-2 border-t border-slate-200 px-5 py-3 dark:border-slate-800">
          <div>
            {!offline && Boolean(settings.devinApiKey.trim()) && onDispatchDevin && (
              <button
                type="button"
                disabled={dispatchingDevin}
                onClick={async () => {
                  setDispatchingDevin(true);
                  try {
                    await onDispatchDevin(task);
                    onClose();
                  } finally {
                    setDispatchingDevin(false);
                  }
                }}
                className="rounded-lg border border-indigo-300 bg-indigo-50 px-3 py-2 text-xs font-medium text-indigo-700 hover:bg-indigo-100 disabled:opacity-50 dark:border-indigo-800 dark:bg-indigo-950/60 dark:text-indigo-300"
              >
                {dispatchingDevin ? "派发中..." : "派给 Devin 执行"}
              </button>
            )}
          </div>
          <div className="flex items-center gap-2">
          <button
            onClick={onClose}
            className="rounded-lg px-4 py-2 text-xs font-medium text-slate-600 hover:bg-slate-100 dark:text-slate-300"
          >
            关闭
          </button>
          <button
            disabled={offline || saving}
            onClick={handleSave}
            className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50 dark:bg-sky-500 dark:text-slate-950"
          >
            {saving ? "保存中..." : "保存修改"}
          </button>
          </div>
        </div>
    </aside>
  );
}
