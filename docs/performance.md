# Lighthouse audits

Run local Lighthouse performance audits against your real app screens and track scores and Core Web Vitals (`LCP`, `TBT`, `CLS`) right inside Shapewall's **Checks** panel.

## Run an audit

With your app running (install the optional `lighthouse` peer if prompted):

```sh
shapewall checks lighthouse                          # configured pages (up to --max-pages)
shapewall checks lighthouse --only home,pricing      # selected page ids only
shapewall checks lighthouse --samples 3              # median of 3 repeated samples per view
shapewall checks lighthouse --viewports phone        # run only on configured phone viewport
```

(`shapewall audit` is a short alias for `shapewall checks lighthouse`.)

## Viewports and bounds

Use `--viewports NAMES` to audit specific configured viewports (for example `--viewports desktop` or `--viewports phone`), `--max-pages N` (default `5`, max `20`) and `--max-runs N` (default `10`, max `40`) to bound navigation count, and `--cache cold|warm|auth-preserved` to control browser cache behavior.

Audits run locally against your app using your configured `auth` session if pages require login. Remember: local lab runs are great for catching regressions between commits, not a substitute for real-user field telemetry.

## Performance budgets and report history <a id="performance-budgets-and-report-history"></a>

Set optional upper-bound metric budgets in `shapewall.config.json` so regressions stand out in the **Checks > Performance** tab:

```json
{
  "checks": {
    "budgets": {
      "largestContentfulPaintMs": 2500,
      "totalBlockingTimeMs": 200,
      "cumulativeLayoutShift": 0.1,
      "ttfbMs": 600
    }
  }
}
```

Supported budget keys include `ttfbMs`, `loadMs`, `domContentLoadedMs`, `largestContentfulPaintMs`, `firstContentfulPaintMs`, `totalBlockingTimeMs`, `cumulativeLayoutShift`, `speedIndexMs`, `documentTransferBytes`, `resourceTransferBytes`, `resourceDecodedBytes`, `requestCount`, `transferredResourceBytes`, and `observedRequests`.

Every run is saved under `<outputDir>/<board>/checks/` so you can compare the latest scores against earlier runs in **Checks > History**.
