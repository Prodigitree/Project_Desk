import { useEffect, useState } from "react";
import { X, Trash2, Plus, ChevronDown, ChevronRight } from "lucide-react";
import type { AiLog, ProjectGroup, ReadableLog, Task } from "../lib/types";
import type {
  Project,
  RecurrenceRule,
  Subtask,
  TaskPriority,
  TaskStatus,
} from "@project-desk/shared";

interface TaskDrawerProps {
  task: Task | null;
  groups: ProjectGroup[];
  projects: Project[];
  offline: boolean;
  onClose: () => void;
  onSave: (id: string, updates: Partial<Task>) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
  onFetchLogs: (entityId: string) => Promise<{ readable: ReadableLog[]; ai: AiLog[] }>;
}

export function TaskDrawer({
  task,
  groups,
  projects,
  offline,
  onClose,
  onSave,
  onDelete,
  onFetchLogs,
}: TaskDrawerProps) {
  const [title, setTitle] = useState("");
  const [groupId, setGroupId] = useState("");
  const [projectId, setProjectId] = useState("");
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
  const [logs, setLogs] = useState<{ readable: ReadableLog[]; ai: AiLog[] }>({
    readable: [],
    ai: [],
  });
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!task) return;
    setTitle(task.title);
    setGroupId(task.group_id);
    setProjectId(task.project_id ?? "");
    setStatus(task.status);
    setPriority(task.priority);
    setOwnerAi(task.owner_ai ?? "");
    setNextAction(task.next_action);
    setBlocker(task.blocker);
    setDueAt(task.due_at ? task.due_at.slice(0, 16) : "");
    setRemindAt(task.remind_at ? task.remind_at.slice(0, 16) : "");
    setRecurrence(task.recurrence_rule ?? "");
    setDetailNotes(task.detail_notes);
    setSubtasks(task.subtasks ?? []);
    setShowNotes(Boolean(task.detail_notes));
    setShowLogs(false);
    setLogs({ readable: [], ai: [] });
  }, [task]);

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
        status,
        priority,
        owner_ai: ownerAi.trim() || null,
        next_action: nextAction.trim(),
        blocker: blocker.trim(),
        due_at: dueAt ? new Date(dueAt).toISOString() : null,
        remind_at: remindAt ? new Date(remindAt).toISOString() : null,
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
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-950/30 backdrop-blur-[1px]" onClick={onClose}>
      <div
        className="flex h-full w-full max-w-lg flex-col bg-white shadow-2xl dark:bg-slate-900"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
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
              <select
                value={status}
                disabled={offline}
                onChange={(e) => setStatus(e.target.value as TaskStatus)}
                className="w-full rounded-lg border border-slate-200 px-2.5 py-2 text-xs outline-none dark:border-slate-700 dark:bg-slate-800"
              >
                <option value="inbox">收集箱</option>
                <option value="todo">待办</option>
                <option value="in_progress">进行中</option>
                <option value="blocked">已阻塞</option>
                <option value="review">待验收</option>
                <option value="done">已完成</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs text-slate-500">优先级</label>
              <select
                value={priority}
                disabled={offline}
                onChange={(e) => setPriority(e.target.value as TaskPriority)}
                className="w-full rounded-lg border border-slate-200 px-2.5 py-2 text-xs outline-none dark:border-slate-700 dark:bg-slate-800"
              >
                <option value="p0">P0 紧急</option>
                <option value="p1">P1 高</option>
                <option value="p2">P2 中</option>
                <option value="p3">P3 低</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs text-slate-500">项目组</label>
              <select
                value={groupId}
                disabled={offline}
                onChange={(e) => {
                  setGroupId(e.target.value);
                  setProjectId("");
                }}
                className="w-full rounded-lg border border-slate-200 px-2.5 py-2 text-xs outline-none dark:border-slate-700 dark:bg-slate-800"
              >
                {groups.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs text-slate-500">关联项目</label>
              <select
                value={projectId}
                disabled={offline}
                onChange={(e) => setProjectId(e.target.value)}
                className="w-full rounded-lg border border-slate-200 px-2.5 py-2 text-xs outline-none dark:border-slate-700 dark:bg-slate-800"
              >
                <option value="">不关联</option>
                {groupProjects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs text-slate-500">主责 AI</label>
              <input
                value={ownerAi}
                disabled={offline}
                onChange={(e) => setOwnerAi(e.target.value)}
                placeholder="antigravity / gemini / codex / claude / human"
                className="w-full rounded-lg border border-slate-200 px-2.5 py-2 text-xs outline-none dark:border-slate-700 dark:bg-slate-800"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-slate-500">重复规则</label>
              <select
                value={recurrence}
                disabled={offline}
                onChange={(e) => setRecurrence(e.target.value as RecurrenceRule | "")}
                className="w-full rounded-lg border border-slate-200 px-2.5 py-2 text-xs outline-none dark:border-slate-700 dark:bg-slate-800"
              >
                <option value="">不重复</option>
                <option value="daily">每日</option>
                <option value="workdays">仅工作日</option>
                <option value="weekly">每周</option>
                <option value="monthly">每月</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs text-slate-500">截止时间</label>
              <input
                type="datetime-local"
                value={dueAt}
                disabled={offline}
                onChange={(e) => setDueAt(e.target.value)}
                className="w-full rounded-lg border border-slate-200 px-2 py-2 text-xs outline-none dark:border-slate-700 dark:bg-slate-800"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-slate-500">提醒时间</label>
              <input
                type="datetime-local"
                value={remindAt}
                disabled={offline}
                onChange={(e) => setRemindAt(e.target.value)}
                className="w-full rounded-lg border border-slate-200 px-2 py-2 text-xs outline-none dark:border-slate-700 dark:bg-slate-800"
              />
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs text-slate-500">一句话下一步</label>
            <input
              value={nextAction}
              disabled={offline}
              onChange={(e) => setNextAction(e.target.value)}
              placeholder="只写最核心的下一步动作"
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs outline-none focus:ring-2 focus:ring-sky-500 dark:border-slate-700 dark:bg-slate-800"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs text-slate-500">当前卡点（如有）</label>
            <input
              value={blocker}
              disabled={offline}
              onChange={(e) => setBlocker(e.target.value)}
              placeholder="填写后会高亮显示在看板卡片上"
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
              详细背景备注（默认折叠，不干扰看板）
            </button>
            {showNotes && (
              <div className="border-t border-slate-200 p-2 dark:border-slate-800">
                <textarea
                  value={detailNotes}
                  disabled={offline}
                  onChange={(e) => setDetailNotes(e.target.value)}
                  rows={5}
                  placeholder="AI 推导过程、长段分析、参考链接等放这里..."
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
              变更记录（可读日志 + AI 原始轨迹）
            </button>
            {showLogs && (
              <div className="space-y-2 border-t border-slate-200 p-3 text-xs dark:border-slate-800">
                {logs.readable.map((l) => (
                  <div key={l.id} className="text-slate-600 dark:text-slate-300">
                    <span className="font-mono text-[10px] text-slate-400">
                      {l.created_at.replace("T", " ").slice(5, 16)}
                    </span>{" "}
                    · <span className="font-medium">{l.actor}</span> · {l.summary}
                  </div>
                ))}
                {logs.readable.length === 0 && (
                  <div className="text-slate-400">暂无记录</div>
                )}
              </div>
            )}
          </div>
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-slate-200 px-5 py-3 dark:border-slate-800">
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
    </div>
  );
}
