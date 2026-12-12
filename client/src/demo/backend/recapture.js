// Recapture from the board, in the public demo: the same routes as a hosted
// server (src/hosted/board-recapture.js) and the same state machine
// (src/shared/recapture-job.js, every change through its guard), with the
// demo agent as the machine that takes the job. It claims it a moment after
// it is asked for and "captures" one page about every second. Nothing is
// captured or fetched: the pages keep their pictures. Jobs live in memory
// for this tab only.

import { RECAPTURE, newJob, publicJob, step } from '../../../../src/shared/recapture-job.js'
import { roleAtLeast } from '../../../../src/shared/permissions.js'
import { AGENT_INFO, fail } from './util.js'

const CLAIM_MS = 700
const PAGE_MS = 900
const LEASE = 'd'.repeat(48)
const TOKEN = 'tk_demo_agent'
// The demo agent never goes silent, so its lease never runs out while the tab sleeps.
const LIMITS = { ...RECAPTURE, leaseMs: 365 * 86_400_000 }

export function recaptureRoutes(ctx) {
  const { now, boardAccess, boardViewOf } = ctx
  // `${project}:${board}` -> the board's job (running or ended).
  const jobs = new Map()
  let sequence = 0

  // Where the demo agent would be by now: the job moved on through the guard.
  function advance(job) {
    let current = job
    const start = Date.parse(job.createdAt) + CLAIM_MS
    if (current.state === 'queued' && now() >= start)
      current = step(current, 'claim', { by: { tokenId: TOKEN, name: AGENT_INFO.label }, lease: LEASE }, start, LIMITS).job
    if (current.state === 'claimed' || current.state === 'capturing') {
      const ids = Object.keys(current.pages)
      const done = Math.min(ids.length, Math.max(0, Math.floor((now() - start) / PAGE_MS)))
      const pages = Object.fromEntries(
        ids.map((id, index) => [id, { state: index < done ? 'done' : index === done ? 'capturing' : 'waiting' }]),
      )
      const report = { tokenId: TOKEN, lease: LEASE, pages }
      current = step(current, 'progress', report, now(), LIMITS).job
      if (done >= ids.length) current = step(current, 'succeed', report, now(), LIMITS).job
    }
    return current
  }

  async function boardOf(boardId) {
    const access = boardAccess()
    if (access.role === 'guest') fail(404, 'not_found', 'Not found.')
    const view = await boardViewOf(access.project, boardId)
    return { access, view, key: `${access.project.id}:${boardId}` }
  }
  const current = (key) => {
    const job = jobs.get(key)
    if (!job) return null
    const moved = advance(job)
    jobs.set(key, moved)
    // Ended a while ago: gone from the board.
    if (moved.endedAt && now() - Date.parse(moved.endedAt) > RECAPTURE.keepMs) {
      jobs.delete(key)
      return null
    }
    return moved
  }
  const member = (access) => {
    if (!roleAtLeast(access.role, 'member')) fail(403, 'forbidden', 'Viewers cannot recapture pages. Ask a member of the workspace.')
  }

  return [
    [
      'GET',
      /^\/api\/boards\/([a-z0-9-]+)\/recapture$/,
      async ({ params }) => {
        const { key } = await boardOf(params[0])
        return { job: publicJob(current(key)), otherBoard: null, agents: [{ name: AGENT_INFO.label }], pollMs: RECAPTURE.pollMs }
      },
    ],
    [
      'POST',
      /^\/api\/boards\/([a-z0-9-]+)\/recapture$/,
      async ({ params, body }) => {
        const { access, view, key } = await boardOf(params[0])
        member(access)
        const known = new Set(view.board.pages.map((page) => page.id))
        const pages = Array.isArray(body?.pages) ? [...new Set(body.pages)] : []
        if (!pages.length || pages.length > RECAPTURE.pagesMax || !pages.every((id) => typeof id === 'string' && known.has(id)))
          fail(400, 'invalid_pages', 'pages: a list of page ids on this board.')
        const running = current(key)
        if (running?.state === 'queued') {
          const merged = step(running, 'merge', { pages }, now(), LIMITS)
          if (!merged.ok) fail(400, merged.code, merged.message)
          jobs.set(key, merged.job)
          return { status: 200, json: { job: publicJob(merged.job), merged: true } }
        }
        if (running && !running.endedAt) {
          const shown = publicJob(running)
          fail(
            409,
            'recapture_running',
            `A recapture is already running (${shown.done} of ${shown.total} pages). Wait for it or cancel it.`,
          )
        }
        sequence += 1
        const job = newJob({
          id: `rj_${String(sequence).padStart(24, '0')}`,
          board: params[0],
          pages,
          by: { userId: access.user?.id || null, name: access.user?.displayName || null },
          at: now(),
        })
        jobs.set(key, job)
        return { status: 201, json: { job: publicJob(job), merged: false } }
      },
    ],
    [
      'POST',
      /^\/api\/boards\/([a-z0-9-]+)\/recapture\/cancel$/,
      async ({ params, body }) => {
        const { access, key } = await boardOf(params[0])
        member(access)
        const running = current(key)
        if (!running || running.endedAt) fail(404, 'no_recapture', 'No recapture is running on this board.')
        if (body?.id !== running.id) fail(409, 'job_ended', 'That recapture has already ended.')
        const result = step(
          running,
          'cancel',
          { by: { userId: access.user?.id || null, name: access.user?.displayName || null } },
          now(),
          LIMITS,
        )
        if (!result.ok) fail(409, result.code, result.message)
        jobs.set(key, result.job)
        return { job: publicJob(result.job) }
      },
    ],
  ]
}
