// Which ACP agents are installed on this machine, for the one-click Connect
// in an unconnected chat panel and the startup line of `shapewall serve`.
//
// Only PATH lookups: nothing is started, installed or downloaded here. Each
// agent is offered in the restricted form of the Settings > Agent buttons
// (client/src/settings/AgentSettings.jsx, docs/agent-hardening.md), and the
// command is this fixed list's, never one the board sends. The result is
// shown only on the token-protected settings route (src/agent/settings-routes.js)
// and in the terminal that runs `shapewall serve`.

import { spawnSync } from 'node:child_process'
import { lookupProgram } from '../../which.js'
import { loginHint } from './command.js'

// adapter: the program that speaks ACP. cli: the agent's own CLI, which on
// its own is not enough when an adapter is needed (Claude Code, Codex).
export const KNOWN_AGENTS = [
  {
    id: 'claude',
    label: 'Claude Code',
    adapter: 'claude-agent-acp',
    command: 'claude-agent-acp',
    cli: 'claude',
    install: 'npm install -g @agentclientprotocol/claude-agent-acp',
  },
  {
    id: 'codex',
    label: 'Codex',
    adapter: 'codex-acp',
    command: 'codex-acp',
    cli: 'codex',
    install: 'npm install -g @agentclientprotocol/codex-acp',
  },
  {
    id: 'goose',
    label: 'goose',
    adapter: 'goose',
    command: 'goose acp --with-builtin developer',
    cli: 'goose',
    install: null,
  },
  {
    id: 'antigravity',
    label: 'Antigravity',
    adapter: 'agy',
    command: 'agy acp --sandbox',
    cli: 'agy',
    install: null,
  },
  {
    id: 'gemini',
    label: 'Gemini CLI',
    adapter: 'gemini',
    command: 'gemini --acp',
    cli: 'gemini',
    install: 'npm install -g @google/gemini-cli',
  },
]

// [{ id, label, command, state, path, install, login }] for the agents
// found; agents with neither the adapter nor the CLI are left out. state:
// 'ready' (Connect works), 'needs-adapter' (the CLI without its ACP
// adapter), 'needs-shell' (Windows: only a .cmd/.bat wrapper, which needs a
// shell Shapewall never uses; point Settings > Agent at node and the
// adapter's script instead). Absolute PATH entries only (src/which.js).
export function detectAgents(env = process.env, { platform = process.platform } = {}) {
  const found = []
  for (const agent of KNOWN_AGENTS) {
    const adapter = lookupProgram(agent.adapter, env, { platform })
    const cli = agent.cli === agent.adapter ? adapter : lookupProgram(agent.cli, env, { platform })
    if (!adapter && !cli) continue
    const state = adapter?.runnable ? 'ready' : adapter ? 'needs-shell' : 'needs-adapter'
    found.push({
      id: agent.id,
      label: agent.label,
      command: agent.command,
      state,
      path: (adapter || cli).path,
      install: state === 'needs-adapter' ? agent.install : null,
      login: loginHint(agent.command.split(' ')),
    })
  }
  return found
}

// Fast local login check for CLIs that expose a non-network status command.
// Fails open (returns { ok: true }) on unknown output, timeouts or missing
// CLIs so mocked test binaries and other agents are never blocked.
export function checkCliAuth(kind, env = process.env, { platform = process.platform, timeoutMs = 2000 } = {}) {
  if (env?.SHAPEWALL_SKIP_AUTH_CHECK === '1') return { ok: true, hint: null }
  if (kind === 'claude') {
    const cli = lookupProgram('claude', env, { platform })
    if (!cli?.runnable) return { ok: true, hint: null }
    try {
      const res = spawnSync(cli.path, ['auth', 'status'], { env, encoding: 'utf8', timeout: timeoutMs })
      if (res.stdout) {
        const parsed = JSON.parse(res.stdout)
        if (parsed && parsed.loggedIn === false)
          return { ok: false, hint: 'Claude Code is not logged in on this machine. Run `claude` in a terminal and use /login.' }
      }
    } catch {
      /* fail open */
    }
    return { ok: true, hint: null }
  }
  if (kind === 'codex') {
    const cli = lookupProgram('codex', env, { platform })
    if (!cli?.runnable) return { ok: true, hint: null }
    try {
      const res = spawnSync(cli.path, ['login', 'status'], { env, encoding: 'utf8', timeout: timeoutMs })
      const out = `${res.stdout || ''}\n${res.stderr || ''}`
      if (/not logged in/i.test(out)) return { ok: false, hint: 'Codex is not logged in on this machine. Run `codex login` in a terminal.' }
    } catch {
      /* fail open */
    }
    return { ok: true, hint: null }
  }
  return { ok: true, hint: null }
}
