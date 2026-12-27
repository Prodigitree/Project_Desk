import { useState } from "react";
import {
  Bell,
  Bot,
  CalendarDays,
  Check,
  Copy,
  Download,
  Eye,
  EyeOff,
  MessageSquareShare,
  Palette,
  Plus,
  RefreshCw,
  Trash2,
  Wifi,
  X,
} from "lucide-react";
import type { ActorProfile, AppSettings, ViewKey } from "../lib/types";
import { createApiClient } from "../lib/api";
import { clearCachedSnapshot } from "../lib/storage";
import { COMMON_TIMEZONES } from "../lib/time";
import { RoundedSelect } from "./RoundedSelect";
import type { ReminderRoutingMode } from "@project-desk/shared";

const CURRENT_VERSION = "0.10.0";

type SettingsTab =
  | "appearance"
  | "calendar"
  | "ai"
  | "reminders"
  | "connection"
  | "protocols";

interface SettingsModalProps {
  open: boolean;
  settings: AppSettings;
  onClose: () => void;
  onSave: (next: AppSettings) => void;
}

export function SettingsModal({ open, settings, onClose, onSave }: SettingsModalProps) {
  const [tab, setTab] = useState<SettingsTab>("appearance");
  const [draft, setDraft] = useState<AppSettings>(settings);
  const [showToken, setShowToken] = useState(false);
  const [newActorId, setNewActorId] = useState("");
  const [newActorLabel, setNewActorLabel] = useState("");
  const [newAliasDrafts, setNewAliasDrafts] = useState<Record<string, string>>({});
  const [checking, setChecking] = useState(false);
  const [cacheCleared, setCacheCleared] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [testingRelay, setTestingRelay] = useState(false);
  const [relayMsg, setRelayMsg] = useState<string | null>(null);
  const [updateInfo, setUpdateInfo] = useState<{
    checked: boolean;
    version: string | null;
    downloadUrl: string | null;
  }>({ checked: false, version: null, downloadUrl: null });

  if (!open) return null;

  const tabs: { key: SettingsTab; label: string; icon: typeof Wifi }[] = [
    { key: "appearance", label: "外观与阅读", icon: Palette },
    { key: "calendar", label: "日历与时区", icon: CalendarDays },
    { key: "ai", label: "AI 协作身份", icon: Bot },
    { key: "reminders", label: "提醒与设备", icon: Bell },
    { key: "connection", label: "连接与同步", icon: Wifi },
    { key: "protocols", label: "微信 / 飞书", icon: MessageSquareShare },
  ];

  const handleCheckUpdate = async () => {
    setChecking(true);
    try {
      const api = createApiClient(draft);
      const info = await api.checkUpdates();
      setUpdateInfo({
        checked: true,
        version: info.version,
        downloadUrl: info.downloadUrl ?? info.directUrl,
      });
    } finally {
      setChecking(false);
    }
  };

  const handleExportBackup = async () => {
    const api = createApiClient(draft);
    const jsonText = await api.exportBackup();
    const blob = new Blob([jsonText], { type: "application/json;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `project-desk-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const updateProfiles = (nextProfiles: ActorProfile[]) => {
    setDraft({
      ...draft,
      actorProfiles: nextProfiles,
      aiActors: nextProfiles.map((p) => p.id),
    });
  };

  const addProfile = () => {
    const id = newActorId.trim().toLowerCase();
    const label = newActorLabel.trim() || newActorId.trim();
    if (!id || draft.actorProfiles.some((p) => p.id.toLowerCase() === id)) return;
    updateProfiles([...draft.actorProfiles, { id, label, aliases: [] }]);
    setNewActorId("");
    setNewActorLabel("");
  };

  const addAlias = (profileId: string) => {
    const raw = (newAliasDrafts[profileId] ?? "").trim();
    if (!raw) return;
    updateProfiles(
      draft.actorProfiles.map((p) =>
        p.id === profileId && !p.aliases.includes(raw)
          ? { ...p, aliases: [...p.aliases, raw] }
          : p
      )
    );
    setNewAliasDrafts((prev) => ({ ...prev, [profileId]: "" }));
  };

  const baseApi = (draft.apiUrl || "https://project-desk-api.prodigitree.workers.dev")
    .trim()
    .replace(/\/+$/, "");

  const copyText = async (key: string, text: string) => {
    await navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1800);
  };

  const sendTestWeChatRelay = async () => {
    setTestingRelay(true);
    setRelayMsg(null);
    try {
      const sampleXml = `<recordinfo><datalist><dataitem><sourcename>同事A</sourcename><sourcetime>2026-12-27 21:40</sourcetime><datadesc>这是来自设置页的嵌套合并转发测试</datadesc></dataitem><dataitem><sourcename>同事B</sourcename><sourcetime>2026-12-27 21:42</sourcetime><datatitle>内部讨论</datatitle><recordxml>&lt;recordinfo&gt;&lt;datalist&gt;&lt;dataitem&gt;&lt;sourcename&gt;负责人C&lt;/sourcename&gt;&lt;datadesc&gt;请先验证收集箱能否展开第2层&lt;/datadesc&gt;&lt;/dataitem&gt;&lt;/datalist&gt;&lt;/recordinfo&gt;</recordxml></dataitem></datalist></recordinfo>`;
      const res = await fetch(`${baseApi}/webhooks/wechat/relay`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(draft.apiToken.trim()
            ? { Authorization: `Bearer ${draft.apiToken.trim()}` }
            : {}),
        },
        body: JSON.stringify({
          title: "微信嵌套合并转发测试",
          xml: sampleXml,
        }),
      });
      if (!res.ok) {
        setRelayMsg(`测试失败（HTTP ${res.status}）`);
      } else {
        setRelayMsg("已写入收集箱！刷新任务表并筛选「收集箱」即可查看嵌套展开结果。");
      }
    } catch (err) {
      setRelayMsg(err instanceof Error ? err.message : "请求失败");
    } finally {
      setTestingRelay(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 p-4 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        className="flex h-[620px] max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-3xl border border-slate-200/80 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200/80 px-6 py-4 dark:border-slate-800">
          <div>
            <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
              设置中心
            </h3>
            <p className="text-[11px] text-slate-400">
              个人偏好、别名与连接密钥仅保存在本机浏览器，绝不会提交到公开仓库
            </p>
          </div>
          <button
            onClick={onClose}
            className="rounded-xl p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex flex-1 flex-col overflow-hidden md:flex-row">
          {/* Sidebar tabs */}
          <aside className="flex gap-1 overflow-x-auto border-b border-slate-200/80 bg-slate-50/80 p-2.5 md:w-52 md:flex-col md:border-b-0 md:border-r dark:border-slate-800 dark:bg-slate-950/50">
            {tabs.map((item) => {
              const Icon = item.icon;
              const active = tab === item.key;
              return (
                <button
                  key={item.key}
                  onClick={() => setTab(item.key)}
                  className={`flex shrink-0 items-center gap-2.5 rounded-xl px-3 py-2.5 text-xs font-medium transition ${
                    active
                      ? "bg-white text-slate-900 shadow-sm ring-1 ring-slate-200/80 dark:bg-slate-800 dark:text-slate-100 dark:ring-slate-700"
                      : "text-slate-600 hover:bg-slate-200/50 dark:text-slate-400 dark:hover:bg-slate-800/50"
                  }`}
                >
                  <Icon className="h-4 w-4" />
                  {item.label}
                </button>
              );
            })}
          </aside>

          {/* Content pane */}
          <div className="scrollbar-thin flex-1 space-y-5 overflow-y-auto p-6 text-xs">
            {tab === "appearance" && (
              <>
                <div>
                  <label className="mb-2 block font-semibold text-slate-800 dark:text-slate-200">
                    界面主题
                  </label>
                  <div className="grid grid-cols-3 gap-2.5">
                    {(
                      [
                        ["light", "浅色清爽"],
                        ["dark", "深色护眼"],
                        ["system", "跟随系统"],
                      ] as const
                    ).map(([val, label]) => (
                      <button
                        key={val}
                        type="button"
                        onClick={() => setDraft({ ...draft, theme: val })}
                        className={`rounded-xl border px-3 py-2.5 font-medium transition ${
                          draft.theme === val
                            ? "border-slate-900 bg-slate-900 text-white shadow-sm dark:border-sky-500 dark:bg-sky-500 dark:text-slate-950"
                            : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label className="mb-2 block font-semibold text-slate-800 dark:text-slate-200">
                    表格行高与阅读密度
                  </label>
                  <div className="grid grid-cols-3 gap-2.5">
                    {(
                      [
                        ["comfortable", "舒适宽松（推荐）"],
                        ["normal", "标准平衡"],
                        ["compact", "高密度紧凑"],
                      ] as const
                    ).map(([val, label]) => (
                      <button
                        key={val}
                        type="button"
                        onClick={() => setDraft({ ...draft, density: val })}
                        className={`rounded-xl border px-3 py-2.5 font-medium transition ${
                          draft.density === val
                            ? "border-slate-900 bg-slate-900 text-white shadow-sm dark:border-sky-500 dark:bg-sky-500 dark:text-slate-950"
                            : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label className="mb-2 block font-semibold text-slate-800 dark:text-slate-200">
                    打开应用时默认首页
                  </label>
                  <RoundedSelect
                    size="md"
                    className="w-full"
                    value={draft.defaultView}
                    onChange={(v) => setDraft({ ...draft, defaultView: v as ViewKey })}
                    options={[
                      { value: "table", label: "任务表（多层树形多维表）" },
                      { value: "collab", label: "@多AI 协作讨论室" },
                      { value: "projects", label: "项目与记忆" },
                      { value: "calendar", label: "日历" },
                      { value: "logs", label: "日志" },
                    ]}
                  />
                </div>
              </>
            )}

            {tab === "calendar" && (
              <>
                <div>
                  <label className="mb-2 block font-semibold text-slate-800 dark:text-slate-200">
                    显示时区（修复 UTC 少 8 小时问题）
                  </label>
                  <RoundedSelect
                    size="md"
                    className="w-full"
                    value={draft.timeZone}
                    onChange={(v) => setDraft({ ...draft, timeZone: v })}
                    options={[...COMMON_TIMEZONES]}
                  />
                </div>

                <div>
                  <label className="mb-2 block font-semibold text-slate-800 dark:text-slate-200">
                    一周从哪天开始
                  </label>
                  <div className="grid grid-cols-2 gap-2.5">
                    <button
                      type="button"
                      onClick={() => setDraft({ ...draft, weekStartsOn: 1 })}
                      className={`rounded-xl border px-3 py-2.5 font-medium transition ${
                        draft.weekStartsOn === 1
                          ? "border-slate-900 bg-slate-900 text-white dark:border-sky-500 dark:bg-sky-500 dark:text-slate-950"
                          : "border-slate-200 bg-white text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                      }`}
                    >
                      周一（推荐，中国习惯）
                    </button>
                    <button
                      type="button"
                      onClick={() => setDraft({ ...draft, weekStartsOn: 0 })}
                      className={`rounded-xl border px-3 py-2.5 font-medium transition ${
                        draft.weekStartsOn === 0
                          ? "border-slate-900 bg-slate-900 text-white dark:border-sky-500 dark:bg-sky-500 dark:text-slate-950"
                          : "border-slate-200 bg-white text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                      }`}
                    >
                      周日
                    </button>
                  </div>
                </div>

                <label className="flex items-center gap-2.5 rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-3 text-slate-700 dark:border-slate-700 dark:bg-slate-800/50 dark:text-slate-300">
                  <input
                    type="checkbox"
                    checked={draft.showHolidays}
                    onChange={(e) => setDraft({ ...draft, showHolidays: e.target.checked })}
                  />
                  在日历格中显示中国法定节假日、调休与工作日徽章
                </label>

                <div>
                  <label className="mb-1.5 block font-semibold text-slate-800 dark:text-slate-200">
                    手动覆盖「请假」时的默认备注
                  </label>
                  <input
                    value={draft.defaultLeaveNote}
                    onChange={(e) => setDraft({ ...draft, defaultLeaveNote: e.target.value })}
                    placeholder="例如：请假 / 考试请假"
                    className="w-full rounded-xl border border-slate-200 px-3.5 py-2 outline-none focus:border-sky-500 dark:border-slate-700 dark:bg-slate-800"
                  />
                </div>
              </>
            )}

            {tab === "ai" && (
              <>
                <p className="rounded-xl bg-slate-50 px-3.5 py-2.5 leading-relaxed text-slate-600 dark:bg-slate-800/60 dark:text-slate-300">
                  每个身份可配置 <strong>显示名称</strong> 与 <strong>多个别名</strong>（例如{" "}
                  <code>codex</code> 绑定别名 <code>chatgpt</code> 后，表格与日志会统一显示为同一位）。你也可以在这里把自己（<code>human</code>）的显示名改成本地个人别名，数据仅存浏览器本地，不进 GitHub。
                </p>

                <div className="space-y-3">
                  {draft.actorProfiles.map((p) => (
                    <div
                      key={p.id}
                      className="rounded-2xl border border-slate-200 bg-white p-3.5 shadow-sm dark:border-slate-700 dark:bg-slate-800/40"
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <code className="rounded-lg bg-slate-100 px-2 py-1 font-mono text-[11px] text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                          {p.id}
                        </code>
                        <input
                          value={p.label}
                          onChange={(e) =>
                            updateProfiles(
                              draft.actorProfiles.map((x) =>
                                x.id === p.id ? { ...x, label: e.target.value } : x
                              )
                            )
                          }
                          className="w-40 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium outline-none focus:border-sky-500 focus:bg-white dark:border-slate-700 dark:bg-slate-900"
                          placeholder="显示名称"
                        />
                        {draft.actorProfiles.length > 1 && (
                          <button
                            type="button"
                            onClick={() =>
                              updateProfiles(draft.actorProfiles.filter((x) => x.id !== p.id))
                            }
                            className="ml-auto rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                            title="删除身份"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>

                      <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                        <span className="text-[11px] text-slate-400">别名：</span>
                        {p.aliases.map((alias) => (
                          <span
                            key={alias}
                            className="inline-flex items-center gap-1 rounded-full bg-indigo-50 px-2.5 py-0.5 text-[11px] font-medium text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300"
                          >
                            {alias}
                            <button
                              type="button"
                              onClick={() =>
                                updateProfiles(
                                  draft.actorProfiles.map((x) =>
                                    x.id === p.id
                                      ? { ...x, aliases: x.aliases.filter((a) => a !== alias) }
                                      : x
                                  )
                                )
                              }
                              className="text-indigo-400 hover:text-rose-500"
                            >
                              <X className="h-2.5 w-2.5" />
                            </button>
                          </span>
                        ))}
                        <div className="inline-flex items-center gap-1">
                          <input
                            value={newAliasDrafts[p.id] ?? ""}
                            onChange={(e) =>
                              setNewAliasDrafts((prev) => ({
                                ...prev,
                                [p.id]: e.target.value,
                              }))
                            }
                            onKeyDown={(e) => {
                              if (e.key === "Enter") {
                                e.preventDefault();
                                addAlias(p.id);
                              }
                            }}
                            placeholder="+ 别名"
                            className="w-20 rounded-full border border-dashed border-slate-300 bg-transparent px-2.5 py-0.5 text-[11px] outline-none focus:border-sky-500 dark:border-slate-600"
                          />
                          <button
                            type="button"
                            onClick={() => addAlias(p.id)}
                            className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] text-slate-600 hover:bg-slate-200 dark:bg-slate-700 dark:text-slate-200"
                          >
                            加
                          </button>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>

                {/* Add new actor */}
                <div className="flex flex-wrap gap-2 rounded-2xl border border-dashed border-slate-300 p-3 dark:border-slate-700">
                  <input
                    value={newActorId}
                    onChange={(e) => setNewActorId(e.target.value)}
                    placeholder="标识 ID（如 wanyou）"
                    className="w-36 rounded-xl border border-slate-200 px-3 py-1.5 outline-none focus:border-sky-500 dark:border-slate-700 dark:bg-slate-800"
                  />
                  <input
                    value={newActorLabel}
                    onChange={(e) => setNewActorLabel(e.target.value)}
                    placeholder="显示名称（如 Wanyou）"
                    className="flex-1 min-w-[140px] rounded-xl border border-slate-200 px-3 py-1.5 outline-none focus:border-sky-500 dark:border-slate-700 dark:bg-slate-800"
                  />
                  <button
                    type="button"
                    onClick={addProfile}
                    className="inline-flex items-center gap-1 rounded-xl bg-slate-900 px-3.5 py-1.5 font-medium text-white dark:bg-sky-500 dark:text-slate-950"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    新增身份
                  </button>
                </div>

                {/* Optional online LLM reviewer config (localStorage only) */}
                <div className="space-y-3 rounded-2xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-700 dark:bg-slate-800/40">
                  <div>
                    <h4 className="font-semibold text-slate-800 dark:text-slate-200">
                      讨论室在线评审模型（可选，仅存本机）
                    </h4>
                    <p className="mt-0.5 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
                      填写兼容 OpenAI 格式的接口后，可在「协作讨论」里直接点「AI 先审可行性与增量」；不填也能完全用外部 MCP（Antigravity / Codex / Gemini）协作。密钥仅存当前浏览器，不写入仓库或数据库。
                    </p>
                  </div>
                  <div className="grid gap-2.5 sm:grid-cols-2">
                    <div>
                      <label className="mb-1 block text-[11px] text-slate-500">API Base URL</label>
                      <input
                        value={draft.collabLlmEndpoint}
                        onChange={(e) =>
                          setDraft({ ...draft, collabLlmEndpoint: e.target.value })
                        }
                        placeholder="https://api.openai.com/v1"
                        className="w-full rounded-xl border border-slate-200 bg-white px-3 py-1.5 font-mono text-[11px] outline-none focus:border-sky-500 dark:border-slate-700 dark:bg-slate-900"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] text-slate-500">模型名（Model）</label>
                      <input
                        value={draft.collabLlmModel}
                        onChange={(e) =>
                          setDraft({ ...draft, collabLlmModel: e.target.value })
                        }
                        placeholder="如 gpt-4.1-mini / deepseek-chat"
                        className="w-full rounded-xl border border-slate-200 bg-white px-3 py-1.5 font-mono text-[11px] outline-none focus:border-sky-500 dark:border-slate-700 dark:bg-slate-900"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] text-slate-500">API Key</label>
                    <div className="flex items-center gap-2">
                      <input
                        type={showToken ? "text" : "password"}
                        value={draft.collabLlmApiKey}
                        onChange={(e) =>
                          setDraft({ ...draft, collabLlmApiKey: e.target.value })
                        }
                        placeholder="sk-..."
                        className="flex-1 rounded-xl border border-slate-200 bg-white px-3 py-1.5 font-mono text-[11px] outline-none focus:border-sky-500 dark:border-slate-700 dark:bg-slate-900"
                      />
                      <button
                        type="button"
                        onClick={() => setShowToken((v) => !v)}
                        title={showToken ? "隐藏密钥" : "明码显示"}
                        className="rounded-xl border border-slate-200 bg-white p-1.5 text-slate-500 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900"
                      >
                        {showToken ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                      </button>
                    </div>
                  </div>
                </div>
              </>
            )}

            {tab === "reminders" && (
              <>
                <div>
                  <label className="mb-1.5 block font-semibold text-slate-800 dark:text-slate-200">
                    当前设备名称
                  </label>
                  <input
                    value={draft.deviceName}
                    onChange={(e) => setDraft({ ...draft, deviceName: e.target.value })}
                    className="w-full rounded-xl border border-slate-200 px-3.5 py-2 outline-none focus:border-sky-500 dark:border-slate-700 dark:bg-slate-800"
                  />
                  <p className="mt-1 text-[11px] text-slate-400">
                    设备 ID：{draft.deviceId}
                  </p>
                </div>

                <div>
                  <label className="mb-1.5 block font-semibold text-slate-800 dark:text-slate-200">
                    多设备提醒路由策略
                  </label>
                  <RoundedSelect
                    size="md"
                    className="w-full"
                    value={draft.routingMode}
                    onChange={(v) =>
                      setDraft({ ...draft, routingMode: v as ReminderRoutingMode })
                    }
                    options={[
                      {
                        value: "active_device",
                        label: "仅当前活跃设备提醒（推荐，防多端轰炸）",
                      },
                      { value: "primary_device", label: "仅指定主力设备提醒" },
                      { value: "all_devices", label: "全部在线设备同时提醒" },
                    ]}
                  />
                </div>

                <label className="flex items-center gap-2 text-slate-700 dark:text-slate-300">
                  <input
                    type="checkbox"
                    checked={draft.isPrimary}
                    onChange={(e) => setDraft({ ...draft, isPrimary: e.target.checked })}
                  />
                  将本设备设为主力提醒设备
                </label>

                <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-3.5 dark:border-slate-700 dark:bg-slate-800/50">
                  <label className="flex items-center gap-2 font-medium text-slate-700 dark:text-slate-300">
                    <input
                      type="checkbox"
                      checked={draft.quietHoursEnabled}
                      onChange={(e) =>
                        setDraft({ ...draft, quietHoursEnabled: e.target.checked })
                      }
                    />
                    启用免打扰时段（仅静默记录，不弹窗）
                  </label>
                  {draft.quietHoursEnabled && (
                    <div className="mt-3 flex items-center gap-2">
                      <input
                        type="time"
                        value={draft.quietHoursStart}
                        onChange={(e) =>
                          setDraft({ ...draft, quietHoursStart: e.target.value })
                        }
                        className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 dark:border-slate-600 dark:bg-slate-900"
                      />
                      <span>至</span>
                      <input
                        type="time"
                        value={draft.quietHoursEnd}
                        onChange={(e) =>
                          setDraft({ ...draft, quietHoursEnd: e.target.value })
                        }
                        className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 dark:border-slate-600 dark:bg-slate-900"
                      />
                    </div>
                  )}
                </div>
              </>
            )}

            {tab === "connection" && (
              <>
                <div>
                  <label className="mb-1.5 block font-semibold text-slate-800 dark:text-slate-200">
                    云端 API 地址（留空表示同源 / 本地代理）
                  </label>
                  <input
                    value={draft.apiUrl}
                    onChange={(e) => setDraft({ ...draft, apiUrl: e.target.value })}
                    placeholder="https://project-desk-api.prodigitree.workers.dev"
                    className="w-full rounded-xl border border-slate-200 px-3.5 py-2 font-mono text-xs outline-none focus:border-sky-500 dark:border-slate-700 dark:bg-slate-800"
                  />
                </div>

                <div>
                  <label className="mb-1.5 block font-semibold text-slate-800 dark:text-slate-200">
                    API Token（Bearer 鉴权密钥，支持明码显示与复制）
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      type={showToken ? "text" : "password"}
                      value={draft.apiToken}
                      onChange={(e) => setDraft({ ...draft, apiToken: e.target.value })}
                      placeholder="填写 Cloudflare API_TOKEN"
                      className="flex-1 rounded-xl border border-slate-200 px-3.5 py-2 font-mono text-xs outline-none focus:border-sky-500 dark:border-slate-700 dark:bg-slate-800"
                    />
                    <button
                      type="button"
                      onClick={() => setShowToken((v) => !v)}
                      title={showToken ? "隐藏 Token" : "明码显示 Token"}
                      className="rounded-xl border border-slate-200 bg-white p-2 text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                    >
                      {showToken ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                    <button
                      type="button"
                      onClick={() => void copyText("token", draft.apiToken)}
                      disabled={!draft.apiToken}
                      title="复制 Token"
                      className="rounded-xl border border-slate-200 bg-white p-2 text-slate-600 hover:bg-slate-50 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                    >
                      {copiedKey === "token" ? (
                        <Check className="h-4 w-4 text-emerald-500" />
                      ) : (
                        <Copy className="h-4 w-4" />
                      )}
                    </button>
                  </div>
                </div>

                <div className="rounded-2xl border border-slate-200 bg-slate-50/80 p-4 dark:border-slate-700 dark:bg-slate-800/50">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="font-semibold text-slate-800 dark:text-slate-100">
                        版本、备份与缓存
                      </div>
                      <div className="mt-0.5 text-[11px] text-slate-500">
                        当前版本：v{CURRENT_VERSION}
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void handleExportBackup()}
                        className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-3 py-1.5 font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-200"
                      >
                        <Download className="h-3.5 w-3.5" />
                        导出 JSON 备份
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          clearCachedSnapshot();
                          setCacheCleared(true);
                          setTimeout(() => setCacheCleared(false), 2000);
                        }}
                        className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-200"
                      >
                        {cacheCleared ? "已清空缓存" : "清空离线缓存"}
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleCheckUpdate()}
                        disabled={checking}
                        className="inline-flex items-center gap-1 rounded-xl bg-slate-900 px-3 py-1.5 font-medium text-white hover:bg-slate-800 disabled:opacity-50 dark:bg-sky-500 dark:text-slate-950"
                      >
                        <RefreshCw className={`h-3.5 w-3.5 ${checking ? "animate-spin" : ""}`} />
                        检查更新
                      </button>
                    </div>
                  </div>
                  {updateInfo.checked && (
                    <div className="mt-2.5 text-[11px] text-slate-600 dark:text-slate-300">
                      {updateInfo.version ? (
                        <span>
                          最新 Release：<strong>v{updateInfo.version}</strong>
                          {updateInfo.version === CURRENT_VERSION ? "（已是最新）" : ""}
                          {updateInfo.downloadUrl && (
                            <a
                              href={updateInfo.downloadUrl}
                              target="_blank"
                              rel="noreferrer"
                              className="ml-2 text-sky-600 underline dark:text-sky-400"
                            >
                              加速下载
                            </a>
                          )}
                        </span>
                      ) : (
                        <span className="text-slate-500">暂无已发布的 GitHub Release。</span>
                      )}
                    </div>
                  )}
                </div>
              </>
            )}

            {tab === "protocols" && (
              <div className="space-y-4">
                <div className="grid gap-3.5 md:grid-cols-2">
                  {/* Card 1: Feishu */}
                  <div className="flex flex-col rounded-2xl border border-slate-200 bg-gradient-to-br from-sky-50/70 to-white p-4 shadow-sm dark:border-slate-700 dark:from-sky-950/30 dark:to-slate-900">
                    <div className="flex items-center justify-between gap-2">
                      <span className="rounded-full bg-sky-100 px-2.5 py-0.5 text-[10px] font-semibold text-sky-700 dark:bg-sky-900/60 dark:text-sky-300">
                        飞书 · 工作侧
                      </span>
                      <button
                        type="button"
                        onClick={() => void copyText("feishu", `${baseApi}/webhooks/feishu`)}
                        className="inline-flex items-center gap-1 rounded-lg bg-white px-2 py-1 text-[10px] font-medium text-slate-600 ring-1 ring-slate-200 hover:bg-slate-50 dark:bg-slate-800 dark:text-slate-200 dark:ring-slate-700"
                      >
                        {copiedKey === "feishu" ? <Check className="h-3 w-3 text-emerald-500" /> : <Copy className="h-3 w-3" />}
                        {copiedKey === "feishu" ? "已复制" : "复制回调"}
                      </button>
                    </div>
                    <h4 className="mt-2.5 text-sm font-bold text-slate-900 dark:text-slate-100">
                      飞书机器人事件回调
                    </h4>
                    <code className="mt-2 block break-all rounded-xl bg-slate-900 px-2.5 py-1.5 font-mono text-[10px] text-sky-300">
                      {baseApi}/webhooks/feishu
                    </code>
                    <ol className="mt-2.5 space-y-1 text-[11px] leading-relaxed text-slate-600 dark:text-slate-300">
                      <li>1. 飞书开放平台建机器人，填入上方地址</li>
                      <li>2. 订阅 <code>im.message.receive_v1</code></li>
                      <li>3. 发/转给机器人的消息自动进 <strong>Wanyou</strong> 收集箱</li>
                    </ol>
                  </div>

                  {/* Card 2: WeChat WeCom KF */}
                  <div className="flex flex-col rounded-2xl border border-slate-200 bg-gradient-to-br from-emerald-50/70 to-white p-4 shadow-sm dark:border-slate-700 dark:from-emerald-950/30 dark:to-slate-900">
                    <div className="flex items-center justify-between gap-2">
                      <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-[10px] font-semibold text-emerald-700 dark:bg-emerald-900/60 dark:text-emerald-300">
                        微信接口 1 · 官方零封号
                      </span>
                      <button
                        type="button"
                        onClick={() => void copyText("wechat_kf", `${baseApi}/webhooks/wechat/kf`)}
                        className="inline-flex items-center gap-1 rounded-lg bg-white px-2 py-1 text-[10px] font-medium text-slate-600 ring-1 ring-slate-200 hover:bg-slate-50 dark:bg-slate-800 dark:text-slate-200 dark:ring-slate-700"
                      >
                        {copiedKey === "wechat_kf" ? <Check className="h-3 w-3 text-emerald-500" /> : <Copy className="h-3 w-3" />}
                        {copiedKey === "wechat_kf" ? "已复制" : "复制回调"}
                      </button>
                    </div>
                    <h4 className="mt-2.5 text-sm font-bold text-slate-900 dark:text-slate-100">
                      企业微信 / 微信客服
                    </h4>
                    <code className="mt-2 block break-all rounded-xl bg-slate-900 px-2.5 py-1.5 font-mono text-[10px] text-emerald-300">
                      {baseApi}/webhooks/wechat/kf
                    </code>
                    <ol className="mt-2.5 space-y-1 text-[11px] leading-relaxed text-slate-600 dark:text-slate-300">
                      <li>1. 企业微信后台开启微信客服并填上方回调</li>
                      <li>2. 个人微信里以「AI 工具人好友」出现</li>
                      <li>3. 自动解密并递归拆解嵌套 <code>merged_msg</code></li>
                    </ol>
                  </div>
                </div>

                {/* Card 3: WeChat Claude Bot / Relay */}
                <div className="rounded-2xl border border-indigo-200/80 bg-gradient-to-br from-indigo-50/70 to-white p-4 shadow-sm dark:border-indigo-900 dark:from-indigo-950/30 dark:to-slate-900">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="rounded-full bg-indigo-100 px-2.5 py-0.5 text-[10px] font-semibold text-indigo-700 dark:bg-indigo-900/60 dark:text-indigo-300">
                        微信接口 2 · 立即可用
                      </span>
                      <h4 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                        微信 Claude Bot / 中转直通接口
                      </h4>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => void copyText("wechat_relay", `${baseApi}/webhooks/wechat/relay`)}
                        className="inline-flex items-center gap-1 rounded-lg bg-white px-2 py-1 text-[10px] font-medium text-slate-600 ring-1 ring-slate-200 hover:bg-slate-50 dark:bg-slate-800 dark:text-slate-200 dark:ring-slate-700"
                      >
                        {copiedKey === "wechat_relay" ? <Check className="h-3 w-3 text-emerald-500" /> : <Copy className="h-3 w-3" />}
                        {copiedKey === "wechat_relay" ? "已复制" : "复制地址"}
                      </button>
                      <button
                        type="button"
                        disabled={testingRelay}
                        onClick={() => void sendTestWeChatRelay()}
                        className="rounded-lg bg-indigo-600 px-2.5 py-1 text-[10px] font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
                      >
                        {testingRelay ? "发送中..." : "一键测试嵌套转发"}
                      </button>
                    </div>
                  </div>
                  <code className="mt-2 block break-all rounded-xl bg-slate-900 px-2.5 py-1.5 font-mono text-[10px] text-indigo-300">
                    POST {baseApi}/webhooks/wechat/relay （鉴权：Bearer API_TOKEN）
                  </code>
                  <p className="mt-2 text-[11px] leading-relaxed text-slate-600 dark:text-slate-300">
                    微信默认自带的 AI 助手（或任意微信 Claude Bot）可直接把消息 / 原生{" "}
                    <code>&lt;recordinfo&gt;</code> 嵌套 XML 转发到此接口，自动扁平化进收集箱。
                  </p>
                  {relayMsg && (
                    <p className="mt-2 rounded-lg bg-indigo-100/70 px-2.5 py-1.5 text-[11px] font-medium text-indigo-900 dark:bg-indigo-950 dark:text-indigo-200">
                      {relayMsg}
                    </p>
                  )}
                </div>

                {/* Card 4: Online Remote MCP */}
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 dark:border-slate-700 dark:bg-slate-800/40">
                  <div className="min-w-0 flex-1">
                    <div className="font-semibold text-slate-800 dark:text-slate-100">
                      在线远程 MCP（供云端 Agent / 外部 AI 工具直连）
                    </div>
                    <code className="mt-0.5 block truncate font-mono text-[11px] text-slate-500 dark:text-slate-400">
                      {baseApi}/mcp
                    </code>
                  </div>
                  <button
                    type="button"
                    onClick={() => void copyText("mcp", `${baseApi}/mcp`)}
                    className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-[11px] font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-200"
                  >
                    {copiedKey === "mcp" ? <Check className="h-3 w-3 text-emerald-500" /> : <Copy className="h-3 w-3" />}
                    {copiedKey === "mcp" ? "已复制" : "复制"}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-2 border-t border-slate-200/80 px-6 py-3.5 dark:border-slate-800">
          <button
            onClick={onClose}
            className="rounded-xl px-4 py-2 text-xs text-slate-600 hover:bg-slate-100 dark:text-slate-300"
          >
            取消
          </button>
          <button
            onClick={() => {
              onSave(draft);
              onClose();
            }}
            className="rounded-xl bg-slate-900 px-5 py-2 text-xs font-semibold text-white shadow-sm hover:bg-slate-800 dark:bg-sky-500 dark:text-slate-950"
          >
            保存设置
          </button>
        </div>
      </div>
    </div>
  );
}
