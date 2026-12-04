# The Buzz bridge

**Experimental.** `shapewall buzz-bridge` connects a Shapewall board to a Buzz chat channel so teammates and Buzz-hosted coding agents see new comments and replies in chat.

## Run the bridge

```sh
shapewall buzz-bridge --bridge-config ./buzz-bridge.json
```

Pass channel credentials and signing secrets through environment variables (`SHAPEWALL_BUZZ_*`, `SHAPEWALL_BUZZ_SIGNER_CLAUDE`, `SHAPEWALL_BUZZ_SIGNER_CODEX`) -- never store secrets in the JSON config file.

## Shapewall tools for Buzz agents <a id="shapewall-tools-for-buzz-agents"></a>

Give Buzz-hosted agents (Claude Code or Codex) direct access to the board using either the plugin or `agent setup` (choose one per agent, not both):

- **Claude Code:** `claude plugin install shapewall@shapewall` or `shapewall agent setup --claude --scope user`
- **Codex:** `codex plugin add shapewall@shapewall` or `shapewall agent setup --codex`

For a hosted Shapewall server, run `shapewall login --remote <URL>` once (or set `SHAPEWALL_REMOTE` + `SHAPEWALL_TOKEN`) and register `shapewall mcp --remote <URL>` (`shapewall agent setup --remote <URL>` does both).
