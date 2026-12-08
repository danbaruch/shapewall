# Notifications and event log

Route board activity (new comments, replies, `@mentions`, agent finished, approval needed, captures) out of Shapewall to Slack, Discord, Buzz, Telegram, email (BYO SMTP or Resend), or a signed webhook.

## Hosted & team boards (Console UI)

Every update lands on the board first (updating on-board `@me` and unread badges), then routes out across **three levels** -- and you can connect **multiple platforms in parallel** (Slack + Discord + Buzz + Telegram + Email + webhooks) at every level:

- **Workspace global channels (`Workspace -> Notifications`):** Admins/owners configure Slack, Discord, Buzz, Telegram, Email (BYO SMTP or Resend), or webhooks **once** for the whole workspace. Global channels receive events from every project, and workspace bot tokens or email automatically unlock direct DMs across all projects.
- **Project channels (`Project -> Notifications`):** Add project-specific channels on top of inherited workspace channels (for example, `#design-wall` just for one app). Bot-mode Slack/Discord and Telegram channels post to the shared channel **and** deliver direct DMs to tagged teammates.
- **Personal direct DMs (`Account -> Notifications`):** Each member picks their triggers (`@mentions`, thread replies, my agent needs approval/help, my agent finished), enters as many chat IDs as they use (Slack, Discord, Telegram, Buzz), and can add **multiple personal destinations** (Buzz DM + Slack webhook + Discord webhook + signed webhook/WhatsApp bridge) that all fire together. Email notifications stay **off by default** unless toggled on.

## Agent-guided setup (CLI & opt-in MCP)

You can hand notification setup to your coding agent (Claude Code, Codex, Gemini, or any MCP/ACP client) while keeping the Console UI 100% in sync:

1. Create a project API token with the opt-in **`notify`** scope (never granted to standard board-working agent tokens so prompt-injected comments cannot alter webhooks).
2. Use the CLI (secrets stay in environment variables, never in shell history):

```sh
shapewall notify list --remote https://wall.example.com
export SLACK_WEBHOOK_URL="https://hooks.slack.com/services/..."
shapewall notify add slack --name "#design-wall" --url-env SLACK_WEBHOOK_URL --remote https://wall.example.com
shapewall notify test nc_... --remote https://wall.example.com
```

3. Or connect via MCP (`/mcp` or `shapewall mcp --remote`) with that `notify`-scoped token to unlock `list_notification_channels`, `configure_notification_channel`, `remove_notification_channel`, and `test_notification_channel`. Changes save straight to the server database and appear in the Console UI immediately.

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
shapewall notify test <channel>     # e.g. shapewall notify test slack
```

## Configuring local channels in `shapewall.config.json`

Keep webhook URLs, bot tokens, and secrets in environment variables -- reference only the variable names in `shapewall.config.json`:

| Channel             | Required env vars                                                                                                                                       |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Slack**           | `SHAPEWALL_SLACK_WEBHOOK_URL` (or `SHAPEWALL_SLACK_WEBHOOK_<NAME>_URL`)                                                                                 |
| **Discord**         | `SHAPEWALL_DISCORD_WEBHOOK_URL` (or `SHAPEWALL_DISCORD_WEBHOOK_<NAME>_URL`)                                                                             |
| **Telegram**        | `SHAPEWALL_TELEGRAM_BOT_TOKEN` + `SHAPEWALL_TELEGRAM_CHAT_ID`                                                                                           |
| **Generic webhook** | `SHAPEWALL_WEBHOOK_URL` + `SHAPEWALL_WEBHOOK_SECRET` (required on local boards; `X-Shapewall-Signature` locally, `X-Shapewall-Signature-256` on hosted) |
| **Email (Resend)**  | `RESEND_API_KEY`, `SHAPEWALL_EMAIL_FROM`, `SHAPEWALL_EMAIL_TO`                                                                                          |

## Events <a id="events"></a>

Filter which events a destination receives:

- `comment.created`, `comment.replied`, `comment.mentioned`, `comment.resolved`, `comment.reopened`
- `comment.agent_status_changed` (`working`, `done`, `needs-human`, `branch-ready`)
- `agent.approval_needed` (hosted/team only: agent waiting for command approval)
- `push.committed` (hosted/team only)

## The event log (`shapewall events`) <a id="the-event-log"></a>

Every local board records events in a structured stream you can tail from scripts or chat bots:

```sh
shapewall events --json             # print recent events
shapewall events --follow --json    # stream live events as newline-delimited JSON
```
