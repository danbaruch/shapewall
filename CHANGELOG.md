# Changelog

All notable changes to this project are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and the project uses [Semantic Versioning](https://semver.org/).

## Unreleased

## 1.8.0 - 2026-12-13

### Added

- **Chat composer permission picker (`Read only`, `Ask first`, `Auto`):** Added a compact shield control right in the Agent Chat composer footer (warm amber when `Auto` is active, synced with local ACP agent modes and bounded honestly by the connected machine's ceiling on hosted boards, with disabled reasons and a quick **Agent settings** link). Hosted chat turns pass `permissionMode` to the connected agent so you can drop down to **Read only** or **Ask first** per turn without leaving the board.
- **Self-hosted observability (`--log-format json` & opt-in Prometheus `/metrics`):** Added `--log-format json` (`SHAPEWALL_LOG_FORMAT=json`) for newline-delimited JSON logs (`ts`, `level`, `msg`) on `shapewall hosted`, plus a zero-dependency opt-in Prometheus `/metrics` endpoint (`--metrics` / `SHAPEWALL_METRICS=1`, gated by `Authorization: Bearer $SHAPEWALL_METRICS_TOKEN` or direct loopback without proxy headers) exposing uptime, HTTP request/5xx counts and latency, connected agents, active/stored/failed turns and duration, workspace/project totals, and SQLite/storage bytes. Documented in `docs/monitoring.md`.

### Improved

- **Auto-growing chat composer & comment replies:** Replaced the fixed 2-line chat textarea with smooth auto-grow up to 12 lines on desktop (6 on phone) before scrolling, bumped comment reply auto-grow to 2--8 lines, and raised the maximum right-panel drag width to `640px`.
- **Smooth fade-in streaming replies:** Replaced the character-by-character typewriter throttle and blinking block cursor with natural chunk streaming and smooth line/block fade-in animations (honoring `prefers-reduced-motion`).
- **Ephemeral Claude handshake probes:** Startup `acpHandshake` probes for Claude Code now pass `persistSession: false` so health checks do not add empty sessions to Claude's session history.
- **Website & documentation polish:** Folded **Buzz** into **Integrations** (removing the separate experimental bridges section), refreshed `docs/journeys.md`, `docs/page-checks.md`, `docs/agents.md`, `website/src/docs/cli.md`, and `README.md` for `1.7.0`--`1.8.0`, elevated the two-license breakdown with direct GitHub links on `/open-source`, linked **Dan Baruch** to `danbaruch.com` in plain text in the site footer, and removed the navbar `Beta` pill.

### Fixed

- **Hosted chat preamble contradicting attached board MCP tools:** Updated `remotePreamble()` in `src/agent/context.js` so hosted chat agents are explicitly told they can use attached `shapewall` MCP tools (`save_journey`, `delete_journey`, `run_checks`, `recapture_pages`, etc.) and `<shapewall-capabilities>` sandboxed commands instead of being told every acting tool is refused automatically.

## 1.7.0 - 2026-12-13

### Added

- **AI-authored journeys (UI Chat + MCP + hosted boards):** Workspace members and agents can now create, update, and delete board journeys on hosted boards too (persisted across pushes alongside config journeys). Added **`save_journey`** and **`delete_journey`** MCP tools across local MCP, remote MCP (`shapewall mcp --remote`), and connected UI chat agents so you can ask an agent to inspect pages and links and map out user journeys automatically.
- **Hosted & MCP page checks (`run_checks` + UI runner):** Added the **`run_checks`** MCP tool (`pageIds?`, `seo?`, `limit?`) and opt-in **`includeChecks` / `seo`** flags on **`recapture_pages`** (fast visual capture remains the default). Extended hosted recapture jobs and the **Checks** panel's **Run checks** button so connected runners can run checks (and **Run checks after** + **Include SEO** in the top-nav Capture menu) directly from hosted boards.
- **Comments panel context menu & bulk actions:** Added a per-row action menu (`...` and right-click: **Resolve/Reopen**, **Send to chat**, **Copy link**, **Delete**) and a **Select** bulk-action bar (**Resolve**, **Reopen**, **Send to chat**, **Delete**) right in the Comments drawer.
- **Sidebar version footer & bottom-left Update CTA:** Added a quiet bottom-left footer (`Shapewall v1.7.0 · Created by Dan Baruch`) and a visible bottom-left **Update available** button whenever a newer release is out (clicking opens **About & Updates**).

### Fixed

- **Workspace-wide notification test button (`HTTP 500`):** Fixed a tenant-scoped `workspaces` query (`WHERE workspace_id = :ws`) in `testWorkspaceChannel` so testing workspace-wide notification channels succeeds instead of returning `500`.

### Improved

- **Centered Console layout on ultrawide screens:** Re-centered the unified `100rem` Console column (`mx-auto max-w-[100rem]`) so ultrawide monitors stay balanced instead of pinning pages hard-left.
- **API tokens table spacing:** Rebalanced token row columns and padding so token names, prefixes, agent badges, and scope chips have room without crowding against empty metadata columns.
- **Board Agents drawer links:** Clicking an agent's name or description in the board Agents drawer no longer navigates away to Agent Settings; use the dedicated Settings button beside **Chat** instead.
- **Larger desktop board tool dock:** Scaled the floating bottom tool dock on desktop up to `50px` tall (`40px` hit targets, `19px` icons, `rounded-xl`) so primary canvas tools stand out clearly.
- **Expanded page action bar on desktop:** Clicking a page to focus it on laptop and desktop screens now opens its action bar (**Comment**, **Checks**, **Capture**, **Open**) directly instead of collapsing behind a `...` button when zoomed in.

## 1.6.2 - 2026-12-13

### Added

- **`shapewall update` CLI command:** Checks npm for a newer release and upgrades global or project npm installations directly (respecting custom npm prefixes, `pnpm`, and `yarn`), or prints exact upgrade steps for git checkouts, `npx`, and containers. Supports `--check`, `--dry-run`, and `--json`.
- **Quiet CLI update hint:** Long-running terminal commands (`serve`, `watch`, `hosted`, `agent connect`) print a one-line stderr hint from a 24-hour local cache when a newer release is published (suppressed in CI, `--json`, `mcp`, and when `SHAPEWALL_UPDATE_CHECK=off`).
- **Agent-to-server version drift warning:** When a connected agent (`shapewall agent connect`) runs an older Shapewall CLI than its hosted server, both the agent's terminal log and its Manage screen in the Console highlight the update (`Update CLI`).

### Improved

- **Install-aware update instructions:** The **About & Updates** dialog distinguishes global npm installs, `npx`, and project `devDependencies` so the suggested command matches how Shapewall is actually installed.

## 1.6.1 - 2026-12-13

### Fixed

- **Antigravity (`agy acp`) branch edits & diff approvals:** Accept Antigravity's `edit_file` (`Path`, `Target`, `Replacement`), `write_file` (`Path`, `Content`), and ACP `locations` / snippet `diff` blocks in remote edit approval so **Fix with Antigravity** presents the full diff approval card instead of refusing the tool call.
- **Unauthenticated CLI detection at connect:** Auto-selection in `shapewall serve` and `shapewall agent connect` now prefers an authenticated CLI when multiple agents are installed, and logs a clear startup warning when Claude Code or Codex is not logged in.

### Changed

- **`shapewall watch` only picks up tagged or explicitly sent comments by default (`--all` opts in):** Background watchers now ignore untagged open comments unless they mention `@agent` (or that agent's `@handle`) or were explicitly sent via **Send to `<agent>`** / **Let any agent take it**, while Agent Chat and MCP keep full read access to normal board comments. Pass `--all` to `shapewall watch` to pick up untagged comments.
- **Multi-agent `@mention` routing in shared threads & comments:** Mentioning another connected agent by its own `@handle` (e.g. `@codex`, `@antigravity`, `@claude`) inside a shared Board chat, comment thread, or new hosted comment routes the work directly to that agent without switching the header picker first (keeping audience checks and the agent loop breaker enforced).
- **Private chat allowance raised to 500 with auto-prune:** Raised the per-member private chat limit from 50 to 500 per board (matching local boards) and automatically prunes the oldest archived private chat when full instead of blocking with an error.
- **Explicit Fix works with `onlyMentions` on:** Clicking **Fix with `<agent>`** or addressing a comment to a specific agent now works even when **Only `@agent` mentions** is enabled for watchers, so background watchers stay quiet on untagged comments without blocking manual Fix clicks.
- **Cleaner solo & phone copy:** Agents you connected yourself now read *"Edits on a branch, each approved by you here"*, and narrow phone viewports show touch-friendly onboarding copy without desktop keyboard shortcuts.

## 1.6.0 - 2026-12-12

Shapewall 1.6.0 brings the full solo engine, multi-agent connection, board review workflow, and self-hosted team server together as one clean release. See [stability and compatibility](docs/stability.md) for what is covered by the public contract.

### Core & Board

- **Whole-application wall:** Capture every screen of your app at desktop, tablet, and phone widths on one zoomable canvas, with live sanitized HTML inspection up close, element tagging, keyboard shortcuts (`?`), and static/whiteboard exports.
- **Journeys & live links:** Automatically map links between screens and step through named journeys screen by screen, including signed-in storage states.
- **Pinned comments & visual proof:** Pin comments directly to elements, draw annotations, attach images, mention teammates or agents, and inspect Before & After comparisons and pixel-diff capture history right on every thread.
- **Recapture & Checks from the board:** Trigger captures for all pages, a group, ticked pages, or pages with open comments straight from the board, and run built-in Performance, Accessibility, and SEO checks alongside CI pull request comparisons.

### Connected Agents (Three Ways to Work)

- **Fix from a pin:** Tag or select **Fix with <agent>** on any pinned comment. Connected agents edit on an isolated git branch in a worktree outside your main checkout, stream progress in the Agent panel, pause for per-file diff approval, recapture, and report back on the thread.
- **Chat on the board:** Open the Agent panel for private or shared board chats powered by Claude Code, Codex, Antigravity, goose, or Gemini CLI via `shapewall agent connect` (or an OpenAI-compatible `--endpoint`).
- **Work from your terminal or editor:** Run `shapewall watch` to pick up tagged comments automatically, or connect directly from any coding agent over MCP (`shapewall mcp`) and the CLI.

### Solo Engine & Team Server

- **Unified solo engine:** `shapewall serve` runs the single SQLite-backed engine locally with automatic board capture adoption, console settings, project guardrails, and an update-available indicator (opt out with `SHAPEWALL_UPDATE_CHECK=off`).
- **Team mode & self-hosted server:** Share a board over Tailscale (`shapewall share --team`) or run a self-hosted team server with passkey sign-in, roles, share links, live viewer presence, GitHub issues/PRs, notifications, and audit logging.

### Removed

- **Legacy 1.x server and migration shims:** Removed the deprecated flat-file server (`--engine legacy` / `SHAPEWALL_ENGINE=legacy`), `shapewall migrate`, `shapewall devices`, and old 0.x/1.x deprecation shims so every command runs on one engine.
