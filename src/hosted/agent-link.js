// The link of a connected agent (`shapewall agent connect`), on the token
// API under /api/v1/agent. The machine that has the code holds it open; the
// server never reaches into that machine and never runs anything there. It
// is the pattern `watch --remote` already uses: a bearer-authenticated
// server-sent event stream down, authenticated POSTs up, events that carry
// ids only, state refetched after every reconnect.
//
//   POST /agent/hello             what the agent is and can do (display, and
//                                 what its own machine narrows)
//   GET  /agent/link              the stream: `work` { turn }, `cancel`
//                                 { turn }, `change` { type, board }, and a
//                                 keepalive every 15 seconds
//   GET  /agent/work              every open turn of this agent, with its
//                                 cancel flag and the last batch acknowledged
//   GET  /agent/turns/:id         the job: the conversation and the board
//                                 around it, as structured data
//   POST /agent/turns/:id/events  { seq, events } -> { ack, cancel }
//   POST /agent/turns/:id/finish  { seq, message } -> the answer is stored
//   POST /agent/turns             { board, comment }: a turn the agent opens
//                                 for a comment it took
//
// Approvals (a fix, on a machine that takes edits from the board): the
// machine sends a `permission` event with the card and its hash; the server
// checks the hash, stores the card (chat-permissions.js) and shows it. A
// person's answer goes down the stream as `answer` { turn, card, decision,
// hash, by }, and again in GET /agent/work for a machine that was
// reconnecting. The machine checks it once more. The server never invents a
// card and never calls one approved on the machine's word.
//
// Every route needs the "agent" scope and derives the workspace, project and
// agent from the token: no id in a request can name another tenant's turn.
// What the machine sends is cleaned field by field (chat-frames.js); batches
// are numbered per turn, applied in order, repeated ones dropped, a gap
// refused. Revoking the token closes the stream at once (the same recheck
// the event stream has) and interrupts what it was answering.

import express from 'express'
import { CARD_HASH_RE, CARD_ID_RE, cardContent, cardHash, cardSubjectHash, cardTtlMax } from '../agent/card-hash.js'
import { checkStorageQuota } from './comment-files.js'
import { FRAME_LIMITS, cleanEvent, cleanReply, usageOf } from './chat-frames.js'
import { createPermissionStore, permissionView } from './chat-permissions.js'
import { JobError, buildJob } from './chat-job.js'
import { INTERRUPTED_MESSAGE, threadRespond } from './chat-store.js'
import { agentPolicy, effectiveAgentSettings, narrowingForAgent } from './agent-policy.js'
import { cleanCapabilitySummary } from '../agent/capability-render.js'
import { LINK_KINDS, LINK_TURNS_MAX } from './agents.js'
import { rowToComment } from './comments.js'
import { transaction } from './db.js'
import { HttpError, fail } from './http.js'
import { LIMITS } from './ratelimit.js'
import { audit, findApiToken, tenant, workspacesWithOpenTurns } from './tenancy.js'
import { TURN_LIMITS } from './turn-hub.js'
import { runningVersion } from '../update/routes.js'

export const LINK_LIMITS = {
  // One process holds an agent's link (a second is refused, or takes over).
  streamsPerToken: 1,
  // agent.changed per agent, and link audit rows per agent and kind.
  changedEveryMs: 3000,
  auditEveryMs: 60_000,
  streams: 500,
  // Turns waiting for a busy agent, on top of the ones it runs.
  queued: 5,
  keepaliveMs: 15_000,
  // After Stop: how long the agent's machine has to finish the turn itself.
  stopGraceMs: 15_000,
}

export function requireNoRunningFix(hub, workspaceId, projectId, boardId, number) {
  if (hub?.ofThread(workspaceId, projectId, boardId, `comment-${number}`)?.kind === 'fix')
    throw new HttpError(409, 'fix_running', 'A fix is running on this comment: its status is written when that fix ends.')
}

// The open links, in memory: `${workspace}:${agent}` -> Set of streams.
export function createAgentLinks({ hub = null } = {}) {
  const open = new Map()
  const key = (workspaceId, agentId) => `${workspaceId}:${agentId}`
  const list = (workspaceId, agentId) => [...(open.get(key(workspaceId, agentId)) || [])]
  return {
    add(workspaceId, agentId, stream) {
      const id = key(workspaceId, agentId)
      if (!open.has(id)) open.set(id, new Set())
      open.get(id).add(stream)
    },
    // Returns how many streams the agent has left.
    remove(workspaceId, agentId, stream) {
      const id = key(workspaceId, agentId)
      const set = open.get(id)
      if (!set) return 0
      set.delete(stream)
      if (!set.size) open.delete(id)
      return set.size
    },
    // { connectedAt, streams, machine } while the agent holds a link, else null.
    of(workspaceId, agentId) {
      const streams = list(workspaceId, agentId)
      if (!streams.length) return null
      const first = streams.sort((x, y) => String(x.connectedAt).localeCompare(String(y.connectedAt)))[0]
      return { connectedAt: first.connectedAt, streams: streams.length, machine: first.machine || null }
    },
    // The agent's streams (one process holds one: `linkId` names the process).
    streamsOf: list,
    // Whether the process that calls itself `linkId` holds a stream for the agent.
    holds: (workspaceId, agentId, linkId) => list(workspaceId, agentId).some((stream) => stream.linkId === linkId),
    turns: (workspaceId, agentId) => hub?.ofAgent(workspaceId, agentId).length || 0,
    // Sends one event to the agent's stream. False: it has none.
    send(workspaceId, agentId, event, data) {
      const streams = list(workspaceId, agentId)
      if (!streams.length) return false
      // One process per agent holds the link: work goes to exactly one stream.
      streams.at(-1).send(event, data)
      return true
    },
    count: () => [...open.values()].reduce((sum, set) => sum + set.size, 0),
    disconnect(workspaceId, agentId, reason = 'revoked') {
      for (const stream of list(workspaceId, agentId)) stream.close(reason)
    },
    closeAll() {
      for (const set of [...open.values()]) for (const stream of [...set]) stream.close('shutdown')
    },
  }
}

// What the live events of a turn add up to so far: the text and the cards
// as last seen. Kept when a turn is cut short, so the thread shows what the
// agent had written.
// Whether a job gives the machine text by someone who is not an author of
// its turn: the board's open comments (chat-job.js commentEntry, by
// authorHandle), checked against the job's trust block. A comment with no
// handle (a token's, an import, a guest's) is someone else's too.
export function sendsOutside(job) {
  const comments = Array.isArray(job?.context?.comments) ? job.context.comments : []
  if (!comments.length) return false
  const handles = new Set((job?.trust?.authors || []).map((author) => author?.handle).filter((handle) => typeof handle === 'string'))
  return comments.some((item) => typeof item?.authorHandle !== 'string' || !handles.has(item.authorHandle))
}

// Whether a turn's end taints its thread (Q7 R2), fail closed: the machine
// says so (`outsideText: true`), or its job gave it other people's text and
// the machine did not say it dropped it (`outsideText: false`, sent by a
// machine of 1.4.0 or later on every answer). A missing field, an older
// machine, and every end without an answer (a lost link, a revoke, a Stop
// whose answer came too late) count as "kept it". `said`: the answer's
// field, undefined when there is no answer.
export function outsideTextOf(live, said) {
  if (said === true) return true
  return live?.outsideSent === true && said !== false
}

export function partialOf(turn) {
  let text = ''
  const cards = new Map()
  for (const event of turn?.events || []) {
    if (event.name === 'text') text += event.data.text
    else if (event.name === 'tool') cards.set(event.data.id, event.data)
  }
  return {
    text: text.slice(0, FRAME_LIMITS.text),
    cards: [...cards.values()].map((card) => (card.state === 'running' ? { ...card, state: 'error' } : card)),
  }
}

// What ends a turn from the server's side (the machine went away, Stop with
// no machine to hear it, a revoked agent, a restart), in one place.
export function createChatService({ db, hub, links, events, chatFor, now = () => new Date() }) {
  const permsFor = (t) => createPermissionStore(t, { now })
  const nameOf = (t) => (userId) =>
    t.get('SELECT u.display_name FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.workspace_id = :ws AND m.user_id = :user', {
      user: userId,
    })?.display_name || 'someone who left'
  // The turn is over: whatever cards still waited are cancelled, and every
  // viewer sees it. Runs inside the caller's transaction.
  function cancelCards(t, row, live = hub.get(row.id)) {
    const cancelled = permsFor(t).cancelTurn(row.id)
    if (live) for (const card of cancelled) hub.push(live, 'tool', permissionView(card, { name: nameOf(t) }))
    return cancelled
  }
  // A fix, or a review of a comment sent to an agent by name, that ended
  // without its machine (it went away, was revoked, or the server
  // restarted): the comment is not left "working" under a claim nobody
  // holds, using up the project's open claims. It needs a person; the claim
  // ends with its usage record.
  // `status`: where the comment stands ("branch-ready" when the fix left a branch).
  // `interrupted`: the turn ended without its machine. A review the machine
  // finished keeps its claim: the machine posts its reply and status next.
  function releaseFix(t, row, status = 'needs-human', { interrupted = false } = {}) {
    if (!(row.kind === 'fix' || (row.kind === 'comment' && interrupted)) || !row.comment_number) return
    const at = now().toISOString()
    // Bound to this turn's own claim: when that claim is over already (the
    // comment was taken again since, by another fix), this write is stale
    // and changes nothing. A review's claim is the one its agent took on
    // the comment (the token's status write) before the turn was opened.
    // Older review turns did not record the claim id. Recover only an open
    // claim that already existed when such a turn began.
    const recorded = t.get('SELECT claim_id FROM agent_runs WHERE workspace_id = :ws AND id = :run', { run: row.run_id })?.claim_id
    const claim =
      recorded ||
      (row.kind === 'comment' &&
        t.get(
          `SELECT id FROM agent_claims WHERE workspace_id = :ws AND project_id = :project AND board_id = :board
       AND comment_number = :number AND agent_id = :agent AND ended_at IS NULL AND created_at <= :started
       ORDER BY created_at DESC, rowid DESC LIMIT 1`,
          { project: row.project_id, board: row.board_id, number: row.comment_number, agent: row.agent_id, started: row.created_at },
        )?.id)
    if (!claim) return
    const ended = t.run('UPDATE agent_claims SET ended_at = :at WHERE workspace_id = :ws AND id = :claim AND ended_at IS NULL', {
      claim,
      at,
    })
    if (!Number(ended.changes)) return
    t.run(
      `UPDATE comments SET agent_status = :status, agent_status_at = :at WHERE workspace_id = :ws AND project_id = :project
         AND board_id = :board AND number = :number AND status = 'open' AND agent_status IN ('queued', 'working')`,
      { project: row.project_id, board: row.board_id, number: row.comment_number, at, status },
    )
  }
  // The machine took the fix: the comment says "working", while this turn's claim is the open one.
  function workingFix(t, row) {
    if (row.kind !== 'fix' || !row.comment_number) return
    const claim = t.get('SELECT claim_id FROM agent_runs WHERE workspace_id = :ws AND id = :run', { run: row.run_id })?.claim_id || null
    if (!claim || !t.get('SELECT 1 AS x FROM agent_claims WHERE workspace_id = :ws AND id = :claim AND ended_at IS NULL', { claim })) return
    t.run(
      `UPDATE comments SET agent_status = 'working', agent_status_at = :at WHERE workspace_id = :ws AND project_id = :project
         AND board_id = :board AND number = :number AND status = 'open' AND agent_status = 'queued'`,
      { project: row.project_id, board: row.board_id, number: row.comment_number, at: now().toISOString() },
    )
  }
  // "An agent came or went", for the boards of its project: at most once
  // every few seconds per agent, however fast its link flaps. The last
  // change always goes out (a trailing publish).
  const changed = new Map()
  const timers = new Set()
  function agentChanged(workspaceId, projectId, agentId) {
    const id = `${workspaceId}:${agentId}`
    const publish = () => {
      changed.set(id, Date.now())
      // Ids only: which agent of which project.
      events.publish({ type: 'agent.changed', workspace: workspaceId, project: projectId, agent: agentId })
    }
    const since = Date.now() - (changed.get(id) || 0)
    if (since >= LINK_LIMITS.changedEveryMs) return publish()
    if (changed.get(`${id}:pending`)) return
    changed.set(`${id}:pending`, true)
    const timer = setTimeout(() => {
      timers.delete(timer)
      changed.delete(`${id}:pending`)
      publish()
    }, LINK_LIMITS.changedEveryMs - since)
    timer.unref()
    timers.add(timer)
    if (changed.size > 20_000) changed.clear()
  }
  // Link audit rows: a link that flaps writes one "connected" and one
  // "disconnected" a minute, not one per attempt. True: write this one.
  const audited = new Map()
  function auditDue(action, agentId) {
    const id = `${action}:${agentId}`
    const due = Date.now() - (audited.get(id) || 0) >= LINK_LIMITS.auditEveryMs
    if (due) audited.set(id, Date.now())
    if (audited.size > 20_000) audited.clear()
    return due
  }
  const close = () => {
    for (const timer of timers) clearTimeout(timer)
    timers.clear()
  }
  const notify = (workspaceId, projectId, boardId, threadId) =>
    // Ids only; a private chat's id never goes to the board's room.
    events.publish({
      type: 'chat.turn',
      workspace: workspaceId,
      project: projectId,
      board: boardId,
      ...(threadId.startsWith('chat-') ? {} : { thread: threadId }),
    })
  // Ends a turn without the machine's answer. `row`: its chat_turns row.
  // A turn whose job gave the machine other people's text ends without its
  // answer saying it dropped that text: what it streamed so far is stored, so
  // the thread is tainted (Q7 R2). Without a live turn (a server restart),
  // nothing it streamed is kept, and nothing is stored but the notice.
  function interrupt(t, row, { state = 'interrupted', message = INTERRUPTED_MESSAGE, agentName = null } = {}) {
    const live = hub.get(row.id)
    const stored = transaction(db, () => {
      cancelCards(t, row, live)
      const made = chatFor(t).interrupt(row, { state, message, agentName, partial: live ? partialOf(live) : null })
      if (made && outsideTextOf(live, undefined)) chatFor(t).trust(row.project_id, row.board_id, row.thread_id, [{ kind: 'outside' }])
      if (made) releaseFix(t, row, 'needs-human', { interrupted: true })
      return made
    })
    if (live) hub.close(live, 'done', stored ? { message: stored } : null)
    if (stored) notify(row.workspace_id, row.project_id, row.board_id, row.thread_id)
    return stored
  }
  // Every open turn of an agent that can no longer answer.
  function interruptAgent(t, agent, reason) {
    for (const row of chatFor(t).openTurnsOf(agent.id)) interrupt(t, row, { message: reason, agentName: agent.name })
  }
  // Turns whose machine went quiet with no link, or that ran too long; and
  // turns a person stopped whose machine did not let go in time.
  function sweep() {
    // Cards nobody answered in time: expired here too, should the machine
    // not say so itself. Every viewer sees it; the audit log keeps it.
    for (const turn of hub.all()) {
      if (!['fix', 'push'].includes(turn.kind)) continue
      const t = tenant(db, turn.workspaceId)
      const perms = permsFor(t)
      const due = transaction(db, () => {
        const rows = perms.expire(turn.id)
        for (const row of rows) {
          const card = perms.cardOf(row)
          audit(t, {
            userId: null,
            tokenId: null,
            shareId: null,
            action: 'agent_permission_expired',
            target: turn.id,
            ip: null,
            detail: {
              project: turn.projectId,
              agent: turn.agentId,
              board: turn.boardId,
              thread: turn.threadId,
              card: row.id,
              kind: card.name,
            },
            at: now().toISOString(),
          })
        }
        return rows
      })
      for (const row of due) hub.push(turn, 'tool', permissionView(row, { name: nameOf(t) }))
    }
    for (const turn of hub.all()) {
      if (!turn.cancel || now().getTime() - (turn.cancelAt || 0) < LINK_LIMITS.stopGraceMs) continue
      const t = tenant(db, turn.workspaceId)
      const row = chatFor(t).turn(turn.id)
      if (row) interrupt(t, row, { state: 'stopped' })
      else hub.close(turn)
    }
    // "Linked": the process that took the turn still holds its link (a turn
    // nobody took yet: the agent holds any link).
    const linked = (item) =>
      item.linkId ? links.holds(item.workspaceId, item.agentId, item.linkId) : Boolean(links.of(item.workspaceId, item.agentId))
    for (const turn of hub.stale(linked)) {
      const t = tenant(db, turn.workspaceId)
      const row = chatFor(t).turn(turn.id)
      if (row) interrupt(t, row)
      else hub.close(turn)
    }
  }
  // At server start nothing is running: every turn the database still calls
  // queued or running was cut off by the stop, whether or not anyone opens
  // its thread again. Each ends as interrupted, with its usage record.
  function sweepStale() {
    let ended = 0
    for (const workspaceId of workspacesWithOpenTurns(db)) {
      const t = tenant(db, workspaceId)
      for (const row of chatFor(t).openTurns()) {
        if (hub.get(row.id)) continue
        if (interrupt(t, row, { message: 'The server restarted before the agent finished. Ask again.' })) ended += 1
      }
    }
    return ended
  }
  return {
    notify,
    interrupt,
    interruptAgent,
    sweep,
    sweepStale,
    agentChanged,
    auditDue,
    close,
    now,
    permsFor,
    nameOf,
    cancelCards,
    releaseFix,
    workingFix,
  }
}

const VERSION_RE = /^\d{1,4}\.\d{1,4}\.\d{1,4}(?:[-+][0-9A-Za-z.-]{1,40})?$/
const TURN_ID_RE = /^turn_[a-f0-9]{24}$/
// The name a connect process gives itself (random, per process): it tells
// a reconnect of the same process from a second process on the same token.
const LINK_ID_RE = /^[a-f0-9]{16,64}$/

// What hello may say, cleaned. What a machine says about edits, commands
// and "without asking" is its own ceiling, recorded so the board can show it
// and the approval rules can stay under it. Anything unclear reads as the
// narrowest: no approvals, no commands, nothing automatic.
export function cleanHello(body) {
  const input = body && typeof body === 'object' && !Array.isArray(body) ? body : {}
  if (!LINK_KINDS.includes(input.kind)) throw new HttpError(400, 'invalid_hello', `kind: ${LINK_KINDS.join(', ')}.`)
  const maxTurns = input.maxTurns === undefined ? 2 : input.maxTurns
  if (!Number.isInteger(maxTurns) || maxTurns < 1 || maxTurns > LINK_TURNS_MAX)
    throw new HttpError(400, 'invalid_hello', `maxTurns: 1 to ${LINK_TURNS_MAX}.`)
  if (input.version !== undefined && (typeof input.version !== 'string' || !VERSION_RE.test(input.version)))
    throw new HttpError(400, 'invalid_hello', 'version: a version number.')
  const policy = input.policy && typeof input.policy === 'object' ? input.policy : {}
  const approvals = ['owner', 'admins'].includes(policy.approvals) ? policy.approvals : 'none'
  const edits = approvals !== 'none'
  const commands = edits
    ? [
        ...new Set(
          (Array.isArray(policy.commands) ? policy.commands : []).filter((item) => typeof item === 'string' && item && item.length <= 200),
        ),
      ]
        // eslint-disable-next-line no-control-regex
        .filter((item) => !/[\u0000-\u001f\u007f]/.test(item))
        .slice(0, 20)
    : []
  const auto = edits
    ? ['edits', 'commands'].filter(
        (kind) => Array.isArray(policy.auto) && policy.auto.includes(kind) && (kind !== 'commands' || commands.length),
      )
    : []
  return {
    kind: input.kind,
    machine: typeof input.machine === 'string' ? input.machine.slice(0, 80) : null,
    capabilities: {
      chat: input.capabilities?.chat === true,
      edits,
      commands: commands.length > 0,
      images: input.capabilities?.images === true,
      version: input.version || null,
      maxTurns,
      policy: {
        audience: policy.audience === 'owner' ? 'owner' : 'server',
        approvals,
        commands,
        auto,
        // Whether a thread set to answer every message is honored there ("thread"), or mentions only.
        respond: policy.respond === 'thread' ? 'thread' : 'mention',
      },
      // What each trust tier may do on that machine, as line states (capability-render.js).
      // Display only: the machine decides every turn itself.
      summary: cleanCapabilitySummary(input.capabilitySummary),
    },
    // Kept in memory beside the agent's presence (agent-presence.js), never in the database.
    instructions: cleanInstructions(input.instructions),
    sessionOptions: cleanSessionOptions(input.sessionOptions),
    // Which hello of this link it is: an older one arriving late does not replace a newer list.
    seq: Number.isSafeInteger(input.seq) && input.seq >= 0 ? input.seq : null,
  }
}

// Execution options advertised by a connected agent: model and thinking level only, never permission modes.
// Shape matches src/agent/backends/acp.js sessionOptions(): { id, name, category, currentValue, values }.
const SAFE_OPTION_CATEGORIES = ['model', 'thought_level']
export function cleanSessionOptions(list) {
  if (!Array.isArray(list)) return []
  const out = []
  const seen = new Set()
  for (const item of list.slice(0, 6)) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue
    if (!SAFE_OPTION_CATEGORIES.includes(item.category) || seen.has(item.category)) continue
    const id = typeof item.id === 'string' ? item.id.trim().slice(0, 100) : ''
    const rawCurrent = item.currentValue ?? item.current
    const currentValue = typeof rawCurrent === 'string' ? rawCurrent.slice(0, 200) : ''
    const rawValues = Array.isArray(item.values) ? item.values : Array.isArray(item.options) ? item.options : null
    if (!id || !currentValue || !rawValues) continue
    const values = []
    for (const choice of rawValues.slice(0, 40)) {
      if (!choice || typeof choice !== 'object' || Array.isArray(choice)) continue
      const value = typeof choice.value === 'string' ? choice.value.slice(0, 200) : ''
      if (!value) continue
      const name = typeof choice.name === 'string' && choice.name.trim() ? choice.name.trim().slice(0, 120) : value
      const description =
        typeof choice.description === 'string' && choice.description.trim() ? choice.description.trim().slice(0, 200) : undefined
      values.push({ value, name, ...(description ? { description } : {}) })
    }
    if (!values.length) continue
    seen.add(item.category)
    out.push({
      id,
      name: typeof item.name === 'string' && item.name.trim() ? item.name.trim().slice(0, 80) : item.category,
      category: item.category,
      currentValue,
      values,
    })
    if (out.length >= 2) break
  }
  return out
}

// The instruction files a machine says its sessions read: at most 12, each
// { scope, path, bytes, sha }. A relative path only (never an absolute or a
// home path, never "..", no control characters), a short hex hash, a size.
// No content is ever taken. An entry that is not all of that is dropped.
export const INSTRUCTIONS_MAX = 12
const INSTRUCTION_SCOPES = ['project', 'agent-config']
const SHA_RE = /^[a-f0-9]{8,64}$/
export function cleanInstructionPath(value) {
  if (typeof value !== 'string' || !value || value.length > 200) return null
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f\\]/.test(value)) return null
  // Other control and format characters too: bidi overrides, zero-width marks.
  if (/[\p{Cc}\p{Cf}]/u.test(value)) return null
  if (value.startsWith('/') || value.startsWith('~') || /^[A-Za-z]:/.test(value)) return null
  const parts = value.split('/')
  if (parts.some((part) => !part || part === '.' || part === '..')) return null
  return value
}
export function cleanInstructions(list) {
  if (!Array.isArray(list)) return []
  const out = []
  for (const item of list.slice(0, INSTRUCTIONS_MAX)) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue
    const file = cleanInstructionPath(item.path)
    if (!file || !INSTRUCTION_SCOPES.includes(item.scope)) continue
    if (!Number.isSafeInteger(item.bytes) || item.bytes < 0 || item.bytes > 1024 * 1024) continue
    if (typeof item.sha !== 'string' || !SHA_RE.test(item.sha)) continue
    out.push({ scope: item.scope, path: file, bytes: item.bytes, sha: item.sha })
  }
  return out
}

export function mountAgentLink(
  v1,
  {
    db,
    iso,
    now,
    events,
    streams,
    scope,
    handle,
    agentsFor,
    agentPresence,
    rateLimiter,
    chatFor,
    hub,
    links,
    chat,
    auditOf,
    boardContext,
    policyFor,
    dispatchView,
    remoteItem,
    contextFor,
    quotaOf = null,
    notifier = null,
  },
) {
  const router = express.Router()
  // Only a connected agent's token: the scope, and the agent it stands for.
  router.use(scope('agent'), (req, res, next) =>
    req.agent ? next() : fail(res, 403, 'not_an_agent', 'This token is not an agent. Run "shapewall agent connect".'),
  )
  const small = express.json({ limit: '64kb' })
  const batch = express.json({ limit: FRAME_LIMITS.batchBytes + 4096 })
  const final = express.json({ limit: 1024 * 1024 })
  const said = (req) => (action, target, detail) => auditOf(req, action, target, detail)

  const linkIdOf = (req) => {
    const value = String(req.headers['x-shapewall-link'] || '')
    return LINK_ID_RE.test(value) ? value : null
  }
  // One process per agent. Another process already holds this agent's
  // link: refused, with which machine and since when; or, with `takeover`,
  // the other is told and closed first. The same process reconnecting
  // replaces its own old stream quietly.
  function onlyOne(req, linkId, takeover) {
    const others = links.streamsOf(req.t.workspaceId, req.agent.id).filter((stream) => stream.linkId !== linkId)
    if (!others.length) return
    if (!takeover) {
      const held = others[0]
      throw new HttpError(
        409,
        'already_connected',
        `${req.agent.name} is already connected from ${held.machine || 'another machine'} since ${held.connectedAt}. Stop "shapewall agent connect" there, or run this again with --takeover.`,
      )
    }
    for (const stream of others) {
      stream.send('bye', { reason: 'taken_over' })
      stream.close('taken_over')
    }
  }

  // This agent's own open turn, or 404 (another agent's, another project's,
  // an ended one and a made-up id all look the same).
  function ownTurn(req) {
    const id = String(req.params.id || '')
    const row = TURN_ID_RE.test(id) ? chatFor(req.t).turn(id) : null
    if (!row || row.agent_id !== req.agent.id || row.project_id !== req.project.id)
      throw new HttpError(404, 'unknown_turn', 'No such turn for this agent.')
    return row
  }
  // The live turn of an open row. A row with no live turn was running when
  // the server restarted: it is over.
  function liveTurn(req, row) {
    const live = hub.get(row.id)
    if (live) return live
    if (['queued', 'running'].includes(row.state)) chat.interrupt(req.t, row, { agentName: req.agent.name })
    throw new HttpError(410, 'turn_ended', 'This turn is over.')
  }

  // A turn another process of this agent took is not this one's to write in.
  function notAnothers(req, live) {
    const linkId = linkIdOf(req)
    if (!linkId) throw new HttpError(400, 'invalid_link', 'Send X-Shapewall-Link: the name this process gave itself.')
    if (live.linkId ? live.linkId !== linkId : !links.holds(req.t.workspaceId, req.agent.id, linkId))
      throw new HttpError(409, 'not_your_turn', 'Another process of this agent is answering this turn.')
  }

  router.post(
    '/hello',
    small,
    handle((req, res) => {
      const hello = cleanHello(req.body)
      const linkId = linkIdOf(req)
      if (!linkId) throw new HttpError(400, 'invalid_hello', 'Send X-Shapewall-Link: the name this process gave itself.')
      // Before anything is written: a second process does not rename the machine of the first.
      onlyOne(req, linkId, req.body?.takeover === true)
      const agents = agentsFor(req.t)
      // What the machine allows now, against what it allowed before: a change
      // is audited, and a stored "always allow" it no longer backs is reset.
      // Which hello of which process this is: an older one of the same process
      // arriving late does not replace what a newer one said (agents.js hello).
      hello.capabilities.link = linkId
      hello.capabilities.seq = hello.seq
      const row = transaction(db, () => agents.helloPolicy(req.agent, agents.hello(req.agent, hello), said(req)))
      // Which instruction files its sessions read (names and hashes): in memory, per link.
      agentPresence?.setInstructions(req.t.workspaceId, req.agent.id, hello.instructions, { link: linkId, seq: hello.seq })
      agentPresence?.setSessionInfo(
        req.t.workspaceId,
        req.agent.id,
        { vision: hello.capabilities.images, options: hello.sessionOptions },
        { link: linkId, seq: hello.seq },
      )
      res.json({
        agent: {
          id: row.id,
          name: row.name,
          project: { id: req.project.id, name: req.project.name },
          workspace: { id: req.t.workspaceId, name: req.workspaceName },
          // Who may use it, as in effect now (the server's setting, narrowed
          // by what this machine just said).
          audience: agents.audienceOf(row).text,
          // The account that connected it, by handle: the machine pins it and
          // counts a turn's author as "the owner" only under that handle.
          owner: { handle: handleOf(req, req.agent.created_by) },
        },
        // This agent's and project's ceiling under the machine's (agent-policy.js narrowingForAgent).
        // Each turn's job carries it again, per board: a change applies from the next turn.
        narrowing: narrowingForAgent(req.t, row),
        serverVersion: runningVersion().version,
        limits: {
          batchBytes: FRAME_LIMITS.batchBytes,
          batchEvents: FRAME_LIMITS.batchEvents,
          text: FRAME_LIMITS.text,
          jobBytes: FRAME_LIMITS.jobBytes,
          maxTurns: hello.capabilities.maxTurns,
          queued: LINK_LIMITS.queued,
          keepaliveMs: LINK_LIMITS.keepaliveMs,
          lostMs: TURN_LIMITS.lostMs,
        },
      })
    }),
  )

  router.get('/link', (req, res) => {
    const linkId = linkIdOf(req)
    if (!linkId) return fail(res, 400, 'invalid_link', 'Send X-Shapewall-Link: the name this process gave itself.')
    if (links.count() >= LINK_LIMITS.streams) return fail(res, 429, 'stream_budget', 'Too many agents are connected to this server.')
    // A link that opens over and over is held back: each open is a write.
    const opens = rateLimiter.hit('agentLinkOpen', req.token.id, LIMITS.agentLinkOpen)
    if (!opens.ok) {
      res.setHeader('Retry-After', String(opens.retryAfter))
      return fail(res, 429, 'rate_limited', 'This agent reconnects too often. It may try again in a moment.')
    }
    try {
      onlyOne(req, linkId, req.query.takeover === '1')
    } catch (error) {
      return fail(res, error.statusCode || 409, error.code || 'already_connected', error.message)
    }
    // The same process again (it reconnected before its old stream was noticed gone).
    for (const old of links.streamsOf(req.t.workspaceId, req.agent.id)) old.close('replaced')
    res.setHeader('Content-Type', 'text/event-stream')
    res.setHeader('X-Accel-Buffering', 'no')
    res.flushHeaders()
    const { workspaceId } = req.t
    const agent = req.agent
    let closed = false
    let timer
    let unsubscribe = () => {}
    const write = (text) => {
      if (closed) return
      // A reader that stopped reading does not get to fill this process.
      if (!res.write(text)) close('slow')
    }
    const stream = {
      tokenId: req.token.id,
      linkId,
      machine: req.agent.machine || null,
      connectedAt: iso(),
      send: (event, data) => write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`),
      close: (reason) => close(reason),
    }
    function close(reason = 'closed') {
      if (closed) return
      closed = true
      clearInterval(timer)
      unsubscribe()
      streams.delete(check)
      const left = links.remove(workspaceId, agent.id, stream)
      res.end()
      // A fresh handle: this runs long after the request's own.
      const t = tenant(db, workspaceId)
      if (!left) agentPresence?.gone(workspaceId, agent.id)
      // Workspace removal and this final audit can run in separate processes.
      if (['revoked', 'taken_over', 'paused'].includes(reason) || chat.auditDue('agent_link_disconnected', agent.id)) {
        transaction(db, () => {
          if (t.get('SELECT id FROM workspaces WHERE workspace_id = :ws'))
            auditOf(req, 'agent_link_disconnected', agent.id, { project: req.project.id, name: agent.name, reason }, t)
        })
      }
      // A revoked agent answers nothing more: what it was answering ends now.
      if (reason === 'revoked' && !left) chat.interruptAgent(t, agent, `${agent.name} was revoked before it finished.`)
      chat.agentChanged(workspaceId, req.project.id, agent.id)
    }
    const check = (force = false) => {
      if (force) return close('shutdown')
      if (!findApiToken(db, req.tokenHash, iso())) close('revoked')
    }
    check.tokenId = req.token.id
    check.workspaceId = workspaceId
    streams.add(check)
    links.add(workspaceId, agent.id, stream)
    agentsFor(req.t).seen(agent)
    const caps = agentsFor(req.t).linkView(agent)
    if (chat.auditDue('agent_link_connected', agent.id) || req.query.takeover === '1')
      auditOf(req, 'agent_link_connected', agent.id, {
        project: req.project.id,
        name: agent.name,
        kind: agent.kind,
        machine: agent.machine || null,
        version: caps.version || null,
        ...(req.query.takeover === '1' ? { takeover: true } : {}),
      })
    chat.agentChanged(workspaceId, req.project.id, agent.id)
    unsubscribe = events.subscribe((event) => {
      if (event.type === 'close') return close('shutdown')
      if (closed || event.workspace !== workspaceId || event.project !== req.project.id) return
      // Comments changed: the agent looks for work sent to it. Chat and
      // agent events are not its business (its own turns come as `work`).
      if (/^(chat|agent)\./.test(event.type)) return
      stream.send('change', { type: event.type, board: event.board || null })
    })
    timer = setInterval(() => {
      check()
      if (closed) return
      write(': keepalive\n\n')
      agentsFor(tenant(db, workspaceId)).seen(agent)
    }, LINK_LIMITS.keepaliveMs)
    timer.unref()
    write(': connected\n\n')
    // Turns that waited for it (it was reconnecting): here they are.
    for (const row of chatFor(req.t).openTurnsOf(agent.id)) if (hub.get(row.id)) stream.send('work', { turn: row.id })
    res.once('close', () => close('closed'))
  })

  router.get(
    '/work',
    handle((req, res) => {
      const turns = []
      for (const row of chatFor(req.t).openTurnsOf(req.agent.id)) {
        const live = hub.get(row.id)
        // Open in the database, gone from memory: the server restarted.
        if (!live) {
          chat.interrupt(req.t, row, { agentName: req.agent.name })
          continue
        }
        // `mine`: this process took it (it fetched its job). Another process's turn is not this one's to end.
        const mine = !live.linkId || live.linkId === linkIdOf(req)
        if (mine) hub.heard(live)
        // Answers a person gave while this machine was reconnecting.
        const answers = mine
          ? chat
              .permsFor(req.t)
              .ofTurn(row.id)
              .filter((card) => ['approved', 'denied'].includes(card.state) && card.answered_by)
              .slice(-20)
              .map((card) => answerFrame(req, card))
          : []
        turns.push({ id: row.id, state: live.state, cancel: live.cancel, ack: live.acked, mine, ...(answers.length ? { answers } : {}) })
      }
      res.json({ turns })
    }),
  )

  // A member's handle, or null.
  const handleOf = (req, userId) =>
    userId
      ? req.t.get('SELECT u.handle FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.workspace_id = :ws AND m.user_id = :user', {
          user: userId,
        })?.handle || null
      : null
  // Who wrote this turn: the one answer both the turn's tier (the trust
  // block's `authors`, capabilities.js cleanTrust) and the thread's trust
  // state (thread-trust.js, extensions) read, so the two can never disagree
  // about whose text reached the agent (Q7 F1). A list of thread-trust
  // events, a superset of the text the job carries, never fewer:
  //   - the thread's own comment and every reply to it (a reply the job
  //     leaves out still counts), whether the job could read it or not
  //   - every comment a mention in the job stands for: its id, the comment
  //     in its data, and each of a person mention's open comments (an older
  //     message's mention comes without its data: its id still names it)
  //   - the person messages of the thread in the agent's audience (the only
  //     ones the job carries), and another agent's answer there (`agent`)
  // A comment or reply by a member is a `person` event with their user id;
  // one by another token (an agent), an import or nobody known is
  // `outside`. A share link guest's text never enters a job. The board's
  // open comments listed in the job are left out: the machine drops them
  // from every turn above "open" (src/remote/agent-link.js).
  function turnAuthorship(req, ctx, row, rows, job, inAudience) {
    const events = []
    const ids = new Set()
    const threadNumber = Number(/^comment-(\d+)$/.exec(row.thread_id)?.[1] || 0)
    if (threadNumber) ids.add(threadNumber)
    const context = job?.context || {}
    if (context.comment?.id) ids.add(Number(context.comment.id))
    for (const message of Array.isArray(job?.messages) ? job.messages : []) {
      for (const mention of Array.isArray(message.mentions) ? message.mentions : []) {
        const data = mention?.data || {}
        if (['comment', 'element'].includes(mention?.kind) && mention.id !== undefined) ids.add(Number(mention.id))
        if (data.comment?.id) ids.add(Number(data.comment.id))
        for (const item of Array.isArray(data.openComments) ? data.openComments : []) ids.add(Number(item?.id))
      }
    }
    for (const id of ids) {
      if (!Number.isSafeInteger(id) || id < 1) continue
      let stored = null
      try {
        stored = ctx.comments.get(id)
      } catch {
        stored = null
      }
      if (!stored) continue
      if (stored.author_share_id) continue
      // An imported comment is someone else's text, whoever brought it in.
      const person = stored.author_user_id && !stored.author_token_id && !stored.imported && !stored.imported_by
      events.push(person ? { kind: 'person', id: stored.author_user_id } : { kind: 'outside' })
      // The thread's own comment reaches the turn with its replies.
      if (id !== threadNumber && id !== Number(context.comment?.id)) continue
      let replies = []
      try {
        replies = JSON.parse(stored.replies || '[]')
      } catch {
        replies = [null]
      }
      for (const reply of Array.isArray(replies) ? replies : [null]) {
        if (reply?.share) continue
        if (reply?.user) events.push({ kind: 'person', id: reply.user })
        else if (reply?.token !== req.token.id) events.push({ kind: 'outside' })
      }
    }
    for (const message of rows) {
      if (message.role === 'user' && inAudience(message.author_user_id)) events.push({ kind: 'person', id: message.author_user_id })
      // Another agent's answer in the thread reaches this turn as its history.
      else if (message.role === 'assistant' && message.agent_id && message.agent_id !== req.agent.id)
        events.push({ kind: 'agent', own: false })
    }
    return events
  }
  // One author of the trust block from a user id: { handle, owner, member }.
  const authorOf = (req, user) => {
    const member = Boolean(req.t.get('SELECT 1 FROM memberships WHERE workspace_id = :ws AND user_id = :user', { user }))
    return { handle: member ? handleOf(req, user) : null, owner: member && user === req.agent.created_by, member }
  }
  const NOBODY = Object.freeze({ handle: null, owner: false, member: false })
  // The trust block of a fix, comment or chat turn, from turnAuthorship and
  // the thread's trust state after it (kept: a thread that ever carried
  // someone's text stays so, Q7 F2). Its authors are every person of this
  // turn and every person the thread ever carried (pruned messages and all),
  // and an author without a handle when the thread is tainted or this turn
  // carries text nobody can vouch for: such a turn is never above "open".
  // Guest text never enters a job, so `guests` is false: said explicitly,
  // as the machine reads a missing flag as guests. The machine decides the
  // tier, and pins who "the owner" is to the handle it heard at hello.
  // null: no author at all (the machine reads the turn as "open").
  function turnTrust(req, events, state) {
    const users = new Set()
    let outside = state.tainted === true
    for (const event of events) {
      if (event.kind === 'person' && typeof event.id === 'string') users.add(event.id)
      else outside = true
    }
    for (const user of state.authors) users.add(user)
    const authors = [...users].map((user) => authorOf(req, user))
    if (outside) authors.push({ ...NOBODY })
    return authors.length ? { authors, guests: false, thread: threadTrustBlock(req, state) } : null
  }
  // The thread's trust state as the machine reads it (capabilities.js
  // cleanThreadTrust): tainted, and each author as { handle, owner, member }.
  function threadTrustBlock(req, state) {
    return {
      tainted: state.tainted === true,
      authors: state.authors.map((user) => authorOf(req, user)),
    }
  }

  // The project's and the board's ceiling for a running turn, as it is now:
  // the machine asks again before each command, so a setting tightened
  // mid-turn applies to the next command, not only the next turn.
  router.get(
    '/turns/:id/narrowing',
    handle((req, res) => {
      const row = ownTurn(req)
      const live = liveTurn(req, row)
      notAnothers(req, live)
      res.json({ narrowing: narrowingForAgent(req.t, req.agent, row.board_id) })
    }),
  )

  router.get(
    '/turns/:id',
    handle((req, res) => {
      const row = ownTurn(req)
      const live = liveTurn(req, row)
      notAnothers(req, live)
      const agents = agentsFor(req.t)
      const ctx = boardContext(req.t, req.project, row.board_id)
      const store = chatFor(req.t)
      const rows = req.t.all(
        'SELECT * FROM chat_messages WHERE workspace_id = :ws AND project_id = :project AND board_id = :board AND thread_id = :thread ORDER BY created_at, rowid',
        { project: req.project.id, board: row.board_id, thread: row.thread_id },
      )
      const person = row.started_by
        ? req.t.get(
            'SELECT u.handle, u.display_name FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.workspace_id = :ws AND m.user_id = :user',
            {
              user: row.started_by,
            },
          )
        : null
      const thread = store.thread(req.project.id, row.board_id, row.thread_id)
      const inAudience = (userId) =>
        Boolean(userId) && agents.inAudience(req.agent, userId) && agents.trusted(req.project.id, row.board_id, userId)
      let job
      try {
        job = buildJob({
          ctx,
          turn: row,
          agent: req.agent,
          // The handles that address this agent on the board, for its prompt (who it is).
          handles: agents.triggerHandles(req.agent),
          rows,
          respond: threadRespond(thread),
          // This agent's and the project/board ceiling under the machine's (agent-policy.js narrowingForAgent).
          narrowing: narrowingForAgent(req.t, req.agent, row.board_id),
          // The same rule as sending it a comment: in its audience, and
          // trusted by the project's agent policy.
          inAudience,
          asker: {
            name: person?.display_name || null,
            handle: person?.handle || null,
            owner: Boolean(row.started_by) && row.started_by === req.agent.created_by,
          },
          // The approval rule in effect, per kind ("auto" only where this
          // agent's machine said so itself; the machine checks again).
          approvals: agents.approvalRules(req.agent),
          pr: { draft: effectiveAgentSettings(req.t, req.agent, row.board_id).draftPr !== false },
          choices: live.choices || null,
          permissionMode: live.permissionMode || null,
          // A comment reaches this agent only when the person asking wrote it,
          // or the agent holds it, or its author is in the agent's audience
          // and the token API would show it to this agent's token (sent to an
          // agent, and not to another one). An imported human comment must be
          // the exact vouched content this agent claimed for this turn.
          commentVisible: (comment) => {
            let stored
            try {
              stored = ctx.comments.get(comment.id)
            } catch {
              return false
            }
            if (stored.author_share_id || stored.author_token_id) return false
            if (stored.imported || stored.imported_by) {
              if (
                !['comment', 'fix'].includes(row.kind) ||
                stored.number !== row.comment_number ||
                !['queued', 'working'].includes(stored.agent_status) ||
                !policyFor(req.t).state(req.project.id, ctx.board.id, stored).dispatchable
              )
                return false
              return Boolean(
                req.t.get(
                  `SELECT 1 FROM agent_claims c JOIN agent_runs r ON r.workspace_id = c.workspace_id AND r.claim_id = c.id
                 WHERE c.workspace_id = :ws AND c.project_id = :project AND c.board_id = :board
                   AND c.comment_number = :number AND c.token_id = :token AND c.hash = :hash AND c.ended_at IS NULL AND r.id = :run`,
                  {
                    project: req.project.id,
                    board: ctx.board.id,
                    number: stored.number,
                    token: req.token.id,
                    hash: stored.dispatch_hash,
                    run: row.run_id,
                  },
                ),
              )
            }
            if (!stored.author_user_id) return false
            if (row.started_by && stored.author_user_id === row.started_by) return true
            if (agents.holds(req.agent, req.project.id, stored)) return true
            if (
              !agents.inAudience(req.agent, stored.author_user_id) ||
              !agents.trusted(req.project.id, row.board_id, stored.author_user_id)
            )
              return false
            return (
              policyFor(req.t).state(req.project.id, ctx.board.id, { ...stored, status: 'open' }).dispatchable &&
              agents.workCheck(req.agent, req.project.id, stored).ok
            )
          },
          // The thread's comment as this token reads it: never a guest's, its
          // replies only from people in the agent's audience, and no file URLs.
          commentItem: (number) => {
            let comment
            try {
              comment = rowToComment(ctx.comments.get(number))
            } catch {
              return null
            }
            if (comment.authorGuest) return null
            const item = remoteItem(req, ctx, contextFor(ctx), dispatchView(req.t, req.project.id, ctx.board.id, comment))
            // No file URLs: nothing is downloaded for a chat turn.
            delete item.files
            for (const reply of item.replies || []) delete reply.files
            return item
          },
        })
      } catch (error) {
        // Its question is gone, or is not one this agent may read: the turn
        // ends here, said in the thread, instead of answering another message.
        if (!(error instanceof JobError)) throw error
        chat.interrupt(req.t, row, { message: error.message, agentName: req.agent.name })
        throw new HttpError(409, error.code, error.message)
      }
      // Who wrote the text of the turn (the machine works out its tier from
      // it), and the thread's trust with this job's text counted in: one
      // answer for both (turnAuthorship). Chat turns too (1.4.0): a solo chat
      // turn may run read-style commands and the browser. No trust block:
      // the machine reads the turn as "open" and the thread as tainted.
      if (['fix', 'comment', 'chat'].includes(row.kind)) {
        const events = turnAuthorship(req, ctx, row, rows, job, inAudience)
        const state = store.trust(req.project.id, row.board_id, row.thread_id, events)
        const trust = turnTrust(req, events, state)
        if (trust) job.trust = trust
      }
      // Which life of the thread this is: a thread deleted and started again
      // under the same id is another one, and the machine starts its agent
      // session afresh for it (acp.js sessionKey).
      if (thread?.created_at) job.turn.generation = String(thread.created_at).slice(0, 40)
      if (Buffer.byteLength(JSON.stringify(job)) > FRAME_LIMITS.jobBytes)
        throw new HttpError(413, 'job_too_large', 'This conversation is too large to send to the agent. Start a new chat.')
      // Whether this job gives the machine other people's text that is not
      // in its trust block: the board's open comments by anyone who is not an
      // author of the turn (only an open turn keeps them). Kept on the live
      // turn: unless the machine's answer says it dropped them, the thread is
      // tainted however the turn ends (Q7 R2, outsideTextOf).
      live.outsideSent = sendsOutside(job)
      // The process that fetches the job is the one that answers it.
      live.linkId = linkIdOf(req)
      if (live.state === 'queued') {
        live.state = 'running'
        transaction(db, () => {
          store.setRunning(row.id)
          chat.workingFix(req.t, row)
        })
      }
      hub.heard(live)
      res.json({ job })
    }),
  )

  router.post(
    '/turns/:id/events',
    batch,
    handle((req, res) => {
      const row = ownTurn(req)
      const live = liveTurn(req, row)
      notAnothers(req, live)
      const seq = req.body?.seq
      const list = req.body?.events
      if (!Number.isSafeInteger(seq) || seq < 1) throw new HttpError(400, 'invalid_batch', 'seq: a whole number from 1.')
      if (!Array.isArray(list) || list.length > FRAME_LIMITS.batchEvents)
        throw new HttpError(400, 'invalid_batch', `events: at most ${FRAME_LIMITS.batchEvents} in a batch.`)
      hub.heard(live)
      // A repeat (the machine did not hear our answer) is acknowledged and dropped.
      if (seq <= live.acked) return res.json({ ack: live.acked, cancel: live.cancel })
      if (seq !== live.acked + 1) {
        res.status(409).json({ error: { code: 'sequence_gap', message: 'A batch is missing.' }, expected: live.acked + 1 })
        return
      }
      for (const item of list) {
        // A permission card: asked now, or one the machine says was settled.
        if (item?.name === 'permission') {
          askCard(req, row, live, item.data)
          continue
        }
        if (item?.name === 'tool' && item.data?.kind === 'permission' && settleCard(req, row, live, item.data)) continue
        const event = cleanEvent(item)
        if (event) hub.push(live, event[0], event[1])
      }
      live.acked = seq
      res.json({ ack: live.acked, cancel: live.cancel })
    }),
  )

  router.post(
    '/turns/:id/finish',
    final,
    handle((req, res) => {
      const row = ownTurn(req)
      // Already stored (our answer was lost on the way): fine.
      if (!['queued', 'running'].includes(row.state)) return res.json({ ok: true, already: true })
      const live = liveTurn(req, row)
      notAnothers(req, live)
      const reply = cleanReply(req.body?.message)
      // A turn the board stopped ends as stopped, whatever the machine says.
      // One thing stands: a branch that was pushed before the Stop was heard exists, and the thread says so.
      const pushedAnyway = ['fix', 'push'].includes(row.kind) && reply.summary?.branch.pushed === true
      if (live.cancel && reply.status === 'done' && !pushedAnyway) reply.status = 'stopped'
      // Only a fix leaves a branch.
      if (!['fix', 'push'].includes(row.kind) || reply.status !== 'done') delete reply.summary
      const stored = transaction(db, () => {
        const store = chatFor(req.t)
        const perms = chat.permsFor(req.t)
        chat.cancelCards(req.t, row, live)
        // The cards that were asked on the board are the server's record of
        // them (who answered, how), never the machine's account.
        const name = chat.nameOf(req.t)
        const asked = new Map(perms.ofTurn(row.id).map((card) => [card.id, card]))
        reply.cards = reply.cards.map((card) =>
          card.kind === 'permission' && asked.has(card.id)
            ? { ...permissionView(asked.get(card.id), { name }), ...(card.at !== undefined ? { at: card.at } : {}) }
            : card,
        )
        // And every one of them is in the stored answer, whether the machine's
        // answer lists it or not ("Push this fix" is the machine's own card,
        // not the agent's): what was asked and how it ended is part of the thread.
        const listed = new Set(reply.cards.map((card) => card.id))
        for (const card of asked.values()) if (!listed.has(card.id)) reply.cards.push(permissionView(card, { name }))
        const state = reply.status === 'done' ? 'done' : reply.status === 'stopped' ? 'stopped' : 'error'
        if (!store.endTurn(row, state, { ...usageOf(reply), approvals: ['fix', 'push'].includes(row.kind) ? perms.counts(row.id) : null }))
          return null
        // A finished fix leaves its comment where it stands at once, should the
        // machine go away before it says so itself (it posts its reply next).
        chat.releaseFix(req.t, row, reply.summary ? 'branch-ready' : 'needs-human')
        // The machine was given other people's text this server did not count
        // as the turn's authors (an open turn's board comments), and its answer
        // may repeat it: the thread carries it from now on (Q7 N2). A machine
        // can only make its own thread stricter this way.
        if (outsideTextOf(live, req.body?.outsideText)) store.trust(row.project_id, row.board_id, row.thread_id, [{ kind: 'outside' }])
        if (reply.summary) {
          const detail = {
            project: row.project_id,
            agent: req.agent.id,
            agentName: req.agent.name,
            board: row.board_id,
            comment: row.comment_number,
          }
          // As the agent's machine reported it: the server sees no repository.
          said(req)('agent_fix_branch_ready', row.id, { ...detail, branch: reply.summary.branch.name, files: reply.summary.files.length })
          if (reply.summary.branch.pushed)
            said(req)('agent_branch_pushed', row.id, { ...detail, branch: reply.summary.branch.name, remote: reply.summary.branch.remote })
          if (reply.summary.pr)
            said(req)('agent_pull_request_opened', row.id, { ...detail, branch: reply.summary.branch.name, url: reply.summary.pr.url })
        }
        return store.append(row.project_id, row.board_id, row.thread_id, {
          role: 'assistant',
          agentId: req.agent.id,
          turnId: row.id,
          body: { ...reply, agent: { id: req.agent.id, name: req.agent.name } },
        })
      })
      hub.close(live, 'done', stored ? { message: stored } : null)
      chat.notify(req.t.workspaceId, row.project_id, row.board_id, row.thread_id)
      res.json({ ok: true })
    }),
  )

  // ---- Permission cards ----

  // An answer as the machine hears it. `by.owner`: the person who connected
  // this agent answered (a machine set to "owner" takes no other "allow");
  // `by.handle`: who answered, which that machine checks against the owner
  // it pinned.
  const answerFrame = (req, card) => ({
    turn: card.turn_id,
    card: card.id,
    decision: card.state === 'approved' ? 'allow' : 'deny',
    hash: card.card_hash,
    by: { owner: Boolean(card.answered_by) && card.answered_by === req.agent.created_by, handle: handleOf(req, card.answered_by) },
  })
  const auditCard = (req, action, row, card, extra = {}) =>
    said(req)(action, row.id, {
      project: row.project_id,
      agent: req.agent.id,
      agentName: req.agent.name,
      board: row.board_id,
      thread: row.thread_id,
      card: card.id,
      kind: card.name,
      // The file an edit is about; a command only as its hash. Never content.
      ...(card.name === 'edit'
        ? { path: card.detail }
        : card.name === 'push'
          ? { branch: card.detail }
          : { commandHash: cardSubjectHash(card) }),
      ...extra,
    })
  function storeCard(req, row, card, options, action) {
    try {
      return transaction(db, () => {
        if (quotaOf) checkStorageQuota(req.t, Buffer.byteLength(JSON.stringify(card)), quotaOf(req.t))
        const made = chat.permsFor(req.t).add(row, { card, ...options })
        if (made) auditCard(req, action, row, card)
        return made
      })
    } catch (error) {
      if (error.code !== 'quota_exceeded') throw error
      return null
    }
  }
  // The machine asks: a card that waits for a person. Taken only for a fix
  // of an agent whose machine takes edits, with a hash that matches what
  // arrived, and within the turn's allowance. Anything else is answered
  // "deny" at once (the machine is not left waiting) and shown as refused.
  function askCard(req, row, live, data) {
    const agents = agentsFor(req.t)
    const id = typeof data?.id === 'string' && CARD_ID_RE.test(data.id) ? data.id : null
    const refuse = () => {
      if (id && typeof data.hash === 'string' && CARD_HASH_RE.test(data.hash))
        links.send(req.t.workspaceId, req.agent.id, 'answer', {
          turn: row.id,
          card: id,
          decision: 'deny',
          hash: data.hash,
          by: { owner: false, handle: null },
        })
      const event = cleanEvent({ name: 'tool', data: { ...data, kind: 'permission', state: 'denied' } })
      if (event) hub.push(live, event[0], event[1])
    }
    const content = cardContent(data)
    if (!id || !content || agents.editMode(req.agent) === 'none') return refuse()
    // Edits (and commands) in a fix; "Push this fix" in a fix or when it is
    // asked again; a read-style command in a chat or comment turn (1.4.0:
    // the machine offers those turns only commands that change no files).
    if (!(
      row.kind === 'fix' ||
      (row.kind === 'push' && content.name === 'push') ||
      (['chat', 'comment'].includes(row.kind) && content.name === 'command')
    ))
      return refuse()
    if (content.name === 'execute' && !agents.machinePolicy(req.agent).commands.includes(content.detail)) return refuse()
    // A command Shapewall runs for the agent (exec-mcp): never where this
    // project (or board) took commands away. The machine decided it may ask
    // (its resolved capabilities) and checks the answer again.
    if (content.name === 'command' && narrowingForAgent(req.t, req.agent, row.board_id)?.shell === false) return refuse()
    if (cardHash(row.id, content) !== data.hash) return refuse()
    // How long it waits is a length of time, counted here from now on this
    // server's clock (the machine counts the same length on its own), and
    // never longer than a card of its kind may wait.
    const expiresAt = new Date(chat.now().getTime() + Math.min(content.ttlMs, cardTtlMax(content.name))).toISOString()
    const stored = storeCard(req, row, content, { hash: data.hash, expiresAt }, 'agent_permission_asked')
    if (!stored) return refuse()
    hub.push(live, 'tool', permissionView(stored, { name: chat.nameOf(req.t) }))
    chat.notify(req.t.workspaceId, row.project_id, row.board_id, row.thread_id)
    const commentRow = row.comment_number
      ? req.t.get(
          'SELECT author_user_id FROM comments WHERE workspace_id = :ws AND project_id = :project AND board_id = :board AND number = :num',
          { project: row.project_id, board: row.board_id, num: row.comment_number },
        )
      : null
    notifier?.notify({
      type: 'agent.approval_needed',
      workspaceId: req.t.workspaceId,
      projectId: row.project_id,
      projectName: req.project?.name || row.project_id,
      boardId: row.board_id,
      commentId: row.comment_number || null,
      commentAuthorUserId: commentRow?.author_user_id || null,
      agentName: req.agent?.name || 'Agent',
      agentOwnerUserId: req.agent?.created_by || null,
      command: content.detail || content.name,
      quote: content.detail || content.name,
    })
  }
  // The machine says what became of a card. True: handled here (the card is
  // one the server knows, or one the machine allowed by itself under the
  // "always allow" rule). False: an ordinary refused request (cleanEvent).
  function settleCard(req, row, live, data) {
    const perms = chat.permsFor(req.t)
    const name = chat.nameOf(req.t)
    const stored = typeof data?.id === 'string' ? perms.get(row.id, data.id) : null
    if (stored) {
      // Denied, expired or cancelled there: taken, also for a card a person
      // allowed here a moment ago. The machine is the one that would act, so
      // its "no" is final: an answer it took as late, or did not take, is not
      // shown as "Allowed by ...", and is not counted as allowed.
      // "Approved" is never taken from the machine: only a person's answer here does that.
      if (['pending', 'approved'].includes(stored.state) && ['denied', 'expired', 'cancelled'].includes(data.state)) {
        transaction(db, () => {
          const changed =
            stored.state === 'pending' ? perms.settle(row.id, stored.id, data.state) : perms.overrule(row.id, stored.id, data.state)
          if (!changed) return
          if (stored.state === 'approved')
            auditCard(req, 'agent_permission_not_taken', row, perms.cardOf(stored), { answeredBy: stored.answered_by, became: data.state })
          else if (data.state === 'expired') auditCard(req, 'agent_permission_expired', row, perms.cardOf(stored))
        })
      }
      hub.push(live, 'tool', permissionView(perms.get(row.id, stored.id), { name }))
      return true
    }
    // Allowed on the machine without asking: shown and counted only when
    // this agent's rule here is "always allow" for that kind too.
    if (data?.state !== 'approved' || row.kind !== 'fix') return false
    const content = cardContent({ ...data, ttlMs: 1000 })
    // Never "allowed automatically" on the machine's word: a push, or a command Shapewall runs.
    if (content?.name === 'push' || content?.name === 'command') return false
    const agents = agentsFor(req.t)
    if (!content || agents.approvalRules(req.agent)[content.name === 'edit' ? 'edits' : 'commands'] !== 'auto') return false
    if (content.name === 'execute' && !agents.machinePolicy(req.agent).commands.includes(content.detail)) return false
    const made = storeCard(
      req,
      row,
      content,
      { hash: cardHash(row.id, content), state: 'auto', expiresAt: chat.now().toISOString() },
      'agent_permission_auto',
    )
    if (!made) return false
    hub.push(live, 'tool', permissionView(made, { name }))
    return true
  }

  // A comment sent to this agent, taken by it (the claim is the token API's,
  // unchanged): its answer streams into the comment's chat thread. The agent
  // reads and answers; it posts its reply on the comment itself.
  router.post(
    '/turns',
    small,
    handle((req, res) => {
      const ctx = boardContext(req.t, req.project, String(req.body?.board || ''))
      const number = req.body?.comment
      if (!Number.isSafeInteger(number) || number < 1) throw new HttpError(400, 'invalid_turn', 'comment: a comment number.')
      const agents = agentsFor(req.t)
      const made = transaction(db, () => {
        const comment = ctx.comments.get(number)
        if (!policyFor(req.t).state(req.project.id, ctx.board.id, { ...comment, status: 'open' }).dispatchable)
          throw new HttpError(404, 'unknown_comment', 'No dispatched comment at that id.')
        // Only the agent that holds the comment answers it in its thread.
        const claim = req.t.get(
          `SELECT id FROM agent_claims WHERE workspace_id = :ws AND project_id = :project AND board_id = :board
           AND comment_number = :number AND token_id = :token AND hash = :hash AND ended_at IS NULL`,
          { project: req.project.id, board: ctx.board.id, number, token: req.token.id, hash: comment.dispatch_hash },
        )
        if (!claim || !agents.holds(req.agent, req.project.id, comment))
          throw new HttpError(403, 'claim_owner', 'Take the comment first (agent status queued).')
        if (comment.author_share_id) throw new HttpError(403, 'guest_comment', 'A share link guest wrote this comment.')
        const store = chatFor(req.t)
        const threadId = `comment-${number}`
        if (store.openTurn(req.project.id, ctx.board.id, threadId))
          throw new HttpError(409, 'agent_running', 'This thread already has an answer on the way.')
        let caps = null
        try {
          caps = JSON.parse(req.agent?.capabilities || '{}')
        } catch {
          caps = null
        }
        const agentMaxTurns = Math.max(1, Math.min(LINK_TURNS_MAX, Number(caps?.maxTurns) || LINK_TURNS_MAX))
        if (hub.ofAgent(req.t.workspaceId, req.agent.id).length >= agentMaxTurns + LINK_LIMITS.queued)
          throw new HttpError(429, 'agent_busy', 'This agent has too many turns open.')
        // A review counts as a turn of the day, as a person's chat does (chat-routes.js).
        if (store.turnsToday(req.project.id) >= agentPolicy(req.t, req.project.id, ctx.board.id).dailyTurns)
          throw new HttpError(429, 'turn_budget', "This project has used today's agent turns (this project's guardrails set the number).")
        if (store.turnsToday(req.project.id, req.agent.id) >= effectiveAgentSettings(req.t, req.agent, ctx.board.id).dailyTurns)
          throw new HttpError(429, 'turn_budget', `${req.agent.name} has reached its daily chat turn limit.`)
        const { created } = store.ensure(req.project.id, ctx.board.id, threadId, {
          userId: comment.dispatch_by || null,
          agentId: req.agent.id,
        })
        store.setAgent(req.project.id, ctx.board.id, threadId, req.agent.id)
        if (created)
          said(req)('chat_thread_created', `${ctx.board.id}/${threadId}`, { project: req.project.id, agent: req.agent.id, by: 'agent' })
        const sender = comment.dispatch_by
          ? req.t.get(
              'SELECT u.handle, u.display_name FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.workspace_id = :ws AND m.user_id = :user',
              {
                user: comment.dispatch_by,
              },
            )
          : null
        const message = store.append(req.project.id, ctx.board.id, threadId, {
          role: 'user',
          userId: comment.dispatch_by || null,
          body: {
            text: `Comment #${number} was sent to ${req.agent.name}.`,
            sent: { comment: number },
            author: sender ? { name: sender.display_name, handle: sender.handle } : null,
          },
        })
        const row = store.createTurn({
          projectId: req.project.id,
          boardId: ctx.board.id,
          threadId,
          agentId: req.agent.id,
          kind: 'comment',
          userId: comment.dispatch_by || null,
          userMessageId: message.id,
          commentNumber: number,
          claimId: claim.id,
        })
        said(req)('agent_turn_started', row.id, {
          project: req.project.id,
          agent: req.agent.id,
          agentName: req.agent.name,
          board: ctx.board.id,
          thread: threadId,
          kind: 'comment',
        })
        return { row, message }
      })
      hub.open({
        id: made.row.id,
        workspaceId: req.t.workspaceId,
        projectId: req.project.id,
        boardId: ctx.board.id,
        threadId: made.row.thread_id,
        agentId: req.agent.id,
        kind: 'comment',
        startedBy: made.row.started_by,
        seed: [{ name: 'user', data: { message: made.message } }],
      })
      chat.notify(req.t.workspaceId, req.project.id, ctx.board.id, made.row.thread_id)
      res.status(201).json({ turn: { id: made.row.id, thread: made.row.thread_id } })
    }),
  )

  router.use((req, res) => fail(res, 404, 'not_found', 'No such API route.'))
  v1.use('/agent', router)
  return { now }
}
