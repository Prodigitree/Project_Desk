import { useState } from "react";
import { Download, RefreshCw, X } from "lucide-react";
import type { AppSettings } from "../lib/types";
import { createApiClient } from "../lib/api";
import type { ReminderRoutingMode } from "@project-desk/shared";

const CURRENT_VERSION = "0.4.0";

interface SettingsModalProps {
  open: boolean;
  settings: AppSettings;
  onClose: () => void;
  onSave: (next: AppSettings) => void;
}

export function SettingsModal({ open, settings, onClose, onSave }: SettingsModalProps) {
  const [draft, setDraft] = useState<AppSettings>(settings);
  const [checking, setChecking] = useState(false);
  const [updateInfo, setUpdateInfo] = useState<{
    checked: boolean;
    version: string | null;
    notes: string;
    downloadUrl: string | null;
  }>({ checked: false, version: null, notes: "", downloadUrl: null });

  if (!open) return null;

  const handleCheckUpdate = async () => {
    setChecking(true);
    try {
      const api = createApiClient(draft);
      const info = await api.checkUpdates();
      setUpdateInfo({
        checked: true,
        version: info.version,
        notes: info.notes,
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

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 p-4 backdrop-blur-[1px]"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-2xl bg-white p-5 shadow-2xl dark:bg-slate-900"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-center justify-between">
          <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            连接与提醒设置
          </h3>
          <button onClick={onClose} className="rounded p-1 text-slate-400 hover:bg-slate-100">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-3 text-xs">
          <div>
            <label className="mb-1 block font-medium text-slate-600 dark:text-slate-300">
              API 地址（留空表示同源 / 本地代理）
            </label>
            <input
              value={draft.apiUrl}
              onChange={(e) => setDraft({ ...draft, apiUrl: e.target.value })}
              placeholder="例如 https://project-desk-api.xxx.workers.dev"
              className="w-full rounded-lg border border-slate-200 px-3 py-2 outline-none focus:ring-2 focus:ring-sky-500 dark:border-slate-700 dark:bg-slate-800"
            />
          </div>

          <div>
            <label className="mb-1 block font-medium text-slate-600 dark:text-slate-300">
              API Token（生产环境必填）
            </label>
            <input
              type="password"
              value={draft.apiToken}
              onChange={(e) => setDraft({ ...draft, apiToken: e.target.value })}
              placeholder="留空适用于本地 DEV_ALLOW_NO_AUTH"
              className="w-full rounded-lg border border-slate-200 px-3 py-2 outline-none focus:ring-2 focus:ring-sky-500 dark:border-slate-700 dark:bg-slate-800"
            />
          </div>

          <div>
            <label className="mb-1 block font-medium text-slate-600 dark:text-slate-300">
              当前设备名称
            </label>
            <input
              value={draft.deviceName}
              onChange={(e) => setDraft({ ...draft, deviceName: e.target.value })}
              className="w-full rounded-lg border border-slate-200 px-3 py-2 outline-none focus:ring-2 focus:ring-sky-500 dark:border-slate-700 dark:bg-slate-800"
            />
          </div>

          <div>
            <label className="mb-1 block font-medium text-slate-600 dark:text-slate-300">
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

          <label className="flex items-center gap-2 pt-1 text-slate-700 dark:text-slate-300">
            <input
              type="checkbox"
              checked={draft.isPrimary}
              onChange={(e) => setDraft({ ...draft, isPrimary: e.target.checked })}
            />
            将本设备设为主力提醒设备
          </label>

          <div className="mt-2 rounded-lg border border-slate-200 bg-slate-50 p-3 dark:border-slate-700 dark:bg-slate-800/60">
            <div className="flex items-center justify-between gap-2">
              <div>
                <div className="font-medium text-slate-800 dark:text-slate-100">
                  版本与端内更新
                </div>
                <div className="text-[11px] text-slate-500">
                  当前版本：v{CURRENT_VERSION}
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => void handleExportBackup()}
                  className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-200"
                >
                  <Download className="h-3 w-3" />
                  导出备份
                </button>
                <button
                  type="button"
                  onClick={() => void handleCheckUpdate()}
                  disabled={checking}
                  className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-200"
                >
                  <RefreshCw className={`h-3 w-3 ${checking ? "animate-spin" : ""}`} />
                  检查更新
                </button>
              </div>
            </div>
            {updateInfo.checked && (
              <div className="mt-2 text-[11px] text-slate-600 dark:text-slate-300">
                {updateInfo.version ? (
                  <div className="space-y-1.5">
                    <div>
                      发现最新发布：<strong>v{updateInfo.version}</strong>
                      {updateInfo.version === CURRENT_VERSION ? "（已是最新）" : ""}
                    </div>
                    {updateInfo.downloadUrl && (
                      <a
                        href={updateInfo.downloadUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 rounded bg-sky-600 px-2 py-1 text-[11px] font-medium text-white hover:bg-sky-500"
                      >
                        <Download className="h-3 w-3" />
                        通过加速通道下载安装包
                      </a>
                    )}
                  </div>
                ) : (
                  <span className="text-slate-500">
                    暂无已发布的 GitHub Release（或更新网关未连接）。
                  </span>
                )}
              </div>
            )}
          </div>
        </div>

        <div className="mt-5 flex justify-end gap-2">
          <button
            onClick={onClose}
            className="rounded-lg px-4 py-2 text-xs text-slate-600 hover:bg-slate-100"
          >
            取消
          </button>
          <button
            onClick={() => {
              onSave(draft);
              onClose();
            }}
            className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white dark:bg-sky-500 dark:text-slate-950"
          >
            保存并重连
          </button>
        </div>
      </div>
    </div>
  );
}
