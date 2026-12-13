// Recapture jobs on a hosted server (the state machine is
// src/shared/recapture-job.js; this keeps the jobs and asks its guard for
// every change). In memory only, on purpose: a job lives for minutes, and a
// restart ends it (the machine's next report gets 404 and it stops; the
// board shows nothing running and the person asks again).
//
// One active job per project. A second request for the same board while
// the first is still queued merges into it; any other second request is
// refused with what is running.
//
// Expiry is checked on every read and write (settle): a job past its
// deadline is expired before anyone sees it, so no job can stay queued,
// claimed or capturing forever, whether or not anyone looks.
//
// Two machines never both hold one job: a claim is a synchronous
// compare-and-set (the job must still be queued), and every later report
// must carry the lease secret the claim returned, from the same token.
//
// Which machines are ready: those that asked for work in the last readyMs
// (their token's name and the boards they have), per project.

import { randomBytes } from 'node:crypto'
import { RECAPTURE, finishEvent, isActive, leaseCheck, newJob, overdue, publicJob, step } from '../shared/recapture-job.js'
import { HttpError } from './http.js'

const PROJECTS_MAX = 20_000
const READY_PER_PROJECT = 20

export function createRecaptureJobs({ now = () => new Date(), limits = RECAPTURE } = {}) {
  // `${ws}:${project}` -> { active, last }
  const projects = new Map()
  // `${ws}:${project}` -> Map(tokenId -> { name, boards, at })
  const ready = new Map()
  const key = (ws, project) => `${ws}:${project}`
  const at = () => now().getTime()

  function slot(ws, project) {
    const id = key(ws, project)
    let entry = projects.get(id)
    if (!entry) {
      entry = { active: null, last: null }
      projects.set(id, entry)
      if (projects.size > PROJECTS_MAX) {
        // Oldest first: drop one with nothing running.
        for (const [other, value] of projects)
          if (other !== id && !isActive(value.active)) {
            projects.delete(other)
            break
          }
      }
    }
    return entry
  }

  // Moves the active job on through the guard; an ended job becomes `last`.
  function apply(entry, event, input = {}) {
    const result = step(entry.active, event, input, at(), limits)
    if (!result.ok) return result
    entry.active = result.job
    if (!isActive(entry.active)) {
      entry.last = entry.active
      entry.active = null
    }
    return result
  }

  // Expires what is past its deadline, and forgets an ended job after keepMs.
  function settle(entry) {
    if (entry.active && overdue(entry.active, at(), limits)) apply(entry, 'expire')
    if (entry.last && at() - Date.parse(entry.last.endedAt || entry.last.updatedAt) > limits.keepMs) entry.last = null
    return entry
  }

  function readyOf(ws, project) {
    const list = ready.get(key(ws, project))
    if (!list) return []
    const fresh = []
    for (const [tokenId, item] of list) {
      if (at() - item.at > limits.readyMs) list.delete(tokenId)
      else fresh.push(item)
    }
    if (!list.size) ready.delete(key(ws, project))
    return fresh
  }

  function markReady(ws, project, tokenId, name, boards) {
    const id = key(ws, project)
    if (!ready.has(id)) {
      ready.set(id, new Map())
      // Bounded like the jobs: the project that asked longest ago goes first.
      if (ready.size > PROJECTS_MAX) ready.delete(ready.keys().next().value)
    }
    const list = ready.get(id)
    list.delete(tokenId)
    list.set(tokenId, { name: String(name || 'agent').slice(0, 80), boards, at: at() })
    while (list.size > READY_PER_PROJECT) list.delete(list.keys().next().value)
  }

  const refuse = (result, status = 409) => {
    throw new HttpError(status, result.code, result.message, result.state ? { state: result.state } : null)
  }

  return {
    // What the board shows: the board's job (running, or ended a moment ago)
    // and the machines ready to take one for it.
    view(ws, project, board) {
      const entry = settle(slot(ws, project))
      const job = entry.active?.board === board ? entry.active : entry.last?.board === board ? entry.last : null
      const other = entry.active && entry.active.board !== board ? entry.active : null
      return {
        job: publicJob(job),
        // Another board of the project holds the one active slot.
        otherBoard: other ? { board: other.board, total: Object.keys(other.pages).length } : null,
        agents: readyOf(ws, project)
          .filter((item) => !item.boards || item.boards.includes(board))
          .map((item) => ({ name: item.name })),
      }
    },

    // A person asks. -> { job, merged }. Throws HttpError.
    request(ws, project, board, pages, by, { mode = 'capture', seo = false } = {}) {
      const entry = settle(slot(ws, project))
      if (entry.active) {
        if (
          entry.active.board === board &&
          entry.active.state === 'queued' &&
          (entry.active.mode || 'capture') === mode &&
          Boolean(entry.active.seo) === Boolean(seo)
        ) {
          const result = apply(entry, 'merge', { pages })
          if (!result.ok) refuse(result, result.code === 'too_many_pages' ? 400 : 409)
          return { job: publicJob(entry.active), merged: true }
        }
        const running = publicJob(entry.active)
        const where = entry.active.board === board ? '' : ` on board "${entry.active.board}"`
        const label = running.mode === 'checks' ? 'A checks run' : 'A recapture'
        throw new HttpError(
          409,
          'recapture_running',
          `${label} is already running${where} (${running.done} of ${running.total} pages). Wait for it or cancel it.`,
          { job: running },
        )
      }
      entry.active = newJob({ id: `rj_${randomBytes(12).toString('hex')}`, board, pages, by, at: at(), mode, seo })
      return { job: publicJob(entry.active), merged: false }
    },

    cancel(ws, project, board, id, by) {
      const entry = settle(slot(ws, project))
      if (!entry.active || entry.active.board !== board) throw new HttpError(404, 'no_recapture', 'No recapture is running on this board.')
      if (entry.active.id !== id)
        throw new HttpError(409, 'job_ended', 'That recapture has already ended. Refresh to see the latest status.')
      const result = apply(entry, 'cancel', { by })
      if (!result.ok) refuse(result)
      return publicJob(result.job)
    },

    // A machine asks for work, naming the boards it can capture (null: any).
    // -> the job with its lease, or null.
    claim(ws, project, { tokenId, name, boards = null }) {
      markReady(ws, project, tokenId, name, boards)
      const entry = settle(slot(ws, project))
      const job = entry.active
      if (!job || job.state !== 'queued' || (boards && !boards.includes(job.board))) return null
      const lease = randomBytes(24).toString('hex')
      const result = apply(entry, 'claim', { by: { tokenId, name }, lease })
      if (!result.ok) return null
      return { ...publicJob(result.job), pageIds: Object.keys(result.job.pages), lease, leaseExpiresAt: result.job.leaseExpiresAt }
    },

    // The machine's reports. A job that ended (or was never this project's)
    // answers 409 job_ended / 404, so the machine stops.
    progress(ws, project, jobId, { tokenId, lease, pages }) {
      const entry = settle(slot(ws, project))
      if (entry.active?.id !== jobId) return gone(entry, jobId)
      const result = apply(entry, 'progress', { tokenId, lease, pages })
      if (!result.ok) refuse(result)
      return { state: result.job.state, leaseExpiresAt: result.job.leaseExpiresAt, cancel: false }
    },

    finish(ws, project, jobId, { tokenId, lease, pages, error }) {
      const entry = settle(slot(ws, project))
      // The upload already finished this job. A late acknowledgement cannot change its outcome.
      if (entry.last?.id === jobId && entry.last.committed && entry.last.claimedBy?.tokenId === tokenId) return publicJob(entry.last)
      if (entry.active?.id !== jobId) return gone(entry, jobId)
      // Done when any page landed (merged with what it reported before), else failed.
      const event = finishEvent(entry.active, pages)
      const result = apply(entry, event, { tokenId, lease, pages, error })
      if (!result.ok) refuse(result)
      return publicJob(result.job)
    },

    // A page push the running job pays for, not the token's hourly push
    // budget: one per job, only by the machine holding its lease.
    // -> true when this push is the job's.
    spendPush(ws, project, jobId, { tokenId, lease }) {
      const entry = settle(slot(ws, project))
      const job = entry.active
      if (job?.id !== jobId || job.pushed || !leaseCheck(job, { tokenId, lease }, at()).ok) return false
      entry.active = { ...job, pushed: true }
      return true
    },

    // Roll back spendPush when pushes.start() fails before opening a push row,
    // so validation or board-contention errors do not strand the active job.
    releasePush(ws, project, jobId, { tokenId, lease }) {
      const entry = slot(ws, project)
      const job = entry.active
      if (job?.id === jobId && job.pushed && job.claimedBy?.tokenId === tokenId && job.lease === lease)
        entry.active = { ...job, pushed: false }
    },

    // A lease belongs to one job for its entire life. Never store the lease on disk.
    // Both checks and the board swap run synchronously, so Cancel cannot interleave.
    commitPush(ws, project, id, board, tokenId, pages, commit) {
      const entry = settle(slot(ws, project))
      const job = entry.active
      if (job?.id !== id || !job.pushed || job.board !== board || job.claimedBy?.tokenId !== tokenId)
        throw new HttpError(409, 'job_ended', 'This recapture is no longer active. Nothing was published.')
      // Prepare the terminal transition while the lease is valid. Publish it only
      // after the synchronous swap succeeds, even if the response is lost.
      if (Object.keys(pages).some((page) => !Object.hasOwn(job.pages, page)))
        throw new HttpError(409, 'unknown_page', 'Recapture pages changed.')
      const terminal = step(job, finishEvent(job, pages), { tokenId, lease: job.lease, pages }, at(), limits)
      if (!terminal.ok) refuse(terminal)
      const result = commit()
      entry.last = { ...terminal.job, committed: true }
      entry.active = null
      return result
    },

    // Tests and the close of the server.
    clear() {
      projects.clear()
      ready.clear()
    },
  }

  function gone(entry, jobId) {
    if (entry.last?.id === jobId)
      throw new HttpError(409, 'job_ended', `This recapture already ended (${entry.last.state}).`, { state: entry.last.state })
    throw new HttpError(404, 'unknown_job', 'No such recapture.')
  }
}
