# Lighthouse audits

Run local Lighthouse performance audits against your real app screens and track scores and Core Web Vitals (`LCP`, `TBT`, `CLS`) right inside Shapewall's **Checks** panel.

## Run an audit

With your app running:

```sh
shapewall checks lighthouse                        # all configured pages
shapewall checks lighthouse --page home,pricing    # selected pages only
shapewall checks lighthouse --runs 3               # median of 3 runs for steadier numbers
```

(`shapewall audit` is a short alias for `shapewall checks lighthouse`.)

## Measurement profiles

Choose a profile matching what you want to test (`--profile mobile` or `--profile desktop`):

- **`mobile` (default):** Simulated mobile CPU/network throttling at phone width.
- **`desktop`:** Desktop viewport with desktop throttling.

Audits run locally against your app using your configured `auth` session if pages require login. Remember: local lab runs are great for catching regressions between commits, not a substitute for real-user field telemetry.

## Performance budgets and report history <a id="performance-budgets-and-report-history"></a>

Set optional budgets in `shapewall.config.json` so regressions stand out in the **Checks > Performance** tab:

```json
{
  "checks": {
    "budgets": {
      "performance": 85,
      "lcpMs": 2500,
      "tbtMs": 200,
      "cls": 0.1
    }
  }
}
```

Every run is saved under `<outputDir>/<board>/checks/` so you can compare the latest scores against earlier runs in **Checks > History**.
