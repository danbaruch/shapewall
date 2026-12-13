// A recapture job: a person on a hosted board asks for some pages to be
// captured again, and a machine that has the project (`shapewall watch
// --remote` in the project folder, with a token that may push) takes the job,
// captures those pages and pushes them. The hosted server never reaches the
// app itself; it only keeps the job.
//
// One state machine, one transition table, one guard (step below). Every
// writer goes through step: the hosted server's store
// (src/hosted/recapture-jobs.js) and the public demo's in-browser backend
// (client/src/demo/backend/recapture.js). No imports, so both can load it.
//
//   queued     asked for; no machine has it yet
//   claimed    one machine took it (a lease: it must call again within
//              leaseMs, or the job expires)
//   capturing  that machine reported progress (each report renews the lease)
//   done       it ended with at least one page captured and pushed
//   failed     it ended with no page captured
//   expired    nobody took it in queuedMs, or the machine went silent past
//              its lease
//   cancelled  a person cancelled it
//
// The last four are terminal: no event leaves them, so a late report from a
// machine whose job was cancelled or expired is refused, never applied.
// Each page of a job has its own state: waiting -> capturing -> done | failed
// (done and failed are final for that page).

export const RECAPTURE = Object.freeze({
  // A claim lasts this long without word from its machine.
  leaseMs: 60_000,
  // How often a machine reports while it works (well inside the lease).
  heartbeatMs: 15_000,
  // A job nobody claims expires after this long.
  queuedMs: 10 * 60_000,
  // An ended job stays on the board this long (its failures to read).
  keepMs: 10 * 60_000,
  // Pages in one job.
  pagesMax: 200,
  // A machine that asked for work this recently counts as ready.
  readyMs: 30_000,
  // How often a ready machine asks for work.
  pollMs: 5_000,
})

export const JOB_ID_RE = /^rj_[a-f0-9]{24}$/
export const LEASE_RE = /^[a-f0-9]{48}$/
export const JOB_STATES = ['queued', 'claimed', 'capturing', 'done', 'failed', 'expired', 'cancelled']
export const JOB_MODES = ['capture', 'checks', 'capture-and-checks']
export const ACTIVE_STATES = ['queued', 'claimed', 'capturing']
export const TERMINAL_STATES = ['done', 'failed', 'expired', 'cancelled']
export const PAGE_STATES = ['waiting', 'capturing', 'done', 'failed']

// state -> event -> next state. Nothing else moves a job.
export const TRANSITIONS = Object.freeze({
  queued: Object.freeze({ merge: 'queued', claim: 'claimed', cancel: 'cancelled', expire: 'expired' }),
  claimed: Object.freeze({ progress: 'capturing', succeed: 'done', fail: 'failed', cancel: 'cancelled', expire: 'expired' }),
  capturing: Object.freeze({ progress: 'capturing', succeed: 'done', fail: 'failed', cancel: 'cancelled', expire: 'expired' }),
  done: Object.freeze({}),
  failed: Object.freeze({}),
  expired: Object.freeze({}),
  cancelled: Object.freeze({}),
})

// The events only the machine holding the lease may send.
const LEASED = new Set(['progress', 'succeed', 'fail'])
const PAGE_ORDER = { waiting: 0, capturing: 1, done: 2, failed: 2 }

export const isActive = (job) => Boolean(job) && ACTIVE_STATES.includes(job.state)
export const nextState = (state, event) => TRANSITIONS[state]?.[event] || null

const timeOf = (iso) => {
  const value = Date.parse(iso)
  return Number.isFinite(value) ? value : 0
}

// Whether the job is past its deadline at `at` (ms): an unclaimed job past
// queuedMs, a claimed one past its lease.
export function overdue(job, at, limits = RECAPTURE) {
  if (!isActive(job)) return false
  if (job.state === 'queued') return at - timeOf(job.createdAt) >= limits.queuedMs
  return at >= timeOf(job.leaseExpiresAt)
}

const cleanError = (value) =>
  typeof value === 'string' && value.trim()
    ? value
        // eslint-disable-next-line no-control-regex
        .replace(/[\u0000-\u001f\u007f]/g, ' ')
        .trim()
        .slice(0, 200)
    : null

// A page's new state from a report: forward only, done and failed final.
function pageAfter(before, report) {
  const state = PAGE_STATES.includes(report?.state) ? report.state : null
  if (!state || PAGE_ORDER[state] < PAGE_ORDER[before.state] || PAGE_ORDER[before.state] === 2) return before
  return { state, error: state === 'failed' ? cleanError(report.error) || 'Not captured' : null }
}

// Whether this machine (token and lease) holds a running job now: the guard
// of every leased event, and of a push the job pays for (recapture-jobs.js).
export function leaseCheck(job, { tokenId, lease } = {}, at = Date.now()) {
  if (!job || !ACTIVE_STATES.includes(job.state) || job.state === 'queued')
    return { ok: false, code: 'job_ended', message: 'This recapture is not running.', state: job?.state || null }
  if (!job.claimedBy || tokenId !== job.claimedBy.tokenId || typeof lease !== 'string' || lease !== job.lease)
    return { ok: false, code: 'not_your_job', message: 'Another machine holds this recapture.', state: job.state }
  if (at >= timeOf(job.leaseExpiresAt))
    return { ok: false, code: 'lease_expired', message: 'The lease on this recapture ran out.', state: job.state }
  return { ok: true }
}

// The one guard. -> { ok: true, job } with a new job object, or
// { ok: false, code, message }. `input`:
//   merge     { pages }                      more pages for a queued job
//   claim     { by: { tokenId, name }, lease } the lease is the caller's secret
//   progress  { tokenId, lease, pages }      pages: { <id>: { state, error } }
//   succeed / fail  { tokenId, lease, pages, error }
//   cancel    { by: { userId, name } }
//   expire    {}
// `at` is the time in ms.
export function step(job, event, input = {}, at = Date.now(), limits = RECAPTURE) {
  if (!job || !JOB_STATES.includes(job.state)) return { ok: false, code: 'unknown_job', message: 'No such recapture.' }
  const to = nextState(job.state, event)
  if (!to) {
    const ended = TERMINAL_STATES.includes(job.state)
    return {
      ok: false,
      code: ended ? 'job_ended' : 'bad_transition',
      message: ended ? `This recapture already ended (${job.state}).` : `A ${job.state} recapture cannot take "${event}".`,
      state: job.state,
    }
  }
  if (LEASED.has(event)) {
    const held = leaseCheck(job, input, at)
    if (!held.ok) return held
  }
  const iso = new Date(at).toISOString()
  const next = { ...job, state: to, updatedAt: iso }
  if (event === 'merge') {
    const pages = { ...job.pages }
    for (const id of input.pages || []) if (!pages[id]) pages[id] = { state: 'waiting', error: null }
    if (Object.keys(pages).length > limits.pagesMax)
      return { ok: false, code: 'too_many_pages', message: `At most ${limits.pagesMax} pages in one recapture.`, state: job.state }
    next.pages = pages
  } else if (event === 'claim') {
    if (!input.by?.tokenId || typeof input.lease !== 'string' || input.lease.length < 16)
      return { ok: false, code: 'bad_claim', message: 'A claim needs a machine and a lease.', state: job.state }
    next.claimedBy = { tokenId: input.by.tokenId, name: String(input.by.name || 'agent').slice(0, 80) }
    next.lease = input.lease
    next.claimedAt = iso
    next.leaseExpiresAt = new Date(at + limits.leaseMs).toISOString()
  } else if (LEASED.has(event)) {
    const pages = { ...job.pages }
    for (const [id, report] of Object.entries(input.pages || {})) if (pages[id]) pages[id] = pageAfter(pages[id], report)
    next.pages = pages
    next.leaseExpiresAt = new Date(at + limits.leaseMs).toISOString()
    if (event !== 'progress') {
      // What the machine never reported did not land.
      for (const [id, page] of Object.entries(pages))
        if (PAGE_ORDER[page.state] < 2) pages[id] = { state: 'failed', error: cleanError(input.error) || 'Not captured' }
      next.error = cleanError(input.error)
      next.endedAt = iso
      next.lease = null
    }
  } else if (event === 'cancel') {
    next.cancelledBy = input.by ? { userId: input.by.userId || null, name: String(input.by.name || '').slice(0, 80) || null } : null
    next.endedAt = iso
    next.lease = null
  } else if (event === 'expire') {
    next.error = job.state === 'queued' ? 'No agent picked it up.' : 'The agent stopped answering.'
    // Pages that did not land failed, with why (a page already captured stays done).
    next.pages = Object.fromEntries(
      Object.entries(job.pages).map(([id, page]) => [id, PAGE_ORDER[page.state] < 2 ? { state: 'failed', error: next.error } : page]),
    )
    next.endedAt = iso
    next.lease = null
  }
  return { ok: true, job: next }
}

// The machine's end of a job: done when at least one page landed.
export const finishEvent = (job, pages = {}) => {
  const merged = { ...job.pages }
  for (const [id, report] of Object.entries(pages || {})) if (merged[id]) merged[id] = pageAfter(merged[id], report)
  return Object.values(merged).some((page) => page.state === 'done') ? 'succeed' : 'fail'
}

// A new job (queued). `pages`: page ids, checked by the caller.
export function newJob({ id, board, pages, by = null, at = Date.now(), mode = 'capture', seo = false }) {
  const iso = new Date(at).toISOString()
  const cleanMode = JOB_MODES.includes(mode) ? mode : 'capture'
  return {
    id,
    board,
    mode: cleanMode,
    seo: Boolean(seo),
    state: 'queued',
    pages: Object.fromEntries(pages.map((page) => [page, { state: 'waiting', error: null }])),
    requestedBy: by ? { userId: by.userId || null, name: String(by.name || '').slice(0, 80) || null } : null,
    createdAt: iso,
    updatedAt: iso,
    claimedBy: null,
    claimedAt: null,
    lease: null,
    leaseExpiresAt: null,
    endedAt: null,
    error: null,
  }
}

// What the board sees: no lease, no token id.
export function publicJob(job) {
  if (!job) return null
  const pages = Object.entries(job.pages)
  return {
    id: job.id,
    board: job.board,
    mode: job.mode || 'capture',
    seo: Boolean(job.seo),
    state: job.state,
    pages: Object.fromEntries(pages.map(([id, page]) => [id, { state: page.state, error: page.error || null }])),
    total: pages.length,
    done: pages.filter(([, page]) => page.state === 'done').length,
    failed: pages.filter(([, page]) => page.state === 'failed').length,
    agent: job.claimedBy ? { name: job.claimedBy.name } : null,
    requestedBy: job.requestedBy?.name ? { name: job.requestedBy.name } : null,
    createdAt: job.createdAt,
    updatedAt: job.updatedAt,
    endedAt: job.endedAt,
    error: job.error || null,
  }
}
