import { useMemo, useState } from "react";
import {
  Brain,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  FolderKanban,
  FolderPlus,
  GitBranch,
  HardDrive,
  Pencil,
  Plus,
  Search,
  Trash2,
  X,
} from "lucide-react";
import type { Memory, ProjectGroup, ProjectWithDecisions } from "../lib/types";
import type { MemoryCategory, MemoryScope, ProjectStatus } from "@project-desk/shared";
import { RoundedSelect } from "./RoundedSelect";

interface ProjectsViewProps {
  groups: ProjectGroup[];
  projects: ProjectWithDecisions[];
  memories: Memory[];
  offline: boolean;
  onCreateGroup: (input: { name: string; description: string; color: string }) => Promise<void>;
  onUpdateGroup: (
    id: string,
    input: { name?: string; description?: string; color?: string; sort_order?: number }
  ) => Promise<void>;
  onDeleteGroup: (id: string) => Promise<void>;
  onCreateProject: (input: {
    group_id: string;
    name: string;
    brief: string;
    repo_url: string | null;
  }) => Promise<void>;
  onUpdateProject: (
    id: string,
    input: {
      group_id?: string;
      name?: string;
      status?: ProjectStatus;
      brief?: string;
      repo_url?: string | null;
      workspace_path?: string | null;
    }
  ) => Promise<void>;
  onDeleteProject: (id: string) => Promise<void>;
  onAddDecision: (
    projectId: string,
    input: { title: string; decision: string; rationale: string }
  ) => Promise<void>;
  onUpdateDecision: (
    id: string,
    input: { title?: string; decision?: string; rationale?: string }
  ) => Promise<void>;
  onDeleteDecision: (id: string) => Promise<void>;
  onCreateMemory: (input: {
    scope: MemoryScope;
    category: MemoryCategory;
    title: string;
    content: string;
    group_id?: string | null;
    project_id?: string | null;
  }) => Promise<void>;
  onUpdateMemory: (
    id: string,
    input: {
      scope?: MemoryScope;
      category?: MemoryCategory;
      title?: string;
      content?: string;
      group_id?: string | null;
      project_id?: string | null;
    }
  ) => Promise<void>;
  onDeleteMemory: (id: string) => Promise<void>;
  onCopySnapshot: (projectId?: string, groupId?: string) => Promise<void>;
}

const COLORS = ["#0ea5e9", "#6366f1", "#10b981", "#f59e0b", "#ef4444", "#64748b"];

const SCOPE_LABELS: Record<MemoryScope, string> = {
  global: "全局",
  group: "项目组",
  project: "具体项目",
};

const CATEGORY_META: Record<MemoryCategory, { label: string; badge: string }> = {
  preference: {
    label: "偏好",
    badge: "bg-violet-50 text-violet-700 dark:bg-violet-950/60 dark:text-violet-300",
  },
  constraint: {
    label: "约束",
    badge: "bg-rose-50 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300",
  },
  fact: {
    label: "事实",
    badge: "bg-sky-50 text-sky-700 dark:bg-sky-950/60 dark:text-sky-300",
  },
  pitfall: {
    label: "踩坑",
    badge: "bg-amber-50 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300",
  },
  context: {
    label: "语境",
    badge: "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300",
  },
};

function formatShortTime(iso?: string): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 16).replace("T", " ");
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  const hh = String(d.getHours()).padStart(2, "0");
  const min = String(d.getMinutes()).padStart(2, "0");
  return `${mm}-${dd} ${hh}:${min}`;
}

function renderReadableMemoryContent(content: string) {
  const lines = content.split(/\r?\n/);
  return (
    <div className="space-y-1 text-xs leading-relaxed text-desk-ink/90">
      {lines.map((rawLine, idx) => {
        const line = rawLine.trim();
        if (!line) {
          return <div key={idx} className="h-1.5" />;
        }
        if (/^[-•*]\s+/.test(line)) {
          return (
            <div key={idx} className="flex items-start gap-2 pl-1">
              <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-sky-500/70" />
              <span className="min-w-0 flex-1 break-words">{line.replace(/^[-•*]\s+/, "")}</span>
            </div>
          );
        }
        const numMatch = line.match(/^(\d+[.)、])\s*(.*)$/);
        if (numMatch) {
          return (
            <div key={idx} className="flex items-start gap-1.5 pl-1">
              <span className="shrink-0 font-mono text-[11px] font-semibold text-desk-muted">
                {numMatch[1]}
              </span>
              <span className="min-w-0 flex-1 break-words">{numMatch[2]}</span>
            </div>
          );
        }
        if (line.length <= 28 && /[:：]$/.test(line)) {
          return (
            <div
              key={idx}
              className="pt-1 text-[11px] font-semibold tracking-wide text-desk-muted"
            >
              {line}
            </div>
          );
        }
        return (
          <p key={idx} className="break-words">
            {line}
          </p>
        );
      })}
    </div>
  );
}

const INPUT_CLS =
  "rounded-xl border border-desk-border bg-desk-surfaceMuted/50 px-3 py-2 text-xs text-desk-ink outline-none transition focus:border-sky-500 focus:bg-desk-surface focus:ring-2 focus:ring-sky-500/20";

export function ProjectsView({
  groups,
  projects,
  memories,
  offline,
  onCreateGroup,
  onUpdateGroup,
  onDeleteGroup,
  onCreateProject,
  onUpdateProject,
  onDeleteProject,
  onAddDecision,
  onUpdateDecision,
  onDeleteDecision,
  onCreateMemory,
  onUpdateMemory,
  onDeleteMemory,
  onCopySnapshot,
}: ProjectsViewProps) {
  const [activeTab, setActiveTab] = useState<"projects" | "memories">("projects");
  const [selectedGroupTab, setSelectedGroupTab] = useState<string>("auto");

  // Group / Project state
  const [showGroupForm, setShowGroupForm] = useState(false);
  const [groupName, setGroupName] = useState("");
  const [groupDesc, setGroupDesc] = useState("");
  const [groupColor, setGroupColor] = useState(COLORS[0]);

  const [newProjectGroupId, setNewProjectGroupId] = useState<string | null>(null);
  const [projName, setProjName] = useState("");
  const [projBrief, setProjBrief] = useState("");
  const [projRepo, setProjRepo] = useState("");

  const [editingProjId, setEditingProjId] = useState<string | null>(null);
  const [editProjGroupId, setEditProjGroupId] = useState("");
  const [editProjName, setEditProjName] = useState("");
  const [editProjStatus, setEditProjStatus] = useState<ProjectStatus>("active");
  const [editProjBrief, setEditProjBrief] = useState("");
  const [editProjRepo, setEditProjRepo] = useState("");
  const [editProjWorkspace, setEditProjWorkspace] = useState("");

  const [editingGroupId, setEditingGroupId] = useState<string | null>(null);
  const [editGroupName, setEditGroupName] = useState("");
  const [editGroupDesc, setEditGroupDesc] = useState("");
  const [editGroupColor, setEditGroupColor] = useState(COLORS[0]);
  const [editGroupSort, setEditGroupSort] = useState("0");

  const [decisionProjId, setDecisionProjId] = useState<string | null>(null);
  const [decTitle, setDecTitle] = useState("");
  const [decValue, setDecValue] = useState("");
  const [decRationale, setDecRationale] = useState("");

  const [editingDecId, setEditingDecId] = useState<string | null>(null);
  const [editDecTitle, setEditDecTitle] = useState("");
  const [editDecValue, setEditDecValue] = useState("");
  const [editDecRationale, setEditDecRationale] = useState("");

  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Memory create & filter state
  const [showMemForm, setShowMemForm] = useState(false);
  const [memTitle, setMemTitle] = useState("");
  const [memContent, setMemContent] = useState("");
  const [memCategory, setMemCategory] = useState<MemoryCategory>("context");
  const [memScope, setMemScope] = useState<MemoryScope>("global");
  const [memGroupId, setMemGroupId] = useState("");
  const [memProjectId, setMemProjectId] = useState("");
  const [memFilterScope, setMemFilterScope] = useState<string>("all");
  const [memFilterCategory, setMemFilterCategory] = useState<string>("all");
  const [memSearch, setMemSearch] = useState("");
  const [collapsedMemGroups, setCollapsedMemGroups] = useState<Record<string, boolean>>({});
  const [expandedMemIds, setExpandedMemIds] = useState<Record<string, boolean>>({});

  // Memory inline edit state
  const [editingMemId, setEditingMemId] = useState<string | null>(null);
  const [editMemTitle, setEditMemTitle] = useState("");
  const [editMemContent, setEditMemContent] = useState("");
  const [editMemScope, setEditMemScope] = useState<MemoryScope>("global");
  const [editMemCategory, setEditMemCategory] = useState<MemoryCategory>("context");
  const [editMemGroupId, setEditMemGroupId] = useState("");
  const [editMemProjectId, setEditMemProjectId] = useState("");
  const [savingMem, setSavingMem] = useState(false);

  const projectMap = useMemo(() => new Map(projects.map((p) => [p.id, p])), [projects]);

  const handleCopy = async (key: string, projectId?: string, groupId?: string) => {
    await onCopySnapshot(projectId, groupId);
    setCopiedId(key);
    setTimeout(() => setCopiedId(null), 2000);
  };

  const startEditMemory = (m: Memory) => {
    setEditingMemId(m.id);
    setEditMemTitle(m.title);
    setEditMemContent(m.content);
    setEditMemScope(m.scope);
    setEditMemCategory(m.category);
    const derivedGroupId =
      m.group_id || (m.project_id ? projectMap.get(m.project_id)?.group_id ?? "" : "");
    setEditMemGroupId(derivedGroupId);
    setEditMemProjectId(m.project_id ?? "");
  };

  const matchGroupOf = (m: Memory): string | null => {
    if (m.group_id) return m.group_id;
    if (m.project_id) return projectMap.get(m.project_id)?.group_id ?? null;
    return null;
  };

  const memorySections = useMemo(() => {
    const q = memSearch.trim().toLowerCase();
    const filtered = memories.filter((m) => {
      if (memFilterCategory !== "all" && m.category !== memFilterCategory) return false;
      if (memFilterScope === "global" && m.scope !== "global") return false;
      if (memFilterScope.startsWith("g:") && matchGroupOf(m) !== memFilterScope.slice(2)) {
        return false;
      }
      if (q) {
        const hay = `${m.title}\n${m.content}\n${m.category}\n${m.source_actor}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const sections: Array<{
      key: string;
      label: string;
      color?: string;
      items: Memory[];
    }> = [];

    const globalItems = filtered.filter((m) => m.scope === "global");
    if (globalItems.length > 0) {
      sections.push({
        key: "global",
        label: "全局共享记忆",
        color: "#0ea5e9",
        items: globalItems,
      });
    }

    const usedIds = new Set(globalItems.map((m) => m.id));
    for (const g of groups) {
      const gItems = filtered.filter((m) => !usedIds.has(m.id) && matchGroupOf(m) === g.id);
      if (gItems.length > 0) {
        sections.push({
          key: `g:${g.id}`,
          label: g.name,
          color: g.color || "#64748b",
          items: gItems,
        });
        gItems.forEach((m) => usedIds.add(m.id));
      }
    }

    const otherItems = filtered.filter((m) => !usedIds.has(m.id));
    if (otherItems.length > 0) {
      sections.push({
        key: "other",
        label: "其他未归类记忆",
        color: "#94a3b8",
        items: otherItems,
      });
    }
    return sections;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [memories, groups, projectMap, memFilterScope, memFilterCategory, memSearch]);

  return (
    <div className="mx-auto max-w-6xl space-y-5">
      {/* Top Frosted Tab Bar & Contextual Actions */}
      <div className="desk-glass flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-desk-border p-3.5 shadow-sm">
        <div className="flex rounded-xl border border-desk-border bg-desk-surfaceMuted p-1 text-xs">
          <button
            type="button"
            onClick={() => setActiveTab("projects")}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 font-medium transition ${
              activeTab === "projects"
                ? "bg-desk-surface text-desk-ink shadow-sm ring-1 ring-desk-border"
                : "text-desk-muted hover:text-desk-ink"
            }`}
          >
            <FolderKanban className="h-3.5 w-3.5" />
            项目与决策
            <span className="rounded-full bg-desk-bg px-1.5 py-0.5 text-[10px] font-semibold text-desk-muted">
              {projects.length}
            </span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("memories")}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 font-medium transition ${
              activeTab === "memories"
                ? "bg-desk-surface text-desk-ink shadow-sm ring-1 ring-desk-border"
                : "text-desk-muted hover:text-desk-ink"
            }`}
          >
            <Brain className="h-3.5 w-3.5" />
            共享记忆（人机共读）
            <span className="rounded-full bg-desk-bg px-1.5 py-0.5 text-[10px] font-semibold text-desk-muted">
              {memories.length}
            </span>
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void handleCopy("all")}
            className="inline-flex items-center gap-1.5 rounded-xl border border-desk-border bg-desk-surface px-3 py-1.5 text-xs font-medium text-desk-ink hover:bg-desk-surfaceMuted"
          >
            {copiedId === "all" ? (
              <Check className="h-3.5 w-3.5 text-emerald-500" />
            ) : (
              <Copy className="h-3.5 w-3.5 text-desk-muted" />
            )}
            {copiedId === "all" ? "已复制全局快照" : "复制全局 AI 快照"}
          </button>

          {activeTab === "projects" ? (
            <button
              type="button"
              disabled={offline}
              onClick={() => setShowGroupForm((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-desk-accent px-3.5 py-1.5 text-xs font-semibold text-desk-accentFg shadow-sm hover:opacity-90 disabled:opacity-50"
            >
              <FolderPlus className="h-3.5 w-3.5" />
              新建项目组
            </button>
          ) : (
            <button
              type="button"
              disabled={offline}
              onClick={() => setShowMemForm((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-desk-accent px-3.5 py-1.5 text-xs font-semibold text-desk-accentFg shadow-sm hover:opacity-90 disabled:opacity-50"
            >
              <Plus className="h-3.5 w-3.5" />
              新增记忆
            </button>
          )}
        </div>
      </div>

      {/* TAB 1: PROJECTS & DECISIONS */}
      {activeTab === "projects" && (
        <div className="space-y-6">
          {showGroupForm && (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (!groupName.trim()) return;
                await onCreateGroup({
                  name: groupName.trim(),
                  description: groupDesc.trim(),
                  color: groupColor,
                });
                setGroupName("");
                setGroupDesc("");
                setShowGroupForm(false);
              }}
              className="grid gap-3 rounded-2xl border border-desk-border bg-desk-surface p-4 shadow-sm sm:grid-cols-4"
            >
              <input
                value={groupName}
                onChange={(e) => setGroupName(e.target.value)}
                placeholder="项目组名称"
                className={INPUT_CLS}
              />
              <input
                value={groupDesc}
                onChange={(e) => setGroupDesc(e.target.value)}
                placeholder="简短说明"
                className={INPUT_CLS}
              />
              <div className="flex items-center gap-2">
                {COLORS.map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setGroupColor(c)}
                    className={`h-6 w-6 rounded-full transition ${
                      groupColor === c
                        ? "ring-2 ring-desk-ink ring-offset-2 ring-offset-desk-surface"
                        : ""
                    }`}
                    style={{ backgroundColor: c }}
                  />
                ))}
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowGroupForm(false)}
                  className="rounded-xl px-3 py-1.5 text-xs text-desk-muted hover:bg-desk-surfaceMuted"
                >
                  取消
                </button>
                <button
                  type="submit"
                  className="rounded-xl bg-desk-accent px-4 py-1.5 text-xs font-semibold text-desk-accentFg hover:opacity-90"
                >
                  保存
                </button>
              </div>
            </form>
          )}

          {groups.length === 0 && (
            <div className="rounded-2xl border border-dashed border-desk-border bg-desk-surface py-14 text-center text-sm text-desk-muted">
              还没有项目组，点击右上角新建。
            </div>
          )}

          {groups.length > 0 && (() => {
            const effectiveGroupId =
              selectedGroupTab === "auto"
                ? (groups.find((g) => projects.some((p) => p.group_id === g.id))?.id ?? groups[0].id)
                : selectedGroupTab;
            const visibleGroups =
              effectiveGroupId === "all"
                ? groups
                : groups.filter((g) => g.id === effectiveGroupId);

            return (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center gap-1.5 px-0.5">
                  <button
                    type="button"
                    onClick={() => setSelectedGroupTab("all")}
                    className={`rounded-full px-3.5 py-1.5 text-xs font-medium transition ${
                      effectiveGroupId === "all"
                        ? "bg-desk-accent text-desk-accentFg shadow-sm"
                        : "bg-desk-surface text-desk-muted ring-1 ring-desk-border hover:text-desk-ink"
                    }`}
                  >
                    全部 ({projects.length})
                  </button>
                  {groups.map((g) => {
                    const count = projects.filter((p) => p.group_id === g.id).length;
                    const active = effectiveGroupId === g.id;
                    return (
                      <button
                        key={g.id}
                        type="button"
                        onClick={() => setSelectedGroupTab(g.id)}
                        className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-medium transition ${
                          active
                            ? "bg-desk-accent text-desk-accentFg shadow-sm"
                            : "bg-desk-surface text-desk-muted ring-1 ring-desk-border hover:text-desk-ink"
                        }`}
                      >
                        <span
                          className="h-2 w-2 rounded-full"
                          style={{ backgroundColor: active ? "currentColor" : g.color || "#64748b" }}
                        />
                        {g.name}
                        <span className={`text-[10px] tabular-nums ${active ? "opacity-80" : "text-desk-muted"}`}>
                          {count}
                        </span>
                      </button>
                    );
                  })}
                </div>

                {visibleGroups.map((g) => {
            const gProjects = projects.filter((p) => p.group_id === g.id);
            return (
              <section key={g.id} className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 px-1">
                  <div className="flex items-center gap-2">
                    <span
                      className="h-3 w-3 rounded-full"
                      style={{ backgroundColor: g.color || "#64748b" }}
                    />
                    <h3 className="text-base font-bold text-desk-ink">{g.name}</h3>
                    {g.description && (
                      <span className="text-xs text-desk-muted">{g.description}</span>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    {!offline && (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            if (editingGroupId === g.id) {
                              setEditingGroupId(null);
                            } else {
                              setEditingGroupId(g.id);
                              setEditGroupName(g.name);
                              setEditGroupDesc(g.description ?? "");
                              setEditGroupColor(g.color || COLORS[0]);
                              setEditGroupSort(String(g.sort_order ?? 0));
                            }
                          }}
                          title="编辑项目组"
                          className="rounded-lg p-1.5 text-desk-muted hover:bg-desk-surface hover:text-desk-ink"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            if (window.confirm(`确定删除项目组「${g.name}」吗？（组内项目会受影响）`)) {
                              void onDeleteGroup(g.id);
                              if (selectedGroupTab === g.id) setSelectedGroupTab("all");
                            }
                          }}
                          title="删除项目组"
                          className="rounded-lg p-1.5 text-desk-muted hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/60"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      onClick={() => void handleCopy(`g:${g.id}`, undefined, g.id)}
                      className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs text-desk-muted hover:bg-desk-surface hover:text-desk-ink"
                    >
                      {copiedId === `g:${g.id}` ? (
                        <Check className="h-3 w-3 text-emerald-500" />
                      ) : (
                        <Copy className="h-3 w-3" />
                      )}
                      组快照
                    </button>
                    <button
                      type="button"
                      disabled={offline}
                      onClick={() => setNewProjectGroupId(g.id)}
                      className="inline-flex items-center gap-1 rounded-xl border border-desk-border bg-desk-surface px-3 py-1 text-xs font-medium text-desk-ink hover:bg-desk-surfaceMuted disabled:opacity-50"
                    >
                      <Plus className="h-3 w-3" />
                      新建项目
                    </button>
                  </div>
                </div>

                {editingGroupId === g.id && (
                  <form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      if (!editGroupName.trim()) return;
                      await onUpdateGroup(g.id, {
                        name: editGroupName.trim(),
                        description: editGroupDesc.trim(),
                        color: editGroupColor,
                        sort_order: Number(editGroupSort) || 0,
                      });
                      setEditingGroupId(null);
                    }}
                    className="grid gap-3 rounded-2xl border border-desk-border bg-desk-surface p-4 shadow-sm sm:grid-cols-5"
                  >
                    <input
                      value={editGroupName}
                      onChange={(e) => setEditGroupName(e.target.value)}
                      placeholder="项目组名称"
                      className={INPUT_CLS}
                    />
                    <input
                      value={editGroupDesc}
                      onChange={(e) => setEditGroupDesc(e.target.value)}
                      placeholder="描述（可选）"
                      className={INPUT_CLS}
                    />
                    <input
                      type="number"
                      value={editGroupSort}
                      onChange={(e) => setEditGroupSort(e.target.value)}
                      placeholder="排序"
                      className={INPUT_CLS}
                    />
                    <div className="flex items-center gap-2">
                      {COLORS.map((c) => (
                        <button
                          key={c}
                          type="button"
                          onClick={() => setEditGroupColor(c)}
                          className={`h-6 w-6 rounded-full transition ${
                            editGroupColor === c
                              ? "ring-2 ring-desk-ink ring-offset-2 ring-offset-desk-surface"
                              : ""
                          }`}
                          style={{ backgroundColor: c }}
                        />
                      ))}
                    </div>
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setEditingGroupId(null)}
                        className="rounded-xl px-3 py-1.5 text-xs text-desk-muted hover:bg-desk-surfaceMuted"
                      >
                        取消
                      </button>
                      <button
                        type="submit"
                        className="rounded-xl bg-desk-accent px-4 py-1.5 text-xs font-semibold text-desk-accentFg hover:opacity-90"
                      >
                        保存
                      </button>
                    </div>
                  </form>
                )}

                {newProjectGroupId === g.id && (
                  <form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      if (!projName.trim()) return;
                      await onCreateProject({
                        group_id: g.id,
                        name: projName.trim(),
                        brief: projBrief.trim(),
                        repo_url: projRepo.trim() || null,
                      });
                      setProjName("");
                      setProjBrief("");
                      setProjRepo("");
                      setNewProjectGroupId(null);
                    }}
                    className="space-y-2.5 rounded-2xl border border-desk-border bg-desk-surface p-4 shadow-sm"
                  >
                    <div className="grid gap-2 sm:grid-cols-2">
                      <input
                        value={projName}
                        onChange={(e) => setProjName(e.target.value)}
                        placeholder="项目名称"
                        className={INPUT_CLS}
                      />
                      <input
                        value={projRepo}
                        onChange={(e) => setProjRepo(e.target.value)}
                        placeholder="仓库 URL（可选）"
                        className={INPUT_CLS}
                      />
                    </div>
                    <textarea
                      value={projBrief}
                      onChange={(e) => setProjBrief(e.target.value)}
                      rows={2}
                      placeholder="项目简报"
                      className={`w-full ${INPUT_CLS}`}
                    />
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setNewProjectGroupId(null)}
                        className="rounded-xl px-3 py-1.5 text-xs text-desk-muted hover:bg-desk-surfaceMuted"
                      >
                        取消
                      </button>
                      <button
                        type="submit"
                        className="rounded-xl bg-desk-accent px-4 py-1.5 text-xs font-semibold text-desk-accentFg hover:opacity-90"
                      >
                        创建项目
                      </button>
                    </div>
                  </form>
                )}

                <div className="grid gap-4 md:grid-cols-2">
                  {gProjects.map((p) => (
                    <div
                      key={p.id}
                      className="flex flex-col rounded-2xl border border-desk-border bg-desk-surface p-4 sm:p-5 shadow-sm"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 space-y-1">
                          <h4 className="text-sm font-bold text-desk-ink">{p.name}</h4>
                          <div className="flex flex-wrap items-center gap-2">
                            {p.repo_url && (
                              <a
                                href={p.repo_url}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex items-center gap-1 text-[11px] text-sky-600 hover:underline dark:text-sky-400"
                              >
                                <GitBranch className="h-3 w-3 shrink-0" />
                                <span className="truncate">
                                  {p.repo_url.replace(/^https?:\/\//, "")}
                                </span>
                              </a>
                            )}
                            {p.workspace_path && (
                              <span
                                title={p.workspace_path}
                                className="inline-flex max-w-[240px] items-center gap-1 rounded-md bg-desk-surfaceMuted px-1.5 py-0.5 font-mono text-[10px] text-desk-muted ring-1 ring-desk-border/70"
                              >
                                <HardDrive className="h-2.5 w-2.5 shrink-0" />
                                <span className="truncate">{p.workspace_path}</span>
                              </span>
                            )}
                          </div>
                        </div>
                        <div className="flex shrink-0 items-center gap-1.5">
                          {!offline && (
                            <button
                              type="button"
                              onClick={() => {
                                if (editingProjId === p.id) {
                                  setEditingProjId(null);
                                } else {
                                  setEditingProjId(p.id);
                                  setEditProjGroupId(p.group_id);
                                  setEditProjName(p.name);
                                  setEditProjStatus(p.status);
                                  setEditProjBrief(p.brief);
                                  setEditProjRepo(p.repo_url ?? "");
                                  setEditProjWorkspace(p.workspace_path ?? "");
                                }
                              }}
                              title="编辑项目简报 / 状态"
                              className="rounded-lg p-1.5 text-desk-muted hover:bg-desk-surfaceMuted hover:text-desk-ink"
                            >
                              <Pencil className="h-3.5 w-3.5" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => void handleCopy(`p:${p.id}`, p.id)}
                            className="inline-flex items-center gap-1 rounded-lg border border-desk-border bg-desk-surfaceMuted px-2.5 py-1 text-[11px] font-medium text-desk-ink hover:bg-desk-bg"
                          >
                            {copiedId === `p:${p.id}` ? (
                              <Check className="h-3 w-3 text-emerald-500" />
                            ) : (
                              <Copy className="h-3 w-3 text-desk-muted" />
                            )}
                            {copiedId === `p:${p.id}` ? "已复制" : "AI 快照"}
                          </button>
                        </div>
                      </div>

                      {editingProjId === p.id ? (
                        <form
                          onSubmit={async (e) => {
                            e.preventDefault();
                            if (!editProjName.trim()) return;
                            await onUpdateProject(p.id, {
                              group_id: editProjGroupId || p.group_id,
                              name: editProjName.trim(),
                              status: editProjStatus,
                              brief: editProjBrief.trim(),
                              repo_url: editProjRepo.trim() || null,
                              workspace_path: editProjWorkspace.trim() || null,
                            });
                            setEditingProjId(null);
                          }}
                          className="mt-3 space-y-2 rounded-xl border border-desk-border bg-desk-surfaceMuted/50 p-3 text-xs"
                        >
                          <div className="flex flex-wrap gap-2">
                            <input
                              value={editProjName}
                              onChange={(e) => setEditProjName(e.target.value)}
                              placeholder="项目名称"
                              className={`min-w-[140px] flex-1 ${INPUT_CLS}`}
                            />
                            <RoundedSelect
                              value={editProjGroupId}
                              onChange={setEditProjGroupId}
                              options={groups.map((grp) => ({
                                value: grp.id,
                                label: grp.name,
                              }))}
                            />
                            <RoundedSelect
                              value={editProjStatus}
                              onChange={(v) => setEditProjStatus(v as ProjectStatus)}
                              options={[
                                { value: "active", label: "进行中" },
                                { value: "paused", label: "暂停" },
                                { value: "completed", label: "已完成" },
                                { value: "archived", label: "已归档" },
                              ]}
                            />
                          </div>
                          <input
                            value={editProjRepo}
                            onChange={(e) => setEditProjRepo(e.target.value)}
                            placeholder="仓库 URL（可选）"
                            className={`w-full ${INPUT_CLS}`}
                          />
                          <input
                            value={editProjWorkspace}
                            onChange={(e) => setEditProjWorkspace(e.target.value)}
                            placeholder="本地工作目录 workspace_path（可选，供本地 CLI 监听使用）"
                            className={`w-full font-mono ${INPUT_CLS}`}
                          />
                          <textarea
                            value={editProjBrief}
                            onChange={(e) => setEditProjBrief(e.target.value)}
                            rows={3}
                            placeholder="项目简报..."
                            className={`w-full ${INPUT_CLS}`}
                          />
                          <div className="flex items-center justify-between gap-2">
                            <button
                              type="button"
                              onClick={() => {
                                if (window.confirm(`确定删除项目「${p.name}」吗？`)) {
                                  void onDeleteProject(p.id);
                                  setEditingProjId(null);
                                }
                              }}
                              className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium text-rose-600 hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-950/50"
                            >
                              <Trash2 className="h-3 w-3" />
                              删除项目
                            </button>
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => setEditingProjId(null)}
                                className="px-2.5 py-1 text-[11px] text-desk-muted"
                              >
                                取消
                              </button>
                              <button
                                type="submit"
                                className="rounded-lg bg-desk-accent px-3 py-1 text-[11px] font-semibold text-desk-accentFg hover:opacity-90"
                              >
                                保存项目
                              </button>
                            </div>
                          </div>
                        </form>
                      ) : (
                        p.brief && (
                          <div className="mt-3 rounded-xl border border-desk-border/60 bg-desk-surfaceMuted/35 px-3 py-2.5">
                            {renderReadableMemoryContent(p.brief)}
                          </div>
                        )
                      )}

                      <div className="mt-4 border-t border-desk-border/70 pt-3">
                        <div className="mb-2 flex items-center justify-between">
                          <span className="text-[11px] font-semibold text-desk-muted">
                            已定决策 ({p.decisions.length})
                          </span>
                          {!offline && (
                            <button
                              type="button"
                              onClick={() => setDecisionProjId(p.id)}
                              className="text-[11px] font-medium text-sky-600 hover:underline dark:text-sky-400"
                            >
                              + 记录决策
                            </button>
                          )}
                        </div>

                        {decisionProjId === p.id && (
                          <form
                            onSubmit={async (e) => {
                              e.preventDefault();
                              if (!decTitle.trim() || !decValue.trim()) return;
                              await onAddDecision(p.id, {
                                title: decTitle.trim(),
                                decision: decValue.trim(),
                                rationale: decRationale.trim(),
                              });
                              setDecTitle("");
                              setDecValue("");
                              setDecRationale("");
                              setDecisionProjId(null);
                            }}
                            className="mb-2.5 space-y-1.5 rounded-xl border border-desk-border bg-desk-surfaceMuted/50 p-2.5"
                          >
                            <input
                              value={decTitle}
                              onChange={(e) => setDecTitle(e.target.value)}
                              placeholder="决策主题"
                              className={`w-full ${INPUT_CLS}`}
                            />
                            <input
                              value={decValue}
                              onChange={(e) => setDecValue(e.target.value)}
                              placeholder="拍板结论"
                              className={`w-full ${INPUT_CLS}`}
                            />
                            <input
                              value={decRationale}
                              onChange={(e) => setDecRationale(e.target.value)}
                              placeholder="简要原因（可选）"
                              className={`w-full ${INPUT_CLS}`}
                            />
                            <div className="flex justify-end gap-2 pt-1">
                              <button
                                type="button"
                                onClick={() => setDecisionProjId(null)}
                                className="text-[11px] text-desk-muted"
                              >
                                取消
                              </button>
                              <button
                                type="submit"
                                className="rounded-lg bg-desk-accent px-2.5 py-1 text-[11px] font-semibold text-desk-accentFg"
                              >
                                保存
                              </button>
                            </div>
                          </form>
                        )}

                        <ul className="space-y-2">
                          {p.decisions.map((d) => (
                            <li
                              key={d.id}
                              className="group space-y-1 rounded-xl border border-desk-border/60 bg-desk-surfaceMuted/50 px-3.5 py-2.5 text-xs leading-relaxed"
                            >
                              {editingDecId === d.id ? (
                                <form
                                  onSubmit={async (e) => {
                                    e.preventDefault();
                                    if (!editDecTitle.trim() || !editDecValue.trim()) return;
                                    await onUpdateDecision(d.id, {
                                      title: editDecTitle.trim(),
                                      decision: editDecValue.trim(),
                                      rationale: editDecRationale.trim(),
                                    });
                                    setEditingDecId(null);
                                  }}
                                  className="space-y-1.5"
                                >
                                  <input
                                    value={editDecTitle}
                                    onChange={(e) => setEditDecTitle(e.target.value)}
                                    placeholder="决策主题"
                                    className={`w-full ${INPUT_CLS}`}
                                  />
                                  <input
                                    value={editDecValue}
                                    onChange={(e) => setEditDecValue(e.target.value)}
                                    placeholder="拍板结论"
                                    className={`w-full ${INPUT_CLS}`}
                                  />
                                  <input
                                    value={editDecRationale}
                                    onChange={(e) => setEditDecRationale(e.target.value)}
                                    placeholder="简要原因（可选）"
                                    className={`w-full ${INPUT_CLS}`}
                                  />
                                  <div className="flex justify-end gap-2 pt-1">
                                    <button
                                      type="button"
                                      onClick={() => setEditingDecId(null)}
                                      className="text-[11px] text-desk-muted"
                                    >
                                      取消
                                    </button>
                                    <button
                                      type="submit"
                                      className="rounded-lg bg-desk-accent px-2.5 py-1 text-[11px] font-semibold text-desk-accentFg"
                                    >
                                      保存
                                    </button>
                                  </div>
                                </form>
                              ) : (
                                <>
                                  <div className="flex items-start justify-between gap-2">
                                    <div className="font-semibold text-desk-ink">{d.title}</div>
                                    {!offline && (
                                      <div className="flex shrink-0 items-center gap-0.5 opacity-60 transition group-hover:opacity-100">
                                        <button
                                          type="button"
                                          onClick={() => {
                                            setEditingDecId(d.id);
                                            setEditDecTitle(d.title);
                                            setEditDecValue(d.decision);
                                            setEditDecRationale(d.rationale ?? "");
                                          }}
                                          title="编辑决策"
                                          className="rounded p-1 text-desk-muted hover:bg-desk-surface hover:text-desk-ink"
                                        >
                                          <Pencil className="h-3 w-3" />
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => void onDeleteDecision(d.id)}
                                          title="删除决策"
                                          className="rounded p-1 text-desk-muted hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/60"
                                        >
                                          <Trash2 className="h-3 w-3" />
                                        </button>
                                      </div>
                                    )}
                                  </div>
                                  <div className="text-desk-ink/85">{d.decision}</div>
                                  {d.rationale && (
                                    <div className="text-[11px] text-desk-muted">{d.rationale}</div>
                                  )}
                                </>
                              )}
                            </li>
                          ))}
                          {p.decisions.length === 0 && (
                            <li className="text-[11px] text-desk-muted">暂无已定决策</li>
                          )}
                        </ul>
                      </div>
                    </div>
                  ))}
                  {gProjects.length === 0 && (
                    <div className="col-span-full rounded-2xl border border-dashed border-desk-border bg-desk-surface/60 py-8 text-center text-xs text-desk-muted">
                      此项目组下暂无项目
                    </div>
                  )}
                </div>
              </section>
            );
          })}
              </div>
            );
          })()}
        </div>
      )}

      {/* TAB 2: HUMAN-READABLE & EDITABLE SHARED MEMORIES */}
      {activeTab === "memories" && (
        <div className="space-y-4">
          {/* Filter bar */}
          <div className="flex flex-col gap-3 rounded-2xl border border-desk-border bg-desk-surface p-3.5 shadow-sm">
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setMemFilterScope("all")}
                  className={`rounded-full px-3 py-1 text-[11px] font-medium transition ${
                    memFilterScope === "all"
                      ? "bg-desk-accent text-desk-accentFg shadow-sm"
                      : "border border-desk-border bg-desk-surfaceMuted text-desk-muted hover:text-desk-ink"
                  }`}
                >
                  全部
                </button>
                <button
                  type="button"
                  onClick={() => setMemFilterScope("global")}
                  className={`rounded-full px-3 py-1 text-[11px] font-medium transition ${
                    memFilterScope === "global"
                      ? "bg-desk-accent text-desk-accentFg shadow-sm"
                      : "border border-desk-border bg-desk-surfaceMuted text-desk-muted hover:text-desk-ink"
                  }`}
                >
                  全局
                </button>
                {groups.map((g) => (
                  <button
                    key={g.id}
                    type="button"
                    onClick={() => setMemFilterScope(`g:${g.id}`)}
                    className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-medium transition ${
                      memFilterScope === `g:${g.id}`
                        ? "bg-desk-accent text-desk-accentFg shadow-sm"
                        : "border border-desk-border bg-desk-surfaceMuted text-desk-muted hover:text-desk-ink"
                    }`}
                  >
                    <span
                      className="h-2 w-2 rounded-full"
                      style={{ backgroundColor: g.color || "#64748b" }}
                    />
                    {g.name}
                  </button>
                ))}
              </div>

              <div className="relative min-w-[200px] flex-1">
                <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-desk-muted" />
                <input
                  value={memSearch}
                  onChange={(e) => setMemSearch(e.target.value)}
                  placeholder="搜索记忆标题、正文或来源..."
                  className={`w-full py-1.5 pl-8 pr-3 ${INPUT_CLS}`}
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5 border-t border-desk-border/60 pt-2.5">
              <span className="mr-1 text-[11px] text-desk-muted">分类：</span>
              <button
                type="button"
                onClick={() => setMemFilterCategory("all")}
                className={`rounded-md px-2 py-0.5 text-[11px] font-medium transition ${
                  memFilterCategory === "all"
                    ? "bg-desk-ink text-desk-surface"
                    : "text-desk-muted hover:bg-desk-surfaceMuted hover:text-desk-ink"
                }`}
              >
                全部分类
              </button>
              {(Object.keys(CATEGORY_META) as MemoryCategory[]).map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setMemFilterCategory(cat)}
                  className={`rounded-md px-2 py-0.5 text-[11px] font-medium transition ${
                    memFilterCategory === cat
                      ? "bg-desk-ink text-desk-surface"
                      : "text-desk-muted hover:bg-desk-surfaceMuted hover:text-desk-ink"
                  }`}
                >
                  {CATEGORY_META[cat].label}
                </button>
              ))}
              <span className="ml-auto text-[11px] text-desk-muted">
                修改后自动同步至全部 MCP 与 AI 快照
              </span>
            </div>
          </div>

          {/* Create Memory Form */}
          {showMemForm && (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (!memTitle.trim() || !memContent.trim()) return;
                const selectedProj =
                  memScope === "project" ? projects.find((p) => p.id === memProjectId) : undefined;
                const resolvedGroupId =
                  memScope === "global"
                    ? null
                    : memScope === "project"
                      ? selectedProj?.group_id ?? (memGroupId || null)
                      : memGroupId || null;
                await onCreateMemory({
                  scope: memScope,
                  category: memCategory,
                  title: memTitle.trim(),
                  content: memContent.trim(),
                  group_id: resolvedGroupId,
                  project_id: memScope === "project" ? memProjectId || null : null,
                });
                setMemTitle("");
                setMemContent("");
                setShowMemForm(false);
              }}
              className="space-y-3 rounded-2xl border border-desk-border bg-desk-surface p-4 shadow-sm"
            >
              <div className="text-xs font-bold text-desk-ink">新增共享记忆</div>
              <div className="flex flex-wrap gap-2">
                <input
                  value={memTitle}
                  onChange={(e) => setMemTitle(e.target.value)}
                  placeholder="记忆标题（简明概括）"
                  className={`min-w-[220px] flex-1 ${INPUT_CLS}`}
                />
                <RoundedSelect
                  value={memScope}
                  onChange={(v) => {
                    const nextScope = v as MemoryScope;
                    setMemScope(nextScope);
                    if (nextScope !== "global" && !memGroupId && groups[0]) {
                      setMemGroupId(groups[0].id);
                    }
                    if (nextScope === "project" && !memProjectId && projects[0]) {
                      setMemProjectId(projects[0].id);
                    }
                  }}
                  options={[
                    { value: "global", label: "全局共享" },
                    { value: "group", label: "项目组级" },
                    { value: "project", label: "具体项目级" },
                  ]}
                />
                {(memScope === "group" || memScope === "project") && groups.length > 0 && (
                  <RoundedSelect
                    value={memGroupId || groups[0]?.id || ""}
                    onChange={(v) => {
                      setMemGroupId(v);
                      const firstProj = projects.find((p) => p.group_id === v);
                      setMemProjectId(firstProj?.id ?? "");
                    }}
                    options={groups.map((g) => ({ value: g.id, label: g.name }))}
                  />
                )}
                {memScope === "project" && (
                  <RoundedSelect
                    value={memProjectId}
                    onChange={(v) => setMemProjectId(v)}
                    options={projects
                      .filter((p) => !memGroupId || p.group_id === memGroupId)
                      .map((p) => ({ value: p.id, label: p.name }))}
                  />
                )}
                <RoundedSelect
                  value={memCategory}
                  onChange={(v) => setMemCategory(v as MemoryCategory)}
                  options={(Object.keys(CATEGORY_META) as MemoryCategory[]).map((cat) => ({
                    value: cat,
                    label: CATEGORY_META[cat].label,
                  }))}
                />
              </div>
              <textarea
                value={memContent}
                onChange={(e) => setMemContent(e.target.value)}
                rows={5}
                placeholder={"支持换行与列表排版，例如：\n- 规则 1\n- 规则 2"}
                className={`w-full font-sans ${INPUT_CLS}`}
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowMemForm(false)}
                  className="rounded-xl px-3 py-1.5 text-xs text-desk-muted hover:bg-desk-surfaceMuted"
                >
                  取消
                </button>
                <button
                  type="submit"
                  className="rounded-xl bg-desk-accent px-4 py-1.5 text-xs font-semibold text-desk-accentFg hover:opacity-90"
                >
                  保存记忆
                </button>
              </div>
            </form>
          )}

          {memorySections.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-desk-border bg-desk-surface py-12 text-center text-xs text-desk-muted">
              当前筛选下暂无共享记忆
            </div>
          ) : (
            <div className="space-y-4">
              {memorySections.map((sec) => {
                const collapsed = Boolean(collapsedMemGroups[sec.key]);
                return (
                  <section
                    key={sec.key}
                    className="rounded-2xl border border-desk-border bg-desk-surfaceMuted/50 p-3.5 sm:p-4"
                  >
                    <button
                      type="button"
                      onClick={() =>
                        setCollapsedMemGroups((prev) => ({
                          ...prev,
                          [sec.key]: !prev[sec.key],
                        }))
                      }
                      className="flex w-full items-center gap-2 text-left text-sm font-bold text-desk-ink"
                    >
                      {collapsed ? (
                        <ChevronRight className="h-4 w-4 text-desk-muted" />
                      ) : (
                        <ChevronDown className="h-4 w-4 text-desk-muted" />
                      )}
                      <span
                        className="h-2.5 w-2.5 rounded-full"
                        style={{ backgroundColor: sec.color || "#64748b" }}
                      />
                      <span>{sec.label}</span>
                      <span className="rounded-full bg-desk-surface px-2 py-0.5 text-[11px] font-medium text-desk-muted ring-1 ring-desk-border">
                        {sec.items.length}
                      </span>
                    </button>

                    {!collapsed && (
                      <div className="mt-3 grid gap-3 lg:grid-cols-2">
                        {sec.items.map((m) => {
                          const isEditing = editingMemId === m.id;
                          const isExpanded = Boolean(expandedMemIds[m.id]);
                          const lineCount = m.content.split(/\r?\n/).length;
                          const isLong = lineCount > 8 || m.content.length > 260;
                          const projName = m.project_id
                            ? projectMap.get(m.project_id)?.name
                            : null;
                          const catMeta = CATEGORY_META[m.category] ?? {
                            label: m.category,
                            badge: "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300",
                          };

                          if (isEditing) {
                            return (
                              <form
                                key={m.id}
                                onSubmit={async (e) => {
                                  e.preventDefault();
                                  if (!editMemTitle.trim() || !editMemContent.trim()) return;
                                  setSavingMem(true);
                                  try {
                                    const selectedProj =
                                      editMemScope === "project"
                                        ? projects.find((p) => p.id === editMemProjectId)
                                        : undefined;
                                    const resolvedGroupId =
                                      editMemScope === "global"
                                        ? null
                                        : editMemScope === "project"
                                          ? selectedProj?.group_id ?? (editMemGroupId || null)
                                          : editMemGroupId || null;
                                    await onUpdateMemory(m.id, {
                                      scope: editMemScope,
                                      category: editMemCategory,
                                      title: editMemTitle.trim(),
                                      content: editMemContent.trim(),
                                      group_id: resolvedGroupId,
                                      project_id:
                                        editMemScope === "project"
                                          ? editMemProjectId || null
                                          : null,
                                    });
                                    setEditingMemId(null);
                                  } finally {
                                    setSavingMem(false);
                                  }
                                }}
                                className="space-y-2.5 rounded-2xl border border-sky-400/70 bg-desk-surface p-4 shadow-md"
                              >
                                <div className="flex items-center justify-between">
                                  <span className="text-xs font-bold text-desk-ink">
                                    编辑共享记忆
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => setEditingMemId(null)}
                                    className="rounded-lg p-1 text-desk-muted hover:bg-desk-surfaceMuted"
                                  >
                                    <X className="h-3.5 w-3.5" />
                                  </button>
                                </div>
                                <input
                                  value={editMemTitle}
                                  onChange={(e) => setEditMemTitle(e.target.value)}
                                  placeholder="记忆标题"
                                  className={`w-full font-medium ${INPUT_CLS}`}
                                />
                                <div className="flex flex-wrap gap-2">
                                  <RoundedSelect
                                    value={editMemScope}
                                    onChange={(v) => {
                                      const nextScope = v as MemoryScope;
                                      setEditMemScope(nextScope);
                                      if (nextScope !== "global" && !editMemGroupId && groups[0]) {
                                        setEditMemGroupId(groups[0].id);
                                      }
                                      if (
                                        nextScope === "project" &&
                                        !editMemProjectId &&
                                        projects[0]
                                      ) {
                                        setEditMemProjectId(projects[0].id);
                                      }
                                    }}
                                    options={[
                                      { value: "global", label: "全局" },
                                      { value: "group", label: "项目组" },
                                      { value: "project", label: "具体项目" },
                                    ]}
                                  />
                                  {(editMemScope === "group" || editMemScope === "project") &&
                                    groups.length > 0 && (
                                      <RoundedSelect
                                        value={editMemGroupId || groups[0]?.id || ""}
                                        onChange={(v) => {
                                          setEditMemGroupId(v);
                                          const firstProj = projects.find(
                                            (p) => p.group_id === v
                                          );
                                          setEditMemProjectId(firstProj?.id ?? "");
                                        }}
                                        options={groups.map((g) => ({
                                          value: g.id,
                                          label: g.name,
                                        }))}
                                      />
                                    )}
                                  {editMemScope === "project" && (
                                    <RoundedSelect
                                      value={editMemProjectId}
                                      onChange={setEditMemProjectId}
                                      options={projects
                                        .filter(
                                          (p) => !editMemGroupId || p.group_id === editMemGroupId
                                        )
                                        .map((p) => ({ value: p.id, label: p.name }))}
                                    />
                                  )}
                                  <RoundedSelect
                                    value={editMemCategory}
                                    onChange={(v) => setEditMemCategory(v as MemoryCategory)}
                                    options={(Object.keys(CATEGORY_META) as MemoryCategory[]).map(
                                      (cat) => ({
                                        value: cat,
                                        label: CATEGORY_META[cat].label,
                                      })
                                    )}
                                  />
                                </div>
                                <textarea
                                  value={editMemContent}
                                  onChange={(e) => setEditMemContent(e.target.value)}
                                  rows={7}
                                  className={`w-full font-mono leading-relaxed ${INPUT_CLS}`}
                                />
                                <div className="flex justify-end gap-2">
                                  <button
                                    type="button"
                                    onClick={() => setEditingMemId(null)}
                                    className="rounded-xl px-3 py-1.5 text-xs text-desk-muted hover:bg-desk-surfaceMuted"
                                  >
                                    取消
                                  </button>
                                  <button
                                    type="submit"
                                    disabled={savingMem}
                                    className="rounded-xl bg-desk-accent px-4 py-1.5 text-xs font-semibold text-desk-accentFg hover:opacity-90 disabled:opacity-60"
                                  >
                                    {savingMem ? "保存中..." : "保存修改"}
                                  </button>
                                </div>
                              </form>
                            );
                          }

                          return (
                            <article
                              key={m.id}
                              className="flex flex-col justify-between gap-3 rounded-2xl border border-desk-border bg-desk-surface p-4 shadow-sm transition hover:border-desk-border/90"
                            >
                              <div className="space-y-2">
                                <div className="flex items-start justify-between gap-2">
                                  <div className="min-w-0 space-y-1.5">
                                    <div className="flex flex-wrap items-center gap-1.5">
                                      <span className="rounded-md bg-desk-surfaceMuted px-2 py-0.5 text-[10px] font-medium text-desk-muted ring-1 ring-desk-border/70">
                                        {SCOPE_LABELS[m.scope] ?? m.scope}
                                      </span>
                                      <span
                                        className={`rounded-md px-2 py-0.5 text-[10px] font-medium ${catMeta.badge}`}
                                      >
                                        {catMeta.label}
                                      </span>
                                      {projName && (
                                        <span className="rounded-md bg-indigo-50 px-2 py-0.5 text-[10px] font-medium text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300">
                                          {projName}
                                        </span>
                                      )}
                                    </div>
                                    <h4 className="text-sm font-bold leading-snug text-desk-ink">
                                      {m.title}
                                    </h4>
                                  </div>

                                  {!offline && (
                                    <div className="flex shrink-0 items-center gap-1">
                                      <button
                                        type="button"
                                        onClick={() => startEditMemory(m)}
                                        title="编辑记忆"
                                        className="rounded-lg p-1.5 text-desk-muted hover:bg-desk-surfaceMuted hover:text-desk-ink"
                                      >
                                        <Pencil className="h-3.5 w-3.5" />
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => void onDeleteMemory(m.id)}
                                        title="删除记忆"
                                        className="rounded-lg p-1.5 text-desk-muted hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/60"
                                      >
                                        <Trash2 className="h-3.5 w-3.5" />
                                      </button>
                                    </div>
                                  )}
                                </div>

                                <div
                                  className={
                                    isLong && !isExpanded
                                      ? "relative max-h-44 overflow-hidden"
                                      : ""
                                  }
                                >
                                  {renderReadableMemoryContent(m.content)}
                                  {isLong && !isExpanded && (
                                    <div className="pointer-events-none absolute inset-x-0 bottom-0 h-10 bg-gradient-to-t from-desk-surface to-transparent" />
                                  )}
                                </div>

                                {isLong && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setExpandedMemIds((prev) => ({
                                        ...prev,
                                        [m.id]: !prev[m.id],
                                      }))
                                    }
                                    className="text-[11px] font-medium text-sky-600 hover:underline dark:text-sky-400"
                                  >
                                    {isExpanded ? "收起全文" : "展开全文"}
                                  </button>
                                )}
                              </div>

                              <div className="flex items-center justify-between border-t border-desk-border/60 pt-2 text-[10px] text-desk-muted">
                                <span>来源：{m.source_actor}</span>
                                <span>更新：{formatShortTime(m.updated_at)}</span>
                              </div>
                            </article>
                          );
                        })}
                      </div>
                    )}
                  </section>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
