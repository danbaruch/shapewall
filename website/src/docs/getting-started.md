<!-- prelaunch -->

**Private early access:** the GitHub repository is invite only, so the commands below need a GitHub account with access. The [live demo](/demo/) needs no access.

<!-- /prelaunch -->

## Quickstart

Run these commands in your project folder. Replace `http://localhost:3000` with the URL of your running app.

```sh
npx shapewall doctor --install-browser
npx shapewall init --base-url http://localhost:3000
npx shapewall capture
npx shapewall serve --open
```

1. **`doctor --install-browser`** checks Node and downloads Playwright Chromium.
2. **`init`** scans your app and writes `shapewall.config.json`.
3. **`capture`** saves every screen at desktop and phone width.
4. **`serve --open`** starts the local board on port 4600 and opens it in your browser.

To pin Shapewall as a project dev dependency instead of downloading via `npx`:

```sh
npm install --save-dev %INSTALL_PACKAGE%
```

## Install <a id="install"></a>

You need:

- **Node.js 22.19 or newer** (`node -v`).
- **Chromium** -- downloaded by `npx shapewall doctor --install-browser`, or reuse your installed Chrome by setting `"browser": { "channel": "chrome" }` in `shapewall.config.json`.
- **A running app** -- your dev server, a preview deploy, or staging.

### Linux system libraries

Desktop Linux usually works out of the box. On a minimal server, container, or WSL where `doctor` says Chromium cannot start:

- **Debian / Ubuntu:** `sudo npx playwright@1.64.1 install-deps chromium`
- **Fedora:** `sudo dnf install nss atk at-spi2-atk cups-libs libxkbcommon libXcomposite libXdamage libXrandr mesa-libgbm pango alsa-lib`
- **Any Linux via Docker** (matches Shapewall's Playwright, 1.64.1):
  ```sh
  docker run --rm --ipc=host --network host --user "$(id -u):$(id -g)" -e HOME=/tmp \
    -v "$PWD":/work -w /work mcr.microsoft.com/playwright:v1.64.1-noble npx shapewall capture
  ```

## Create a config

```sh
npx shapewall init --base-url http://localhost:3000
```

`init` writes `shapewall.config.json`, adds `.shapewall/`, `shapewall-export/`, and `*.auth.json` to `.gitignore`, and adds a short Shapewall section to `AGENTS.md`. It discovers pages from `<baseUrl>/sitemap.xml` (or crawls links from `/`, up to 25 pages).

Edit `shapewall.config.json` anytime to organize screens into `groups`, add `waitFor` selectors, or configure signed-in pages ([Config reference](/docs/config)):

```json
{
  "title": "My app",
  "baseUrl": "http://localhost:3000",
  "groups": ["Marketing", "App"],
  "pages": [
    { "id": "home", "path": "/", "title": "Home", "group": "Marketing" },
    { "id": "pricing", "path": "/pricing", "title": "Pricing", "group": "Marketing", "waitFor": ".plans" },
    { "id": "settings", "path": "/settings", "title": "Settings", "group": "App", "note": "Sample data" }
  ]
}
```

Refresh the browser after editing `shapewall.config.json` -- no server restart needed.

## Capture

With your app running:

```sh
npx shapewall capture                        # all pages, desktop + phone
npx shapewall capture --only home,pricing    # only selected pages
```

Screens behind sign-in? Record a browser login once with `shapewall auth record --url http://localhost:3000/login` (saves `.shapewall-auth/<board>[.<env>].auth.json` -- add the printed `"auth": { "storageState": "..." }` snippet to `shapewall.config.json`; see [Config reference](/docs/config#capturing-an-app-not-just-its-landing-page)).

## Open the board

```sh
npx shapewall serve --open
```

- **Zoom & pan:** Scroll or pinch to see the whole app at once, or zoom into any screen.
- **Desktop / Phone / Both:** Toggle viewports in the top bar.
- **Recapture:** <a id="recapture-from-the-board"></a> The camera button in the top bar (in **More** on a phone) recaptures **All pages**, **This group**, **Selected pages** (tick them in the sidebar) or **Pages with open comments**, each with its page count. **Run checks after** runs Page Checks on those pages once they land.
- **Pin a comment:** <a id="images-and-drawings"></a> Click the **Comment** tool, click any live element, and write your instruction. You can also paste images, draw arrows/boxes on the screen, or dictate with the microphone. Each pin shows its comment's number (#3), the same number the Comments list and search use.
- **Links & Journeys:** Turn on **Links** to see navigation arrows between screens, or save named [Journeys](/docs/journeys).

## Let your agent find the board

```sh
npx shapewall agent setup
```

`agent setup` registers the `shapewall` MCP server with Claude Code and Codex (showing changes first; undo anytime with `--remove`). Or install the experimental [Claude Code and Codex plugin](/docs/plugins) for MCP plus built-in skills (use one or the other, not both).

## Fix a comment with your agent

1. Pin a comment to any element on a screen, then click **Fix with <agent>** (or `@mention` your agent) to fix it right away -- or leave it open for a background watcher (`npx shapewall watch`).
2. `shapewall serve` connects your installed coding agent automatically (**Claude Code**, **Codex**, **Antigravity**, **goose**, or **Gemini CLI**). Open **Agent** anytime to chat directly with it.
3. Every fix runs on a separate branch and asks you to **Allow** or **Deny** each edit before writing.
4. Once recaptured, compare **Before** and **After** right on the pin, then **Resolve** when it looks right.

Prefer driving from your terminal or IDE? Run `npx shapewall agent setup` so Claude Code or Codex pulls comments and recaptures over MCP. See [Steering coding agents](/docs/agents) for adapters, hosted connections, and `shapewall watch`.

## Share the board

- **Invite teammates on Tailscale:** Run `npx shapewall serve --team` to expose the exact same local board over your tailnet.
- **Always-on team server:** Run `npx shapewall hosted` on your own server ([Where to run](/docs/where-to-run), [Hosted operator guide](/docs/hosted)).
- **Static read-only export:** Run `npx shapewall export --out ./wall` to build a static folder anyone can open.

## Other ways to install

- **Latest unreleased build from GitHub:** `npm install --save-dev github:danbaruch/shapewall`
- **From a local clone:** `git clone https://github.com/danbaruch/shapewall.git && cd shapewall && npm install && npm run build`

## Next steps

- [Try the live demo](/demo/) -- explore a 146-screen sample wall in your browser without installing anything.
- [Config reference](/docs/config) -- signed-in pages, click actions, viewports, and CI.
- [Steering coding agents](/docs/agents) -- board chat, MCP, `shapewall watch`, branches, Draft PRs, and recipes.
- [Agent security and sandbox](/docs/agent-security) -- capability tiers, named commands, and container sandboxing.
- [Where to run Shapewall](/docs/where-to-run) -- local solo, `--team`, or hosted server.
