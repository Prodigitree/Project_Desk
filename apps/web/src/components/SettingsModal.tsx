import { useState } from "react";
import {
  Bell,
  Bot,
  CalendarDays,
  Check,
  Copy,
  Download,
  MessageSquareShare,
  Palette,
  Plus,
  RefreshCw,
  Trash2,
  Wifi,
  X,
} from "lucide-react";
import type { AppSettings, ViewKey } from "../lib/types";
import { createApiClient } from "../lib/api";
import { clearCachedSnapshot } from "../lib/storage";
import type { ReminderRoutingMode } from "@project-desk/shared";

const CURRENT_VERSION = "0.7.0";

type SettingsTab =
  | "connection"
  | "appearance"
  | "calendar"
  | "reminders"
  | "ai"
  | "protocols";

interface SettingsModalProps {
  open: boolean;
  settings: AppSettings;
  onClose: () => void;
  onSave: (next: AppSettings) => void;
}

export function SettingsModal({ open, settings, onClose, onSave }: SettingsModalProps) {
  const [tab, setTab] = useState<SettingsTab>("connection");
  const [draft, setDraft] = useState<AppSettings>(settings);
  const [newActor, setNewActor] = useState("");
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
    { key: "connection", label: "连接与同步", icon: Wifi },
    { key: "appearance", label: "外观与阅读", icon: Palette },
    { key: "calendar", label: "日历与工作日", icon: CalendarDays },
    { key: "reminders", label: "提醒与设备", icon: Bell },
    { key: "ai", label: "AI 协作身份", icon: Bot },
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

  const addActor = () => {
    const v = newActor.trim().toLowerCase();
    if (!v || draft.aiActors.includes(v)) return;
    setDraft({ ...draft, aiActors: [...draft.aiActors, v] });
    setNewActor("");
  };

  const baseApi = (draft.apiUrl || "https://project-desk-api.prodigitree.workers.dev")
    .trim()
    .replace(/\/+$/, "");

  const copyEndpoint = async (key: string, url: string) => {
    await navigator.clipboard.writeText(url);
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
        setRelayMsg("已写入收集箱！请关闭设置并刷新任务表（筛选：收集箱）查看。");
      }
    } catch (err) {
      setRelayMsg(err instanceof Error ? err.message : "请求失败");
    } finally {
      setTestingRelay(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 p-4 backdrop-blur-[1px]"
      onClick={onClose}
    >
      <div
        className="flex h-[560px] max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl dark:bg-slate-900"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
          <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            设置中心
          </h3>
          <button
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex flex-1 flex-col overflow-hidden md:flex-row">
          {/* Sidebar tabs */}
          <aside className="flex gap-1 overflow-x-auto border-b border-slate-200 bg-slate-50/70 p-2 md:w-48 md:flex-col md:border-b-0 md:border-r dark:border-slate-800 dark:bg-slate-950/50">
            {tabs.map((item) => {
              const Icon = item.icon;
              const active = tab === item.key;
              return (
                <button
                  key={item.key}
                  onClick={() => setTab(item.key)}
                  className={`flex shrink-0 items-center gap-2 rounded-lg px-3 py-2 text-xs font-medium transition ${
                    active
                      ? "bg-white text-slate-900 shadow-sm dark:bg-slate-800 dark:text-slate-100"
                      : "text-slate-600 hover:bg-slate-200/60 dark:text-slate-400 dark:hover:bg-slate-800/60"
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  {item.label}
                </button>
              );
            })}
          </aside>

          {/* Content pane */}
          <div className="scrollbar-thin flex-1 space-y-4 overflow-y-auto p-5 text-xs">
            {tab === "connection" && (
              <>
                <div>
                  <label className="mb-1 block font-medium text-slate-700 dark:text-slate-300">
                    云端 API 地址（留空表示同源 / 本地代理）
                  </label>
                  <input
                    value={draft.apiUrl}
                    onChange={(e) => setDraft({ ...draft, apiUrl: e.target.value })}
                    placeholder="https://project-desk-api.prodigitree.workers.dev"
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 outline-none focus:ring-2 focus:ring-sky-500 dark:border-slate-700 dark:bg-slate-800"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-medium text-slate-700 dark:text-slate-300">
                    API Token（Bearer 鉴权密钥）
                  </label>
                  <input
                    type="password"
                    value={draft.apiToken}
                    onChange={(e) => setDraft({ ...draft, apiToken: e.target.value })}
                    placeholder="填写 Cloudflare API_TOKEN"
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 outline-none focus:ring-2 focus:ring-sky-500 dark:border-slate-700 dark:bg-slate-800"
                  />
                </div>
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 dark:border-slate-700 dark:bg-slate-800/50">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="font-medium text-slate-800 dark:text-slate-100">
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
                        className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-200"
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
                        className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-200"
                      >
                        {cacheCleared ? "已清空缓存" : "清空离线缓存"}
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleCheckUpdate()}
                        disabled={checking}
                        className="inline-flex items-center gap-1 rounded-md bg-slate-900 px-2.5 py-1.5 font-medium text-white hover:bg-slate-800 disabled:opacity-50 dark:bg-sky-500 dark:text-slate-950"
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

            {tab === "appearance" && (
              <>
                <div>
                  <label className="mb-1.5 block font-medium text-slate-700 dark:text-slate-300">
                    界面主题
                  </label>
                  <div className="grid grid-cols-3 gap-2">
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
                        className={`rounded-lg border px-3 py-2 font-medium transition ${
                          draft.theme === val
                            ? "border-slate-900 bg-slate-900 text-white dark:border-sky-500 dark:bg-sky-500 dark:text-slate-950"
                            : "border-slate-200 bg-white text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label className="mb-1.5 block font-medium text-slate-700 dark:text-slate-300">
                    表格行高与阅读密度
                  </label>
                  <div className="grid grid-cols-3 gap-2">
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
                        className={`rounded-lg border px-3 py-2 font-medium transition ${
                          draft.density === val
                            ? "border-slate-900 bg-slate-900 text-white dark:border-sky-500 dark:bg-sky-500 dark:text-slate-950"
                            : "border-slate-200 bg-white text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label className="mb-1 block font-medium text-slate-700 dark:text-slate-300">
                    打开应用时默认首页
                  </label>
                  <select
                    value={draft.defaultView}
                    onChange={(e) =>
                      setDraft({ ...draft, defaultView: e.target.value as ViewKey })
                    }
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 outline-none dark:border-slate-700 dark:bg-slate-800"
                  >
                    <option value="table">任务表（多维表格）</option>
                    <option value="projects">项目与记忆</option>
                    <option value="calendar">日历</option>
                    <option value="logs">日志</option>
                  </select>
                </div>
              </>
            )}

            {tab === "calendar" && (
              <>
                <div>
                  <label className="mb-1.5 block font-medium text-slate-700 dark:text-slate-300">
                    一周从哪天开始
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setDraft({ ...draft, weekStartsOn: 1 })}
                      className={`rounded-lg border px-3 py-2 font-medium transition ${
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
                      className={`rounded-lg border px-3 py-2 font-medium transition ${
                        draft.weekStartsOn === 0
                          ? "border-slate-900 bg-slate-900 text-white dark:border-sky-500 dark:bg-sky-500 dark:text-slate-950"
                          : "border-slate-200 bg-white text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                      }`}
                    >
                      周日
                    </button>
                  </div>
                </div>

                <label className="flex items-center gap-2 pt-1 text-slate-700 dark:text-slate-300">
                  <input
                    type="checkbox"
                    checked={draft.showHolidays}
                    onChange={(e) => setDraft({ ...draft, showHolidays: e.target.checked })}
                  />
                  在日历格中显示中国法定节假日、调休与工作日徽章
                </label>

                <div>
                  <label className="mb-1 block font-medium text-slate-700 dark:text-slate-300">
                    手动覆盖「请假」时的默认备注
                  </label>
                  <input
                    value={draft.defaultLeaveNote}
                    onChange={(e) => setDraft({ ...draft, defaultLeaveNote: e.target.value })}
                    placeholder="例如：请假 / 考试请假"
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 outline-none dark:border-slate-700 dark:bg-slate-800"
                  />
                </div>
              </>
            )}

            {tab === "reminders" && (
              <>
                <div>
                  <label className="mb-1 block font-medium text-slate-700 dark:text-slate-300">
                    当前设备名称
                  </label>
                  <input
                    value={draft.deviceName}
                    onChange={(e) => setDraft({ ...draft, deviceName: e.target.value })}
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 outline-none dark:border-slate-700 dark:bg-slate-800"
                  />
                  <p className="mt-1 text-[11px] text-slate-400">
                    设备 ID：{draft.deviceId}
                  </p>
                </div>

                <div>
                  <label className="mb-1 block font-medium text-slate-700 dark:text-slate-300">
                    多设备提醒路由策略
                  </label>
                  <select
                    value={draft.routingMode}
                    onChange={(e) =>
                      setDraft({ ...draft, routingMode: e.target.value as ReminderRoutingMode })
                    }
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 outline-none dark:border-slate-700 dark:bg-slate-800"
                  >
                    <option value="active_device">仅当前活跃设备提醒（防多端轰炸）</option>
                    <option value="primary_device">仅指定主力设备提醒</option>
                    <option value="all_devices">全部在线设备同时提醒</option>
                  </select>
                </div>

                <label className="flex items-center gap-2 text-slate-700 dark:text-slate-300">
                  <input
                    type="checkbox"
                    checked={draft.isPrimary}
                    onChange={(e) => setDraft({ ...draft, isPrimary: e.target.checked })}
                  />
                  将本设备设为主力提醒设备
                </label>

                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 dark:border-slate-700 dark:bg-slate-800/50">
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
                    <div className="mt-2.5 flex items-center gap-2">
                      <input
                        type="time"
                        value={draft.quietHoursStart}
                        onChange={(e) =>
                          setDraft({ ...draft, quietHoursStart: e.target.value })
                        }
                        className="rounded border border-slate-200 bg-white px-2 py-1 dark:border-slate-600 dark:bg-slate-900"
                      />
                      <span>至</span>
                      <input
                        type="time"
                        value={draft.quietHoursEnd}
                        onChange={(e) =>
                          setDraft({ ...draft, quietHoursEnd: e.target.value })
                        }
                        className="rounded border border-slate-200 bg-white px-2 py-1 dark:border-slate-600 dark:bg-slate-900"
                      />
                    </div>
                  )}
                </div>
              </>
            )}

            {tab === "protocols" && (
              <>
                <p className="text-slate-500 dark:text-slate-400">
                  以下在线协议端点均已随 Cloudflare Workers 线上部署就绪，直接复制到飞书 / 微信客服 / 自动化脚本中配置即可：
                </p>
                <div className="space-y-2.5">
                  {[
                    {
                      key: "feishu",
                      title: "飞书机器人事件回调（im.message.receive_v1）",
                      url: `${baseApi}/webhooks/feishu`,
                      desc: "默认归入项目组 Wanyou，支持 url_verification 握手、文本与 merge_forward 合并转发。",
                    },
                    {
                      key: "wechat_kf",
                      title: "微信客服 / AI 工具人好友（WeCom KF）",
                      url: `${baseApi}/webhooks/wechat/kf`,
                      desc: "默认归入项目组 Daily，支持 AES 验签解密及递归拆解嵌套 merged_msg。",
                    },
                    {
                      key: "wechat_relay",
                      title: "微信中转直通（支持原生 <recordinfo> 嵌套 XML）",
                      url: `${baseApi}/webhooks/wechat/relay`,
                      desc: "使用 Bearer API_TOKEN 鉴权，直接接收转发的 XML / 文本 / JSON 消息入库收集箱。",
                    },
                    {
                      key: "mcp",
                      title: "在线远程 MCP（Streamable HTTP JSON-RPC 2.0）",
                      url: `${baseApi}/mcp`,
                      desc: "使用 Bearer API_TOKEN 鉴权，供云端 Agent 24/7 读写任务与共享记忆。",
                    },
                  ].map((item) => (
                    <div
                      key={item.key}
                      className="rounded-xl border border-slate-200 bg-slate-50 p-3 dark:border-slate-700 dark:bg-slate-800/50"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-slate-800 dark:text-slate-100">
                          {item.title}
                        </span>
                        <button
                          type="button"
                          onClick={() => void copyEndpoint(item.key, item.url)}
                          className="inline-flex items-center gap-1 rounded bg-white px-2 py-1 text-[11px] text-slate-600 ring-1 ring-slate-200 hover:bg-slate-100 dark:bg-slate-900 dark:text-slate-300 dark:ring-slate-700"
                        >
                          {copiedKey === item.key ? (
                            <Check className="h-3 w-3 text-emerald-500" />
                          ) : (
                            <Copy className="h-3 w-3" />
                          )}
                          {copiedKey === item.key ? "已复制" : "复制地址"}
                        </button>
                      </div>
                      <code className="mt-1.5 block break-all rounded bg-slate-900 px-2 py-1 font-mono text-[11px] text-sky-300">
                        {item.url}
                      </code>
                      <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                        {item.desc}
                      </p>
                    </div>
                  ))}
                </div>

                <div className="rounded-xl border border-sky-200 bg-sky-50/70 p-3 dark:border-sky-900 dark:bg-sky-950/40">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-medium text-sky-900 dark:text-sky-200">
                      一键端到端测试：模拟微信嵌套合并转发入库
                    </span>
                    <button
                      type="button"
                      disabled={testingRelay}
                      onClick={() => void sendTestWeChatRelay()}
                      className="rounded-md bg-sky-600 px-3 py-1.5 font-medium text-white hover:bg-sky-500 disabled:opacity-50"
                    >
                      {testingRelay ? "发送中..." : "发送测试消息"}
                    </button>
                  </div>
                  {relayMsg && (
                    <p className="mt-2 text-[11px] text-sky-800 dark:text-sky-300">
                      {relayMsg}
                    </p>
                  )}
                </div>
              </>
            )}

            {tab === "ai" && (
              <>
                <p className="text-slate-500 dark:text-slate-400">
                  在这里管理表格和日志里可选的 AI / 人类身份标签。请严格区分{" "}
                  <strong>antigravity</strong> 与 <strong>gemini</strong>。
                </p>
                <div className="flex flex-wrap gap-2">
                  {draft.aiActors.map((actor) => (
                    <span
                      key={actor}
                      className="inline-flex items-center gap-1.5 rounded-full bg-indigo-50 px-3 py-1 text-xs font-medium text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300"
                    >
                      {actor}
                      {draft.aiActors.length > 1 && (
                        <button
                          type="button"
                          onClick={() =>
                            setDraft({
                              ...draft,
                              aiActors: draft.aiActors.filter((x) => x !== actor),
                            })
                          }
                          className="text-indigo-400 hover:text-rose-500"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      )}
                    </span>
                  ))}
                </div>
                <div className="flex gap-2 pt-1">
                  <input
                    value={newActor}
                    onChange={(e) => setNewActor(e.target.value)}
                    placeholder="新增身份标签（例如 deepseek）"
                    className="flex-1 rounded-lg border border-slate-200 px-3 py-2 outline-none dark:border-slate-700 dark:bg-slate-800"
                  />
                  <button
                    type="button"
                    onClick={addActor}
                    className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-3 py-2 font-medium text-white dark:bg-sky-500 dark:text-slate-950"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    添加
                  </button>
                </div>
              </>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-2 border-t border-slate-200 px-5 py-3 dark:border-slate-800">
          <button
            onClick={onClose}
            className="rounded-lg px-4 py-2 text-xs text-slate-600 hover:bg-slate-100 dark:text-slate-300"
          >
            取消
          </button>
          <button
            onClick={() => {
              onSave(draft);
              onClose();
            }}
            className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 dark:bg-sky-500 dark:text-slate-950"
          >
            保存设置
          </button>
        </div>
      </div>
    </div>
  );
}
