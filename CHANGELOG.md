# Changelog

All notable changes to this project are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and the project uses [Semantic Versioning](https://semver.org/).

## Unreleased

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
