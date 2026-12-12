# Deployment and self-hosting

Shapewall starts as a local command on your machine and scales cleanly to Tailscale team sharing, Docker CI captures, static exports, or an always-on hosted server.

## Local & team mode

```sh
npx shapewall serve --open    # local solo board on 127.0.0.1:4600
npx shapewall serve --team    # share the same board over Tailscale with invited teammates
```

- **Solo (`serve --open`):** Runs on `127.0.0.1:4600` for you alone, storing data in `.shapewall/.engine/`.
- **Team mode (`serve --team`):** Exposes your project's board over Tailscale Serve with automatic HTTPS and invite-only roles. Run `shapewall serve --team off` to go back to localhost.
- **Several local projects:** <a id="several-local-projects"></a> Run each project on its own port (`--port 4601`, `--port 4602`), or open the workspace switcher at the top of the board's sidebar (the board's name on a phone) to switch boards within a project or open the console (at `/` on the solo engine, or `/console` with `--engine legacy`).

## Reaching the board from your other devices <a id="your-own-other-devices-local-mode"></a>

The cleanest way to open your local board from your phone or laptop is `shapewall serve --team` over Tailscale (which gives you HTTPS and tailnet sign-in without exposing any public ports). For a quick temporary session without Tailscale on the deprecated legacy server (`shapewall serve --engine legacy`), forward port 4600 over SSH (the default solo engine uses a local one-time sign-in file and a per-project `.shapewall.localhost` host, so use `serve --team` or `shapewall hosted` for remote devices):

```sh
ssh -L 4600:127.0.0.1:4600 user@workstation
```

## For a team (always-on server) <a id="for-a-team"></a>

When teammates need the board around the clock or outside your tailnet, run `shapewall hosted` on a small VPS or internal server:

- **Tailnet server:** `shapewall hosted --tailscale --tailnet-sign-in --data /var/lib/shapewall`
- **Own domain (Docker + Caddy):** `shapewall hosted setup --domain wall.example.com --dir ./shapewall-deploy`

See the [Hosted operator guide](hosted.md) for accounts, roles, backups, and security checks.

## Static read-only export <a id="as-static-files"></a>

Build a self-contained static folder you can host on any static file server (GitHub Pages, Netlify, S3, internal nginx):

```sh
shapewall export --out ./wall               # captures + comments (read-only)
shapewall export --out ./wall --no-comments # captures only
```

Live HTML snapshots stay sandboxed with zero JavaScript execution.

## Export to other whiteboards <a id="whiteboard-export"></a>

Export your captured screens, group frames, and flow arrows into other whiteboards anytime -- from the CLI or the board's **Views -> Export for whiteboard...** menu:

```sh
shapewall export --format excalidraw --out wall.excalidraw      # drop into excalidraw.com or Obsidian
shapewall export --format tldraw --out wall.tldr                # drop into tldraw.com
shapewall export --format mermaid --out flow.mmd                # paste into FigJam, Miro, Notion, GitHub, Linear, or Lucidchart
shapewall export --format images --out ./screens                # grouped PNGs + manifest.json for FigJam, Miro, Lucidchart, Slides
shapewall export --format excalidraw --journey onboarding       # export one named flow with step arrows
shapewall export --format excalidraw --viewport all             # desktop + phone side by side
```

Using **FigJam** or **Miro** with Claude Code or Codex? Ask your coding agent to call Shapewall's read-only `whiteboard_manifest` MCP tool (which returns exact PNG file paths, layout coordinates, and flow arrows) and upload them straight through the Figma or Miro MCP.

## Capturing in Docker & CI <a id="in-docker"></a> <a id="captures-on-ci"></a>

Use the official Playwright image (matches Shapewall's Playwright, 1.64.1) to capture inside CI or any Linux server:

```sh
docker run --rm --ipc=host --network host --user "$(id -u):$(id -g)" -e HOME=/tmp \
  -v "$PWD":/work -w /work mcr.microsoft.com/playwright:v1.64.1-noble npx shapewall capture
```

With rootless Podman, add `--userns=keep-id`. For automated pull request diffs in GitHub Actions, run `npx shapewall init --ci` ([Capture on pull requests](pull-requests.md)).

## Linux system libraries <a id="linux-system-libraries"></a>

Desktop Linux usually has everything Chromium needs. On minimal servers, containers, or WSL:

- **Debian / Ubuntu:** `sudo npx playwright@1.64.1 install-deps chromium`
- **Fedora:** `sudo dnf install nss atk at-spi2-atk cups-libs libxkbcommon libXcomposite libXdamage libXrandr mesa-libgbm pango alsa-lib`

Then verify with `npx shapewall doctor --install-browser`.

## Error reports (opt-in) <a id="error-reports-opt-in"></a>

Error reporting is **off by default**. To send scrubbed errors to your own Sentry or GlitchTip instance, set `SHAPEWALL_ERROR_DSN` (and optionally `SHAPEWALL_ERROR_ENVIRONMENT`). See [Monitoring your server](monitoring.md).
