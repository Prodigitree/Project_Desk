# Daily: Project Desk 中枢架构说明（v0.13.0）

**Daily: Project Desk** 是一个面向 **「人 + 多端桌面 AI + 外部消息入口」** 的轻量中枢型项目管理与协同系统。

---

## 1. 核心数据模型（Cloudflare D1）

1. **项目组（`project_groups`）**：按业务或生活域划分（如工作组、日常组）。
2. **项目与已定决策（`projects` / `project_decisions`）**：每个项目自带简报与拍板结论，防止不同 AI 会话重复推翻已确认方案。
3. **多层树形任务（`tasks`）**：通过 `parent_id` 支持 3 层及以上展开/折叠树，外露短标题、状态、主责 AI、下一步与卡点，长文折叠在 `detail_notes`。
4. **跨 AI 共享记忆（`memories`）**：全局/项目组/项目三级共享记忆，所有 MCP 与快照自动同步。
5. **工作日历与极简日程（`calendar_overrides` / `schedule_events`）**：内置中国法定节假日与调休规则，支持手动覆盖请假/调休，只记录会议、考试等确定时间点事件。
6. **双层日志（`readable_logs` / `ai_logs`）**：人类可读摘要 + AI 原始 JSON 变更轨迹。
7. **类 Harness 协作讨论室（`collab_messages`）**：
   - `source`: `web` | `mcp` | `feishu` | `wechat` | `api`
   - `device_name`: 发言端标识（如 `Mac` / `Windows 桌面` / `飞书机器人`）
   - `dispatch_status`: `none` | `pending` | `in_progress` | `review` | `done`
   - `verdict`: 结构化评审卡片（合理性 / 可行性 / 价值增量 / 建议结论 / 建议分工）
   - `linked_task_id`: 关联的任务 ID
8. **云端用户设置（`user_settings`）**：所有偏好、别名映射与飞书凭证保存在私有 D1（受 `API_TOKEN` 鉴权保护），绝不提交到公开代码仓库。

---

## 2. 三个桌面端 AI 接入方式

| 客户端 | 推荐接入方式 | 角色标识（`PROJECT_DESK_ACTOR`） |
| :--- | :--- | :--- |
| **Antigravity** | 本地 stdio MCP (`packages/mcp-server/dist/index.js`) | `antigravity` |
| **Codex / ChatGPT** | 本地 stdio MCP 或在线远程 `/mcp` | `codex`（可绑定别名 `chatgpt`） |
| **Gemini** | 在线远程 `/mcp` 或 OpenAI 兼容评审 API | `gemini` |

> 在「设置 → AI 协作身份」中可直接一键复制以上三端的 MCP JSON 配置。

---

## 3. 多模型路由平台接入（OpenAI 兼容 API）

对于国产多模型聚合/路由平台（如兼容 `/v1/chat/completions` 的服务），统一通过标准 **HTTP API** 接入，而非绑死特定客户端插件：

- 在「设置 → AI 协作身份 → 在线评审模型」填写：
  - `API Base URL`（例如 `https://your-router.example.com/v1`）
  - `Model`（具体模型名）
  - `API Key`（仅保存在私有 D1 与本地浏览器，接口调用时内存透传、绝不落日志）
- 后续若需将特定路由平台作为独立发言者接入讨论室，只需直接调用：
  - `GET /api/v1/snapshot` 读取全局上下文
  - `POST /api/v1/collab`（`source: "api"`）回写评审或讨论结果
  - `PATCH /api/v1/collab/:id` 更新派单状态
  - `POST /api/v1/tasks` / `PATCH /api/v1/tasks/:id` 维护任务

---

## 4. 飞书与微信接入及回传规范

- **统一入库与同屏讨论**：
  - 飞书（`/webhooks/feishu`，支持 AES-256-CBC 加密回调解密）与微信（`/webhooks/wechat/kf`、`/webhooks/wechat/relay`）收到消息后，既会写入收集箱任务，也会自动同步进入 **协作讨论室** 时间线（分别带 `飞书` / `微信` 标签）。
- **回传设计原则**：
  - **详情留在 Project Desk 看**：讨论过程、嵌套记录展开、决策与评审结果全部留在主应用内查阅。
  - **外部聊天框只回极简回执**：后续接入自动回传时，微信/飞书侧仅回复短状态（例如 `已记录` / `已完成`），降低信息噪音与平台风控风险。

---

## 5. 国内加速与无外网设备更新

数据库与后端保留在 Cloudflare，前端与全部接口（`/`、`/api/*`、`/webhooks/*`、`/mcp`、`/updates/*`、`/health`）通过自定义域名 + VPS Caddy HTTPS 在前面做国内同源反向代理，并透传 `X-Forwarded-Origin` 以改写客户端更新下载地址。
