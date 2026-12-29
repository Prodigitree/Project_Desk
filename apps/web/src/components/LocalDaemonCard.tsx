import { useCallback, useEffect, useState } from "react";
import { Play, RefreshCw, Square, Stethoscope, Terminal } from "lucide-react";

interface DaemonStatus {
  supported: boolean;
  running: boolean;
  pid: number | null;
  node_available: boolean;
  detected_clis: string[];
  script_path: string | null;
  logs: string[];
  last_error: string | null;
  auto_start?: boolean;
}

type TauriInvoke = <T = unknown>(
  cmd: string,
  args?: Record<string, unknown>
) => Promise<T>;

function getTauriInvoke(): TauriInvoke | null {
  if (typeof window === "undefined") return null;
  const internals = (window as unknown as {
    __TAURI_INTERNALS__?: { invoke?: TauriInvoke };
  }).__TAURI_INTERNALS__;
  return typeof internals?.invoke === "function" ? internals.invoke : null;
}

interface LocalDaemonCardProps {
  apiUrl: string;
  apiToken: string;
  cardClassName: string;
}

export function LocalDaemonCard({
  apiUrl,
  apiToken,
  cardClassName,
}: LocalDaemonCardProps) {
  const [invoke, setInvoke] = useState<TauriInvoke | null>(null);
  const [status, setStatus] = useState<DaemonStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showLogs, setShowLogs] = useState(false);

  useEffect(() => {
    setInvoke(() => getTauriInvoke());
  }, []);

  const refresh = useCallback(async () => {
    if (!invoke) return;
    try {
      const next = await invoke<DaemonStatus>("daemon_status");
      setStatus(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, [invoke]);

  useEffect(() => {
    if (!invoke) return;
    void refresh();
    const timer = window.setInterval(() => {
      void refresh();
    }, 3000);
    return () => window.clearInterval(timer);
  }, [invoke, refresh]);

  // Hide on pure web / mobile environments where local CLI daemon isn't supported
  if (!invoke || (status && !status.supported)) {
    return null;
  }

  const handleStart = async () => {
    if (!invoke) return;
    setBusy(true);
    setError(null);
    try {
      const next = await invoke<DaemonStatus>("daemon_start", {
        apiUrl: apiUrl.trim(),
        apiToken: apiToken.trim(),
      });
      setStatus(next);
    } catch (err) {
      setError(typeof err === "string" ? err : err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleStop = async () => {
    if (!invoke) return;
    setBusy(true);
    setError(null);
    try {
      const next = await invoke<DaemonStatus>("daemon_stop");
      setStatus(next);
    } catch (err) {
      setError(typeof err === "string" ? err : err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleToggleAutoStart = async () => {
    if (!invoke || !status) return;
    setBusy(true);
    setError(null);
    try {
      const next = await invoke<DaemonStatus>("daemon_set_auto_start", {
        enabled: !status.auto_start,
      });
      setStatus(next);
    } catch (err) {
      setError(typeof err === "string" ? err : err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleDoctor = async () => {
    if (!invoke) return;
    setBusy(true);
    setError(null);
    setShowLogs(true);
    try {
      await invoke<string>("daemon_doctor", {
        apiUrl: apiUrl.trim(),
        apiToken: apiToken.trim(),
      });
      await refresh();
    } catch (err) {
      setError(typeof err === "string" ? err : err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const running = Boolean(status?.running);
  const logs = status?.logs ?? [];

  return (
    <div className={`${cardClassName} space-y-2.5`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <Terminal className="h-3.5 w-3.5 text-desk-accent" />
          <span className="font-bold text-desk-ink">本地 CLI 监听</span>
          <span
            className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${
              running
                ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300"
                : "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300"
            }`}
          >
            {running ? `运行中${status?.pid ? ` · PID ${status.pid}` : ""}` : "已停止"}
          </span>
          {status && !status.node_available && (
            <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-700 dark:bg-amber-950/50 dark:text-amber-300">
              未检测到 Node.js
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={busy || !status}
            onClick={() => void handleToggleAutoStart()}
            className={`rounded-lg border px-2 py-1 text-[11px] font-medium transition disabled:opacity-50 ${
              status?.auto_start
                ? "border-emerald-300 bg-emerald-50 text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300"
                : "border-desk-border bg-desk-surface text-desk-muted hover:text-desk-ink"
            }`}
          >
            {status?.auto_start ? "随应用自启：开" : "随应用自启：关"}
          </button>
          <button
            type="button"
            disabled={busy || (status ? !status.node_available : false)}
            onClick={() => void handleDoctor()}
            className="inline-flex items-center gap-1 rounded-lg border border-desk-border bg-desk-surface px-2 py-1 text-[11px] font-medium text-desk-muted hover:text-desk-ink disabled:opacity-50"
          >
            <Stethoscope className="h-3 w-3" />
            诊断
          </button>
          <button
            type="button"
            onClick={() => setShowLogs((v) => !v)}
            className="rounded-lg border border-desk-border bg-desk-surface px-2 py-1 text-[11px] font-medium text-desk-muted hover:text-desk-ink"
          >
            {showLogs ? "收起日志" : `日志 (${logs.length})`}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void refresh()}
            title="刷新状态"
            className="inline-flex items-center rounded-lg border border-desk-border bg-desk-surface p-1 text-desk-muted hover:text-desk-ink disabled:opacity-50"
          >
            <RefreshCw className="h-3 w-3" />
          </button>
          {running ? (
            <>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleStart()}
                className="inline-flex items-center gap-1 rounded-lg border border-desk-border bg-desk-surface px-2.5 py-1 text-[11px] font-medium text-desk-ink hover:bg-desk-surfaceMuted disabled:opacity-50"
              >
                <RefreshCw className="h-3 w-3" />
                重启
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleStop()}
                className="inline-flex items-center gap-1 rounded-lg bg-rose-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-rose-500 disabled:opacity-50"
              >
                <Square className="h-3 w-3" />
                停止
              </button>
            </>
          ) : (
            <button
              type="button"
              disabled={busy || (status ? !status.node_available : false)}
              onClick={() => void handleStart()}
              className="inline-flex items-center gap-1 rounded-lg bg-desk-accent px-2.5 py-1 text-[11px] font-semibold text-desk-accentFg hover:opacity-90 disabled:opacity-50"
            >
              <Play className="h-3 w-3" />
              启动监听
            </button>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-desk-muted">
        <span>已检测到 CLI：</span>
        {status && status.detected_clis.length > 0 ? (
          status.detected_clis.map((cli) => (
            <span
              key={cli}
              className="rounded bg-desk-surface px-1.5 py-0.5 text-[10px] font-medium text-desk-ink ring-1 ring-desk-border"
            >
              {cli}
            </span>
          ))
        ) : (
          <span>暂无（需安装 agy / codex / gemini）</span>
        )}
      </div>

      {(error || status?.last_error) && (
        <div className="rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-[11px] text-rose-700 dark:border-rose-900 dark:bg-rose-950/50 dark:text-rose-300">
          {error || status?.last_error}
        </div>
      )}

      {showLogs && (
        <pre className="max-h-40 overflow-auto rounded-lg border border-desk-border bg-slate-950 p-2.5 font-mono text-[10px] leading-relaxed text-slate-200">
          {logs.length > 0 ? logs.join("\n") : "暂无日志输出"}
        </pre>
      )}
    </div>
  );
}
