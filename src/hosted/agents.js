// Agents on a hosted server. A project API token that may take work (the
// claim scope) is an agent: something a board lists by name, with a face,
// a state, and rules about who may send it work. The row in `agents`
// (migration 12) hangs that on the token; the token keeps the secret, the
// scopes, the name and revocation, exactly as before.
//
//   state     online (heard from in the last 90 seconds; a connected
//             agent: while its link is open), busy (online and holding a
//             comment it took, or answering in a chat), offline, revoked
//             (its token was revoked, expired, or its maker is no longer an
//             admin)
//   connected an agent whose token has the "agent" scope: a machine runs
//             `shapewall agent connect` for it and holds a link
//             (src/hosted/agent-link.js). It says what it is and can do
//             when the link opens (hello): its kind, its machine, whether it
//             chats, and what its own machine allows. That is display and a
//             narrowing only: the server never widens anything from it.
//   audience  who may send it work: "owner" (the person who connected it,
//             the default for a new agent), "members" (the owner and named
//             members) or "trusted" (everyone the project's agent policy
//             trusts; what tokens from before 0.4.0 keep). The agent policy
//             still decides who may send work to an agent at all: an
//             audience only narrows that.
//   routing   a comment is addressed to one agent or to none ("any agent").
//             Only the addressed agent's token may take it, and an agent
//             only takes comments sent by someone in its audience.
//
// One function per setting. setIdentity, setDefault, setAudience,
// setApprovalRule and revoke below are the only code that changes those
// settings: each checks the role (src/hosted/permissions.js), validates,
// writes, and records an audit event with before and after. The console
// routes (src/hosted/agent-routes.js) are thin callers, so a CLI command or
// an admin tool can call the same functions later. `actor` is who asks:
// { userId, role, audit(action, target, detail) }.
//
// Every query goes through the tenant handle `t` (src/hosted/tenancy.js).

import { createHash } from 'node:crypto'
import { cleanAvatar } from '../accounts/avatar.js'
import { logoForAgent } from '../agent/agent-logos.js'
import { cleanAgentName, isAgentTint, isBuiltInIcon, isUploadIcon } from '../agent/identity.js'
import { extractMentions, handleFor as mentionHandle } from '../mentions.js'
import { addressableText, agentHandles } from '../agent/triggers.js'
import { cleanCapabilitySummary, LINE_IDS, SUMMARY_PATHS } from '../agent/capability-render.js'
import { compactCard, summaryCard, viewerTier } from '../agent/capability-views.js'
import {
  agentPolicy,
  cleanAgentSettings,
  effectiveAgentSettings,
  isAgentSettingsLoosening,
  narrowingForAgent,
  narrowingOf,
  parseAgentSettings,
  projectAgentDefaults,
  realOverrides,
  trustedMember,
} from './agent-policy.js'
import { newId } from './crypto.js'
import { RUN_DURATION } from './usage-shape.js'
import { CLAIM_HEARTBEAT } from './claim-sweep.js'
import { runningVersion } from '../update/routes.js'
import { compareVersions } from '../update/signal.js'
import { HttpError } from './http.js'

// What differs between two capability summaries: "team", or "chat.solo.shell"
// for each line state that changed (every line of a side that is missing).
export function summaryChanges(before, after) {
  const out = []
  if ((before?.team ?? null) !== (after?.team ?? null)) out.push('team')
  if ((before?.browserNoSandbox === true) !== (after?.browserNoSandbox === true)) out.push('browserNoSandbox')
  for (const key of Object.keys(SUMMARY_PATHS))
    for (const tier of ['solo', 'team', 'open'])
      for (const id of LINE_IDS) {
        const was = before?.[key]?.[tier]?.[id] ?? null
        const now = after?.[key]?.[tier]?.[id] ?? null
        if (was !== now) out.push([key, tier, id].join('.'))
      }
  return out
}
import {
  AGENT_AUDIENCES,
  APPROVAL_ROLES,
  APPROVAL_RULES,
  approvalAutoAvailable,
  approvalRuleFor,
  canAnswerApproval,
  canChangeApprovalRoles,
  canChangeApprovalRule,
  canConnectAgent,
  canManageAgents,
  effectiveApprovalRule,
  isAudienceWidening,
  roleAtLeast,
  tokenCreatorOk,
} from './permissions.js'

// What runs behind an agent, as far as the server was told. "watcher" is a
// `shapewall watch --remote` (or MCP client) whose command is unknown; the
// known ones show their product mark (src/agent/agent-logos.js).
export const AGENT_KINDS = ['watcher', 'claude', 'codex', 'goose', 'antigravity', 'gemini', 'custom']
// What a connected agent may say it is (hello): never "watcher".
export const LINK_KINDS = ['claude', 'codex', 'goose', 'antigravity', 'gemini', 'custom']
export const LINK_TURNS_MAX = 4
export const AUDIENCE_USERS_MAX = 50
export const AGENT_ID_RE = /^ag_[a-f0-9]{24}$/
// On a comment as the server hands it around (src/hosted/app.js
// dispatchView): { agent_id, dispatch_by }, what claimCheck goes by. A
// symbol key, so it never reaches JSON.
export const COMMENT_ROUTING = Symbol('commentRouting')

const SELECT = `SELECT a.*, k.name AS name, k.prefix AS token_prefix, k.scopes AS token_scopes, k.revoked_at AS token_revoked_at,
    k.expires_at AS token_expires_at, k.created_by AS token_created_by, k.last_used_at AS token_last_used_at,
    p.name AS project_name, w.member_agents AS workspace_member_agents, u.handle AS creator_handle, u.display_name AS creator_name, m.role AS creator_role
  FROM agents a JOIN api_tokens k ON k.id = a.token_id AND k.workspace_id = a.workspace_id
  JOIN projects p ON p.id = a.project_id AND p.workspace_id = a.workspace_id
  JOIN workspaces w ON w.id = a.workspace_id
  LEFT JOIN users u ON u.id = k.created_by
  LEFT JOIN memberships m ON m.user_id = k.created_by AND m.workspace_id = a.workspace_id
  WHERE a.workspace_id = :ws`

const parseList = (text) => {
  try {
    const value = JSON.parse(text || '[]')
    return Array.isArray(value) ? value.filter((item) => typeof item === 'string') : []
  } catch {
    return []
  }
}
const personName = (person) => person?.displayName || person?.handle || 'someone who left'
const listNames = (names) => (names.length <= 1 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`)

// What a connected agent reported about itself, cleaned: display only.
const parseCaps = (text) => {
  try {
    const value = JSON.parse(text || '{}')
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {}
  } catch {
    return {}
  }
}

// `links`: the open links of connected agents (src/hosted/agent-link.js):
// { of(workspaceId, agentId) -> { connectedAt, streams } | null,
//   turns(workspaceId, agentId) -> how many chat turns it is answering }.
// An agent nobody has heard from in this long, made from a claim token
// before agents had rows (an "inherited" watcher), is not listed as an
// agent any more: it is hidden, never deleted (see dormant below).
export const DORMANT_DAYS = 90
const DORMANT_MS = DORMANT_DAYS * 24 * 60 * 60 * 1000

// `origin`: this server's address, for the commands the console shows.
export function createAgentStore(t, { now = () => new Date(), presence = null, handleFor = () => null, links = null, origin = null } = {}) {
  const iso = () => now().toISOString()
  // Reads repeat within one request (a list of comments asks per comment);
  // every write starts over.
  let memo = new Map()
  const forget = () => {
    memo = new Map()
  }
  const once = (key, make) => {
    if (!memo.has(key)) memo.set(key, make())
    return memo.get(key)
  }

  // ---- Rows ----

  // A token with the claim scope that has no agent row yet was made while an
  // older build ran on this database: it becomes an agent when it is used
  // (its own call to the token API, `tokenId`), with the audience such
  // tokens had (the agent policy's). Lists (the board, the console) no
  // longer make agents of tokens nobody uses: those show on the Tokens page
  // as having agent access, with "Make this an agent" (makeAgent).
  // `audit(action, target, detail)`: hears `agent_first_seen` for each one.
  // Two requests may find the same token at once: the insert gives way to
  // the row that is already there.
  function ensure(projectId, audit = null, { tokenId = null } = {}) {
    const missing = t.all(
      `SELECT k.id, k.name, k.created_by, k.created_at, k.last_used_at FROM api_tokens k WHERE k.workspace_id = :ws AND k.project_id = :project
       AND k.scopes LIKE '%"claim"%' AND NOT EXISTS (SELECT 1 FROM agents a WHERE a.token_id = k.id)${tokenId ? ' AND k.id = :token' : ''}`,
      { project: projectId, ...(tokenId ? { token: tokenId } : {}) },
    )
    let made = 0
    for (const token of missing) {
      const id = insert({ projectId, tokenId: token.id, userId: token.created_by, at: token.created_at, inherited: true })
      if (!id) continue
      made += 1
      audit?.('agent_first_seen', id, { project: projectId, token: token.id, name: token.name, kind: 'watcher' })
    }
    if (missing.length) forget()
    return made
  }
  // Returns the new agent's id, or null when the token already had one.
  function insert({
    projectId,
    tokenId,
    userId,
    at = iso(),
    inherited = false,
    machine = null,
    kind = 'watcher',
    lastSeenAt = null,
    icon = null,
    tint = null,
  }) {
    const id = newId('ag')
    const result = t.run(
      `INSERT INTO agents (workspace_id, project_id, id, token_id, kind, icon, tint, machine, audience, audience_inherited, created_by,
         created_at, approved_by, approved_at, last_seen_at)
       VALUES (:ws, :project, :id, :token, :kind, :icon, :tint, :machine, :audience, :inherited, :user, :at, :user, :at, :seen)
       ON CONFLICT(token_id) DO NOTHING`,
      {
        project: projectId,
        id,
        token: tokenId,
        kind,
        icon,
        tint,
        machine,
        audience: inherited ? 'trusted' : 'owner',
        inherited: inherited ? 1 : 0,
        user: userId || null,
        at,
        seen: lastSeenAt,
      },
    )
    forget()
    return Number(result.changes) ? id : null
  }
  // A new token with the claim scope: its agent, for the person who made it
  // only until they say otherwise. `machine`: the label `shapewall login` sent.
  // Audit entries about an agent carry its name: the log reads without a
  // lookup, and still makes sense after the agent is gone.
  function create(actor, { projectId, tokenId, name = null, machine = null, kind = 'watcher', icon = null, tint = null }) {
    const label = cleanMachine(machine)
    const id = insert({
      projectId,
      tokenId,
      userId: actor.userId,
      machine: label,
      kind: AGENT_KINDS.includes(kind) ? kind : 'custom',
      icon: isBuiltInIcon(icon) ? icon : null,
      tint: isAgentTint(tint) ? tint : null,
    })
    actor.audit('agent_created', id, {
      project: projectId,
      token: tokenId,
      name,
      kind,
      audience: 'owner',
      ...(label ? { machine: label } : {}),
    })
    return id
  }
  const rows = (projectId = null) =>
    once(`rows:${projectId || ''}`, () =>
      projectId
        ? t.all(`${SELECT} AND a.project_id = :project ORDER BY a.created_at, a.id`, { project: projectId })
        : t.all(`${SELECT} ORDER BY a.created_at, a.id`),
    )
  const memberAgentsEnabled = () =>
    once('member_agents', () => Boolean(t.get('SELECT member_agents FROM workspaces WHERE workspace_id = :ws')?.member_agents))
  const live = (row, at = iso()) =>
    Boolean(row) &&
    !row.token_revoked_at &&
    !(row.token_expires_at && row.token_expires_at <= at) &&
    Boolean(row.token_created_by) &&
    tokenCreatorOk(row.creator_role, { scopes: row.token_scopes, memberAgents: Boolean(row.workspace_member_agents) })
  const get = (projectId, agentId) =>
    (AGENT_ID_RE.test(String(agentId || '')) ? rows(projectId).find((row) => row.id === agentId) : null) || null
  function need(projectId, agentId) {
    const row = get(projectId, agentId)
    if (!row) throw new HttpError(404, 'unknown_agent', 'No such agent.')
    return row
  }
  // The agent of a token, or null. A claim-scoped token from an older build
  // becomes an agent here, on first sight (`audit` hears of it, see ensure),
  // unless `create: false` (looking it up only, as revoking a token does).
  function forToken(projectId, tokenId, { audit = null, create = true } = {}) {
    const find = () => rows(projectId).find((row) => row.token_id === tokenId) || null
    const found = find()
    if (found || !create) return found
    ensure(projectId, audit, { tokenId })
    return find()
  }
  // Which agent a token is, for the face on a reply it wrote (revoked or not).
  const idForToken = (projectId, tokenId) => (tokenId ? rows(projectId).find((row) => row.token_id === tokenId)?.id || null : null)
  const defaultId = (projectId) =>
    once(
      `default:${projectId}`,
      () =>
        t.get('SELECT default_agent_id FROM projects WHERE workspace_id = :ws AND id = :project', { project: projectId })
          ?.default_agent_id || null,
    )
  // The project's default agent while it can still take work, else null
  // (a revoked default falls back to "any agent").
  function defaultAgent(projectId) {
    const row = get(projectId, defaultId(projectId))
    return live(row) ? row : null
  }

  // ---- State ----

  // Which comments each agent holds right now: token id -> [{ board, number }].
  const held = (projectId) =>
    once(`held:${projectId}`, () => {
      const out = new Map()
      for (const claim of t.all(
        `SELECT c.token_id, c.board_id, c.comment_number FROM agent_claims c
         JOIN comments m ON m.workspace_id = c.workspace_id AND m.project_id = c.project_id AND m.board_id = c.board_id AND m.number = c.comment_number
         WHERE c.workspace_id = :ws AND c.project_id = :project AND c.ended_at IS NULL AND m.status = 'open' AND m.agent_status IN ('queued', 'working')
         ORDER BY c.created_at`,
        { project: projectId },
      )) {
        if (!out.has(claim.token_id)) out.set(claim.token_id, [])
        out.get(claim.token_id).push({ board: claim.board_id, number: claim.comment_number })
      }
      return out
    })
  // Comments sent to an agent (or to any, under '') that nothing took yet:
  // agent id -> [{ board, number }]. Open, vouched for, the run approved.
  const waiting = (projectId) =>
    once(`waiting:${projectId}`, () => {
      const out = new Map()
      const liveIds = new Set(
        rows(projectId)
          .filter((row) => live(row))
          .map((row) => row.id),
      )
      for (const comment of t.all(
        `SELECT board_id, number, agent_id FROM comments WHERE workspace_id = :ws AND project_id = :project AND status = 'open'
         AND agent_status IS NULL AND dispatch_hash IS NOT NULL AND run_approved = 1 ORDER BY dispatch_at, number`,
        { project: projectId },
      )) {
        const key = comment.agent_id && liveIds.has(comment.agent_id) ? comment.agent_id : ''
        if (!out.has(key)) out.set(key, [])
        out.get(key).push({ board: comment.board_id, number: comment.number })
      }
      return out
    })
  // A connected agent: its token may hold a link.
  const linked = (row) => parseList(row.token_scopes).includes('agent')
  // What it said about itself the last time its link opened (hello).
  const capsOf = (row) => parseCaps(row.capabilities)
  const linkOf = (row) => (linked(row) ? links?.of(t.workspaceId, row.id) || null : null)
  function stateOf(row) {
    if (!live(row)) return { state: 'revoked', lastSeenAt: latestOf(row.last_seen_at, row.token_last_used_at) }
    const heard = presence?.ofAgent(t.workspaceId, row.id) || { online: false, lastSeenAt: null }
    const lastSeenAt = latestOf(heard.lastSeenAt, row.last_seen_at, row.token_last_used_at)
    // A connected agent is online exactly while its link is open: a call to
    // the token API alone does not make it reachable.
    const online = linked(row) ? Boolean(linkOf(row)) : heard.online
    if (!online) return { state: 'offline', lastSeenAt }
    const busy = held(row.project_id).get(row.token_id)?.length || (links?.turns(t.workspaceId, row.id) || 0) > 0
    return { state: busy ? 'busy' : 'online', lastSeenAt }
  }
  // ---- Hidden agents (inherited watchers nobody uses) ----

  // When each token of the project last took a comment: token id -> ISO time.
  const lastClaims = (projectId) =>
    once(`claims:${projectId}`, () => {
      const out = new Map()
      for (const row of t.all(
        'SELECT token_id, MAX(created_at) AS at FROM agent_claims WHERE workspace_id = :ws AND project_id = :project GROUP BY token_id',
        { project: projectId },
      ))
        out.set(row.token_id, row.at)
      return out
    })
  // An agent row that is not listed as an agent: a watcher made from a
  // claim token of an older build (ensure; never one a login or the Tokens
  // page made, never a connected agent) that nothing was heard from, and
  // that took nothing, in DORMANT_DAYS; or one whose token no longer has
  // the claim scope (removeClaim). It is hidden, not deleted: its row,
  // its token and its replies stay, a call from its token lists it again
  // (that is activity), and makeAgent lists it for good. Never the
  // project's default agent, nor one that holds or is sent a comment.
  function dormant(row) {
    if (linked(row)) return false
    if (!parseList(row.token_scopes).includes('claim')) return true
    if (row.kind !== 'watcher' || !row.audience_inherited) return false
    if (defaultId(row.project_id) === row.id) return false
    if (held(row.project_id).get(row.token_id)?.length || waiting(row.project_id).get(row.id)?.length) return false
    const last = latestOf(row.last_seen_at, row.token_last_used_at, lastClaims(row.project_id).get(row.token_id))
    return !last || now().getTime() - Date.parse(last) > DORMANT_MS
  }
  // Writes `agent_hidden` once each time an agent stops being listed: the
  // audit log says when, and why. An agent that was hidden, was used again
  // (listed) and then went quiet once more is said again: the last
  // `agent_hidden` counts only while it is newer than the agent's last
  // activity (Q7 F8).
  function noteHidden(projectId, audit) {
    if (!audit) return
    for (const row of rows(projectId).filter(dormant)) {
      const said = t.get("SELECT MAX(at) AS at FROM audit_log WHERE workspace_id = :ws AND action = 'agent_hidden' AND target = :id", {
        id: row.id,
      })?.at
      // A token without the claim scope stays hidden whatever it does: said once.
      const canClaim = parseList(row.token_scopes).includes('claim')
      const last = latestOf(row.last_seen_at, row.token_last_used_at, lastClaims(row.project_id).get(row.token_id))
      if (said && (!canClaim || !last || Date.parse(said) >= Date.parse(last))) continue
      audit('agent_hidden', row.id, {
        project: row.project_id,
        token: row.token_id,
        name: row.name,
        reason: canClaim ? 'inactive' : 'no_claim',
        days: DORMANT_DAYS,
        by: 'server',
      })
    }
  }
  const listed = (projectId) => rows(projectId).filter((row) => !dormant(row))

  // The project's tokens that may take work (the claim scope) but are not
  // listed as agents: never made one (from an older build, not used since),
  // or hidden. The Tokens page lists them as "Has agent access (claim)".
  function claimTokens(projectId) {
    const hidden = new Map(
      rows(projectId)
        .filter(dormant)
        .map((row) => [row.token_id, row]),
    )
    return t
      .all(
        `SELECT k.id, k.name, k.prefix, k.scopes, k.created_at, k.last_used_at FROM api_tokens k WHERE k.workspace_id = :ws
         AND k.project_id = :project AND k.revoked_at IS NULL AND k.scopes LIKE '%"claim"%' ORDER BY k.created_at DESC`,
        { project: projectId },
      )
      .filter((token) => parseList(token.scopes).includes('claim'))
      .filter((token) => hidden.has(token.id) || !rows(projectId).some((row) => row.token_id === token.id))
      .map((token) => ({
        id: token.id,
        name: token.name,
        prefix: token.prefix,
        createdAt: token.created_at,
        lastUsedAt: latestOf(token.last_used_at, hidden.get(token.id)?.last_seen_at, lastClaims(projectId).get(token.id)),
        agentId: hidden.get(token.id)?.id || null,
        hidden: hidden.has(token.id),
      }))
  }
  const claimTokenOf = (projectId, tokenId) => {
    const token = claimTokens(projectId).find((item) => item.id === tokenId)
    if (!token) throw new HttpError(404, 'unknown_token', 'No such token with agent access that is not an agent already.')
    return token
  }
  // "Make this an agent": a hidden one is listed again for good; a token
  // without a row gets one, for the person who made the token only (as a
  // new agent starts). Nothing it may do changes: the token could already
  // take work.
  function makeAgent(actor, projectId, tokenId) {
    mayManage(actor)
    const token = claimTokenOf(projectId, String(tokenId || ''))
    let id = token.agentId
    if (id) t.run('UPDATE agents SET audience_inherited = 0 WHERE workspace_id = :ws AND id = :id', { id })
    else {
      const owner = t.get('SELECT created_by FROM api_tokens WHERE workspace_id = :ws AND id = :id', { id: token.id })?.created_by
      id = insert({ projectId, tokenId: token.id, userId: owner || null })
    }
    forget()
    const row = get(projectId, id)
    actor.audit('agent_made', id, {
      project: projectId,
      token: token.id,
      name: token.name,
      audience: row?.audience || 'owner',
      was: token.hidden ? 'hidden' : 'token',
    })
    return consoleView(row)
  }
  // "Remove claim access": the token keeps its other scopes and stops
  // taking work. Not for a connected agent's token (its "agent" scope needs
  // claim); revoke that one instead.
  function removeClaim(actor, projectId, tokenId) {
    mayManage(actor)
    const token = claimTokenOf(projectId, String(tokenId || ''))
    const row = t.get('SELECT scopes FROM api_tokens WHERE workspace_id = :ws AND project_id = :project AND id = :id', {
      project: projectId,
      id: token.id,
    })
    const scopes = parseList(row?.scopes)
    if (scopes.includes('agent'))
      throw new HttpError(409, 'agent_token', "A connected agent's token needs the claim scope. Revoke the agent instead.")
    const next = scopes.filter((scope) => scope !== 'claim')
    t.run('UPDATE api_tokens SET scopes = :scopes WHERE workspace_id = :ws AND project_id = :project AND id = :id', {
      scopes: JSON.stringify(next),
      project: projectId,
      id: token.id,
    })
    forget()
    actor.audit('token_claim_removed', token.id, { project: projectId, name: token.name, before: scopes, after: next })
    return { ok: true, scopes: next }
  }

  // The link opened and the agent said what it is (POST /api/v1/agent/hello):
  // kind, machine and capabilities, validated by the caller. Display, and
  // what the machine's own policy narrows; never a widening.
  function hello(row, { kind, machine, capabilities }) {
    // An older hello of the same process (`link`, counted by `seq`) that
    // arrives after a newer one: it is heard, and changes nothing it said.
    const was = capsOf(row)
    if (
      typeof capabilities?.link === 'string' &&
      was.link === capabilities.link &&
      Number.isSafeInteger(was.seq) &&
      Number.isSafeInteger(capabilities.seq) &&
      capabilities.seq < was.seq
    ) {
      t.run('UPDATE agents SET last_seen_at = :at WHERE workspace_id = :ws AND id = :id', { at: iso(), id: row.id })
      forget()
      return get(row.project_id, row.id)
    }
    const label = cleanMachine(machine)
    t.run(
      'UPDATE agents SET kind = :kind, machine = :machine, capabilities = :caps, last_seen_at = :at WHERE workspace_id = :ws AND id = :id',
      {
        kind: LINK_KINDS.includes(kind) ? kind : 'custom',
        machine: label || row.machine || null,
        caps: JSON.stringify(capabilities || {}),
        at: iso(),
        id: row.id,
      },
    )
    forget()
    return get(row.project_id, row.id)
  }
  // What the agent's machine said it allows (hello), as the approval rules
  // read it. Nothing here is ever more than the machine said.
  function machinePolicy(row) {
    const policy = linked(row) ? capsOf(row).policy || {} : {}
    const approvals = ['owner', 'admins'].includes(policy.approvals) ? policy.approvals : 'none'
    const commands =
      approvals !== 'none' && Array.isArray(policy.commands) ? policy.commands.filter((item) => typeof item === 'string') : []
    const auto =
      approvals !== 'none' && Array.isArray(policy.auto)
        ? policy.auto.filter((kind) => kind === 'edits' || (kind === 'commands' && commands.length > 0))
        : []
    // When it answers in a shared thread: "thread" honors a thread set to
    // answer every message; "mention" (also an older machine that did not
    // say) answers an @mention or Send to agent only (src/agent/triggers.js).
    return {
      audience: policy.audience === 'owner' ? 'owner' : 'server',
      approvals,
      commands,
      auto,
      respond: policy.respond === 'thread' ? 'thread' : 'mention',
    }
  }
  // On a machine that takes approvals from the person who connected it
  // alone, "allow without asking" counts only when that same person set it:
  // nobody else can take them out of the loop.
  const ownerOnly = (row) => machinePolicy(row).approvals === 'owner'
  const ruleStands = (row) =>
    row.approval_rule !== 'auto' || !ownerOnly(row) || (Boolean(row.created_by) && row.approval_rule_by === row.created_by)
  const approvalOf = (row) => {
    const machine = machinePolicy(row)
    return {
      approvalRule: ruleStands(row) ? row.approval_rule : 'ask',
      approvalChangeRole: row.approval_change_role,
      approvalAnswerRole: row.approval_answer_role,
      machineApprovals: machine.approvals,
      machineAuto: machine.auto,
    }
  }
  // The rule in effect for this agent's requests, per kind: what a fix is told.
  const approvalRules = (row) => ({
    edits: approvalRuleFor(approvalOf(row), 'edits'),
    commands: approvalRuleFor(approvalOf(row), 'commands'),
    // The person who connected the agent set the rule themself (a machine that said "owner" asks for this).
    byOwner: row.approval_rule === 'auto' && Boolean(row.created_by) && row.approval_rule_by === row.created_by,
  })
  // Whether a machine takes edits from the board at all, and how its
  // requests are answered: "none" (reads and answers), "ask" or "auto".
  function editMode(row) {
    const machine = machinePolicy(row)
    if (machine.approvals === 'none') return 'none'
    return approvalRules(row).edits === 'auto' ? 'auto' : 'ask'
  }
  // May this person answer this agent's permission cards, and if not, why
  // (said on the card). Every rule must hold: the agent's answer role, its
  // audience and the project's trust (the same as sending it work), and the
  // level its own machine set ("owner": only the person who connected it).
  function answerCheck(row, { userId, role, boardId = null }) {
    const machine = machinePolicy(row)
    const owner = people().get(row.created_by) || null
    if (!live(row)) return { ok: false, reason: `${row.name} was revoked.` }
    if (machine.approvals === 'none')
      return { ok: false, reason: `${row.name} reads and answers only: its machine takes no approvals from the board.` }
    const who =
      machine.approvals === 'owner'
        ? personName(owner)
        : row.approval_answer_role === 'owner'
          ? `an owner ${row.name} takes work from`
          : `an admin ${row.name} takes work from`
    const no = { ok: false, reason: `Waiting for ${who} to allow or deny this.` }
    const isOwner = Boolean(userId && row.created_by === userId)
    const roleOk = machine.approvals === 'owner' ? isOwner && roleAtLeast(role, 'member') : canAnswerApproval(role, approvalOf(row))
    if (!userId || !roleOk) return no
    if (!inAudience(row, userId) || !trusted(row.project_id, boardId, userId)) return no
    if (machine.approvals === 'owner' && !isOwner) return no
    return { ok: true, reason: null, owner: isOwner }
  }
  // The link opened (hello): when the machine no longer allows "without
  // asking", a stored "always allow" does not wait for it to come back. It
  // is set to "ask" again, in the open. `audit(action, target, detail)`.
  // Also says, when it changed, what the machine allows now.
  function helloPolicy(before, after, audit) {
    const was = machinePolicy(before)
    const now = machinePolicy(after)
    const shape = (policy) => ({ approvals: policy.approvals, commands: policy.commands.length, auto: policy.auto })
    if (JSON.stringify(shape(was)) !== JSON.stringify(shape(now)))
      audit?.('agent_edit_mode_changed', after.id, {
        project: after.project_id,
        name: after.name,
        before: shape(was),
        after: shape(now),
        by: 'machine',
      })
    // What each tier may do, as the machine said it (line states per path
    // and tier, and its team setting): a change is written down, line by line.
    const summaryOf = (row) => (linked(row) ? cleanCapabilitySummary(capsOf(row).summary) : null)
    const wasSummary = summaryOf(before)
    const nowSummary = summaryOf(after)
    if (JSON.stringify(wasSummary) !== JSON.stringify(nowSummary))
      audit?.('agent_capabilities_changed', after.id, {
        project: after.project_id,
        name: after.name,
        changed: summaryChanges(wasSummary, nowSummary),
        before: wasSummary,
        after: nowSummary,
        by: 'machine',
      })
    if (after.approval_rule === 'auto' && (!ruleStands(after) || !approvalAutoAvailable(approvalOf(after)))) {
      t.run("UPDATE agents SET approval_rule = 'ask' WHERE workspace_id = :ws AND id = :id", { id: after.id })
      audit?.('agent_approval_rule_changed', after.id, {
        project: after.project_id,
        name: after.name,
        before: { rule: 'auto' },
        after: { rule: 'ask' },
        reason: 'the machine no longer allows requests without asking',
      })
      forget()
    }
    return get(after.project_id, after.id)
  }
  // A claim-scoped token was heard from: its agent is online, and its
  // last-seen time is written down at most once a minute. The claims it
  // holds are alive too: their heartbeat (migration 19) moves on, at most
  // once per CLAIM_HEARTBEAT.touchEveryMs, so a claim whose machine stopped
  // calling ages out (src/hosted/claim-sweep.js).
  function seen(row, { renew = true } = {}) {
    if (!row) return
    if (renew) touchClaims(row)
    if (!presence) return
    const { save } = presence.seen(t.workspaceId, row.project_id, row.id, row.name)
    if (save) t.run('UPDATE agents SET last_seen_at = :at WHERE workspace_id = :ws AND id = :id', { at: iso(), id: row.id })
  }
  function touchClaims(row, board = null, number = null) {
    if (!row.token_id) return
    const at = now()
    t.run(
      `UPDATE agent_claims SET heartbeat_at = :at WHERE workspace_id = :ws AND project_id = :project AND token_id = :token
         AND board_id = COALESCE(:board, board_id) AND comment_number = COALESCE(:number, comment_number) AND ended_at IS NULL AND COALESCE(heartbeat_at, '') < :before`,
      {
        project: row.project_id,
        token: row.token_id,
        board,
        number,
        at: at.toISOString(),
        before: new Date(at.getTime() - CLAIM_HEARTBEAT.touchEveryMs).toISOString(),
      },
    )
  }

  // An agent's name makes the handle people @mention it by
  // (src/agent/triggers.js agentHandles): never "agent", which every agent
  // answers to, nor a member's handle, which would wake it when they meant
  // the person. A problem to show, or null.
  function nameProblem(name) {
    const handle = mentionHandle(name)
    if (!handle) return null
    if (handle === 'agent') return 'name: every agent answers to @agent already. Give it a name of its own'
    for (const person of people().values())
      if (String(person.handle || '').toLowerCase() === handle)
        return `name: @${handle} is a member of this workspace, so a mention of them would wake the agent. Pick another name`
    return null
  }

  // The handles that wake this agent in a message: agentHandles, less any
  // that is a member's handle. A mention resolves to a person first, so a
  // member who joined later with an agent's handle (or took it as theirs)
  // is mentioned, and the agent is not woken by it.
  function triggerHandles(agent) {
    const members = new Set([...people().values()].map((person) => String(person.handle || '').toLowerCase()).filter(Boolean))
    return agentHandles(agent).filter((handle) => !members.has(handle))
  }

  // The agent a comment's own text asks for (the solo engine sends a comment to an agent only when asked, as a 1.x
  // board does): { asked: false } when it mentions none; { asked: true, agentId } for an @handle of a live agent of
  // the project (its own handle, not the @agent every agent answers to); { asked: true, agentId: undefined } for
  // @agent (the project's default, else any agent).
  function mentionedAgent(projectId, body) {
    const said = extractMentions(addressableText(body))
    if (!said.length) return { asked: false }
    for (const row of rows(projectId))
      if (live(row) && triggerHandles(row).some((handle) => handle !== 'agent' && said.includes(handle)))
        return { asked: true, agentId: row.id }
    return said.includes('agent') ? { asked: true, agentId: undefined } : { asked: false }
  }

  // An online connected agent that a human reply's @mention can wake for a
  // read-only answer in the thread (null when nobody is named, offline, not a
  // connected chat agent, or this person may not use it).
  function replyMentionTarget(projectId, body, viewer) {
    const asked = mentionedAgent(projectId, body)
    if (!asked.asked) return null
    const targetId = asked.agentId ?? defaultId(projectId)
    if (!targetId) return null
    const row = get(projectId, targetId)
    if (!row || !chatCheck(row, viewer).ok) return null
    return row.id
  }

  // ---- Audience ----

  const people = () =>
    once('people', () => {
      const out = new Map()
      for (const row of t.all(
        'SELECT m.user_id, m.role, u.handle, u.display_name FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.workspace_id = :ws',
      ))
        out.set(row.user_id, { userId: row.user_id, role: row.role, handle: row.handle, displayName: row.display_name })
      return out
    })
  // The named members of a "members" audience who are still in the workspace.
  const namedUsers = (row) => parseList(row.audience_users).filter((id) => id !== row.created_by && people().has(id))
  // Whether this person is in the agent's audience. (Whether the agent
  // policy lets them send work to an agent at all is `trusted` below: both
  // must hold.)
  // The agent's own machine said it takes work from its connector only
  // (`shapewall agent connect --audience owner`): the last word, whatever
  // the audience here says.
  const machineOwnerOnly = (row) => linked(row) && capsOf(row).policy?.audience === 'owner'
  function inAudience(row, userId) {
    if (!row || !userId) return false
    if (machineOwnerOnly(row)) return Boolean(row.created_by) && row.created_by === userId
    if (row.audience === 'trusted') return true
    if (row.created_by && row.created_by === userId) return true
    return row.audience === 'members' && namedUsers(row).includes(userId)
  }
  const trusted = (projectId, boardId, userId) => trustedMember({ ...t, handleFor }, agentPolicy(t, projectId, boardId), userId)
  // The audience in words and names, for whoever looks at the agent.
  function audienceOf(row) {
    const owner = people().get(row.created_by) || null
    const named = row.audience === 'members' ? namedUsers(row).map((id) => people().get(id)) : []
    const names = [personName(owner), ...named.map(personName)]
    // Narrowed on the agent's machine: what is in effect, said plainly.
    if (machineOwnerOnly(row) && row.audience !== 'owner')
      return {
        kind: row.audience,
        effective: 'owner',
        inherited: false,
        text: `Only ${personName(owner)} (set on the agent's own machine)`,
        people: owner ? [{ handle: owner.handle, displayName: owner.displayName }] : [],
      }
    return {
      kind: row.audience,
      effective: row.audience,
      // Kept from before 0.4.0, never chosen.
      inherited: Boolean(row.audience_inherited) && row.audience === 'trusted',
      text:
        row.audience === 'trusted'
          ? "Everyone this project's guardrails trust"
          : row.audience === 'owner'
            ? `Only ${personName(owner)}`
            : listNames(names),
      people: (row.audience === 'trusted' ? [] : [owner, ...named]).filter(Boolean).map((person) => ({
        handle: person.handle,
        displayName: person.displayName,
      })),
    }
  }
  // May this person send the agent work, and if not, why (said on the board).
  function sendCheck(row, { userId, role, boardId = null }) {
    if (!roleAtLeast(role, 'member')) return { ok: false, reason: 'Viewers cannot send work to an agent.' }
    if (!live(row)) return { ok: false, reason: `${row.name} was revoked.` }
    if (!trusted(row.project_id, boardId, userId))
      return { ok: false, reason: "This project's guardrails do not let you send work to an agent. Ask an admin." }
    if (inAudience(row, userId)) return { ok: true, reason: null }
    const audience = audienceOf(row)
    const ownerName = personName(people().get(row.created_by))
    return {
      ok: false,
      reason:
        row.audience === 'owner'
          ? `${audience.text} can send work to ${row.name}. Ask them to share it.`
          : `${row.name} takes work from ${audience.text} only. Ask ${ownerName} to add you.`,
    }
  }

  // May this person chat with the agent right now, and if not, why (said
  // in the picker and under the composer). Chat needs a connected agent
  // that chats, the same rules as sending it work, and an open link.
  function chatCheck(row, { userId, role, boardId = null }) {
    if (!live(row)) return { ok: false, code: 'agent_revoked', reason: `${row.name} was revoked.` }
    if (!linked(row) || capsOf(row).chat !== true)
      return {
        ok: false,
        code: 'no_chat',
        reason: `${row.name} takes comments only. Chat needs an agent connected with "shapewall agent connect".`,
      }
    const send = sendCheck(row, { userId, role, boardId })
    if (!send.ok) return { ok: false, code: 'agent_audience', reason: send.reason.replace(/send work to/g, 'use') }
    if (!linkOf(row)) return { ok: false, code: 'agent_offline', reason: `${row.name} is offline.` }
    return { ok: true, code: null, reason: null }
  }
  // What a connected agent said it can do, for the board and the console.
  function linkView(row) {
    if (!linked(row)) return { connected: false }
    const caps = capsOf(row)
    const link = linkOf(row)
    const version = typeof caps.version === 'string' ? caps.version : null
    const serverVersion = runningVersion().version
    const outdated = Boolean(version && compareVersions(version, serverVersion) === -1)
    return {
      connected: true,
      connectedAt: link?.connectedAt || null,
      chats: caps.chat === true,
      version,
      serverVersion,
      outdated,
      // Read and answer only: the machine refuses edits and commands itself.
      capabilities: {
        chat: caps.chat === true,
        edits: caps.edits === true,
        commands: caps.commands === true,
        images: caps.images === true,
      },
      policy: machinePolicy(row),
      // What each trust tier may do there, as its machine last said (line
      // states, src/agent/capability-render.js). null: an older machine.
      summary: cleanCapabilitySummary(caps.summary),
      // The "What it can do" card (src/agent/capability-views.js): those
      // states, with this agent's and the project's narrowing over them.
      card: summaryCard(cleanCapabilitySummary(caps.summary), { narrowing: narrowingForAgent(t, row), remote: origin }),
      maxTurns: Number.isInteger(caps.maxTurns) ? caps.maxTurns : null,
      // The instruction files its sessions read, as its last hello said (names and hashes, no content).
      instructions: presence?.instructionsOf(t.workspaceId, row.id) || [],
      // Safe execution options (model, thought_level) and vision support from the live link's hello.
      vision: Boolean(caps.images || presence?.sessionInfoOf?.(t.workspaceId, row.id)?.vision),
      sessionOptions: presence?.sessionInfoOf?.(t.workspaceId, row.id)?.options || [],
    }
  }
  // Edits from the board, as the board says it about this agent: whether
  // its machine takes them, how requests are answered, and whether this
  // person may press Fix and answer its cards (with the reason when not).
  function editsView(row, viewer, { boardId = null } = {}) {
    const mode = editMode(row)
    const machine = machinePolicy(row)
    const answer = mode === 'none' ? { ok: false, reason: null } : answerCheck(row, { ...viewer, boardId })
    const chat = chatCheck(row, { ...viewer, boardId })
    const fix =
      mode === 'none'
        ? {
            ok: false,
            reason: `${row.name} reads and answers only. Edits are switched on on its own machine (shapewall agent connect --approvals).`,
          }
        : chat.ok
          ? { ok: true, reason: null }
          : { ok: false, reason: chat.reason }
    const ownConnector = Boolean(viewer?.userId && row.created_by && row.created_by === viewer.userId)
    return {
      mode,
      text:
        mode === 'none'
          ? 'Reads and answers'
          : mode === 'auto'
            ? 'Edits on a branch, allowed without asking'
            : machine.approvals === 'owner' && ownConnector
              ? 'Edits on a branch, each approved by you here'
              : `Edits on a branch, each allowed by ${machine.approvals === 'owner' ? 'the person who connected it' : row.approval_answer_role === 'owner' ? 'an owner' : 'an admin'}`,
      commands: machine.commands.length,
      owner: ownConnector,
      answer: { ok: answer.ok, reason: answer.reason },
      fix,
    }
  }

  // ---- Routing ----

  // The agent a comment is addressed to, while that agent can still take
  // work; null means any agent. A comment addressed to a revoked agent is
  // never stuck: any agent may take it.
  function addressOf(projectId, row) {
    const agent = row?.agent_id ? get(projectId, row.agent_id) : null
    return live(agent) ? agent.id : null
  }
  // Addresses a comment a person just sent (or that was vouched for when it
  // was written). `wanted`: an agent id, null for any agent, or undefined
  // for the project's default agent when this person may use it (any agent
  // otherwise). Throws when the named agent is not theirs to use.
  function address(projectId, boardId, row, { userId, role }, wanted = undefined) {
    let agent = null
    if (wanted === undefined) {
      const candidate = defaultAgent(projectId)
      if (candidate && inAudience(candidate, userId)) {
        const mentionOnly = effectiveAgentSettings(t, candidate, boardId).onlyMentions
        const body = typeof row?.body === 'string' ? row.body : null
        if (!mentionOnly || body === null) {
          agent = candidate
        } else {
          const mentioned = extractMentions(body)
          const handles = triggerHandles(candidate)
          agent = mentioned.includes('agent') || handles.some((h) => mentioned.includes(h)) ? candidate : null
        }
      }
    } else if (wanted !== null) {
      agent = get(projectId, wanted)
      if (!live(agent)) throw new HttpError(404, 'unknown_agent', 'No such agent in this project. It may have been revoked.')
      const check = sendCheck(agent, { userId, role, boardId })
      if (!check.ok) throw new HttpError(403, 'agent_audience', check.reason)
    }
    t.run(
      'UPDATE comments SET agent_id = :agent WHERE workspace_id = :ws AND project_id = :project AND board_id = :board AND number = :number',
      { project: projectId, board: boardId, number: row.number, agent: agent?.id || null },
    )
    forget()
    return agent?.id || null
  }
  // "Let any agent take it": a comment that waits for one agent goes to
  // whichever agent takes it first. Returns the agent it was waiting for.
  function release(actor, projectId, boardId, row) {
    const from = addressOf(projectId, row)
    if (row.agent_id) {
      const createdMs = row.created_at ? Date.parse(row.created_at) : NaN
      const bumpedAt =
        row.dispatch_at && Number.isFinite(createdMs) && row.dispatch_at <= row.created_at
          ? new Date(Math.max(now().getTime(), createdMs + 1)).toISOString()
          : row.dispatch_at
      t.run(
        'UPDATE comments SET agent_id = NULL, dispatch_at = :at WHERE workspace_id = :ws AND project_id = :project AND board_id = :board AND number = :number',
        { project: projectId, board: boardId, number: row.number, at: bumpedAt },
      )
    }
    forget()
    if (from)
      actor.audit('agent_queue_released', `${boardId}#${row.number}`, {
        project: projectId,
        from,
        fromName: get(projectId, from)?.name || null,
        to: null,
      })
    return from
  }
  // May this agent take this comment? The two rules a token cannot get
  // around: a comment sent to another agent is not its to take, and it only
  // takes work from people in its audience (the person whose vouch stands on
  // the comment, `dispatch_by`).
  function claimCheck(agent, projectId, row, { explicit = false } = {}) {
    if (!agent) return { ok: false, code: 'not_an_agent', message: 'This token is not an agent.' }
    const addressed = addressOf(projectId, row)
    if (addressed && addressed !== agent.id)
      return { ok: false, code: 'addressed_elsewhere', message: 'This comment was sent to another agent.' }
    if (!inAudience(agent, row.dispatch_by))
      return { ok: false, code: 'agent_audience', message: "This comment was sent by someone outside this agent's audience." }
    if (
      !explicit &&
      addressed !== agent.id &&
      typeof row?.body === 'string' &&
      effectiveAgentSettings(t, agent, row?.board_id || null).onlyMentions
    ) {
      const mentioned = extractMentions(row.body)
      const handles = triggerHandles(agent)
      if (!mentioned.includes('agent') && !handles.some((h) => mentioned.includes(h)))
        return { ok: false, code: 'mention_required', message: 'This agent only takes comments that mention @agent or its name.' }
    }
    return { ok: true, code: null, message: null }
  }

  // Whether this agent's token holds the comment right now (it took it and
  // has not finished). `row`: a comment row, or its COMMENT_ROUTING.
  function holds(agent, projectId, row) {
    if (!agent || !row) return false
    const board = row.board_id
    const number = row.number
    return (held(projectId).get(agent.token_id) || []).some((item) => item.board === board && item.number === number)
  }
  // May this agent's token work on this comment at all (read it, reply, set
  // a status, ask for an approval)? Yes while it holds it, whatever changed
  // since: an audience governs new work, and never strands work under way.
  // Otherwise the rule for taking it (claimCheck).
  function workCheck(agent, projectId, row) {
    if (holds(agent, projectId, row)) return { ok: true, code: null, message: null }
    return claimCheck(agent, projectId, row)
  }
  // May this agent's token read a reply this person wrote? Only people in
  // its audience (the same rule as sending it work): someone the agent
  // policy trusts but this agent does not take work from cannot steer it
  // through a reply. While it holds the comment, the person whose approval
  // stands on it stays readable too.
  function replyVisible(agent, projectId, row, userId) {
    if (!agent || !userId) return false
    return inAudience(agent, userId) || (userId === row?.dispatch_by && holds(agent, projectId, row))
  }

  // ---- Agents that are gone ----

  // Every comment an agent holds, by the newest claim on it: [{ token_id,
  // board, number }] for open comments that read queued or working.
  function heldBy(projectId) {
    const latest = new Map()
    for (const claim of t.all(
      `SELECT c.token_id, c.board_id, c.comment_number FROM agent_claims c
       JOIN comments m ON m.workspace_id = c.workspace_id AND m.project_id = c.project_id AND m.board_id = c.board_id AND m.number = c.comment_number
       WHERE c.workspace_id = :ws AND c.project_id = :project AND m.status = 'open' AND m.agent_status IN ('queued', 'working')
       ORDER BY c.created_at, c.rowid`,
      { project: projectId },
    ))
      latest.set(`${claim.board_id}#${claim.comment_number}`, {
        token_id: claim.token_id,
        board: claim.board_id,
        number: claim.comment_number,
      })
    return [...latest.values()]
  }
  // An agent that can no longer take work lets go of everything: the
  // comments it holds lose their working status and go to any agent (their
  // claims end, their usage records close with the reason), the comments
  // that waited for it go to any agent, and the project loses it as default.
  // `audit` hears one agent_queue_released per comment. Safe to run again.
  function releaseAgent(projectId, agent, { audit = null, reason = 'revoked', holding = null } = {}) {
    const at = iso()
    const where = 'workspace_id = :ws AND project_id = :project AND board_id = :board AND number = :number'
    const mine = (holding || heldBy(projectId)).filter((item) => item.token_id === agent.token_id)
    const said = (item, was) =>
      audit?.('agent_queue_released', `${item.board}#${item.number}`, {
        project: projectId,
        from: agent.id,
        fromName: agent.name,
        to: null,
        reason,
        was,
      })
    for (const item of mine) {
      t.run(
        `UPDATE agent_runs SET ended_at = :at, outcome = :reason, ${RUN_DURATION} WHERE workspace_id = :ws AND project_id = :project AND agent_id = :agent AND board_id = :board AND comment_number = :number AND ended_at IS NULL`,
        { project: projectId, agent: agent.id, board: item.board, number: item.number, at, reason },
      )
      t.run(`UPDATE comments SET agent_status = NULL, agent_status_at = NULL, agent_id = NULL WHERE ${where}`, {
        project: projectId,
        board: item.board,
        number: item.number,
      })
      said(item, 'working')
    }
    t.run(
      'UPDATE agent_claims SET ended_at = :at WHERE workspace_id = :ws AND project_id = :project AND token_id = :token AND ended_at IS NULL',
      { project: projectId, token: agent.token_id, at },
    )
    const queued = t
      .all(
        "SELECT board_id, number FROM comments WHERE workspace_id = :ws AND project_id = :project AND agent_id = :agent AND status = 'open' AND agent_status IS NULL",
        { project: projectId, agent: agent.id },
      )
      .map((comment) => ({ board: comment.board_id, number: comment.number }))
    for (const item of queued) {
      t.run(`UPDATE comments SET agent_id = NULL WHERE ${where}`, { project: projectId, board: item.board, number: item.number })
      said(item, 'waiting')
    }
    const wasDefault = defaultId(projectId) === agent.id
    if (wasDefault) {
      t.run('UPDATE projects SET default_agent_id = NULL WHERE workspace_id = :ws AND id = :project', { project: projectId })
      audit?.('agent_default_changed', projectId, { before: agent.id, beforeName: agent.name, after: null, afterName: null, reason })
    }
    presence?.forgetAgent(t.workspaceId, agent.id)
    forget()
    return { comments: queued.length, held: mine.length, wasDefault }
  }
  // The same for every agent of the project that stopped being able to take
  // work by another road: its token expired, was revoked with its maker's
  // other grants, or its maker is no longer an admin. Run where such an
  // agent would be seen (a token's call, the board's list, the console), so
  // nothing reads "working" under an agent that is gone, and a revoked agent
  // is never shown as the default.
  function releaseGone(projectId, audit = null) {
    const gone = rows(projectId).filter((row) => !live(row))
    if (!gone.length) return 0
    const holding = heldBy(projectId)
    const addressed = new Set(
      t
        .all(
          "SELECT DISTINCT agent_id FROM comments WHERE workspace_id = :ws AND project_id = :project AND agent_id IS NOT NULL AND status = 'open' AND agent_status IS NULL",
          { project: projectId },
        )
        .map((row) => row.agent_id),
    )
    const open = new Set(
      t
        .all('SELECT DISTINCT token_id FROM agent_claims WHERE workspace_id = :ws AND project_id = :project AND ended_at IS NULL', {
          project: projectId,
        })
        .map((row) => row.token_id),
    )
    const fallback = defaultId(projectId)
    let released = 0
    for (const agent of gone) {
      const busy = holding.some((item) => item.token_id === agent.token_id)
      if (!busy && !addressed.has(agent.id) && !open.has(agent.token_id) && fallback !== agent.id) continue
      const reason = agent.token_revoked_at ? 'revoked' : agent.token_expires_at && agent.token_expires_at <= iso() ? 'expired' : 'inactive'
      releaseAgent(projectId, agent, { audit, reason, holding })
      released += 1
    }
    return released
  }

  // ---- Usage records (the groundwork of the usage dashboard) ----

  // One row per comment an agent took: who asked, which agent, where, when.
  // No comment text, no answer. The model, effort and token columns stay
  // NULL: a watcher reports none of them.
  function startRun({ projectId, boardId, number, agentId, claimId, askedBy }) {
    t.run(
      `INSERT INTO agent_runs (workspace_id, project_id, id, kind, agent_id, claim_id, board_id, comment_number, asked_by, started_at,
         agent_owner)
       VALUES (:ws, :project, :id, 'fix', :agent, :claim, :board, :number, :asked, :at,
         (SELECT a.created_by FROM agents a WHERE a.id = :agent))`,
      {
        project: projectId,
        id: newId('run'),
        agent: agentId || null,
        claim: claimId,
        board: boardId,
        number,
        asked: askedBy || null,
        at: iso(),
      },
    )
  }
  // `by`: 'person' when a person's change on the board ends them (recorded,
  // migration 20: that token may not write a status on the comment again).
  function closeCommentClaims(project, board, number, by = null) {
    const ended = t.run(
      'UPDATE agent_claims SET ended_at = :at, ended_by = :by WHERE workspace_id = :ws AND project_id = :project AND board_id = :board AND comment_number = :number AND ended_at IS NULL',
      { project, board, number, at: iso(), by },
    )
    if (Number(ended.changes)) closeRuns(project)
  }
  // Closes the record of every run whose claim ended, with how it ended:
  // the status the agent left (done, needs-human, branch-ready), "resolved"
  // when the comment was resolved meanwhile, "released" when the claim was
  // dropped with nothing to show, "removed" when the comment is gone. A run
  // whose claim was swept away and followed by another claim on the same
  // comment is "stale": what the comment says now is the later run's doing.
  function closeRuns(projectId) {
    const ended = t.all(
      `SELECT r.id, r.claim_id, r.board_id, r.comment_number, c.ended_at FROM agent_runs r
       JOIN agent_claims c ON c.id = r.claim_id AND c.workspace_id = r.workspace_id
       WHERE r.workspace_id = :ws AND r.project_id = :project AND r.kind != 'review' AND r.ended_at IS NULL AND c.ended_at IS NOT NULL`,
      { project: projectId },
    )
    for (const run of ended) {
      const comment = t.get(
        'SELECT status, agent_status, resolved_at FROM comments WHERE workspace_id = :ws AND project_id = :project AND board_id = :board AND number = :number',
        { project: projectId, board: run.board_id, number: run.comment_number },
      )
      const newest = t.get(
        'SELECT id FROM agent_claims WHERE workspace_id = :ws AND project_id = :project AND board_id = :board AND comment_number = :number ORDER BY created_at DESC, rowid DESC LIMIT 1',
        { project: projectId, board: run.board_id, number: run.comment_number },
      )
      const outcome = !comment
        ? 'removed'
        : newest && newest.id !== run.claim_id
          ? 'stale'
          : comment.status === 'resolved'
            ? 'resolved'
            : ['done', 'needs-human', 'branch-ready'].includes(comment.agent_status)
              ? comment.agent_status
              : 'released'
      const at =
        comment?.status === 'resolved' && comment.resolved_at && comment.resolved_at < run.ended_at ? comment.resolved_at : run.ended_at
      t.run(`UPDATE agent_runs SET ended_at = :at, outcome = :outcome, ${RUN_DURATION} WHERE workspace_id = :ws AND id = :id`, {
        id: run.id,
        at,
        outcome,
      })
    }
    return ended.length
  }

  // ---- Views ----

  const face = (row) => ({
    icon: isBuiltInIcon(row.icon) || isUploadIcon(row.icon) ? row.icon : null,
    tint: isAgentTint(row.tint) ? row.tint : null,
    logo: logoForAgent(row.kind),
  })
  const iconUrlOf = (row) =>
    isUploadIcon(row.icon)
      ? `/api/workspaces/${t.workspaceId}/projects/${row.project_id}/agents/${row.id}/icon?v=${row.icon.slice('upload:'.length)}`
      : null
  // An agent as a board member sees it. No token id, prefix or scope, and
  // no account id: names, a face, a state, and what this viewer may do.
  function boardView(row, viewer, { boardId = null } = {}) {
    const check = sendCheck(row, { ...viewer, boardId })
    const mine = (list) => (list || []).filter((item) => !boardId || item.board === boardId).map((item) => item.number)
    const working = held(row.project_id).get(row.token_id) || []
    const queued = waiting(row.project_id).get(row.id) || []
    return {
      id: row.id,
      name: row.name,
      kind: row.kind,
      // The @handles that wake it (never "agent", which every agent answers to):
      // the board lists each agent once under them, and says who a mention reaches.
      handles: triggerHandles(row).filter((handle) => handle !== 'agent'),
      ...face(row),
      iconUrl: iconUrlOf(row),
      machine: row.machine || null,
      ...stateOf(row),
      isDefault: defaultId(row.project_id) === row.id,
      mine: Boolean(viewer.userId && row.created_by === viewer.userId),
      audience: audienceOf(row),
      canSend: check.ok,
      reason: check.reason,
      // A connected agent: whether it chats, and whether this person may
      // chat with it right now (with the reason when not).
      link: (() => {
        // Its instruction files only for someone who may use it, and then
        // names only: sizes and hashes stay in the console.
        const link = linkView(row)
        if (!link.connected) return link
        if (check.ok || chatCheck(row, { ...viewer, boardId }).ok)
          return { ...link, instructions: (link.instructions || []).map((file) => ({ scope: file.scope, path: file.path })) }
        const rest = { ...link }
        delete rest.instructions
        return rest
      })(),
      edits: editsView(row, viewer, { boardId }),
      // What it can do on a fix this person alone asks for, compact (the board's agent panel).
      can: (() => {
        const summary = linked(row) ? cleanCapabilitySummary(capsOf(row).summary) : null
        if (!summary) return null
        const narrowing = narrowingForAgent(t, row, boardId)
        const tier = viewerTier(summary, {
          audience: row.audience,
          machineAudience: machinePolicy(row).audience,
          owner: Boolean(viewer.userId) && viewer.userId === row.created_by,
          narrowing,
        })
        return compactCard(summaryCard(summary, { narrowing }), { path: 'fix', tier })
      })(),
      // The same for a chat turn this person alone asks for: what the chat
      // panel says the agent does from there (chat/header.jsx AgentDestination).
      chatCan: (() => {
        const summary = linked(row) ? cleanCapabilitySummary(capsOf(row).summary) : null
        if (!summary) return null
        const narrowing = narrowingForAgent(t, row, boardId)
        const tier = viewerTier(summary, {
          audience: row.audience,
          machineAudience: machinePolicy(row).audience,
          owner: Boolean(viewer.userId) && viewer.userId === row.created_by,
          narrowing,
        })
        return compactCard(summaryCard(summary, { narrowing }), { path: 'chat', tier })
      })(),
      chat: (() => {
        const chat = chatCheck(row, { ...viewer, boardId })
        return { ok: chat.ok, code: chat.code, reason: chat.reason }
      })(),
      working: mine(working),
      queued: mine(queued),
      // What it holds on the project's other boards, as counts.
      elsewhere: { working: working.length - mine(working).length, queued: queued.length - mine(queued).length },
    }
  }
  // The agents of a project for its board: the ones that can take work.
  function boardList(projectId, viewer, { boardId = null, audit = null } = {}) {
    releaseGone(projectId, audit)
    noteHidden(projectId, audit)
    const agents = listed(projectId)
      .filter((row) => live(row))
      .map((row) => boardView(row, viewer, { boardId }))
    return {
      agents,
      defaultAgentId: defaultAgent(projectId)?.id || null,
      // Whether this person may send work to an agent at all (the agent policy).
      canSend: roleAtLeast(viewer.role, 'member') && trusted(projectId, boardId, viewer.userId),
      // Sent to any agent and not taken yet, on this board.
      unassigned: (waiting(projectId).get('') || []).filter((item) => !boardId || item.board === boardId).map((item) => item.number),
    }
  }
  // An agent as the console shows it to an admin: everything above plus its
  // settings, its token (what the Tokens page shows of it) and who made it.
  function consoleView(row) {
    const working = held(row.project_id).get(row.token_id) || []
    const queued = waiting(row.project_id).get(row.id) || []
    const audience = audienceOf(row)
    const approval = approvalOf(row)
    const machine = machinePolicy(row)
    return {
      id: row.id,
      name: row.name,
      kind: row.kind,
      ...face(row),
      iconUrl: iconUrlOf(row),
      machine: row.machine || null,
      ...stateOf(row),
      projectId: row.project_id,
      projectName: row.project_name,
      isDefault: defaultId(row.project_id) === row.id,
      audience: {
        ...audience,
        users: row.audience === 'members' ? namedUsers(row).map((id) => ({ userId: id, ...pick(people().get(id)) })) : [],
      },
      approval: {
        rule: row.approval_rule,
        effectiveRule: effectiveApprovalRule(approval),
        autoAvailable: approvalAutoAvailable(approval),
        changeRole: row.approval_change_role,
        answerRole: row.approval_answer_role,
        // What its own machine allows: the ceiling for everything above.
        mode: editMode(row),
        machine: { approvals: machine.approvals, commands: machine.commands, auto: machine.auto },
        rules: { edits: approvalRules(row).edits, commands: approvalRules(row).commands },
        // Who may switch "allow without asking" on: only the person who connected it, when its machine says "owner".
        autoBy: ownerOnly(row) ? 'owner' : 'role',
      },
      counts: { working: working.length, queued: queued.length },
      settings: effectiveAgentSettings(t, row),
      // P-05: a stored value equal to the project's reads as the project default.
      overrides: realOverrides(parseAgentSettings(row.settings), projectAgentDefaults(t, row.project_id)),
      projectDefaults: projectAgentDefaults(t, row.project_id),
      projectCaps: narrowingOf(t, row.project_id),
      link: { ...linkView(row), streams: linkOf(row)?.streams || 0 },
      createdAt: row.created_at,
      createdBy: row.created_by
        ? { userId: row.created_by, ...pick(people().get(row.created_by)), left: !people().has(row.created_by) }
        : null,
      token: {
        id: row.token_id,
        prefix: row.token_prefix,
        scopes: parseList(row.token_scopes),
        expiresAt: row.token_expires_at,
        revokedAt: row.token_revoked_at,
      },
    }
  }
  // Every agent of the project (or, without one, of the workspace), live
  // ones first. When `ownerId` is set (for a member), returns only their own agents.
  function consoleList(projectId = null, { audit = null, ownerId = null } = {}) {
    const projects = projectId ? [projectId] : t.all('SELECT id FROM projects WHERE workspace_id = :ws').map((project) => project.id)
    for (const id of projects) {
      releaseGone(id, audit)
      noteHidden(id, audit)
    }
    const all = rows(projectId)
      .filter((row) => !dormant(row) && (!ownerId || row.created_by === ownerId))
      .map(consoleView)
    return [...all.filter((agent) => agent.state !== 'revoked'), ...all.filter((agent) => agent.state === 'revoked')]
  }

  // ---- Settings: one function each ----

  const mayManage = (actor) => {
    if (!canManageAgents(actor.role)) throw new HttpError(403, 'forbidden', 'Managing agents needs the admin role or higher.')
  }
  const mayManageRow = (actor, row) => {
    if (canManageAgents(actor.role)) return
    if (!canConnectAgent(actor.role, { memberAgents: memberAgentsEnabled() }))
      throw new HttpError(403, 'forbidden', 'Managing agents needs the admin role or higher.')
    if (!actor.userId || row.created_by !== actor.userId)
      throw new HttpError(403, 'forbidden', "Managing another person's agent needs the admin role or higher.")
  }
  const after = (projectId, agentId) => {
    forget()
    return consoleView(need(projectId, agentId))
  }

  // Name, icon, tint and kind: how the agent looks on the board. `changes`
  // holds only what changes. The name is the token's name (what the agent's
  // replies are signed with from now on).
  function setIdentity(actor, projectId, agentId, changes = {}) {
    const row = need(projectId, agentId)
    mayManageRow(actor, row)
    if (!live(row)) throw new HttpError(409, 'agent_revoked', 'This agent was revoked.')
    const before = { name: row.name, icon: row.icon || null, tint: row.tint || null, kind: row.kind }
    const next = { ...before }
    if (changes.name !== undefined) {
      const { name, problem } = cleanAgentName(changes.name)
      if (problem || !name) throw new HttpError(400, 'invalid_name', problem ? `Agent ${problem}.` : 'Agent name: 1 to 40 characters.')
      const clash = nameProblem(name)
      if (clash) throw new HttpError(400, 'agent_name_taken', `Agent ${clash}.`)
      next.name = name
    }
    if (changes.icon !== undefined) {
      if (changes.icon !== null && !isBuiltInIcon(changes.icon))
        throw new HttpError(400, 'invalid_icon', 'Choose one of the built-in icons.')
      next.icon = changes.icon
    }
    if (changes.tint !== undefined) {
      if (changes.tint !== null && !isAgentTint(changes.tint)) throw new HttpError(400, 'invalid_tint', 'Choose one of the tints.')
      next.tint = changes.tint
    }
    if (changes.kind !== undefined) {
      if (!AGENT_KINDS.includes(changes.kind)) throw new HttpError(400, 'invalid_kind', `Kind: ${AGENT_KINDS.join(', ')}.`)
      next.kind = changes.kind
    }
    if (next.name !== before.name) {
      t.run('UPDATE api_tokens SET name = :name WHERE workspace_id = :ws AND project_id = :project AND id = :id', {
        name: next.name,
        project: projectId,
        id: row.token_id,
      })
      actor.audit('agent_renamed', row.id, { project: projectId, from: before.name, to: next.name })
    }
    const look = (value) => ({ icon: value.icon, tint: value.tint, kind: value.kind })
    if (JSON.stringify(look(next)) !== JSON.stringify(look(before))) {
      t.run('UPDATE agents SET icon = :icon, tint = :tint, kind = :kind WHERE workspace_id = :ws AND id = :id', {
        ...look(next),
        id: row.id,
      })
      if (isUploadIcon(before.icon) && !isUploadIcon(next.icon)) {
        t.run('DELETE FROM agent_icons WHERE workspace_id = :ws AND agent_id = :id', { id: row.id })
      }
      actor.audit('agent_identity_changed', row.id, { project: projectId, name: next.name, before: look(before), after: look(next) })
    }
    return after(projectId, agentId)
  }

  // Custom uploaded icon (canonical 256x256 RGBA8 PNG validated by cleanAvatar).
  function setIcon(actor, projectId, agentId, pngBase64) {
    const row = need(projectId, agentId)
    mayManageRow(actor, row)
    if (!live(row)) throw new HttpError(409, 'agent_revoked', 'This agent was revoked.')
    let png
    try {
      png = cleanAvatar(pngBase64)
    } catch (err) {
      throw new HttpError(err?.statusCode || 400, err?.code || 'invalid_icon', err?.message || 'Choose a 256 by 256 PNG image.')
    }
    const digest = createHash('sha256').update(png).digest('hex')
    const icon = `upload:${digest.slice(0, 32)}`
    const before = { icon: row.icon || null, tint: row.tint || null, kind: row.kind }
    const next = { icon, tint: null, kind: row.kind }
    t.run(
      `INSERT INTO agent_icons (workspace_id, agent_id, digest, png, updated_at)
       VALUES (:ws, :id, :digest, :png, :at)
       ON CONFLICT(workspace_id, agent_id) DO UPDATE SET digest = excluded.digest, png = excluded.png, updated_at = excluded.updated_at`,
      { id: row.id, digest, png, at: iso() },
    )
    t.run('UPDATE agents SET icon = :icon, tint = NULL WHERE workspace_id = :ws AND id = :id', { icon, id: row.id })
    actor.audit('agent_identity_changed', row.id, { project: projectId, name: row.name, before, after: next })
    return after(projectId, agentId)
  }

  function getIcon(projectId, agentId) {
    if (!AGENT_ID_RE.test(String(agentId || ''))) return null
    const row = t.get(
      `SELECT i.digest, i.png FROM agent_icons i
       JOIN agents a ON a.workspace_id = i.workspace_id AND a.id = i.agent_id
       WHERE i.workspace_id = :ws AND a.project_id = :project AND i.agent_id = :id`,
      { project: projectId, id: agentId },
    )
    return row ? { digest: row.digest, png: Buffer.from(row.png) } : null
  }

  function getIconByHash(projectId, hash) {
    if (!/^[a-f0-9]{32}$/.test(String(hash || ''))) return null
    const row = t.get(
      `SELECT i.digest, i.png FROM agent_icons i
       JOIN agents a ON a.workspace_id = i.workspace_id AND a.id = i.agent_id
       WHERE i.workspace_id = :ws AND a.project_id = :project AND substr(i.digest, 1, 32) = :hash
       LIMIT 1`,
      { project: projectId, hash: String(hash) },
    )
    return row ? { digest: row.digest, png: Buffer.from(row.png) } : null
  }

  // The project's default agent: the one "Send to agent" names, and where a
  // trusted member's new comment goes. null: any agent.
  function setDefault(actor, projectId, agentId) {
    mayManage(actor)
    const row = agentId === null ? null : need(projectId, agentId)
    if (row && !live(row)) throw new HttpError(409, 'agent_revoked', 'A revoked agent cannot be the default.')
    const before = defaultId(projectId)
    if (before !== (row?.id || null)) {
      t.run('UPDATE projects SET default_agent_id = :agent WHERE workspace_id = :ws AND id = :project', {
        project: projectId,
        agent: row?.id || null,
      })
      actor.audit('agent_default_changed', projectId, {
        before,
        beforeName: get(projectId, before)?.name || null,
        after: row?.id || null,
        afterName: row?.name || null,
      })
      forget()
    }
    return row?.id || null
  }

  // Who may send the agent work: { audience, users }. `users` (account ids
  // of workspace members) only with "members"; the person who connected the
  // agent is always in.
  function setAudience(actor, projectId, agentId, { audience, users = [] } = {}) {
    const row = need(projectId, agentId)
    mayManageRow(actor, row)
    if (!live(row)) throw new HttpError(409, 'agent_revoked', 'This agent was revoked.')
    if (!AGENT_AUDIENCES.includes(audience)) throw new HttpError(400, 'invalid_audience', `Audience: ${AGENT_AUDIENCES.join(', ')}.`)
    let named = []
    if (audience === 'members') {
      if (!Array.isArray(users) || users.length > AUDIENCE_USERS_MAX || users.some((id) => typeof id !== 'string'))
        throw new HttpError(400, 'invalid_audience', `Named members: at most ${AUDIENCE_USERS_MAX} people.`)
      named = [...new Set(users)].filter((id) => id !== row.created_by)
      const unknown = named.filter((id) => !roleAtLeast(people().get(id)?.role, 'member'))
      if (unknown.length)
        throw new HttpError(400, 'invalid_audience', 'Named members must be members of this workspace (viewers cannot send work).')
    }
    const shape = (kind, list) => ({ audience: kind, users: [...list].sort() })
    const before = shape(row.audience, row.audience === 'members' ? namedUsers(row) : [])
    const next = shape(audience, named)
    const isConnector = Boolean(actor.userId && row.created_by === actor.userId)
    if (!isConnector && isAudienceWidening(before, next)) {
      throw new HttpError(
        403,
        'connector_only',
        `Only ${personName(people().get(row.created_by))} can widen who may use ${row.name}. Admins and owners can only narrow it.`,
      )
    }
    // Saving the same audience still counts as choosing it.
    if (JSON.stringify(before) !== JSON.stringify(next) || row.audience_inherited) {
      t.run(
        'UPDATE agents SET audience = :audience, audience_users = :users, audience_inherited = 0 WHERE workspace_id = :ws AND id = :id',
        {
          audience,
          users: JSON.stringify(next.users),
          id: row.id,
        },
      )
      actor.audit('agent_audience_changed', row.id, { project: projectId, name: row.name, before, after: next })
    }
    return after(projectId, agentId)
  }

  // The approval rule and who may change or answer it: { rule, changeRole,
  // answerRole }, only what changes. "auto" is refused until the agent's
  // machine can opt in (permissions.js approvalAutoAvailable).
  function setApprovalRule(actor, projectId, agentId, changes = {}) {
    const row = need(projectId, agentId)
    mayManageRow(actor, row)
    if (!live(row)) throw new HttpError(409, 'agent_revoked', 'This agent was revoked.')
    const before = { rule: row.approval_rule, changeRole: row.approval_change_role, answerRole: row.approval_answer_role }
    const next = { ...before }
    const current = approvalOf(row)
    const isConnector = Boolean(actor.userId && row.created_by === actor.userId)
    if (changes.rule !== undefined && changes.rule !== before.rule) {
      if (!APPROVAL_RULES.includes(changes.rule))
        throw new HttpError(400, 'invalid_approval_rule', `Approval rule: ${APPROVAL_RULES.join(', ')}.`)
      const memberSelfRule = before.changeRole !== 'owner' && actor.role === 'member' && isConnector && ownerOnly(row)
      if (!memberSelfRule && !canChangeApprovalRule(actor.role, current))
        throw new HttpError(403, 'forbidden', `Changing this agent's approval rule needs the ${before.changeRole} role.`)
      // The machine takes approvals from the person who connected it alone:
      // then only that person may say "without asking". An admin cannot take them out of the loop.
      if (changes.rule === 'auto' && ownerOnly(row) && !isConnector)
        throw new HttpError(
          403,
          'forbidden',
          `Only ${personName(people().get(row.created_by))} can let ${row.name} edit without asking: its machine takes approvals from the person who connected it alone.`,
        )
      if (changes.rule === 'auto' && !approvalAutoAvailable(current))
        throw new HttpError(
          409,
          'approval_auto_unavailable',
          "Allowing without asking needs the agent's own machine to say so first: shapewall agent connect --approvals owner --auto edits, on that machine.",
        )
      next.rule = changes.rule
    }
    for (const key of ['changeRole', 'answerRole']) {
      if (changes[key] === undefined || changes[key] === before[key]) continue
      if (!APPROVAL_ROLES.includes(changes[key])) throw new HttpError(400, 'invalid_approval_role', `Role: ${APPROVAL_ROLES.join(', ')}.`)
      if (!canChangeApprovalRoles(actor.role)) throw new HttpError(403, 'forbidden', 'Only an owner changes which role decides approvals.')
      next[key] = changes[key]
    }
    if (JSON.stringify(before) !== JSON.stringify(next)) {
      t.run(
        'UPDATE agents SET approval_rule = :rule, approval_change_role = :changeRole, approval_answer_role = :answerRole, approval_rule_by = :by WHERE workspace_id = :ws AND id = :id',
        { ...next, id: row.id, by: next.rule !== before.rule ? actor.userId : row.approval_rule_by || null },
      )
      actor.audit('agent_approval_rule_changed', row.id, { project: projectId, name: row.name, before, after: next })
    }
    return after(projectId, agentId)
  }

  // Per-agent behavior, safety narrowing, and daily limits.
  // Sparse overrides: passing `null` for a key clears its override so it
  // inherits the project default again. Only the connector may loosen safety
  // settings or raise limits on their own agent; admins/owners can tighten.
  function setSettings(actor, projectId, agentId, changes = {}) {
    const row = need(projectId, agentId)
    mayManageRow(actor, row)
    if (!live(row)) throw new HttpError(409, 'agent_revoked', 'This agent was revoked.')
    let cleaned
    try {
      cleaned = cleanAgentSettings(changes, { allowNull: true })
    } catch (err) {
      throw new HttpError(err?.statusCode || 400, err?.code || 'invalid_settings', err?.message || 'Invalid agent settings.')
    }
    const before = effectiveAgentSettings(t, row)
    const defaults = projectAgentDefaults(t, projectId)
    let stored = { ...parseAgentSettings(row.settings) }
    for (const [key, value] of Object.entries(cleaned)) {
      if (value === null) delete stored[key]
      else stored[key] = value
    }
    // P-05: a value equal to the project's is no override: it inherits.
    stored = realOverrides(stored, defaults)
    const nextEffective = effectiveAgentSettings(t, { ...row, settings: JSON.stringify(stored) })
    const isConnector = Boolean(actor.userId && row.created_by === actor.userId)
    if (!isConnector && row.created_by && isAgentSettingsLoosening(before, nextEffective)) {
      throw new HttpError(
        403,
        'connector_only',
        `Only ${personName(people().get(row.created_by))} can loosen safety settings or limits on ${row.name}. Admins and owners can only tighten them.`,
      )
    }
    t.run('UPDATE agents SET settings = :settings WHERE workspace_id = :ws AND id = :id', {
      settings: JSON.stringify(stored),
      id: row.id,
    })
    const updated = after(projectId, agentId)
    if (JSON.stringify(before) !== JSON.stringify(updated.settings)) {
      actor.audit('agent_settings_changed', row.id, { project: projectId, name: row.name, before, after: updated.settings })
    }
    return updated
  }

  // Revokes the agent's token. What it held and what waited for it go to
  // any agent; it stops being the default.
  function revoke(actor, projectId, agentId) {
    const row = need(projectId, agentId)
    mayManageRow(actor, row)
    const result = t.run(
      'UPDATE api_tokens SET revoked_at = :at WHERE workspace_id = :ws AND project_id = :project AND id = :id AND revoked_at IS NULL',
      { at: iso(), project: projectId, id: row.token_id },
    )
    if (!result.changes) throw new HttpError(404, 'unknown_agent', 'This agent was already revoked.')
    actor.audit('token_revoked', row.token_id)
    return { ok: true, ...afterRevoke(actor, projectId, row.id) }
  }
  // What follows a token's revocation, from here or the Tokens page: the
  // comments it held and the ones that waited for it go to any agent
  // (releaseAgent), the project loses it as default, and the audit log says
  // so. Returns { comments, held, wasDefault }.
  function afterRevoke(actor, projectId, agentId) {
    forget()
    const row = need(projectId, agentId)
    const released = releaseAgent(projectId, row, { audit: actor.audit, reason: 'revoked' })
    actor.audit('agent_revoked', row.id, {
      project: projectId,
      name: row.name,
      released: released.comments,
      held: released.held,
      wasDefault: released.wasDefault,
    })
    return released
  }

  return {
    ensure,
    create,
    get,
    forToken,
    idForToken,
    live,
    defaultAgent,
    stateOf,
    linked,
    capsOf,
    hello,
    helloPolicy,
    machinePolicy,
    approvalRules,
    editMode,
    answerCheck,
    editsView,
    chatCheck,
    linkView,
    seen,
    touchClaims,
    inAudience,
    audienceOf,
    sendCheck,
    trusted,
    addressOf,
    address,
    release,
    claimCheck,
    holds,
    workCheck,
    replyVisible,
    releaseGone,
    startRun,
    closeRuns,
    closeCommentClaims,
    boardView,
    boardList,
    consoleView,
    consoleList,
    dormant,
    claimTokens,
    makeAgent,
    removeClaim,
    setIdentity,
    setIcon,
    getIcon,
    getIconByHash,
    nameProblem,
    triggerHandles,
    mentionedAgent,
    replyMentionTarget,
    setDefault,
    setAudience,
    setApprovalRule,
    setSettings,
    revoke,
    afterRevoke,
    forget,
  }
}

const pick = (person) => ({ handle: person?.handle || null, displayName: person?.displayName || null })
// The later of some ISO times (null when there is none).
const latestOf = (...times) => times.filter(Boolean).sort().at(-1) || null
// A machine label as `shapewall login` sent it: one short line.
function cleanMachine(value) {
  const text =
    typeof value === 'string'
      ? value
          .replace(/[^\w .-]/g, '')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 40)
      : ''
  return text || null
}
