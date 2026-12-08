# Buzz integration

Connect Shapewall to Buzz in two ways:

1. **Notifications (recommended):** Add a **Buzz** channel under **Project -> Notifications** for shared channel updates, or add a personal **Buzz DM** endpoint under **Account -> Notifications** for `@mentions`, replies, and agent approvals. Payloads are signed with `X-Shapewall-Signature-256` and optional `Authorization: Bearer <secret>`. See [Notifications](notifications.md).
2. **Legacy manual bridge (experimental):** `shapewall buzz-bridge --bridge-config ./buzz-bridge.json` runs a local signed request gateway for dispatching manual prompts from a local board (credentials via `SHAPEWALL_BUZZ_SIGNER_CLAUDE` and `SHAPEWALL_BUZZ_SIGNER_CODEX`).

## Shapewall tools for Buzz agents <a id="shapewall-tools-for-buzz-agents"></a>

Give Buzz-hosted agents (Claude Code or Codex) direct access to the board using either the plugin or `agent setup` (choose one per agent, not both):

- **Claude Code:** `claude plugin install shapewall@shapewall` or `shapewall agent setup --claude --scope user`
- **Codex:** `codex plugin add shapewall@shapewall` or `shapewall agent setup --codex`

For a hosted Shapewall server, run `shapewall login --remote <URL>` once, then run `shapewall agent setup --remote <URL>` to register `shapewall mcp --remote <URL>` (or set `SHAPEWALL_REMOTE` + `SHAPEWALL_TOKEN` when invoking `shapewall mcp --remote <URL>` directly).
