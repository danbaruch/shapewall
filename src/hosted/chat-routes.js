// Chat with a connected agent, on the board API of a signed-in member
// (/w/:ws/p/:pid/api/agent/...). The routes copy the local board's shapes
// (src/agent/routes.js), so the same chat panel talks to both. The server
// runs no agent: it stores the person's message, hands the turn to the
// agent's machine over its link (src/hosted/agent-link.js), and relays what
// comes back to everyone who has the thread open.
//
//   GET    agent/status
//   GET    agent/boards/:bid/threads[?q=]
//   GET    agent/boards/:bid/threads/:thread
//   POST   agent/boards/:bid/threads/:thread/messages   (answers with SSE)
//   GET    agent/boards/:bid/threads/:thread/events?after=<seq>   (SSE)
//   POST   agent/boards/:bid/threads/:thread/stop
//   POST   agent/boards/:bid/threads/:thread/profile    { profileId }
//   PATCH  agent/boards/:bid/threads/:thread            { title?, archived? }
//   DELETE agent/boards/:bid/threads/:thread
//   POST   agent/boards/:bid/threads/:thread/permissions/:id   { optionId, hash }
//   GET    agent/boards/:bid/permissions      the cards that wait for this person
//   GET|POST|DELETE agent/boards/:bid/batch, POST .../batch/cancel
//          batch fixes, on the solo engine only (see "Batch fixes" below)
//
// "Fix with <agent>" is POST .../threads/comment-<n>/messages { fix: true }:
// the server takes the comment in the agent's name (the vouch, the claim and
// the budget are the token API's own, unchanged) and opens the turn itself.
// Only for an agent whose own machine takes edits from the board; the fix is
// made on a new branch there, and every edit is a card someone answers here.
//
// Two differences from a local board: a turn outlives the request that
// started it (closing the tab does not stop the agent; Stop does), and
// `events` lets a second viewer, or a reloaded tab, join a running turn.
//
// Who may do what, checked on every route:
//   - members and up only. Never a viewer, a share link guest or a public
//     visitor: this router is mounted on the members' board API alone.
//   - reading: "board" and "comment-<n>" threads, every member; a "chat-..."
//     only the person who started it (anyone else gets 404).
//   - sending: a member the project's agent policy trusts, who is in the
//     audience of the thread's agent (src/hosted/agents.js chatCheck), while
//     that agent's link is open. Nobody talks to an offline agent.
//   - choosing a thread's agent: someone who may use the agent they choose.
//   - Stop: whoever sent the message, the person who connected the agent,
//     and admins.
//   - answering a card: the role the agent's answer setting names (admin by
//     default), in the agent's audience and trusted by the project, and the
//     person who connected it alone when its machine says "owner"
//     (src/hosted/agents.js answerCheck). Allow asks for the passkey again when the workspace says so.
//     The answer must carry the hash of the card as it was shown, before the
//     card expires (2 minutes), once.

import { randomBytes } from 'node:crypto'
import express from 'express'
import { listJourneys } from '../journeys.js'
import { MENTION_HANDLE_RE } from '../mentions.js'
import { RESPOND_MODES, effectiveRespond, isPrivateThread, mentionsAgent, respondLine, shouldRespond } from '../agent/triggers.js'
import { FIXABLE_FROM, commentText } from '../comment-fields.js'
import { validateFiles } from '../agent/composer.js'
import { validateUserMessage } from '../agent/threads.js'
import { cleanChoices } from '../agent/backends/acp.js'
import { QUERY_MAX, THREAD_RE, CHAT_RE, threadKind } from '../agent/thread-history.js'
import { agentPolicy, dispatchHash, effectiveAgentSettings, narrowingForAgent } from './agent-policy.js'
import { LINK_LIMITS } from './agent-link.js'
import { LINK_TURNS_MAX } from './agents.js'
import { CARD_HASH_RE, CARD_ID_RE, cardSubjectHash } from '../agent/card-hash.js'
import { permissionView } from './chat-permissions.js'
import { BatchError, createBatchQueue } from '../agent/batch-queue.js'
import { threadRespond } from './chat-store.js'
import { checkStorageQuota, cleanImages } from './comment-files.js'
import { transaction } from './db.js'
import { HttpError, fail } from './http.js'
import { roleAtLeast } from './permissions.js'
import { LIMITS } from './ratelimit.js'
import { roleIn, tenant } from './tenancy.js'

// A Git commit id (SHA-1 or SHA-256): which held fix "Push this fix" means.
const COMMIT_RE = /^[0-9a-f]{40}([0-9a-f]{24})?$/

const MENTIONS_MAX = 8
// One viewer's stream of a turn: how much may wait for a slow reader, and
// how long a blocked socket is waited for.
export const FOLLOW = { queueBytes: 4 * 1024 * 1024, stuckMs: 30_000 }
export const READ_ONLY_NOTE =
  'This agent reads the project and answers. It does not change files or run commands from the board; send a comment to an agent that runs "shapewall watch --exec" for a fix.'
// From which agent statuses a comment may be fixed (again): comment-fields.js
// FIXABLE_FROM, the same as a local board's Fix with agent. A fix waiting on
// its branch is settled first (the board's View the fix), not overwritten.

const cut = (value, max) => {
  const text = String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim()
  return text.length > max ? `${text.slice(0, max - 1)}…` : text
}

// What a batch keeps of the request that started it, for the audit log of
// each fix (guards.js auditOf, clientIp): the peer address and the
// user-agent. Never the Cookie or any other header: the session is read
// again from the database before each fix.
export function batchRequestBase(req) {
  const agent = req.headers?.['user-agent']
  return {
    headers: agent ? { 'user-agent': String(agent) } : {},
    socket: { remoteAddress: req.socket?.remoteAddress },
    ip: req.ip,
    token: null,
    guest: null,
  }
}

export function mountChatRoutes(
  boardApi,
  {
    db,
    handle,
    auditOf,
    agentsFor,
    chatFor,
    hub,
    links,
    chat,
    boardContext,
    rateLimiter,
    quotas = null,
    workspaceQuota = undefined,
    policyFor = null,
    stepUpOrThrow = () => {},
    // Whether the session a stream was opened with still signs its person in
    // (src/hosted/guards.js stillSignedIn). Without it a stream ends at its
    // first event: never a stream that outlives the access it started with.
    stillSignedIn = null,
    cleaner = null,
    now = () => new Date(),
  },
) {
  const router = express.Router({ mergeParams: true })
  const said = (req) => (action, target, detail) => auditOf(req, action, target, detail)
  const viewerOf = (req, boardId = null) => ({ userId: req.user.id, role: req.role, boardId })
  const quotaOf = (req) => workspaceQuota ?? quotas?.of(req.t.workspaceId).storageBytes ?? Infinity

  router.use((req, res, next) =>
    roleAtLeast(req.role, 'member') ? next() : fail(res, 403, 'read_only', 'Viewers cannot use agents. Ask an admin for the member role.'),
  )

  // ---- Which agents ----

  // The project's agents that chat, as this person may use them.
  function chatAgents(req, boardId) {
    const agents = agentsFor(req.t)
    const list = transaction(db, () => agents.boardList(req.project.id, viewerOf(req, boardId), { boardId, audit: said(req) }))
    return { agents: list.agents.filter((agent) => agent.link?.connected && agent.link.chats), defaultAgentId: list.defaultAgentId }
  }
  // The agent a new thread talks to: the project's default when it chats
  // and this person may use it, else the first one they may use, else the
  // first that chats at all (the composer then says why not).
  const defaultOf = ({ agents, defaultAgentId }) =>
    agents.find((agent) => agent.id === defaultAgentId && agent.chat.ok) ||
    agents.find((agent) => agent.chat.ok) ||
    agents.find((agent) => agent.id === defaultAgentId) ||
    agents[0] ||
    null
  // An agent in the picker's vocabulary (client/src/chat/profiles.js).
  const profileOf = (agent) => ({
    id: agent.id,
    label: agent.name,
    icon: agent.icon,
    tint: agent.tint,
    logo: agent.logo,
    configured: agent.chat.ok,
    state: agent.chat.ok ? (agent.state === 'busy' ? 'starting' : 'ready') : 'unavailable',
    // What stands under its name: where it runs, or why this person cannot use it.
    line: agent.chat.ok
      ? `${agent.state === 'busy' ? 'Answering' : 'Online'}${agent.machine ? ` · ${agent.machine}` : ''}`
      : agent.chat.reason,
  })
  const cleanPermissionMode = (value) => (['read-only', 'ask', 'auto'].includes(value) ? value : null)
  // What the chat panel reads about the agent of a thread.
  const agentInfo = (agent) => ({
    id: agent?.id || null,
    configured: Boolean(agent),
    hosted: true,
    backend: 'hosted',
    label: agent?.name || null,
    icon: agent?.icon || null,
    tint: agent?.tint || null,
    logo: agent?.logo || null,
    machine: agent?.machine || null,
    state: !agent ? 'unavailable' : agent.chat.ok ? 'ready' : 'unavailable',
    local: false,
    host: null,
    sendsKey: false,
    // Images are enabled when the connected agent's session advertises image support.
    vision: Boolean(agent?.link?.vision || agent?.link?.capabilities?.images),
    // Execution options (model, thought_level) advertised by the connected agent.
    options: Array.isArray(agent?.link?.sessionOptions) ? agent.link.sessionOptions : [],
    // Nothing on a hosted board changes the agent's machine directly: a fix
    // is made on a branch there, each edit allowed on a card.
    ownerWrites: false,
    fixWithAgent: false,
    chatNeedsOwner: false,
    readOnly: !agent || agent.edits?.mode === 'none',
    // Edits from the board: the mode, whether this person may press Fix and
    // answer its cards, and why not (src/hosted/agents.js editsView).
    edits: agent?.edits || {
      mode: 'none',
      text: 'Reads and answers',
      commands: 0,
      answer: { ok: false, reason: null },
      fix: { ok: false, reason: null },
    },
    // What a chat turn this person asks for may do (capability lines,
    // src/agent/capability-views.js compactCard): the panel's blurb says it.
    chatCan: agent?.chatCan || null,
    // Whether this person may send it a message now, and why not.
    composer: agent
      ? { ok: agent.chat.ok, code: agent.chat.code, reason: agent.chat.reason }
      : { ok: false, code: 'no_agent', reason: null },
    problem: null,
  })
  const profilesOf = (found) => {
    const fallback = defaultOf(found)
    return [...(fallback ? [{ id: 'default', sameAs: fallback.id, label: fallback.name }] : []), ...found.agents.map(profileOf)]
  }

  router.get(
    '/status',
    handle((req, res) => {
      const found = chatAgents(req, null)
      res.json({ ...agentInfo(defaultOf(found)), profiles: profilesOf(found) })
    }),
  )

  // ---- Threads ----

  // The board, the thread id and (when it has one) its row. A chat that is
  // someone else's does not exist for this person.
  function open(req) {
    const ctx = boardContext(req.t, req.project, req.params.bid)
    const threadId = String(req.params.thread || '')
    if (!THREAD_RE.test(threadId)) throw new HttpError(404, 'unknown_thread', 'No such chat.')
    const store = chatFor(req.t)
    const row = store.thread(req.project.id, ctx.board.id, threadId)
    if (!store.visible(row, threadId, req.user.id)) throw new HttpError(404, 'unknown_thread', 'No such chat.')
    // A comment's thread needs its comment.
    if (threadKind(threadId) === 'comment') ctx.comments.get(Number(threadId.slice(8)))
    return { ctx, threadId, store, row }
  }
  // The live turn of a thread. One the database still calls open but that
  // is gone from memory was cut off by a restart: it ends here.
  function runningOf(req, { ctx, threadId, store }) {
    const live = hub.ofThread(req.t.workspaceId, req.project.id, ctx.board.id, threadId)
    if (live) return live
    const stale = store.openTurn(req.project.id, ctx.board.id, threadId)
    if (stale) chat.interrupt(req.t, stale)
    return null
  }
  // The agent a thread talks to: the one it was given, and no other. A
  // thread nobody chose an agent for gets the default. A thread whose agent
  // is offline, revoked or no longer chats stays that agent's: it is never
  // handed to another one without a person choosing it (`gone`).
  function agentOfThread(found, row) {
    if (!row?.agent_id) return { agent: defaultOf(found), gone: false }
    const agent = found.agents.find((item) => item.id === row.agent_id) || null
    return { agent, gone: !agent }
  }
  const GONE = {
    ok: false,
    code: 'agent_gone',
    reason: "This chat's agent is no longer connected to this project. Choose another agent for this chat.",
  }

  router.get(
    '/boards/:bid/threads',
    handle((req, res) => {
      const ctx = boardContext(req.t, req.project, req.params.bid)
      const query = typeof req.query.q === 'string' ? req.query.q.slice(0, QUERY_MAX) : ''
      res.json({ threads: chatFor(req.t).list(req.project.id, ctx.board.id, { userId: req.user.id, query }) })
    }),
  )

  // When a thread's agent answers, as the panel shows it. `always`: only the
  // person who connected the thread's agent may switch it on, and only while
  // that agent's machine honors it (agent connect --respond thread). Back to
  // mentions only: that person or an admin (a narrowing anyone in charge may make).
  function respondView(req, threadId, row, agent) {
    const shared = threadKind(threadId) !== 'chat'
    const stored = agent ? agentsFor(req.t).get(req.project.id, agent.id) : null
    const machine = stored ? agentsFor(req.t).machinePolicy(stored).respond : 'mention'
    const mode = shared ? effectiveRespond(threadRespond(row), machine) : 'always'
    const owner = Boolean(stored?.created_by) && stored.created_by === req.user.id
    return {
      mode,
      shared,
      stored: shared ? threadRespond(row) : null,
      machine,
      handles: agent ? agentsFor(req.t).triggerHandles(agent) : ['agent'],
      line: respondLine({ threadId, respond: threadRespond(row), machine, name: agent?.name || 'The agent' }),
      note: !shared
        ? null
        : machine !== 'thread'
          ? `${agent?.name ? `${agent.name}'s` : "The agent's"} machine answers mentions only (agent connect --respond mention), whatever this thread says.`
          : owner
            ? null
            : 'Only the person who connected this agent can make it answer every message here.',
      canSet: {
        always: shared && owner && machine === 'thread',
        mention: shared && (owner || roleAtLeast(req.role, 'admin')),
      },
    }
  }

  router.get(
    '/boards/:bid/threads/:thread',
    handle((req, res) => {
      const at = open(req)
      const { ctx, threadId, store, row } = at
      const live = runningOf(req, at)
      const found = chatAgents(req, ctx.board.id)
      const { agent, gone } = agentOfThread(found, row)
      res.json({
        id: threadId,
        // Each answer's cards, with their diffs only for the people that agent works for.
        messages: (() => {
          const sees = new Map()
          return store.messages(req.project.id, ctx.board.id, threadId).map((message) => {
            const id = message.agent?.id || null
            if (!sees.has(id)) sees.set(id, seesDiffs(req, ctx.board.id, id))
            return messageFor(message, sees.get(id))
          })
        })(),
        kind: threadKind(threadId),
        title: row?.title || null,
        archived: row?.archived === 1,
        shared: threadKind(threadId) !== 'chat',
        versions: {},
        // The thread's own agent; "default" while nobody chose one.
        profileId: row?.agent_id && found.agents.some((item) => item.id === row.agent_id) ? row.agent_id : 'default',
        profiles: profilesOf(found),
        // A thread whose agent is gone says so; it does not show another agent's name.
        agent: gone ? { ...agentInfo(null), configured: true, label: 'Agent', composer: GONE } : agentInfo(agent),
        // When its agent answers (src/agent/triggers.js): a private chat every
        // message; a shared thread an @mention or Send to agent, or every
        // message when the person who connected the agent set it so and the
        // agent's machine allows it. `canSet`: who may change it here.
        respond: respondView(req, threadId, row, agent),
        running: Boolean(live),
        // A turn to join (GET .../events): its id and who may stop it.
        turn: live
          ? {
              id: live.id,
              mine: live.startedBy === req.user.id,
              canStop: mayStop(req, live),
            }
          : null,
        ratings: {},
      })
    }),
  )

  // ---- Sending ----

  // The "@" mentions of a message: [{ kind, id }] -> [{ kind, id, label }],
  // every one on this board. Never a share link guest's comment: its text
  // would ride into the agent's prompt as a label.
  function cleanMentions(ctx, raw) {
    if (raw === undefined || raw === null) return []
    if (!Array.isArray(raw) || raw.length > MENTIONS_MAX)
      throw new HttpError(400, 'bad_mention', `Mention at most ${MENTIONS_MAX} things in a message.`)
    let comments = null
    let journeys = null
    const seen = new Set()
    const out = []
    for (const item of raw) {
      const kind = item?.kind
      let entry = null
      if (kind === 'page') {
        const page = ctx.board.pages.find((value) => value.id === item.id)
        if (page) entry = { kind, id: page.id, label: cut(page.title || page.id, 80) }
      } else if (kind === 'comment' || kind === 'element') {
        comments ||= ctx.comments.list({})
        const found = comments.find((value) => value.id === Number(item.id))
        if (found?.authorGuest) throw new HttpError(400, 'bad_mention', "A share link guest's comment is not sent to an agent.")
        if (found && (kind === 'comment' || found.anchor)) {
          const text = kind === 'element' ? found.anchor?.text || found.anchor?.selector || 'element' : commentText(found)
          entry = { kind, id: found.id, label: cut(`#${found.id} ${text}`, 80) }
        }
      } else if (kind === 'journey') {
        journeys ||= listJourneys(ctx.config, ctx.board)
        const journey = journeys.find((value) => value.id === item.id)
        if (journey) entry = { kind, id: journey.id, label: cut(journey.name || journey.id, 80) }
      } else if (kind === 'person') {
        const handleName = String(item.id || '').toLowerCase()
        if (MENTION_HANDLE_RE.test(handleName)) entry = { kind, id: handleName, label: `@${handleName}` }
      } else throw new HttpError(400, 'bad_mention', 'A mention is a page, comment, journey, element or person.')
      if (!entry) throw new HttpError(400, 'bad_mention', `That ${kind} is not on this board any more. Remove it and send again.`)
      const key = `${entry.kind}:${entry.id}`
      if (seen.has(key)) continue
      seen.add(key)
      out.push(entry)
    }
    return out
  }

  // ---- Who reads what an agent asked to change ----

  // The diff on a card is a piece of the project's code. It goes to the
  // people the agent works for now: someone in its audience whom the project
  // trusts, or whoever may answer its cards. Everyone else who can open the
  // thread reads that the agent asked to edit a file, which file, and how
  // that ended. Live and stored alike.
  function seesDiffs(req, boardId, agentId) {
    const agents = agentsFor(req.t)
    const agent = agentId ? agents.get(req.project.id, agentId) : null
    if (!agents.live(agent)) return false
    if (agents.inAudience(agent, req.user.id) && agents.trusted(req.project.id, boardId, req.user.id)) return true
    return agents.answerCheck(agent, viewerOf(req, boardId)).ok
  }
  const withoutDiff = (card) =>
    card?.kind === 'permission'
      ? { ...card, diff: null, options: [], hash: undefined, answerable: false, diffHidden: Boolean(card.diff) }
      : card
  const messageFor = (message, sees) =>
    sees || !Array.isArray(message?.cards) ? message : { ...message, cards: message.cards.map(withoutDiff) }

  // One event stream to the browser, in the shape the local board sends
  // (client/src/chat/stream.js): the turn's events from `after` on, then
  // every new one until it ends. Closing the response only stops listening.
  function follow(req, res, live, after = 0) {
    res.status(200)
    res.setHeader('Content-Type', 'text/event-stream')
    res.setHeader('X-Accel-Buffering', 'no')
    res.flushHeaders()
    let unsubscribe = () => {}
    let done = false
    let ending = false
    // What this viewer has not been sent yet. The socket's own buffer fills
    // while a replay is written or a reader is slow: the rest waits here for
    // `drain`, in order. Only a viewer that stays stuck is let go (too much
    // waiting, or no progress for too long); it comes back with the id of
    // the last event it has (`after`), and misses nothing.
    //
    // Access is decided again for every write, not once at subscribe: the
    // session must still sign this person in, they must still be a member
    // of the workspace and the project must still be there, and whether
    // they see diffs is read anew. Lost access ends the stream before the
    // next byte; a narrower view re-renders what waits in the queue.
    const queue = []
    let queued = 0
    let blocked = false
    let stuck = null
    const finish = () => {
      if (done) return
      done = true
      clearInterval(timer)
      clearTimeout(stuck)
      unsubscribe()
      queue.length = 0
      queued = 0
      res.end()
    }
    const accessNow = () => {
      if (!stillSignedIn || !stillSignedIn(req)) return null
      const role = roleIn(db, req.user.id, req.t.workspaceId)
      if (!roleAtLeast(role, 'member') || !req.projects.get(req.project.id)) return null
      // Agent stores memoize reads for one request. A stream must recheck the current policy at each write.
      return { user: req.user, t: tenant(db, req.t.workspaceId), project: req.project, role }
    }
    const canSeeDiffs = (viewer) => seesDiffs(viewer, live.boardId, live.agentId)
    const pump = () => {
      // One check per pass: everything written in it goes out at one moment.
      let access = null
      let sees
      while (queue.length && !blocked && !done) {
        access ||= accessNow()
        if (!access) return finish()
        const item = queue.shift()
        queued -= item.text.length
        if (item.sees) sees ??= canSeeDiffs(access)
        const text = item.sees && !sees ? render(item.event, false) : item.text
        if (!res.write(text)) {
          blocked = true
          stuck = setTimeout(finish, FOLLOW.stuckMs)
          stuck.unref()
          res.once('drain', () => {
            clearTimeout(stuck)
            blocked = false
            pump()
          })
        }
      }
      if (ending && !queue.length && !blocked) finish()
    }
    const send = (text, event = null, sees = false) => {
      if (done) return
      queue.push({ text, event, sees })
      queued += text.length
      if (queued > FOLLOW.queueBytes) return finish()
      pump()
    }
    // A keepalive checks access too: a quiet turn does not keep a stream
    // open for someone who lost it.
    const timer = setInterval(() => (accessNow() ? send(': keepalive\n\n') : finish()), 15_000)
    timer.unref()
    const shown = (event, sees) =>
      sees
        ? event.data
        : event.name === 'tool'
          ? withoutDiff(event.data)
          : event.name === 'done' && event.data?.message
            ? { ...event.data, message: messageFor(event.data.message, false) }
            : event.data
    const render = (event, sees) => `id: ${event.seq}\nevent: ${event.name}\ndata: ${JSON.stringify(shown(event, sees))}\n\n`
    const subscribed = hub.subscribe(live, after, (event) => {
      if (done) return
      if (event.name === 'end') {
        ending = true
        return pump()
      }
      const access = accessNow()
      if (!access) return finish()
      const hasCards =
        (event.name === 'tool' && event.data?.kind === 'permission') || (event.name === 'done' && event.data?.message?.cards?.length > 0)
      const sees = hasCards && canSeeDiffs(access)
      send(render(event, sees), event, sees)
    })
    if (!subscribed) {
      send(`event: status\ndata: ${JSON.stringify({ text: 'Too many people are watching this answer. Reload in a moment.' })}\n\n`)
      ending = true
      return pump()
    }
    unsubscribe = subscribed
    if (done) return unsubscribe() // Access ended during replay, before subscribe returned its cleanup.
    // The turn may have ended while its events were replayed.
    if (!hub.get(live.id)) {
      ending = true
      pump()
    }
    res.once('close', finish)
  }

  // ---- Fix with <agent> ----

  // The server takes the comment for the agent and opens the turn. Every
  // rule of sending a comment to an agent holds, by the same functions: the
  // vouch (a trusted member; a non-admin's run still needs an admin's
  // approval), the agent's audience, the claim with its budgets, one agent
  // at a time on a comment. On top: the agent's own machine must take edits.
  function startFix(req, at) {
    const { ctx, threadId, store } = at
    const body = req.body || {}
    if (threadKind(threadId) !== 'comment') throw new HttpError(400, 'fix_needs_comment', 'Fix with agent starts from a comment.')
    if (!policyFor) throw new HttpError(404, 'not_found', 'Not on this server.')
    const number = Number(threadId.slice(8))
    const agents = agentsFor(req.t)
    const found = chatAgents(req, ctx.board.id)
    if (body.agentId !== undefined && typeof body.agentId !== 'string') throw new HttpError(400, 'invalid_agent', 'agentId: an agent id.')
    const agent = body.agentId ? found.agents.find((item) => item.id === body.agentId) || null : agentOfThread(found, at.row).agent
    if (!agent) throw new HttpError(409, 'no_agent', 'No connected agent of this project can make a fix.')
    if (agent.edits.mode === 'none') throw new HttpError(409, 'read_only_agent', agent.edits.fix.reason || READ_ONLY_NOTE)
    if (!agent.edits.fix.ok)
      throw new HttpError(agent.chat.code === 'agent_audience' ? 403 : 409, agent.chat.code || 'agent_unavailable', agent.edits.fix.reason)
    if (runningOf(req, at)) throw new HttpError(409, 'agent_running', 'Wait for the answer in this chat, or stop it.')
    const maxTurns = agent.link.maxTurns || LINK_TURNS_MAX
    if (hub.ofAgent(req.t.workspaceId, agent.id).length >= maxTurns + LINK_LIMITS.queued)
      throw new HttpError(429, 'agent_busy', `${agent.name} is busy. Try again in a moment.`)
    const sends = rateLimiter.hit('chatSend', req.user.id, LIMITS.chatSend)
    if (!sends.ok) throw new HttpError(429, 'rate_limited', 'That is a lot of requests. Wait a moment and try again.')
    const row = agents.get(req.project.id, agent.id)
    const expect = typeof body.dispatchHash === 'string' ? body.dispatchHash : undefined
    const author = { name: req.user.display_name, handle: req.user.handle }
    // A run that still needs an admin's approval (the project's agent policy
    // asks for one for a non-admin's comment). Either the person pressing Fix
    // may give it: then Fix gives it and starts. Or they
    // may not: then the comment is really sent for approval (the vouch stays,
    // addressed to this agent, and admins see "Approve agent run" on it), and
    // the answer says so. Never a message about an approval nobody can find.
    const pending = transaction(db, () => {
      const policy = policyFor(req.t)
      const comment = ctx.comments.get(number)
      if (comment.status !== 'open' || ['queued', 'working'].includes(comment.agent_status)) return false
      if (policy.state(req.project.id, ctx.board.id, comment, { explicit: true }).dispatchable) return false
      const admin = roleAtLeast(req.role, 'admin')
      policy.vouch(req.project.id, ctx.board.id, comment, req.user.id, { role: req.role, approve: false, expect })
      let now2 = ctx.comments.get(number)
      if (!policy.state(req.project.id, ctx.board.id, now2, { explicit: true }).dispatchable && admin) {
        // An admin's Fix is also their approval of the run: the passkey again when "Approve agent run" asks for it.
        stepUpOrThrow(req, 'cards')
        policy.vouch(req.project.id, ctx.board.id, now2, req.user.id, { role: req.role, approve: true, expect })
        now2 = ctx.comments.get(number)
      }
      const approvedNow = policy.state(req.project.id, ctx.board.id, now2, { explicit: true }).dispatchable
      agents.address(req.project.id, ctx.board.id, now2, { userId: req.user.id, role: req.role }, agent.id)
      said(req)('comment_vouched', `${ctx.board.id}#${number}`, {
        project: req.project.id,
        approve: approvedNow && admin,
        agent: agent.id,
        fix: true,
      })
      return !approvedNow
    })
    if (pending) {
      chat.notify(req.t.workspaceId, req.project.id, ctx.board.id, threadId)
      throw new HttpError(
        409,
        'run_needs_approval',
        `Sent for approval. An admin has to approve this agent run first (Approve agent run, on the comment). Press Fix with ${agent.name} again after that.`,
      )
    }
    const made = transaction(db, () => {
      const policy = policyFor(req.t)
      const comment = ctx.comments.get(number)
      if (comment.status !== 'open') throw new HttpError(409, 'comment_busy', 'This comment is resolved. Reopen it to fix it.')
      if (['queued', 'working'].includes(comment.agent_status))
        throw new HttpError(409, 'comment_busy', 'This comment is already with an agent.')
      if (comment.agent_status === 'branch-ready')
        throw new HttpError(409, 'comment_busy', 'A fix for this comment is waiting on a branch. Apply or discard it first.')
      if (!policy.state(req.project.id, ctx.board.id, comment, { explicit: true }).dispatchable)
        throw new HttpError(409, 'run_needs_approval', 'An admin has to approve this agent run first (Approve agent run, on the comment).')
      if (!agents.trusted(req.project.id, ctx.board.id, req.user.id))
        throw new HttpError(403, 'untrusted_member', 'Only a trusted member may send work to an agent.')
      // For the text this person saw.
      if (expect !== undefined && expect !== dispatchHash(comment))
        throw new HttpError(409, 'comment_changed', 'This comment changed since you opened it. Read it again, then send it.')
      agents.address(req.project.id, ctx.board.id, comment, { userId: req.user.id, role: req.role }, agent.id)
      const fresh = agentsFor(req.t)
      const check = fresh.claimCheck(fresh.get(req.project.id, agent.id), req.project.id, comment, { explicit: true })
      if (!check.ok) throw new HttpError(403, check.code, check.message)
      // The claim, in the agent's name: the same budgets as a claim it makes itself.
      const claimId = policy.claim(req.project.id, ctx.board.id, comment, row.token_id, row.id)
      const taken = ctx.comments.setAgentStatus(number, 'queued', { onlyFrom: FIXABLE_FROM }, now())
      if (!taken.changed) throw new HttpError(409, 'comment_busy', 'This comment is already with an agent.')
      const { created } = store.ensure(req.project.id, ctx.board.id, threadId, { userId: req.user.id, agentId: agent.id })
      store.setAgent(req.project.id, ctx.board.id, threadId, agent.id)
      if (created)
        said(req)('chat_thread_created', `${ctx.board.id}/${threadId}`, { project: req.project.id, agent: agent.id, agentName: agent.name })
      const message = store.append(req.project.id, ctx.board.id, threadId, {
        role: 'user',
        userId: req.user.id,
        body: { text: `Fix comment #${number} with ${agent.name}.`, sent: { comment: number }, fix: true, author },
      })
      const turn = store.createTurn({
        projectId: req.project.id,
        boardId: ctx.board.id,
        threadId,
        agentId: agent.id,
        kind: 'fix',
        userId: req.user.id,
        userMessageId: message.id,
        commentNumber: number,
        claimId,
      })
      said(req)('agent_turn_started', turn.id, {
        project: req.project.id,
        agent: agent.id,
        agentName: agent.name,
        board: ctx.board.id,
        thread: threadId,
        kind: 'fix',
      })
      return { message, turn }
    })
    const choices = cleanChoices(body.options || body.choices)
    const permissionMode = cleanPermissionMode(body.permissionMode)
    const live = hub.open({
      id: made.turn.id,
      workspaceId: req.t.workspaceId,
      projectId: req.project.id,
      boardId: ctx.board.id,
      threadId,
      agentId: agent.id,
      kind: 'fix',
      startedBy: req.user.id,
      ...(Object.keys(choices).length ? { choices } : {}),
      ...(permissionMode ? { permissionMode } : {}),
      seed: [
        { name: 'user', data: { message: made.message } },
        { name: 'status', data: { text: `Waiting for ${agent.name}` } },
      ],
    })
    if (!links.send(req.t.workspaceId, agent.id, 'work', { turn: made.turn.id }))
      chat.interrupt(req.t, made.turn, {
        message: `${row.name} went offline before it could start. Try again when it is back.`,
        agentName: row.name,
      })
    chat.notify(req.t.workspaceId, req.project.id, ctx.board.id, threadId)
    return live
  }

  // "Push this fix", asked again: a fix whose edits went without asking is
  // held on the agent's machine until someone has looked at its whole diff.
  // This only asks the machine to show that card again (it has the fix; the
  // server has no repository). Whoever may ask for a fix may ask; the card
  // is then answered by someone who may answer cards, as any other.
  function startPush(req, at) {
    const { ctx, threadId, store } = at
    if (threadKind(threadId) !== 'comment') throw new HttpError(400, 'fix_needs_comment', 'A fix belongs to a comment.')
    const number = Number(threadId.slice(8))
    const found = chatAgents(req, ctx.board.id)
    const { agent, gone } = agentOfThread(found, at.row)
    if (gone || !agent) throw new HttpError(409, 'no_agent', "This comment's agent is not connected.")
    if (agent.edits.mode === 'none' || !agent.edits.fix.ok)
      throw new HttpError(409, agent.chat.code || 'read_only_agent', agent.edits.fix.reason || READ_ONLY_NOTE)
    if (runningOf(req, at)) throw new HttpError(409, 'agent_running', 'Wait for the answer in this chat, or stop it.')
    const maxTurns = agent.link.maxTurns || LINK_TURNS_MAX
    if (hub.ofAgent(req.t.workspaceId, agent.id).length >= maxTurns + LINK_LIMITS.queued)
      throw new HttpError(429, 'agent_busy', `${agent.name} is busy. Try again in a moment.`)
    const sends = rateLimiter.hit('chatSend', req.user.id, LIMITS.chatSend)
    if (!sends.ok) throw new HttpError(429, 'rate_limited', 'That is a lot of requests. Wait a moment and try again.')
    const author = { name: req.user.display_name, handle: req.user.handle }
    // The fix whose card was clicked (its summary's commit): the agent offers that one only.
    const commit = typeof req.body?.commit === 'string' && COMMIT_RE.test(req.body.commit) ? req.body.commit : null
    const made = transaction(db, () => {
      const comment = ctx.comments.get(number)
      if (comment.author_share_id || comment.import_author_kind === 'guest')
        throw new HttpError(403, 'guest_comment', 'A share link guest wrote this comment.')
      const body = {
        text: `Push the fix of comment #${number}.`,
        sent: { comment: number },
        push: true,
        ...(commit ? { commit } : {}),
        author,
      }
      const message = appendTurnRequest(req, at, agent, body)
      const turn = store.createTurn({
        projectId: req.project.id,
        boardId: ctx.board.id,
        threadId,
        agentId: agent.id,
        kind: 'push',
        userId: req.user.id,
        userMessageId: message.id,
        commentNumber: number,
      })
      said(req)('agent_turn_started', turn.id, {
        project: req.project.id,
        agent: agent.id,
        agentName: agent.name,
        board: ctx.board.id,
        thread: threadId,
        kind: 'push',
      })
      return { message, turn }
    })
    const live = hub.open({
      id: made.turn.id,
      workspaceId: req.t.workspaceId,
      projectId: req.project.id,
      boardId: ctx.board.id,
      threadId,
      agentId: agent.id,
      kind: 'push',
      startedBy: req.user.id,
      seed: [
        { name: 'user', data: { message: made.message } },
        { name: 'status', data: { text: `Waiting for ${agent.name}` } },
      ],
    })
    if (!links.send(req.t.workspaceId, agent.id, 'work', { turn: made.turn.id }))
      chat.interrupt(req.t, made.turn, { message: `${agent.name} went offline. Try again when it is back.`, agentName: agent.name })
    chat.notify(req.t.workspaceId, req.project.id, ctx.board.id, threadId)
    return live
  }

  function appendTurnRequest(req, { ctx, threadId, store }, agent, body) {
    const policy = agentPolicy(req.t, req.project.id, ctx.board.id)
    if (store.turnsToday(req.project.id) >= policy.dailyTurns)
      throw new HttpError(429, 'turn_budget', "This project has used today's agent turns (this project's guardrails set the number).")
    const agentRow = agentsFor(req.t).get(req.project.id, agent.id) || { project_id: req.project.id, settings: '{}' }
    if (store.turnsToday(req.project.id, agent.id) >= effectiveAgentSettings(req.t, agentRow, ctx.board.id).dailyTurns)
      throw new HttpError(429, 'turn_budget', `${agent.name} has reached its daily chat turn limit.`)
    checkStorageQuota(req.t, Buffer.byteLength(JSON.stringify(body)), quotaOf(req))
    const { row: thread, created } = store.ensure(req.project.id, ctx.board.id, threadId, { userId: req.user.id, agentId: agent.id })
    if (thread.agent_id !== agent.id) store.setAgent(req.project.id, ctx.board.id, threadId, agent.id)
    if (created)
      said(req)('chat_thread_created', `${ctx.board.id}/${CHAT_RE.test(threadId) ? 'chat' : threadId}`, {
        project: req.project.id,
        agent: agent.id,
        agentName: agent.name,
      })
    return store.append(req.project.id, ctx.board.id, threadId, { role: 'user', userId: req.user.id, body })
  }

  // A message in a shared thread that is not for its agent (no @mention, no
  // Send to agent, the thread not set to answer every message): stored and
  // shown to everyone in the thread, and nothing else. No turn, no agent
  // budget, and the agent does not have to be online: people can talk.
  // Answers like a turn that ended at once: `user`, then `posted` with why.
  function postOnly(
    req,
    res,
    { ctx, threadId, store, row },
    { text, mentions, files, attachments = [], attachmentData = null, author },
    decision,
    agent,
  ) {
    const sends = rateLimiter.hit('chatSend', req.user.id, LIMITS.chatSend)
    if (!sends.ok) {
      res.setHeader('Retry-After', String(sends.retryAfter))
      throw new HttpError(429, 'rate_limited', 'That is a lot of messages. Wait a moment and try again.')
    }
    // `posted`: why it started no turn. The agent's machine reads it as a
    // message that did not ask (acp.js promptBlocks).
    const body = {
      text,
      ...(mentions.length ? { mentions } : {}),
      ...(files.length ? { files } : {}),
      ...(attachments.length ? { attachments, _attachmentData: attachmentData } : {}),
      author,
      posted: decision.reason,
    }
    const message = transaction(db, () => {
      checkStorageQuota(req.t, Buffer.byteLength(JSON.stringify(body)), quotaOf(req))
      const { created } = store.ensure(req.project.id, ctx.board.id, threadId, {
        userId: req.user.id,
        agentId: row?.agent_id || agent?.id || null,
      })
      if (created) said(req)('chat_thread_created', `${ctx.board.id}/${threadId}`, { project: req.project.id })
      return store.append(req.project.id, ctx.board.id, threadId, { role: 'user', userId: req.user.id, body })
    })
    chat.notify(req.t.workspaceId, req.project.id, ctx.board.id, threadId)
    res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' })
    res.write(`event: user\ndata: ${JSON.stringify({ message })}\n\n`)
    res.write(
      `event: posted\ndata: ${JSON.stringify({
        reason: decision.reason,
        line: decision.line || respondLine({ threadId, respond: threadRespond(row), name: agent?.name || 'The agent' }),
      })}\n\n`,
    )
    res.end()
  }

  const ATTACHMENT_EXT = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif' }
  const ATTACHMENTS_TOTAL_MAX = 5 * 1024 * 1024

  router.get(
    '/boards/:bid/files/:file',
    handle((req, res) => {
      const ctx = boardContext(req.t, req.project, req.params.bid)
      const store = chatFor(req.t)
      const found = store.findAttachment(req.project.id, ctx.board.id, req.params.file, req.user.id)
      if (!found) throw new HttpError(404, 'not_found', 'Image not found.')
      res.setHeader('Content-Type', found.mediaType)
      res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox")
      res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
      res.setHeader('X-Content-Type-Options', 'nosniff')
      res.setHeader('Cache-Control', 'private, max-age=3600')
      res.end(found.buffer)
    }),
  )

  router.post('/boards/:bid/threads/:thread/messages', express.json({ limit: '10mb' }), async (req, res) => {
    let live
    try {
      const at = open(req)
      const { ctx, threadId, store } = at
      const body = req.body || {}
      if (body.fix || body.push) {
        live = body.fix ? startFix(req, at) : startPush(req, at)
        return follow(req, res, live, 0)
      }
      if (body.editOf || body.regenerate)
        throw new HttpError(
          400,
          'not_supported',
          'Editing a sent message and asking again are not on hosted boards yet. Send a new message.',
        )
      const mentions = cleanMentions(ctx, body.mentions)
      let files
      try {
        files = validateFiles(body.files)
      } catch (error) {
        throw new HttpError(error.status || 400, error.code || 'bad_file', error.message)
      }
      let validated
      try {
        validated = validateUserMessage(ctx.board, body, { extras: mentions.length + files.length })
      } catch (error) {
        throw new HttpError(error.status || 400, error.code || 'bad_attachment', error.message)
      }
      const { text } = validated
      let cleanedAttachments = validated.attachments
      if (validated.attachments.length) {
        try {
          const cleaned = await cleanImages(cleaner, validated.attachments)
          cleanedAttachments = cleaned.map((item, i) => ({
            ...item,
            ...(validated.attachments[i].source ? { source: validated.attachments[i].source } : {}),
          }))
        } catch (error) {
          throw new HttpError(error.statusCode || error.status || 400, error.code || 'bad_attachment', error.message)
        }
        // Re-check session and board/thread existence after awaiting async image cleaning.
        if (stillSignedIn && !stillSignedIn(req)) throw new HttpError(401, 'signed_out', 'Sign in first.')
        open(req)
      }
      const totalAttachBytes = cleanedAttachments.reduce((sum, item) => sum + item.buffer.length, 0)
      if (totalAttachBytes > ATTACHMENTS_TOTAL_MAX)
        throw new HttpError(413, 'attachment_too_big', 'Attached images together are at most 5 MB.')
      const attachmentData = {}
      const attachments = cleanedAttachments.map(({ name, mediaType, buffer, source }) => {
        const ext = ATTACHMENT_EXT[mediaType] || 'png'
        const id = randomBytes(12).toString('hex')
        const file = `${id}.${ext}`
        attachmentData[file] = buffer.toString('base64')
        return { id, name, mediaType, file, bytes: buffer.length, ...(source ? { source } : {}) }
      })
      const choices = cleanChoices(body.options || body.choices)
      const permissionMode = cleanPermissionMode(body.permissionMode)

      // Which agent, and whether this message is for it at all.
      const agents = agentsFor(req.t)
      const found = chatAgents(req, ctx.board.id)
      let { agent, gone } = agentOfThread(found, at.row)
      const author = { name: req.user.display_name, handle: req.user.handle }
      const explicit = body.ask === true
      let named = agent || (at.row?.agent_id ? agents.get(req.project.id, at.row.agent_id) : null)
      let decision = shouldRespond({
        threadId,
        message: { text, mentions },
        // A member's handle is a person mention, never this agent's trigger.
        handles: agents.triggerHandles(named),
        respond: threadRespond(at.row),
        explicit,
        machine: named ? agents.machinePolicy(agents.get(req.project.id, named.id) || named).respond : 'mention',
      })
      // Multi-agent @mention routing in shared threads: when a board has
      // several connected agents and a member @mentions one of the other
      // agents by its own handle (never generic "@agent"), route the turn
      // directly to that agent without making them flip the header picker.
      if (!decision.ok && decision.reason === 'not_addressed' && !isPrivateThread(threadId) && !explicit) {
        const mentioned = (found.agents || []).filter((candidate) => {
          if (named && candidate.id === named.id) return false
          const specific = agents.triggerHandles(candidate).filter((h) => h !== 'agent')
          return specific.length > 0 && mentionsAgent({ text, mentions }, specific)
        })
        if (mentioned.length === 1) {
          agent = mentioned[0]
          named = mentioned[0]
          gone = false
          decision = shouldRespond({
            threadId,
            message: { text, mentions },
            handles: agents.triggerHandles(named),
            respond: 'mention',
            explicit: false,
            machine: agents.machinePolicy(agents.get(req.project.id, named.id) || named).respond,
          })
        }
      }
      // People talking in a shared thread: the message is kept and shown,
      // and no agent turn starts (src/agent/triggers.js). The agent reads it
      // with the next message that is for it, when its author is in its audience.
      if (!decision.ok) return postOnly(req, res, at, { text, mentions, files, attachments, attachmentData, author }, decision, named)
      // A message in a shared thread that would wake the agent by its words
      // alone (an @mention, or a thread that answers every message) but
      // cannot start a turn now is still kept for the people there, with the
      // reason; nothing is lost. Send to agent and private chats are refused
      // as before, so the panel can say why or queue it.
      const implicit = !isPrivateThread(threadId) && ['mention', 'always'].includes(decision.reason)
      const keep = (reason, line) =>
        postOnly(req, res, at, { text, mentions, files, attachments, attachmentData, author }, { ok: false, reason, line }, named)
      const label = named?.name || 'The agent'
      if (gone) {
        if (implicit) return keep(GONE.code, `${GONE.reason} Your message is kept here.`)
        throw new HttpError(409, GONE.code, GONE.reason)
      }
      if (!agent) {
        if (implicit) return keep('no_agent', 'No agent that chats is connected to this project. Your message is kept here.')
        throw new HttpError(409, 'no_agent', 'No agent that chats is connected to this project.')
      }
      if (attachments.length && !agent.link?.vision && !agent.link?.capabilities?.images)
        throw new HttpError(400, 'no_images', 'This agent does not take images. Describe what you see, or mention the page with @.')
      if (!agent.chat.ok) {
        // Someone outside the agent's audience talking in a thread that
        // answers every message: people talking. An @mention by them is
        // still refused, so they learn they cannot use this agent.
        if (implicit && (agent.chat.code !== 'agent_audience' || decision.reason === 'always'))
          return keep(
            agent.chat.code || 'agent_unavailable',
            agent.chat.code === 'agent_offline'
              ? `${label} is offline. Your message is kept here; @mention it again when it is back.`
              : `${agent.chat.reason} Your message is kept here.`,
          )
        throw new HttpError(agent.chat.code === 'agent_audience' ? 403 : 409, agent.chat.code || 'agent_unavailable', agent.chat.reason)
      }
      const row = agents.get(req.project.id, agent.id)

      // One answer at a time in a thread; an agent takes only so many.
      if (runningOf(req, at)) {
        if (implicit)
          return keep('agent_running', `${label} is answering another message here. Yours is kept; @mention it again when it is done.`)
        throw new HttpError(409, 'agent_running', 'Wait for the answer in this chat, or stop it.')
      }
      const maxTurns = agent.link.maxTurns || LINK_TURNS_MAX
      if (hub.ofAgent(req.t.workspaceId, agent.id).length >= maxTurns + LINK_LIMITS.queued)
        throw new HttpError(429, 'agent_busy', `${agent.name} is busy with other chats. Try again in a moment.`)
      const sends = rateLimiter.hit('chatSend', req.user.id, LIMITS.chatSend)
      if (!sends.ok) {
        res.setHeader('Retry-After', String(sends.retryAfter))
        throw new HttpError(429, 'rate_limited', 'That is a lot of messages. Wait a moment and try again.')
      }
      // What started the turn ("private", "mention", "action", "always"):
      // the agent's machine checks the same rule again (agent-link.js).
      const stored = {
        text,
        ...(mentions.length ? { mentions } : {}),
        ...(files.length ? { files } : {}),
        ...(attachments.length ? { attachments, _attachmentData: attachmentData } : {}),
        author,
        ...(explicit ? { ask: true } : {}),
        trigger: decision.reason,
      }
      const made = transaction(db, () => {
        const message = appendTurnRequest(req, at, agent, stored)
        const turn = store.createTurn({
          projectId: req.project.id,
          boardId: ctx.board.id,
          threadId,
          agentId: agent.id,
          userId: req.user.id,
          userMessageId: message.id,
          commentNumber: threadKind(threadId) === 'comment' ? Number(threadId.slice(8)) : null,
        })
        // Who asked which agent, where. Never what.
        said(req)('agent_turn_started', turn.id, {
          project: req.project.id,
          agent: agent.id,
          agentName: agent.name,
          board: ctx.board.id,
          thread: CHAT_RE.test(threadId) ? 'chat' : threadId,
          kind: 'chat',
        })
        return { message, turn }
      })
      live = hub.open({
        id: made.turn.id,
        workspaceId: req.t.workspaceId,
        projectId: req.project.id,
        boardId: ctx.board.id,
        threadId,
        agentId: agent.id,
        startedBy: req.user.id,
        ...(Object.keys(choices).length ? { choices } : {}),
        ...(permissionMode ? { permissionMode } : {}),
        seed: [
          { name: 'user', data: { message: made.message } },
          { name: 'status', data: { text: `Waiting for ${agent.name}` } },
        ],
      })
      // Its machine went away between the check and now: say so at once.
      if (!links.send(req.t.workspaceId, agent.id, 'work', { turn: made.turn.id }))
        chat.interrupt(req.t, made.turn, {
          message: `${row.name} went offline before it could answer. Ask again when it is back.`,
          agentName: row.name,
        })
      chat.notify(req.t.workspaceId, req.project.id, ctx.board.id, threadId)
    } catch (error) {
      if (error?.statusCode && error?.code) return fail(res, error.statusCode, error.code, error.message, error.extra)
      return fail(res, 500, 'server_error', 'Something went wrong on the server.')
    }
    follow(req, res, live, 0)
  })

  // A running turn, for a second viewer or a reloaded tab: what happened so
  // far (from `after`), then what happens. 204 when nothing is running.
  router.get('/boards/:bid/threads/:thread/events', (req, res) => {
    let live
    try {
      live = runningOf(req, open(req))
    } catch (error) {
      if (error?.statusCode && error?.code) return fail(res, error.statusCode, error.code, error.message, error.extra)
      return fail(res, 500, 'server_error', 'Something went wrong on the server.')
    }
    // Event numbers start over with each turn. A reconnect for a finished
    // turn never applies its cursor to the next turn in the same thread.
    if (!live || (req.query.turn !== undefined && req.query.turn !== live.id)) return res.status(204).end()
    // Where this viewer is: the id of the last event it has (never 0 again after a dropped stream).
    const after = Number(req.query.after ?? req.headers['last-event-id'])
    follow(req, res, live, Number.isSafeInteger(after) && after > 0 ? after : 0)
  })

  // ---- Stop ----

  function mayStop(req, live) {
    if (live.startedBy && live.startedBy === req.user.id) return true
    if (roleAtLeast(req.role, 'admin')) return true
    const agent = agentsFor(req.t).get(req.project.id, live.agentId)
    return Boolean(agent?.created_by) && agent.created_by === req.user.id
  }
  router.post(
    '/boards/:bid/threads/:thread/stop',
    handle((req, res) => {
      const at = open(req)
      const live = runningOf(req, at)
      if (!live) return res.json({ ok: true, running: false })
      if (!mayStop(req, live))
        throw new HttpError(403, 'forbidden', 'Only the person who asked, the person who connected the agent, or an admin stops an answer.')
      const row = stopTurn(req, at, live)
      res.json({ ok: true, running: Boolean(hub.get(live.id)), turn: row?.id || live.id })
    }),
  )
  // Stop a running turn (the Stop button, a cancelled batch): -> its row.
  function stopTurn(req, at, live) {
    const row = at.store.turn(live.id)
    const agent = agentsFor(req.t).get(req.project.id, live.agentId)
    if (live.cancel) return row
    live.cancel = true
    said(req)('agent_turn_stopped', live.id, {
      project: req.project.id,
      agent: live.agentId,
      agentName: agent?.name || null,
      board: at.ctx.board.id,
      thread: CHAT_RE.test(at.threadId) ? 'chat' : at.threadId,
    })
    live.cancelAt = now().getTime()
    hub.push(live, 'status', { text: 'Stopping' })
    // Stop cancels what waits for an answer: no card of a stopped turn is answered.
    if (row) transaction(db, () => chat.cancelCards(req.t, row, live))
    // With no machine to hear it, the turn ends here. A machine that
    // does not let go in time is not waited for either (the sweep in
    // agent-link.js ends it as stopped).
    if (!links.send(req.t.workspaceId, live.agentId, 'cancel', { turn: live.id }) && row)
      chat.interrupt(req.t, row, { state: 'stopped', agentName: agent?.name || null })
    return row
  }

  // Stops every running turn of a workspace whose asker `shouldStop(userId, live)` names (C-5: a member removed,
  // demoted out of agent trust, or team mode off on the solo engine): the same stop as the Stop button, with no
  // request. -> how many were stopped.
  function stopTurnsOf(workspaceId, shouldStop) {
    const t = tenant(db, workspaceId)
    let stopped = 0
    for (const live of hub.list()) {
      if (live.workspaceId !== workspaceId || live.cancel || !shouldStop(live.startedBy ?? null, live)) continue
      const row = chatFor(t).turn(live.id)
      const agent = agentsFor(t).get(live.projectId, live.agentId)
      live.cancel = true
      live.cancelAt = now().getTime()
      hub.push(live, 'status', { text: 'Stopping' })
      if (row) transaction(db, () => chat.cancelCards(t, row, live))
      if (!links.send(workspaceId, live.agentId, 'cancel', { turn: live.id }) && row)
        chat.interrupt(t, row, { state: 'stopped', agentName: agent?.name || null })
      stopped += 1
    }
    return stopped
  }

  // ---- A thread's agent, name and removal ----

  router.post(
    '/boards/:bid/threads/:thread/profile',
    handle((req, res) => {
      const at = open(req)
      const { ctx, threadId, store } = at
      const wanted = req.body?.profileId
      if (typeof wanted !== 'string') throw new HttpError(400, 'invalid_agent', 'profileId: an agent of this project.')
      if (runningOf(req, at)) throw new HttpError(409, 'agent_running', 'Wait for the answer or stop it to switch.')
      const found = chatAgents(req, ctx.board.id)
      const agent = wanted === 'default' ? defaultOf(found) : found.agents.find((item) => item.id === wanted)
      if (!agent) throw new HttpError(404, 'unknown_agent', 'No such agent that chats in this project.')
      // Only an agent this person may use: nobody points a shared thread at
      // an agent they could not ask themselves.
      if (!agent.chat.ok && agent.chat.code !== 'agent_offline')
        throw new HttpError(403, agent.chat.code || 'agent_audience', agent.chat.reason)
      transaction(db, () => {
        const { row: before, created } = store.ensure(req.project.id, ctx.board.id, threadId, { userId: req.user.id, agentId: agent.id })
        const from = before.agent_id && before.agent_id !== agent.id ? before.agent_id : null
        store.setAgent(req.project.id, ctx.board.id, threadId, agent.id)
        // A chat with messages changes hands in the open: a line in the
        // thread says who switched it, from which agent to which. (It
        // belongs to no agent, so it is never sent to one.)
        if (from && store.messages(req.project.id, ctx.board.id, threadId).length) {
          const old = agentsFor(req.t).get(req.project.id, from)
          store.append(req.project.id, ctx.board.id, threadId, {
            role: 'assistant',
            body: {
              text: '',
              status: 'done',
              switched: { from: old?.name || null, to: agent.name, by: req.user.display_name },
              cards: [
                {
                  id: 'note-switch',
                  kind: 'note',
                  name: 'note',
                  label: `${req.user.display_name} switched this chat ${old?.name ? `from ${old.name} ` : ''}to ${agent.name}. ${agent.name} gets the messages of people it takes work from, and none of ${old?.name || 'the other agent'}'s answers.`,
                },
              ],
              agent: { id: agent.id, name: agent.name },
            },
          })
          said(req)('chat_thread_agent_changed', `${ctx.board.id}/${CHAT_RE.test(threadId) ? 'chat' : threadId}`, {
            project: req.project.id,
            from,
            to: agent.id,
          })
        }
        if (created)
          said(req)('chat_thread_created', `${ctx.board.id}/${CHAT_RE.test(threadId) ? 'chat' : threadId}`, {
            project: req.project.id,
            agent: agent.id,
            agentName: agent.name,
          })
      })
      res.json({ ok: true, profileId: agent.id })
    }),
  )

  router.patch(
    '/boards/:bid/threads/:thread',
    handle((req, res) => {
      const { ctx, threadId, store, row } = open(req)
      const { title, archived, respond } = req.body || {}
      if (respond !== undefined) {
        if (title !== undefined || archived !== undefined)
          throw new HttpError(400, 'invalid_change', 'Change when the agent answers on its own, apart from the title.')
        // When the agent answers (respondView above): checked against who
        // asks now, the thread's agent now, and what its machine allows now.
        if (!RESPOND_MODES.includes(respond)) throw new HttpError(400, 'invalid_respond', 'respond: "mention" or "always".')
        if (threadKind(threadId) === 'chat')
          throw new HttpError(400, 'private_chat', 'A private chat answers every message already. This is for shared threads.')
        const found = chatAgents(req, ctx.board.id)
        const { agent } = agentOfThread(found, row)
        const allowed = respondView(req, threadId, row, agent).canSet
        if (respond === 'always' && !allowed.always)
          throw new HttpError(
            403,
            'respond_owner',
            agent && agentsFor(req.t).machinePolicy(agentsFor(req.t).get(req.project.id, agent.id)).respond !== 'thread'
              ? `${agent.name}'s machine answers mentions only (shapewall agent connect --respond mention). Change it there first.`
              : 'Only the person who connected this agent can make it answer every message here.',
          )
        if (respond === 'mention' && !allowed.mention)
          throw new HttpError(403, 'respond_owner', 'The person who connected this agent, or an admin, sets when it answers here.')
        const next = transaction(db, () => {
          store.ensure(req.project.id, ctx.board.id, threadId, { userId: req.user.id, agentId: agent?.id || null })
          if (agent && row && row.agent_id !== agent.id) store.setAgent(req.project.id, ctx.board.id, threadId, agent.id)
          const changed = store.setRespond(req.project.id, ctx.board.id, threadId, respond)
          said(req)('chat_thread_respond', `${ctx.board.id}/${threadId}`, { project: req.project.id, respond, agent: agent?.id || null })
          return changed
        })
        chat.notify(req.t.workspaceId, req.project.id, ctx.board.id, threadId)
        return res.json({ thread: { id: threadId, respond: respondView(req, threadId, next, agent) } })
      }
      if (!row) throw new HttpError(404, 'unknown_thread', 'No such chat.')
      if (title !== undefined && typeof title !== 'string') throw new HttpError(400, 'invalid_title', 'title: text.')
      if (archived !== undefined && typeof archived !== 'boolean') throw new HttpError(400, 'invalid_archived', 'archived: true or false.')
      const next = transaction(db, () => store.change(req.project.id, ctx.board.id, threadId, { title, archived }))
      res.json({ thread: { id: threadId, title: next.title || null, archived: next.archived === 1 } })
    }),
  )

  // Deleting: a chat by the person whose it is; a shared thread (the
  // board's, a comment's) by an admin, since every member reads it.
  router.delete(
    '/boards/:bid/threads/:thread',
    handle((req, res) => {
      const at = open(req)
      const { ctx, threadId, store, row } = at
      if (!row) return res.json({ ok: true })
      if (threadKind(threadId) !== 'chat' && !roleAtLeast(req.role, 'admin'))
        throw new HttpError(403, 'forbidden', 'Everyone in the workspace reads this chat, so only an admin clears it.')
      if (runningOf(req, at)) throw new HttpError(409, 'agent_running', 'Stop the answer first.')
      transaction(db, () => {
        store.remove(req.project.id, ctx.board.id, threadId)
        said(req)('chat_thread_deleted', `${ctx.board.id}/${CHAT_RE.test(threadId) ? 'chat' : threadId}`, { project: req.project.id })
      })
      res.json({ ok: true })
    }),
  )

  // ---- Permission cards ----

  // A person answers a card: { optionId: "allow" | "deny" (or null), hash }.
  // Every check is made here, on the server's own record of the card, in the
  // transaction that writes the answer: the card is this thread's running
  // turn's, it still waits and has not expired, the hash is the one of the
  // card as it was shown, and this person may answer this agent's cards.
  // Allow asks for the passkey again when the workspace switched that on
  // ("Agent edits and pushes"); Deny never does (it only ever stops something). Then the machine hears it, and checks again.
  router.post(
    '/boards/:bid/threads/:thread/permissions/:permission',
    handle((req, res) => {
      const at = open(req)
      const live = runningOf(req, at)
      const id = String(req.params.permission || '')
      const optionId = req.body?.optionId ?? null
      if (![null, 'allow', 'deny'].includes(optionId)) throw new HttpError(400, 'invalid_answer', 'optionId: "allow" or "deny".')
      const allow = optionId === 'allow'
      const hash = req.body?.hash
      if (!CARD_ID_RE.test(id) || !live) throw new HttpError(409, 'no_permission', 'This request is no longer waiting for an answer.')
      const perms = chat.permsFor(req.t)
      const agents = agentsFor(req.t)
      const row = at.store.turn(live.id)
      const outcome = transaction(db, () => {
        const card = perms.get(live.id, id)
        // Another turn's card, another agent's, a made-up id: all the same.
        if (!card || card.board_id !== at.ctx.board.id || card.thread_id !== at.threadId || card.agent_id !== live.agentId)
          throw new HttpError(409, 'no_permission', 'This request is no longer waiting for an answer.')
        const agent = agents.get(req.project.id, card.agent_id)
        const check = agent ? agents.answerCheck(agent, viewerOf(req, at.ctx.board.id)) : { ok: false, reason: null }
        if (!check.ok) throw new HttpError(403, 'forbidden', check.reason || "You may not answer this agent's requests.")
        if (live.cancel || card.state !== 'pending' || card.expires_at <= now().toISOString())
          throw new HttpError(409, 'no_permission', 'This request is no longer waiting for an answer.')
        if (typeof hash !== 'string' || !CARD_HASH_RE.test(hash) || hash !== card.card_hash)
          throw new HttpError(409, 'permission_changed', 'This is not the request you were shown. Reload and read it again.')
        if (allow) {
          stepUpOrThrow(req, 'cards')
          if ((card.kind === 'command' || card.kind === 'execute') && narrowingForAgent(req.t, agent, card.board_id).shell === false) {
            throw new HttpError(
              403,
              'shell_disabled',
              "Commands and the shell were switched off for this agent or project. Deny this request, or allow shell commands in this project's guardrails.",
            )
          }
        }
        if (!perms.answer(live.id, id, { state: allow ? 'approved' : 'denied', userId: req.user.id }))
          throw new HttpError(409, 'no_permission', 'This request is no longer waiting for an answer.')
        const shown = perms.cardOf(card)
        said(req)(allow ? 'agent_permission_approved' : 'agent_permission_denied', live.id, {
          project: req.project.id,
          agent: card.agent_id,
          agentName: agent.name,
          board: card.board_id,
          thread: card.thread_id,
          card: card.id,
          kind: card.kind,
          cardHash: card.card_hash,
          // The file; a command only as its hash. Never the diff.
          ...(card.kind === 'edit'
            ? { path: shown.detail }
            : card.kind === 'push'
              ? { branch: shown.detail }
              : { commandHash: cardSubjectHash(shown) }),
        })
        return { card: perms.get(live.id, id), owner: check.owner }
      })
      // Everyone watching sees it at once; then the machine hears it.
      hub.push(live, 'tool', permissionView(outcome.card, { name: chat.nameOf(req.t) }))
      links.send(req.t.workspaceId, live.agentId, 'answer', {
        turn: live.id,
        card: id,
        decision: allow ? 'allow' : 'deny',
        hash: outcome.card.card_hash,
        // Who answered: a machine set to "owner" takes an allow only from the handle it pinned.
        by: { owner: outcome.owner === true, handle: typeof req.user.handle === 'string' ? req.user.handle : null },
      })
      if (row) chat.notify(req.t.workspaceId, req.project.id, at.ctx.board.id, at.threadId)
      res.json({ ok: true, state: allow ? 'approved' : 'denied' })
    }),
  )

  // The cards of this board that wait for this person (for the strip above
  // the board, so an admin sees them with the panel closed). Never a card
  // of someone's private chat, and never one this person may not answer.
  router.get(
    '/boards/:bid/permissions',
    handle((req, res) => {
      const ctx = boardContext(req.t, req.project, req.params.bid)
      const agents = agentsFor(req.t)
      const name = chat.nameOf(req.t)
      const waiting = chat
        .permsFor(req.t)
        .pendingOfBoard(req.project.id, ctx.board.id)
        .filter((card) => hub.get(card.turn_id) && !CHAT_RE.test(card.thread_id))
        .filter((card) => {
          const agent = agents.get(req.project.id, card.agent_id)
          return Boolean(agent) && agents.answerCheck(agent, viewerOf(req, ctx.board.id)).ok
        })
        .map((card) => ({
          ...permissionView(card, { name }),
          thread: card.thread_id,
          agent: { id: card.agent_id, name: agents.get(req.project.id, card.agent_id)?.name || 'Agent' },
        }))
      res.json({ permissions: waiting })
    }),
  )
  // ---- Batch fixes (the solo engine only, G14a) ----
  //
  // "Fix these N comments" in one go, as on a local board (src/agent/
  // batch-fixes.js): one ordinary Fix with <agent> after the other, each its
  // own fix turn through startFix above. So each turn's trust block is that
  // comment's own (agent-link.js turnAuthorship: its author, its replies),
  // each edit is a card answered as any other, and each fix ends on its own
  // branch. A batch never widens a turn: a comment someone else wrote (an
  // imported comment, one made with a token) runs at the tier its author
  // gives it, whoever pressed the button, and only its own turn does.
  //
  // Off on every server until batchFixes.enable(gate), which only
  // src/hosted/solo/batch.js calls: on a team server these routes do not
  // exist (the 404 below). `gate`: { owner(req): the solo owner in a local
  // session on this machine, settings(): batchFixSettings of the project,
  // refresh(userId, sessionKey): { user, session } as stored now, or null }.
  //
  //   GET    agent/boards/:bid/batch          { settings, batch }
  //   POST   agent/boards/:bid/batch          { commentIds }  -> { batch }
  //   POST   agent/boards/:bid/batch/cancel   -> { batch }
  //   DELETE agent/boards/:bid/batch          -> { batch: null }
  //
  // The batch keeps the owner's ids and session key, not the request: before
  // each fix the session must still be there and local, and the person still
  // the solo owner (gate.owner again), or the batch stops. The card a fix
  // waits on carries its hash, and is answered on the thread's permissions
  // route like any other (answerCheck, the hash, once).
  let batchGate = null
  const batchKey = (workspaceId, projectId, boardId) => [workspaceId, projectId, boardId].join('\n')
  const batchQueue = createBatchQueue({ log: () => {} })
  const batchView = (view, boardId) => (view ? { ...view, boardId } : null)
  const BATCH_BUSY = new Set(['agent_running', 'agent_busy', 'rate_limited'])
  const BATCH_SKIP = new Set(['comment_busy', 'comment_changed', 'unknown_thread', 'unknown_comment'])
  const OWNER_ONLY = 'Batch fixes are for the owner of this engine, on this machine.'
  const AGENT_GONE = 'The agent disconnected, so the batch stopped.'
  // Is an agent that can fix still connected to the board this fix ran on?
  const agentStillThere = ({ req, at }) => {
    try {
      const agent = defaultOf(chatAgents(req, at.ctx.board.id))
      return Boolean(agent && agent.edits.mode !== 'none' && agent.edits.fix.ok)
    } catch {
      return false
    }
  }
  const batchOwnerOnly = (req) => {
    if (!batchGate) throw new HttpError(404, 'not_found', 'Not on a hosted board.')
    if (!batchGate.owner(req, { request: true })) throw new HttpError(403, 'batch_owner', OWNER_ONLY)
  }
  const batchError = (error) => (error instanceof BatchError ? new HttpError(error.status, error.code, error.message) : error)
  // The owner as a request of its own for one fix, from what the batch kept:
  // the person, the session, the role and the project read again now.
  // null when any of it no longer holds.
  function batchRequest(owner, commentId) {
    // The person and the session as the database has them now (the gate reads them: src/hosted/solo/batch.js).
    const fresh = batchGate?.refresh(owner.userId, owner.session)
    if (!fresh) return null
    const { user, session } = fresh
    const project = owner.projects.get(owner.projectId)
    if (!project) return null
    const person = { ...owner.user, ...user }
    const req = {
      ...owner.base,
      user: person,
      role: roleIn(db, owner.userId, owner.workspaceId),
      t: tenant(db, owner.workspaceId),
      project,
      projects: owner.projects,
      auth: { ...owner.auth, session: { ...owner.auth.session, ...session }, user: person },
      params: { bid: owner.boardId, thread: 'comment-' + commentId },
      // Pinned to the agent the owner confirmed (C-2): a default changed meanwhile never takes the rest of the batch.
      body: { fix: true, ...(owner.agentId ? { agentId: owner.agentId } : {}) },
      query: {},
    }
    return batchGate?.owner(req, { request: false }) ? req : null
  }
  // One fix of the batch: { done, cancel } for the queue (batch-queue.js).
  const runBatchItem =
    (owner) =>
    (key, commentId, { onApproval }) => {
      let cancelled = false
      let stop = () => {}
      const cancel = () => {
        cancelled = true
        stop()
      }
      const startOne = () => {
        const req = batchRequest(owner, commentId)
        if (!req) return { error: { code: 'owner_inactive', message: 'The owner session is no longer active.' }, inactive: true }
        try {
          const at = open(req)
          return { started: { req, at, live: startFix(req, at) } }
        } catch (error) {
          return { error: { code: error.code || 'server_error', message: error.message || 'The fix did not start.' } }
        }
      }
      // Until the turn ends; the card it waits on goes to the batch's view.
      const untilEnd = ({ req, at, live }) =>
        new Promise((resolve) => {
          const cards = new Map()
          stop = () => {
            if (hub.get(live.id)) stopTurn(req, at, live)
          }
          if (cancelled) stop()
          // The item lets go of the turn when it ends (C-6), even when it ends while the subscription replays.
          let ended = false
          let unsubscribe = null
          const finish = () => {
            ended = true
            unsubscribe?.()
            resolve()
          }
          unsubscribe = hub.subscribe(live, 0, (event) => {
            if (event.name === 'end') return finish()
            if (event.name !== 'tool' || event.data?.kind !== 'permission' || !event.data.id) return
            cards.set(event.data.id, event.data)
            const pending = [...cards.values()].find((card) => card.state === 'pending' && card.answerable)
            onApproval(
              pending
                ? {
                    id: pending.id,
                    label: pending.label,
                    name: pending.name,
                    detail: pending.detail || null,
                    diff: pending.diff || null,
                    options: pending.options || [],
                    expiresAt: pending.expiresAt || null,
                    hash: pending.hash,
                  }
                : null,
            )
          })
          // Too many listeners on it: the batch still waits for the turn's end.
          if (!unsubscribe) {
            const timer = setInterval(() => {
              if (hub.get(live.id)) return
              clearInterval(timer)
              resolve()
            }, 500)
            timer.unref?.()
          } else if (ended) unsubscribe()
          else if (!hub.get(live.id)) finish()
        })
      const done = (async () => {
        for (let attempt = 0; ; attempt++) {
          if (cancelled) return { skipped: true, message: 'Stopped when the batch was cancelled.' }
          const result = startOne()
          if (result.inactive) {
            // Nobody to act for any more: the rest of the batch is skipped too.
            batchQueue.cancel(key)
            return { skipped: true, message: result.error.message }
          }
          if (result.error) {
            if (BATCH_BUSY.has(result.error.code) && attempt < 30 && !cancelled) {
              await new Promise((resolve) => setTimeout(resolve, 2000).unref?.())
              continue
            }
            // The agent went away: the rest of the batch cannot run either.
            if (result.error.code === 'no_agent') return { fixed: false, stop: 'agent_gone', message: AGENT_GONE }
            return { fixed: false, skipped: BATCH_SKIP.has(result.error.code), message: result.error.message }
          }
          await untilEnd(result.started)
          let comment
          try {
            comment = result.started.at.ctx.comments.get(commentId)
          } catch {
            return { skipped: true, message: 'The comment was deleted.' }
          }
          const fixed = ['done', 'branch-ready'].includes(comment.agent_status)
          if (!fixed && !cancelled && !agentStillThere(result.started)) return { fixed: false, stop: 'agent_gone', message: AGENT_GONE }
          return {
            fixed,
            message: fixed
              ? null
              : cancelled
                ? 'Stopped when the batch was cancelled.'
                : 'The agent did not finish a fix for this comment.',
          }
        }
      })()
      return { done, cancel }
    }

  router.get(
    '/boards/:bid/batch',
    handle((req, res) => {
      batchOwnerOnly(req)
      const ctx = boardContext(req.t, req.project, req.params.bid)
      const view = batchQueue.state(batchKey(req.t.workspaceId, req.project.id, ctx.board.id))
      res.json({ settings: batchGate.settings(), batch: batchView(view, ctx.board.id) })
    }),
  )
  router.post(
    '/boards/:bid/batch',
    handle((req, res) => {
      batchOwnerOnly(req)
      const ctx = boardContext(req.t, req.project, req.params.bid)
      const key = batchKey(req.t.workspaceId, req.project.id, ctx.board.id)
      const options = batchGate.settings()
      if (!options.enabled) throw new HttpError(403, 'batch_off', 'Batch fixes are off. Turn them on in the agent settings first.')
      if (batchQueue.running(key))
        throw new HttpError(409, 'batch_running', 'A batch of fixes is already running on this board. Wait for it or cancel it first.')
      const given = req.body?.commentIds
      if (!Array.isArray(given) || !given.length || given.length > 500)
        throw new HttpError(400, 'bad_batch', 'commentIds: the ids of the open comments to fix, in order.')
      if (given.some((id) => !Number.isSafeInteger(id) || id < 1)) throw new HttpError(400, 'bad_batch', 'commentIds: whole numbers.')
      const comments = new Map(ctx.comments.list({}).map((comment) => [comment.id, comment]))
      const ids = [...new Set(given)]
      for (const id of ids) {
        const comment = comments.get(id)
        if (!comment) throw new HttpError(404, 'unknown_comment', 'No comment #' + id + ' on this board.')
        // A share link guest's text never reaches an agent (cleanMentions above).
        if (comment.authorGuest)
          throw new HttpError(400, 'guest_comment', 'Comment #' + id + " is a share link guest's: it is not sent to an agent.")
        if (comment.status !== 'open') throw new HttpError(409, 'comment_busy', 'Comment #' + id + ' is resolved.')
        if (['queued', 'working', 'branch-ready'].includes(comment.agentStatus))
          throw new HttpError(409, 'comment_busy', 'Comment #' + id + ' is already with an agent.')
      }
      // The agent the fixes go to must take fixes from this person now, or nothing starts.
      const agent = defaultOf(chatAgents(req, ctx.board.id))
      if (!agent || agent.edits.mode === 'none' || !agent.edits.fix.ok)
        throw new HttpError(409, 'fix_needs_agent', agent?.edits?.fix?.reason || 'No connected agent of this project can make a fix.')
      const session = req.auth?.session?.token_hash
      if (!session || req.auth.session.via !== 'local') throw new HttpError(403, 'batch_owner', OWNER_ONLY)
      const owner = {
        workspaceId: req.t.workspaceId,
        projectId: req.project.id,
        boardId: ctx.board.id,
        userId: req.user.id,
        user: req.user,
        projects: req.projects,
        session,
        auth: { session: req.auth.session, user: req.user },
        base: batchRequestBase(req),
        agentId: agent.id,
      }
      let batch
      try {
        batch = batchQueue.start({ run: runBatchItem(owner), boardId: key, commentIds: ids, max: options.max, agent: agent.name })
      } catch (error) {
        throw batchError(error)
      }
      said(req)('agent_batch_started', ctx.board.id, { project: req.project.id, agent: agent.id, comments: batch.items.length })
      res.json({ batch: batchView(batch, ctx.board.id) })
    }),
  )
  router.post(
    '/boards/:bid/batch/cancel',
    handle((req, res) => {
      batchOwnerOnly(req)
      const ctx = boardContext(req.t, req.project, req.params.bid)
      try {
        res.json({ batch: batchView(batchQueue.cancel(batchKey(req.t.workspaceId, req.project.id, ctx.board.id)), ctx.board.id) })
      } catch (error) {
        throw batchError(error)
      }
    }),
  )
  router.delete(
    '/boards/:bid/batch',
    handle((req, res) => {
      batchOwnerOnly(req)
      const ctx = boardContext(req.t, req.project, req.params.bid)
      try {
        batchQueue.clear(batchKey(req.t.workspaceId, req.project.id, ctx.board.id))
      } catch (error) {
        throw batchError(error)
      }
      res.json({ batch: null })
    }),
  )
  const batchFixes = {
    // The solo engine turns them on (src/hosted/solo/batch.js); nothing else does.
    enable(gate) {
      if (['owner', 'settings', 'refresh'].some((name) => typeof gate?.[name] !== 'function'))
        throw new Error('batch fixes: enable({ owner, settings, refresh })')
      batchGate = gate
    },
    enabled: () => Boolean(batchGate),
    // Shutdown: running batches are cancelled, their running fix stopped the normal way.
    close: () => batchQueue.close(),
    settled: (workspaceId, projectId, boardId) => batchQueue.settled(batchKey(workspaceId, projectId, boardId)),
    state: (workspaceId, projectId, boardId) => batchView(batchQueue.state(batchKey(workspaceId, projectId, boardId)), boardId),
  }

  router.use((req, res) => fail(res, 404, 'not_found', 'Not on a hosted board.'))

  boardApi.use('/agent', router)
  return { chatAgents, defaultOf, agentInfo, batchFixes, stopTurnsOf }
}
