# Manual installation updates

Shapewall never auto-updates in the background. You decide when to upgrade.

## Check your running version

- **CLI:** `npx shapewall --version`
- **Board / Console:** Open **Profile > About Shapewall and updates** (or the **About Shapewall** link in the Console footer) to see the running version -- and, when an operator has configured `SHAPEWALL_UPDATE_HELPER`, check for or apply an update.

## Update a project install

```sh
npm install --save-dev shapewall@latest
```

If you run Shapewall ad-hoc with `npx`, clear the cached version with `npx shapewall@latest <command>`.

## Update a git clone or self-hosted server

```sh
git fetch origin --tags
git checkout v1.3.3          # pick the release tag you want
npm ci
npm run build
```

Then restart your `shapewall serve` or `shapewall hosted` process (for hosted servers, always take a backup first with `shapewall hosted backup --to DIR`).

## Optional update helper

Operators of managed `shapewall serve` installations can wire an explicit update script via `SHAPEWALL_UPDATE_HELPER` (and optional `SHAPEWALL_UPDATE_RESTART` / `SHAPEWALL_UPDATE_TOKEN`) so **About Shapewall and updates** can trigger your controlled deployment script on demand (not used by `shapewall hosted`, which is updated by installing the new version or rebuilding its container and restarting). Without `SHAPEWALL_UPDATE_HELPER` set, the board stays strictly read-only about updates.
