# Manual installation updates

Shapewall never auto-updates in the background. You decide when to upgrade.

## Check your running version

- **CLI:** `npx shapewall --version`
- **Board:** Click the version number in the bottom-left corner (or **Profile > About & Updates**) to see the running version and check if a newer release is available on GitHub.

## Update a project install

```sh
npm install --save-dev shapewall@latest
```

If you run Shapewall ad-hoc with `npx`, clear the cached version with `npx shapewall@latest <command>`.

## Update a git clone or self-hosted server

```sh
git fetch origin --tags
git checkout v1.2.6          # pick the release tag you want
npm ci
npm run build
```

Then restart your `shapewall serve` or `shapewall hosted` process (for hosted servers, always take a backup first with `shapewall hosted backup`).

## Optional update helper

Operators of self-hosted servers can wire an explicit update script via `SHAPEWALL_UPDATE_HELPER` (and optional `SHAPEWALL_UPDATE_RESTART` / `SHAPEWALL_UPDATE_TOKEN`) so **About & Updates** can trigger your controlled deployment script on demand. Without `SHAPEWALL_UPDATE_HELPER` set, the board stays strictly read-only about updates.
