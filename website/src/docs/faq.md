## Does Shapewall work with React, Next.js, Vue, or SPAs?

Yes. Shapewall captures your running app in real Chromium -- it works with any web app or framework. For pages that load data asynchronously, add `waitFor` or `waitForFunction` in `shapewall.config.json`.

## Can I capture pages behind sign-in or modals?

Yes. Run `npx shapewall auth record --url http://localhost:3000/login` to sign in once in a real browser (saving a private `.shapewall-auth/*.auth.json` session file picked up automatically), and use `actions` (`click`, `fill`, `waitFor`) to open modals or switch tabs before the shot. See [Config reference](/docs/config#capturing-an-app-not-just-its-landing-page).

## Can I use Firefox or WebKit?

No. Captures and thumbnails require Chromium (either Playwright's Chromium installed via `shapewall doctor --install-browser` or an installed Chrome via `"browser": { "channel": "chrome" }`).

## Where is my data stored?

Locally inside `.shapewall/.engine/` in your project folder (gitignored). Comments, chat threads, and your local owner account live in SQLite (`shapewall.db`), and captures live under `files/`. A [self-hosted team server](/docs/hosted) (beta) stores everything in its configured `--data` folder.

## Does Shapewall send data anywhere?

Not by itself. Shapewall runs locally with no account and zero telemetry. Opt-in error reporting is off unless you set `SHAPEWALL_ERROR_DSN` to your own error tracker ([Monitoring](/docs/monitoring)). Integrations you explicitly turn on (coding agents, GitHub, webhooks, hosted server) send only what you route to them.

## Which coding agents work with Shapewall?

Any agent that can run a shell command or speak MCP or ACP -- including **Claude Code**, **Codex**, **Antigravity**, **Gemini CLI**, **goose**, and any OpenAI-compatible API endpoint (OpenAI, DeepSeek, Ollama, LM Studio). Shapewall includes no model of its own.

## Is it safe to connect an agent to a shared board?

Every board comment and captured page text is treated as untrusted data. Interactive edits run on a separate git branch with approval cards, and shared boards support allowlisted named commands, project agent policies, and container sandboxing (`shapewall agent sandbox`). See [Agent hardening](/docs/agent-hardening).

## Can my team use Shapewall together?

Yes, in two ways:

- **Quick tailnet sharing:** Run `npx shapewall serve --team` to share your local board with invited Tailscale teammates.
- **Always-on team server (beta):** Run `shapewall hosted` on your own machine or VPS with passkey or tailnet sign-in, roles, share links, and backups ([Where to run](/docs/where-to-run)).

## How is Shapewall licensed?

The core CLI, capture engine, and MCP server are open source under **Apache 2.0**. The board engine (`shapewall serve`) and self-hosted team server (`shapewall hosted`) are source-available under the **Functional Source License (FSL)** -- free to use, modify, and self-host at work, converting to Apache 2.0 two years after each release. See [Licenses and self-hosting](/open-source).
