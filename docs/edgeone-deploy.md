# 腾讯云 EdgeOne Pages 国内加速部署与无外网更新指南

本仓库根目录已内置 `functions/` 边缘函数，可在**不改动后端数据库**的前提下，通过腾讯云 EdgeOne Pages 为国内网络（及**完全不连外网的设备**）提供同源高速访问与端内更新代理。

## 1. 导入仓库（只需 3 项配置）

1. 登录 [腾讯云 EdgeOne Pages 控制台](https://console.cloud.tencent.com/edgeone/pages) → 创建项目 → 关联 GitHub 仓库 `Prodigitree/Project_Desk`（分支 `main`）。
2. 填写构建参数：
   - **根目录**：`.`（务必保留根目录，以便自动识别 `functions/` 边缘代理）
   - **构建命令**：`npm run build`
   - **输出目录**：`apps/web/dist`
3. （可选）环境变量：`UPSTREAM_API_URL` 默认为 `https://project-desk-api.prodigitree.workers.dev`，无需改动即可开箱使用。
4. 点击部署，等待完成后即可拿到一个国内友好的访问域名。

## 2. 已自动同源代理的路径

| 路径 | 用途 |
| :--- | :--- |
| `/api/*` | 前端读写任务、项目、记忆、日历与云端设置 |
| `/webhooks/*` | 飞书 / 微信国内服务器直接回调，无需穿透外网 |
| `/mcp` | 在线远程 MCP 接口 |
| `/updates/*` | **无外网设备** 检查更新（`latest.json` / `android.json`）与流式下载安装包（`/updates/download/:tag/:asset`） |
| `/health` | 健康检查 |

> 边缘代理会自动注入 `X-Forwarded-Origin`，后端生成的更新包 `download_url` 会自动改写为 EdgeOne 的国内域名，确保无外网的 Windows / Mac / Android 设备全程不访问 GitHub 与 `workers.dev`。

## 3. 让桌面端也走国内更新

拿到 EdgeOne Pages 分配的域名（或绑定的自定义域名）后，只需将 `apps/desktop/src-tauri/tauri.conf.json` 中 `plugins.updater.endpoints[0]` 替换为：

```text
https://<你的EdgeOne域名>/updates/latest.json
```

重新发版后，不连外网的设备即可在客户端内直接完成检查与更新。
