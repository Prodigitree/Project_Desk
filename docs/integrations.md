# 微信与飞书协议接入指南（v0.7.0）

**Daily: Project Desk** 的 Cloudflare Workers API 已内置完整的 **飞书机器人回调**、**微信客服（AI 工具人好友）回调** 与 **微信中转直通接口**，所有密钥均通过 Cloudflare Secret 注入，严禁写入 Git 仓库。

---

## 1. 飞书机器人接入

### 方式 A：官方长连接（WebSocket，免公网域名，推荐本地/VPS 运行）
1. 在 Project Desk「设置 → 微信 / 飞书」填好 `App ID`、`App Secret`、`默认归属项目组` 并保存。
2. 构建并启动长连接桥接器（自动从私有 D1 拉取凭证，收到消息同时写入收集箱与协作讨论室，并在飞书侧回复极简回执）：
   ```powershell
   $env:PROJECT_DESK_API_TOKEN="<API_TOKEN>"
   npm run start:feishu
   ```
3. 在飞书开放平台 → **事件与回调** 选择 **「使用长连接接收事件」** 并保存，订阅 `im.message.receive_v1` 并发布应用版本。

### 方式 B：Webhook 回调（零常驻进程，适合 Cloudflare / 自定义域名）

1. 在飞书开放平台创建一个**自建应用 / 机器人**，开通权限：`im:message`、`im:message:readonly`。
2. 在「事件与回调」里填入回调地址：
   ```text
   https://desk.prodigitree.cc/webhooks/feishu
   # 或备用源站：https://project-desk-api.prodigitree.workers.dev/webhooks/feishu
   ```
   - 接口已内置 `url_verification` 握手与 `webhook_dedup` 幂等去重。
3. 订阅事件：`im.message.receive_v1`。
4. 在本地 `apps/api` 目录写入 Cloudflare Secrets：
   ```powershell
   npx wrangler secret put FEISHU_VERIFICATION_TOKEN -c wrangler.prod.toml
   # 可选：如需自动拉取 merge_forward 合并转发里的子消息内容
   npx wrangler secret put FEISHU_APP_ID -c wrangler.prod.toml
   npx wrangler secret put FEISHU_APP_SECRET -c wrangler.prod.toml
   ```

---

## 2. 微信「AI 工具人好友」接入（默认归入 `Daily` 项目组）

### 方式 A：企业微信「微信客服（WeCom KF）」（零封号风险推荐）
在个人微信里表现为独立好友/会话窗口，可直接将聊天记录**合并转发（含嵌套合并转发）**丢给它。

1. 在企业微信后台启用 **微信客服**，在「接收消息设置」填入回调地址：
   ```text
   https://desk.prodigitree.cc/webhooks/wechat/kf
   # 或备用源站：https://project-desk-api.prodigitree.workers.dev/webhooks/wechat/kf
   ```
2. 在本地 `apps/api` 目录写入 Cloudflare Secrets：
   ```powershell
   npx wrangler secret put WECHAT_KF_TOKEN -c wrangler.prod.toml
   npx wrangler secret put WECHAT_KF_ENCODING_AES_KEY -c wrangler.prod.toml
   npx wrangler secret put WECHAT_KF_CORP_ID -c wrangler.prod.toml
   npx wrangler secret put WECHAT_KF_SECRET -c wrangler.prod.toml
   ```
3. 回调收到新消息后，后端会自动：
   - 验证签名并 AES-CBC 解密；
   - 使用 D1 `sync_cursors` 增量调用 `kf/sync_msg`；
   - 递归拆解任意层级的 `merged_msg`；
   - 以 `inbox`（收集箱）任务写入 `Daily` 项目组，全文折叠在 `detail_notes`。

### 方式 B：微信中转直通接口（立即可用，免企业微信资质）
- **Endpoint**：`POST https://desk.prodigitree.cc/webhooks/wechat/relay`（备用源站 `https://project-desk-api.prodigitree.workers.dev/webhooks/wechat/relay`）
- **鉴权**：`Authorization: Bearer <API_TOKEN>`
- **请求体**（任选 `xml` / `raw_text` / `messages`）：
  ```json
  {
    "group_id": "Daily",
    "title": "客户群合并转发",
    "xml": "<recordinfo>...</recordinfo>"
  }
  ```
- 支持原生微信 `<recordinfo><datalist><dataitem>` 嵌套 XML（含 HTML 转义后的 `<recordxml>`）。
- 也可在网页端 **「设置中心 → 微信 / 飞书」** 直接点击 **「发送测试消息」** 进行端到端验证。
