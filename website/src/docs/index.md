Shapewall puts every screen of your app on one zoomable wall, on desktop and phone, with the flows between them. You point at
anything and tell your coding agent what to build; the comment is the instruction, and the wall shows you the result in place. These
docs cover installing it, configuring your screens, steering your agents and running it for a team.

![The Shapewall wall with all 146 screens of a demo app, grouped into sections, with instruction pins](/images/board-overview.webp)

## How it works

1. **Capture.** Playwright opens each page in your config at every viewport (by default 1440 x 2200 desktop and 390 x 1800 phone; add a tablet or your own). It
   writes a screenshot, a thumbnail and a live HTML snapshot with every script removed.
2. **The wall.** `shapewall serve` starts the board on your machine, yours alone until you invite people: a canvas with your pages grouped into sections. Zoomed
   out you see thumbnails of everything; zoomed in, a tile turns into the captured page itself. It pans and zooms like a design
   tool: wheel or trackpad to pan, a pinch or Ctrl/Cmd+wheel to zoom at the cursor.
3. **Comments.** Click a page and press **Comment** on its bar (or pick **Comment** in the tools at the bottom of the board), click an element, and type or dictate what should change. On live HTML the comment is anchored to the element
   (a selector plus its text), so it follows that element through the next capture.
4. **The agent loop.** `shapewall comments --open --json`, `shapewall watch` or the MCP server give any coding agent precise,
   structured work. It changes the code, recaptures the pages it touched, replies, and you check before and after on the wall.

## What you need

- Node.js 22.19 or newer, on Linux, macOS or Windows. Linux is the primary tested platform.
- Chromium for captures: Playwright's own (one install command) or a Chrome you already have.
- A running app to point it at: a local dev server, a preview deploy, staging or production.

## Where to go next

### Start here

- [Getting started](/docs/getting-started): install, write a config, capture and open the board.
- [Config reference](/docs/config): every key in `shapewall.config.json`, and the [CLI reference](/docs/cli): every command and flag.
- [Journeys and links](/docs/journeys) and [before, after and staging](/docs/compare): flows through your pages and comparing versions.
- [Page checks](/docs/page-checks): reliability, SEO, social images and report comparisons, with
  [Lighthouse audits](/docs/performance) and [interaction flows and accessibility](/docs/interaction-audits).

### Steer your agents

- [The agent workflow](/docs/agent-workflow): hand comments to Claude Code, Codex or any MCP agent, with
  [images and drawings on a comment](/docs/agent-workflow#images-and-drawings-on-comments) (how to add them:
  [Getting started](/docs/getting-started#images-and-drawings)).
- [Your agent finds the board](/docs/agent-workflow#your-agent-finds-the-board): the `AGENTS.md` section `shapewall init` writes,
  `shapewall agent setup`, and the [Claude Code and Codex plugin](/docs/plugins) (experimental).
- [Links to the board](/docs/agent-workflow#links-to-the-board): `shapewall open`, MCP `board_link`, and
  [follow an agent](/docs/agent-workflow#follow-an-agent) while it works.
- [Chat with an agent](/docs/chat): connect an agent CLI or model, let it [work on a branch](/docs/chat#work-on-a-branch),
  [fix several comments at once](/docs/chat#fix-several-comments-at-once), and answer
  [when someone asks it](/docs/chat#when-an-agent-answers) in shared threads.
- [What an agent can do](/docs/agent-capabilities): named commands, sandboxed shell and throwaway browser, and how to change each line.
- [Agent recipes](/docs/agent-recipes) and [sandboxed starter agent](/docs/starter-agent) (experimental).

### Team & self-hosting

- [Where to run Shapewall](/docs/where-to-run): local solo board, `serve --team` on your tailnet, or an always-on team server.
- [Hosted operator guide](/docs/hosted) (beta): team mode and the self-hosted team server with passkey/tailnet accounts, roles and share links.
- [Agent hardening](/docs/agent-hardening) and [security model](/docs/security): safe shared-board agents and inert live HTML.
- [GitHub connect](/docs/github), [capture on pull requests](/docs/pull-requests) and [notifications](/docs/notifications).
- [Deployment and self-hosting](/docs/self-hosting) and [monitoring your server](/docs/monitoring).

### Reference

- [Capture warnings and pacing](/docs/capture-warnings): API failures and rate limits alongside usable screenshots.
- [Manual updates](/docs/updates) and [stability and versioning](/docs/stability).

<!-- launched -->

### For coding agents

- [Agent setup guide](/setup.md): paste `https://shapewall.com/setup.md` into Claude Code, Codex, Cursor or Antigravity to inspect your repo and set up Shapewall with you.
- [llms.txt](/llms.txt): machine-readable index of all docs with plain Markdown links (`/docs/*.md`).

<!-- /launched -->

## Versions and licenses

These docs describe the current release. [Stability and versioning](/docs/stability) says what stays the same within a major version and
what is marked experimental. The core (CLI, capture, MCP server) is open source under Apache 2.0; the solo engine that `shapewall serve` runs and
the self-hosted team server (`shapewall hosted`), both in `src/hosted`, are source-available
under the Functional Source License: anyone may use, change and run them, at work too, but not offer competing hosting, and each
release becomes Apache 2.0 two years after it ships. See [licenses and self-hosting](/open-source).
