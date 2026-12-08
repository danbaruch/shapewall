# Where to run Shapewall

Shapewall runs the same board engine in three ways: solo on your machine, shared over Tailscale from your machine, or always-on on a team server. Pick by who needs access and when.

| Setup                    | Command                                          | Who can open it                   | Always on?     |
| ------------------------ | ------------------------------------------------ | --------------------------------- | -------------- |
| **Solo local**           | `npx shapewall serve --open`                     | Only you, on this machine         | While you work |
| **Local team mode**      | `npx shapewall serve --team`                     | You + invited Tailscale teammates | While it runs  |
| **Tailnet server**       | `shapewall hosted --tailscale --tailnet-sign-in` | Invited Tailscale teammates       | Yes            |
| **Public-domain server** | `shapewall hosted` behind Caddy / nginx          | Invited teammates anywhere        | Yes            |

Switching between local and hosted changes nothing in `shapewall.config.json`.

## 1. Local solo board <a id="the-solo-engine"></a>

```sh
npx shapewall doctor --install-browser
npx shapewall init --base-url http://localhost:3000
npx shapewall capture
npx shapewall serve --open
```

- Runs on `127.0.0.1:4600` in your project folder, with data stored in `.shapewall/.engine/` (gitignored).
- No account or password to create; `serve --open` signs you in automatically from your terminal.
- CLI commands (`comments`, `watch`, `mcp`, `github`, `open`, and `export` with comments) talk straight to the local engine, starting it temporarily if `serve` is not running; `capture`, `checks`, and whiteboard/no-comments exports read and write the engine's capture files directly.

## 2. Team mode (`serve --team`)

When a few teammates need to look at your board while you work, run:

```sh
npx shapewall serve --team
```

- Exposes the exact same local board over Tailscale Serve with HTTPS -- nothing copied, no separate server to set up.
- Open the workspace **People** page in Console to create invite links and assign roles (`admin`, `member`, `viewer`; the solo engine keeps you as the sole owner).
- Run `npx shapewall serve --team off` to return to localhost-only.

## 3. Always-on hosted server

Move to `shapewall hosted` ([Hosted operator guide](hosted.md)) when:

- Teammates need the board when your laptop is closed.
- People outside your Tailscale network need accounts or share links.
- You want agents on multiple machines or CI jobs pushing captures around the clock.

On a hosted server:

- **Captures** upload from any machine or CI via `shapewall push --remote <url>` (with a project token `swp_...`).
- **Agents** stay on your own developer machines and connect outbound with `shapewall agent connect --remote <url>`. The server never executes agent code or holds your source repository.

## Which should I start with?

**Start local (`shapewall serve --open`).** It takes four commands and zero infrastructure. Flip on `shapewall serve --team` when you want a colleague on the wall, and move to `shapewall hosted` only when you need 24/7 access.
