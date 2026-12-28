import { useEffect, useState } from "react";
import {
  Bell,
  Bot,
  CalendarDays,
  Check,
  Copy,
  Download,
  Eye,
  EyeOff,
  Palette,
  Plus,
  RefreshCw,
  Trash2,
  Wifi,
  X,
} from "lucide-react";
import type {
  ActorProfile,
  AppSettings,
  LlmBillingInfo,
  LlmModelInfo,
  ViewKey,
} from "../lib/types";
import { createApiClient } from "../lib/api";
import { clearCachedSnapshot } from "../lib/storage";
import { COMMON_TIMEZONES } from "../lib/time";
import { RoundedSelect } from "./RoundedSelect";
import type { ReminderRoutingMode } from "@project-desk/shared";

const CURRENT_VERSION = "0.18.0";

type SettingsTab =
  | "appearance"
  | "calendar"
  | "ai"
  | "reminders"
  | "connection";

interface SettingsModalProps {
  open: boolean;
  embedded?: boolean;
  settings: AppSettings;
  onClose: () => void;
  onSave: (next: AppSettings) => void;
}

export function SettingsModal({
  open,
  embedded = false,
  settings,
  onClose,
  onSave,
}: SettingsModalProps) {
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
  const [testingFeishu, setTestingFeishu] = useState(false);
  const [feishuMsg, setFeishuMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [fetchingModels, setFetchingModels] = useState(false);
  const [fetchedModels, setFetchedModels] = useState<LlmModelInfo[]>([]);
  const [fetchedBilling, setFetchedBilling] = useState<LlmBillingInfo | null>(null);
  const [modelsMsg, setModelsMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [updateInfo, setUpdateInfo] = useState<{
    checked: boolean;
    version: string | null;
    downloadUrl: string | null;
  }>({ checked: false, version: null, downloadUrl: null });

  useEffect(() => {
    if (open) {
      setDraft(settings);
    }
  }, [open, settings]);

  if (!open) return null;

  const tabs: { key: SettingsTab; label: string; icon: typeof Wifi }[] = [
    { key: "appearance", label: "外观与阅读", icon: Palette },
    { key: "calendar", label: "日历与时区", icon: CalendarDays },
    { key: "ai", label: "AI 与通道接入", icon: Bot },
    { key: "reminders", label: "提醒与设备", icon: Bell },
    { key: "connection", label: "连接与同步", icon: Wifi },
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

  const defaultOrigin =
    typeof window !== "undefined" &&
    window.location.hostname !== "localhost" &&
    window.location.hostname !== "127.0.0.1" &&
    !window.location.hostname.endsWith(".pages.dev")
      ? window.location.origin
      : "https://project-desk-api.prodigitree.workers.dev";
  const baseApi = (draft.apiUrl || defaultOrigin).trim().replace(/\/+$/, "");

  const handleFetchModels = async () => {
    setFetchingModels(true);
    setModelsMsg(null);
    try {
      const api = createApiClient(draft);
      const res = await api.fetchLlmModels({
        llm_endpoint: draft.collabLlmEndpoint.trim() || undefined,
        llm_api_key: draft.collabLlmApiKey.trim() || undefined,
      });
      setFetchedModels(res.models ?? []);
      setFetchedBilling(res.billing ?? null);
      if (res.models?.length > 0 && !draft.collabLlmModel.trim()) {
        setDraft((prev) => ({ ...prev, collabLlmModel: res.models[0].id }));
      }
      setModelsMsg({
        ok: true,
        text: `已拉取 ${res.models?.length ?? 0} 个模型`,
      });
    } catch (err) {
      setModelsMsg({
        ok: false,
        text: err instanceof Error ? err.message : "拉取模型失败",
      });
    } finally {
      setFetchingModels(false);
    }
  };

  const copyText = async (key: string, text: string) => {
    await navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1800);
  };

  const testFeishuCredentials = async () => {
    setTestingFeishu(true);
    setFeishuMsg(null);
    try {
      const res = await fetch(`${baseApi}/api/v1/feishu/test`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(draft.apiToken.trim()
            ? { Authorization: `Bearer ${draft.apiToken.trim()}` }
            : {}),
        },
        body: JSON.stringify({
          app_id: draft.feishuAppId.trim(),
          app_secret: draft.feishuAppSecret.trim(),
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (res.ok && data.ok) {
        setFeishuMsg({ ok: true, text: "凭证校验通过" });
      } else {
        setFeishuMsg({ ok: false, text: data.error || `校验失败 HTTP ${res.status}` });
      }
    } catch (err) {
      setFeishuMsg({ ok: false, text: err instanceof Error ? err.message : "请求失败" });
    } finally {
      setTestingFeishu(false);
    }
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

  const shell = (
    <div
      className={
        embedded
          ? "mx-auto flex min-h-[calc(100vh-4rem)] max-w-5xl flex-col overflow-hidden rounded-2xl border border-slate-200/80 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900"
          : "flex h-[680px] max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden rounded-3xl border border-slate-200/80 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900"
      }
      onClick={embedded ? undefined : (e) => e.stopPropagation()}
    >
      {/* Header */}
      <div className="flex items-center justify-between border-b border-slate-200/80 px-6 py-4 dark:border-slate-800">
        <div>
          <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
            设置
          </h3>
        </div>
        {!embedded && (
          <button
            onClick={onClose}
            className="rounded-xl p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>

      <div className="flex flex-1 flex-col overflow-hidden md:flex-row">
        {/* Sidebar tabs */}
        <aside className="flex gap-1 overflow-x-auto border-b border-slate-200/80 bg-slate-50/70 p-3 md:w-52 md:flex-col md:border-b-0 md:border-r dark:border-slate-800 dark:bg-slate-950/40">
          {tabs.map((item) => {
            const Icon = item.icon;
            const active = tab === item.key;
            return (
              <button
                key={item.key}
                onClick={() => setTab(item.key)}
                className={`flex shrink-0 items-center gap-2.5 rounded-xl px-3.5 py-2.5 text-xs font-medium transition ${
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
        <div className="scrollbar-thin flex-1 overflow-y-auto p-6 md:p-8">
          <div className="mx-auto max-w-3xl space-y-6 text-xs">
            {tab === "appearance" && (
              <>
                <div>
                  <label className="mb-2 block font-semibold text-slate-800 dark:text-slate-200">
                    界面主题
                  </label>
                  <div className="grid grid-cols-3 gap-2.5">
                    {(
                      [
                        ["light", "浅色"],
                        ["dark", "深色"],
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
                        ["comfortable", "舒适"],
                        ["normal", "标准"],
                        ["compact", "紧凑"],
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
                      { value: "tower", label: "控制塔" },
                      { value: "table", label: "任务表" },
                      { value: "collab", label: "协作讨论" },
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
                    显示时区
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
                      周一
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
                  显示节假日与调休标记
                </label>

                <div>
                  <label className="mb-1.5 block font-semibold text-slate-800 dark:text-slate-200">
                    请假默认备注
                  </label>
                  <input
                    value={draft.defaultLeaveNote}
                    onChange={(e) => setDraft({ ...draft, defaultLeaveNote: e.target.value })}
                    placeholder="请假"
                    className="w-full rounded-xl border border-slate-200 px-3.5 py-2 outline-none focus:border-sky-500 dark:border-slate-700 dark:bg-slate-800"
                  />
                </div>
              </>
            )}

            {tab === "ai" && (
              <>
                <p className="rounded-xl bg-slate-50 px-3.5 py-2.5 leading-relaxed text-slate-600 dark:bg-slate-800/60 dark:text-slate-300">
                  支持为同一身份绑定多个别名，仅保存在本地。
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
                    placeholder="标识 ID"
                    className="w-36 rounded-xl border border-slate-200 px-3 py-1.5 outline-none focus:border-sky-500 dark:border-slate-700 dark:bg-slate-800"
                  />
                  <input
                    value={newActorLabel}
                    onChange={(e) => setNewActorLabel(e.target.value)}
                    placeholder="显示名称"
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

                {/* Optional online LLM reviewer config (localStorage + private D1) */}
                <div className="space-y-3 rounded-2xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-700 dark:bg-slate-800/40">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h4 className="font-semibold text-slate-800 dark:text-slate-200">
                        多模型路由 / 在线评审模型
                      </h4>
                      <p className="mt-0.5 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
                        兼容 OpenAI 格式接口，支持一键拉取模型列表与计费信息。
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleFetchModels()}
                      disabled={fetchingModels}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-[11px] font-medium text-slate-700 transition hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                    >
                      <RefreshCw className={`h-3.5 w-3.5 ${fetchingModels ? "animate-spin" : ""}`} />
                      拉取模型列表
                    </button>
                  </div>
                  {modelsMsg && (
                    <div
                      className={`flex flex-wrap items-center gap-2 rounded-lg px-2.5 py-1.5 text-[11px] ${
                        modelsMsg.ok
                          ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300"
                          : "bg-rose-50 text-rose-700 dark:bg-rose-950/50 dark:text-rose-300"
                      }`}
                    >
                      <span>{modelsMsg.text}</span>
                      {fetchedBilling && (
                        <>
                          {fetchedBilling.remaining !== null &&
                            fetchedBilling.remaining !== undefined && (
                              <span className="rounded bg-white/80 px-1.5 py-0.5 font-mono text-[10px] dark:bg-slate-900/60">
                                余额：{fetchedBilling.currency ?? "USD"} {fetchedBilling.remaining}
                              </span>
                            )}
                          {fetchedBilling.usage !== null &&
                            fetchedBilling.usage !== undefined && (
                              <span className="rounded bg-white/80 px-1.5 py-0.5 font-mono text-[10px] dark:bg-slate-900/60">
                                已用：{fetchedBilling.currency ?? "USD"} {fetchedBilling.usage}
                              </span>
                            )}
                          {(fetchedBilling.limit !== null && fetchedBilling.limit !== undefined) ||
                          (fetchedBilling.hard_limit_usd !== null &&
                            fetchedBilling.hard_limit_usd !== undefined) ? (
                            <span className="rounded bg-white/80 px-1.5 py-0.5 font-mono text-[10px] dark:bg-slate-900/60">
                              限额：{fetchedBilling.currency ?? "USD"}{" "}
                              {fetchedBilling.limit ?? fetchedBilling.hard_limit_usd}
                            </span>
                          ) : null}
                        </>
                      )}
                    </div>
                  )}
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
                      <label className="mb-1 block text-[11px] text-slate-500">模型名</label>
                      {fetchedModels.length > 0 ? (
                        <RoundedSelect
                          size="sm"
                          className="w-full"
                          value={draft.collabLlmModel}
                          onChange={(v) => setDraft({ ...draft, collabLlmModel: v })}
                          options={fetchedModels.map((m) => {
                            const priceText =
                              m.pricing && (m.pricing.prompt || m.pricing.completion)
                                ? ` (${m.pricing.prompt ?? "-"}/${m.pricing.completion ?? "-"}${m.pricing.unit ? ` per ${m.pricing.unit}` : ""})`
                                : "";
                            return {
                              value: m.id,
                              label: `${m.id}${priceText}`,
                            };
                          })}
                        />
                      ) : (
                        <input
                          value={draft.collabLlmModel}
                          onChange={(e) =>
                            setDraft({ ...draft, collabLlmModel: e.target.value })
                          }
                          placeholder="gpt-4.1-mini"
                          className="w-full rounded-xl border border-slate-200 bg-white px-3 py-1.5 font-mono text-[11px] outline-none focus:border-sky-500 dark:border-slate-700 dark:bg-slate-900"
                        />
                      )}
                    </div>
                  </div>
                  {fetchedModels.length > 0 && (
                    <input
                      value={draft.collabLlmModel}
                      onChange={(e) =>
                        setDraft({ ...draft, collabLlmModel: e.target.value })
                      }
                      placeholder="也可直接输入自定义模型 ID"
                      className="w-full rounded-xl border border-slate-200 bg-white px-3 py-1.5 font-mono text-[11px] outline-none focus:border-sky-500 dark:border-slate-700 dark:bg-slate-900"
                    />
                  )}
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

                {/* One-click desktop AI MCP guides */}
                <div className="space-y-3 rounded-2xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-700 dark:bg-slate-800/40">
                  <div>
                    <h4 className="font-semibold text-slate-800 dark:text-slate-200">
                      Devin 云端执行
                    </h4>
                    <p className="mt-0.5 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
                      填写 Organization ID 自动走 v3 API，留空走 v1 API；密钥仅存私有 D1。
                    </p>
                  </div>
                  <div className="grid gap-2.5 sm:grid-cols-2">
                    <div>
                      <label className="mb-1 block text-[11px] text-slate-500">
                        Organization ID（可选）
                      </label>
                      <input
                        value={draft.devinOrgId}
                        onChange={(e) => setDraft({ ...draft, devinOrgId: e.target.value })}
                        placeholder="org-..."
                        className="w-full rounded-xl border border-slate-200 bg-white px-3 py-1.5 font-mono text-[11px] outline-none focus:border-sky-500 dark:border-slate-700 dark:bg-slate-900"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] text-slate-500">
                        单次 ACU 上限（可选）
                      </label>
                      <input
                        type="number"
                        min="0"
                        step="0.5"
                        value={draft.devinMaxAcuLimit}
                        onChange={(e) =>
                          setDraft({ ...draft, devinMaxAcuLimit: e.target.value })
                        }
                        placeholder="如 5"
                        className="w-full rounded-xl border border-slate-200 bg-white px-3 py-1.5 font-mono text-[11px] outline-none focus:border-sky-500 dark:border-slate-700 dark:bg-slate-900"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] text-slate-500">Devin API Key</label>
                    <div className="flex items-center gap-2">
                      <input
                        type={showToken ? "text" : "password"}
                        value={draft.devinApiKey}
                        onChange={(e) => setDraft({ ...draft, devinApiKey: e.target.value })}
                        placeholder="cog_... 或 apk_..."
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

                <div className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-700 dark:bg-slate-900/50">
                  <h4 className="font-semibold text-slate-800 dark:text-slate-200">
                    桌面端 AI 接入配置
                  </h4>
                  <div className="grid gap-2 sm:grid-cols-3">
                    {(
                      [
                        {
                          key: "mcp_ag",
                          label: "Antigravity",
                          payload: JSON.stringify(
                            {
                              mcpServers: {
                                "project-desk": {
                                  command: "node",
                                  args: ["D:/AI_Daily/06 Project Desk/packages/mcp-server/dist/index.js"],
                                  env: {
                                    PROJECT_DESK_API_URL: baseApi,
                                    PROJECT_DESK_API_TOKEN: draft.apiToken || "<API_TOKEN>",
                                    PROJECT_DESK_ACTOR: "antigravity",
                                  },
                                },
                              },
                            },
                            null,
                            2
                          ),
                        },
                        {
                          key: "mcp_codex",
                          label: "Codex / ChatGPT",
                          payload: JSON.stringify(
                            {
                              mcpServers: {
                                "project-desk": {
                                  command: "node",
                                  args: ["D:/AI_Daily/06 Project Desk/packages/mcp-server/dist/index.js"],
                                  env: {
                                    PROJECT_DESK_API_URL: baseApi,
                                    PROJECT_DESK_API_TOKEN: draft.apiToken || "<API_TOKEN>",
                                    PROJECT_DESK_ACTOR: "codex",
                                  },
                                },
                              },
                            },
                            null,
                            2
                          ),
                        },
                        {
                          key: "mcp_gemini",
                          label: "Gemini 远程 MCP",
                          payload: `${baseApi}/mcp?token=${draft.apiToken || "<API_TOKEN>"}`,
                        },
                      ] as const
                    ).map((item) => (
                      <button
                        key={item.key}
                        type="button"
                        onClick={() => void copyText(item.key, item.payload)}
                        className="flex items-center justify-between rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-left text-[11px] font-medium text-slate-700 transition hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                      >
                        <span>{item.label}</span>
                        {copiedKey === item.key ? (
                          <Check className="h-3.5 w-3.5 text-emerald-500" />
                        ) : (
                          <Copy className="h-3.5 w-3.5 text-slate-400" />
                        )}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Merged External Message Channels: Feishu / WeChat / Remote MCP */}
                <div className="space-y-4 border-t border-slate-200 pt-5 dark:border-slate-700">
                  <div>
                    <h4 className="text-sm font-semibold text-slate-800 dark:text-slate-100">
                      外部消息通道（飞书 / 微信 / 远程 MCP）
                    </h4>
                    <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                      统一管理外部消息回调、微信 ClawBot iLink 中转与在线远程 MCP 地址。
                    </p>
                  </div>

                  <div className="grid gap-3.5 md:grid-cols-2">
                    {/* Card 1: Feishu */}
                    <div className="flex flex-col rounded-2xl border border-slate-200 bg-gradient-to-br from-sky-50/70 to-white p-4 shadow-sm md:col-span-2 dark:border-slate-700 dark:from-sky-950/30 dark:to-slate-900">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="rounded-full bg-sky-100 px-2.5 py-0.5 text-[10px] font-semibold text-sky-700 dark:bg-sky-900/60 dark:text-sky-300">
                            飞书机器人
                          </span>
                          <h4 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                            事件回调与凭证配置
                          </h4>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => void copyText("feishu", `${baseApi}/webhooks/feishu`)}
                            className="inline-flex items-center gap-1 rounded-lg bg-white px-2 py-1 text-[10px] font-medium text-slate-600 ring-1 ring-slate-200 hover:bg-slate-50 dark:bg-slate-800 dark:text-slate-200 dark:ring-slate-700"
                          >
                            {copiedKey === "feishu" ? <Check className="h-3 w-3 text-emerald-500" /> : <Copy className="h-3 w-3" />}
                            {copiedKey === "feishu" ? "已复制" : "复制回调"}
                          </button>
                          <button
                            type="button"
                            disabled={testingFeishu}
                            onClick={() => void testFeishuCredentials()}
                            className="rounded-lg bg-sky-600 px-2.5 py-1 text-[10px] font-semibold text-white hover:bg-sky-500 disabled:opacity-50"
                          >
                            {testingFeishu ? "校验中..." : "测试凭证"}
                          </button>
                        </div>
                      </div>

                      <code className="mt-2 block break-all rounded-xl bg-slate-900 px-2.5 py-1.5 font-mono text-[10px] text-sky-300">
                        {baseApi}/webhooks/feishu
                      </code>

                      <div className="mt-3 grid gap-2.5 sm:grid-cols-2">
                        <div>
                          <label className="mb-1 block text-[11px] text-slate-500">App ID</label>
                          <input
                            value={draft.feishuAppId}
                            onChange={(e) => setDraft({ ...draft, feishuAppId: e.target.value })}
                            placeholder="cli_..."
                            className="w-full rounded-xl border border-slate-200 bg-white px-3 py-1.5 font-mono text-[11px] outline-none focus:border-sky-500 dark:border-slate-700 dark:bg-slate-900"
                          />
                        </div>
                        <div>
                          <label className="mb-1 block text-[11px] text-slate-500">App Secret</label>
                          <div className="flex items-center gap-1.5">
                            <input
                              type={showToken ? "text" : "password"}
                              value={draft.feishuAppSecret}
                              onChange={(e) => setDraft({ ...draft, feishuAppSecret: e.target.value })}
                              placeholder="填入飞书 App Secret"
                              className="flex-1 rounded-xl border border-slate-200 bg-white px-3 py-1.5 font-mono text-[11px] outline-none focus:border-sky-500 dark:border-slate-700 dark:bg-slate-900"
                            />
                            <button
                              type="button"
                              onClick={() => setShowToken((v) => !v)}
                              className="rounded-xl border border-slate-200 bg-white p-1.5 text-slate-500 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900"
                            >
                              {showToken ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                            </button>
                          </div>
                        </div>
                        <div>
                          <label className="mb-1 block text-[11px] text-slate-500">Verification Token</label>
                          <input
                            value={draft.feishuVerificationToken}
                            onChange={(e) =>
                              setDraft({ ...draft, feishuVerificationToken: e.target.value })
                            }
                            placeholder="事件与回调页的 Token"
                            className="w-full rounded-xl border border-slate-200 bg-white px-3 py-1.5 font-mono text-[11px] outline-none focus:border-sky-500 dark:border-slate-700 dark:bg-slate-900"
                          />
                        </div>
                        <div>
                          <label className="mb-1 block text-[11px] text-slate-500">Encrypt Key</label>
                          <input
                            value={draft.feishuEncryptKey}
                            onChange={(e) => setDraft({ ...draft, feishuEncryptKey: e.target.value })}
                            placeholder="开启加密时填写，否则留空"
                            className="w-full rounded-xl border border-slate-200 bg-white px-3 py-1.5 font-mono text-[11px] outline-none focus:border-sky-500 dark:border-slate-700 dark:bg-slate-900"
                          />
                        </div>
                        <div className="sm:col-span-2">
                          <label className="mb-1 block text-[11px] text-slate-500">默认归属项目组</label>
                          <input
                            value={draft.feishuDefaultGroup}
                            onChange={(e) => setDraft({ ...draft, feishuDefaultGroup: e.target.value })}
                            placeholder="留空则默认归入第一个项目组"
                            className="w-full rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-[11px] outline-none focus:border-sky-500 dark:border-slate-700 dark:bg-slate-900"
                          />
                        </div>
                      </div>

                      {feishuMsg && (
                        <p
                          className={`mt-2.5 rounded-lg px-2.5 py-1.5 text-[11px] font-medium ${
                            feishuMsg.ok
                              ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300"
                              : "bg-rose-50 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300"
                          }`}
                        >
                          {feishuMsg.text}
                        </p>
                      )}

                      <ol className="mt-2.5 space-y-1 text-[11px] leading-relaxed text-slate-600 dark:text-slate-300">
                        <li>1. 填入上方凭证后点击底部「保存设置」，会自动同步至云端 D1</li>
                        <li>2. 飞书后台「事件与回调」选择「将事件发送至开发者服务器」，粘贴上方地址</li>
                        <li>3. 订阅 <code>im.message.receive_v1</code>，发送给机器人的消息会自动进入收集箱</li>
                      </ol>
                    </div>

                    {/* Card 2: WeChat ClawBot / Relay */}
                    <div className="flex flex-col rounded-2xl border border-indigo-200/80 bg-gradient-to-br from-indigo-50/70 to-white p-4 shadow-sm md:col-span-2 dark:border-indigo-900 dark:from-indigo-950/30 dark:to-slate-900">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="rounded-full bg-indigo-100 px-2.5 py-0.5 text-[10px] font-semibold text-indigo-700 dark:bg-indigo-900/60 dark:text-indigo-300">
                            微信 ClawBot / 中转
                          </span>
                          <h4 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                            iLink 桥接与直通接口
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
                        POST {baseApi}/webhooks/wechat/relay
                      </code>
                      <p className="mt-2 text-[11px] leading-relaxed text-slate-600 dark:text-slate-300">
                        支持 <code>@project-desk/wechat-clawbot</code>（官方 iLink 长轮询，免认证、零监听端口）及普通 / <code>&lt;recordinfo&gt;</code> 嵌套 XML 转发，自动幂等去重入库。
                      </p>
                      {relayMsg && (
                        <p className="mt-2 rounded-lg bg-indigo-100/70 px-2.5 py-1.5 text-[11px] font-medium text-indigo-900 dark:bg-indigo-950 dark:text-indigo-200">
                          {relayMsg}
                        </p>
                      )}
                    </div>

                    {/* Card 3: WeChat WeCom KF */}
                    <div className="flex flex-col rounded-2xl border border-slate-200 bg-gradient-to-br from-emerald-50/70 to-white p-4 shadow-sm md:col-span-2 dark:border-slate-700 dark:from-emerald-950/30 dark:to-slate-900">
                      <div className="flex items-center justify-between gap-2">
                        <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-[10px] font-semibold text-emerald-700 dark:bg-emerald-900/60 dark:text-emerald-300">
                          企业微信 / 微信客服（需企业认证）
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
                      <code className="mt-2 block break-all rounded-xl bg-slate-900 px-2.5 py-1.5 font-mono text-[10px] text-emerald-300">
                        {baseApi}/webhooks/wechat/kf
                      </code>
                    </div>
                  </div>

                  {/* Card 4: Online Remote MCP */}
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 dark:border-slate-700 dark:bg-slate-800/40">
                    <div className="min-w-0 flex-1">
                      <div className="font-semibold text-slate-800 dark:text-slate-100">
                        在线远程 MCP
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
                        label: "仅活跃设备",
                      },
                      { value: "primary_device", label: "仅主力设备" },
                      { value: "all_devices", label: "全部设备" },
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
                    免打扰时段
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
                    云端 API 地址
                  </label>
                  <input
                    value={draft.apiUrl}
                    onChange={(e) => setDraft({ ...draft, apiUrl: e.target.value })}
                    placeholder="https://desk.prodigitree.cc"
                    className="w-full rounded-xl border border-slate-200 px-3.5 py-2 font-mono text-xs outline-none focus:border-sky-500 dark:border-slate-700 dark:bg-slate-800"
                  />
                </div>

                <div>
                  <label className="mb-1.5 block font-semibold text-slate-800 dark:text-slate-200">
                    API Token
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
                          {updateInfo.version === CURRENT_VERSION ? " 已是最新" : ""}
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
          </div>
        </div>
      </div>

      {/* Footer */}
      <div className="sticky bottom-0 flex items-center justify-end gap-2 border-t border-slate-200/80 bg-white/95 px-6 py-3.5 backdrop-blur dark:border-slate-800 dark:bg-slate-900/95">
        {!embedded && (
          <button
            onClick={onClose}
            className="rounded-xl px-4 py-2 text-xs text-slate-600 hover:bg-slate-100 dark:text-slate-300"
          >
            取消
          </button>
        )}
        <button
          onClick={() => {
            onSave(draft);
            if (!embedded) onClose();
          }}
          className="rounded-xl bg-slate-900 px-5 py-2 text-xs font-semibold text-white shadow-sm hover:bg-slate-800 dark:bg-sky-500 dark:text-slate-950"
        >
          保存设置
        </button>
      </div>
    </div>
  );

  if (embedded) return shell;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 p-4 backdrop-blur-[2px]"
      onClick={onClose}
    >
      {shell}
    </div>
  );
}
