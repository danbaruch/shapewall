# Notifications and event log

Route board activity (new comments, replies, `@mentions`, agent finished, approval needed, captures) out of Shapewall to Slack, Discord, Buzz, Telegram, email (BYO SMTP or Resend), or a signed webhook.

## Hosted & team boards (Console UI)

Every update lands on the board first (updating on-board `@me` and unread badges), then routes out through two levels:

- **Project channel (shared):** Open **Project -> Notifications** (admins/owners) to add Slack, Discord, Buzz, Telegram, Email (BYO SMTP or Resend), or signed webhooks, choose which events fire, and test delivery.
  - **Slack & Discord Bot mode:** Use a bot token + channel ID to post to a shared channel **and** enable direct DMs when a teammate is `@mentioned` or their agent needs approval.
  - **Email (BYO SMTP or Resend):** Configure your own SMTP server (`587` STARTTLS or `465` implicit TLS) or a Resend API key. Secrets are encrypted at rest in SQLite and never returned by the API.
- **Personal routing (DMs & email):** Each member opens **Account -> Notifications** to pick what reaches them (`@mentions`, thread replies, my agent needs approval/help, my agent finished), add their Slack/Discord/Telegram/Buzz IDs (used for both channel `@pings` and direct DMs), toggle email, or attach a personal Buzz/webhook DM endpoint.

## Local / solo boards (environment variables)

The fastest way to notify a Slack or Discord channel from a local `shapewall serve` needs zero config edits:

```sh
export SHAPEWALL_SLACK_WEBHOOK_URL="https://hooks.slack.com/services/..."
export SHAPEWALL_DISCORD_WEBHOOK_URL="https://discord.com/api/webhooks/..."
export SHAPEWALL_BOARD_URL="https://wall.example.com"
```

Test and inspect active destinations anytime:

```sh
shapewall notify list
shapewall notify test
```

## Configuring local channels in `shapewall.config.json`

Keep webhook URLs, bot tokens, and secrets in environment variables -- reference only the variable names in `shapewall.config.json`:

| Channel             | Required env vars                                                                  |
| ------------------- | ---------------------------------------------------------------------------------- |
| **Slack**           | `SHAPEWALL_SLACK_WEBHOOK_URL` (or `SHAPEWALL_SLACK_WEBHOOK_<NAME>_URL`)            |
| **Discord**         | `SHAPEWALL_DISCORD_WEBHOOK_URL` (or `SHAPEWALL_DISCORD_WEBHOOK_<NAME>_URL`)        |
| **Telegram**        | `SHAPEWALL_TELEGRAM_BOT_TOKEN` + `SHAPEWALL_TELEGRAM_CHAT_ID`                      |
| **Generic webhook** | `SHAPEWALL_WEBHOOK_URL` + optional `SHAPEWALL_WEBHOOK_SECRET` (HMAC-SHA256 signed) |
| **Email (Resend)**  | `RESEND_API_KEY`, `SHAPEWALL_EMAIL_FROM`, `SHAPEWALL_EMAIL_TO`                     |

## Events <a id="events"></a>

Filter which events a destination receives:

- `comment.created`, `comment.replied`, `comment.mentioned`, `comment.resolved`, `comment.reopened`
- `comment.agent_status_changed` (`working`, `done`, `needs-human`, `branch-ready`)
- `agent.approval_needed` (hosted/team: agent waiting for command approval)
- `push.committed` / `capture.completed`

## The event log (`shapewall events`) <a id="the-event-log"></a>

Every local board records events in a structured stream you can tail from scripts or chat bots:

```sh
shapewall events --json             # print recent events
shapewall events --follow --json    # stream live events as newline-delimited JSON
```
