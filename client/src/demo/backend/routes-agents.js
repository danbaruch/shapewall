// The demo console's Agents page: the same answers the local installation's
// agent settings give (src/agent/settings-routes.js view), from sample data,
// so the page is the real one (settings/AgentsCard.jsx, AgentSettings.jsx).
//
// What works in the browser works: the default agent (the board chat follows
// it), Test connection on a scripted agent (a scripted success), and Remove
// and Connect on the two scripted agents, and Edit (a name, a built-in icon
// and a colour for a scripted agent; no uploaded picture, there is no
// computer to keep it on). Reset puts all of it back. Anything
// that would run a command or save an endpoint on a computer answers
// `{ demoNote }` instead, which the page shows as a neutral note.
//
// Every name, folder and address here is fictional.

import { cleanAgentName, isAgentTint, isBuiltInIcon } from '../../../../src/agent/identity.js'
import { logoForAgent } from '../../../../src/agent/agent-logos.js'
import { isAudienceWidening, roleAtLeast } from '../../../../src/shared/permissions.js'
import { DEMO_AGENTS, demoAgentState, fail } from './util.js'
import { demoWorld } from '../world.js'
import { WORKSPACE_ID } from '../fixtures.js'
import { usageAgents } from '../usage/world.js'

export const DEMO_NOTE = 'In the demo nothing runs on a computer. On your install this connects the agent.'
const SAVE_NOTE = 'In the demo nothing is saved on a computer. On your install this saves the endpoint and chat uses it.'
const KEEP_ONE = 'The demo keeps one agent connected, so the board chat has someone to answer. Connect another one first.'

// The agents Shapewall knows how to run (src/agent/acp/detect.js
// KNOWN_AGENTS; test/demo-backend.test.js checks they match), after the two
// scripted ones.
export const DEMO_KNOWN = [
  ...DEMO_AGENTS.map(({ id, label }) => ({ id, label, adapter: null, cli: null, install: null, logo: null })),
  ...[
    {
      id: 'claude',
      label: 'Claude Code',
      adapter: 'claude-agent-acp',
      cli: 'claude',
      install: 'npm install -g @agentclientprotocol/claude-agent-acp',
    },
    { id: 'codex', label: 'Codex', adapter: 'codex-acp', cli: 'codex', install: 'npm install -g @agentclientprotocol/codex-acp' },
    { id: 'goose', label: 'goose', adapter: 'goose', cli: 'goose', install: null },
    { id: 'antigravity', label: 'Antigravity', adapter: 'agy', cli: 'agy', install: null },
    { id: 'gemini', label: 'Gemini CLI', adapter: 'gemini', cli: 'gemini', install: 'npm install -g @google/gemini-cli' },
    // Their product marks, as on a real install (src/agent/agent-logos.js).
  ].map((agent) => ({ ...agent, logo: logoForAgent(agent.id) })),
]
// What this pretend computer has on its PATH: Codex ready to connect, Claude
// Code without its adapter; goose and Gemini CLI are not installed.
const DETECTED = [
  { id: 'codex', label: 'Codex', command: 'codex-acp', state: 'ready', install: null },
  {
    id: 'claude',
    label: 'Claude Code',
    command: 'claude-agent-acp',
    state: 'needs-adapter',
    install: 'npm install -g @agentclientprotocol/claude-agent-acp',
  },
]
// The fictional project folder: the demo world's (world.js).
export const demoSource = () => demoWorld().source
export const DEMO_ENDPOINT = { baseUrl: 'https://api.example.com/v1', model: 'example-model', label: 'Example endpoint' }

// ---- Per-agent settings, by the server's rules -------------------------------------
// src/hosted/agent-policy.js (DEFAULT_AGENT_SETTINGS, cleanAgentSettings,
// effectiveAgentSettings, isAgentSettingsLoosening) and agents.js setSettings,
// in a form the browser can load (the server's file needs Node).
// test/demo-backend.test.js checks they agree with the server's.
export const DEMO_AGENT_SETTINGS = {
  maxTier: 'solo',
  shell: true,
  browser: true,
  draftPr: true,
  onlyMentions: false,
  dailyClaims: 50,
  maxOpenClaims: 3,
  dailyTurns: 200,
}
const SETTING_LIMITS = { dailyClaims: 10000, maxOpenClaims: 100, dailyTurns: 100000 }
// src/agent/capabilities.js TIERS: "open" is the narrowest, "solo" the widest.
const TIER_RANK = { open: 0, team: 1, solo: 2 }
const narrowestTier = (...tiers) => tiers.reduce((low, tier) => ((TIER_RANK[tier] ?? 0) < (TIER_RANK[low] ?? 0) ? tier : low))

// What a project gives its agents when they set nothing of their own.
export const projectAgentDefaults = (policy) =>
  Object.fromEntries(Object.keys(DEMO_AGENT_SETTINGS).map((key) => [key, policy?.[key] ?? DEMO_AGENT_SETTINGS[key]]))

// The keys a change sends, checked; null clears that key's override.
export function cleanDemoAgentSettings(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) fail(400, 'invalid_settings', 'Expected an agent settings object.')
  const out = {}
  if (input.maxTier !== undefined) {
    if (input.maxTier !== null && !Object.hasOwn(TIER_RANK, input.maxTier)) fail(400, 'invalid_settings', 'maxTier: solo, team or open.')
    out.maxTier = input.maxTier
  }
  for (const key of ['onlyMentions', 'draftPr', 'shell', 'browser']) {
    if (input[key] === undefined) continue
    if (input[key] !== null && typeof input[key] !== 'boolean') fail(400, 'invalid_settings', `Invalid ${key}.`)
    out[key] = input[key]
  }
  for (const [key, max] of Object.entries(SETTING_LIMITS)) {
    if (input[key] === undefined) continue
    if (input[key] !== null && (!Number.isInteger(input[key]) || input[key] < 0 || input[key] > max))
      fail(400, 'invalid_settings', `Invalid ${key}.`)
    out[key] = input[key]
  }
  return out
}

// What applies to the agent: its own values over the project's, and for the
// safety keys never wider than the project's.
export function effectiveDemoAgentSettings(defaults, own = {}) {
  const pick = (key) => (Object.hasOwn(own, key) ? own[key] : defaults[key])
  return {
    maxTier: narrowestTier(defaults.maxTier, own.maxTier ?? DEMO_AGENT_SETTINGS.maxTier),
    shell: defaults.shell !== false && (own.shell ?? true) !== false,
    browser: defaults.browser !== false && (own.browser ?? true) !== false,
    draftPr: pick('draftPr'),
    onlyMentions: pick('onlyMentions'),
    dailyClaims: pick('dailyClaims'),
    maxOpenClaims: pick('maxOpenClaims'),
    dailyTurns: pick('dailyTurns'),
  }
}

export function isDemoSettingsLoosening(before, after) {
  if ((TIER_RANK[after.maxTier] ?? 2) > (TIER_RANK[before.maxTier] ?? 2)) return true
  if (!before.shell && after.shell) return true
  if (!before.browser && after.browser) return true
  if (before.draftPr && !after.draftPr) return true
  if (before.onlyMentions && !after.onlyMentions) return true
  if (after.dailyClaims > before.dailyClaims) return true
  if (after.maxOpenClaims > before.maxOpenClaims) return true
  if (after.dailyTurns > before.dailyTurns) return true
  return false
}

// The overrides after a change: null clears a key, and a value equal to what
// the agent would inherit is no override at all (it keeps following the
// project when the project changes).
export function nextDemoOverrides(stored, changes, defaults) {
  const next = { ...stored }
  for (const [key, value] of Object.entries(changes)) {
    if (value === null) delete next[key]
    else next[key] = value
  }
  for (const key of Object.keys(next)) if (next[key] === defaults[key]) delete next[key]
  return next
}

export function agentRoutes(ctx) {
  const { state, iso, now, inWorkspace, projectIn, userById, roleOf, audit } = ctx
  const isScripted = (id) => DEMO_AGENTS.some((agent) => agent.id === id)
  // The names and icons given on this page stay through the other changes.
  const write = (next) => {
    state.agents = { default: next.default, removed: next.removed, ...(state.agents?.identity ? { identity: state.agents.identity } : {}) }
  }

  // ---- Hosted console demo agents (/api/workspaces/:ws/agents...) -----------
  // Backed by the 4 fictional hosted agents in usage/world.js and their API
  // tokens in state.tokens, with edits persisted in state.hostedAgents.
  const HOSTED_OPTIONS = {
    audiences: ['owner', 'members', 'trusted'],
    approvalRules: ['ask', 'auto'],
    approvalRoles: ['admin', 'owner'],
    kinds: ['watcher', 'claude', 'codex', 'goose', 'antigravity', 'gemini', 'custom'],
  }
  const ensureHostedAgents = () => {
    if (!state.hostedAgents) {
      const defaults = {}
      const items = usageAgents().map((seed) => {
        if (!defaults[seed.projectId]) defaults[seed.projectId] = seed.id
        const interactive = seed.kind !== 'custom' && seed.kind !== 'watcher'
        return {
          id: seed.id,
          workspaceId: WORKSPACE_ID,
          projectId: seed.projectId,
          tokenId: seed.token.id,
          name: seed.name,
          kind: seed.kind,
          icon: null,
          tint: null,
          machine: seed.machine,
          createdBy: seed.owner,
          createdAt: new Date(now() - seed.connectedDays * 86_400_000).toISOString(),
          connectedAt: interactive ? new Date(now() - 4 * 3_600_000).toISOString() : null,
          interactive,
          audience: seed.audience || 'trusted',
          audienceUsers: [],
          approvalRule: seed.rule || 'ask',
          answerRole: 'admin',
          changeRole: 'owner',
        }
      })
      state.hostedAgents = { items, defaults }
    }
    return state.hostedAgents
  }

  const personInfo = (ws, userId) => {
    const u = userById(userId)
    if (!u) return null
    return { userId: u.id, handle: u.handle, displayName: u.displayName, left: !roleOf(u.id, ws) }
  }

  const formatAudienceText = (ws, item) => {
    if (item.audience === 'trusted') return "Everyone this project's guardrails trust"
    if (item.audience === 'members') {
      const names = [item.createdBy, ...(item.audienceUsers || [])]
        .filter((v, i, a) => v && a.indexOf(v) === i)
        .map((id) => userById(id)?.displayName || 'a member')
      return names.length <= 1 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`
    }
    return `Only ${userById(item.createdBy)?.displayName || 'its connector'}`
  }

  const hostedAgentView = (ws, item) => {
    const store = ensureHostedAgents()
    const token = state.tokens.find((t) => t.id === item.tokenId) || null
    const project = state.projects.find((p) => p.id === item.projectId && p.workspaceId === ws)
    const revoked = Boolean(token?.revokedAt || item.revokedAt)
    const connected = Boolean(item.interactive && !revoked)
    const mode = !connected ? 'none' : item.approvalRule === 'auto' ? 'auto' : 'ask'
    const machineAuto = connected ? ['edits'] : []
    return {
      id: item.id,
      name: token?.name || item.name,
      kind: item.kind,
      icon: item.icon || null,
      tint: item.tint || null,
      logo: logoForAgent(item.kind),
      machine: item.machine || null,
      state: revoked ? 'revoked' : 'online',
      lastSeenAt: token?.lastUsedAt || iso(),
      projectId: item.projectId,
      projectName: project?.name || 'Project',
      isDefault: !revoked && store.defaults[item.projectId] === item.id,
      audience: {
        kind: item.audience,
        text: formatAudienceText(ws, item),
        inherited: false,
        users: item.audience === 'members' ? (item.audienceUsers || []).map((id) => personInfo(ws, id)).filter(Boolean) : [],
      },
      approval: {
        rule: item.approvalRule,
        effectiveRule: connected ? item.approvalRule : 'ask',
        autoAvailable: connected,
        changeRole: item.changeRole || 'owner',
        answerRole: item.answerRole || 'admin',
        mode,
        machine: {
          approvals: connected ? 'admins' : 'none',
          commands: connected ? ['npm test'] : [],
          auto: machineAuto,
        },
        rules: {
          edits: item.approvalRule === 'auto' && connected ? 'auto' : 'ask',
          commands: 'ask',
        },
        autoBy: 'role',
      },
      counts: { working: 0, queued: 0 },
      // As the server's consoleView: what applies, the agent's own values
      // (sparse), and what it inherits from the project.
      settings: effectiveDemoAgentSettings(projectAgentDefaults(project?.agentPolicy), item.settings || {}),
      overrides: { ...(item.settings || {}) },
      projectDefaults: projectAgentDefaults(project?.agentPolicy),
      projectCaps: {
        maxTier: project?.agentPolicy?.maxTier || 'solo',
        shell: project?.agentPolicy?.shell !== false,
        browser: project?.agentPolicy?.browser !== false,
      },
      link: connected
        ? {
            connected: true,
            chats: true,
            connectedAt: item.connectedAt || iso(),
            version: '1.2.6',
            policy: { audience: item.audience, respond: 'mention' },
            instructions: [],
            streams: 1,
          }
        : { connected: false, chats: false, connectedAt: null, streams: 0 },
      createdAt: item.createdAt,
      createdBy: personInfo(ws, item.createdBy),
      token: token
        ? { id: token.id, prefix: token.prefix, scopes: [...token.scopes], expiresAt: token.expiresAt, revokedAt: token.revokedAt }
        : { id: item.tokenId, prefix: 'swp_demo', scopes: ['claim', 'read', 'reply', 'status'], expiresAt: null, revokedAt: null },
    }
  }

  const requireHostedAgentScope = (ws) => {
    const { user, role } = inWorkspace(ws, 'activity')
    if (!roleAtLeast(role, 'member')) fail(403, 'forbidden', 'Managing agents needs the member role or higher.')
    const isAdmin = roleAtLeast(role, 'admin')
    return { user, role, isAdmin, ownerId: isAdmin ? null : user.id, scope: isAdmin ? 'workspace' : 'own' }
  }

  const listHostedAgents = (ws, projectId = null, ownerId = null) => {
    const store = ensureHostedAgents()
    const validProjects = new Set(state.projects.filter((p) => p.workspaceId === ws).map((p) => p.id))
    const all = store.items
      .filter((item) => item.workspaceId === ws && validProjects.has(item.projectId) && (!projectId || item.projectId === projectId))
      .filter((item) => !ownerId || item.createdBy === ownerId)
      .map((item) => hostedAgentView(ws, item))
    return [...all.filter((a) => a.state !== 'revoked'), ...all.filter((a) => a.state === 'revoked')]
  }

  const findHostedAgent = (ws, pid, aid, { isAdmin, user }) => {
    const store = ensureHostedAgents()
    const item = store.items.find((entry) => entry.workspaceId === ws && entry.projectId === pid && entry.id === aid)
    if (!item) fail(404, 'unknown_agent', 'No such agent.')
    if (!isAdmin && item.createdBy !== user.id) fail(403, 'forbidden', "Managing another person's agent needs the admin role or higher.")
    return item
  }

  const view = () => {
    const agents = demoAgentState(state)
    const current = agents.connected.find((agent) => agent.id === agents.default) || DEMO_AGENTS[0]
    return {
      editable: true,
      demo: true,
      file: null,
      fileProblem: null,
      saved: { backend: 'openai-compatible', baseUrl: DEMO_ENDPOINT.baseUrl, model: DEMO_ENDPOINT.model, label: DEMO_ENDPOINT.label },
      // Built-in icons only: there is no computer to keep an uploaded picture on.
      iconUpload: false,
      profiles: agents.connected.map((agent) => ({
        id: agent.id,
        label: agent.label,
        icon: agent.icon,
        tint: agent.tint,
        logo: null,
        command: null,
        default: agent.id === agents.default,
        state: 'ready',
      })),
      endpoint: { label: DEMO_ENDPOINT.label, model: DEMO_ENDPOINT.model, host: 'api.example.com', default: false },
      project: { root: demoSource(), configFile: `${demoSource()}/shapewall.config.json` },
      config: {},
      effective: {
        backend: 'demo',
        configured: true,
        problem: null,
        label: current.label,
        icon: current.icon || null,
        tint: current.tint || null,
        logo: null,
        baseUrl: null,
        model: 'scripted',
        host: null,
        keyVar: 'SHAPEWALL_AGENT_API_KEY',
        hasKey: false,
        keyVarNamed: false,
        vision: true,
        keyHosts: [],
        acpCommand: null,
        refusedEnv: [],
        sources: {},
      },
      env: { baseUrl: false, model: false, acp: null, keyHosts: [] },
      // A removed scripted agent is still "on this computer": Connect brings it back.
      detected: [
        ...DEMO_AGENTS.filter((agent) => agents.removed.includes(agent.id)).map((agent) => ({
          id: agent.id,
          label: agent.label,
          command: null,
          state: 'ready',
          install: null,
        })),
        ...DETECTED,
      ],
      known: DEMO_KNOWN,
      knownKeyHosts: ['api.example.com'],
      defaultKeyVar: 'SHAPEWALL_AGENT_API_KEY',
      keyVarsSet: [],
    }
  }

  return [
    // Hosted console agent routes (workspace overview + per-project management).
    [
      'GET',
      /^\/api\/workspaces\/([a-z0-9_]+)\/agents$/,
      ({ params }) => {
        const { ownerId, scope } = requireHostedAgentScope(params[0])
        return {
          agents: listHostedAgents(params[0], null, ownerId),
          scope,
          memberAgents: true,
          options: HOSTED_OPTIONS,
        }
      },
    ],
    [
      'GET',
      /^\/api\/workspaces\/([a-z0-9_]+)\/projects\/([a-z0-9_]+)\/agents$/,
      ({ params }) => {
        const ws = params[0]
        const pid = params[1]
        const { isAdmin, ownerId, scope } = requireHostedAgentScope(ws)
        const project = projectIn(ws, pid)
        const store = ensureHostedAgents()
        const policy = project.agentPolicy || { trustedHandles: [], trustedRoles: ['admin', 'owner'] }
        const members = state.memberships
          .filter((m) => m.workspaceId === ws && roleAtLeast(m.role, 'member'))
          .map((m) => {
            const u = userById(m.userId)
            const trusted = policy.trustedRoles.includes(m.role) || (policy.trustedHandles || []).includes(u.handle)
            return { userId: u.id, handle: u.handle, displayName: u.displayName, role: m.role, trusted }
          })
          .sort((a, b) => a.displayName.localeCompare(b.displayName))
        const agents = listHostedAgents(ws, pid, ownerId)
        const defaultId = store.defaults[pid] || null
        const activeDefault = agents.some((a) => a.id === defaultId && a.state !== 'revoked') ? defaultId : null
        return {
          agents,
          defaultAgentId: isAdmin ? activeDefault : null,
          members,
          policy: { trustedRoles: policy.trustedRoles, trustedHandles: policy.trustedHandles || [] },
          claimTokens: 0,
          // As the server (P-03): a member sees only their own agents, plus the
          // project's agents by name and which one is the default.
          projectAgents: isAdmin
            ? []
            : listHostedAgents(ws, pid, null)
                .filter((a) => a.state !== 'revoked')
                .map((a) => ({ name: a.name, isDefault: a.isDefault })),
          claimTokenList: [],
          scope,
          memberAgents: true,
          connect: { origin: typeof window !== 'undefined' ? window.location.origin : 'https://shapewall.example.com' },
          options: HOSTED_OPTIONS,
        }
      },
    ],
    [
      'PUT',
      /^\/api\/workspaces\/([a-z0-9_]+)\/projects\/([a-z0-9_]+)\/default-agent$/,
      ({ params, body }) => {
        const ws = params[0]
        const pid = params[1]
        inWorkspace(ws, 'tokens')
        projectIn(ws, pid)
        const store = ensureHostedAgents()
        const aid = body?.agentId || null
        if (aid && !store.items.some((item) => item.workspaceId === ws && item.projectId === pid && item.id === aid && !item.revokedAt)) {
          fail(404, 'unknown_agent', 'No such agent.')
        }
        store.defaults[pid] = aid
        audit(ws, 'project_default_agent_changed', { target: pid, detail: { agentId: aid } })
        return { defaultAgentId: aid }
      },
    ],
    [
      'PATCH',
      /^\/api\/workspaces\/([a-z0-9_]+)\/projects\/([a-z0-9_]+)\/agents\/([a-z0-9_]+)$/,
      ({ params, body }) => {
        const [ws, pid, aid] = params
        const scope = requireHostedAgentScope(ws)
        projectIn(ws, pid)
        const item = findHostedAgent(ws, pid, aid, scope)
        if (Object.hasOwn(body || {}, 'name')) {
          const { name, problem } = cleanAgentName(body.name)
          if (problem || !name) fail(400, 'invalid_name', problem || 'Give it a name.')
          item.name = name
          const token = state.tokens.find((t) => t.id === item.tokenId)
          if (token) token.name = name
        }
        if (Object.hasOwn(body || {}, 'icon')) {
          if (body.icon === null || body.icon === '') item.icon = null
          else if (isBuiltInIcon(body.icon)) item.icon = body.icon
          else fail(400, 'invalid_icon', 'icon: one of the built-in icons, or null for none.')
        }
        if (Object.hasOwn(body || {}, 'tint')) {
          if (body.tint === null || body.tint === '') item.tint = null
          else if (isAgentTint(body.tint)) item.tint = body.tint
          else fail(400, 'invalid_tint', 'tint: one of the accent colours, or null for none.')
        }
        if (Object.hasOwn(body || {}, 'kind') && HOSTED_OPTIONS.kinds.includes(body.kind)) {
          item.kind = body.kind
        }
        return { agent: hostedAgentView(ws, item) }
      },
    ],
    [
      'PUT',
      /^\/api\/workspaces\/([a-z0-9_]+)\/projects\/([a-z0-9_]+)\/agents\/([a-z0-9_]+)\/audience$/,
      ({ params, body }) => {
        const [ws, pid, aid] = params
        const scope = requireHostedAgentScope(ws)
        projectIn(ws, pid)
        const item = findHostedAgent(ws, pid, aid, scope)
        if (item.revokedAt) fail(409, 'agent_revoked', 'This agent was revoked.')
        if (!HOSTED_OPTIONS.audiences.includes(body?.audience)) fail(400, 'invalid_audience', 'Invalid audience.')
        const users =
          body.audience === 'members' && Array.isArray(body.users)
            ? [...new Set(body.users.filter((id) => typeof id === 'string' && id !== item.createdBy))].sort()
            : []
        // Only the person who connected it may widen who can use it
        // (agents.js setAudience); anyone who manages it may narrow it.
        const before = { audience: item.audience, users: item.audience === 'members' ? item.audienceUsers || [] : [] }
        if (item.createdBy && item.createdBy !== scope.user.id && isAudienceWidening(before, { audience: body.audience, users }))
          fail(
            403,
            'connector_only',
            `Only ${userById(item.createdBy)?.displayName || 'someone who left'} can widen who may use ${hostedAgentView(ws, item).name}. Admins and owners can only narrow it.`,
          )
        item.audience = body.audience
        item.audienceUsers = users
        return { agent: hostedAgentView(ws, item) }
      },
    ],
    [
      'PUT',
      /^\/api\/workspaces\/([a-z0-9_]+)\/projects\/([a-z0-9_]+)\/agents\/([a-z0-9_]+)\/approval$/,
      ({ params, body }) => {
        const [ws, pid, aid] = params
        const scope = requireHostedAgentScope(ws)
        projectIn(ws, pid)
        const item = findHostedAgent(ws, pid, aid, scope)
        if (body?.rule && HOSTED_OPTIONS.approvalRules.includes(body.rule)) item.approvalRule = body.rule
        if (body?.answerRole && HOSTED_OPTIONS.approvalRoles.includes(body.answerRole)) item.answerRole = body.answerRole
        if (body?.changeRole && HOSTED_OPTIONS.approvalRoles.includes(body.changeRole)) item.changeRole = body.changeRole
        return { agent: hostedAgentView(ws, item) }
      },
    ],
    [
      'PUT',
      /^\/api\/workspaces\/([a-z0-9_]+)\/projects\/([a-z0-9_]+)\/agents\/([a-z0-9_]+)\/settings$/,
      ({ params, body }) => {
        const [ws, pid, aid] = params
        const scope = requireHostedAgentScope(ws)
        projectIn(ws, pid)
        const item = findHostedAgent(ws, pid, aid, scope)
        if (item.revokedAt) fail(409, 'agent_revoked', 'This agent was revoked.')
        const changes = cleanDemoAgentSettings(body)
        const defaults = projectAgentDefaults(projectIn(ws, pid).agentPolicy)
        const before = effectiveDemoAgentSettings(defaults, item.settings || {})
        const next = nextDemoOverrides(item.settings || {}, changes, defaults)
        const after = effectiveDemoAgentSettings(defaults, next)
        // Only the person who connected the agent may loosen it; admins and
        // owners may only tighten someone else's (agents.js setSettings).
        if (item.createdBy && item.createdBy !== scope.user.id && isDemoSettingsLoosening(before, after))
          fail(
            403,
            'connector_only',
            `Only ${userById(item.createdBy)?.displayName || 'someone who left'} can loosen safety settings or limits on ${hostedAgentView(ws, item).name}. Admins and owners can only tighten them.`,
          )
        item.settings = next
        if (JSON.stringify(before) !== JSON.stringify(after))
          audit(ws, 'agent_settings_changed', { target: aid, detail: { project: pid, name: item.name, before, after } })
        return { agent: hostedAgentView(ws, item) }
      },
    ],
    [
      'DELETE',
      /^\/api\/workspaces\/([a-z0-9_]+)\/projects\/([a-z0-9_]+)\/agents\/([a-z0-9_]+)$/,
      ({ params }) => {
        const [ws, pid, aid] = params
        const scope = requireHostedAgentScope(ws)
        projectIn(ws, pid)
        const item = findHostedAgent(ws, pid, aid, scope)
        const at = iso()
        item.revokedAt = at
        const token = state.tokens.find((t) => t.id === item.tokenId)
        if (token && !token.revokedAt) token.revokedAt = at
        const store = ensureHostedAgents()
        if (store.defaults[pid] === aid) store.defaults[pid] = null
        audit(ws, 'agent_revoked', { target: aid })
        return { ok: true }
      },
    ],

    ['GET', /^\/api\/agent\/settings$/, () => view()],
    [
      // What a scripted agent is called and how it looks, with the server's
      // rules (src/agent/settings-routes.js POST /identity).
      'POST',
      /^\/api\/agent\/settings\/identity$/,
      ({ body }) => {
        const agents = demoAgentState(state)
        const id = body?.id === 'default' ? agents.default : body?.id
        if (id === 'endpoint') return { demoNote: SAVE_NOTE }
        if (!agents.connected.some((agent) => agent.id === id)) fail(404, 'unknown_profile', 'That agent is not connected.')
        const look = { ...(state.agents?.identity?.[id] || {}) }
        if (Object.hasOwn(body, 'name')) {
          const { name, problem } = cleanAgentName(body.name)
          if (problem) fail(400, 'invalid_name', problem)
          if (name) look.label = name
          else delete look.label
        }
        if (Object.hasOwn(body, 'icon')) {
          if (body.icon === null || body.icon === '') delete look.icon
          else if (isBuiltInIcon(body.icon)) look.icon = body.icon
          else fail(400, 'invalid_icon', 'icon: one of the built-in icons, or null for none.')
        }
        if (Object.hasOwn(body, 'tint')) {
          if (body.tint === null || body.tint === '') delete look.tint
          else if (isAgentTint(body.tint)) look.tint = body.tint
          else fail(400, 'invalid_tint', 'tint: one of the accent colours, or null for none.')
        }
        const identity = { ...(state.agents?.identity || {}) }
        if (Object.keys(look).length) identity[id] = look
        else delete identity[id]
        state.agents = { default: agents.default, removed: agents.removed, ...(Object.keys(identity).length ? { identity } : {}) }
        return view()
      },
    ],
    [
      'POST',
      /^\/api\/agent\/settings\/identity\/icon$/,
      () => ({ demoNote: 'In the demo there is no computer to keep a picture on. Pick one of the built-in icons.' }),
    ],
    // Saving the endpoint form: nothing to save it to.
    ['POST', /^\/api\/agent\/settings$/, () => ({ demoNote: SAVE_NOTE })],
    [
      'POST',
      /^\/api\/agent\/settings\/test$/,
      ({ body }) => {
        const id = body?.profileId
        if (id && !isScripted(id)) fail(404, 'unknown_profile', 'No such agent.')
        // No profile: the default connection, which in the demo is the default scripted agent.
        const agent = demoAgentState(state).connected.find((item) => item.id === (id || demoAgentState(state).default)) || DEMO_AGENTS[0]
        return {
          ok: true,
          message: `${agent.label} answered. It is a scripted demo agent that answers in this browser.`,
          details: ['Started in 0.2 s', 'Answered a test message in 0.4 s'],
        }
      },
    ],
    [
      'POST',
      /^\/api\/agent\/settings\/profiles\/connect$/,
      ({ body }) => {
        const agents = demoAgentState(state)
        const id = body?.agentId
        if (!isScripted(id) || !agents.removed.includes(id)) return { demoNote: DEMO_NOTE }
        write({ default: agents.default, removed: agents.removed.filter((item) => item !== id) })
        const agent = DEMO_AGENTS.find((item) => item.id === id)
        return { ...view(), connected: true, result: { ok: true, message: `${agent.label} is connected.`, details: [] } }
      },
    ],
    [
      'DELETE',
      /^\/api\/agent\/settings\/profiles\/([a-z0-9-]+)$/,
      ({ params }) => {
        const agents = demoAgentState(state)
        const [id] = params
        if (!agents.connected.some((agent) => agent.id === id)) fail(404, 'unknown_profile', 'No such agent.')
        if (agents.connected.length === 1) return { demoNote: KEEP_ONE }
        const removed = [...agents.removed, id]
        const left = agents.connected.filter((agent) => agent.id !== id)
        write({ default: agents.default === id ? left[0].id : agents.default, removed })
        return view()
      },
    ],
    [
      'POST',
      /^\/api\/agent\/settings\/profiles\/([a-z0-9-]+)\/default$/,
      ({ params }) => {
        const agents = demoAgentState(state)
        const [id] = params
        if (id === 'endpoint')
          return { demoNote: 'In the demo the chat stays with a scripted agent. On your install chat would use the endpoint.' }
        if (!agents.connected.some((agent) => agent.id === id)) fail(404, 'unknown_profile', 'No such agent.')
        write({ default: id, removed: agents.removed })
        return view()
      },
    ],
  ]
}
