// The recapture job's state machine (src/shared/recapture-job.js): the one
// transition table, and the guard every writer goes through.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  ACTIVE_STATES,
  JOB_STATES,
  RECAPTURE,
  TERMINAL_STATES,
  TRANSITIONS,
  finishEvent,
  newJob,
  nextState,
  overdue,
  publicJob,
  step,
} from '../src/shared/recapture-job.js'

const T0 = Date.parse('2026-12-11T10:00:00.000Z')
const LEASE = 'a'.repeat(48)
const fresh = () =>
  newJob({ id: 'rj_' + '0'.repeat(24), board: 'sample', pages: ['home', 'pricing'], by: { userId: 'u1', name: 'Pia' }, at: T0 })
const claimed = () => step(fresh(), 'claim', { by: { tokenId: 'tk1', name: 'Builder' }, lease: LEASE }, T0 + 1000).job

test('the transition table: every state listed, terminal states have no way out', () => {
  assert.deepEqual(Object.keys(TRANSITIONS).sort(), [...JOB_STATES].sort())
  for (const state of TERMINAL_STATES) assert.deepEqual(Object.keys(TRANSITIONS[state]), [])
  for (const state of ACTIVE_STATES) {
    assert.equal(nextState(state, 'cancel'), 'cancelled')
    assert.equal(nextState(state, 'expire'), 'expired')
  }
  // Every target is a state.
  for (const events of Object.values(TRANSITIONS)) for (const to of Object.values(events)) assert.ok(JOB_STATES.includes(to))
  // Only a queued job can be claimed or merged into; only a claimed one reports.
  assert.equal(nextState('queued', 'claim'), 'claimed')
  assert.equal(nextState('claimed', 'claim'), null)
  assert.equal(nextState('capturing', 'claim'), null)
  assert.equal(nextState('queued', 'progress'), null)
  assert.equal(nextState('claimed', 'merge'), null)
  assert.equal(nextState('claimed', 'progress'), 'capturing')
  assert.equal(nextState('capturing', 'succeed'), 'done')
  assert.equal(nextState('capturing', 'fail'), 'failed')
})

test('queued -> claimed -> capturing -> done, with page states moving forward only', () => {
  let job = fresh()
  assert.equal(job.state, 'queued')
  assert.deepEqual(job.pages.home, { state: 'waiting', error: null })
  job = claimed()
  assert.equal(job.state, 'claimed')
  assert.equal(job.claimedBy.tokenId, 'tk1')
  assert.equal(job.leaseExpiresAt, new Date(T0 + 1000 + RECAPTURE.leaseMs).toISOString())
  let result = step(job, 'progress', { tokenId: 'tk1', lease: LEASE, pages: { home: { state: 'capturing' } } }, T0 + 2000)
  assert.ok(result.ok)
  job = result.job
  assert.equal(job.state, 'capturing')
  assert.equal(job.pages.home.state, 'capturing')
  result = step(job, 'progress', { tokenId: 'tk1', lease: LEASE, pages: { home: { state: 'done' }, nope: { state: 'done' } } }, T0 + 3000)
  job = result.job
  assert.equal(job.pages.home.state, 'done')
  assert.equal(job.pages.nope, undefined, 'a page not in the job is ignored')
  // done is final for a page: a later "capturing" does not move it back.
  job = step(job, 'progress', { tokenId: 'tk1', lease: LEASE, pages: { home: { state: 'capturing' } } }, T0 + 4000).job
  assert.equal(job.pages.home.state, 'done')
  assert.equal(finishEvent(job, {}), 'succeed')
  job = step(job, 'succeed', { tokenId: 'tk1', lease: LEASE, pages: {} }, T0 + 5000).job
  assert.equal(job.state, 'done')
  // What was never reported did not land.
  assert.deepEqual(job.pages.pricing, { state: 'failed', error: 'Not captured' })
  assert.equal(job.lease, null)
  const view = publicJob(job)
  assert.equal(view.done, 1)
  assert.equal(view.failed, 1)
  assert.equal(view.total, 2)
  assert.equal(view.lease, undefined)
  assert.equal(JSON.stringify(view).includes('tk1'), false, 'no token id on the board')
})

test('a second claim is refused; only the lease holder reports', () => {
  const job = claimed()
  assert.equal(step(job, 'claim', { by: { tokenId: 'tk2' }, lease: 'b'.repeat(48) }, T0 + 2000).code, 'bad_transition')
  assert.equal(step(job, 'progress', { tokenId: 'tk2', lease: LEASE }, T0 + 2000).code, 'not_your_job')
  assert.equal(step(job, 'progress', { tokenId: 'tk1', lease: 'c'.repeat(48) }, T0 + 2000).code, 'not_your_job')
  assert.equal(step(job, 'succeed', { tokenId: 'tk1' }, T0 + 2000).code, 'not_your_job')
})

test('leases expire: a silent machine cannot report after its lease, and the job expires', () => {
  const job = claimed()
  const late = T0 + 1000 + RECAPTURE.leaseMs
  assert.equal(overdue(job, late - 1), false)
  assert.equal(overdue(job, late), true)
  assert.equal(step(job, 'progress', { tokenId: 'tk1', lease: LEASE }, late).code, 'lease_expired')
  const expired = step(job, 'expire', {}, late).job
  assert.equal(expired.state, 'expired')
  assert.equal(expired.error, 'The agent stopped answering.')
  // A queued job nobody takes expires too.
  assert.equal(overdue(fresh(), T0 + RECAPTURE.queuedMs - 1), false)
  assert.equal(overdue(fresh(), T0 + RECAPTURE.queuedMs), true)
  assert.equal(step(fresh(), 'expire', {}, T0 + RECAPTURE.queuedMs).job.error, 'No agent picked it up.')
  // A report renews the lease.
  const renewed = step(job, 'progress', { tokenId: 'tk1', lease: LEASE }, late - 10).job
  assert.equal(overdue(renewed, late + 10), false)
})

test('after cancel or expiry every late report is refused, never applied', () => {
  for (const end of ['cancel', 'expire']) {
    const ended = step(claimed(), end, { by: { userId: 'u1', name: 'Pia' } }, T0 + 2000).job
    assert.ok(TERMINAL_STATES.includes(ended.state))
    for (const event of ['progress', 'succeed', 'fail', 'claim', 'merge', 'cancel', 'expire']) {
      const result = step(ended, event, { tokenId: 'tk1', lease: LEASE, pages: { home: { state: 'done' } } }, T0 + 3000)
      assert.equal(result.ok, false)
      assert.equal(result.code, 'job_ended')
    }
    // Never "done" from a late report: cancelled pages stay as they were; expired ones failed, with why.
    assert.equal(ended.pages.home.state, end === 'cancel' ? 'waiting' : 'failed')
    if (end === 'expire') assert.equal(ended.pages.home.error, 'The agent stopped answering.')
  }
})

test('merge adds pages to a queued job only, within the cap', () => {
  const merged = step(fresh(), 'merge', { pages: ['home', 'app'] }, T0 + 1).job
  assert.deepEqual(Object.keys(merged.pages), ['home', 'pricing', 'app'])
  assert.equal(step(claimed(), 'merge', { pages: ['pricing'] }, T0 + 2).ok, false)
  const many = Array.from({ length: RECAPTURE.pagesMax }, (_, i) => `p${i}`)
  assert.equal(step(fresh(), 'merge', { pages: many }, T0 + 1).code, 'too_many_pages')
})

test('a failed end: no page landed', () => {
  const job = claimed()
  assert.equal(finishEvent(job, { home: { state: 'failed', error: 'timeout' } }), 'fail')
  const failed = step(
    job,
    'fail',
    { tokenId: 'tk1', lease: LEASE, pages: { home: { state: 'failed', error: 'timeout\nat x' } }, error: 'boom' },
    T0 + 2000,
  ).job
  assert.equal(failed.state, 'failed')
  assert.equal(failed.pages.home.error, 'timeout at x')
  assert.equal(failed.pages.pricing.error, 'boom')
})
