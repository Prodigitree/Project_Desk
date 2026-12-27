import { useMemo, useState } from "react";
import { AlertTriangle, Plus, ArrowRight } from "lucide-react";
import type { ProjectGroup, Task } from "../lib/types";
import { KANBAN_COLUMNS, PRIORITY_META, STATUS_META } from "../lib/types";
import type { TaskStatus } from "@project-desk/shared";

interface KanbanViewProps {
  groups: ProjectGroup[];
  tasks: Task[];
  offline: boolean;
  onSelectTask: (task: Task) => void;
  onQuickCreate: (groupId: string, status: TaskStatus) => void;
  onMoveStatus: (task: Task, status: TaskStatus) => void;
}

export function KanbanView({
  groups,
  tasks,
  offline,
  onSelectTask,
  onQuickCreate,
  onMoveStatus,
}: KanbanViewProps) {
  const [selectedGroupIds, setSelectedGroupIds] = useState<string[]>([]);
  const [selectedOwner, setSelectedOwner] = useState<string>("all");

  const owners = useMemo(() => {
    const set = new Set<string>();
    for (const t of tasks) {
      if (t.owner_ai) set.add(t.owner_ai);
    }
    return Array.from(set).sort();
  }, [tasks]);

  const toggleGroup = (id: string) => {
    setSelectedGroupIds((prev) =>
      prev.includes(id) ? prev.filter((g) => g !== id) : [...prev, id]
    );
  };

  const filteredTasks = useMemo(() => {
    return tasks.filter((t) => {
      if (t.status === "inbox") return false;
      if (selectedGroupIds.length > 0 && !selectedGroupIds.includes(t.group_id)) {
        return false;
      }
      if (selectedOwner !== "all") {
        if (selectedOwner === "none") return !t.owner_ai;
        return t.owner_ai === selectedOwner;
      }
      return true;
    });
  }, [tasks, selectedGroupIds, selectedOwner]);

  const groupMap = useMemo(() => {
    const map = new Map<string, ProjectGroup>();
    for (const g of groups) map.set(g.id, g);
    return map;
  }, [groups]);

  const nextStatus = (current: TaskStatus): TaskStatus | null => {
    const idx = KANBAN_COLUMNS.indexOf(current);
    if (idx === -1 || idx >= KANBAN_COLUMNS.length - 1) return null;
    return KANBAN_COLUMNS[idx + 1];
  };

  return (
    <div className="space-y-4">
      {/* Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
            项目组筛选
          </span>
          <button
            onClick={() => setSelectedGroupIds([])}
            className={`rounded-full px-3 py-1 text-xs font-medium transition ${
              selectedGroupIds.length === 0
                ? "bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900"
                : "bg-slate-200/70 text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300"
            }`}
          >
            全部
          </button>
          {groups.map((g) => {
            const active = selectedGroupIds.includes(g.id);
            return (
              <button
                key={g.id}
                onClick={() => toggleGroup(g.id)}
                className={`flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium transition ${
                  active
                    ? "bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900"
                    : "bg-white text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50 dark:bg-slate-900 dark:text-slate-300 dark:ring-slate-700"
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

        <div className="flex items-center gap-2">
          <select
            value={selectedOwner}
            onChange={(e) => setSelectedOwner(e.target.value)}
            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-700 outline-none focus:ring-2 focus:ring-sky-500 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
          >
            <option value="all">主责 AI：全部</option>
            <option value="none">未分配</option>
            {owners.map((o) => (
              <option key={o} value={o}>
                {o}
              </option>
            ))}
          </select>
          <button
            disabled={offline || groups.length === 0}
            onClick={() =>
              onQuickCreate(selectedGroupIds[0] ?? groups[0].id, "todo")
            }
            className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white transition hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-sky-500 dark:text-slate-950 dark:hover:bg-sky-400"
          >
            <Plus className="h-3.5 w-3.5" />
            新建任务
          </button>
        </div>
      </div>

      {/* Columns */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-5">
        {KANBAN_COLUMNS.map((colStatus) => {
          const colTasks = filteredTasks.filter((t) => t.status === colStatus);
          const meta = STATUS_META[colStatus];
          return (
            <div
              key={colStatus}
              className="flex min-h-[240px] flex-col rounded-xl border border-slate-200/80 bg-slate-100/70 p-3 dark:border-slate-800 dark:bg-slate-900/50"
            >
              <div className="mb-3 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <span className={`h-2.5 w-2.5 rounded-full ${meta.dot}`} />
                  <h3 className="text-sm font-semibold text-slate-800 dark:text-slate-100">
                    {meta.label}
                  </h3>
                  <span className="rounded-full bg-slate-200/80 px-2 py-0.5 text-[11px] font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-400">
                    {colTasks.length}
                  </span>
                </div>
                {!offline && groups.length > 0 && (
                  <button
                    onClick={() =>
                      onQuickCreate(
                        selectedGroupIds[0] ?? groups[0].id,
                        colStatus
                      )
                    }
                    className="rounded p-1 text-slate-400 hover:bg-slate-200/70 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
                    title={`在「${meta.label}」新建`}
                  >
                    <Plus className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>

              <div className="flex flex-1 flex-col gap-2.5">
                {colTasks.map((task) => {
                  const group = groupMap.get(task.group_id);
                  const priority = PRIORITY_META[task.priority];
                  const next = nextStatus(task.status);
                  return (
                    <div
                      key={task.id}
                      onClick={() => onSelectTask(task)}
                      className="group cursor-pointer rounded-lg border border-slate-200/80 bg-white p-3 shadow-sm transition hover:border-slate-300 hover:shadow dark:border-slate-800 dark:bg-slate-900 dark:hover:border-slate-700"
                    >
                      <div className="mb-1.5 flex items-start justify-between gap-2">
                        <span className="text-sm font-medium leading-snug text-slate-900 dark:text-slate-100">
                          {task.title}
                        </span>
                      </div>

                      {task.blocker ? (
                        <p className="mb-2 flex items-start gap-1 rounded bg-rose-50 px-2 py-1 text-xs text-rose-700 dark:bg-rose-950/50 dark:text-rose-300">
                          <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />
                          <span className="line-clamp-2">卡点：{task.blocker}</span>
                        </p>
                      ) : task.next_action ? (
                        <p className="mb-2 line-clamp-2 text-xs text-slate-500 dark:text-slate-400">
                          下一步：{task.next_action}
                        </p>
                      ) : null}

                      <div className="flex flex-wrap items-center justify-between gap-1.5 pt-1">
                        <div className="flex flex-wrap items-center gap-1">
                          {group && (
                            <span className="inline-flex items-center gap-1 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                              <span
                                className="h-1.5 w-1.5 rounded-full"
                                style={{ backgroundColor: group.color || "#64748b" }}
                              />
                              {group.name}
                            </span>
                          )}
                          {task.owner_ai && (
                            <span className="rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-medium text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300">
                              @{task.owner_ai}
                            </span>
                          )}
                          <span className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${priority.badge}`}>
                            {task.priority.toUpperCase()}
                          </span>
                        </div>

                        {next && !offline && (
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              onMoveStatus(task, next);
                            }}
                            title={`推进到「${STATUS_META[next].label}」`}
                            className="rounded p-1 text-slate-400 opacity-0 transition hover:bg-slate-100 hover:text-slate-700 group-hover:opacity-100 dark:hover:bg-slate-800 dark:hover:text-slate-200"
                          >
                            <ArrowRight className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
                {colTasks.length === 0 && (
                  <div className="flex flex-1 items-center justify-center rounded-lg border border-dashed border-slate-200 py-8 text-xs text-slate-400 dark:border-slate-800">
                    暂无任务
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
