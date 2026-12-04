# Notifications and event log

Send Shapewall board events (new comments, replies, agent finished, needs-human, captures) to Slack, Discord, Telegram, email, or a custom webhook.

## Quick setup (environment variables)

The fastest way to notify a Slack or Discord channel needs zero config edits:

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

## Configuring channels in `shapewall.config.json`

Keep webhook URLs, bot tokens, and secrets in environment variables -- reference only the variable names in `shapewall.config.json`:

| Channel             | Required env vars                                                                  |
| ------------------- | ---------------------------------------------------------------------------------- |
| **Slack**           | `SHAPEWALL_SLACK_WEBHOOK_URL` (or `SHAPEWALL_SLACK_WEBHOOK_<NAME>_URL`)            |
| **Discord**         | `SHAPEWALL_DISCORD_WEBHOOK_URL` (or `SHAPEWALL_DISCORD_WEBHOOK_<NAME>_URL`)        |
| **Telegram**        | `SHAPEWALL_TELEGRAM_BOT_TOKEN` + `SHAPEWALL_TELEGRAM_CHAT_ID`                      |
| **Generic webhook** | `SHAPEWALL_WEBHOOK_URL` + optional `SHAPEWALL_WEBHOOK_SECRET` (HMAC-SHA256 signed) |
| **Email (Resend)**  | `RESEND_API_KEY`, `SHAPEWALL_EMAIL_FROM`, `SHAPEWALL_EMAIL_TO`                     |

## Events <a id="events"></a>

Filter which events a destination receives in `notifications`:

- `comment.created`, `comment.replied`, `comment.resolved`
- `comment.status` (`working`, `done`, `needs-human`, `branch-ready`)
- `capture.completed`

## The event log (`shapewall events`) <a id="the-event-log"></a>

Every board records events in a structured stream you can tail from scripts or chat bots:

```sh
shapewall events --json             # print recent events
shapewall events --follow --json    # stream live events as newline-delimited JSON
```
