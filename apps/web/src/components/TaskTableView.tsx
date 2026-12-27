import { Fragment, useMemo, useState } from "react";
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  Circle,
  Columns3,
  Plus,
  Repeat,
  Search,
} from "lucide-react";
import type { AppSettings, ProjectGroup, Task } from "../lib/types";
import { PRIORITY_META, RECURRENCE_LABELS, STATUS_META } from "../lib/types";
import type { Project, TaskPriority, TaskStatus } from "@project-desk/shared";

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
    parent_id?: string | null;
    title: string;
    status?: TaskStatus;
    priority?: TaskPriority;
    owner_ai?: string | null;
  }) => Promise<void>;
}

type GroupBy = "project" | "group" | "owner" | "status" | "none";
type SortBy = "order" | "priority" | "updated" | "due";
type StatusFilter = "open" | "all" | "inbox" | "in_progress" | "blocked" | "done";

const PRIORITY_RANK: Record<TaskPriority, number> = {
  p0: 0,
  p1: 1,
  p2: 2,
  p3: 3,
};

const DENSITY_ROW_PY: Record<AppSettings["density"], string> = {
  comfortable: "py-2.5",
  normal: "py-2",
  compact: "py-1.5",
};

interface TreeRow {
  task: Task;
  depth: number;
  hasChildren: boolean;
  descTotal: number;
  descDone: number;
}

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
  const [sortBy, setSortBy] = useState<SortBy>("order");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("open");
  const [selectedGroupIds, setSelectedGroupIds] = useState<string[]>([]);
  const [ownerFilter, setOwnerFilter] = useState<string>("all");
  const [query, setQuery] = useState("");
  // Store explicitly COLLAPSED parent task IDs so depth 0 & 1 are expanded by default!
  const [collapsedIds, setCollapsedIds] = useState<Record<string, boolean>>({});
  const [expandedSubtasks, setExpandedSubtasks] = useState<Record<string, boolean>>({});
  const [colMenuOpen, setColMenuOpen] = useState(false);
  const [visibleCols, setVisibleCols] = useState({
    priority: true,
    owner: true,
    nextAction: true,
    due: false,
  });

  // Inline quick add row state keyed by section key or parent task ID
  const [quickDrafts, setQuickDrafts] = useState<Record<string, string>>({});
  const [addingChildOf, setAddingChildOf] = useState<string | null>(null);
  const [childDraft, setChildDraft] = useState("");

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

  const sortTasks = (list: Task[]): Task[] => {
    return [...list].sort((a, b) => {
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
      if (sortBy === "updated") {
        return b.updated_at.localeCompare(a.updated_at);
      }
      if (a.sort_order !== b.sort_order) return a.sort_order - b.sort_order;
      return a.created_at.localeCompare(b.created_at);
    });
  };

  const filteredTasks = useMemo(() => {
    const q = query.trim().toLowerCase();
    return tasks.filter((t) => {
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
    });
  }, [tasks, statusFilter, selectedGroupIds, ownerFilter, query]);

  const allParentIds = useMemo(() => {
    const set = new Set<string>();
    for (const t of tasks) {
      if (t.parent_id) set.add(t.parent_id);
    }
    return Array.from(set);
  }, [tasks]);

  const collapseAll = () => {
    const next: Record<string, boolean> = {};
    for (const id of allParentIds) next[id] = true;
    setCollapsedIds(next);
  };

  const expandAll = () => {
    setCollapsedIds({});
  };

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
          : `${g?.name ?? "未分组"} / 收集箱与未归类`;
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

  const buildTreeRows = (sectionTasks: Task[]): TreeRow[] => {
    const idSet = new Set(sectionTasks.map((t) => t.id));
    const childrenMap = new Map<string | null, Task[]>();

    for (const t of sectionTasks) {
      const pKey = t.parent_id && idSet.has(t.parent_id) ? t.parent_id : null;
      const list = childrenMap.get(pKey) ?? [];
      list.push(t);
      childrenMap.set(pKey, list);
    }

    // Count all descendants from global tasks list for accurate progress rollup
    const allChildrenMap = new Map<string, Task[]>();
    for (const t of tasks) {
      if (!t.parent_id) continue;
      const list = allChildrenMap.get(t.parent_id) ?? [];
      list.push(t);
      allChildrenMap.set(t.parent_id, list);
    }
    const countDesc = (taskId: string): { total: number; done: number } => {
      let total = 0;
      let done = 0;
      for (const ch of allChildrenMap.get(taskId) ?? []) {
        total += 1;
        if (ch.status === "done") done += 1;
        const sub = countDesc(ch.id);
        total += sub.total;
        done += sub.done;
      }
      return { total, done };
    };

    const rows: TreeRow[] = [];
    const walk = (parentId: string | null, depth: number) => {
      const list = sortTasks(childrenMap.get(parentId) ?? []);
      for (const t of list) {
        const visibleChildren = childrenMap.get(t.id) ?? [];
        const hasChildren = visibleChildren.length > 0;
        const desc = countDesc(t.id);
        rows.push({
          task: t,
          depth,
          hasChildren,
          descTotal: desc.total,
          descDone: desc.done,
        });
        if (hasChildren && !collapsedIds[t.id]) {
          walk(t.id, depth + 1);
        }
      }
    };
    walk(null, 0);
    return rows;
  };

  const rowPy = DENSITY_ROW_PY[settings.density];

  const handleQuickAddRoot = async (
    sectionKey: string,
    defaults: {
      group_id: string;
      project_id: string | null;
      owner_ai: string | null;
      status: TaskStatus;
    }
  ) => {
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

  const handleAddChild = async (parent: Task) => {
    const title = childDraft.trim();
    if (!title || offline) return;
    await onCreateTask({
      group_id: parent.group_id,
      project_id: parent.project_id,
      parent_id: parent.id,
      title,
      status: "todo",
    });
    setChildDraft("");
    setAddingChildOf(null);
    setCollapsedIds((prev) => ({ ...prev, [parent.id]: false }));
  };

  return (
    <div className="space-y-4">
      {/* Toolbar */}
      <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-3.5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="relative min-w-[200px] flex-1 max-w-sm">
            <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜索主框架、子模块、任务或卡点..."
              className="w-full rounded-lg border border-slate-200 bg-slate-50 py-1.5 pl-8 pr-3 text-xs outline-none focus:border-sky-500 focus:bg-white dark:border-slate-700 dark:bg-slate-800"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <button
              onClick={expandAll}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
              title="展开全部层级"
            >
              <ChevronsUpDown className="h-3.5 w-3.5" />
              展开全部
            </button>
            <button
              onClick={collapseAll}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
              title="折叠全部子项，仅看主框架"
            >
              <ChevronsDownUp className="h-3.5 w-3.5" />
              仅看主框架
            </button>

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
              <option value="order">排序：框架顺序</option>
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
            共 {filteredTasks.length} 条记录
          </span>
        </div>
      </div>

      {/* Hierarchical Sections */}
      {sections.map((section) => {
        const treeRows = buildTreeRows(section.tasks);
        return (
          <section
            key={section.key}
            className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900"
          >
            <div className="flex items-center justify-between border-b border-slate-200 bg-slate-900/[0.03] px-4 py-2.5 dark:border-slate-800 dark:bg-slate-800/60">
              <div className="flex items-center gap-2">
                {section.color && (
                  <span
                    className="h-2.5 w-2.5 rounded-full"
                    style={{ backgroundColor: section.color }}
                  />
                )}
                <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  {section.label}
                </h3>
                <span className="rounded-full bg-slate-200/80 px-2 py-0.5 text-[11px] font-medium text-slate-600 dark:bg-slate-700 dark:text-slate-300">
                  {section.tasks.length}
                </span>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full min-w-[720px] border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-100 text-[11px] font-medium text-slate-500 dark:border-slate-800 dark:text-slate-400">
                    <th className="w-10 px-3 py-2 text-center">完成</th>
                    <th className="min-w-[300px] px-3 py-2">层级与任务内容</th>
                    <th className="w-28 px-2 py-2">状态</th>
                    {visibleCols.owner && <th className="w-32 px-2 py-2">主责 AI</th>}
                    {visibleCols.priority && <th className="w-20 px-2 py-2">优先级</th>}
                    {visibleCols.nextAction && <th className="min-w-[240px] px-3 py-2">下一步 / 卡点</th>}
                    {visibleCols.due && <th className="w-28 px-2 py-2">截止 / 重复</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                  {treeRows.map(({ task, depth, hasChildren, descTotal, descDone }) => {
                    const isDone = task.status === "done";
                    const isCollapsed = Boolean(collapsedIds[task.id]);
                    const hasSubChecklist = task.subtasks.length > 0;
                    const subOpen = Boolean(expandedSubtasks[task.id]);

                    const rowBg =
                      depth === 0 && (hasChildren || descTotal > 0)
                        ? "bg-slate-50/90 dark:bg-slate-800/45"
                        : depth === 1 && (hasChildren || descTotal > 0)
                          ? "bg-slate-50/40 dark:bg-slate-800/20"
                          : "hover:bg-slate-50/70 dark:hover:bg-slate-800/30";

                    const indentPx = depth === 0 ? 0 : depth === 1 ? 24 : 24 + (depth - 1) * 24;

                    return (
                      <Fragment key={task.id}>
                        <tr className={`group transition ${rowBg}`}>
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
                            <div
                              className="flex items-center gap-1.5"
                              style={{ paddingLeft: `${indentPx}px` }}
                            >
                              {depth > 0 && (
                                <span className="mr-0.5 text-xs text-slate-300 dark:text-slate-600">
                                  └
                                </span>
                              )}

                              {hasChildren || hasSubChecklist ? (
                                <button
                                  onClick={() => {
                                    if (hasChildren) {
                                      setCollapsedIds((prev) => ({
                                        ...prev,
                                        [task.id]: !prev[task.id],
                                      }));
                                    } else {
                                      setExpandedSubtasks((prev) => ({
                                        ...prev,
                                        [task.id]: !prev[task.id],
                                      }));
                                    }
                                  }}
                                  className="rounded p-0.5 text-slate-400 hover:bg-slate-200 dark:hover:bg-slate-700"
                                >
                                  {(hasChildren ? !isCollapsed : subOpen) ? (
                                    <ChevronDown className="h-3.5 w-3.5" />
                                  ) : (
                                    <ChevronRight className="h-3.5 w-3.5" />
                                  )}
                                </button>
                              ) : (
                                <span className="w-4 shrink-0" />
                              )}

                              <button
                                onClick={() => onSelectTask(task)}
                                className={`text-left hover:text-sky-600 dark:hover:text-sky-400 ${
                                  isDone
                                    ? "text-slate-400 line-through"
                                    : depth === 0 && (hasChildren || descTotal > 0)
                                      ? "text-[14px] font-bold text-slate-900 dark:text-slate-50"
                                      : depth === 1 && (hasChildren || descTotal > 0)
                                        ? "text-[13.5px] font-semibold text-slate-800 dark:text-slate-100"
                                        : "text-[13px] font-normal text-slate-700 dark:text-slate-200"
                                }`}
                              >
                                {task.title}
                              </button>

                              {descTotal > 0 && (
                                <span className="shrink-0 rounded-full bg-slate-200/80 px-1.5 py-0.5 text-[10px] font-medium text-slate-600 dark:bg-slate-700 dark:text-slate-300">
                                  {descDone}/{descTotal}
                                </span>
                              )}

                              {!offline && (
                                <button
                                  onClick={() => {
                                    setAddingChildOf(task.id);
                                    setChildDraft("");
                                  }}
                                  title="在此项下新增子项"
                                  className="ml-1 inline-flex shrink-0 items-center gap-0.5 rounded px-1.5 py-0.5 text-[10px] font-medium text-slate-400 opacity-0 transition hover:bg-slate-200 hover:text-slate-700 group-hover:opacity-100 dark:hover:bg-slate-700 dark:hover:text-slate-200"
                                >
                                  <Plus className="h-2.5 w-2.5" />
                                  子项
                                </button>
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
                                <option value="">-</option>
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
                                className={`rounded-md px-1.5 py-0.5 text-[11px] font-medium outline-none ${PRIORITY_META[task.priority].badge}`}
                              >
                                <option value="p0">P0</option>
                                <option value="p1">P1</option>
                                <option value="p2">P2</option>
                                <option value="p3">P3</option>
                              </select>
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
                                <span className="text-slate-500 dark:text-slate-400">
                                  {task.next_action || ""}
                                </span>
                              )}
                            </td>
                          )}

                          {visibleCols.due && (
                            <td className={`px-2 text-[11px] text-slate-500 dark:text-slate-400 ${rowPy}`}>
                              {task.due_at ? task.due_at.replace("T", " ").slice(5, 16) : ""}
                              {task.recurrence_rule && (
                                <span className="ml-1 inline-flex items-center gap-0.5 text-sky-600 dark:text-sky-400">
                                  <Repeat className="h-2.5 w-2.5" />
                                  {RECURRENCE_LABELS[task.recurrence_rule] ?? task.recurrence_rule}
                                </span>
                              )}
                            </td>
                          )}
                        </tr>

                        {/* Inline child creation row */}
                        {addingChildOf === task.id && !offline && (
                          <tr className="bg-sky-50/50 dark:bg-sky-950/20">
                            <td />
                            <td colSpan={6} className="px-3 py-1.5">
                              <form
                                onSubmit={(e) => {
                                  e.preventDefault();
                                  void handleAddChild(task);
                                }}
                                className="flex items-center gap-2"
                                style={{ paddingLeft: `${indentPx + 24}px` }}
                              >
                                <span className="text-xs text-sky-500">└</span>
                                <input
                                  autoFocus
                                  value={childDraft}
                                  onChange={(e) => setChildDraft(e.target.value)}
                                  placeholder={`为「${task.title}」添加子项（回车保存，Esc 取消）...`}
                                  onKeyDown={(e) => {
                                    if (e.key === "Escape") setAddingChildOf(null);
                                  }}
                                  className="flex-1 rounded border border-sky-300 bg-white px-2.5 py-1 text-xs outline-none dark:border-sky-800 dark:bg-slate-900"
                                />
                                <button
                                  type="submit"
                                  className="rounded bg-slate-900 px-2.5 py-1 text-[11px] text-white dark:bg-sky-500 dark:text-slate-950"
                                >
                                  保存
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setAddingChildOf(null)}
                                  className="text-[11px] text-slate-500"
                                >
                                  取消
                                </button>
                              </form>
                            </td>
                          </tr>
                        )}

                        {/* Checklist subtasks */}
                        {subOpen &&
                          task.subtasks.map((sub) => (
                            <tr
                              key={`${task.id}:${sub.id}`}
                              className="bg-slate-50/50 text-xs dark:bg-slate-900/30"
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
                              <td colSpan={6} className="px-3 py-1.5">
                                <span
                                  style={{ paddingLeft: `${indentPx + 24}px` }}
                                  className={
                                    sub.done
                                      ? "block text-slate-400 line-through"
                                      : "block text-slate-600 dark:text-slate-300"
                                  }
                                >
                                  □ {sub.title}
                                </span>
                              </td>
                            </tr>
                          ))}
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {!offline && section.defaultGroupId && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void handleQuickAddRoot(section.key, {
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
                  placeholder={`在「${section.label}」添加顶层主项（回车保存）...`}
                  className="flex-1 bg-transparent text-xs outline-none placeholder:text-slate-400"
                />
              </form>
            )}
          </section>
        );
      })}

      {sections.length === 0 && (
        <div className="rounded-xl border border-dashed border-slate-300 py-14 text-center text-sm text-slate-400 dark:border-slate-700">
          没有符合筛选条件的任务
        </div>
      )}
    </div>
  );
}
