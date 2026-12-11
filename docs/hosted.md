# Hosted operator guide

**Beta.** The self-hosted team server (`shapewall hosted`) lets you run Shapewall for a whole team on your own machine or server. You get passkey or Tailscale sign-in, workspaces, roles, share links, connected agents, usage tracking, and backups.

Start alone locally with `shapewall serve --open`, switch on tailnet sharing anytime with `shapewall serve --team`, or deploy `shapewall hosted` when you want an always-on server. Explore the hosted console in the live demo: [Usage](/demo/console.html#/w/ws_4c756d000000000000000001/usage) and [Activity](/demo/console.html#/w/ws_4c756d000000000000000001/activity).

## Run it

```sh
shapewall hosted --data ./shapewall-data --origin https://wall.example.com --port 4700
```

| Flag                      | Default                   | What it does                                                                                                                                                                                          |
| ------------------------- | ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--data DIR`              | `./shapewall-hosted-data` | Where the SQLite database and uploaded captures live (`SHAPEWALL_HOSTED_DATA`).                                                                                                                       |
| `--origin URL`            | `http://127.0.0.1:4700`   | Public URL people open (`SHAPEWALL_HOSTED_ORIGIN`).                                                                                                                                                   |
| `--port N`, `--host ADDR` | `4700`, `127.0.0.1`       | Listen address and port.                                                                                                                                                                              |
| `--signup invite\|open`   | `invite`                  | Whether new people need an invite link (`SHAPEWALL_HOSTED_SIGNUP`).                                                                                                                                   |
| `--trust-proxy`           | off                       | Read client IPs from `X-Forwarded-For` behind Caddy or nginx (`SHAPEWALL_HOSTED_TRUST_PROXY=1`).                                                                                                      |
| `--tailscale`             | off                       | Expose over Tailscale Serve with automatic HTTPS.                                                                                                                                                     |
| `--tailnet-sign-in`       | off                       | With `--tailscale`, let invited Tailscale users sign in with their tailnet identity (`SHAPEWALL_HOSTED_TAILNET_SIGN_IN=1`; no passkey needed; never signs in requests from the server's own machine). |

On first start, Shapewall writes a one-time setup link for the first owner account to `<data>/setup-link` (mode `0600`). Print it anytime with:

```sh
shapewall hosted setup-link --data ./shapewall-data
```

## Signing in

Hosted servers support two ways to sign in:

- **Passkeys (default):** Passwordless WebAuthn passkeys plus one-time recovery codes. No passwords are stored.
- **Tailnet sign-in (optional, `--tailnet-sign-in`):** <a id="tailnet-sign-in"></a> People on your Tailscale network sign in automatically through Tailscale Serve headers. Admins still invite each user and assign their role.

<a id="how-the-server-knows-a-request-came-through-tailscale-serve"></a>
Tailscale Serve adds verified identity headers (`Tailscale-User-Login`, `Tailscale-User-Name`) only on loopback connections from your local `tailscaled` daemon. Shapewall accepts those headers only on loopback with `--tailnet-sign-in` enabled, and displays each Tailscale device name (for example `Chrome on Linux · laptop`) in your account's signed-in devices view (capped at 3 concurrent sessions per device/IP, 20 total).

With `--tailnet-sign-in`, you can also invite and join from the terminal:

```sh
shapewall join --remote https://wall.tailnet.ts.net --invite <link-or-code>
shapewall admin projects --remote https://wall.tailnet.ts.net
```

## The solo engine <a id="the-solo-engine"></a>

`shapewall serve` runs the exact same engine locally for one project and one owner, keeping its data in `.shapewall/.engine/` (gitignored):

```sh
shapewall serve --open    # local solo board (listens on 127.0.0.1:4600 at http://<project>-<id>.shapewall.localhost:4600)
shapewall serve --team    # expose the same board over Tailscale to invited teammates
```

<a id="inviting-people-team-mode"></a>
**Team mode (`serve --team`):** Turns on Tailscale Serve for your current project without copying anything or setting up a separate server. Open your workspace's **People** page in Console to create invite links and pick roles (`admin`, `member`, `viewer`; the solo engine keeps you as the sole owner). Run `shapewall serve --team off` to go back to localhost-only.

## Accounts, workspaces and roles

| Role       | What they can do                                                                                                                             |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| **Owner**  | Everything, including deleting the workspace, managing admins and other owners, enabling public projects, and security rules.                |
| **Admin**  | Invite members, manage roles, projects, API tokens, share links, and project guardrails.                                                     |
| **Member** | Comment, reply, resolve/reopen, trigger agents (if project guardrails allow), and connect personal interactive agents (if workspace allows). |
| **Viewer** | Read boards and comments only.                                                                                                               |

**Invites:** Create single-use invite links from your workspace's **People** page in Console. If you set `RESEND_API_KEY` and `SHAPEWALL_EMAIL_FROM`, Shapewall can email invites directly; otherwise copy and send the link yourself.

**Share links:** Admins can turn on share links per workspace in **Settings** (off by default), then create links per project under **Boards & sharing** -- either view-only or with guest comments (clearly labeled as untrusted), with an expiry and optional passcode (8 to 64 characters).

## Projects, tokens and push <a id="projects-tokens-and-push"></a>

Create a project in the Console, mint a project token (`swp_...`) with the scopes you need (`read`, `push`, `reply`, `status`, `claim`), and upload captures from any machine or CI:

```sh
export SHAPEWALL_REMOTE=https://wall.example.com
export SHAPEWALL_TOKEN=swp_...

shapewall push                      # upload all boards in this project
shapewall push --page home,pricing  # upload only changed pages
shapewall push --include-checks     # include local Page Checks reports
```

### Recapture from the board <a id="recapture-from-the-board"></a>

Members can ask for new captures from the board: the camera button in the top bar (in **More** on a phone) offers **All pages**, **This group**, **Selected pages** and **Pages with open comments**, with their page counts. A machine that keeps `shapewall watch --remote` running in the project folder, with a token that has the `push` scope, takes the job, captures just those pages and pushes them. The board shows each page capturing, "Recapturing 3 of 12" with **Cancel**, and the pages that failed.

- **No machine connected:** the board shows the command for the pages you picked, with a Copy button: `npx shapewall push --remote <url> --board <id> --pages "home,pricing" --capture`.
- **One at a time:** a project has one recapture running at once. Asking again while it waits for a machine adds the pages to it; once a machine has it, a new one waits until it ends or is cancelled.
- **Leases:** a machine holds a job for 60 seconds at a time and renews it while it captures. A job nobody takes in 10 minutes, or whose machine goes quiet, ends and says why. Reports after a cancel or an expiry are refused.
- **Who can:** members, admins and owners ask and cancel; viewers and share-link guests cannot. Machines need a token with `push`. Requests, claims, ends and cancels are in the audit log.
- **On by default:** `watch --remote` says so when it starts. Members of the project can then ask that machine to recapture pages from its config and push them. Turn it off with `shapewall watch --remote <url> --no-board-recapture`.
- **Push limit:** a job's page push does not count against the token's hourly push limit (one push per job, from the machine holding its lease); storage limits apply as usual.

<a id="agents-on-a-hosted-board"></a>
<a id="from-your-coding-agent"></a>
Your coding agent can also read and answer comments on a hosted server using the same `SHAPEWALL_REMOTE` and `SHAPEWALL_TOKEN` environment variables (or `shapewall login --remote <url>` + `shapewall agent setup --remote <url>`):

```sh
shapewall comments --remote https://wall.example.com --json
shapewall watch --remote https://wall.example.com --exec "claude -p ..."
shapewall mcp --remote https://wall.example.com
```

## Agents & connected agents <a id="agents"></a> <a id="connected-agents"></a>

On a hosted server, agents run on **your machine** (never inside the hosted server) and connect outbound over HTTPS/WebSocket:

```sh
shapewall agent connect --remote https://wall.example.com --name "Claude (workstation)"
```

- **Two clear roles:** Interactive agents (`Chat & fix`) answer board chat and run **Fix with agent** on a branch. Background watchers (`Watcher`, via `shapewall watch --remote`) pick up queued comments automatically.
- **Who can trigger an agent:** <a id="edits-from-the-board-the-trust-decision"></a> Each agent's **Manage** view sets its audience (`owner`, named `members`, or `trusted`). Each project's **Project guardrails** (`#agent-policy` on the project's **Agents** page) selects trusted roles (`owner`, `admin`, `member`), extra trusted people, and safety/volume caps. Narrowing audience or removing a user immediately cancels any active turn for askers who lost access.
- **What a connected agent can reach:** <a id="what-a-connected-agent-can-reach"></a> Only the project folder where `agent connect` was started. Connected agents start read-and-answer only (`--approvals none`); when file edits are enabled on the agent's machine (`--approvals owner` or `--approvals admins`), edits run on a separate git branch in a clean copy and ask the configured approver before touching files (unless auto-approval is explicitly enabled on both machine and console).
- **Scoped tokens:** <a id="scoped-hosted-agents"></a> For background watchers and CI bots, create a dedicated project token with minimal scopes (`read`, `reply`, `status`, `claim`, `push`) instead of a personal session.
- **Safety for executable files:** <a id="files-that-run-something"></a> Connected agents never run arbitrary scripts from comment text and require approval before editing build scripts, hooks, or workflow files. See [Agent security and sandbox](agent-security.md).
- **Live presence:** Shows who is viewing a board and which agent is currently working on a screen, with one-click **Follow** chips.

## Usage and activity <a id="usage-and-activity"></a>

Open **Usage & activity** in Console to view turn counts, token counts, reported cost (from what each agent reports, never estimated), duration, and outcomes across projects and agents. The workspace **Audit log** records workspace events (invites, role changes, projects, pushes, tokens, share links, and agent connections/settings); account sign-ins appear in your account activity view (and in workspace activity for owners when the server is started with `--owners-see-sign-ins`).

## Tailnet deployment (mode 1) <a id="tailnet-deployment-mode-1"></a>

The simplest way to host for a private team (no public domain or firewall ports needed):

```sh
shapewall hosted --tailscale --tailnet-sign-in --data /var/lib/shapewall
```

Tailscale Serve provides automatic TLS certificates and keeps the server reachable only on your tailnet. If you also want public guest share links while keeping sign-in private to your tailnet, see `shapewall hosted --help` for Funnel options.

<a id="over-ssh"></a>
For a quick temporary look without Tailscale, you can forward the port over SSH: `ssh -L 4700:127.0.0.1:4700 user@server`.

## Own domain deployment (mode 2) <a id="own-domain-deployment-mode-2"></a>

Generate a ready-to-run Docker Compose + Caddy setup:

```sh
shapewall hosted setup --domain wall.example.com --dir ./shapewall-deploy
```

This writes a locked-down `compose.yml`, `Caddyfile`, and `.env` template. Point DNS for `wall.example.com` (and optionally a separate registrable sandbox domain with `--usercontent-domain wall-usercontent.example`, which sets `SHAPEWALL_HOSTED_USERCONTENT_ORIGIN`) at your server and start Caddy + Shapewall.

Optional environment variables:

| Variable                                                                                     | Purpose                                                              |
| -------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| `SHAPEWALL_HOSTED_SECRET` / `_FILE`                                                          | Session signing secret (auto-generated if omitted).                  |
| `SHAPEWALL_HOSTED_USERCONTENT_ORIGIN`                                                        | Separate origin for sandboxed live HTML snapshots.                   |
| `RESEND_API_KEY`, `SHAPEWALL_EMAIL_FROM`                                                     | Send invite emails automatically.                                    |
| `SHAPEWALL_TURNSTILE_SITE_KEY`, `SHAPEWALL_TURNSTILE_SECRET`                                 | Cloudflare Turnstile bot protection on open sign-up and guest links. |
| `SHAPEWALL_HOSTED_TERMS_URL`, `SHAPEWALL_HOSTED_PRIVACY_URL`, `SHAPEWALL_HOSTED_ABUSE_EMAIL` | Legal and abuse links shown in sign-up and footer.                   |

## Moving to a new origin <a id="moving-to-a-new-origin"></a>

Passkeys are bound to the domain they were created on. If you move your server to a new domain, record the move so existing users get one-time rebind links:

```sh
shapewall hosted move-origin --data ./shapewall-data --to https://new-wall.example.com
```

Point DNS and your reverse proxy for both the new and old hostnames at the same server, then restart it with `--origin https://new-wall.example.com --previous-origin https://old-wall.example.com` (or `SHAPEWALL_HOSTED_PREVIOUS_ORIGIN=https://old-wall.example.com`) during the move window so returning users are guided cleanly to the new origin.

## Data, quotas and backups <a id="data-and-backups"></a> <a id="operator-commands-and-quotas"></a> <a id="retention-backup-and-restore"></a>

Everything lives inside `--data`: `shapewall.db` (SQLite) plus uploaded capture files under `files/`. Always use Shapewall's backup commands rather than copying the SQLite file while the server is running:

```sh
shapewall hosted backup --data ./shapewall-data --to ./backups
shapewall hosted restore --from ./backups --data ./shapewall-data-restored
```

`hosted backup --to DIR` writes a timestamped snapshot folder `DIR/shapewall-backup-<timestamp>/`. `hosted restore --from DIR` accepts either the parent directory (restoring the latest valid snapshot) or a specific snapshot directory. Use `--check` for a read-only restore drill.

- **Retention:** Automatic cleanup keeps recent capture history plus any version pinned by an open or resolved comment.
- **Quotas & admin CLI:** Adjust per-workspace storage, project, member, share-link, or push quotas via `<data>/quotas.json` (or `--quotas FILE` / `SHAPEWALL_HOSTED_QUOTAS`, hot-reloaded without restart). Inspect workspaces, manage members/invites/passkeys, suspend abusive workspaces, or export data with `shapewall hosted admin help`.

## Before you invite the team <a id="before-you-invite-the-team"></a> <a id="secrets-logs-and-legal-text"></a>

1. **HTTPS everywhere:** Use `--tailscale` or Caddy/nginx with TLS in front of `--trust-proxy`.
2. **Backups tested:** Run one `shapewall hosted backup --to DIR` and verify a `restore --check` before onboarding teammates.
3. **Health & errors:** Point your uptime probe at `/api/health` and optionally set `SHAPEWALL_ERROR_DSN` ([Monitoring](monitoring.md)).
4. **Signup & share links:** Keep `--signup invite` unless you intentionally want open registration. Turn on share links in Workspace Settings only for workspaces that need guest access.
5. **Secrets & legal:** Keep API keys in environment variables or `0600` files (never logged). If hosting publicly, review the legal templates in the repository under `examples/hosted/legal/` and publish them via `SHAPEWALL_HOSTED_TERMS_URL` and `SHAPEWALL_HOSTED_PRIVACY_URL`.

<a id="what-was-and-was-not-checked-against-real-tailscale"></a>
<a id="moving-a-local-project-into-the-engine-shapewall-migrate"></a>
<a id="move-a-local-project-to-your-team"></a>
<a id="migration-23-and-rollback"></a>
<a id="on-macos-and-windows"></a>
<a id="upgrading-from-older-versions"></a>
