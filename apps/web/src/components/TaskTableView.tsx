import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  ChevronDown,
  ChevronRight,
  Search,
  SlidersHorizontal,
} from "lucide-react";
import type { AppSettings, ProjectGroup, Task } from "../lib/types";
import { STATUS_META, resolveActorLabel } from "../lib/types";
import { EntityAvatar } from "../lib/avatars";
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
type StatusFilter = "open" | "all" | "blocked" | "done";
type LayoutMode = "master_detail" | "module_2col" | "list_1col";

const PRIORITY_RANK: Record<TaskPriority, number> = {
  p0: 0,
  p1: 1,
  p2: 2,
  p3: 3,
};

const PRIORITY_TEXT_CLS: Record<TaskPriority, string> = {
  p0: "text-rose-600 font-bold dark:text-rose-400",
  p1: "text-amber-600 font-semibold dark:text-amber-400",
  p2: "text-desk-muted font-medium",
  p3: "text-desk-muted/60",
};

const DENSITY_STYLE: Record<
  AppSettings["density"],
  { rowPy: string; titleCls: string; sectionGap: string }
> = {
  ultra_compact: {
    rowPy: "py-1",
    titleCls: "text-xs",
    sectionGap: "space-y-2.5",
  },
  compact: {
    rowPy: "py-1.5",
    titleCls: "text-[13px]",
    sectionGap: "space-y-3",
  },
  normal: {
    rowPy: "py-2.5",
    titleCls: "text-sm",
    sectionGap: "space-y-4",
  },
  comfortable: {
    rowPy: "py-3.5",
    titleCls: "text-sm",
    sectionGap: "space-y-5",
  },
  spacious: {
    rowPy: "py-4",
    titleCls: "text-[15px]",
    sectionGap: "space-y-6",
  },
};

interface TreeRow {
  task: Task;
  depth: number;
  hasChildren: boolean;
  descTotal: number;
  descDone: number;
}

const TASK_VIEW_PREFS_KEY = "project_desk_task_view_prefs_v1";

function loadTaskViewPrefs(): {
  groupBy?: GroupBy;
  sortBy?: SortBy;
  statusFilter?: StatusFilter;
  layoutMode?: LayoutMode;
} {
  try {
    const raw = localStorage.getItem(TASK_VIEW_PREFS_KEY);
    return raw ? (JSON.parse(raw) as Record<string, string>) : {};
  } catch {
    return {};
  }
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
  const initialPrefs = useMemo(() => loadTaskViewPrefs(), []);
  const [groupBy, setGroupBy] = useState<GroupBy>(initialPrefs.groupBy ?? "project");
  const [sortBy, setSortBy] = useState<SortBy>(initialPrefs.sortBy ?? "order");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>(
    initialPrefs.statusFilter ?? "open"
  );
  const [layoutMode, setLayoutMode] = useState<LayoutMode>(
    initialPrefs.layoutMode ?? "master_detail"
  );

  useEffect(() => {
    try {
      localStorage.setItem(
        TASK_VIEW_PREFS_KEY,
        JSON.stringify({ groupBy, sortBy, statusFilter, layoutMode })
      );
    } catch {
      // ignore storage errors
    }
  }, [groupBy, sortBy, statusFilter, layoutMode]);
  const [activeNavKey, setActiveNavKey] = useState<string>("smart:all");
  const [selectedGroupId, setSelectedGroupId] = useState<string>("all");
  const [query, setQuery] = useState("");
  const [collapsedIds, setCollapsedIds] = useState<Record<string, boolean>>({});
  const didInitCollapseRef = useRef(false);
  const [viewMenuOpen, setViewMenuOpen] = useState(false);
  const [quickDrafts, setQuickDrafts] = useState<Record<string, string>>({});
  const viewMenuRef = useRef<HTMLDivElement | null>(null);

  // Default expand only level 1 & 2 on first load (collapse nodes that have both a parent and children)
  useEffect(() => {
    if (didInitCollapseRef.current || tasks.length === 0) return;
    didInitCollapseRef.current = true;
    const parentSet = new Set<string>();
    for (const t of tasks) {
      if (t.parent_id) parentSet.add(t.parent_id);
    }
    const initial: Record<string, boolean> = {};
    for (const t of tasks) {
      if (t.parent_id && parentSet.has(t.id)) {
        initial[t.id] = true;
      }
    }
    if (Object.keys(initial).length > 0) {
      setCollapsedIds(initial);
    }
  }, [tasks]);

  useEffect(() => {
    if (!viewMenuOpen) return;
    const onOutside = (e: MouseEvent) => {
      if (viewMenuRef.current && !viewMenuRef.current.contains(e.target as Node)) {
        setViewMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", onOutside);
    return () => document.removeEventListener("mousedown", onOutside);
  }, [viewMenuOpen]);

  const groupMap = useMemo(() => new Map(groups.map((g) => [g.id, g])), [groups]);
  const projectMap = useMemo(() => new Map(projects.map((p) => [p.id, p])), [projects]);

  const resolveMemberMeta = (ownerId: string | null | undefined) => {
    if (!ownerId) return { label: "", avatar: undefined, modelId: undefined };
    const lower = ownerId.trim().toLowerCase();
    if (lower === "human") {
      return {
        label: settings.humanDisplayName || "我",
        avatar: settings.humanAvatar,
        modelId: undefined,
      };
    }
    const member = (settings.aiMembers ?? []).find(
      (m) =>
        m.id.toLowerCase() === lower ||
        m.aliases.some((a) => a.toLowerCase() === lower)
    );
    return {
      label: member?.label || resolveActorLabel(ownerId, settings.actorProfiles) || ownerId,
      avatar: member?.avatar,
      modelId: member?.modelId,
    };
  };

  const sortTasks = (list: Task[]): Task[] => {
    return [...list].sort((a, b) => {
      if (sortBy === "priority") {
        const diff = PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority];
        if (diff !== 0) return diff;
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
      if (statusFilter === "blocked" && t.status !== "blocked" && !t.blocker.trim()) {
        return false;
      }
      if (statusFilter === "done" && t.status !== "done") return false;
      if (selectedGroupId !== "all" && t.group_id !== selectedGroupId) return false;
      if (q) {
        const hay = `${t.title} ${t.next_action} ${t.blocker} ${t.owner_ai ?? ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [tasks, statusFilter, selectedGroupId, query]);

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

  const expandAll = () => setCollapsedIds({});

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

    const fallbackGroupId =
      selectedGroupId !== "all" ? selectedGroupId : groups[0]?.id ?? "";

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
          ? selectedGroupId === "all" && g
            ? `${g.name} / ${p.name}`
            : p.name
          : `${g?.name ?? "未分组"} · 收集箱`;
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
        const ownerKey = t.owner_ai || "未分配";
        const meta = resolveMemberMeta(t.owner_ai);
        ensureBucket(`o:${ownerKey}`, meta.label || "未分配", {
          defaultOwnerAi: t.owner_ai,
        }).tasks.push(t);
      } else if (groupBy === "status") {
        ensureBucket(`s:${t.status}`, STATUS_META[t.status].label, {
          defaultStatus: t.status,
        }).tasks.push(t);
      }
    }

    return Array.from(buckets.values());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filteredTasks, groupBy, groupMap, projectMap, groups, selectedGroupId, settings]);

  const buildTreeRows = (sectionTasks: Task[]): TreeRow[] => {
    const idSet = new Set(sectionTasks.map((t) => t.id));
    const childrenMap = new Map<string | null, Task[]>();

    for (const t of sectionTasks) {
      const pKey = t.parent_id && idSet.has(t.parent_id) ? t.parent_id : null;
      const list = childrenMap.get(pKey) ?? [];
      list.push(t);
      childrenMap.set(pKey, list);
    }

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

  const handleQuickAdd = async (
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

  const moduleSections = useMemo(() => {
    const filteredIds = new Set(filteredTasks.map((t) => t.id));
    const byId = new Map(filteredTasks.map((t) => [t.id, t]));
    const childrenByParent = new Map<string, Task[]>();
    for (const t of filteredTasks) {
      if (t.parent_id && filteredIds.has(t.parent_id)) {
        const list = childrenByParent.get(t.parent_id) ?? [];
        list.push(t);
        childrenByParent.set(t.parent_id, list);
      }
    }
    const collectSubtree = (root: Task): Task[] => {
      const out: Task[] = [root];
      const visited = new Set<string>([root.id]);
      const stack: Task[] = [...(childrenByParent.get(root.id) ?? [])];
      while (stack.length > 0) {
        const cur = stack.shift()!;
        if (visited.has(cur.id)) continue;
        visited.add(cur.id);
        out.push(cur);
        for (const ch of childrenByParent.get(cur.id) ?? []) {
          stack.push(ch);
        }
      }
      return out;
    };

    const result: Array<(typeof sections)[number]> = [];
    const consumed = new Set<string>();

    // 1. Intact top-level parent modules (never split parent & child!)
    const topParents = filteredTasks.filter(
      (t) =>
        (!t.parent_id || !byId.has(t.parent_id)) &&
        (childrenByParent.get(t.id)?.length ?? 0) > 0
    );
    for (const root of topParents) {
      const subtree = collectSubtree(root);
      for (const item of subtree) consumed.add(item.id);
      const grp = groupMap.get(root.group_id);
      const proj = root.project_id ? projectMap.get(root.project_id) : undefined;
      result.push({
        key: `mod:${root.id}`,
        label: proj ? `${proj.name} · ${root.title}` : root.title,
        color: grp?.color ?? "#64748b",
        tasks: subtree,
        defaultGroupId: root.group_id,
        defaultProjectId: root.project_id,
        defaultOwnerAi: root.owner_ai,
        defaultStatus: "todo" as TaskStatus,
      });
    }

    // 2. Remaining standalone tasks grouped by project / inbox
    const restMap = new Map<string, (typeof sections)[number]>();
    for (const t of filteredTasks) {
      if (consumed.has(t.id)) continue;
      const grp = groupMap.get(t.group_id);
      const proj = t.project_id ? projectMap.get(t.project_id) : undefined;
      const key = proj ? `proj:${proj.id}` : `inbox:${t.group_id}`;
      const label = proj ? proj.name : grp ? `${grp.name} · 收集箱` : "未分组";
      if (!restMap.has(key)) {
        restMap.set(key, {
          key,
          label,
          color: grp?.color ?? "#64748b",
          tasks: [],
          defaultGroupId: t.group_id,
          defaultProjectId: t.project_id,
          defaultOwnerAi: null,
          defaultStatus: t.status === "inbox" ? "inbox" : "todo",
        });
      }
      restMap.get(key)!.tasks.push(t);
    }

    for (const bucket of restMap.values()) {
      result.push(bucket);
    }
    return result;
  }, [filteredTasks, groupMap, projectMap]);

  const masterNav = useMemo(() => {
    const fallbackGroupId =
      selectedGroupId !== "all"
        ? selectedGroupId
        : groups.find((g) => g.id === "inbox-unassigned")?.id ||
          groups[0]?.id ||
          "";
    const smartAll = {
      key: "smart:all",
      label: "全部任务",
      color: "#64748b",
      tasks: filteredTasks,
      defaultGroupId: fallbackGroupId,
      defaultProjectId: null as string | null,
      defaultOwnerAi: null as string | null,
      defaultStatus: "todo" as TaskStatus,
    };
    const smartFocus = {
      key: "smart:focus",
      label: "进行中 / 重点",
      color: "#0ea5e9",
      tasks: filteredTasks.filter(
        (t) =>
          t.status !== "done" &&
          (t.status === "in_progress" ||
            t.status === "blocked" ||
            t.status === "review" ||
            t.priority === "p0" ||
            t.priority === "p1")
      ),
      defaultGroupId: fallbackGroupId,
      defaultProjectId: null as string | null,
      defaultOwnerAi: null as string | null,
      defaultStatus: "in_progress" as TaskStatus,
    };
    const smartInbox = {
      key: "smart:inbox",
      label: "收集箱",
      color: "#94a3b8",
      tasks: filteredTasks.filter((t) => t.status === "inbox"),
      defaultGroupId: fallbackGroupId,
      defaultProjectId: null as string | null,
      defaultOwnerAi: null as string | null,
      defaultStatus: "inbox" as TaskStatus,
    };
    const smartItems = [smartAll, smartFocus, smartInbox];
    const allItems = [...smartItems, ...moduleSections];
    const active = allItems.find((item) => item.key === activeNavKey) ?? smartAll;
    return { smartItems, moduleItems: moduleSections, active };
  }, [filteredTasks, moduleSections, selectedGroupId, groups, activeNavKey]);

  const densityStyle = DENSITY_STYLE[settings.density] ?? DENSITY_STYLE.normal;
  const rowPy = densityStyle.rowPy;

  const renderSectionCard = (
    section: (typeof sections)[number],
    opts?: { compact?: boolean }
  ) => {
    const compact = Boolean(opts?.compact);
    const treeRows = buildTreeRows(section.tasks);
    const metaGridCls = compact
      ? "grid shrink-0 items-center gap-2 text-xs [grid-template-columns:32px_50px] sm:[grid-template-columns:32px_62px_28px_50px]"
      : "grid shrink-0 items-center gap-3 text-xs [grid-template-columns:34px_54px] sm:[grid-template-columns:34px_66px_116px_54px]";

    return (
      <section
        key={section.key}
        className="overflow-hidden rounded-2xl border border-desk-border bg-desk-surface shadow-sm"
      >
        <div className="flex items-center justify-between gap-3 border-b border-desk-border bg-desk-surfaceMuted/60 px-4 py-2.5">
          <div className="flex min-w-0 items-center gap-2">
            {section.color && (
              <span
                className="h-2 w-2 shrink-0 rounded-full"
                style={{ backgroundColor: section.color }}
              />
            )}
            <h3 className="truncate text-xs font-bold text-desk-ink">
              {section.label}
            </h3>
            <span className="shrink-0 text-xs tabular-nums text-desk-muted">
              {section.tasks.length}
            </span>
          </div>
        </div>

        <div className="divide-y divide-desk-border/70">
          {treeRows.length === 0 ? (
            <div className="px-4 py-6 text-center text-xs text-desk-muted">
              暂无任务
            </div>
          ) : (
            treeRows.map(({ task, depth, hasChildren, descTotal, descDone }) => {
              const isDone = task.status === "done";
              const isCollapsed = Boolean(collapsedIds[task.id]);
              const isBlocked =
                !isDone && (task.status === "blocked" || Boolean(task.blocker.trim()));
              const stMeta = STATUS_META[task.status];
              const owner = resolveMemberMeta(task.owner_ai);
              const dueShort = task.due_at ? task.due_at.slice(5, 10) : "";

              return (
                <Fragment key={task.id}>
                  <div
                    className={`group flex items-center justify-between gap-3 px-4 transition hover:bg-desk-surfaceMuted/50 ${rowPy}`}
                  >
                    <div
                      className="flex min-w-0 flex-1 items-center gap-2"
                      style={depth > 0 ? { paddingLeft: `${depth * 22}px` } : undefined}
                    >
                      {hasChildren ? (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setCollapsedIds((prev) => ({
                              ...prev,
                              [task.id]: !prev[task.id],
                            }));
                          }}
                          className="flex h-4 w-4 shrink-0 items-center justify-center rounded text-desk-muted hover:bg-desk-surfaceMuted hover:text-desk-ink"
                        >
                          {isCollapsed ? (
                            <ChevronRight className="h-3.5 w-3.5" />
                          ) : (
                            <ChevronDown className="h-3.5 w-3.5" />
                          )}
                        </button>
                      ) : depth > 0 ? (
                        <span className="w-3 shrink-0 text-xs text-desk-border">└</span>
                      ) : (
                        <span className="w-4 shrink-0" />
                      )}

                      <button
                        type="button"
                        disabled={offline}
                        onClick={(e) => {
                          e.stopPropagation();
                          void onUpdateTask(task.id, {
                            status: isDone ? "todo" : "done",
                          });
                        }}
                        className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full border transition disabled:cursor-not-allowed ${
                          isDone
                            ? "border-emerald-500 bg-emerald-500 text-white"
                            : "border-desk-border hover:border-emerald-500"
                        }`}
                        title={isDone ? "标记未完成" : "标记完成"}
                      >
                        {isDone && <Check className="h-2.5 w-2.5" />}
                      </button>

                      <button
                        type="button"
                        onClick={() => onSelectTask(task)}
                        className={`min-w-0 truncate text-left transition hover:text-sky-600 dark:hover:text-sky-400 ${densityStyle.titleCls} ${
                          isDone
                            ? "text-desk-muted line-through opacity-60"
                            : depth === 0 && descTotal > 0
                              ? "font-semibold text-desk-ink"
                              : "font-medium text-desk-ink"
                        }`}
                      >
                        {task.title}
                      </button>

                      {descTotal > 0 && (
                        <span className="shrink-0 rounded-full bg-desk-surfaceMuted px-1.5 py-0.5 text-[10px] tabular-nums text-desk-muted ring-1 ring-desk-border">
                          {descDone}/{descTotal}
                        </span>
                      )}

                      {isBlocked && (
                        <span className="shrink-0 rounded-md bg-rose-50 px-1.5 py-0.5 text-[10px] font-medium text-rose-700 ring-1 ring-rose-200/70 dark:bg-rose-950/60 dark:text-rose-300 dark:ring-rose-800/60">
                          阻塞
                        </span>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={() => onSelectTask(task)}
                      className={metaGridCls}
                    >
                      <span
                        className={`text-center uppercase tabular-nums ${PRIORITY_TEXT_CLS[task.priority]}`}
                      >
                        {task.priority}
                      </span>

                      <span className="hidden items-center gap-1.5 whitespace-nowrap text-desk-muted sm:inline-flex">
                        <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${stMeta.dot}`} />
                        <span className="truncate">{stMeta.label}</span>
                      </span>

                      <span className="hidden min-w-0 items-center gap-1.5 text-desk-muted sm:inline-flex">
                        {task.owner_ai ? (
                          compact ? (
                            <span title={owner.label} className="inline-flex">
                              <EntityAvatar
                                hint={{
                                  id: task.owner_ai,
                                  label: owner.label,
                                  avatar: owner.avatar,
                                  modelId: owner.modelId,
                                }}
                                settings={settings}
                                size="xs"
                              />
                            </span>
                          ) : (
                            <>
                              <EntityAvatar
                                hint={{
                                  id: task.owner_ai,
                                  label: owner.label,
                                  avatar: owner.avatar,
                                  modelId: owner.modelId,
                                }}
                                settings={settings}
                                size="xs"
                              />
                              <span className="truncate">{owner.label}</span>
                            </>
                          )
                        ) : (
                          <span className="text-desk-muted/40">—</span>
                        )}
                      </span>

                      <span className="text-right tabular-nums text-desk-muted">
                        {dueShort || <span className="text-desk-muted/40">—</span>}
                      </span>
                    </button>
                  </div>
                </Fragment>
              );
            })
          )}

          <div className="px-4 py-2">
            <input
              type="text"
              disabled={offline}
              value={quickDrafts[section.key] ?? ""}
              onChange={(e) =>
                setQuickDrafts((prev) => ({
                  ...prev,
                  [section.key]: e.target.value,
                }))
              }
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  void handleQuickAdd(section.key, {
                    group_id: section.defaultGroupId,
                    project_id: section.defaultProjectId,
                    owner_ai: section.defaultOwnerAi,
                    status: section.defaultStatus,
                  });
                }
              }}
              placeholder="+ 添加任务，回车创建…"
              className="w-full bg-transparent pl-8 text-xs text-desk-ink placeholder:text-desk-muted/70 outline-none disabled:cursor-not-allowed"
            />
          </div>
        </div>
      </section>
    );
  };

  return (
    <div className="w-full space-y-4">
      {/* Single-Row Clean Toolbar (Group Filter First!) */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setSelectedGroupId("all")}
            className={`rounded-full px-3 py-1 text-xs font-medium transition ${
              selectedGroupId === "all"
                ? "bg-desk-accent text-desk-accentFg shadow-sm"
                : "bg-desk-surfaceMuted text-desk-muted ring-1 ring-desk-border hover:text-desk-ink"
            }`}
          >
            全部
          </button>
          {groups.map((g) => {
            const active = selectedGroupId === g.id;
            return (
              <button
                key={g.id}
                type="button"
                onClick={() => setSelectedGroupId(g.id)}
                className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium transition ${
                  active
                    ? "bg-desk-accent text-desk-accentFg shadow-sm"
                    : "bg-desk-surfaceMuted text-desk-muted ring-1 ring-desk-border hover:text-desk-ink"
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
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-desk-muted" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜索任务…"
              className="w-40 rounded-xl border border-desk-border bg-desk-surface py-1.5 pl-8 pr-3 text-xs text-desk-ink outline-none focus:border-sky-500 focus:ring-2 focus:ring-sky-500/20 sm:w-48"
            />
          </div>

          <div className="inline-flex items-center rounded-xl border border-desk-border bg-desk-surfaceMuted p-0.5 text-xs">
            <button
              type="button"
              onClick={expandAll}
              className="rounded-lg px-2.5 py-1 font-medium text-desk-muted transition hover:bg-desk-surface hover:text-desk-ink"
            >
              展开
            </button>
            <button
              type="button"
              onClick={collapseAll}
              className="rounded-lg px-2.5 py-1 font-medium text-desk-muted transition hover:bg-desk-surface hover:text-desk-ink"
            >
              折叠
            </button>
          </div>

          <div className="inline-flex items-center rounded-xl border border-desk-border bg-desk-surfaceMuted p-0.5 text-xs">
            {(
              [
                { id: "open", label: "未完成" },
                { id: "all", label: "全部" },
                { id: "blocked", label: "阻塞" },
                { id: "done", label: "已完成" },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setStatusFilter(opt.id)}
                className={`rounded-lg px-2.5 py-1 text-xs transition ${
                  statusFilter === opt.id
                    ? "bg-desk-surface font-semibold text-desk-ink shadow-sm ring-1 ring-desk-border"
                    : "text-desk-muted hover:text-desk-ink"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {/* Compact View Options Popover */}
          <div ref={viewMenuRef} className="relative">
            <button
              type="button"
              onClick={() => setViewMenuOpen((v) => !v)}
              className="inline-flex items-center gap-1 rounded-xl border border-desk-border bg-desk-surface px-2.5 py-1.5 text-xs font-medium text-desk-ink hover:bg-desk-surfaceMuted"
            >
              <SlidersHorizontal className="h-3.5 w-3.5 text-desk-muted" />
              视图
            </button>
            {viewMenuOpen && (
              <div className="absolute right-0 top-10 z-30 w-52 space-y-3 rounded-2xl border border-desk-border bg-desk-surface p-3 shadow-xl">
                <div className="space-y-1">
                  <div className="text-[11px] font-semibold text-desk-muted">分组方式</div>
                  <div className="grid grid-cols-2 gap-1 text-xs">
                    {(
                      [
                        { id: "project", label: "按项目" },
                        { id: "group", label: "按项目组" },
                        { id: "owner", label: "按负责人" },
                        { id: "status", label: "按状态" },
                        { id: "none", label: "不分组" },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setGroupBy(opt.id)}
                        className={`rounded-lg px-2 py-1 text-left transition ${
                          groupBy === opt.id
                            ? "bg-desk-accent text-desk-accentFg font-semibold"
                            : "bg-desk-surfaceMuted/60 text-desk-muted hover:text-desk-ink"
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-1 border-t border-desk-border pt-2.5">
                  <div className="text-[11px] font-semibold text-desk-muted">排序</div>
                  <div className="grid grid-cols-2 gap-1 text-xs">
                    {(
                      [
                        { id: "order", label: "框架顺序" },
                        { id: "priority", label: "优先级" },
                        { id: "updated", label: "最近更新" },
                        { id: "due", label: "截止时间" },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setSortBy(opt.id)}
                        className={`rounded-lg px-2 py-1 text-left transition ${
                          sortBy === opt.id
                            ? "bg-desk-accent text-desk-accentFg font-semibold"
                            : "bg-desk-surfaceMuted/60 text-desk-muted hover:text-desk-ink"
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-1 border-t border-desk-border pt-2.5">
                  <div className="text-[11px] font-semibold text-desk-muted">布局</div>
                  <div className="grid grid-cols-3 gap-1 text-xs">
                    {(
                      [
                        { id: "master_detail", label: "双栏" },
                        { id: "module_2col", label: "双列" },
                        { id: "list_1col", label: "清单" },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setLayoutMode(opt.id)}
                        className={`rounded-lg px-2 py-1 text-center transition ${
                          layoutMode === opt.id
                            ? "bg-desk-accent text-desk-accentFg font-semibold"
                            : "bg-desk-surfaceMuted/60 text-desk-muted hover:text-desk-ink"
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Master-Detail / Intact 2-Col Modules / Aligned Full List */}
      {filteredTasks.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-desk-border py-14 text-center text-xs text-desk-muted">
          没有符合条件的任务
        </div>
      ) : layoutMode === "master_detail" ? (
        <div className="flex flex-col items-start gap-4 lg:flex-row">
          <aside className="w-full shrink-0 space-y-1 rounded-2xl border border-desk-border bg-desk-surface p-2.5 shadow-sm lg:w-[270px]">
            <div className="px-2 pb-1 text-[11px] font-semibold text-desk-muted">
              视图
            </div>
            {masterNav.smartItems.map((item) => {
              const active = masterNav.active.key === item.key;
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => setActiveNavKey(item.key)}
                  className={`flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-left text-xs transition ${
                    active
                      ? "bg-desk-accent text-desk-accentFg font-semibold shadow-sm"
                      : "text-desk-ink hover:bg-desk-surfaceMuted"
                  }`}
                >
                  <span className="truncate">{item.label}</span>
                  <span
                    className={`shrink-0 text-[11px] tabular-nums ${
                      active ? "opacity-80" : "text-desk-muted"
                    }`}
                  >
                    {item.tasks.length}
                  </span>
                </button>
              );
            })}

            {masterNav.moduleItems.length > 0 && (
              <>
                <div className="my-2 border-t border-desk-border" />
                <div className="px-2 pb-1 text-[11px] font-semibold text-desk-muted">
                  模块与项目
                </div>
                {masterNav.moduleItems.map((item) => {
                  const active = masterNav.active.key === item.key;
                  return (
                    <button
                      key={item.key}
                      type="button"
                      onClick={() => setActiveNavKey(item.key)}
                      className={`flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-left text-xs transition ${
                        active
                          ? "bg-desk-accent text-desk-accentFg font-semibold shadow-sm"
                          : "text-desk-ink hover:bg-desk-surfaceMuted"
                      }`}
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        <span
                          className="h-2 w-2 shrink-0 rounded-full"
                          style={{ backgroundColor: item.color }}
                        />
                        <span className="truncate">{item.label}</span>
                      </span>
                      <span
                        className={`shrink-0 text-[11px] tabular-nums ${
                          active ? "opacity-80" : "text-desk-muted"
                        }`}
                      >
                        {item.tasks.length}
                      </span>
                    </button>
                  );
                })}
              </>
            )}
          </aside>

          <div className="min-w-0 w-full flex-1">
            {renderSectionCard(masterNav.active)}
          </div>
        </div>
      ) : layoutMode === "module_2col" ? (
        <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-2">
          {moduleSections.map((section) =>
            renderSectionCard(section, { compact: true })
          )}
        </div>
      ) : (
        <div className={densityStyle.sectionGap}>
          {sections.map((section) => renderSectionCard(section))}
        </div>
      )}
    </div>
  );
}
