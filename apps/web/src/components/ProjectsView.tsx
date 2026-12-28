import { useState } from "react";
import { Brain, Check, ChevronDown, ChevronRight, Copy, FolderPlus, Pencil, Plus, Trash2, GitBranch } from "lucide-react";
import type { Memory, ProjectGroup, ProjectWithDecisions } from "../lib/types";
import type { MemoryCategory, MemoryScope, ProjectStatus } from "@project-desk/shared";
import { RoundedSelect } from "./RoundedSelect";

interface ProjectsViewProps {
  groups: ProjectGroup[];
  projects: ProjectWithDecisions[];
  memories: Memory[];
  offline: boolean;
  onCreateGroup: (input: { name: string; description: string; color: string }) => Promise<void>;
  onCreateProject: (input: {
    group_id: string;
    name: string;
    brief: string;
    repo_url: string | null;
  }) => Promise<void>;
  onUpdateProject: (
    id: string,
    input: {
      name?: string;
      status?: ProjectStatus;
      brief?: string;
      repo_url?: string | null;
    }
  ) => Promise<void>;
  onAddDecision: (
    projectId: string,
    input: { title: string; decision: string; rationale: string }
  ) => Promise<void>;
  onCreateMemory: (input: {
    scope: MemoryScope;
    category: MemoryCategory;
    title: string;
    content: string;
    group_id?: string | null;
    project_id?: string | null;
  }) => Promise<void>;
  onDeleteMemory: (id: string) => Promise<void>;
  onCopySnapshot: (projectId?: string, groupId?: string) => Promise<void>;
}

const COLORS = ["#0ea5e9", "#6366f1", "#10b981", "#f59e0b", "#ef4444", "#64748b"];

export function ProjectsView({
  groups,
  projects,
  memories,
  offline,
  onCreateGroup,
  onCreateProject,
  onUpdateProject,
  onAddDecision,
  onCreateMemory,
  onDeleteMemory,
  onCopySnapshot,
}: ProjectsViewProps) {
  const [memTitle, setMemTitle] = useState("");
  const [memContent, setMemContent] = useState("");
  const [memCategory, setMemCategory] = useState<MemoryCategory>("preference");
  const [memScope, setMemScope] = useState<MemoryScope>("global");
  const [memGroupId, setMemGroupId] = useState("");
  const [memProjectId, setMemProjectId] = useState("");
  const [memFilterScope, setMemFilterScope] = useState<string>("all");
  const [memSearch, setMemSearch] = useState("");
  const [collapsedMemGroups, setCollapsedMemGroups] = useState<Record<string, boolean>>({});
  const [showMemForm, setShowMemForm] = useState(false);
  const [showGroupForm, setShowGroupForm] = useState(false);
  const [groupName, setGroupName] = useState("");
  const [groupDesc, setGroupDesc] = useState("");
  const [groupColor, setGroupColor] = useState(COLORS[0]);

  const [newProjectGroupId, setNewProjectGroupId] = useState<string | null>(null);
  const [projName, setProjName] = useState("");
  const [projBrief, setProjBrief] = useState("");
  const [projRepo, setProjRepo] = useState("");

  const [editingProjId, setEditingProjId] = useState<string | null>(null);
  const [editProjName, setEditProjName] = useState("");
  const [editProjStatus, setEditProjStatus] = useState<ProjectStatus>("active");
  const [editProjBrief, setEditProjBrief] = useState("");
  const [editProjRepo, setEditProjRepo] = useState("");

  const [decisionProjId, setDecisionProjId] = useState<string | null>(null);
  const [decTitle, setDecTitle] = useState("");
  const [decValue, setDecValue] = useState("");
  const [decRationale, setDecRationale] = useState("");

  const [copiedId, setCopiedId] = useState<string | null>(null);

  const handleCopy = async (key: string, projectId?: string, groupId?: string) => {
    await onCopySnapshot(projectId, groupId);
    setCopiedId(key);
    setTimeout(() => setCopiedId(null), 2000);
  };

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            项目组、项目简报与已定决策
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            管理项目简报、已定决策与跨 AI 共享记忆
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => handleCopy("all")}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
          >
            {copiedId === "all" ? (
              <Check className="h-3.5 w-3.5 text-emerald-500" />
            ) : (
              <Copy className="h-3.5 w-3.5" />
            )}
            {copiedId === "all" ? "已复制全局快照" : "复制全局 AI 快照"}
          </button>
          <button
            disabled={offline}
            onClick={() => setShowGroupForm((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50 dark:bg-sky-500 dark:text-slate-950"
          >
            <FolderPlus className="h-3.5 w-3.5" />
            新建项目组
          </button>
        </div>
      </div>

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
          className="grid gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:grid-cols-4 dark:border-slate-800 dark:bg-slate-900"
        >
          <input
            value={groupName}
            onChange={(e) => setGroupName(e.target.value)}
            placeholder="项目组名称"
            className="rounded-lg border border-slate-200 px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-sky-500 dark:border-slate-700 dark:bg-slate-800"
          />
          <input
            value={groupDesc}
            onChange={(e) => setGroupDesc(e.target.value)}
            placeholder="简短说明"
            className="rounded-lg border border-slate-200 px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-sky-500 dark:border-slate-700 dark:bg-slate-800"
          />
          <div className="flex items-center gap-2">
            {COLORS.map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => setGroupColor(c)}
                className={`h-6 w-6 rounded-full transition ${
                  groupColor === c ? "ring-2 ring-slate-900 ring-offset-2 dark:ring-white" : ""
                }`}
                style={{ backgroundColor: c }}
              />
            ))}
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowGroupForm(false)}
              className="rounded-lg px-3 py-1.5 text-xs text-slate-600 hover:bg-slate-100 dark:text-slate-300"
            >
              取消
            </button>
            <button
              type="submit"
              className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white dark:bg-sky-500 dark:text-slate-950"
            >
              保存
            </button>
          </div>
        </form>
      )}

      {groups.length === 0 && (
        <div className="rounded-xl border border-dashed border-slate-300 py-14 text-center text-sm text-slate-500 dark:border-slate-700">
          还没有项目组，点击右上角新建。
        </div>
      )}

      {groups.map((g) => {
        const gProjects = projects.filter((p) => p.group_id === g.id);
        return (
          <section key={g.id} className="space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span
                  className="h-3 w-3 rounded-full"
                  style={{ backgroundColor: g.color || "#64748b" }}
                />
                <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  {g.name}
                </h3>
                {g.description && (
                  <span className="text-xs text-slate-500 dark:text-slate-400">
                    {g.description}
                  </span>
                )}
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => handleCopy(`g:${g.id}`, undefined, g.id)}
                  className="inline-flex items-center gap-1 rounded px-2 py-1 text-xs text-slate-500 hover:bg-slate-200/70 dark:hover:bg-slate-800"
                >
                  {copiedId === `g:${g.id}` ? (
                    <Check className="h-3 w-3 text-emerald-500" />
                  ) : (
                    <Copy className="h-3 w-3" />
                  )}
                  组快照
                </button>
                <button
                  disabled={offline}
                  onClick={() => setNewProjectGroupId(g.id)}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                >
                  <Plus className="h-3 w-3" />
                  新建项目
                </button>
              </div>
            </div>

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
                className="space-y-2 rounded-xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900"
              >
                <div className="grid gap-2 sm:grid-cols-2">
                  <input
                    value={projName}
                    onChange={(e) => setProjName(e.target.value)}
                    placeholder="项目名称"
                    className="rounded-lg border border-slate-200 px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-sky-500 dark:border-slate-700 dark:bg-slate-800"
                  />
                  <input
                    value={projRepo}
                    onChange={(e) => setProjRepo(e.target.value)}
                    placeholder="仓库 URL"
                    className="rounded-lg border border-slate-200 px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-sky-500 dark:border-slate-700 dark:bg-slate-800"
                  />
                </div>
                <textarea
                  value={projBrief}
                  onChange={(e) => setProjBrief(e.target.value)}
                  rows={2}
                  placeholder="项目简报"
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-sky-500 dark:border-slate-700 dark:bg-slate-800"
                />
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setNewProjectGroupId(null)}
                    className="rounded-lg px-3 py-1.5 text-xs text-slate-600 hover:bg-slate-100"
                  >
                    取消
                  </button>
                  <button
                    type="submit"
                    className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white dark:bg-sky-500 dark:text-slate-950"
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
                  className="flex flex-col rounded-xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                        {p.name}
                      </h4>
                      {p.repo_url && (
                        <a
                          href={p.repo_url}
                          target="_blank"
                          rel="noreferrer"
                          className="mt-0.5 inline-flex items-center gap-1 text-[11px] text-sky-600 hover:underline dark:text-sky-400"
                        >
                          <GitBranch className="h-3 w-3" />
                          {p.repo_url.replace(/^https?:\/\//, "")}
                        </a>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5">
                      {!offline && (
                        <button
                          onClick={() => {
                            if (editingProjId === p.id) {
                              setEditingProjId(null);
                            } else {
                              setEditingProjId(p.id);
                              setEditProjName(p.name);
                              setEditProjStatus(p.status);
                              setEditProjBrief(p.brief);
                              setEditProjRepo(p.repo_url ?? "");
                            }
                          }}
                          title="编辑项目简报 / 状态"
                          className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                      )}
                      <button
                        onClick={() => handleCopy(`p:${p.id}`, p.id)}
                        className="inline-flex items-center gap-1 rounded bg-slate-100 px-2 py-1 text-[11px] text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300"
                      >
                        {copiedId === `p:${p.id}` ? (
                          <Check className="h-3 w-3 text-emerald-500" />
                        ) : (
                          <Copy className="h-3 w-3" />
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
                          name: editProjName.trim(),
                          status: editProjStatus,
                          brief: editProjBrief.trim(),
                          repo_url: editProjRepo.trim() || null,
                        });
                        setEditingProjId(null);
                      }}
                      className="mt-2.5 space-y-2 rounded-lg bg-slate-50 p-2.5 text-xs dark:bg-slate-800/60"
                    >
                      <div className="flex flex-wrap gap-2">
                        <input
                          value={editProjName}
                          onChange={(e) => setEditProjName(e.target.value)}
                          placeholder="项目名称"
                          className="flex-1 min-w-[140px] rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 outline-none dark:border-slate-700 dark:bg-slate-900"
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
                        placeholder="仓库 URL"
                        className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 outline-none dark:border-slate-700 dark:bg-slate-900"
                      />
                      <textarea
                        value={editProjBrief}
                        onChange={(e) => setEditProjBrief(e.target.value)}
                        rows={2}
                        placeholder="项目简报..."
                        className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 outline-none dark:border-slate-700 dark:bg-slate-900"
                      />
                      <div className="flex justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setEditingProjId(null)}
                          className="text-[11px] text-slate-500"
                        >
                          取消
                        </button>
                        <button
                          type="submit"
                          className="rounded-lg bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-white dark:bg-sky-500 dark:text-slate-950"
                        >
                          保存项目
                        </button>
                      </div>
                    </form>
                  ) : (
                    p.brief && (
                      <p className="mt-2.5 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                        {p.brief}
                      </p>
                    )
                  )}

                  <div className="mt-3 border-t border-slate-100 pt-3 dark:border-slate-800">
                    <div className="mb-2 flex items-center justify-between">
                      <span className="text-[11px] font-semibold text-slate-500">
                        已定决策 ({p.decisions.length})
                      </span>
                      {!offline && (
                        <button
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
                        className="mb-2 space-y-1.5 rounded-lg bg-slate-50 p-2.5 dark:bg-slate-800/60"
                      >
                        <input
                          value={decTitle}
                          onChange={(e) => setDecTitle(e.target.value)}
                          placeholder="决策主题"
                          className="w-full rounded border border-slate-200 bg-white px-2 py-1 text-xs outline-none dark:border-slate-700 dark:bg-slate-900"
                        />
                        <input
                          value={decValue}
                          onChange={(e) => setDecValue(e.target.value)}
                          placeholder="拍板结论"
                          className="w-full rounded border border-slate-200 bg-white px-2 py-1 text-xs outline-none dark:border-slate-700 dark:bg-slate-900"
                        />
                        <input
                          value={decRationale}
                          onChange={(e) => setDecRationale(e.target.value)}
                          placeholder="简要原因"
                          className="w-full rounded border border-slate-200 bg-white px-2 py-1 text-xs outline-none dark:border-slate-700 dark:bg-slate-900"
                        />
                        <div className="flex justify-end gap-2 pt-1">
                          <button
                            type="button"
                            onClick={() => setDecisionProjId(null)}
                            className="text-[11px] text-slate-500"
                          >
                            取消
                          </button>
                          <button
                            type="submit"
                            className="rounded bg-slate-900 px-2 py-1 text-[11px] text-white dark:bg-sky-500 dark:text-slate-950"
                          >
                            保存
                          </button>
                        </div>
                      </form>
                    )}

                    <ul className="space-y-1.5">
                      {p.decisions.map((d) => (
                        <li
                          key={d.id}
                          className="rounded bg-slate-50 px-2.5 py-1.5 text-xs dark:bg-slate-800/60"
                        >
                          <span className="font-medium text-slate-800 dark:text-slate-200">
                            {d.title}：
                          </span>
                          <span className="text-slate-600 dark:text-slate-300">
                            {d.decision}
                          </span>
                        </li>
                      ))}
                      {p.decisions.length === 0 && (
                        <li className="text-[11px] text-slate-400">暂无已定决策</li>
                      )}
                    </ul>
                  </div>
                </div>
              ))}
              {gProjects.length === 0 && (
                <div className="col-span-full rounded-lg border border-dashed border-slate-200 py-6 text-center text-xs text-slate-400 dark:border-slate-800">
                  此项目组下暂无项目
                </div>
              )}
            </div>
          </section>
        );
      })}

      {/* Cross-AI Shared Memory Section (Grouped by Global / Group / Project) */}
      <section className="space-y-4 border-t border-slate-200 pt-6 dark:border-slate-800">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Brain className="h-4 w-4 text-sky-500" />
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              跨 AI 共享记忆 ({memories.length})
            </h3>
            <span className="text-xs text-slate-500 dark:text-slate-400">
              按全局 / 项目组 / 项目分组，所有 MCP 与快照自动同步
            </span>
          </div>
          {!offline && (
            <button
              onClick={() => setShowMemForm((v) => !v)}
              className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white dark:bg-sky-500 dark:text-slate-950"
            >
              <Plus className="h-3.5 w-3.5" />
              新增记忆
            </button>
          )}
        </div>

        {/* Filter bar */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setMemFilterScope("all")}
              className={`rounded-full px-2.5 py-1 text-[11px] font-medium transition ${
                memFilterScope === "all"
                  ? "bg-slate-900 text-white dark:bg-sky-500 dark:text-slate-950"
                  : "bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300"
              }`}
            >
              全部
            </button>
            <button
              type="button"
              onClick={() => setMemFilterScope("global")}
              className={`rounded-full px-2.5 py-1 text-[11px] font-medium transition ${
                memFilterScope === "global"
                  ? "bg-slate-900 text-white dark:bg-sky-500 dark:text-slate-950"
                  : "bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300"
              }`}
            >
              全局
            </button>
            {groups.map((g) => (
              <button
                key={g.id}
                type="button"
                onClick={() => setMemFilterScope(`g:${g.id}`)}
                className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium transition ${
                  memFilterScope === `g:${g.id}`
                    ? "bg-slate-900 text-white dark:bg-sky-500 dark:text-slate-950"
                    : "bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300"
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
          <input
            value={memSearch}
            onChange={(e) => setMemSearch(e.target.value)}
            placeholder="搜索记忆标题或内容..."
            className="min-w-[180px] flex-1 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs outline-none focus:border-sky-500 dark:border-slate-700 dark:bg-slate-900"
          />
        </div>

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
            className="space-y-2 rounded-xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900"
          >
            <div className="flex flex-wrap gap-2">
              <input
                value={memTitle}
                onChange={(e) => setMemTitle(e.target.value)}
                placeholder="记忆标题"
                className="flex-1 min-w-[200px] rounded-lg border border-slate-200 px-3 py-1.5 text-xs outline-none dark:border-slate-700 dark:bg-slate-800"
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
                options={[
                  { value: "preference", label: "偏好" },
                  { value: "constraint", label: "约束" },
                  { value: "fact", label: "事实" },
                  { value: "pitfall", label: "踩坑" },
                  { value: "context", label: "上下文" },
                ]}
              />
            </div>
            <textarea
              value={memContent}
              onChange={(e) => setMemContent(e.target.value)}
              rows={2}
              placeholder="希望所有 AI 共同记住的内容..."
              className="w-full rounded-lg border border-slate-200 px-3 py-1.5 text-xs outline-none dark:border-slate-700 dark:bg-slate-800"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowMemForm(false)}
                className="rounded px-3 py-1 text-xs text-slate-500"
              >
                取消
              </button>
              <button
                type="submit"
                className="rounded bg-slate-900 px-3 py-1 text-xs font-medium text-white dark:bg-sky-500 dark:text-slate-950"
              >
                保存记忆
              </button>
            </div>
          </form>
        )}

        {(() => {
          const q = memSearch.trim().toLowerCase();
          const projectMap = new Map(projects.map((p) => [p.id, p]));
          const matchGroupOf = (m: Memory): string | null => {
            if (m.group_id) return m.group_id;
            if (m.project_id) return projectMap.get(m.project_id)?.group_id ?? null;
            return null;
          };

          const filtered = memories.filter((m) => {
            if (q) {
              const hay = `${m.title}\n${m.content}\n${m.category}\n${m.source_actor}`.toLowerCase();
              if (!hay.includes(q)) return false;
            }
            if (memFilterScope === "global") return m.scope === "global";
            if (memFilterScope.startsWith("g:")) {
              return matchGroupOf(m) === memFilterScope.slice(2);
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
            sections.push({ key: "global", label: "全局共享记忆", color: "#0ea5e9", items: globalItems });
          }

          const usedIds = new Set(globalItems.map((m) => m.id));
          for (const g of groups) {
            const gItems = filtered.filter((m) => !usedIds.has(m.id) && matchGroupOf(m) === g.id);
            if (gItems.length > 0) {
              sections.push({ key: `g:${g.id}`, label: g.name, color: g.color || "#64748b", items: gItems });
              gItems.forEach((m) => usedIds.add(m.id));
            }
          }

          const otherItems = filtered.filter((m) => !usedIds.has(m.id));
          if (otherItems.length > 0) {
            sections.push({ key: "other", label: "其他未归类记忆", color: "#94a3b8", items: otherItems });
          }

          if (sections.length === 0) {
            return (
              <div className="rounded-lg border border-dashed border-slate-200 py-8 text-center text-xs text-slate-400 dark:border-slate-800">
                当前筛选下暂无共享记忆
              </div>
            );
          }

          return (
            <div className="space-y-3">
              {sections.map((sec) => {
                const collapsed = Boolean(collapsedMemGroups[sec.key]);
                return (
                  <div
                    key={sec.key}
                    className="rounded-xl border border-slate-200/80 bg-slate-50/50 p-3 dark:border-slate-800 dark:bg-slate-900/40"
                  >
                    <button
                      type="button"
                      onClick={() =>
                        setCollapsedMemGroups((prev) => ({ ...prev, [sec.key]: !prev[sec.key] }))
                      }
                      className="flex w-full items-center gap-2 text-left text-xs font-semibold text-slate-800 dark:text-slate-100"
                    >
                      {collapsed ? (
                        <ChevronRight className="h-3.5 w-3.5 text-slate-400" />
                      ) : (
                        <ChevronDown className="h-3.5 w-3.5 text-slate-400" />
                      )}
                      <span
                        className="h-2.5 w-2.5 rounded-full"
                        style={{ backgroundColor: sec.color || "#64748b" }}
                      />
                      <span>{sec.label}</span>
                      <span className="rounded-full bg-white px-2 py-0.5 text-[10px] font-medium text-slate-500 ring-1 ring-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:ring-slate-700">
                        {sec.items.length}
                      </span>
                    </button>

                    {!collapsed && (
                      <div className="mt-2.5 grid gap-3 md:grid-cols-2">
                        {sec.items.map((m) => {
                          const projName = m.project_id ? projectMap.get(m.project_id)?.name : null;
                          return (
                            <div
                              key={m.id}
                              className="flex items-start justify-between gap-2 rounded-xl border border-slate-200 bg-white p-3.5 text-xs shadow-sm dark:border-slate-800 dark:bg-slate-900"
                            >
                              <div className="space-y-1">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="rounded bg-sky-50 px-1.5 py-0.5 text-[10px] font-medium text-sky-700 dark:bg-sky-950 dark:text-sky-300">
                                    {m.scope}/{m.category}
                                  </span>
                                  {projName && (
                                    <span className="rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-medium text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300">
                                      {projName}
                                    </span>
                                  )}
                                  <span className="font-semibold text-slate-900 dark:text-slate-100">
                                    {m.title}
                                  </span>
                                </div>
                                <p className="leading-relaxed text-slate-600 dark:text-slate-300">
                                  {m.content}
                                </p>
                                <div className="text-[10px] text-slate-400">来源：{m.source_actor}</div>
                              </div>
                              {!offline && (
                                <button
                                  onClick={() => void onDeleteMemory(m.id)}
                                  className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          );
        })()}
      </section>
    </div>
  );
}
