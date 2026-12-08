# Stability and versioning

Shapewall follows [Semantic Versioning](https://semver.org/): breaking changes to stable surfaces happen only in a new major version.

## What stays stable within a major version

- **CLI commands and flags:** Core commands (`init`, `doctor`, `auth record`, `capture`, `serve`, `open`, `comments`, `watch`, `mcp`, `export`, `github`, `notify`, `push`).
- **Config file (`shapewall.config.json`):** Existing keys and defaults keep working; new keys are additive.
- **Agent JSON & MCP contracts:** Output shapes of `shapewall comments --json`, `shapewall events --json`, and `shapewall mcp` tools (new fields may be added; existing fields stay backwards-compatible).
- **Hosted token API:** Scoped project token (`swp_...`) endpoints for pushing captures, reading/replying to comments, and claiming work.

## Experimental / beta features

Features labeled **beta** or **experimental** may change behavior, flags, or layout in minor releases (noted in the [Changelog](https://shapewall.com/changelog)):

- **Self-hosted team server (`shapewall hosted`)** -- beta (including experimental `--funnel`, `--tailnet-sign-in`, `--tailnet-passkeys`, and `hosted claim`).
- **Page checks (`shapewall checks`)** -- experimental (`checks run|list|lighthouse|flow|accessibility`).
- **Tailnet sign-in CLI (`join`, `admin`, `login --project`)** -- experimental.
- **Claude Code & Codex plugin (`plugins/shapewall/`)** -- experimental (the underlying `shapewall mcp` server is stable).
- **Sandboxed starter agent (`shapewall agent sandbox`)** and `agent connect --endpoint` / `--project` -- experimental.
- **Buzz bridge (`shapewall buzz-bridge`, `serve --buzz-bridge`)** -- experimental.

## Internal files (not a public API)

Do not read or edit `.shapewall/.engine/` SQLite tables directly -- use the CLI, MCP tools, or `shapewall hosted backup` / `restore` instead.
