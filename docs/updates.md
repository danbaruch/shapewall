# Updating Shapewall

Shapewall never installs an update by itself. It tells you when a newer version is out, and you decide when to upgrade.

## Check your running version

- **CLI:** `npx shapewall --version` or `shapewall update --check`
- **Board / Console:** Open **About Shapewall and updates** from your profile menu (or the Console footer) to see the running version.

## Update from the CLI (`shapewall update`)

Run `shapewall update` in your terminal to check npm for a newer release and upgrade automatically when installed via npm (global or project `devDependencies`, matching your npm prefix or `pnpm`/`yarn` lockfile). For git checkouts, `npx`, and containers, it prints the exact commands to run without modifying your checkout.

- `shapewall update --check` checks npm and prints whether a newer version is available without installing anything.
- `shapewall update --dry-run` shows the exact command that would run.
- Long-running terminal commands (`serve`, `watch`, `hosted`, `agent connect`) also print a one-line stderr hint using a 24-hour local cache when a newer release is out (off in CI, `--json`, `mcp`, or with `SHAPEWALL_UPDATE_CHECK=off`).
- When a connected agent (`shapewall agent connect`) is running an older CLI than its hosted server, both the agent's terminal log and its Manage screen in the Console highlight the version drift.

## Update available

When a newer version is published, the person who runs Shapewall sees a small dot on their avatar and an **Update available** row at the top of the profile menu, on the board and in the local Console. On a local `shapewall serve` board that is whoever opened the owner link. On a team server (`shapewall hosted`) and the solo engine (`serve --engine hosted`), it is a workspace's owners and admins, on that workspace's boards and in the Console; members, viewers, share-link guests and API tokens get nothing. Nobody else sees it, and nothing shows when you are up to date or the check has not answered. A static export or the public demo makes no update requests at all.

The row opens **About Shapewall and updates** on what changed: the version jump, a **What's new** link to the [release notes](https://github.com/danbaruch/shapewall/releases), and the commands to run for your install type, each with a Copy button. On a hosted server the dialog opens on the hosted steps (back up first); a hosted server never installs an update itself.

### What the check sends

The Shapewall server (never your browser) asks the public npm registry for the latest published version number: one `GET https://registry.npmjs.org/shapewall/latest`, with no cookies, no query and a generic `User-Agent: shapewall/<version>`. Nothing about you, your boards or your project is sent. It asks at most once a day, only after the owner opens a page that reads the update status, and keeps the answer in memory. A failed or slow check (5 second limit) shows nothing and is tried again after an hour.

| Variable                        | Default                                       | What it does                                                                            |
| ------------------------------- | --------------------------------------------- | --------------------------------------------------------------------------------------- |
| `SHAPEWALL_UPDATE_CHECK`        | on                                            | `off` (or `0`, `false`, `no`) turns the check off. Nothing is sent and no signal shows. |
| `SHAPEWALL_UPDATE_REGISTRY_URL` | `https://registry.npmjs.org/shapewall/latest` | Where to ask (http or https), for a registry mirror or a test fixture.                  |

Under `node --test` or `NODE_ENV=test` the check is off unless `SHAPEWALL_UPDATE_REGISTRY_URL` is set, so tests never reach the network.

## Update a project install

```sh
npm install --save-dev shapewall@latest
```

Then restart `shapewall serve`. If you run Shapewall ad-hoc with `npx`, clear the cached version with `npx shapewall@latest <command>`.

## Update a git clone

```sh
git fetch origin --tags
git checkout v1.6.2          # the release tag you want
npm ci
npm run build
```

Then restart your `shapewall serve` process.

## Update a hosted server

Always take a backup first:

```sh
npx shapewall hosted backup --to ./shapewall-backups
npm install shapewall@latest
```

Then restart `shapewall hosted` (or rebuild its container and restart it). A git clone of a hosted server updates as above, after the backup.
