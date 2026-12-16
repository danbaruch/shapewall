# Config reference

`shapewall.config.json` sits in your project root and lists every screen to capture, how to group them, and how to handle sign-in or interactive states. Changes to pages, groups, viewports, journeys, and capture settings reload live on refresh; changes to `auth`, `outputDir`, `boardUrl`, `browser`, `liveHtml`, `agent`, `commands`, `notifications`, or `github` require restarting `shapewall serve`.

## Starter example

```json
{
  "title": "My app",
  "baseUrl": "http://localhost:3000",
  "auth": { "storageState": "./.shapewall-auth/site.auth.json" },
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

| Key             | Purpose                                                                                                                                                  |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `title`         | Board title shown in the header.                                                                                                                         |
| `baseUrl`       | Default URL to capture from (for example `http://localhost:3000`).                                                                                       |
| `outputDir`     | Where Shapewall stores board data (default `.shapewall`).                                                                                                |
| `groups`        | Display order of wall sections (for example `["Marketing", "App", "Settings"]`).                                                                         |
| `pages`         | Array of screens to capture (see [Page](#page)).                                                                                                         |
| `viewports`     | Object keyed by viewport name (default: `desktop` `1440x2200` and `phone` `390x1800`).                                                                   |
| `auth`          | Optional `{ "storageState": "./.shapewall-auth/site.auth.json", "loginScript": "./scripts/login.js" }` (can also be overridden or set `null` per board). |
| `browser`       | `{ "channel": "chrome" }` to reuse installed Chrome, or `{ "executablePath": "..." }`.                                                                   |
| `setup`         | Pre-capture actions run once per viewport (array of actions, or `{ path, actions, groups?, pages?, timeout? }`); resulting cookies/storage are shared.   |
| `localStorage`  | Key/value pairs seeded into `window.localStorage` before load (top-level, per-board, or per-page).                                                       |
| `block`         | URL patterns to block during capture (analytics, chat widgets, third-party scripts).                                                                     |
| `hideSelectors` | CSS selectors hidden with `display: none !important` during capture (cookie banners, floating widgets; top-level, per-board, or per-page).               |
| `reducedMotion` | Default `"reduce"` (freezes CSS animations). Set `"no-preference"` or `false` to opt out.                                                                |
| `concurrency`   | Parallel browser tabs during capture (`1` to `8`, default `2`).                                                                                          |
| `boardUrl`      | Public URL for links in notifications and GitHub issues (overridden by `SHAPEWALL_BOARD_URL`).                                                           |
| `capturePacing` | Slow down foreground captures for rate-limited backends (`{ "intervalMs": 250, "rateLimitCooldownMs": 1000 }`).                                          |

## Page <a id="page"></a>

Each entry in `pages` needs at least `id` (lowercase, dashes) and `path`:

| Key              | Purpose                                                                                                                           |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `id`, `path`     | Unique screen ID and URL path (e.g. `"/pricing"`).                                                                                |
| `title`, `group` | Display label and wall section name.                                                                                              |
| `note`           | Short badge on the tile (e.g. `"Sample data"`, `"Signed-out state"`).                                                             |
| `waitFor`        | CSS selector that must become visible before the screenshot.                                                                      |
| `actions`        | Clicks, fills, waits, or JS wait expressions to run before capturing (see below).                                                 |
| `hideSelectors`  | CSS selectors hidden with `display: none !important` on this page (merged with board and top-level `hideSelectors`).              |
| `localStorage`   | Key/value pairs seeded into `window.localStorage` before load.                                                                    |
| `viewports`      | Override which viewports apply to this page (e.g. `["desktop"]`).                                                                 |
| `frameHeight`    | Override captured frame and card height (`240`--`8000` px, or `{ viewport: height }`); window layout height stays the viewport's. |
| `expectStatus`   | Expected HTTP status (e.g. `404` for an error page).                                                                              |
| `seo`            | `{ "indexable": false }` marks private/app pages so SEO checks skip them.                                                         |

## Capturing an app (sign-in & page actions) <a id="capturing-an-app-not-just-its-landing-page"></a> <a id="auth"></a>

### 1. Record a sign-in

```sh
npx shapewall auth record --url http://localhost:3000/login
```

A real Chromium window opens so **you** sign in yourself (Shapewall never asks for your password). Press Enter in the terminal when logged in to save cookies and storage state under `.shapewall-auth/<board>[.<env>].auth.json` (private and gitignored automatically; `<board>` defaults to `site` in single-board configs). `auth record` does not edit `shapewall.config.json`; add the printed `"auth": { "storageState": "./.shapewall-auth/site.auth.json" }` snippet to your config.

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

Supported steps: `click`, `tap`, `fill`, `press`, `hover`, `wait` (milliseconds), `waitFor`, `waitForFunction`, `scrollTo` (optional `selector` to scroll an inner container instead of the window, e.g. `{ "scrollTo": 400, "selector": ".inspector-pane" }`), `mouse` (`[x, y]` click), `mouseMove` (`[x, y]` pointer move, e.g. `[0, 0]` to clear stray hover tooltips), `hold`, `keyDown`, and `keyUp` (each supports optional `optional`, `viewports`, `force`, and `timeout` options).

## Viewports, blocking & localStorage

- **Custom viewports:** Add `viewports` at top level as an object keyed by name (`{ "desktop": { "width": 1440, "height": 2200 }, "phone": { "width": 390, "height": 1800, "mobile": true } }`; optional `layoutHeight`, `touch`, and `userAgent`).
- **Block noisy third parties:** `"block": ["*google-analytics*", "*intercom*"]` speeds up captures and eliminates flaky network warnings.
- **Hide banners and floating widgets:** `"hideSelectors": [".cookie-banner", "#intercom-container"]` injects `display: none !important` per selector before actions and before capture (set at top level, per board, or per page).
- **Seed `localStorage`:** Set `"localStorage": { "theme": "dark", "tourSeen": "1" }` on a page, at the top level, or on a board to force a clean UI state.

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

## Importing custom captures (`shapewall import`) <a id="import"></a>

If you already capture screens with your own Playwright, Cypress, Storybook, or mobile/desktop script, you do not need to write into `.shapewall/` internals. Save PNGs named `<pageId>.<viewport>.png` (matching the page `id` and `viewports` in `shapewall.config.json`) into any folder and import them through the CLI:

```sh
shapewall import ./screenshots --board main
shapewall import ./screenshots --board main --only home,pricing
shapewall import ./screenshots --board main --push --remote https://shapewall.example.com
```

- **Thumbnails are automatic:** if `<pageId>.<viewport>.thumb.png` is absent, Shapewall generates one from the PNG.
- **Optional sidecars:** sibling `<pageId>.<viewport>.html`, `<pageId>.<viewport>.elements.json`, and `manifest.json` files are imported when present; pointing at a folder that contains a `captures/` subfolder is also detected automatically.
- **History & partial updates:** re-importing archives the previous shot into `versions/` for Before & After comparisons, and partial imports (or `--only`) leave untouched pages intact.
- **Works with solo engine and hosted boards:** writes safely under the board capture lock whether `shapewall serve` is running or not, and `--push` / `--remote` uploads the imported board (or `--only` pages) in one step.

## Multiple boards & environments <a id="versions"></a>

- **Multiple boards:** Use top-level `"boards": [{ "id": "marketing", ... }, { "id": "app", ... }]` to keep separate walls in one project (each board can override `auth` or set `"auth": null` to disable top-level auth).
- **Environments (staging vs production):** Define `"environments": [{ "id": "staging", "baseUrl": "https://staging.example.com" }, { "id": "production", "baseUrl": "https://app.example.com" }]` (the first entry is the default), capture any environment with `shapewall capture --env production`, and compare them side by side on the wall ([Before, after and staging](https://shapewall.com/docs/compare)).
- **Versions:** Every capture on the default environment keeps a timestamped snapshot automatically (`keepVersions`, default `5`, range `0`--`50`, `0` disables) so resolved comments keep their exact before/after view.

## GitHub, CI, Agent & Commands <a id="ci"></a> <a id="commands"></a>

- **`github`:** `{ "repo": "owner/name", "draftPr": true }` for issues, PR links, and Draft PR defaults ([GitHub connect](github.md)).
- **`ci`:** Settings for `shapewall ci` PR diff comments ([Capture on pull requests](pull-requests.md)).
- **`agent`:** `branchMode` (`true` / `false`, default `false`), `branchPrefix` (default `"shapewall/"`), and custom model endpoint `baseUrl` / `model` (never put API keys in config; use `apiKeyEnv`).
- **`commands`:** Named allowlisted commands as strings or `{ "run": "..." }` objects (for example `"test": "npm test"`, `"lint": { "run": "npm run lint", "mutating": false }`) that shared-board agents are permitted to run safely ([Agent security and sandbox](agent-security.md#capability-tiers)).
- **`checks`:** Optional Lighthouse budgets and SEO defaults ([Page checks](page-checks.md), [Lighthouse audits](performance.md)).
