# Daily: Project Desk

面向 **「人 + 多 AI 协同」** 的轻量任务与项目同步中枢。

让不同的 AI（Antigravity、Codex、Claude、网页端 AI 等）在不同设备、不同会话里，都能通过统一的云端结构化数据与标准 MCP 端口，快速同步**整个项目上下文**与**日常事务**。

## 核心特点

- **三级清晰结构**：`项目组 (Group)`（如 `Wanyou`、`Daily`）→ `项目 (Project)`（内置简报 + 已定决策表）→ `任务 (Task)`（完整 To-Do 能力）。
- **骨架外露、长文折叠**：纯中文界面，内容中英/拼音自由；主视图只展示短标题、状态、主责 AI 与一句话卡点/下一步。
- **双层日志**：**可读日志**（给人扫一眼看核心变动）+ **原始 AI 日志**（完整 Diff 与上下文，专供 AI 溯源）。
- **极简日程与工作日**：只记录确定时间点事件（会议、考试），自动识别中国法定节假日与调休，支持手动覆盖为「请假/非工作日」。
- **防轰炸提醒路由**：支持仅当前活跃设备提醒或指定主力设备提醒，一端处理全端消音，醒来不堆过期弹窗。
- **低成本、高稳定性**：Cloudflare（Pages + Workers + D1 + Durable Objects），全量同步、离线只读、直通写入；GitHub Private 仓库 Actions 构建 + Cloudflare 代理加速国内端内更新。

## 路线图

- **Phase 1**：Cloudflare 云端数据底座 + 双层日志 + 工作日历 + Project Desk MCP & REST API
- **Phase 2**：Web / PWA 主应用（项目组筛选看板 + 完整日常 To-Do + 提醒路由）
- **Phase 3**：Tauri v2 跨端客户端（Windows / macOS / Android）+ GitHub Actions 自动构建 + 国内加速端内更新
- **Phase 4（按需扩展）**：桌面小组件、飞书工具人 API、微信「AI 工具人好友」、极简 JSON 备份导出

## 文档

- [架构与需求定稿规格书](docs/architecture.md)
