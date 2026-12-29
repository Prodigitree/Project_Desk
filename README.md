# Daily: Project Desk (v0.25.22)

面向 **「人 + 多 AI 协同」** 的轻量任务与项目同步中枢。

让不同的 AI（Antigravity、Codex、Claude、网页端 AI 等）在不同设备、不同会话里，都能通过统一的云端结构化数据与标准 MCP 端口，快速同步**整个项目上下文**与**日常事务**。

## 目录结构（Phase 1–3 已落地）

```text
.
├── .github/workflows/      # CI 校验 & Win/Mac/Android 自动构建发布流水线
├── apps/
│   ├── api/                # Cloudflare Workers + D1 + R2 + Hono REST API + 国内更新加速代理
│   │   ├── migrations/     # 数据库迁移脚本（三级模型 + 双层日志 + 记忆 + 协作消息 + 日程/提醒）
│   │   └── src/            # 业务路由、在线远程 MCP (/mcp)、/updates 代理与集成测试
│   ├── web/                # Web / PWA 主应用（React + Vite + Tailwind CSS，纯中文）
│   └── desktop/            # Tauri v2 跨端客户端（Windows / Android；macOS 可按需启用）
├── packages/
│   ├── shared/             # @project-desk/shared（Zod Schema + 中国工作日/节假日引擎 + 嵌套聊天解析）
│   ├── mcp-server/         # @project-desk/mcp-server（标准 stdio MCP Server）
│   ├── feishu-bridge/      # @project-desk/feishu-bridge（飞书长连接/事件桥接）
│   ├── wechat-clawbot/     # @project-desk/wechat-clawbot（微信 ClawBot iLink 轻量桥接）
│   └── local-daemon/       # @project-desk/local-daemon（本地 CLI 自动监听与流式回写）
├── docs/
│   ├── architecture.md     # v4 架构与需求定稿规格书
│   ├── hub-architecture.md # 中枢架构说明
│   └── integrations.md     # 微信与飞书协议接入指南
└── CHANGELOG.md            # 版本更新记录
```

## 快速开始（本地开发与验证）

```powershell
# 1. 安装依赖
npm install

# 2. 构建 shared / mcp-server / web
npm run build

# 3. 全仓库类型检查与测试
npm run typecheck
npm test

# 4. 本地初始化 D1 并启动 API（默认 http://127.0.0.1:8787）
npm --workspace @project-desk/api run db:migrate:local
npm run dev:api

# 5. 另开终端启动 Web / PWA 前端（默认 http://127.0.0.1:5173，自动代理 /api）
npm run dev:web
```

## 接入 MCP Server（Antigravity / Codex / Claude 等）

构建完成后（`npm run build`），在任意支持 stdio MCP 的客户端里添加：

```json
{
  "mcpServers": {
    "project-desk": {
      "command": "node",
      "args": ["D:/AI_Daily/06 Project Desk/packages/mcp-server/dist/index.js"],
      "env": {
        "PROJECT_DESK_API_URL": "http://127.0.0.1:8787",
        "PROJECT_DESK_API_TOKEN": "",
        "PROJECT_DESK_ACTOR": "antigravity"
      }
    }
  }
}
```

> `PROJECT_DESK_ACTOR` 建议按实际调用端区分填写（例如 `antigravity`、`gemini`、`codex`、`claude`），避免混淆不同端的操作记录。

### 在线远程 MCP（供云端 Agent / 微信 / 飞书等 24/7 接入）

- **Endpoint**：`POST https://desk.prodigitree.cc/mcp`（备用源站 `https://project-desk-api.prodigitree.workers.dev/mcp`）
- **鉴权**：支持 `Authorization: Bearer <API_TOKEN>` 或 URL 参数 `?token=<API_TOKEN>`
- **协议**：Streamable HTTP JSON-RPC 2.0（支持 `initialize`、`tools/list`、`tools/call`、`notifications/*`）
- **内置工具（24 项）**：全局快照（含共享记忆）、任务树与日程事件读写、跨 AI 共享记忆读写、协作讨论室消息读写（`desk_post_collab` 支持 `reply_to_id`）、微信/飞书嵌套聊天记录入库、工作日历与手动覆盖、双层日志查询等。

## 部署到 Cloudflare（Workers + D1 + Pages）

```powershell
# 后端 API（同时提供 /updates/latest.json、/updates/android.json、/updates/download/:tag/:asset 国内加速代理）
cd apps/api
npx wrangler login
npx wrangler d1 create project-desk-db
# 把返回的 database_id 填回 apps/api/wrangler.toml
npx wrangler d1 migrations apply project-desk-db --remote
# 配置生产密钥，并把 wrangler.toml 中 DEV_ALLOW_NO_AUTH 改为 "false"
npx wrangler secret put API_TOKEN
npx wrangler deploy

# 前端 Web / PWA（先在根目录运行 npm run build）
cd ../../apps/web
npx wrangler pages deploy dist --project-name=project-desk-web
```

## 多平台自动发布与端内更新

本仓库为 **单公开仓（Public）**，推送形如 `v0.25.22` 的 Git Tag 后，`.github/workflows/release.yml` 会自动通过 GitHub Actions 云端编译：
- Windows 安装包（`.exe` / `.msi`，透明底暖金星芒图标）
- Android `.apk`（当前使用 `--debug` 自动签名，可直接安装到手机）
- macOS 构建已就绪（当前流水线暂跳过，按需启用）

所有更新包均可通过 Cloudflare Workers 代理接口（`/updates/latest.json`、`/updates/android.json`、`/updates/download/:tag/:asset`）在国内网络加速分发。

## 路线图

- [x] **Phase 1 (v0.1.0)**：Cloudflare 云端数据底座 + 双层日志 + 工作日历（含手动请假覆盖）+ Project Desk MCP & REST API
- [x] **Phase 2 (v0.2.0)**：Web / PWA 主应用（项目组筛选看板 + 日常 To-Do + 项目简报/决策与一键复制 AI 快照 + 14 天工作日覆盖 + 双层日志 + 防轰炸提醒路由 + 离线只读缓存）
- [x] **Phase 3 (v0.3.0)**：单公开仓切换 + Cloudflare 国内更新加速代理 + 应用内检查更新 + Tauri v2 跨端客户端骨架 + GitHub Actions CI & 发布流水线
- [x] **Phase 4 (v0.4.0–v0.10.0)**：桌面小组件 v1、多层树形多维任务表、跨 AI 共享记忆、在线/本地双 MCP（含 `@多AI` 协作讨论室）、微信/飞书协议接入、设置中心、项目编辑与日程提醒及全量备份导出
- [x] **Phase 5 (v0.11.0–v0.20.1)**：控制塔视图、多模型价格/额度探针、Devin 协同闭环、微信 ClawBot 轻量桥接、Cloudflare R2 零超额媒体存储（8 GB 硬上限）、本地 CLI 自动监听与流式进度条
- [x] **Phase 6 (v0.21.0–v0.25.22)**：路由池与思考深度架构、项目群分 Tab 与可视化共享记忆、连续滚动日历与法定节假日同步、全屏协作讨论室与连接体检、对齐任务表三种完整层级视图、暖金星芒全端图标体系与 Win/Android 打包修复

## 文档

- [更新日志（CHANGELOG.md）](CHANGELOG.md)
- [架构与需求定稿规格书](docs/architecture.md)
- [中枢架构说明（v0.13.0）](docs/hub-architecture.md)
- [微信与飞书协议接入指南（v0.7.0）](docs/integrations.md)
