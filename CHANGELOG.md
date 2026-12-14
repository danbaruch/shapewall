# Changelog

All notable changes to this project are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and the project uses [Semantic Versioning](https://semver.org/).

## Unreleased

## 1.8.1 - 2026-12-13

Shapewall 1.8.1 is the clean baseline release bringing the whole-application board, connected multi-agent workflows, MCP & CLI tooling, and self-hosted team server together in one engine. See [stability and compatibility](docs/stability.md) for what is covered by the public contract.

### Core & Board

- **Whole-application wall:** Capture every screen of your app at desktop, tablet, and phone widths on one zoomable canvas, with live sanitized HTML inspection up close, element tagging, keyboard shortcuts (`?`), expanded desktop page action bars, and static/whiteboard exports.
- **Journeys & live links:** Automatically map links between screens and step through named or branching journeys screen by screen (including signed-in storage states). Create, update, and delete journeys directly from the board, Agent Chat, or MCP (`save_journey` / `delete_journey`).
- **Pinned comments & visual proof:** Pin comments directly to elements, draw annotations, attach images, mention teammates or agents, filter/bulk-manage threads (`Select` bulk bar + per-row context menu), and inspect Before & After comparisons and pixel-diff capture history right on every thread.
- **Recapture & Page Checks from the board:** Trigger captures for all pages, a group, ticked pages, or pages with open comments from the board or MCP (`recapture_pages`), and read or run built-in Performance, Accessibility, and SEO checks (`get_checks`, `run_checks`, and the board Checks panel) alongside CI pull request comparisons.

### Connected Agents (Three Ways to Work)

- **Fix from a pin:** Tag an agent (`@agent` or `@handle`) or select **Fix with `<agent>`** on any pinned comment. Connected agents edit on an isolated git branch in a worktree outside your main checkout, stream progress in the Agent panel, pause for per-file diff approval, recapture, and report back on the thread.
- **Chat on the board:** Open the resizable Agent panel for private or shared board chats powered by Claude Code, Codex, Antigravity, goose, or Gemini CLI via `shapewall agent connect` (or an OpenAI-compatible `--endpoint`), with auto-growing input, smooth word-level fade-in streaming, `@handle` agent switching, and a composer permission picker (**Read only**, **Ask first**, **Auto**) bounded by your machine's policy.
- **Work from your terminal or editor:** Run `shapewall watch` to pick up tagged or explicitly sent comments (`--all` opts into untagged comments), or connect from any coding agent over MCP (`shapewall mcp` / `shapewall mcp --remote`) and the CLI.

### Solo Engine, Team Server & Operations

- **Unified solo engine & updates:** `shapewall serve` runs the SQLite-backed engine locally with automatic board capture adoption, console settings, project guardrails, `shapewall update` self-upgrades, quiet CLI update hints, agent-to-server drift warnings, and a bottom-left **Update available** indicator (opt out with `SHAPEWALL_UPDATE_CHECK=off`).
- **Team mode & self-hosted server:** Share a board over Tailscale (`shapewall serve --team`) or run `shapewall hosted` with passkey or tailnet sign-in, roles, share links, live viewer presence, GitHub issues/PRs, workspace & project notifications (Slack, Discord, Telegram, Buzz, webhooks), and audit logging.
- **Self-hosted observability:** Structured JSON logs (`--log-format json` / `SHAPEWALL_LOG_FORMAT=json`), zero-dependency opt-in Prometheus `/metrics` (`--metrics` / `SHAPEWALL_METRICS=1`, token-gated or loopback-only), and opt-in scrubbed Sentry/GlitchTip error reporting (`SHAPEWALL_ERROR_DSN`).
