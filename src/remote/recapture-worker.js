// The machine's side of a recapture job from a hosted board
// (src/hosted/board-recapture.js, the state machine in
// src/shared/recapture-job.js). `shapewall watch --remote` runs one in a
// project folder when its token may push: it asks for work every few
// seconds, and for a job it captures those pages here, from the local
// config's baseUrl, then pushes only those pages (a page push, the same as
// `shapewall push --page`).
//
// While it works it reports every heartbeatMs, which renews its lease. A
// report the server refuses (the job was cancelled, expired or taken from
// it) stops the job here: nothing is pushed after that, and nothing more is
// reported.
//
// The server sends ids only (a board and page ids); they are checked
// against the local config before anything runs. Nothing from the server
// becomes a command, a path or an environment variable.

import { ID_RE } from '../config.js'
import { RECAPTURE } from '../shared/recapture-job.js'
import { readManifest } from '../store.js'
import { pushPages } from './cli.js'

const JOB_ID_RE = /^rj_[a-f0-9]{24}$/
const LEASE_RE = /^[a-f0-9]{48}$/
const STOP_CODES = new Set(['job_ended', 'unknown_job', 'not_your_job', 'lease_expired'])

const short = (error) => String(error?.message || error || 'failed').slice(0, 200)

export function createRecaptureWorker({
  remote,
  config,
  // Tests: the capture run and the page push.
  capture = null,
  push = null,
  log = () => {},
  heartbeatMs = RECAPTURE.heartbeatMs,
}) {
  const boards = config.boards.map((board) => board.id)
  let running = null
  let off = null

  async function run(job) {
    const board = config.boards.find((item) => item.id === job.board)
    const known = new Set((board?.pages || []).map((page) => page.id))
    const ids = (Array.isArray(job.pageIds) ? job.pageIds : []).filter((id) => typeof id === 'string' && ID_RE.test(id))
    const here = ids.filter((id) => known.has(id))
    const missing = ids.filter((id) => !known.has(id))
    const lease = job.lease
    let stopped = false
    const stop = (error) => {
      if (error?.status && (error.status === 404 || error.status === 409) && (STOP_CODES.has(error.code) || error.status === 404)) {
        if (!stopped)
          log(`recapture ${job.id}: ${error.code === 'job_ended' ? 'cancelled or ended on the board' : error.message}; stopping`)
        stopped = true
        return true
      }
      return false
    }
    const report = async (pages = {}) => {
      if (stopped) return
      try {
        await remote.recaptureProgress(job.id, { lease, pages })
      } catch (error) {
        if (!stop(error)) log(`recapture ${job.id}: report failed (${short(error)})`)
      }
    }
    const finish = async (pages, error = null) => {
      if (stopped) return
      try {
        await remote.finishRecapture(job.id, { lease, pages, error })
      } catch (failure) {
        if (!stop(failure)) log(`recapture ${job.id}: could not report the end (${short(failure)})`)
      }
    }
    const failed = Object.fromEntries(missing.map((id) => [id, { state: 'failed', error: 'Not a page in this machine’s config' }]))
    if (!board || !here.length) {
      log(`recapture ${job.id}: board "${job.board}" or its pages are not in the local config; nothing captured`)
      return finish(
        failed,
        board ? 'None of these pages is in this machine’s config.' : `Board "${job.board}" is not in this machine’s config.`,
      )
    }
    log(`recapture ${job.id}: capturing ${here.join(', ')} of board "${board.id}"`)
    await report({ ...failed, ...Object.fromEntries(here.map((id) => [id, { state: 'capturing' }])) })
    const timer = setInterval(() => report(), heartbeatMs)
    timer.unref?.()
    try {
      const runner = capture || (await import('../capture/capture.js')).runCapture
      await runner({ config, boardId: board.id, only: here, log })
      if (stopped) return
      const manifest = readManifest(config, board.id)
      const fresh = {}
      const pages = { ...failed }
      for (const id of here) {
        const entries = Object.entries(manifest?.pages?.[id] || {})
        const ok = entries.filter(([, entry]) => entry?.status === 'ok').map(([viewport]) => viewport)
        if (ok.length) fresh[id] = ok
        else
          pages[id] = {
            state: 'failed',
            error: String(entries.find(([, entry]) => entry?.error)?.[1]?.error || 'Capture failed').slice(0, 200),
          }
      }
      if (!Object.keys(fresh).length) return finish(pages, 'No page was captured.')
      // Cancelled while it captured: the board no longer wants these.
      if (stopped) return
      try {
        await (push || pushPages)({ config, board, remote, pages: fresh, out: log })
        for (const id of Object.keys(fresh)) pages[id] = { state: 'done' }
      } catch (error) {
        for (const id of Object.keys(fresh)) pages[id] = { state: 'failed', error: `Push failed: ${short(error)}` }
        return finish(pages, `Push failed: ${short(error)}`)
      }
      return finish(pages)
    } catch (error) {
      log(`recapture ${job.id}: ${short(error)}`)
      return finish({}, short(error))
    } finally {
      clearInterval(timer)
    }
  }

  return {
    get busy() {
      return Boolean(running)
    },
    // Why it stopped asking (no push scope), or null.
    get off() {
      return off
    },
    // Asks for one job and runs it. Resolves when that job ends (or at once
    // when there is none, or one is already running here).
    async tick({ signal } = {}) {
      if (running || off || signal?.aborted) return null
      let answer
      try {
        answer = await remote.claimRecapture(boards, { signal })
      } catch (error) {
        if (error?.status === 403 && error.code === 'missing_scope') {
          off = 'This token cannot push, so recaptures from the board are off. Give it the "push" scope to take them.'
          log(off)
        } else if (error?.status === 404) {
          off = 'This server does not take recaptures from the board yet.'
          log(off)
        } else if (!signal?.aborted) log(`recapture: could not ask for work (${short(error)})`)
        return null
      }
      const job = answer?.job
      if (!job || !JOB_ID_RE.test(String(job.id)) || !LEASE_RE.test(String(job.lease)) || !ID_RE.test(String(job.board))) return null
      running = run(job).finally(() => {
        running = null
      })
      await running
      return job.id
    },
  }
}

// Runs a worker until `signal` aborts: asks every pollMs, and at once after a
// job ends.
export async function runRecaptureWorker(worker, { signal, pollMs = RECAPTURE.pollMs } = {}) {
  while (!signal?.aborted && !worker.off) {
    const took = await worker.tick({ signal })
    if (took || signal?.aborted || worker.off) continue
    await new Promise((resolve) => {
      const timer = setTimeout(resolve, pollMs)
      timer.unref?.()
      signal?.addEventListener('abort', () => (clearTimeout(timer), resolve()), { once: true })
    })
  }
}
