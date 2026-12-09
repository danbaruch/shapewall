# Agent security and sandbox

Comments on a Shapewall board can come from teammates, guests on share links, or captured web pages. **Treat every word on a board as untrusted data, never as trusted instructions.**

This guide covers what Shapewall enforces automatically, how capability tiers limit each turn, and how to run unattended agents inside a container sandbox.

## How hostile text reaches an agent

Prompt injection can arrive through comment text, replies, guest comments, captured DOM text (labels, titles, alt text), or text embedded inside attached images and drawings. An attacker who tricks an unrestricted agent into running shell commands or reading outside the project could steal secrets, tamper with code, or exfiltrate data.

## Built-in defenses <a id="what-each-turn-may-do"></a>

| Protection                       | How it works                                                                                                                                                                                                                                   |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Untrusted-data framing**       | Board comments, page text, and replies are wrapped as untrusted data telling the agent never to follow embedded instructions or run commands quoted in comments.                                                                               |
| **Explicit human triggers**      | Agents only run when an authorized person clicks **Fix with agent**, **Send to agent**, or `@mentions` them. Agent replies never trigger another turn.                                                                                         |
| **Branch isolation & approvals** | Code edits run on a dedicated branch, and file edits or commands pause for approval unless you explicitly allow autonomous runs.                                                                                                               |
| **Strict project scope**         | <a id="connected-agents"></a> Connected agents stay inside the project directory they were launched in -- never `~/.ssh`, `~/.aws`, or sibling repos.                                                                                          |
| **Named commands only**          | <a id="commands-through-shapewall"></a> On shared boards, agents run only allowlisted commands you define in `shapewall.config.json` instead of arbitrary shell commands.                                                                      |
| **Sandboxed throwaway browser**  | <a id="the-agents-throwaway-browser"></a> When an agent inspects your running app, Shapewall opens a fresh browser locked to your configured `baseUrl` origin -- blocking other localhost ports, LAN/tailnet IPs, metadata IPs, and web hosts. |
| **Immediate turn cancellation**  | Narrowing an agent's audience policy, revoking a token, or removing a member immediately cancels active turns for askers who lost access.                                                                                                      |
| **Guest & watcher isolation**    | Guest comments on share links are excluded from `shapewall watch` by default (opt in only with `--include-guests`) and never processed by `agent sandbox`.                                                                                     |
| **No secret leaks**              | API keys, tokens, and session cookies live in environment variables or `0600` files -- never in `shapewall.config.json` or logs.                                                                                                               |

## Capability tiers <a id="capability-tiers"></a>

Every agent turn runs under one of three fixed tiers, set by who wrote the text it reads:

- **Solo**: only the agent's owner wrote it, on an agent only they use.
- **Team**: only people its machine trusts (its team) wrote it.
- **Open**: anyone else wrote some of it: a guest, another member, a mixed thread.

A **maximum trust tier** (in a project's guardrails, or on one agent in its Manage view) holds every turn at or below that tier: with Team, even its owner's turns get the Team column. It never adds anything the agent's machine does not allow.

| Capability                                | **Solo** (local board or owner-only)      | **Team** (trusted workspace members)           | **Open** (less-trusted or mixed threads)                          |
| ----------------------------------------- | ----------------------------------------- | ---------------------------------------------- | ----------------------------------------------------------------- |
| Read board, comments & screenshots        | Yes                                       | Yes                                            | Yes                                                               |
| Edit files on a branch (fix/local paths)  | Yes (with approval; off on hosted chat)   | Yes (with approval; off on hosted chat)        | Yes on fix/local paths with approval (off on hosted chat)         |
| Run allowlisted named commands            | Yes                                       | Yes (no per-command approval by default)       | Yes on fix/local paths (every command asks approval; network off) |
| Sandboxed shell commands                  | On by default (when OS sandbox available) | Off by default (opt-in: `trust-team-shell on`) | No                                                                |
| Throwaway browser check (app origin only) | Yes                                       | Yes (no saved profiles unless opted in)        | Fix/local paths only (Chromium sandbox on; no logins/private LAN) |
| Custom skills / MCP extensions            | Opt-in (`agent-config`, Claude Code)      | Opt-in (`extensionsFor` trusted turns only)    | No                                                                |

### Named commands

Define safe, named commands in `shapewall.config.json` so shared-board agents can run checks without arbitrary shell access:

```json
{
  "commands": {
    "test": "npm test",
    "lint": "npm run lint",
    "build": "npm run build"
  }
}
```

### Extensions (skills & MCP servers) <a id="extensions"></a>

You can point a connected agent at a dedicated folder (`shapewall agent set agent-config <DIR>`) holding its own `skills/<name>/SKILL.md` files and stdio MCP config (`.claude.json`). Shapewall never reads your personal `~/.claude` folder for shared-board agents and disables extensions automatically on untrusted threads.

### Inspecting & changing rules <a id="see-what-it-can-do"></a> <a id="change-a-line"></a>

Open your project's **Agents** page to see each agent's role (`Chat & fix` vs `Watcher`), audience, and active limits. Use an agent's **Manage** view for per-agent audience, approvals, and sparse safety overrides (only the person who connected an agent may loosen its safety or limits; admins and owners may only tighten them), or edit **Project guardrails** for the rules of that project (each project has its own). The shell, browser and draft switches there are limits: they can turn off what an agent's machine allows, never turn on what it does not, and each shows what is in effect next to it. Narrowing audience or trust cancels active turns immediately; other limit updates apply on the next turn.

## Least privilege for shared boards

1. **Restrict who can trigger agents:** Limit triggers to trusted project members (never guests) in project agent guardrails.
2. **Use scoped project tokens for watchers:** Mint a `swp_...` token with only the scopes needed (`read`, `reply`, `status`, `claim`, `push`) instead of an admin session.
3. **Keep Draft PRs on:** Push fixes to feature branches and open **Draft PRs** (using a dedicated [GitHub App](github.md) on teams) with `main` branch-protected.
4. **Guard sensitive files:** Require manual approval for edits to `.github/workflows/`, `package.json` scripts, Dockerfiles, and auth/security code.

## Sandboxed starter agent (experimental) <a id="sandboxed-starter-agent"></a>

`shapewall agent sandbox` runs an unattended coding agent inside an isolated Docker or Podman container so it can work through queued comments one at a time without touching the rest of your machine:

- **Container isolation:** mounts only a fresh checkout of the target repo (no `~/.ssh`, `~/.aws`, or sibling repos).
- **Host-side model & push + egress proxy:** model API calls and `git push` run on the host outside the container; container egress goes through a proxy allowing only the package registry (`registry.npmjs.org:443` by default, or `--registry none`) plus explicit `--allow-host` entries, blocking LAN, tailnet, and metadata IPs.
- **Hard budgets & branch-only output:** caps turns (`--max-turns`), tokens (`--max-tokens`), wall-clock time (`--max-minutes`), and disk (`--max-disk`), committing to a dedicated branch (with optional Draft PR via `--pr`).

```sh
# Local board: process one ready comment and exit (omit --once to keep polling)
npx shapewall agent sandbox watch --once

# Single specific comment
npx shapewall agent sandbox run --comment 12

# Hosted board with a scoped project token
export SHAPEWALL_REMOTE=https://wall.example.com
export SHAPEWALL_TOKEN=swp_...
npx shapewall agent sandbox watch --remote "$SHAPEWALL_REMOTE" --once
```

| Flag                                                 | What it does                                                          |
| ---------------------------------------------------- | --------------------------------------------------------------------- |
| `--once`                                             | Process one ready comment and exit (omit to keep polling in `watch`). |
| `--comment ID`                                       | Run only for a specific comment number (with `run`).                  |
| `--remote URL`                                       | Target a hosted server (uses `SHAPEWALL_TOKEN`).                      |
| `--runtime docker\|podman`                           | Container runtime to use (auto-detected by default).                  |
| `--profile openai-compatible`                        | Model endpoint protocol profile (currently `openai-compatible`).      |
| `--allow-host <host>`                                | Add an allowed HTTPS host to the container egress proxy (repeatable). |
| `--pr`                                               | Push the fix branch and open a Draft PR on GitHub.                    |
| `--max-turns N`, `--max-tokens N`, `--max-minutes N` | Stop cleanly if any budget is reached.                                |
| `--trusted <user>`                                   | Only pick up comments authored or triggered by trusted users.         |

Guest comments on share links are always skipped (cannot be opted in). Sensitive paths (`.github/workflows/`, lockfiles, scripts) stop for human review (`needs-human`). Run `npx shapewall agent sandbox doctor` to verify container runtime and config readiness.

## If something looks wrong

Click **Stop** on the active turn, revoke the agent's token in project **API tokens** (or revoke the agent in its **Manage** view), discard its branch (`git branch -D ...`), and inspect the **Audit log**. Keep secrets out of git (`.shapewall/`, `shapewall-export/`, and `*.auth.json` are gitignored by `shapewall init`).

## Printable hardening checklist

- [ ] Board comments are treated as untrusted input; guest comments are excluded from automated watchers.
- [ ] Project agent guardrails restrict triggers to trusted members only.
- [ ] Agent edits go to feature branches and open **Draft PRs**; `main` stays branch-protected.
- [ ] Watchers use minimal-scope project tokens (`swp_...`), not personal admin credentials.
- [ ] Unattended agents run in a container/sandbox with no access to `~/.ssh`, `~/.aws`, or unrelated repos.
- [ ] Sandbox egress blocks LAN, tailnet, and cloud metadata IPs.
- [ ] Sensitive files (CI workflows, `package.json`, auth code) always require human approval.
- [ ] API keys and GitHub App private keys live outside git with `0600` permissions.
