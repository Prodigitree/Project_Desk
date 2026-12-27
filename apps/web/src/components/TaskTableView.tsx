import { useMemo, useState } from "react";
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronRight,
  Circle,
  Columns3,
  Plus,
  Repeat,
  Search,
} from "lucide-react";
import type { AppSettings, ProjectGroup, Task } from "../lib/types";
import { PRIORITY_META, RECURRENCE_LABELS, STATUS_META } from "../lib/types";
import type {
  Project,
  TaskPriority,
  TaskStatus,
} from "@project-desk/shared";

interface TaskTableViewProps {
  groups: ProjectGroup[];
  projects: Project[];
  tasks: Task[];
  settings: AppSettings;
  offline: boolean;
  onSelectTask: (task: Task) => void;
  onUpdateTask: (id: string, patch: Partial<Task>) => Promise<void>;
  onCreateTask: (input: {
    group_id: string;
    project_id?: string | null;
    title: string;
    status?: TaskStatus;
    priority?: TaskPriority;
    owner_ai?: string | null;
  }) => Promise<void>;
}

type GroupBy = "project" | "group" | "owner" | "status" | "none";
type SortBy = "priority" | "updated" | "due";
type StatusFilter = "open" | "all" | "inbox" | "in_progress" | "blocked" | "done";

const PRIORITY_RANK: Record<TaskPriority, number> = {
  p0: 0,
  p1: 1,
  p2: 2,
  p3: 3,
};

const DENSITY_ROW_PY: Record<AppSettings["density"], string> = {
  comfortable: "py-3",
  normal: "py-2",
  compact: "py-1.5",
};

export function TaskTableView({
  groups,
  projects,
  tasks,
  settings,
  offline,
  onSelectTask,
  onUpdateTask,
  onCreateTask,
}: TaskTableViewProps) {
  const [groupBy, setGroupBy] = useState<GroupBy>("project");
  const [sortBy, setSortBy] = useState<SortBy>("priority");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("open");
  const [selectedGroupIds, setSelectedGroupIds] = useState<string[]>([]);
  const [ownerFilter, setOwnerFilter] = useState<string>("all");
  const [query, setQuery] = useState("");
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const [colMenuOpen, setColMenuOpen] = useState(false);
  const [visibleCols, setVisibleCols] = useState({
    priority: true,
    owner: true,
    scope: true,
    nextAction: true,
    due: true,
  });

  // Inline add row state keyed by section key
  const [quickDrafts, setQuickDrafts] = useState<Record<string, string>>({});

  const groupMap = useMemo(() => new Map(groups.map((g) => [g.id, g])), [groups]);
  const projectMap = useMemo(() => new Map(projects.map((p) => [p.id, p])), [projects]);

  const ownerOptions = useMemo(() => {
    const set = new Set<string>(settings.aiActors);
    for (const t of tasks) {
      if (t.owner_ai) set.add(t.owner_ai);
    }
    return Array.from(set);
  }, [settings.aiActors, tasks]);

  const toggleGroupFilter = (id: string) => {
    setSelectedGroupIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const filteredTasks = useMemo(() => {
    const q = query.trim().toLowerCase();
    return tasks
      .filter((t) => {
        if (statusFilter === "open" && t.status === "done") return false;
        if (
          statusFilter !== "open" &&
          statusFilter !== "all" &&
          t.status !== statusFilter
        ) {
          return false;
        }
        if (selectedGroupIds.length > 0 && !selectedGroupIds.includes(t.group_id)) {
          return false;
        }
        if (ownerFilter !== "all") {
          if (ownerFilter === "none") return !t.owner_ai;
          if (t.owner_ai !== ownerFilter) return false;
        }
        if (q) {
          const hay = `${t.title} ${t.next_action} ${t.blocker} ${t.owner_ai ?? ""}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => {
        if (sortBy === "priority") {
          const pDiff = PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority];
          if (pDiff !== 0) return pDiff;
          return a.sort_order - b.sort_order;
        }
        if (sortBy === "due") {
          if (!a.due_at && !b.due_at) return 0;
          if (!a.due_at) return 1;
          if (!b.due_at) return -1;
          return a.due_at.localeCompare(b.due_at);
        }
        return b.updated_at.localeCompare(a.updated_at);
      });
  }, [tasks, statusFilter, selectedGroupIds, ownerFilter, query, sortBy]);

  const sections = useMemo(() => {
    const buckets = new Map<
      string,
      {
        key: string;
        label: string;
        color?: string;
        tasks: Task[];
        defaultGroupId: string;
        defaultProjectId: string | null;
        defaultOwnerAi: string | null;
        defaultStatus: TaskStatus;
      }
    >();

    const fallbackGroupId = selectedGroupIds[0] ?? groups[0]?.id ?? "";

    const ensureBucket = (
      key: string,
      label: string,
      meta: {
        color?: string;
        defaultGroupId?: string;
        defaultProjectId?: string | null;
        defaultOwnerAi?: string | null;
        defaultStatus?: TaskStatus;
      } = {}
    ) => {
      if (!buckets.has(key)) {
        buckets.set(key, {
          key,
          label,
          color: meta.color,
          tasks: [],
          defaultGroupId: meta.defaultGroupId ?? fallbackGroupId,
          defaultProjectId: meta.defaultProjectId ?? null,
          defaultOwnerAi: meta.defaultOwnerAi ?? null,
          defaultStatus: meta.defaultStatus ?? "todo",
        });
      }
      return buckets.get(key)!;
    };

    if (groupBy === "none") {
      const b = ensureBucket("all", "全部任务");
      b.tasks = filteredTasks;
      return [b];
    }

    for (const t of filteredTasks) {
      if (groupBy === "project") {
        const g = groupMap.get(t.group_id);
        const p = t.project_id ? projectMap.get(t.project_id) : undefined;
        const key = p ? `p:${p.id}` : `g:${t.group_id}:none`;
        const label = p
          ? `${g ? `${g.name} / ` : ""}${p.name}`
          : `${g?.name ?? "未分组"} / 未关联项目`;
        ensureBucket(key, label, {
          color: g?.color,
          defaultGroupId: t.group_id,
          defaultProjectId: p?.id ?? null,
        }).tasks.push(t);
      } else if (groupBy === "group") {
        const g = groupMap.get(t.group_id);
        ensureBucket(`g:${t.group_id}`, g?.name ?? "未分组", {
          color: g?.color,
          defaultGroupId: t.group_id,
        }).tasks.push(t);
      } else if (groupBy === "owner") {
        const owner = t.owner_ai || "未分配";
        ensureBucket(`o:${owner}`, t.owner_ai ? `@${t.owner_ai}` : "未分配", {
          defaultOwnerAi: t.owner_ai,
        }).tasks.push(t);
      } else if (groupBy === "status") {
        ensureBucket(`s:${t.status}`, STATUS_META[t.status].label, {
          defaultStatus: t.status,
        }).tasks.push(t);
      }
    }

    return Array.from(buckets.values());
  }, [filteredTasks, groupBy, groupMap, projectMap, groups, selectedGroupIds]);

  const rowPy = DENSITY_ROW_PY[settings.density];

  const handleQuickAdd = async (sectionKey: string, defaults: {
    group_id: string;
    project_id: string | null;
    owner_ai: string | null;
    status: TaskStatus;
  }) => {
    const title = (quickDrafts[sectionKey] ?? "").trim();
    if (!title || !defaults.group_id || offline) return;
    await onCreateTask({
      group_id: defaults.group_id,
      project_id: defaults.project_id,
      title,
      owner_ai: defaults.owner_ai,
      status: defaults.status === "done" ? "todo" : defaults.status,
    });
    setQuickDrafts((prev) => ({ ...prev, [sectionKey]: "" }));
  };

  return (
    <div className="space-y-4">
      {/* Multi-dimensional toolbar */}
      <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-3.5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          {/* Search */}
          <div className="relative min-w-[200px] flex-1 max-w-sm">
            <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜索任务标题、下一步或卡点..."
              className="w-full rounded-lg border border-slate-200 bg-slate-50 py-1.5 pl-8 pr-3 text-xs outline-none focus:border-sky-500 focus:bg-white dark:border-slate-700 dark:bg-slate-800"
            />
          </div>

          {/* Controls */}
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <select
              value={groupBy}
              onChange={(e) => setGroupBy(e.target.value as GroupBy)}
              className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 outline-none dark:border-slate-700 dark:bg-slate-800"
            >
              <option value="project">分组：按项目</option>
              <option value="group">分组：按项目组</option>
              <option value="owner">分组：按主责 AI</option>
              <option value="status">分组：按状态</option>
              <option value="none">分组：不分组</option>
            </select>

            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as StatusFilter)}
              className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 outline-none dark:border-slate-700 dark:bg-slate-800"
            >
              <option value="open">状态：未完成</option>
              <option value="all">状态：全部</option>
              <option value="in_progress">仅进行中</option>
              <option value="blocked">仅已阻塞</option>
              <option value="inbox">仅收集箱</option>
              <option value="done">仅已完成</option>
            </select>

            <select
              value={ownerFilter}
              onChange={(e) => setOwnerFilter(e.target.value)}
              className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 outline-none dark:border-slate-700 dark:bg-slate-800"
            >
              <option value="all">AI：全部</option>
              <option value="none">未分配</option>
              {ownerOptions.map((o) => (
                <option key={o} value={o}>
                  {o}
                </option>
              ))}
            </select>

            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as SortBy)}
              className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 outline-none dark:border-slate-700 dark:bg-slate-800"
            >
              <option value="priority">排序：优先级</option>
              <option value="updated">排序：最近更新</option>
              <option value="due">排序：截止时间</option>
            </select>

            <div className="relative">
              <button
                onClick={() => setColMenuOpen((v) => !v)}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              >
                <Columns3 className="h-3.5 w-3.5" />
                列
              </button>
              {colMenuOpen && (
                <div className="absolute right-0 top-9 z-20 w-40 rounded-lg border border-slate-200 bg-white p-2 shadow-lg dark:border-slate-700 dark:bg-slate-900">
                  {(
                    [
                      ["priority", "优先级"],
                      ["owner", "主责 AI"],
                      ["scope", "项目归属"],
                      ["nextAction", "下一步 / 卡点"],
                      ["due", "截止 / 重复"],
                    ] as const
                  ).map(([key, label]) => (
                    <label
                      key={key}
                      className="flex cursor-pointer items-center gap-2 rounded px-2 py-1 text-xs hover:bg-slate-100 dark:hover:bg-slate-800"
                    >
                      <input
                        type="checkbox"
                        checked={visibleCols[key]}
                        onChange={() =>
                          setVisibleCols((prev) => ({ ...prev, [key]: !prev[key] }))
                        }
                      />
                      {label}
                    </label>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Project group pills */}
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            onClick={() => setSelectedGroupIds([])}
            className={`rounded-full px-3 py-1 text-xs font-medium transition ${
              selectedGroupIds.length === 0
                ? "bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900"
                : "bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300"
            }`}
          >
            全部项目组
          </button>
          {groups.map((g) => {
            const active = selectedGroupIds.includes(g.id);
            return (
              <button
                key={g.id}
                onClick={() => toggleGroupFilter(g.id)}
                className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium transition ${
                  active
                    ? "bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900"
                    : "bg-slate-50 text-slate-700 ring-1 ring-slate-200 hover:bg-slate-100 dark:bg-slate-800/60 dark:text-slate-300 dark:ring-slate-700"
                }`}
              >
                <span
                  className="h-2 w-2 rounded-full"
                  style={{ backgroundColor: g.color || "#64748b" }}
                />
                {g.name}
              </button>
            );
          })}
          <span className="ml-auto text-[11px] text-slate-400">
            共 {filteredTasks.length} 条任务
          </span>
        </div>
      </div>

      {/* Multi-dimensional table sections */}
      {sections.map((section) => (
        <section
          key={section.key}
          className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900"
        >
          <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50/80 px-4 py-2.5 dark:border-slate-800 dark:bg-slate-800/50">
            <div className="flex items-center gap-2">
              {section.color && (
                <span
                  className="h-2.5 w-2.5 rounded-full"
                  style={{ backgroundColor: section.color }}
                />
              )}
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                {section.label}
              </h3>
              <span className="rounded-full bg-slate-200/80 px-2 py-0.5 text-[11px] font-medium text-slate-600 dark:bg-slate-700 dark:text-slate-300">
                {section.tasks.length}
              </span>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-slate-100 text-[11px] font-medium text-slate-500 dark:border-slate-800 dark:text-slate-400">
                  <th className="w-10 px-3 py-2 text-center">完成</th>
                  <th className="min-w-[240px] px-3 py-2">任务标题</th>
                  <th className="w-28 px-2 py-2">状态</th>
                  {visibleCols.owner && <th className="w-32 px-2 py-2">主责 AI</th>}
                  {visibleCols.priority && <th className="w-24 px-2 py-2">优先级</th>}
                  {visibleCols.scope && <th className="w-36 px-2 py-2">归属</th>}
                  {visibleCols.nextAction && <th className="min-w-[220px] px-3 py-2">下一步 / 卡点</th>}
                  {visibleCols.due && <th className="w-28 px-2 py-2">截止 / 重复</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                {section.tasks.map((task) => {
                  const isDone = task.status === "done";
                  const hasSub = task.subtasks.length > 0;
                  const expanded = Boolean(expandedIds[task.id]);
                  const g = groupMap.get(task.group_id);
                  const p = task.project_id ? projectMap.get(task.project_id) : undefined;
                  const doneSub = task.subtasks.filter((s) => s.done).length;

                  return (
                    <>
                      <tr
                        key={task.id}
                        className="group transition hover:bg-slate-50/90 dark:hover:bg-slate-800/40"
                      >
                        <td className={`px-3 text-center ${rowPy}`}>
                          <button
                            disabled={offline}
                            onClick={() =>
                              void onUpdateTask(task.id, {
                                status: isDone ? "todo" : "done",
                              })
                            }
                            className="inline-flex items-center justify-center text-slate-300 transition hover:text-emerald-600 disabled:cursor-not-allowed"
                          >
                            {isDone ? (
                              <span className="flex h-4 w-4 items-center justify-center rounded-full bg-emerald-500 text-white">
                                <Check className="h-2.5 w-2.5" />
                              </span>
                            ) : (
                              <Circle className="h-4 w-4" />
                            )}
                          </button>
                        </td>

                        <td className={`px-3 ${rowPy}`}>
                          <div className="flex items-center gap-1.5">
                            {hasSub ? (
                              <button
                                onClick={() =>
                                  setExpandedIds((prev) => ({
                                    ...prev,
                                    [task.id]: !prev[task.id],
                                  }))
                                }
                                className="rounded p-0.5 text-slate-400 hover:bg-slate-200 dark:hover:bg-slate-700"
                              >
                                {expanded ? (
                                  <ChevronDown className="h-3.5 w-3.5" />
                                ) : (
                                  <ChevronRight className="h-3.5 w-3.5" />
                                )}
                              </button>
                            ) : (
                              <span className="w-4" />
                            )}
                            <button
                              onClick={() => onSelectTask(task)}
                              className={`text-left text-[13.5px] font-medium hover:text-sky-600 dark:hover:text-sky-400 ${
                                isDone
                                  ? "text-slate-400 line-through"
                                  : "text-slate-900 dark:text-slate-100"
                              }`}
                            >
                              {task.title}
                            </button>
                            {hasSub && (
                              <span className="shrink-0 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-500 dark:bg-slate-800 dark:text-slate-400">
                                {doneSub}/{task.subtasks.length}
                              </span>
                            )}
                          </div>
                        </td>

                        <td className={`px-2 ${rowPy}`}>
                          <select
                            disabled={offline}
                            value={task.status}
                            onChange={(e) =>
                              void onUpdateTask(task.id, {
                                status: e.target.value as TaskStatus,
                              })
                            }
                            className={`rounded-md px-2 py-1 text-[11px] font-medium outline-none ${STATUS_META[task.status].badge}`}
                          >
                            <option value="inbox">收集箱</option>
                            <option value="todo">待办</option>
                            <option value="in_progress">进行中</option>
                            <option value="blocked">已阻塞</option>
                            <option value="review">待验收</option>
                            <option value="done">已完成</option>
                          </select>
                        </td>

                        {visibleCols.owner && (
                          <td className={`px-2 ${rowPy}`}>
                            <select
                              disabled={offline}
                              value={task.owner_ai ?? ""}
                              onChange={(e) =>
                                void onUpdateTask(task.id, {
                                  owner_ai: e.target.value || null,
                                })
                              }
                              className="w-full rounded-md border border-transparent bg-transparent px-1.5 py-1 text-xs text-slate-700 outline-none hover:border-slate-200 focus:border-sky-500 dark:text-slate-300 dark:hover:border-slate-700"
                            >
                              <option value="">未分配</option>
                              {ownerOptions.map((o) => (
                                <option key={o} value={o}>
                                  {o}
                                </option>
                              ))}
                            </select>
                          </td>
                        )}

                        {visibleCols.priority && (
                          <td className={`px-2 ${rowPy}`}>
                            <select
                              disabled={offline}
                              value={task.priority}
                              onChange={(e) =>
                                void onUpdateTask(task.id, {
                                  priority: e.target.value as TaskPriority,
                                })
                              }
                              className={`rounded-md px-2 py-1 text-[11px] font-medium outline-none ${PRIORITY_META[task.priority].badge}`}
                            >
                              <option value="p0">P0</option>
                              <option value="p1">P1</option>
                              <option value="p2">P2</option>
                              <option value="p3">P3</option>
                            </select>
                          </td>
                        )}

                        {visibleCols.scope && (
                          <td className={`px-2 text-xs text-slate-500 dark:text-slate-400 ${rowPy}`}>
                            <span className="truncate block max-w-[140px]">
                              {g?.name ?? "-"}
                              {p ? ` / ${p.name}` : ""}
                            </span>
                          </td>
                        )}

                        {visibleCols.nextAction && (
                          <td className={`px-3 text-xs ${rowPy}`}>
                            {task.blocker ? (
                              <div className="flex items-start gap-1 text-rose-600 dark:text-rose-400">
                                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                                <span>{task.blocker}</span>
                              </div>
                            ) : (
                              <span className="text-slate-600 dark:text-slate-400">
                                {task.next_action || "-"}
                              </span>
                            )}
                          </td>
                        )}

                        {visibleCols.due && (
                          <td className={`px-2 text-[11px] text-slate-500 dark:text-slate-400 ${rowPy}`}>
                            <div className="flex flex-col gap-0.5">
                              {task.due_at && (
                                <span>{task.due_at.replace("T", " ").slice(5, 16)}</span>
                              )}
                              {task.recurrence_rule && (
                                <span className="inline-flex items-center gap-0.5 text-sky-600 dark:text-sky-400">
                                  <Repeat className="h-2.5 w-2.5" />
                                  {RECURRENCE_LABELS[task.recurrence_rule] ?? task.recurrence_rule}
                                </span>
                              )}
                              {!task.due_at && !task.recurrence_rule && <span>-</span>}
                            </div>
                          </td>
                        )}
                      </tr>

                      {/* Expanded subtask rows */}
                      {expanded &&
                        task.subtasks.map((sub) => (
                          <tr
                            key={`${task.id}:${sub.id}`}
                            className="bg-slate-50/70 text-xs dark:bg-slate-900/40"
                          >
                            <td className="px-3 py-1.5 text-center">
                              <input
                                type="checkbox"
                                checked={sub.done}
                                disabled={offline}
                                onChange={() => {
                                  const nextSubs = task.subtasks.map((x) =>
                                    x.id === sub.id ? { ...x, done: !x.done } : x
                                  );
                                  void onUpdateTask(task.id, { subtasks: nextSubs });
                                }}
                              />
                            </td>
                            <td colSpan={7} className="py-1.5 pl-10 pr-3">
                              <span
                                className={
                                  sub.done
                                    ? "text-slate-400 line-through"
                                    : "text-slate-700 dark:text-slate-300"
                                }
                              >
                                ↳ {sub.title}
                              </span>
                            </td>
                          </tr>
                        ))}
                    </>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Inline quick add row */}
          {!offline && section.defaultGroupId && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void handleQuickAdd(section.key, {
                  group_id: section.defaultGroupId,
                  project_id: section.defaultProjectId,
                  owner_ai: section.defaultOwnerAi,
                  status: section.defaultStatus,
                });
              }}
              className="flex items-center gap-2 border-t border-slate-100 bg-slate-50/40 px-4 py-2 dark:border-slate-800 dark:bg-slate-900/40"
            >
              <Plus className="h-3.5 w-3.5 text-slate-400" />
              <input
                value={quickDrafts[section.key] ?? ""}
                onChange={(e) =>
                  setQuickDrafts((prev) => ({ ...prev, [section.key]: e.target.value }))
                }
                placeholder={`在「${section.label}」添加一行任务（回车保存）...`}
                className="flex-1 bg-transparent text-xs outline-none placeholder:text-slate-400"
              />
            </form>
          )}
        </section>
      ))}

      {sections.length === 0 && (
        <div className="rounded-xl border border-dashed border-slate-300 py-14 text-center text-sm text-slate-400 dark:border-slate-700">
          没有符合筛选条件的任务
        </div>
      )}
    </div>
  );
}
