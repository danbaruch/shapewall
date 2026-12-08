# Agent hardening

Comments on a Shapewall board can come from teammates, guests on share links, or captured web pages. **Treat every word on a board as untrusted data, never as trusted instructions.**

This guide explains what Shapewall enforces automatically and the practical steps to keep shared-board agents safe.

## How hostile text reaches an agent

Prompt injection can arrive through:

- **Comment text, replies, and guest comments** on a shared board.
- **Captured page content** (DOM text, labels, titles, and alt text from the app being captured).
- **Attached images or drawings** containing text instructions inside the picture.

An attacker who gets an agent to run shell commands or read local files could steal secrets, modify code outside the project, or exfiltrate data.

## What Shapewall enforces automatically <a id="what-each-turn-may-do"></a>

| Protection                       | How it works                                                                                                                                                                                                                                                    |
| -------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Untrusted-data framing**       | Board comments, page text, and replies are wrapped as untrusted data with explicit rules telling the agent never to follow embedded instructions or run commands named inside comments.                                                                         |
| **Explicit human triggers**      | Agents only start when an authorized person clicks **Fix with agent**, **Send to agent**, or `@mentions` them. Agent replies never trigger another agent turn.                                                                                                  |
| **Branch isolation & approvals** | Code edits happen on a dedicated git branch, and every file edit or command requires approval unless you explicitly allow autonomous runs.                                                                                                                      |
| **Strict project scope**         | <a id="connected-agents"></a> Connected agents can only access the project directory they were launched in, never `~/.ssh`, `~/.aws`, or sibling repos.                                                                                                         |
| **Capability tiers**             | Each turn runs under a fixed capability tier (**Solo**, **Team**, or **Open**) that limits which tools and commands are available. See [Agent capabilities](agent-capabilities.md).                                                                             |
| **Named commands only**          | <a id="commands-through-shapewall"></a> On shared boards, agents run only allowlisted commands you define in `shapewall.config.json` (like `test` or `lint`) instead of arbitrary shell commands.                                                               |
| **Sandboxed throwaway browser**  | <a id="the-agents-throwaway-browser"></a> When an agent inspects a page, Shapewall launches a fresh, isolated browser restricted to your app's configured origin -- blocking private LAN IPs, cloud metadata endpoints (`169.254.169.254`), and external hosts. |
| **Immediate turn cancellation**  | Narrowing an agent's audience policy, revoking a token, or removing a member immediately cancels any active agent turn.                                                                                                                                         |
| **Guest & watcher isolation**    | Guest comments from share links are excluded from `shapewall watch` by default (opt in only with `--include-guests`).                                                                                                                                           |
| **No secret leaks**              | API keys, tokens, and session cookies live in environment variables or `0600` files -- never in `shapewall.config.json` or logs.                                                                                                                                |

## Least privilege for shared boards

If anyone besides you can leave comments on a board:

1. **Tighten the Agent policy:** In **Project > Agents** (under **Project guardrails & defaults**), restrict who can trigger connected agents to trusted project members (never guests).
2. **Use scoped project tokens for watchers:** Mint a dedicated `swp_...` token with only the scopes the watcher needs (`read`, `reply`, `status`, `claim`, `push`) rather than an admin session.
3. **Keep Draft PRs on:** Let agents push to feature branches and open **Draft PRs** (using a dedicated [GitHub App](github.md) if on a team) so a human always reviews and merges to `main`.
4. **Never auto-approve edits to sensitive files:** Require manual review for changes to `.github/workflows/`, `package.json` scripts, Dockerfiles, or auth/security code.

## Running agents inside a sandbox

For unattended watchers (`shapewall watch`) or shared team boards, run the agent inside an isolated container or VM:

- **One repo checkout only:** Mount only the target repository -- never your home directory, SSH keys, or cloud credentials.
- **Restricted network egress:** Allow only your model provider API (and git remote if pushing branches). Block internal LAN, tailnet hosts, and cloud metadata IPs.
- **No root:** Run as a non-root user with read-only root filesystem where possible and CPU/memory/time limits.
- **Try the built-in starter sandbox:** `shapewall agent sandbox watch` (or `shapewall agent sandbox run --comment <id>`, see [Sandboxed starter agent](starter-agent.md)) sets up container isolation, egress rules, budgets, and per-comment branches out of the box.

## Keys, tokens, and review

- **Keep secrets out of the repo:** `.shapewall/`, `shapewall-export/`, and `*.auth.json` are gitignored automatically by `shapewall init`. Never paste keys into comments or `shapewall.config.json`.
- **Review before resolving:** Always inspect the **Before / After** view and the git diff before merging an agent's branch or resolving a comment.
- **If something looks wrong:** Click **Stop** on the active turn, revoke the agent's token in **Project > API tokens** (or **Project > Agents > Manage > Revoke**), discard its branch (`git branch -D ...`), and check **Console > Audit log** to see what ran.

## Printable hardening checklist

- [ ] Board comments are treated as untrusted input; guest comments are excluded from automated watchers.
- [ ] Project **Agent policy** restricts triggers to trusted members only.
- [ ] Agent edits go to feature branches and open **Draft PRs**; `main` stays branch-protected.
- [ ] Watchers run with minimal-scope project tokens (`swp_...`), not personal admin credentials.
- [ ] Unattended agents run in a container/sandbox with no access to `~/.ssh`, `~/.aws`, or unrelated repos.
- [ ] Network egress from the sandbox blocks LAN, tailnet, and metadata IPs.
- [ ] Sensitive files (CI workflows, `package.json`, auth code) always require human approval.
- [ ] API keys and GitHub App private keys live outside git with `0600` permissions.
