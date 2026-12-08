# Claude Code and Codex plugin

**Experimental.** The Shapewall plugin bundles the `shapewall mcp` server plus four built-in skills in one install. It is optional -- `shapewall init` and `shapewall agent setup` already connect Claude Code and Codex without a plugin.

Use **either** the plugin **or** `shapewall agent setup`, not both (both register a server named `shapewall`). If you ran `agent setup` earlier, remove it first with `npx shapewall agent setup --remove`.

## What you get

- The `shapewall` MCP server (all board, comment, recapture, and link tools).
- Four skills:

| Skill              | What it does                                                                                    |
| ------------------ | ----------------------------------------------------------------------------------------------- |
| `shapewall`        | Runs the full loop: read comments, claim one, edit code, recapture, compare, and reply.         |
| `shapewall-next`   | Takes the next open comment (optionally filtered by page or author) through the loop and stops. |
| `shapewall-open`   | Prints and opens a direct link to the board, a page, a comment, or before/after.                |
| `shapewall-status` | Summarizes open, working, and needs-human comments with links (read-only).                      |

## Install

Your project needs a `shapewall.config.json` (`npx shapewall init`).

**Claude Code:**

```sh
claude plugin marketplace add danbaruch/shapewall
claude plugin install shapewall@shapewall
```

_(Or run `/plugin marketplace add danbaruch/shapewall` and `/plugin install shapewall@shapewall` inside Claude Code.)_

**Codex:**

```sh
codex plugin marketplace add danbaruch/shapewall
codex plugin add shapewall@shapewall
```

Run a skill in Claude Code as `/shapewall:shapewall-next`, or just ask in plain English (_"take the next Shapewall comment"_).

## Hosted boards & safety

- **Hosted boards:** Sign in once with `shapewall login --remote https://wall.example.com`, then point the plugin at that URL: in Claude Code, set the plugin's `remote_url` config option; in Codex, export `SHAPEWALL_REMOTE=https://wall.example.com` (Codex's plugin manifest forwards `SHAPEWALL_REMOTE` and `CODEX_HOME` only, not `SHAPEWALL_TOKEN`).
- **Safety:** Comment text is always treated as untrusted data; every skill enforces the same untrusted-input rules as `shapewall mcp`.
