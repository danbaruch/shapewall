## Does Shapewall work with React, Next.js, Vue, or SPAs?

Yes. Shapewall captures your running app in real Chromium -- it works with any web app or framework. For pages that load data asynchronously, add a top-level `waitFor` selector or an `actions` step (`waitFor`, `waitForFunction`, or `wait`) in `shapewall.config.json`.

## Can I capture pages behind sign-in or modals?

Yes. Run `npx shapewall auth record --url http://localhost:3000/login` to sign in once in a real browser (saving a private `.shapewall-auth/site.auth.json` session file), add `"storageState": ".shapewall-auth/site.auth.json"` to `shapewall.config.json`, and use `actions` (`click`, `fill`, `waitFor`) to open modals or switch tabs before the shot. See [Config reference](/docs/config#capturing-an-app-not-just-its-landing-page).

## Can I use Firefox or WebKit?

No. Captures and thumbnails require Chromium (either Playwright's Chromium installed via `shapewall doctor --install-browser` or an installed Chrome via `"browser": { "channel": "chrome" }`).

## Where is my data stored?

Locally inside `.shapewall/.engine/` in your project folder (gitignored). Comments, chat threads, and your local owner account live in SQLite (`shapewall.db`), and captures live under `files/`. A [self-hosted team server](/docs/hosted) (beta) stores everything in its configured `--data` folder.

## Does Shapewall send data anywhere?

Not by itself. Shapewall runs locally with no account and zero telemetry. Opt-in error reporting is off unless you set `SHAPEWALL_ERROR_DSN` to your own error tracker ([Monitoring](/docs/monitoring)). Integrations you explicitly turn on (coding agents, GitHub, webhooks, hosted server) send only what you route to them.

## Which coding agents work with Shapewall?

Any agent that can run a shell command or speak MCP or ACP -- including **Claude Code**, **Codex**, **Antigravity**, **Gemini CLI**, **goose**, and any OpenAI-compatible API endpoint (OpenAI, DeepSeek, Ollama, LM Studio). Shapewall includes no model of its own. See [Steering coding agents](/docs/agents).

## Is it safe to connect an agent to a shared board?

Every board comment and captured page text is treated as untrusted data. Local fixes edit the current checkout unless you enable **Work on a branch**. Hosted fixes use a separate branch. Shared boards support allowlisted named commands, project guardrails, and container sandboxing (`shapewall agent sandbox`). See [Agent security and sandbox](/docs/agent-security).

## Can my team use Shapewall together?

Yes, in two ways:

- **Quick tailnet sharing:** Run `npx shapewall serve --team` to share your local board with invited Tailscale teammates.
- **Always-on team server (beta):** Run `shapewall hosted` on your own machine or VPS with passkey or tailnet sign-in, roles, share links, and backups ([Where to run](/docs/where-to-run)).

## How is Shapewall licensed?

The core CLI, capture engine, and MCP server are open source under **Apache 2.0**. The board engine (`shapewall serve`) and self-hosted team server (`shapewall hosted`) are source-available under the **Functional Source License (FSL)** -- free to use, modify, and self-host at work, converting to Apache 2.0 two years after each release. See [Licenses and self-hosting](/open-source).

## Troubleshooting

### Captured pages show a login screen or redirect warning

Your saved browser session expired or `storageState` is not wired into `shapewall.config.json`. Re-run `npx shapewall auth record --url <login-url>`, confirm `"storageState": ".shapewall-auth/site.auth.json"` is set in your config (or per page), and run `npx shapewall capture --only <page-id>` to verify.

### My connected agent is online, but does not reply in a comment thread

Agents never jump into casual threads unprompted. Click **Fix with agent** or **Send to agent**, `@mention` the agent by name, or enable **Answer every message** on that thread. Your private chat (what **Agent** opens) always answers; the shared **Board chat** answers only an `@mention`. A line under your message says when a mention reaches no agent. On a hosted team board, also check the agent's audience and project guardrails -- if your role is not trusted, triggers are blocked. See [Steering coding agents](/docs/agents#when-an-agent-answers).

### Not sure whether to use board chat, MCP, or `shapewall watch`?

Start with **board chat** (`Fix with agent`) if you want visual approval cards and branch isolation inside the UI. Use **MCP** (`shapewall agent setup`) if you already live in Claude Code or Codex in your terminal/IDE. Use **`shapewall watch`** (or `agent sandbox watch`) when you want comments picked up automatically in the background. See the comparison table in [Steering coding agents](/docs/agents).

### Chromium fails to launch on Linux, WSL, or Docker

Minimal Linux installations often lack shared browser libraries. Run `npx shapewall doctor` to see what is missing, or install the OS dependencies listed in [Getting started](/docs/getting-started#linux-system-libraries).

### Solo local URL vs hosted URL confusion

`shapewall serve` opens on a per-project loopback address (`http://<project>.shapewall.localhost:<port>`) so each project has an isolated browser origin and session cookie. An always-on server (`shapewall hosted`) runs on your configured Tailscale URL or custom domain. See [Where to run Shapewall](/docs/where-to-run).
