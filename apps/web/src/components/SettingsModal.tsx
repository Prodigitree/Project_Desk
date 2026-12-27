import { useState } from "react";
import { X } from "lucide-react";
import type { AppSettings } from "../lib/types";
import type { ReminderRoutingMode } from "@project-desk/shared";

interface SettingsModalProps {
  open: boolean;
  settings: AppSettings;
  onClose: () => void;
  onSave: (next: AppSettings) => void;
}

export function SettingsModal({ open, settings, onClose, onSave }: SettingsModalProps) {
  const [draft, setDraft] = useState<AppSettings>(settings);

  if (!open) return null;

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
