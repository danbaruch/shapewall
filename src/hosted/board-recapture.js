// Recapture from a hosted board (src/hosted/recapture-jobs.js keeps the jobs,
// src/shared/recapture-job.js is the state machine).
//
// Members' board API (src/hosted/board-routes.js), never a share link or a
// public project:
//   GET  boards/:bid/recapture          the board's job and the ready machines
//   POST boards/:bid/recapture          { pages: [id] } -> 201 { job } (200 when
//                                       merged into a queued one); member and up
//   POST boards/:bid/recapture/cancel   { id } ends the named job; member and up
//
// Token API (src/hosted/token-api.js), the "push" scope: the machine that
// takes the job captures and pushes, so it must be allowed to push.
//   POST /recapture/claim               { boards?: [id] } -> { job | null, pollMs }
//   POST /recapture/:id/progress        { lease, pages: { id: { state, error } } }
//   POST /recapture/:id/finish          { lease, pages, error }
//
// Every request is audited except the machine's progress reports and empty
// claims (a ready machine asks every few seconds).

import express from 'express'
import { ID_RE } from '../config.js'
import { JOB_ID_RE, JOB_MODES, LEASE_RE, PAGE_STATES, RECAPTURE } from '../shared/recapture-job.js'
import { HttpError } from './http.js'
import { roleAtLeast } from './tenancy.js'

export const RECAPTURE_LIMITS = {
  // Requests and cancels per person.
  person: { limit: 60, windowMs: 60 * 60_000 },
}
const BOARDS_MAX = 50

// Page ids a person asked for, checked against the board: a list of 1 to
// pagesMax known ids (repeats dropped).
export function cleanPages(raw, board, max = RECAPTURE.pagesMax) {
  if (!Array.isArray(raw) || !raw.length) throw new HttpError(400, 'invalid_pages', 'pages: a list of page ids on this board.')
  if (raw.length > max) throw new HttpError(400, 'too_many_pages', `At most ${max} pages in one recapture.`)
  const known = new Set(board.pages.map((page) => page.id))
  const ids = [...new Set(raw)]
  const unknown = ids.filter((id) => typeof id !== 'string' || !ID_RE.test(id) || !known.has(id))
  if (unknown.length)
    throw new HttpError(
      400,
      'unknown_page',
      `No page ${unknown
        .slice(0, 3)
        .map((id) => `"${String(id).slice(0, 64)}"`)
        .join(', ')} on this board.`,
    )
  return ids
}

// A machine's page reports: only known ids, known states, short errors.
function cleanReports(raw, max = RECAPTURE.pagesMax) {
  if (raw === undefined || raw === null) return {}
  if (typeof raw !== 'object' || Array.isArray(raw)) throw new HttpError(400, 'invalid_pages', 'pages: { <page id>: { state, error } }.')
  const entries = Object.entries(raw)
  if (entries.length > max) throw new HttpError(400, 'too_many_pages', `At most ${max} pages in one report.`)
  const out = {}
  for (const [id, report] of entries) {
    if (!ID_RE.test(id) || !report || typeof report !== 'object' || !PAGE_STATES.includes(report.state))
      throw new HttpError(400, 'invalid_pages', 'pages: { <page id>: { state: waiting|capturing|done|failed, error } }.')
    out[id] = { state: report.state, error: typeof report.error === 'string' ? report.error.slice(0, 200) : null }
  }
  return out
}

const leaseOf = (body) => {
  if (typeof body?.lease !== 'string' || !LEASE_RE.test(body.lease))
    throw new HttpError(400, 'invalid_lease', 'lease: the one the claim returned.')
  return body.lease
}

export function mountRecaptureRoutes(router, { jobs, handle, boardContext, auditOf, rateLimiter }) {
  const member = (req) => {
    if (!roleAtLeast(req.role, 'member'))
      throw new HttpError(403, 'forbidden', 'Viewers cannot recapture pages. Ask a member of the workspace.')
  }
  const limited = (req, res) => {
    const result = rateLimiter.hit('recapture', req.user.id, RECAPTURE_LIMITS.person)
    if (result.ok) return
    res.setHeader('Retry-After', String(result.retryAfter))
    throw new HttpError(429, 'rate_limited', 'Too many recaptures. Wait a moment and try again.')
  }
  router.get(
    '/boards/:bid/recapture',
    handle((req, res) => {
      const ctx = boardContext(req.t, req.project, req.params.bid)
      res.json({ ...jobs.view(req.t.workspaceId, req.project.id, ctx.board.id), pollMs: RECAPTURE.pollMs })
    }),
  )
  router.post(
    '/boards/:bid/recapture',
    handle((req, res) => {
      member(req)
      limited(req, res)
      const ctx = boardContext(req.t, req.project, req.params.bid)
      const pages = cleanPages(req.body?.pages, ctx.board)
      const rawMode = req.body?.mode === undefined ? 'capture' : req.body.mode
      if (!JOB_MODES.includes(rawMode)) throw new HttpError(400, 'invalid_mode', `mode: one of ${JOB_MODES.join(', ')}.`)
      const seo = Boolean(req.body?.seo)
      const by = { userId: req.user.id, name: req.user.display_name || req.user.handle || null }
      const { job, merged } = jobs.request(req.t.workspaceId, req.project.id, ctx.board.id, pages, by, { mode: rawMode, seo })
      auditOf(req, 'recapture_requested', `${req.project.id}/${ctx.board.id}`, {
        job: job.id,
        mode: rawMode,
        ...(seo ? { seo: true } : {}),
        pages: pages.length,
        ...(merged ? { merged: true } : {}),
      })
      res.status(merged ? 200 : 201).json({ job, merged })
    }),
  )
  router.post(
    '/boards/:bid/recapture/cancel',
    handle((req, res) => {
      member(req)
      limited(req, res)
      const ctx = boardContext(req.t, req.project, req.params.bid)
      const job = jobs.cancel(req.t.workspaceId, req.project.id, ctx.board.id, req.body?.id, {
        userId: req.user.id,
        name: req.user.display_name || null,
      })
      auditOf(req, 'recapture_cancelled', `${req.project.id}/${ctx.board.id}`, { job: job.id, done: job.done, pages: job.total })
      res.json({ job })
    }),
  )
}

export function mountRecaptureTokenRoutes(v1, { jobs, scope, handle, auditOf }) {
  const body = express.json({ limit: '64kb' })
  const jobId = (req) => {
    if (!JOB_ID_RE.test(req.params.id)) throw new HttpError(404, 'unknown_job', 'No such recapture.')
    return req.params.id
  }
  v1.post(
    '/recapture/claim',
    scope('push'),
    body,
    handle((req, res) => {
      let boards = null
      if (req.body?.boards !== undefined && req.body.boards !== null) {
        if (
          !Array.isArray(req.body.boards) ||
          req.body.boards.length > BOARDS_MAX ||
          !req.body.boards.every((id) => typeof id === 'string' && ID_RE.test(id))
        )
          throw new HttpError(400, 'invalid_boards', `boards: up to ${BOARDS_MAX} board ids this machine can capture.`)
        boards = [...new Set(req.body.boards)]
      }
      const job = jobs.claim(req.t.workspaceId, req.project.id, { tokenId: req.token.id, name: req.token.name, boards })
      if (job) auditOf(req, 'recapture_claimed', `${req.project.id}/${job.board}`, { job: job.id, pages: job.total })
      res.json({ job, pollMs: RECAPTURE.pollMs, heartbeatMs: RECAPTURE.heartbeatMs })
    }),
  )
  v1.post(
    '/recapture/:id/progress',
    scope('push'),
    body,
    handle((req, res) => {
      const id = jobId(req)
      res.json(
        jobs.progress(req.t.workspaceId, req.project.id, id, {
          tokenId: req.token.id,
          lease: leaseOf(req.body),
          pages: cleanReports(req.body?.pages),
        }),
      )
    }),
  )
  v1.post(
    '/recapture/:id/finish',
    scope('push'),
    body,
    handle((req, res) => {
      const id = jobId(req)
      const error = typeof req.body?.error === 'string' ? req.body.error.slice(0, 200) : null
      const job = jobs.finish(req.t.workspaceId, req.project.id, id, {
        tokenId: req.token.id,
        lease: leaseOf(req.body),
        pages: cleanReports(req.body?.pages),
        error,
      })
      auditOf(req, 'recapture_finished', `${req.project.id}/${job.board}`, {
        job: job.id,
        state: job.state,
        done: job.done,
        failed: job.failed,
      })
      res.json({ job })
    }),
  )
}
