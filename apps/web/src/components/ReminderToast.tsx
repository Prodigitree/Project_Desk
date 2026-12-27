import { Bell, Check, Clock, X } from "lucide-react";
import type { PendingReminder } from "../lib/types";
import type { ReminderAckAction } from "@project-desk/shared";

interface ReminderToastProps {
  reminders: PendingReminder[];
  onAck: (reminder: PendingReminder, action: ReminderAckAction, snoozeMinutes?: number) => void;
}

export function ReminderToast({ reminders, onAck }: ReminderToastProps) {
  if (reminders.length === 0) return null;

  return (
    <div className="fixed bottom-4 right-4 z-40 flex w-80 max-w-[calc(100vw-2rem)] flex-col gap-2">
      {reminders.slice(0, 3).map((r) => (
        <div
          key={`${r.target_type}:${r.id}:${r.remind_at}`}
          className="rounded-xl border border-amber-200 bg-white p-3.5 shadow-lg dark:border-amber-800 dark:bg-slate-900"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-600 dark:text-amber-400">
              <Bell className="h-3.5 w-3.5" />
              {r.target_type === "event" ? "日程提醒" : "待办提醒"}
            </div>
            <button
              onClick={() => onAck(r, "dismissed")}
              className="text-slate-400 hover:text-slate-600"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          <p className="mt-1 text-sm font-medium text-slate-900 dark:text-slate-100">
            {r.title}
          </p>
          <div className="mt-2.5 flex items-center gap-2">
            <button
              onClick={() => onAck(r, "done")}
              className="inline-flex items-center gap-1 rounded-md bg-emerald-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-emerald-500"
            >
              <Check className="h-3 w-3" />
              知道了（全端消音）
            </button>
            <button
              onClick={() => onAck(r, "snoozed", 15)}
              className="inline-flex items-center gap-1 rounded-md bg-slate-100 px-2.5 py-1 text-[11px] text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300"
            >
              <Clock className="h-3 w-3" />
              15 分钟后
            </button>
          </div>
        </div>
      ))}
      {reminders.length > 3 && (
        <div className="rounded-lg bg-slate-900 px-3 py-1.5 text-center text-[11px] text-white">
          另有 {reminders.length - 3} 条过期提醒已静默折叠
        </div>
      )}
    </div>
  );
}
