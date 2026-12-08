# Agent capabilities

Every agent turn in Shapewall runs under a fixed capability tier based on who triggered it and how the board is shared. This keeps solo work fast while locking down shared team boards.

## Three tiers

| Tier     | When it applies                                                                               | Typical setup                                                                                    |
| -------- | --------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| **Solo** | Your own local board (`shapewall serve`) or a connected agent restricted to only you.         | Fast local iteration with branch edits and approval prompts.                                     |
| **Team** | A shared board (`serve --team` or `shapewall hosted`) triggered by trusted workspace members. | Scoped project access, allowlisted commands, branch + Draft PR workflow.                         |
| **Open** | Any board where less-trusted users or untrusted thread context is present.                    | Tightest sandbox: every file edit and allowlisted command asks approval; no shell or extensions. |

## What each tier gets

| Capability                                | Solo                                      | Team                                           | Open                                                              |
| ----------------------------------------- | ----------------------------------------- | ---------------------------------------------- | ----------------------------------------------------------------- |
| Read board, comments & screenshots        | Yes                                       | Yes                                            | Yes                                                               |
| Edit files on a branch (fix/local paths)  | Yes (with approval; off on hosted chat)   | Yes (with approval; off on hosted chat)        | Yes on fix/local paths with approval (off on hosted chat)         |
| Run allowlisted named commands            | Yes                                       | Yes (no per-command approval by default)       | Yes on fix/local paths (every command asks approval; network off) |
| Sandboxed shell commands                  | On by default (when OS sandbox available) | Off by default (opt-in: `trust-team-shell on`) | No                                                                |
| Throwaway browser check (app origin only) | Yes                                       | Yes (no saved profiles unless opted in)        | Fix/local paths only (Chromium sandbox on; no logins/private LAN) |
| Custom skills / MCP extensions            | Opt-in (`agent-config`, Claude Code)      | Opt-in (`extensionsFor` trusted turns only)    | No                                                                |

## Named commands

On shared boards, define safe, named commands in `shapewall.config.json` instead of giving an agent open shell access:

```json
{
  "commands": {
    "test": "npm test",
    "lint": "npm run lint",
    "build": "npm run build"
  }
}
```

The agent can run `test`, `lint`, or `build` through Shapewall without being able to invent arbitrary shell commands or pass shell metacharacters.

## Sandboxed browser

When an agent inspects your running app, Shapewall opens a fresh throwaway browser restricted to your configured `baseUrl` origin. Requests to localhost services on other ports, LAN/tailnet IPs, cloud metadata endpoints, and external sites are blocked automatically.

## Extensions (skills & MCP servers) <a id="extensions"></a>

You can optionally point a connected agent at a dedicated config folder (`shapewall agent set agent-config <DIR>`) containing its own `skills/<name>/SKILL.md` files and stdio MCP servers (`.claude.json`). Shapewall never reads your personal `~/.claude` folder for shared-board agents, and automatically disables extensions on untrusted threads.

## Inspecting or changing rules <a id="see-what-it-can-do"></a> <a id="change-a-line"></a>

- **See what an agent can do:** Open **Project > Agents** on hosted boards (or **Console > Agents** locally) to see each agent's role (`Chat & fix` vs `Watcher`), allowed audience, and active permissions.
- **Change who can trigger or limit an agent:** Click **Manage** on an agent card for per-agent audience, approvals, and sparse **Safety & behavior** overrides (only the person who connected the agent may loosen safety/limits; admins/owners may only tighten), or open **Project guardrails & defaults** (`#agent-policy`) under **Project > Agents**. Narrowing audience/trust cancels active turns for askers who lost access immediately; capability and limit updates apply to subsequent turns.
