import { useMemo, useState } from "react";
import { Check, Circle, Plus, Repeat } from "lucide-react";
import type { ProjectGroup, Task } from "../lib/types";
import { PRIORITY_META, RECURRENCE_LABELS, STATUS_META } from "../lib/types";
import type { Project, TaskPriority } from "@project-desk/shared";

interface TodoViewProps {
  groups: ProjectGroup[];
  projects: Project[];
  tasks: Task[];
  offline: boolean;
  onSelectTask: (task: Task) => void;
  onToggleDone: (task: Task) => void;
  onQuickAdd: (input: {
    group_id: string;
    project_id?: string | null;
    title: string;
    priority: TaskPriority;
    owner_ai?: string | null;
    status: "inbox" | "todo";
  }) => Promise<void>;
}

type TodoTab = "inbox" | "open" | "recurring" | "done";

export function TodoView({
  groups,
  projects,
  tasks,
  offline,
  onSelectTask,
  onToggleDone,
  onQuickAdd,
}: TodoViewProps) {
  const [tab, setTab] = useState<TodoTab>("open");
  const [title, setTitle] = useState("");
  const [groupId, setGroupId] = useState(groups[0]?.id ?? "");
  const [priority, setPriority] = useState<TaskPriority>("p2");
  const [ownerAi, setOwnerAi] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const effectiveGroupId = groupId || groups[0]?.id || "";

  const groupMap = useMemo(() => new Map(groups.map((g) => [g.id, g])), [groups]);
  const projectMap = useMemo(
    () => new Map(projects.map((p) => [p.id, p])),
    [projects]
  );

  const filtered = useMemo(() => {
    switch (tab) {
      case "inbox":
        return tasks.filter((t) => t.status === "inbox");
      case "open":
        return tasks.filter((t) => t.status !== "done");
      case "recurring":
        return tasks.filter((t) => Boolean(t.recurrence_rule));
      case "done":
        return tasks.filter((t) => t.status === "done");
    }
  }, [tasks, tab]);

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !effectiveGroupId || offline) return;
    setSubmitting(true);
    try {
      await onQuickAdd({
        group_id: effectiveGroupId,
        title: title.trim(),
        priority,
        owner_ai: ownerAi.trim() || null,
        status: tab === "inbox" ? "inbox" : "todo",
      });
      setTitle("");
    } finally {
      setSubmitting(false);
    }
  };

  const tabs: { key: TodoTab; label: string; count: number }[] = [
    {
      key: "open",
      label: "全部未完成",
      count: tasks.filter((t) => t.status !== "done").length,
    },
    {
      key: "inbox",
      label: "收集箱",
      count: tasks.filter((t) => t.status === "inbox").length,
    },
    {
      key: "recurring",
      label: "重复任务",
      count: tasks.filter((t) => Boolean(t.recurrence_rule)).length,
    },
    {
      key: "done",
      label: "已完成",
      count: tasks.filter((t) => t.status === "done").length,
    },
  ];

  return (
    <div className="mx-auto max-w-4xl space-y-5">
      {/* Sub-tabs */}
      <div className="flex flex-wrap gap-2">
        {tabs.map((t) => (
          <button
            key={t.key}
            onClick={() => setTab(t.key)}
            className={`inline-flex items-center gap-2 rounded-full px-3.5 py-1.5 text-sm font-medium transition ${
              tab === t.key
                ? "bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900"
                : "bg-white text-slate-600 ring-1 ring-slate-200 hover:bg-slate-50 dark:bg-slate-900 dark:text-slate-300 dark:ring-slate-800"
            }`}
          >
            {t.label}
            <span
              className={`rounded-full px-1.5 py-0.5 text-[11px] ${
                tab === t.key
                  ? "bg-white/20 text-white dark:bg-slate-900/15 dark:text-slate-900"
                  : "bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400"
              }`}
            >
              {t.count}
            </span>
          </button>
        ))}
      </div>

      {/* Quick add */}
      <form
        onSubmit={handleAdd}
        className="flex flex-col gap-2 rounded-xl border border-slate-200 bg-white p-3 shadow-sm sm:flex-row sm:items-center dark:border-slate-800 dark:bg-slate-900"
      >
        <input
          type="text"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          disabled={offline || groups.length === 0}
          placeholder={
            groups.length === 0
              ? "请先在「项目与决策」中创建一个项目组"
              : "随手记一条待办（回车直接添加）..."
          }
          className="flex-1 bg-transparent px-2 py-1.5 text-sm text-slate-900 outline-none placeholder:text-slate-400 disabled:cursor-not-allowed dark:text-slate-100"
        />
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={effectiveGroupId}
            onChange={(e) => setGroupId(e.target.value)}
            disabled={offline || groups.length === 0}
            className="rounded-lg border border-slate-200 bg-slate-50 px-2 py-1.5 text-xs text-slate-700 outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
          >
            {groups.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name}
              </option>
            ))}
          </select>
          <select
            value={priority}
            onChange={(e) => setPriority(e.target.value as TaskPriority)}
            disabled={offline}
            className="rounded-lg border border-slate-200 bg-slate-50 px-2 py-1.5 text-xs text-slate-700 outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
          >
            <option value="p0">P0</option>
            <option value="p1">P1</option>
            <option value="p2">P2</option>
            <option value="p3">P3</option>
          </select>
          <input
            type="text"
            value={ownerAi}
            onChange={(e) => setOwnerAi(e.target.value)}
            disabled={offline}
            placeholder="主责AI"
            className="w-20 rounded-lg border border-slate-200 bg-slate-50 px-2 py-1.5 text-xs text-slate-700 outline-none placeholder:text-slate-400 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
          />
          <button
            type="submit"
            disabled={offline || submitting || !title.trim() || !effectiveGroupId}
            className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white transition hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-sky-500 dark:text-slate-950"
          >
            <Plus className="h-3.5 w-3.5" />
            添加
          </button>
        </div>
      </form>

      {/* Checklist */}
      <div className="divide-y divide-slate-100 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm dark:divide-slate-800 dark:border-slate-800 dark:bg-slate-900">
        {filtered.map((task) => {
          const isDone = task.status === "done";
          const group = groupMap.get(task.group_id);
          const project = task.project_id ? projectMap.get(task.project_id) : undefined;
          const doneSubtasks = task.subtasks.filter((s) => s.done).length;
          return (
            <div
              key={task.id}
              onClick={() => onSelectTask(task)}
              className="flex cursor-pointer items-center gap-3 px-4 py-3 transition hover:bg-slate-50 dark:hover:bg-slate-800/60"
            >
              <button
                disabled={offline}
                onClick={(e) => {
                  e.stopPropagation();
                  onToggleDone(task);
                }}
                className="shrink-0 text-slate-400 transition hover:text-emerald-600 disabled:cursor-not-allowed"
              >
                {isDone ? (
                  <span className="flex h-5 w-5 items-center justify-center rounded-full bg-emerald-500 text-white">
                    <Check className="h-3 w-3" />
                  </span>
                ) : (
                  <Circle className="h-5 w-5" />
                )}
              </button>

              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`text-sm font-medium ${
                      isDone
                        ? "text-slate-400 line-through"
                        : "text-slate-900 dark:text-slate-100"
                    }`}
                  >
                    {task.title}
                  </span>
                  {task.recurrence_rule && (
                    <span className="inline-flex items-center gap-0.5 rounded bg-sky-50 px-1.5 py-0.5 text-[10px] text-sky-700 dark:bg-sky-950/60 dark:text-sky-300">
                      <Repeat className="h-2.5 w-2.5" />
                      {RECURRENCE_LABELS[task.recurrence_rule] ?? task.recurrence_rule}
                    </span>
                  )}
                </div>
                {task.next_action && !isDone && (
                  <p className="mt-0.5 truncate text-xs text-slate-500 dark:text-slate-400">
                    {task.next_action}
                  </p>
                )}
              </div>

              <div className="hidden shrink-0 items-center gap-1.5 sm:flex">
                {task.subtasks.length > 0 && (
                  <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                    {doneSubtasks}/{task.subtasks.length}
                  </span>
                )}
                {group && (
                  <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                    {group.name}
                    {project ? ` / ${project.name}` : ""}
                  </span>
                )}
                {task.owner_ai && (
                  <span className="rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300">
                    @{task.owner_ai}
                  </span>
                )}
                <span className={`rounded px-1.5 py-0.5 text-[10px] ${PRIORITY_META[task.priority].badge}`}>
                  {task.priority.toUpperCase()}
                </span>
                <span className={`rounded px-1.5 py-0.5 text-[10px] ${STATUS_META[task.status].badge}`}>
                  {STATUS_META[task.status].label}
                </span>
              </div>
            </div>
          );
        })}
        {filtered.length === 0 && (
          <div className="py-12 text-center text-sm text-slate-400">
            这里暂时没有待办
          </div>
        )}
      </div>
    </div>
  );
}
