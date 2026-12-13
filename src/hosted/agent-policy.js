// Dispatch is an explicit server capability bound to the text a member saw.
// Neither a display name nor a token can vouch for work.
import { extractMentions } from '../mentions.js'
import { randomBytes } from 'node:crypto'
import { sha256 } from './crypto.js'
import { roleAtLeast, tokenCreatorOk } from './permissions.js'
import { createCommentStore } from './comments.js'
import { TIERS, combineNarrowing } from '../agent/capabilities.js'

export class AgentPolicyError extends Error {
  constructor(statusCode, code, message) {
    super(message)
    Object.assign(this, { statusCode, code })
  }
}
export const DEFAULT_POLICY = {
  trustedHandles: [],
  trustedRoles: ['admin', 'owner'],
  boards: {},
  onlyMentions: false,
  dailyClaims: 50,
  maxOpenClaims: 3,
  // Chat turns with connected agents, per project and day.
  dailyTurns: 200,
  approveNonAdmin: true,
  // Agent-opened pull requests default to Draft so CODEOWNERS/CI aren't noisy before review.
  draftPr: true,
  // What a connected agent's machine allows, narrowed for this project (or
  // board): the highest trust tier a turn may reach ("solo", "team",
  // "open"), and whether commands and the shell, and the browser, may be
  // used at all. The machine applies the narrower of its own policy and
  // these (src/agent/capabilities.js); nothing here can widen it.
  maxTier: 'solo',
  shell: true,
  browser: true,
}
// What a vouch covers: the text and where it is pinned, and (migration 24)
// the environment, when it is not `default`: a team board's comments are all
// on `default`, so the hashes vouches stored before stay the same.
export const dispatchHash = (row) =>
  sha256(
    JSON.stringify([
      row.body,
      row.anchor || null,
      row.page_id,
      row.viewport,
      row.x,
      row.y,
      ...(row.environment && row.environment !== 'default' ? [row.environment] : []),
    ]),
  )
export function cleanPolicy(input) {
  const out = { ...DEFAULT_POLICY, boards: {} }
  if (!input || typeof input !== 'object' || Array.isArray(input))
    throw new AgentPolicyError(400, 'invalid_policy', 'Expected an agent policy.')
  for (const key of ['trustedHandles', 'trustedRoles']) {
    if (input[key] === undefined) continue
    if (
      !Array.isArray(input[key]) ||
      input[key].length > 100 ||
      input[key].some(
        (value) =>
          typeof value !== 'string' ||
          (key === 'trustedRoles' ? !['member', 'admin', 'owner'].includes(value) : !/^[a-z][\w.-]{0,39}$/.test(value)),
      )
    )
      throw new AgentPolicyError(400, 'invalid_policy', `Invalid ${key}.`)
    out[key] = [...new Set(input[key])]
  }
  if (input.maxTier !== undefined) {
    if (!TIERS.includes(input.maxTier)) throw new AgentPolicyError(400, 'invalid_policy', 'maxTier: solo, team or open.')
    out.maxTier = input.maxTier
  }
  for (const key of ['onlyMentions', 'approveNonAdmin', 'draftPr', 'shell', 'browser']) {
    if (input[key] !== undefined && typeof input[key] !== 'boolean') throw new AgentPolicyError(400, 'invalid_policy', `Invalid ${key}.`)
    if (input[key] !== undefined) out[key] = input[key]
  }
  for (const [key, max] of [
    ['dailyClaims', 10000],
    ['maxOpenClaims', 100],
    ['dailyTurns', 100000],
  ]) {
    if (input[key] !== undefined && (!Number.isInteger(input[key]) || input[key] < 0 || input[key] > max))
      throw new AgentPolicyError(400, 'invalid_policy', `Invalid ${key}.`)
    if (input[key] !== undefined) out[key] = input[key]
  }
  if (input.boards !== undefined) {
    if (!input.boards || typeof input.boards !== 'object' || Array.isArray(input.boards) || Object.keys(input.boards).length > 100)
      throw new AgentPolicyError(400, 'invalid_policy', 'Invalid board overrides.')
    out.boards = {}
    for (const [id, value] of Object.entries(input.boards)) {
      if (!/^[a-zA-Z0-9][\w-]{0,63}$/.test(id) || value?.boards !== undefined)
        throw new AgentPolicyError(400, 'invalid_policy', 'Invalid board override.')
      const validated = cleanPolicy(value)
      out.boards[id] = Object.fromEntries(
        Object.keys(value)
          .filter((key) => Object.hasOwn(DEFAULT_POLICY, key) && key !== 'boards')
          .map((key) => [key, validated[key]]),
      )
    }
  }
  return out
}
export function agentPolicy(t, project, board = null) {
  const row = t.get('SELECT agent_policy FROM projects WHERE workspace_id = :ws AND id = :project', { project })
  const policy = cleanPolicy(JSON.parse(row?.agent_policy || '{}'))
  return board && policy.boards[board] ? { ...policy, ...policy.boards[board] } : policy
}
// What the server tells a connected agent's machine about this project (and
// board): the narrower of the project's setting and the board's own, never
// the board's alone (a board override cannot lift the project's ceiling).
export const NARROWING_KEYS = ['maxTier', 'shell', 'browser']
export const DEFAULT_AGENT_SETTINGS = {
  maxTier: 'solo',
  shell: true,
  browser: true,
  draftPr: true,
  onlyMentions: false,
  dailyClaims: 50,
  maxOpenClaims: 3,
  dailyTurns: 200,
}
export const AGENT_SETTINGS_KEYS = Object.keys(DEFAULT_AGENT_SETTINGS)

const TIER_RANK = { open: 0, team: 1, solo: 2 }

// Validate a partial or complete per-agent settings payload, returning only
// the recognized keys that were explicitly supplied. When `allowNull` is true,
// `null` clears that key's override so it inherits the project default again.
export function cleanAgentSettings(input, { allowNull = false } = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input))
    throw new AgentPolicyError(400, 'invalid_settings', 'Expected an agent settings object.')
  const out = {}
  if (input.maxTier !== undefined) {
    if (allowNull && input.maxTier === null) out.maxTier = null
    else if (!TIERS.includes(input.maxTier)) throw new AgentPolicyError(400, 'invalid_settings', 'maxTier: solo, team or open.')
    else out.maxTier = input.maxTier
  }
  for (const key of ['onlyMentions', 'draftPr', 'shell', 'browser']) {
    if (input[key] === undefined) continue
    if (allowNull && input[key] === null) out[key] = null
    else if (typeof input[key] !== 'boolean') throw new AgentPolicyError(400, 'invalid_settings', `Invalid ${key}.`)
    else out[key] = input[key]
  }
  for (const [key, max] of [
    ['dailyClaims', 10000],
    ['maxOpenClaims', 100],
    ['dailyTurns', 100000],
  ]) {
    if (input[key] === undefined) continue
    if (allowNull && input[key] === null) out[key] = null
    else if (!Number.isInteger(input[key]) || input[key] < 0 || input[key] > max)
      throw new AgentPolicyError(400, 'invalid_settings', `Invalid ${key}.`)
    else out[key] = input[key]
  }
  return out
}

// Parse stored per-agent overrides key-by-key so a single corrupt or future
// key never wipes the remaining safety settings; malformed safety keys fail closed.
export function parseAgentSettings(raw) {
  if (!raw) return {}
  let parsed
  try {
    parsed = typeof raw === 'string' ? JSON.parse(raw) : raw
  } catch {
    return {}
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
  const out = {}
  if (parsed.maxTier !== undefined && parsed.maxTier !== null) {
    out.maxTier = TIERS.includes(parsed.maxTier) ? parsed.maxTier : 'open'
  }
  for (const key of ['shell', 'browser']) {
    if (parsed[key] !== undefined && parsed[key] !== null) {
      out[key] = typeof parsed[key] === 'boolean' ? parsed[key] : false
    }
  }
  for (const key of ['draftPr', 'onlyMentions']) {
    if (parsed[key] !== undefined && parsed[key] !== null && typeof parsed[key] === 'boolean') {
      out[key] = parsed[key]
    }
  }
  for (const [key, max] of [
    ['dailyClaims', 10000],
    ['maxOpenClaims', 100],
    ['dailyTurns', 100000],
  ]) {
    if (Number.isInteger(parsed[key]) && parsed[key] >= 0 && parsed[key] <= max) {
      out[key] = parsed[key]
    }
  }
  return out
}

export function projectAgentDefaults(t, projectId) {
  const policy = agentPolicy(t, projectId)
  return {
    maxTier: policy.maxTier,
    shell: policy.shell,
    browser: policy.browser,
    draftPr: policy.draftPr,
    onlyMentions: policy.onlyMentions,
    dailyClaims: policy.dailyClaims,
    maxOpenClaims: policy.maxOpenClaims,
    dailyTurns: policy.dailyTurns,
  }
}

// P-05: an agent's overrides without the ones that equal what it would
// inherit anyway (`defaults`: projectAgentDefaults). Such a value is not a
// choice; kept, it would pin the agent when the project changes later.
export function realOverrides(own, defaults) {
  return Object.fromEntries(Object.entries(own || {}).filter(([key, value]) => !defaults || value !== defaults[key]))
}

// P-05: after a project's defaults change, an agent override that matched
// the old default (it read as "Project default") follows the project again,
// unless that would loosen the agent: then it stays, as only the person who
// connected the agent may loosen it. Returns the overrides to store.
export function followProjectDefaults(t, agentRow, oldDefaults) {
  const own = parseAgentSettings(agentRow?.settings)
  let kept = { ...own }
  for (const key of Object.keys(own)) {
    if (own[key] !== oldDefaults[key]) continue
    const without = { ...kept }
    delete without[key]
    const before = effectiveAgentSettings(t, { ...agentRow, settings: JSON.stringify(kept) })
    const after = effectiveAgentSettings(t, { ...agentRow, settings: JSON.stringify(without) })
    if (!isAgentSettingsLoosening(before, after)) kept = without
  }
  return kept
}

export function isAgentSettingsLoosening(before, after) {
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

export function narrowingOf(t, project, board = null) {
  const row = t.get('SELECT agent_policy FROM projects WHERE workspace_id = :ws AND id = :project', { project })
  const policy = cleanPolicy(JSON.parse(row?.agent_policy || '{}'))
  const pick = (value) => Object.fromEntries(NARROWING_KEYS.map((key) => [key, value[key] ?? DEFAULT_POLICY[key]]))
  return combineNarrowing(pick(policy), ...(board && policy.boards[board] ? [pick({ ...policy, ...policy.boards[board] })] : []))
}

// Effective narrowing for one agent: the stricter of the project/board ceiling
// and this agent's own safety settings. Neither can widen the other or the machine.
export function narrowingForAgent(t, agentRow, board = null) {
  const projectId = agentRow?.project_id || agentRow?.projectId
  const projectNarrowing = narrowingOf(t, projectId, board)
  const own = parseAgentSettings(agentRow?.settings)
  const ownNarrowing = {
    maxTier: own.maxTier ?? DEFAULT_AGENT_SETTINGS.maxTier,
    shell: own.shell ?? DEFAULT_AGENT_SETTINGS.shell,
    browser: own.browser ?? DEFAULT_AGENT_SETTINGS.browser,
  }
  return combineNarrowing(projectNarrowing, ownNarrowing)
}

// Effective per-agent settings: explicit values saved on the agent, falling
// back to the project's policy for any field not customized on the agent yet.
// Safety narrowing keys (maxTier, shell, browser) always respect project caps.
export function effectiveAgentSettings(t, agentRow, board = null) {
  const projectId = agentRow?.project_id || agentRow?.projectId
  const policy = agentPolicy(t, projectId, board)
  const boardOverride = board ? policy.boards?.[board] : null
  const own = parseAgentSettings(agentRow?.settings)
  const narrowing = narrowingForAgent(t, agentRow, board)
  const ownDraftPr = Object.hasOwn(own, 'draftPr') ? own.draftPr : policy.draftPr
  return {
    maxTier: narrowing.maxTier,
    shell: narrowing.shell,
    browser: narrowing.browser,
    // A board override requiring draft PRs acts as a stricter guardrail over the agent's own setting.
    draftPr: boardOverride?.draftPr === true ? true : ownDraftPr,
    onlyMentions: Object.hasOwn(own, 'onlyMentions') ? own.onlyMentions : policy.onlyMentions,
    dailyClaims: Object.hasOwn(own, 'dailyClaims') ? own.dailyClaims : policy.dailyClaims,
    maxOpenClaims: Object.hasOwn(own, 'maxOpenClaims') ? own.maxOpenClaims : policy.maxOpenClaims,
    dailyTurns: Object.hasOwn(own, 'dailyTurns') ? own.dailyTurns : policy.dailyTurns,
  }
}
export function trustedMember(t, policy, user) {
  if (!user) return false
  const member = t.get('SELECT role FROM memberships WHERE workspace_id = :ws AND user_id = :user', { user })
  if (!member || !roleAtLeast(member.role, 'member')) return false
  // User handles are account data, looked up by caller through the injected account query.
  return policy.trustedRoles.includes(member.role) || policy.trustedHandles.includes(t.handleFor?.(user))
}
// B-20: a comment brought in by an import (`shapewall migrate`, a hosted
// import) that nobody vouched for yet and that a person could send: it waits
// for the owner's OK (src/hosted/imported-ok.js).
export const isWaitingImported = (row) =>
  Boolean(
    row &&
    row.imported_at &&
    !row.dispatch_hash &&
    row.status === 'open' &&
    !['agent', 'guest'].includes(row.import_author_kind) &&
    !row.author_share_id &&
    !row.author_token_id &&
    (row.author_user_id || row.imported || row.imported_by),
  )
export function createAgentPolicy(t, { handleFor = () => null, now = () => new Date() } = {}) {
  const trusted = (policy, user) => trustedMember({ ...t, handleFor }, policy, user)
  function state(project, board, row, { explicit = false } = {}) {
    const policy = agentPolicy(t, project, board)
    const eligible =
      !['agent', 'guest'].includes(row.import_author_kind) &&
      !row.author_share_id &&
      !row.author_token_id &&
      Boolean(row.author_user_id || row.imported || row.imported_by)
    const vouched = eligible && Boolean(row.dispatch_hash && row.dispatch_hash === dispatchHash(row) && trusted(policy, row.dispatch_by))
    const mentions = explicit || Boolean(row.agent_id) || !policy.onlyMentions || extractMentions(row.body).includes('agent')
    return {
      dispatchable: Boolean(vouched && mentions && row.run_approved && row.status === 'open'),
      needsRunApproval: Boolean(vouched && !row.run_approved),
      sentToAgent: Boolean(vouched && row.dispatch_at && row.created_at && row.dispatch_at > row.created_at),
      waitsForOk: isWaitingImported(row),
      vouchedBy: vouched ? handleFor(row.dispatch_by) : null,
    }
  }
  // `expect` (when given): the dispatch hash the person saw. A comment edited
  // since then is refused, so nobody vouches for text they did not read.
  function vouch(project, board, row, user, { approve = false, role = null, expect = undefined, at = null, explicit = false } = {}) {
    const policy = agentPolicy(t, project, board)
    if (!trusted(policy, user)) throw new AgentPolicyError(403, 'untrusted_member', 'Only a trusted member may send work to an agent.')
    if (
      ['agent', 'guest'].includes(row.import_author_kind) ||
      row.author_share_id ||
      row.author_token_id ||
      (!row.author_user_id && !row.imported && !row.imported_by)
    )
      throw new AgentPolicyError(403, 'not_dispatchable', 'Guest and agent comments cannot be sent to agents.')
    if (expect !== undefined) {
      if (typeof expect !== 'string' || !expect)
        throw new AgentPolicyError(
          400,
          'dispatch_hash_required',
          'This page is out of date. Reload it, read the comment again, then send it.',
        )
      if (expect !== dispatchHash(row))
        throw new AgentPolicyError(409, 'comment_changed', 'This comment changed since you opened it. Read it again, then send it.')
    }
    const authorRole = row.author_user_id
      ? t.get('SELECT role FROM memberships WHERE workspace_id = :ws AND user_id = :user', { user: row.author_user_id })?.role
      : null
    const approved =
      approve || !policy.approveNonAdmin || (row.author_user_id === user && roleAtLeast(authorRole, 'admin') && roleAtLeast(role, 'admin'))
    const createdMs = row.created_at ? Date.parse(row.created_at) : NaN
    const vouchAt = at
      ? (at instanceof Date ? at : new Date(at)).toISOString()
      : explicit && Number.isFinite(createdMs)
        ? new Date(Math.max(now().getTime(), createdMs + 1)).toISOString()
        : now().toISOString()
    t.run(
      `UPDATE comments SET dispatch_hash = :hash, dispatch_by = :user, dispatch_at = :at, run_approved = :approved WHERE workspace_id = :ws AND project_id = :project AND board_id = :board AND number = :number`,
      { project, board, number: row.number, hash: dispatchHash(row), user, at: vouchAt, approved: approved ? 1 : 0 },
    )
  }
  function autoVouch(project, board, row, user, role, { at = null } = {}) {
    if (trusted(agentPolicy(t, project, board), user)) vouch(project, board, row, user, { role, at })
  }
  // `agent`: the id of the token's agent (src/hosted/agents.js), kept on
  // the claim. Returns the claim's id.
  function claim(project, board, row, token, agent = null) {
    if (!state(project, board, row).dispatchable)
      throw new AgentPolicyError(403, 'not_dispatchable', 'A trusted member must send the current comment to an agent first.')
    const policy = agentPolicy(t, project, board)
    const at = now().toISOString()
    // Reconcile open claims whose comment is already gone, resolved, or no longer queued/working.
    // Never end an active claim just because dispatch_hash or policy changed mid-work: workCheck
    // lets the holder finish, and ending a claim without updating the comment would strand it.
    t.run(
      `UPDATE agent_claims SET ended_at = :at, ended_by = 'reconcile'
       WHERE workspace_id = :ws AND project_id = :project AND ended_at IS NULL
         AND NOT EXISTS (
           SELECT 1 FROM comments c
           WHERE c.workspace_id = :ws AND c.project_id = :project
             AND c.board_id = agent_claims.board_id AND c.number = agent_claims.comment_number
             AND c.agent_status IN ('queued','working') AND c.status = 'open'
         )`,
      { project, at },
    )
    const memberAgents = Boolean(t.get('SELECT member_agents FROM workspaces WHERE workspace_id = :ws')?.member_agents)
    for (const active of t.all('SELECT * FROM agent_claims WHERE workspace_id = :ws AND project_id = :project AND ended_at IS NULL', {
      project,
    })) {
      const tokenRow = t.get('SELECT * FROM api_tokens WHERE workspace_id = :ws AND project_id = :project AND id = :id', {
        project,
        id: active.token_id,
      })
      const creator = tokenRow?.created_by
        ? t.get('SELECT role FROM memberships WHERE workspace_id = :ws AND user_id = :user', { user: tokenRow.created_by })
        : null
      const tokenAlive =
        Boolean(tokenRow) &&
        !tokenRow.revoked_at &&
        (!tokenRow.expires_at || tokenRow.expires_at > at) &&
        Boolean(tokenRow.created_by) &&
        tokenCreatorOk(creator?.role, { scopes: tokenRow.scopes, memberAgents })
      if (!tokenAlive) {
        t.run(
          "UPDATE agent_claims SET ended_at = :at, ended_by = 'sweep' WHERE workspace_id = :ws AND project_id = :project AND id = :id AND ended_at IS NULL",
          {
            project,
            id: active.id,
            at,
          },
        )
        const newer = t.get(
          `SELECT 1 AS x FROM agent_claims WHERE workspace_id = :ws AND project_id = :project AND board_id = :board
             AND comment_number = :number AND ended_at IS NULL`,
          { project, board: active.board_id, number: active.comment_number },
        )
        if (!newer) {
          try {
            createCommentStore(t, project, active.board_id).setAgentStatus(
              active.comment_number,
              'needs-human',
              { onlyFrom: ['queued', 'working'] },
              now(),
            )
          } catch {
            /* comment was deleted concurrently */
          }
        }
      }
    }
    const daily = t.get(
      'SELECT COUNT(*) AS n FROM agent_claims WHERE workspace_id = :ws AND project_id = :project AND created_at >= :start',
      { project, start: `${at.slice(0, 10)}T00:00:00.000Z` },
    ).n
    const open = t.get('SELECT COUNT(*) AS n FROM agent_claims WHERE workspace_id = :ws AND project_id = :project AND ended_at IS NULL', {
      project,
    }).n
    if (daily >= policy.dailyClaims || open >= policy.maxOpenClaims)
      throw new AgentPolicyError(
        429,
        'agent_budget',
        "This project's daily or concurrent run limit is reached. Ask an admin to check this project's guardrails.",
      )
    if (agent) {
      const agentRow = t.get('SELECT project_id, settings FROM agents WHERE workspace_id = :ws AND project_id = :project AND id = :id', {
        project,
        id: agent,
      })
      if (agentRow) {
        const own = effectiveAgentSettings(t, agentRow, board)
        const agentDaily = t.get(
          'SELECT COUNT(*) AS n FROM agent_claims WHERE workspace_id = :ws AND project_id = :project AND agent_id = :agent AND created_at >= :start',
          { project, agent, start: `${at.slice(0, 10)}T00:00:00.000Z` },
        ).n
        const agentOpen = t.get(
          'SELECT COUNT(*) AS n FROM agent_claims WHERE workspace_id = :ws AND project_id = :project AND agent_id = :agent AND ended_at IS NULL',
          { project, agent },
        ).n
        if (agentDaily >= own.dailyClaims || agentOpen >= own.maxOpenClaims)
          throw new AgentPolicyError(429, 'agent_budget', "This agent's daily or concurrent run limit has been reached.")
      }
    }
    const id = randomBytes(16).toString('hex')
    t.run(
      'INSERT INTO agent_claims (workspace_id,id,project_id,board_id,comment_number,token_id,agent_id,hash,created_at,heartbeat_at) VALUES (:ws,:id,:project,:board,:number,:token,:agent,:hash,:at,:at)',
      { project, board, number: row.number, token, agent, id, hash: dispatchHash(row), at },
    )
    return id
  }
  return { state, vouch, autoVouch, claim, trusted }
}
