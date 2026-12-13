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

import { setTimeout as sleep } from 'node:timers/promises'
import { ID_RE } from '../config.js'
import { JOB_ID_RE, LEASE_RE, RECAPTURE } from '../shared/recapture-job.js'
import { readManifest } from '../store.js'
import { pushBoard, pushPages } from './cli.js'

const STOP_CODES = new Set(['job_ended', 'unknown_job', 'not_your_job', 'lease_expired'])

const short = (error) => String(error?.message || error || 'failed').slice(0, 200)

export function createRecaptureWorker({
  remote,
  config,
  // Tests: the capture run, checks run and the push.
  capture = null,
  checks = null,
  push = null,
  pushWithChecks = null,
  log = () => {},
  heartbeatMs = RECAPTURE.heartbeatMs,
}) {
  const boards = config.boards.map((board) => board.id)
  let running = null
  let off = null

  async function run(job, signal = null) {
    const board = config.boards.find((item) => item.id === job.board)
    const known = new Set((board?.pages || []).map((page) => page.id))
    const ids = (Array.isArray(job.pageIds) ? job.pageIds : []).filter((id) => typeof id === 'string' && ID_RE.test(id))
    const here = ids.filter((id) => known.has(id))
    const missing = ids.filter((id) => !known.has(id))
    const lease = job.lease
    const cancellation = new AbortController()
    // stopped: the server refused a report (cancelled, expired, taken); ended: our own finish went out.
    let stopped = false
    let ended = false
    const stop = (error) => {
      if (error?.status && (error.status === 404 || error.status === 409) && (STOP_CODES.has(error.code) || error.status === 404)) {
        if (!stopped && !ended)
          log(`recapture ${job.id}: ${error.code === 'job_ended' ? 'cancelled or ended on the board' : error.message}; stopping`)
        stopped = true
        cancellation.abort()
        return true
      }
      return false
    }
    // One report at a time, in order: a heartbeat never overlaps the finish.
    let queue = Promise.resolve()
    let waiting = 0
    const send = (task) => {
      waiting += 1
      queue = queue.then(task).finally(() => {
        waiting -= 1
      })
      return queue
    }
    const report = (pages = {}) =>
      send(async () => {
        if (stopped || ended) return
        try {
          await remote.recaptureProgress(job.id, { lease, pages })
        } catch (error) {
          if (!stop(error)) log(`recapture ${job.id}: report failed (${short(error)})`)
        }
      })
    const finish = (pages, error = null) =>
      send(async () => {
        if (stopped || ended) return
        ended = true
        try {
          await remote.finishRecapture(job.id, { lease, pages, error })
        } catch (failure) {
          if (!stop(failure)) log(`recapture ${job.id}: could not report the end (${short(failure)})`)
        }
      })
    const failed = Object.fromEntries(missing.map((id) => [id, { state: 'failed', error: 'Not a page in this machine’s config' }]))
    if (!board || !here.length) {
      log(`recapture ${job.id}: board "${job.board}" or its pages are not in the local config; nothing captured`)
      return finish(
        failed,
        board ? 'None of these pages is in this machine’s config.' : `Board "${job.board}" is not in this machine’s config.`,
      )
    }
    // Stopped here (Ctrl+C, the watch's --timeout): what did not land failed, and the board hears why.
    const STOPPED = 'Stopped on the agent’s machine.'
    const abandon = (pages = {}) => {
      for (const id of here) if (!pages[id] || pages[id].state !== 'done') pages[id] = { state: 'failed', error: STOPPED }
      return finish(pages, STOPPED)
    }
    const mode = job.mode || 'capture'
    const seo = Boolean(job.seo)
    log(`recapture ${job.id}: ${mode === 'checks' ? 'checking' : 'capturing'} ${here.join(', ')} of board "${board.id}"`)
    await report({ ...failed, ...Object.fromEntries(here.map((id) => [id, { state: 'capturing' }])) })
    if (stopped) return
    // A heartbeat renews the lease; skipped while a report is still on its way.
    const timer = setInterval(() => {
      if (!waiting) report()
    }, heartbeatMs)
    timer.unref?.()
    try {
      if (signal?.aborted) return await abandon({ ...failed })
      const combinedSignal = signal ? AbortSignal.any([signal, cancellation.signal]) : cancellation.signal
      if (mode === 'checks') {
        const checksRunner = checks || (await import('../checks/runner.js')).runChecks
        try {
          await checksRunner({
            config,
            boardId: board.id,
            only: here,
            seo,
            limit: Math.max(20, here.length * 4),
            log,
            signal: combinedSignal,
          })
        } catch (error) {
          if (signal?.aborted || cancellation.signal.aborted) return await abandon({ ...failed })
          throw error
        }
        if (stopped) return
        if (signal?.aborted) return await abandon({ ...failed })
        const pages = { ...failed }
        try {
          await (pushWithChecks || pushBoard)({ config, board, remote, includeChecks: true, out: log })
          for (const id of here) pages[id] = { state: 'done' }
        } catch (error) {
          for (const id of here) pages[id] = { state: 'failed', error: `Push failed: ${short(error)}` }
          return await finish(pages, `Push failed: ${short(error)}`)
        }
        return await finish(pages)
      }
      const runner = capture || (await import('../capture/capture.js')).runCapture
      try {
        await runner({
          config,
          boardId: board.id,
          only: here,
          log,
          signal: combinedSignal,
        })
      } catch (error) {
        if (signal?.aborted || error?.code === 'capture_aborted') return await abandon({ ...failed })
        throw error
      }
      if (stopped) return
      if (signal?.aborted) return await abandon({ ...failed })
      const manifest = readManifest(config, board.id)
      const fresh = {}
      const pages = { ...failed }
      for (const id of here) {
        // Only this page's viewports in the config now, and only shots that are ok.
        const wanted = new Set(board.pages.find((page) => page.id === id)?.viewports || [])
        const entries = Object.entries(manifest?.pages?.[id] || {}).filter(([viewport]) => wanted.has(viewport))
        const ok = entries.filter(([, entry]) => entry?.status === 'ok').map(([viewport]) => viewport)
        if (ok.length) {
          fresh[id] = ok
          const missing = [...wanted].filter((size) => !ok.includes(size))
          if (missing.length)
            pages[id] = {
              state: 'failed',
              error: `Updated ${ok.join(', ')}. Failed to update ${missing.join(', ')}. Retry this page.`.slice(0, 200),
            }
        } else
          pages[id] = {
            state: 'failed',
            error: String(entries.find(([, entry]) => entry?.error)?.[1]?.error || 'Capture failed').slice(0, 200),
          }
      }
      if (!Object.keys(fresh).length) return await finish(pages, 'No page was captured.')
      // Cancelled on the board, or stopped here, while it captured: nothing is pushed.
      if (stopped) return
      if (signal?.aborted) return await abandon(pages)
      if (mode === 'capture-and-checks') {
        const checksRunner = checks || (await import('../checks/runner.js')).runChecks
        try {
          await checksRunner({
            config,
            boardId: board.id,
            only: Object.keys(fresh),
            seo,
            limit: Math.max(20, Object.keys(fresh).length * 4),
            log,
            signal: combinedSignal,
          })
        } catch (error) {
          if (signal?.aborted || cancellation.signal.aborted) return await abandon(pages)
          log(`recapture ${job.id}: checks warning (${short(error)})`)
        }
        if (stopped) return
        if (signal?.aborted) return await abandon(pages)
        try {
          await (pushWithChecks || pushBoard)({ config, board, remote, includeChecks: true, out: log })
          for (const id of Object.keys(fresh)) pages[id] ??= { state: 'done' }
        } catch (error) {
          for (const id of Object.keys(fresh)) pages[id] = { state: 'failed', error: `Push failed: ${short(error)}` }
          return await finish(pages, `Push failed: ${short(error)}`)
        }
        return await finish(pages)
      }
      // Deliver any per-page capture failures before pushPages commits and seals the job,
      // otherwise commitPush marks unreported pages with generic "Not captured".
      if (Object.keys(pages).length) {
        await report(pages)
        if (stopped) return
        if (signal?.aborted) return await abandon(pages)
      }
      try {
        await (push || pushPages)({ config, board, remote, pages: fresh, out: log, recaptureJob: { id: job.id, lease } })
        for (const id of Object.keys(fresh)) pages[id] ??= { state: 'done' }
      } catch (error) {
        for (const id of Object.keys(fresh)) pages[id] = { state: 'failed', error: `Push failed: ${short(error)}` }
        return await finish(pages, `Push failed: ${short(error)}`)
      }
      return await finish(pages)
    } catch (error) {
      log(`recapture ${job.id}: ${short(error)}`)
      return await finish({}, short(error))
    } finally {
      clearInterval(timer)
      await queue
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
      running = run(job, signal).finally(() => {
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
    try {
      await sleep(pollMs, undefined, { signal, ref: false })
    } catch (error) {
      if (error.name !== 'AbortError') throw error
    }
  }
}
