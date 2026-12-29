use serde::{Deserialize, Serialize};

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
    auto_start: bool,
}

#[derive(Serialize, Deserialize, Clone, Default)]
pub struct DesktopPrefs {
    pub widget_show_on_startup: bool,
    #[serde(default)]
    pub daemon_auto_start: bool,
}

#[derive(Serialize, Clone)]
pub struct WidgetState {
    supported: bool,
    visible: bool,
    show_on_startup: bool,
}

#[derive(Serialize, Clone)]
pub struct DesktopUpdateInfo {
    available: bool,
    current_version: String,
    version: Option<String>,
    body: Option<String>,
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
mod desktop_daemon {
    use super::{DaemonStatus, DesktopPrefs, WidgetState};
    use std::collections::VecDeque;
    use std::fs;
    use std::io::{BufRead, BufReader};
    use std::path::PathBuf;
    use std::process::{Child, Command, Stdio};
    use std::sync::{Arc, Mutex};
    use tauri::menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem};
    use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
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

    fn prefs_path(app: &AppHandle) -> Option<PathBuf> {
        let dir = app.path().app_config_dir().ok()?;
        let _ = fs::create_dir_all(&dir);
        Some(dir.join("desktop-prefs.json"))
    }

    pub fn load_prefs(app: &AppHandle) -> DesktopPrefs {
        let Some(p) = prefs_path(app) else {
            return DesktopPrefs::default();
        };
        fs::read_to_string(p)
            .ok()
            .and_then(|s| serde_json::from_str::<DesktopPrefs>(&s).ok())
            .unwrap_or_default()
    }

    pub fn save_prefs(app: &AppHandle, prefs: &DesktopPrefs) {
        if let Some(p) = prefs_path(app) {
            if let Ok(json) = serde_json::to_string_pretty(prefs) {
                let _ = fs::write(p, json);
            }
        }
    }

    pub fn show_main_window(app: &AppHandle) {
        if let Some(win) = app.get_webview_window("main") {
            let _ = win.show();
            let _ = win.unminimize();
            let _ = win.set_focus();
        }
    }

    pub fn set_widget_visible(app: &AppHandle, visible: bool) {
        if let Some(win) = app.get_webview_window("widget") {
            if visible {
                let _ = win.show();
                let _ = win.set_focus();
            } else {
                let _ = win.hide();
            }
        }
    }

    pub fn setup_tray(app: &AppHandle) -> tauri::Result<()> {
        let prefs = load_prefs(app);
        let show_main = MenuItem::with_id(app, "show_main", "显示主窗口", true, None::<&str>)?;
        let toggle_widget =
            MenuItem::with_id(app, "toggle_widget", "显示 / 隐藏桌面小组件", true, None::<&str>)?;
        let startup_widget = CheckMenuItem::with_id(
            app,
            "startup_widget",
            "启动时默认显示小组件",
            true,
            prefs.widget_show_on_startup,
            None::<&str>,
        )?;
        let sep = PredefinedMenuItem::separator(app)?;
        let quit_item = MenuItem::with_id(app, "quit", "退出 Project Desk", true, None::<&str>)?;

        let menu = Menu::with_items(
            app,
            &[&show_main, &toggle_widget, &startup_widget, &sep, &quit_item],
        )?;

        let startup_handle = startup_widget.clone();
        let mut builder = TrayIconBuilder::with_id("project-desk-tray")
            .tooltip("Daily: Project Desk")
            .menu(&menu)
            .show_menu_on_left_click(false)
            .on_menu_event(move |app, event| match event.id.as_ref() {
                "show_main" => show_main_window(app),
                "toggle_widget" => {
                    let cur = app
                        .get_webview_window("widget")
                        .and_then(|w| w.is_visible().ok())
                        .unwrap_or(false);
                    set_widget_visible(app, !cur);
                }
                "startup_widget" => {
                    let mut p = load_prefs(app);
                    p.widget_show_on_startup = !p.widget_show_on_startup;
                    save_prefs(app, &p);
                    let _ = startup_handle.set_checked(p.widget_show_on_startup);
                }
                "quit" => {
                    app.exit(0);
                }
                _ => {}
            })
            .on_tray_icon_event(|tray, event| {
                if let TrayIconEvent::Click {
                    button: MouseButton::Left,
                    button_state: MouseButtonState::Up,
                    ..
                } = event
                {
                    show_main_window(tray.app_handle());
                }
            });

        if let Some(icon) = app.default_window_icon() {
            builder = builder.icon(icon.clone());
        }

        let _ = builder.build(app)?;
        Ok(())
    }

    #[tauri::command]
    pub fn widget_get_state(app: AppHandle) -> WidgetState {
        let prefs = load_prefs(&app);
        let visible = app
            .get_webview_window("widget")
            .and_then(|w| w.is_visible().ok())
            .unwrap_or(false);
        WidgetState {
            supported: true,
            visible,
            show_on_startup: prefs.widget_show_on_startup,
        }
    }

    #[tauri::command]
    pub fn widget_toggle(app: AppHandle) -> WidgetState {
        let cur = app
            .get_webview_window("widget")
            .and_then(|w| w.is_visible().ok())
            .unwrap_or(false);
        set_widget_visible(&app, !cur);
        widget_get_state(app)
    }

    #[tauri::command]
    pub fn widget_set_startup(app: AppHandle, enabled: bool) -> WidgetState {
        let mut prefs = load_prefs(&app);
        prefs.widget_show_on_startup = enabled;
        save_prefs(&app, &prefs);
        widget_get_state(app)
    }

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
        let prefs = load_prefs(&app);
        DaemonStatus {
            supported: true,
            running: inner.child.is_some(),
            pid: inner.child.as_ref().map(|c| c.id()),
            node_available: cmd_exists("node"),
            detected_clis: detect_clis(),
            script_path: script,
            logs: inner.logs.iter().cloned().collect(),
            last_error: inner.last_error.clone(),
            auto_start: prefs.daemon_auto_start,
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

    #[tauri::command]
    pub fn daemon_set_auto_start(
        app: AppHandle,
        state: State<'_, DaemonState>,
        enabled: bool,
    ) -> DaemonStatus {
        let mut prefs = load_prefs(&app);
        prefs.daemon_auto_start = enabled;
        save_prefs(&app, &prefs);
        daemon_status(app, state)
    }

    #[tauri::command]
    pub fn daemon_doctor(
        app: AppHandle,
        state: State<'_, DaemonState>,
        api_url: String,
        api_token: String,
    ) -> Result<String, String> {
        if !cmd_exists("node") {
            return Err("未检测到 Node.js".to_string());
        }
        let script_path = resolve_script_path(&app)
            .ok_or_else(|| "未找到 local-daemon/index.js 资源文件".to_string())?;
        let mut cmd = Command::new("node");
        cmd.arg(&script_path).arg("--doctor");
        if !api_url.trim().is_empty() {
            cmd.env("PROJECT_DESK_API_URL", api_url.trim());
        }
        if !api_token.trim().is_empty() {
            cmd.env("PROJECT_DESK_API_TOKEN", api_token.trim());
        }
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(CREATE_NO_WINDOW);
        }
        let output = cmd
            .output()
            .map_err(|e| format!("执行 --doctor 失败：{e}"))?;
        let combined = format!(
            "{}{}",
            String::from_utf8_lossy(&output.stdout),
            String::from_utf8_lossy(&output.stderr)
        )
        .trim()
        .to_string();
        let mut inner = state.0.lock().unwrap_or_else(|e| e.into_inner());
        push_log(&mut inner, "[doctor] 诊断结果：".to_string());
        for line in combined.lines() {
            push_log(&mut inner, line.to_string());
        }
        Ok(combined)
    }

    #[tauri::command]
    pub async fn desktop_check_update(app: AppHandle) -> Result<super::DesktopUpdateInfo, String> {
        use tauri_plugin_updater::UpdaterExt;
        let current_version = app.package_info().version.to_string();
        let updater = app.updater().map_err(|e| e.to_string())?;
        match updater.check().await.map_err(|e| e.to_string())? {
            Some(update) => Ok(super::DesktopUpdateInfo {
                available: true,
                current_version,
                version: Some(update.version),
                body: update.body,
            }),
            None => Ok(super::DesktopUpdateInfo {
                available: false,
                current_version,
                version: None,
                body: None,
            }),
        }
    }

    #[tauri::command]
    pub async fn desktop_install_update(app: AppHandle) -> Result<(), String> {
        use tauri_plugin_updater::UpdaterExt;
        let updater = app.updater().map_err(|e| e.to_string())?;
        let Some(update) = updater.check().await.map_err(|e| e.to_string())? else {
            return Ok(());
        };
        update
            .download_and_install(|_chunk, _total| {}, || {})
            .await
            .map_err(|e| e.to_string())?;
        app.restart();
    }
}

#[cfg(any(target_os = "android", target_os = "ios"))]
mod mobile_stub {
    use super::{DaemonStatus, DesktopUpdateInfo, WidgetState};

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
            auto_start: false,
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

    #[tauri::command]
    pub fn daemon_set_auto_start(_enabled: bool) -> DaemonStatus {
        daemon_status()
    }

    #[tauri::command]
    pub fn daemon_doctor(_api_url: String, _api_token: String) -> Result<String, String> {
        Err("移动端不支持本地 CLI 诊断".to_string())
    }

    #[tauri::command]
    pub fn widget_get_state() -> WidgetState {
        WidgetState {
            supported: false,
            visible: false,
            show_on_startup: false,
        }
    }

    #[tauri::command]
    pub fn widget_toggle() -> WidgetState {
        widget_get_state()
    }

    #[tauri::command]
    pub fn widget_set_startup(_enabled: bool) -> WidgetState {
        widget_get_state()
    }

    #[tauri::command]
    pub fn desktop_check_update() -> Result<DesktopUpdateInfo, String> {
        Err("移动端请通过 APK 链接更新".to_string())
    }

    #[tauri::command]
    pub fn desktop_install_update() -> Result<(), String> {
        Err("移动端请通过 APK 链接更新".to_string())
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
            .plugin(tauri_plugin_updater::Builder::new().build())
            .setup(|app| {
                let prefs = desktop_daemon::load_prefs(app.handle());
                desktop_daemon::set_widget_visible(app.handle(), prefs.widget_show_on_startup);
                desktop_daemon::setup_tray(app.handle())?;
                Ok(())
            })
            .invoke_handler(tauri::generate_handler![
                desktop_daemon::daemon_status,
                desktop_daemon::daemon_start,
                desktop_daemon::daemon_stop,
                desktop_daemon::daemon_set_auto_start,
                desktop_daemon::daemon_doctor,
                desktop_daemon::widget_get_state,
                desktop_daemon::widget_toggle,
                desktop_daemon::widget_set_startup,
                desktop_daemon::desktop_check_update,
                desktop_daemon::desktop_install_update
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
                mobile_stub::daemon_stop,
                mobile_stub::daemon_set_auto_start,
                mobile_stub::daemon_doctor,
                mobile_stub::widget_get_state,
                mobile_stub::widget_toggle,
                mobile_stub::widget_set_startup,
                mobile_stub::desktop_check_update,
                mobile_stub::desktop_install_update
            ])
            .run(tauri::generate_context!())
            .expect("error while running Daily: Project Desk");
    }
}
