use serde::Serialize;

#[derive(Serialize, Clone)]
pub struct DaemonStatus {
    supported: bool,
    running: bool,
    pid: Option<u32>,
    node_available: bool,
    detected_clis: Vec<String>,
    script_path: Option<String>,
    logs: Vec<String>,
    last_error: Option<String>,
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
mod desktop_daemon {
    use super::DaemonStatus;
    use std::collections::VecDeque;
    use std::io::{BufRead, BufReader};
    use std::path::PathBuf;
    use std::process::{Child, Command, Stdio};
    use std::sync::{Arc, Mutex};
    use tauri::{AppHandle, Manager, State};

    const MAX_LOG_LINES: usize = 80;

    #[cfg(windows)]
    const CREATE_NO_WINDOW: u32 = 0x08000000;

    pub struct DaemonInner {
        child: Option<Child>,
        logs: VecDeque<String>,
        last_error: Option<String>,
        script_path: Option<String>,
    }

    impl Default for DaemonInner {
        fn default() -> Self {
            Self {
                child: None,
                logs: VecDeque::with_capacity(MAX_LOG_LINES),
                last_error: None,
                script_path: None,
            }
        }
    }

    #[derive(Clone, Default)]
    pub struct DaemonState(pub Arc<Mutex<DaemonInner>>);

    fn push_log(inner: &mut DaemonInner, line: String) {
        if inner.logs.len() >= MAX_LOG_LINES {
            inner.logs.pop_front();
        }
        inner.logs.push_back(line);
    }

    fn cmd_exists(bin: &str) -> bool {
        let probe = if cfg!(windows) { "where" } else { "which" };
        let mut cmd = Command::new(probe);
        cmd.arg(bin).stdout(Stdio::null()).stderr(Stdio::null());
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(CREATE_NO_WINDOW);
        }
        cmd.status().map(|s| s.success()).unwrap_or(false)
    }

    fn detect_clis() -> Vec<String> {
        let mut found = Vec::new();
        for (id, bin) in [("antigravity", "agy"), ("codex", "codex"), ("gemini-cli", "gemini")] {
            if cmd_exists(bin) {
                found.push(format!("{id} ({bin})"));
            }
        }
        found
    }

    fn resolve_script_path(app: &AppHandle) -> Option<PathBuf> {
        if let Ok(res_dir) = app.path().resource_dir() {
            let bundled = res_dir.join("local-daemon").join("index.js");
            if bundled.exists() {
                return Some(bundled);
            }
        }
        if let Ok(cwd) = std::env::current_dir() {
            let candidates = [
                cwd.join("packages").join("local-daemon").join("dist").join("index.js"),
                cwd.join("..").join("..").join("packages").join("local-daemon").join("dist").join("index.js"),
                cwd.join("..").join("packages").join("local-daemon").join("dist").join("index.js"),
            ];
            for c in candidates {
                if c.exists() {
                    return Some(c);
                }
            }
        }
        None
    }

    fn refresh_child_locked(inner: &mut DaemonInner) {
        if let Some(child) = inner.child.as_mut() {
            if let Ok(Some(status)) = child.try_wait() {
                let msg = format!("[daemon] 进程已退出：{status}");
                push_log(inner, msg);
                inner.child = None;
            }
        }
    }

    pub fn kill_on_exit(state: &DaemonState) {
        if let Ok(mut inner) = state.0.lock() {
            if let Some(mut child) = inner.child.take() {
                let _ = child.kill();
                let _ = child.wait();
            }
        }
    }

    #[tauri::command]
    pub fn daemon_status(app: AppHandle, state: State<'_, DaemonState>) -> DaemonStatus {
        let mut inner = state.0.lock().unwrap_or_else(|e| e.into_inner());
        refresh_child_locked(&mut inner);
        let script = inner
            .script_path
            .clone()
            .or_else(|| resolve_script_path(&app).map(|p| p.display().to_string()));
        DaemonStatus {
            supported: true,
            running: inner.child.is_some(),
            pid: inner.child.as_ref().map(|c| c.id()),
            node_available: cmd_exists("node"),
            detected_clis: detect_clis(),
            script_path: script,
            logs: inner.logs.iter().cloned().collect(),
            last_error: inner.last_error.clone(),
        }
    }

    #[tauri::command]
    pub fn daemon_start(
        app: AppHandle,
        state: State<'_, DaemonState>,
        api_url: String,
        api_token: String,
    ) -> Result<DaemonStatus, String> {
        let url = api_url.trim().to_string();
        let token = api_token.trim().to_string();
        if url.is_empty() || token.is_empty() {
            return Err("请先在「云端连接」中填写 API 地址和 API Token".to_string());
        }
        if !cmd_exists("node") {
            return Err("未检测到 Node.js，请先安装 Node.js 后再启动本地 CLI 监听".to_string());
        }
        let script_path = resolve_script_path(&app)
            .ok_or_else(|| "未找到 local-daemon/index.js 资源文件".to_string())?;

        // Stop previous instance if any
        {
            let mut inner = state.0.lock().unwrap_or_else(|e| e.into_inner());
            if let Some(mut old) = inner.child.take() {
                let _ = old.kill();
                let _ = old.wait();
            }
            inner.logs.clear();
            inner.last_error = None;
            inner.script_path = Some(script_path.display().to_string());
            push_log(&mut inner, format!("[daemon] 启动：{url}"));
        }

        let mut cmd = Command::new("node");
        cmd.arg(&script_path)
            .env("PROJECT_DESK_API_URL", &url)
            .env("PROJECT_DESK_API_TOKEN", &token)
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());

        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(CREATE_NO_WINDOW);
        }

        let mut child = match cmd.spawn() {
            Ok(c) => c,
            Err(e) => {
                let mut inner = state.0.lock().unwrap_or_else(|e| e.into_inner());
                let msg = format!("启动 node local-daemon 失败：{e}");
                inner.last_error = Some(msg.clone());
                push_log(&mut inner, format!("[daemon] {msg}"));
                return Err(msg);
            }
        };

        if let Some(stdout) = child.stdout.take() {
            let shared = state.0.clone();
            std::thread::spawn(move || {
                for line in BufReader::new(stdout).lines().map_while(Result::ok) {
                    if let Ok(mut inner) = shared.lock() {
                        push_log(&mut inner, line);
                    }
                }
            });
        }

        if let Some(stderr) = child.stderr.take() {
            let shared = state.0.clone();
            std::thread::spawn(move || {
                for line in BufReader::new(stderr).lines().map_while(Result::ok) {
                    if let Ok(mut inner) = shared.lock() {
                        inner.last_error = Some(line.clone());
                        push_log(&mut inner, format!("[err] {line}"));
                    }
                }
            });
        }

        {
            let mut inner = state.0.lock().unwrap_or_else(|e| e.into_inner());
            inner.child = Some(child);
        }

        Ok(daemon_status(app, state))
    }

    #[tauri::command]
    pub fn daemon_stop(app: AppHandle, state: State<'_, DaemonState>) -> DaemonStatus {
        {
            let mut inner = state.0.lock().unwrap_or_else(|e| e.into_inner());
            if let Some(mut child) = inner.child.take() {
                let _ = child.kill();
                let _ = child.wait();
                push_log(&mut inner, "[daemon] 已手动停止".to_string());
            }
        }
        daemon_status(app, state)
    }
}

#[cfg(any(target_os = "android", target_os = "ios"))]
mod mobile_stub {
    use super::DaemonStatus;

    #[tauri::command]
    pub fn daemon_status() -> DaemonStatus {
        DaemonStatus {
            supported: false,
            running: false,
            pid: None,
            node_available: false,
            detected_clis: vec![],
            script_path: None,
            logs: vec![],
            last_error: None,
        }
    }

    #[tauri::command]
    pub fn daemon_start(_api_url: String, _api_token: String) -> Result<DaemonStatus, String> {
        Err("移动端不支持本地 CLI 监听".to_string())
    }

    #[tauri::command]
    pub fn daemon_stop() -> DaemonStatus {
        daemon_status()
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        let daemon_state = desktop_daemon::DaemonState::default();
        let exit_state = daemon_state.clone();
        tauri::Builder::default()
            .manage(daemon_state)
            .plugin(tauri_plugin_notification::init())
            .plugin(tauri_plugin_process::init())
            .invoke_handler(tauri::generate_handler![
                desktop_daemon::daemon_status,
                desktop_daemon::daemon_start,
                desktop_daemon::daemon_stop
            ])
            .build(tauri::generate_context!())
            .expect("error while building Daily: Project Desk")
            .run(move |_app, event| {
                if matches!(event, tauri::RunEvent::Exit | tauri::RunEvent::ExitRequested { .. }) {
                    desktop_daemon::kill_on_exit(&exit_state);
                }
            });
    }

    #[cfg(any(target_os = "android", target_os = "ios"))]
    {
        tauri::Builder::default()
            .plugin(tauri_plugin_notification::init())
            .plugin(tauri_plugin_process::init())
            .invoke_handler(tauri::generate_handler![
                mobile_stub::daemon_status,
                mobile_stub::daemon_start,
                mobile_stub::daemon_stop
            ])
            .run(tauri::generate_context!())
            .expect("error while running Daily: Project Desk");
    }
}
