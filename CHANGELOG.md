# Changelog

All notable changes to this project are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and the project uses [Semantic Versioning](https://semver.org/).

## Unreleased

## 1.8.5 - 2026-12-17

### Added

- **Portable board bundles (`.shapewall.zip` export and import):** Export one or multiple boards from the board Views/More menu, Command Palette (`Ctrl+K`), or Console into a self-contained `.shapewall.zip` archive and share it with anyone to import onto their own Shapewall (local solo engine or hosted workspace). Preserves all pages, groups, viewports, frame heights, links, named and branching journeys, screenshots, and optional live HTML snapshots & element maps. Comments and drawings are opt-in and off by default so internal review threads never leak accidentally; sign-in sessions, tokens, local paths, and agent chats are never exported. The 3-step import flow reads bundle metadata client-side for an instant preview before upload, supports creating a new project or adding/replacing boards with Before & After history preservation, displays live byte upload progress, and validates every uploaded archive server-side against path traversal, symlinks, zip bombs, oversized entries, corrupt PNGs, and untrusted HTML.

## 1.8.4 - 2026-12-16

### Added

- **Import custom screenshots (`shapewall import <dir>`):** Public CLI contract for ingesting externally produced PNG screenshots (`<pageId>.<viewport>.png`) from Playwright, Cypress, Storybook, or mobile/desktop capture pipelines without writing into `.shapewall/` internals. Validates PNG headers and pixel bounds, rejects symlinks, auto-generates box-filtered thumbnails when `.thumb.png` is absent, imports optional sibling `.html`, `.elements.json`, and `manifest.json` metadata (auto-detecting `<dir>/captures/`), archives replaced shots into `versions/` for Before & After history, preserves untouched pages on partial or `--only` imports, works transparently with both pre-engine and solo-engine boards via `boardHome`, and supports `--push` / `--remote` to upload imported captures to a hosted board in one command.
- **Capture action ergonomics (`scrollTo` container `selector`, `mouseMove`, and `hideSelectors`):** `scrollTo` now accepts an optional `selector` to scroll inner panes and inspector containers (`{ "scrollTo": 400, "selector": ".inspector" }`); new `mouseMove` action (`{ "mouseMove": [0, 0] }`) moves the pointer without clicking to clear stray hover tooltips; and `hideSelectors` (top-level, per-board, or per-page) injects per-selector `display: none !important` CSS rules to hide cookie banners and floating widgets cleanly during capture and live HTML snapshots.

## 1.8.3 - 2026-12-15

### Fixed

- **Mobile thread reply composer clipping:** The phone thread bottom sheet now uses the same constrained flex body (`fixedBody`) as Agent chat with safe-area bottom clearance, keeping the Reply composer border and send controls fully visible above Android and iOS gesture bars when the on-screen keyboard is closed.
- **Inline Markdown emphasis in comment threads:** Comment bodies and agent replies now render `**bold**` and `*italic*` cleanly alongside inline `` `code` ``, links, and `@mentions` (leaving `snake_case` identifiers and backticked spans literal).

### Improved

- **Pinned `Fix with <agent>` action bar on hosted threads:** On both phone sheets and desktop popovers, hosted `Fix with <agent>`, `Watch it work`, and `View the fix` controls stay pinned directly beneath the thread header instead of scrolling out of view behind replies, with approval-mode guidance tucked into tooltips and the agent picker footer.
- **Live `@mentions` in hosted comment replies:** Mentioning an online connected agent in a human reply on an open comment now wakes that agent for a read-only answer right in the thread (without interrupting active work, stomping pending branch fixes, or letting agents wake each other), removing the noisy reply disclaimer when an agent is online.
- **More reading room in the mobile thread sheet:** Collapsed the phone thread sheet's stacked title and navigation bars into one unified header row and hid the premature *"Not recaptured since this comment"* banner until a comment is resolved or has a fix.

## 1.8.2 - 2026-12-14

### Fixed

- **Self-machine Tailnet probe log noise:** Unauthenticated health and metrics probes (`/api/health` and `/metrics`) routed through Tailscale Serve from the server's own host still ignore Tailnet identity headers, without logging a noisy `tailnet identity: ignored identity headers` warning every minute.
- **Clear `waitFor` guidance on signed-in accessibility/flow checks:** When `shapewall checks accessibility` or `checks flow` skips a page on a board with `auth.storageState` or `auth.loginScript` because `waitFor` is missing, the finding now explains that a `waitFor` selector is needed in `shapewall.config.json` instead of showing a generic `Configured state could not be measured` error.

### Improved

- **Clearer Capture menu & Checks empty states:** Hosted Capture menus now read *"No capture runner is connected"* instead of *"No agent is connected"* (avoiding confusion when interactive chat agents are online), the Checks panel **Issues** tab shows a neutral *"No checks have run yet"* state when `0` views are checked instead of a green checkmark, and the **Performance** summary tile tooltip explains Lighthouse and performance budgets when unchecked.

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
