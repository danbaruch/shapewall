# Capture on pull requests

Capture your app on every pull request, compare it against `main`, and keep one GitHub PR comment updated with changed screens, pixel diff percentages, and before/after images.

## 1. Generate the GitHub Actions workflow

```sh
npx shapewall init --ci
```

This creates `.github/workflows/shapewall.yml`, which starts your app (or points at a preview deploy URL), captures every screen, diffs against the base branch, and posts/updates one summary comment on the PR.

## 2. Configure preview URLs or local build

In `.github/workflows/shapewall.yml` (or `ci` in `shapewall.config.json`):

- **Already have preview deploys (Vercel, Netlify, Cloudflare)?** Set `SHAPEWALL_PREVIEW_URL` (or `SHAPEWALL_BASE_URL`) and let `shapewall ci wait --url <url>` wait until the preview responds (HTTP `< 500`).
- **No preview host?** Start your dev/preview server inside the workflow job before running `shapewall ci capture-compare`.

## 3. CLI commands used in CI

| Command                                                           | What it does                                                                                               |
| ----------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `shapewall ci enabled`                                            | Write `enabled=true` or `enabled=false` to `$GITHUB_OUTPUT` (and stdout / `--json`); exits `0` either way. |
| `shapewall ci wait --url <url>`                                   | Poll a preview URL until it responds with HTTP status `< 500`.                                             |
| `shapewall ci capture --out <dir> (--url <url> \| --allow-start)` | Capture the preview into `<dir>`.                                                                          |
| `shapewall ci capture-compare`                                    | Capture and compute pixel diffs against the baseline captures.                                             |
| `shapewall ci comment`                                            | Post or update the single PR summary comment (uses `GITHUB_TOKEN`).                                        |

## Tips

- **Keep diffs crisp:** Set `"reducedMotion": true` and `"block": [...]` (analytics, live chat widgets) in `shapewall.config.json` so PR diffs only highlight real UI changes.
- **Upload to a hosted team server:** Add a `shapewall push --remote "$SHAPEWALL_REMOTE"` step with a scoped project token (`SHAPEWALL_TOKEN`) to review PR captures interactively on your team board.
