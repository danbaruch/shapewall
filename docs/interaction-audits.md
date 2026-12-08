# Interaction flows and accessibility

Beyond static page captures, Shapewall can step through real user interactions (`checks flow`) and run local axe-core accessibility audits (`checks accessibility`).

## Interaction flows (`shapewall checks flow`)

Write a small JSON flow file describing clicks, fills, and assertions (with optional step timing budgets), then run it against your live app:

```sh
shapewall checks flow --flow-file flows/checkout.json
```

Each step runs in real Chromium (using your configured `auth` session if needed), verifies the optional `ready` selector while staying on the same origin, and records pass/fail status and step duration into **Checks**.

## Accessibility snapshots (`shapewall checks accessibility`)

Run a local axe-core audit on one configured page and viewport (defaults to `desktop`, or override with `--viewport`):

```sh
shapewall checks accessibility --only home
shapewall checks accessibility --only pricing --viewport phone
```

Findings (contrast ratios, missing labels, heading order, keyboard/ARIA issues) appear in **Checks > Issues**, where you can click **Create comment** to hand any issue straight to your coding agent.

## Privacy & limits

Both runners execute locally in your browser against your configured app origin -- nothing is uploaded unless you explicitly run `shapewall push --include-checks`. Local axe-core checks catch automated rule violations quickly, not manual screen-reader or keyboard UX testing.
