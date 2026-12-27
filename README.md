# Daily: Project Desk

面向 **「人 + 多 AI 协同」** 的轻量任务与项目同步中枢。

让不同的 AI（Antigravity、Codex、Claude、网页端 AI 等）在不同设备、不同会话里，都能通过统一的云端结构化数据与标准 MCP 端口，快速同步**整个项目上下文**与**日常事务**。

## 目录结构（Phase 1 已落地）

```text
.
├── apps/
│   └── api/                # Cloudflare Workers + D1 + Hono REST API
│       ├── migrations/     # 0001_init.sql（三级模型 + 双层日志 + 日程/提醒）
│       └── src/            # 路由、D1 工具与集成测试
├── packages/
│   ├── shared/             # @project-desk/shared（Zod Schema + 中国工作日/调休引擎）
│   └── mcp-server/         # @project-desk/mcp-server（标准 stdio MCP Server）
└── docs/
    └── architecture.md     # v4 架构与需求定稿规格书
```

## 快速开始（本地开发与验证）

```powershell
# 1. 安装依赖
npm install

# 2. 构建 shared 与 mcp-server
npm run build

# 3. 类型检查与测试（无需 Wrangler 登录，API 测试内置内存 SQLite）
npm run typecheck
npm test

# 4. 本地初始化 D1 并启动 API（默认 http://127.0.0.1:8787）
npm --workspace @project-desk/api run db:migrate:local
npm run dev:api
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
        "PROJECT_DESK_ACTOR": "gemini"
      }
    }
  }
}
```

> 部署到 Cloudflare 后，把 `PROJECT_DESK_API_URL` 换成你的 Workers 地址，并填入 `API_TOKEN`。

## 部署到 Cloudflare Workers + D1

```powershell
cd apps/api
npx wrangler login
npx wrangler d1 create project-desk-db
# 把返回的 database_id 填回 apps/api/wrangler.toml
npx wrangler d1 migrations apply project-desk-db --remote
# 配置生产密钥，并把 wrangler.toml 中 DEV_ALLOW_NO_AUTH 改为 "false"
npx wrangler secret put API_TOKEN
npx wrangler deploy
```

## 路线图

- [x] **Phase 1**：Cloudflare 云端数据底座 + 双层日志 + 工作日历（含手动请假覆盖）+ Project Desk MCP & REST API
- [ ] **Phase 2**：Web / PWA 主应用（项目组筛选看板 + 完整日常 To-Do + 提醒路由）
- [ ] **Phase 3**：Tauri v2 跨端客户端（Windows / macOS / Android）+ GitHub Actions 自动构建 + 国内加速端内更新
- [ ] **Phase 4（按需扩展）**：桌面小组件、飞书工具人 API、微信「AI 工具人好友」、极简 JSON 备份导出

## 文档

- [架构与需求定稿规格书](docs/architecture.md)
