# Set up Shapewall in this project

Use this guide to set up [Shapewall](https://shapewall.com) for the user's web app: capture its screens at desktop and phone width, organize them on the wall, and open the board in the browser.

## Ground rules

- Inspect the project first before asking questions or changing any files.
- Summarize your plan and confirm with the user before installing packages, downloading Chromium, or editing project files.
- Use standard `npx shapewall` (or `npm install --save-dev %INSTALL_PACKAGE%`) commands only. Never run `curl | sh` or undocumented installers.
- Never invent credentials or commit secrets. Keep `.shapewall/`, `shapewall-export/`, and `*.auth.json` in `.gitignore` (`shapewall init` adds them).
- Keep your questions brief and skip anything you can already tell from the repo.

## 1. Inspect the repository (read-only)

Check the following before talking to the user:

1. **Node.js version:** run `node -v`. Shapewall requires **Node.js 22.19 or newer**. If the machine is on an older Node, tell the user and ask how they manage Node versions before proceeding.
2. **How the app runs:** check `package.json` scripts, README, Docker/compose files, or framework configs to find the dev server command and local URL/port (for example `http://localhost:3000`, `http://localhost:5173`, etc.). Check if it is already running locally.
3. **App routes and structure:** scan the router or pages directory (Next.js `app/` or `pages/`, React Router, Vue Router, SvelteKit `src/routes`, Rails `config/routes.rb`, etc.) to list the real screens, logical groups (such as `Marketing`, `App`, `Settings`), dynamic routes that need a sample ID, and which routes sit behind authentication.
4. **Browser availability:** check if Chrome or Chromium is already installed on the machine. Shapewall can download Playwright Chromium via `npx shapewall doctor --install-browser`, or reuse an existing Chrome with `"browser": { "channel": "chrome" }` in `shapewall.config.json`.
5. **Existing Shapewall files or agents:** check if `shapewall.config.json` already exists, and check whether `claude` or `codex` is on `PATH` so you know whether to offer MCP/plugin setup at the end.

## 2. Ask only what is not obvious

Ask the user at most 1 to 4 short questions to fill gaps you could not determine from the repo:

1. **Target URL:** confirm the URL to capture (dev server, preview, or staging). If the dev server is not running, ask whether you should start it or whether they want to start it.
2. **Public vs signed-in screens:** if the app has authenticated pages, ask whether to start with public screens only or also record a sign-in (`npx shapewall auth record --url <url>`) for logged-in screens.
3. **Install preference:** run via `npx shapewall` or pin it as a devDependency (`npm install --save-dev %INSTALL_PACKAGE%`).
4. **Local vs team:** default to a local board (`npx shapewall serve --open`). Only set up tailnet sharing (`npx shapewall serve --team`) or a self-hosted team server (`https://shapewall.com/docs/hosted.md`) if the user asks for teammates.

## 3. Install and verify Chromium

Once the user confirms the plan:

- If pinning to the project:

```sh
npm install --save-dev %INSTALL_PACKAGE%
```

- Verify Chromium (downloads Playwright Chromium if needed, or skip download if configuring `"browser": { "channel": "chrome" }`):

```sh
npx shapewall doctor --install-browser
```

- On minimal Linux (containers, servers, WSL), if `doctor` reports missing system libraries, see the Debian/Ubuntu, Fedora, and Docker commands in `https://shapewall.com/docs/getting-started.md#linux-system-libraries`.

## 4. Create and tailor `shapewall.config.json`

With the app running at `<BASE_URL>`:

```sh
npx shapewall init --base-url <BASE_URL>
```

`init` creates `shapewall.config.json`, adds `.shapewall/`, `shapewall-export/`, and `*.auth.json` to `.gitignore`, and adds a short Shapewall section to `AGENTS.md`.

Then improve `shapewall.config.json` using what you learned in Step 1 (which is much better than link crawling alone):

- Add the real screens you found in the codebase with clear `id` (lowercase, dashes), `path`, `title`, and `group`.
- Define top-level `groups` in a sensible reading order (for example `["Marketing", "App", "Settings"]`).
- Add `waitFor` selectors for screens that load async data, and `note` labels where helpful (for example `"Signed-out state"` or `"Sample data"`).
- If the user wants authenticated screens captured, have them sign in interactively with `npx shapewall auth record --url <LOGIN_URL>` (never type passwords for the user), then add the printed `"auth": { "storageState": "./.shapewall-auth/<board>[.<env>].auth.json" }` snippet to `shapewall.config.json` (`auth record` never edits the config itself).
- Full config schema (viewports, `actions`, `auth`, `journeys`, multiple boards, CI): `https://shapewall.com/docs/config.md`.

## 5. Capture and open the wall

Run the first capture:

```sh
npx shapewall capture
```

- Check the output for failed pages or capture warnings (blank screens, 4xx/5xx, slow APIs). If a page needs a `waitFor` selector, a sample route ID, or a click `action`, fix it and recapture that page (`npx shapewall capture --only <id>`).
- Open the wall:

```sh
npx shapewall serve --open
```

If your environment cannot keep a long-running foreground server open, tell the user the exact command (`npx shapewall serve --open`) to run in their terminal so the board opens in their browser on port 4600.

## 6. Optional next steps (ask before doing)

Once the wall is up, summarize what you created (`shapewall.config.json`, number of screens captured, any skipped routes) and offer these optional follow-ups:

- **Wire this agent directly to the board:** `npx shapewall agent setup` (registers the `shapewall` MCP server with Claude Code and Codex), or the experimental plugin (`https://shapewall.com/docs/plugins.md`).
- **Interactive board chat, watchers, and recipes:** `https://shapewall.com/docs/agents.md` (and security/sandbox rules: `https://shapewall.com/docs/agent-security.md`).
- **GitHub issues and Draft PRs:** `https://shapewall.com/docs/github.md` and `https://shapewall.com/docs/pull-requests.md`.
- **Share with teammates:** `npx shapewall serve --team` on Tailscale or self-hosted server (`https://shapewall.com/docs/where-to-run.md`, `https://shapewall.com/docs/hosted.md`).

## Full documentation index

For any other topic, read the plain-text docs index at `https://shapewall.com/llms.txt` (every doc is also available as raw Markdown at `https://shapewall.com/docs/<page>.md`).
