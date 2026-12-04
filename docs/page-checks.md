# Page checks

Run `shapewall checks` (or click **Run checks** in the board's **Checks** panel) to audit your real running app across four areas:

- **Reliability:** broken pages, console errors, and failed network requests.
- **Performance:** local Lighthouse scores and Core Web Vitals (`LCP`, `TBT`, `CLS`).
- **Accessibility:** axe-core checks for contrast, labels, headings, and keyboard issues.
- **SEO & social:** missing titles or meta descriptions, duplicates across pages, `robots.txt` blocks, canonicals, and broken share images.

Checks run locally in your browser against your app -- nothing is sent to external servers, and pages marked `"seo": { "indexable": false }` are skipped for SEO.

## Run from the CLI

```sh
shapewall checks run                   # reliability + SEO + accessibility
shapewall checks run --no-seo          # skip SEO probes
shapewall checks lighthouse            # local Lighthouse performance audit
shapewall checks accessibility         # axe-core accessibility snapshot
shapewall checks flow flows/signup.json # scripted interaction flow audit
```

See [Lighthouse audits](performance.md) and [Interaction flows and accessibility](interaction-audits.md) for performance budgets and flow files.

## Reading the Checks panel

Open **Checks** from the top toolbar (or the phone **More** menu):

- **Summary tiles:** Click **Reliability**, **Performance**, **Accessibility**, or **SEO** to filter issues by category.
- **Issues tab:** Ranked findings across every page and viewport, actionable items first. Click **Create comment** on any finding to turn it into an instruction for your coding agent.
- **Pages tab:** One card per page and device with pass/warn counts and headline scores.
- **SEO tab:** Public indexable count, missing/duplicate titles and descriptions, Google search preview, and share-card preview per page.
- **Performance tab:** Lighthouse scores, `LCP` / `TBT` / `CLS` metrics, and budget bars.
- **History tab:** Compare the latest audit against earlier runs (falls back cleanly to a slider on narrow screens).

## Privacy and sharing

- Reports stay local under `<outputDir>/<board>/checks/` and are excluded from static exports and hosted pushes by default.
- To upload checks to a hosted board explicitly, pass `shapewall push --include-checks`.
- Hosted servers only display uploaded check artifacts; they never crawl or probe URLs on their own.
