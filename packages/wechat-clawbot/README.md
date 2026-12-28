# @project-desk/wechat-clawbot

Lightweight Tencent WeChat ClawBot (iLink HTTP long-polling) bridge for Project Desk.

- Zero listening ports (pure outbound HTTPS long-polling).
- Very low memory footprint (< 25MB RSS).
- Forwards incoming text / voice transcripts / file & image markers to `POST /webhooks/wechat/relay` with idempotency (`external_msg_id`), then sends a minimal receipt back to WeChat.

## Quick Start (Linux / VPS)

```bash
npm install
npm --workspace @project-desk/wechat-clawbot run build

# 1. One-time QR scan login (saves token to .wechat-clawbot-state.json)
node packages/wechat-clawbot/dist/index.js --login

# 2. Run foreground test
PROJECT_DESK_API_URL=https://your-domain.example \
PROJECT_DESK_API_TOKEN=your_token \
node packages/wechat-clawbot/dist/index.js
```

## Environment Variables

- `PROJECT_DESK_API_URL` — Project Desk base URL (e.g. `https://your-domain.example`)
- `PROJECT_DESK_API_TOKEN` — Bearer token matching Workers `API_TOKEN`
- `WECHAT_STATE_FILE` — Optional state file path (default: `./.wechat-clawbot-state.json`)
- `WECHAT_BOT_TOKEN` — Optional token override (defaults to token saved by `--login`)
- `WECHAT_REPLY_TEXT` — Optional receipt message (default: `✅ 已记录，详情请在 Project Desk 查看`)
