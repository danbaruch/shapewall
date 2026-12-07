# Config reference

`shapewall.config.json` sits in your project root and lists every screen to capture, how to group them, and how to handle sign-in or interactive states. Edit it anytime and refresh the board -- no restart needed.

## Starter example

```json
{
  "title": "My app",
  "baseUrl": "http://localhost:3000",
  "auth": { "storageState": ".shapewall-auth/default.auth.json" },
  "groups": ["Marketing", "App", "Settings"],
  "pages": [
    { "id": "home", "path": "/", "title": "Home", "group": "Marketing" },
    { "id": "dashboard", "path": "/app", "title": "Dashboard", "group": "App", "waitFor": "[data-ready]" },
    {
      "id": "billing",
      "path": "/settings",
      "title": "Billing tab",
      "group": "Settings",
      "actions": [{ "click": "[data-tab=billing]" }]
    }
  ]
}
```

## Top level <a id="top-level"></a>

| Key             | Purpose                                                                                                                                |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `title`         | Board title shown in the header.                                                                                                       |
| `baseUrl`       | Default URL to capture from (for example `http://localhost:3000`).                                                                     |
| `outputDir`     | Where Shapewall stores board data (default `.shapewall`).                                                                              |
| `groups`        | Display order of wall sections (for example `["Marketing", "App", "Settings"]`).                                                       |
| `pages`         | Array of screens to capture (see [Page](#page)).                                                                                       |
| `viewports`     | Screen sizes to capture (default: desktop `1440x900` and phone `390x844`).                                                             |
| `auth`          | Optional `{ "storageState": ".shapewall-auth/default.auth.json", "loginScript": "./scripts/login.js" }` (omit if using `auth record`). |
| `browser`       | `{ "channel": "chrome" }` to reuse installed Chrome, or `{ "executablePath": "..." }`.                                                 |
| `setup`         | Shared `localStorage`, cookies, or pre-capture actions run before every page.                                                          |
| `block`         | URL patterns to block during capture (analytics, chat widgets, third-party scripts).                                                   |
| `reducedMotion` | Set `true` to freeze CSS animations before taking screenshots.                                                                         |
| `boardUrl`      | Public URL for links in notifications and GitHub issues (overridden by `SHAPEWALL_BOARD_URL`).                                         |
| `capturePacing` | Slow down foreground captures for rate-limited backends (`{ "concurrency": 1, "delayMs": 300 }`).                                      |

## Page <a id="page"></a>

Each entry in `pages` needs at least `id` (lowercase, dashes) and `path`:

| Key               | Purpose                                                                                    |
| ----------------- | ------------------------------------------------------------------------------------------ |
| `id`, `path`      | Unique screen ID and URL path (e.g. `"/pricing"`).                                         |
| `title`, `group`  | Display label and wall section name.                                                       |
| `note`            | Short badge on the tile (e.g. `"Sample data"`, `"Signed-out state"`).                      |
| `waitFor`         | CSS selector that must become visible before the screenshot.                               |
| `waitForFunction` | JS expression that must return truthy before capture (e.g. `"window.__ready === true"`).   |
| `waitMs`          | Extra wait in milliseconds after load.                                                     |
| `actions`         | Clicks, fills, or waits to run before capturing (see below).                               |
| `auth`            | Per-page auth override (`false` for signed-out screens, or a different `.auth.json` path). |
| `localStorage`    | Key/value pairs seeded into `window.localStorage` before load.                             |
| `viewports`       | Override which viewports apply to this page (e.g. `["desktop"]`).                          |
| `frameHeight`     | Visible card height on the wall in pixels (the full page stays scrollable inside).         |
| `layoutHeight`    | Optional height hint for wall layout.                                                      |
| `expectStatus`    | Expected HTTP status (e.g. `404` for an error page).                                       |
| `seo`             | `{ "indexable": false }` marks private/app pages so SEO checks skip them.                  |

## Capturing an app (sign-in & page actions) <a id="capturing-an-app-not-just-its-landing-page"></a> <a id="auth"></a>

### 1. Record a sign-in

```sh
npx shapewall auth record --url http://localhost:3000/login
```

A real Chromium window opens so **you** sign in yourself (Shapewall never asks for your password). Press Enter in the terminal when logged in to save cookies and storage state under `.shapewall-auth/<board>[.<env>].auth.json` (private and gitignored automatically). Capture picks up that recorded file automatically without changing your config, or you can point to a specific file with `"auth": { "storageState": ".shapewall-auth/default.auth.json" }`.

### 2. Trigger modals, tabs, or states with `actions`

Use `actions` on a page to click buttons, fill inputs, or wait before the shot:

```json
{
  "id": "invite-modal",
  "path": "/settings/team",
  "title": "Invite modal",
  "group": "Settings",
  "actions": [
    { "click": "button:has-text('Invite member')" },
    { "fill": ["input[name=email]", "alex@example.com"] },
    { "waitFor": "[role=dialog]" }
  ]
}
```

Supported steps: `click`, `fill`, `select`, `press`, `hover`, `waitFor`, `waitMs`, and `waitForFunction`.

## Viewports, blocking & localStorage

- **Custom viewports:** Add `viewports` at top level (`[{ "name": "desktop", "width": 1440, "height": 900 }, { "name": "phone", "width": 390, "height": 844, "isMobile": true }]`).
- **Block noisy third parties:** `"block": ["*google-analytics*", "*intercom*"]` speeds up captures and eliminates flaky network warnings.
- **Seed `localStorage`:** Set `"localStorage": { "theme": "dark", "tourSeen": "1" }` on a page or inside `setup` to force a clean UI state.

## Sitemap import <a id="sitemap-import"></a>

Instead of listing every marketing route by hand, pull them from a sitemap:

```json
{
  "sitemap": {
    "source": "http://localhost:3000/sitemap.xml",
    "limit": 100,
    "exclude": ["/admin/", "/api/"]
  }
}
```

Preview what a sitemap will import anytime with `shapewall sitemap http://localhost:3000/sitemap.xml`.

## Multiple boards & environments <a id="versions"></a>

- **Multiple boards:** Use top-level `"boards": [{ "id": "marketing", ... }, { "id": "app", ... }]` to keep separate walls in one project.
- **Environments (staging vs production):** Define `"environments": [{ "id": "staging", "baseUrl": "https://staging.example.com" }, { "id": "production", "baseUrl": "https://app.example.com" }]` (the first entry is the default), capture any environment with `shapewall capture --env production`, and compare them side by side on the wall ([Before, after and staging](/docs/compare)).
- **Versions:** Every capture saves a timestamped snapshot automatically so resolved comments always keep their exact before/after view.

## GitHub, CI, Agent & Commands <a id="ci"></a> <a id="commands"></a>

- **`github`:** `{ "repo": "owner/name", "draftPr": true }` for issues, PR links, and Draft PR defaults ([GitHub connect](github.md)).
- **`ci`:** Settings for `shapewall ci` PR diff comments ([Capture on pull requests](pull-requests.md)).
- **`agent`:** Default branch mode (`"branch"`), branch prefix (`"shapewall/"`), and custom model endpoint URL/model (never put API keys in config; use `apiKeyEnv`).
- **`commands`:** Named allowlisted commands (like `"test": ["npm", "test"]`, `"lint": ["npm", "run", "lint"]`) that shared-board agents are permitted to run safely ([Agent capabilities](agent-capabilities.md)).
- **`checks`:** Optional Lighthouse budgets and SEO defaults ([Page checks](page-checks.md), [Lighthouse audits](performance.md)).
