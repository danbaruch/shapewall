# Sandboxed starter agent

**Experimental.** `shapewall agent sandbox` runs a coding agent inside an isolated container (Docker or Podman) so it can pick up board comments one at a time, work on a dedicated branch, and recapture -- without touching the rest of your machine.

## Why use it

Running an unattended agent against a shared board carries risk: comment text is untrusted input. The starter sandbox wraps every run with:

- **Container isolation:** mounts only a fresh checkout of the target repo (no `~/.ssh`, `~/.aws`, or sibling repos).
- **Network egress allowlist:** model API calls and `git push` happen on the host outside the container; container egress goes through a proxy that allows only the package registry (`registry.npmjs.org:443` by default, or `--registry none`) plus any explicit `--allow-host` entries, while blocking LAN, tailnet, and cloud metadata IPs.
- **Hard budgets:** caps turns (`--max-turns`), tokens (`--max-tokens`), wall-clock time (`--max-minutes`), and disk usage (`--max-disk`).
- **Branch-only output:** commits changes on a dedicated branch and optionally opens a Draft PR (`--pr`) -- never pushes straight to `main`.

## Quick start

```sh
# Run against a local board (one comment, then exit)
npx shapewall agent sandbox watch --once

# Run against a hosted board with a scoped project token
export SHAPEWALL_REMOTE=https://wall.example.com
export SHAPEWALL_TOKEN=swp_...
npx shapewall agent sandbox watch --remote "$SHAPEWALL_REMOTE" --once
```

You can also run a single specific comment by ID:

```sh
npx shapewall agent sandbox run --comment 12
```

## Key options

| Flag                                                 | What it does                                                          |
| ---------------------------------------------------- | --------------------------------------------------------------------- |
| `--once`                                             | Process one ready comment and exit (omit to keep polling in `watch`). |
| `--comment ID`                                       | Run only for a specific comment number (with `run`).                  |
| `--remote URL`                                       | Target a hosted server (uses `SHAPEWALL_TOKEN`).                      |
| `--runtime docker\|podman`                           | Container runtime to use (auto-detected by default).                  |
| `--profile openai-compatible`                        | Model endpoint protocol profile (currently `openai-compatible`).      |
| `--allow-host <host>`                                | Add an allowed HTTPS host to the container egress proxy (repeatable). |
| `--pr`                                               | Push the fix branch and open a Draft PR on GitHub.                    |
| `--max-turns N`, `--max-tokens N`, `--max-minutes N` | Stop the run cleanly if any budget is reached.                        |
| `--trusted <user>`                                   | Only pick up comments authored or triggered by trusted users.         |

## Safety defaults

- Guest comments on share links are always skipped (cannot be opted in, even with `--trust-comment`).
- Sensitive paths (`.github/workflows/`, lockfiles, scripts) are guarded so unexpected changes stop for human review (`needs-human`).
- If a run hits a budget cap, fails checks, or gets stuck, it posts a clear explanation in the comment thread and marks it `needs-human`.

For the full defense-in-depth checklist, see [Agent hardening](agent-hardening.md).
