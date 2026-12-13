# Page checks

Run `shapewall checks` (or click **Run checks** in the board's **Checks** panel) to audit your real running app across four areas:

- **Reliability:** broken pages, console errors, and failed network requests.
- **Performance:** local Lighthouse scores and Core Web Vitals (`LCP`, `TBT`, `CLS`).
- **Accessibility:** axe-core checks for contrast, labels, headings, and keyboard issues.
- **SEO & social:** missing titles or meta descriptions, duplicates across pages, `robots.txt` blocks, canonicals, and broken share images.

Checks run locally in your browser against your app -- nothing is sent to external servers, and pages marked `"seo": { "indexable": false }` are skipped for SEO.

## Run from the CLI

```sh
shapewall checks run                               # reliability + basic semantics (add --seo for SEO probes)
shapewall checks run --seo                         # include SEO and social-image probes
shapewall checks run --no-seo                      # skip SEO probes when checks.seo is enabled in config
shapewall checks lighthouse                        # local Lighthouse performance audit
shapewall checks accessibility --only home         # axe-core snapshot for one page (optional --viewport NAME)
shapewall checks flow --flow-file flows/signup.json # scripted interaction flow audit
```

See [Lighthouse audits](performance.md) and [Interaction flows and accessibility](interaction-audits.md) for performance budgets and flow files.

## Reading the Checks panel

Open **Checks** from the top toolbar (or the phone **More** menu):

- **Summary tiles:** Click **Reliability**, **Performance**, **Accessibility**, or **SEO** to filter issues by category.
- **Issues tab:** Ranked findings across every page and viewport, actionable items first. Click **Create comment** on any finding to turn it into an instruction for your coding agent.
- **Pages tab:** One card per page and device with pass/warn counts and headline scores.
- **SEO tab:** Public indexable count, missing/duplicate titles and descriptions, Google search preview, and share-card preview per page.
- **Performance tab:** Lighthouse scores, `LCP` / `TBT` / `CLS` metrics, and budget bars.
- **History tab:** Pick any **Before** and **After** report to compare metric deltas and added/resolved findings.

## Hosted boards & MCP

- **From a hosted board:** When a push-capable agent or recapture runner is connected, click **Run checks** right inside the **Checks** panel (or toggle **Run checks after** and **Include SEO** in the top-nav **Capture** menu) to dispatch checks to your connected machine and push results back automatically. Without a connected runner, the Checks panel shows the exact CLI command to copy.
- **From MCP & Agent Chat:** Coding agents can call **`run_checks`** (`pageIds?`, `seo?`, `limit?`) explicitly, or pass opt-in `includeChecks: true` (and `seo?: boolean`) to **`recapture_pages`**. Fast visual capture remains the default so tight edit/recapture loops stay quick.

## Privacy and sharing

- Reports stay local under `<outputDir>/<board>/checks/` and are excluded from static exports and hosted pushes by default.
- To upload checks to a hosted board explicitly, pass `shapewall push --include-checks` (or run checks from the hosted UI / MCP via a connected runner).
- Hosted servers never crawl or probe URLs on their own; checks always run on your machine or in CI.
