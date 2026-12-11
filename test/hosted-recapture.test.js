// Recapture from a hosted board (src/hosted/board-recapture.js,
// recapture-jobs.js): members ask, a machine with the push scope claims,
// reports and ends the job; leases expire; a second claim is refused; a
// cancelled job ignores late reports; viewers and tokens without push are
// refused; the request is audited. And the machine's side
// (src/remote/recapture-worker.js) against a real server.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { loadConfig } from '../src/config.js'
import { RECAPTURE } from '../src/shared/recapture-job.js'
import { pushBoard } from '../src/remote/cli.js'
import { createRemote } from '../src/remote/remote.js'
import { createRecaptureWorker } from '../src/remote/recapture-worker.js'
import { createProject, createToken, invite, signUp, startHostedServer, tokenCall, writeLocalCaptures } from './hosted-helpers.js'
import { SAMPLE, tempDir } from './helpers.js'

let hosted
let owner
let viewer
let project
let pusher
let second
let reader
let config
let clock = Date.parse('2026-12-11T10:00:00.000Z')
const board = () => `/w/${owner.workspaceId}/p/${project.id}/api/boards/sample/recapture`
const ask = (pages, who = owner) => who.browser.post(board(), { pages })
const view = (who = owner) => who.browser.get(board())
const claim = (token = pusher, boards = undefined) =>
  tokenCall(hosted, token, 'POST', '/api/v1/recapture/claim', { body: boards ? { boards } : {} })
const progress = (id, lease, pages = {}, token = pusher) =>
  tokenCall(hosted, token, 'POST', `/api/v1/recapture/${id}/progress`, { body: { lease, pages } })
const finish = (id, lease, pages = {}, token = pusher) =>
  tokenCall(hosted, token, 'POST', `/api/v1/recapture/${id}/finish`, { body: { lease, pages } })
const cancel = () => owner.browser.post(`${board()}/cancel`, {})

before(async () => {
  hosted = await startHostedServer('hosted-recapture', { now: () => new Date(clock) })
  owner = await signUp(hosted, { handle: 'pia', displayName: 'Pia' })
  project = await createProject(owner, owner.workspaceId, 'Lumen')
  pusher = await createToken(owner, owner.workspaceId, project.id, ['read', 'push'])
  second = await createToken(owner, owner.workspaceId, project.id, ['read', 'push'])
  reader = await createToken(owner, owner.workspaceId, project.id, ['read', 'reply'])
  viewer = await signUp(hosted, { handle: 'vic', invite: await invite(owner, owner.workspaceId, 'viewer') })
  const dir = tempDir('hosted-recapture-machine')
  fs.writeFileSync(path.join(dir, 'shapewall.config.json'), JSON.stringify(SAMPLE))
  config = loadConfig(path.join(dir, 'shapewall.config.json'))
  writeLocalCaptures(config, 'sample')
  await pushBoard({ config, board: config.boards[0], remote: createRemote({ origin: hosted.origin, token: pusher }) })
})
after(() => hosted?.close())

test('no machine ready: the board says so; a viewer and a bad page list are refused', async () => {
  let result = await view()
  assert.equal(result.status, 200)
  assert.equal(result.json.job, null)
  assert.deepEqual(result.json.agents, [])
  result = await ask(['home'], viewer)
  assert.equal(result.status, 403)
  result = await ask([])
  assert.equal(result.status, 400)
  result = await ask(['home', 'nope'])
  assert.equal(result.status, 400)
  assert.equal(result.json.error.code, 'unknown_page')
  result = await ask(Array.from({ length: RECAPTURE.pagesMax + 1 }, (_, i) => `p${i}`))
  assert.equal(result.json.error.code, 'too_many_pages')
  result = await ask('home')
  assert.equal(result.status, 400)
})

test('a token without push cannot claim; a ready machine shows on the board', async () => {
  let result = await claim(reader)
  assert.equal(result.status, 403)
  assert.equal(result.json.error.code, 'missing_scope')
  result = await claim(pusher)
  assert.equal(result.status, 200)
  assert.equal(result.json.job, null)
  result = await view()
  assert.deepEqual(result.json.agents, [{ name: 'agent' }])
  // A machine that has other boards only is not ready for this one.
  clock += RECAPTURE.readyMs + 1
  await claim(pusher, ['other'])
  assert.deepEqual((await view()).json.agents, [])
})

test('the lifecycle: queued, merged, claimed once, progress, done; audited', async () => {
  let result = await ask(['home'])
  assert.equal(result.status, 201)
  const id = result.json.job.id
  assert.equal(result.json.job.state, 'queued')
  // A second ask while it waits merges.
  result = await ask(['home', 'pricing'])
  assert.equal(result.status, 200)
  assert.equal(result.json.merged, true)
  assert.equal(result.json.job.total, 2)
  // A machine for another board does not get it.
  assert.equal((await claim(pusher, ['other'])).json.job, null)
  const first = await claim(pusher)
  assert.equal(first.json.job.id, id)
  assert.deepEqual(first.json.job.pageIds, ['home', 'pricing'])
  const lease = first.json.job.lease
  // Two machines never both hold it.
  assert.equal((await claim(second)).json.job, null)
  // Once claimed, a new ask is refused with what runs.
  result = await ask(['home'])
  assert.equal(result.status, 409)
  assert.equal(result.json.error.code, 'recapture_running')
  assert.match(result.json.error.message, /0 of 2 pages/)
  // Only the holder reports.
  result = await progress(id, lease, {}, second)
  assert.equal(result.status, 409)
  assert.equal(result.json.error.code, 'not_your_job')
  result = await progress(id, 'f'.repeat(48))
  assert.equal(result.json.error.code, 'not_your_job')
  result = await progress(id, lease, { home: { state: 'capturing' }, pricing: { state: 'capturing' } })
  assert.equal(result.status, 200)
  assert.equal(result.json.state, 'capturing')
  result = await progress(id, lease, { home: { state: 'done' } })
  let board = (await view()).json.job
  assert.equal(board.state, 'capturing')
  assert.equal(board.done, 1)
  assert.equal(board.agent.name, 'agent')
  assert.equal(JSON.stringify(board).includes(lease), false)
  result = await finish(id, lease, { pricing: { state: 'failed', error: 'Timed out' } })
  assert.equal(result.status, 200)
  assert.equal(result.json.job.state, 'done')
  board = (await view()).json.job
  assert.deepEqual(board.pages.pricing, { state: 'failed', error: 'Timed out' })
  // Late reports after the end are refused.
  result = await progress(id, lease, { pricing: { state: 'done' } })
  assert.equal(result.status, 409)
  assert.equal(result.json.error.code, 'job_ended')
  // Audited.
  const actions = hosted.db
    .prepare("SELECT action FROM audit_log WHERE action LIKE 'recapture_%' ORDER BY rowid")
    .all()
    .map((row) => row.action)
  assert.deepEqual(actions.slice(0, 4), ['recapture_requested', 'recapture_requested', 'recapture_claimed', 'recapture_finished'])
})

test('a lease that runs out expires the job; the silent machine is refused after', async () => {
  const asked = await ask(['home'])
  assert.equal(asked.status, 201)
  const job = (await claim()).json.job
  clock += RECAPTURE.leaseMs + 1
  let result = await view()
  assert.equal(result.json.job.state, 'expired')
  result = await progress(job.id, job.lease, { home: { state: 'done' } })
  assert.equal(result.status, 409)
  assert.equal(result.json.error.code, 'job_ended')
  // The slot is free again.
  assert.equal((await ask(['home'])).status, 201)
  // An unclaimed job expires too.
  clock += RECAPTURE.queuedMs + 1
  assert.equal((await view()).json.job.state, 'expired')
})

test('cancel ends the job; later reports are ignored', async () => {
  await ask(['home', 'pricing'])
  const job = (await claim()).json.job
  let result = await cancel()
  assert.equal(result.status, 200)
  assert.equal(result.json.job.state, 'cancelled')
  result = await progress(job.id, job.lease, { home: { state: 'done' } })
  assert.equal(result.status, 409)
  assert.equal((await view()).json.job.pages.home.state, 'waiting')
  result = await cancel()
  assert.equal(result.status, 404)
  assert.equal((await viewer.browser.post(`${board()}/cancel`, {})).status, 403)
  const ids = await tokenCall(hosted, pusher, 'POST', '/api/v1/recapture/nope/progress', { body: { lease: job.lease } })
  assert.equal(ids.status, 404)
})

test('the machine side: a worker claims, captures here, pushes those pages and ends the job', async () => {
  clock += RECAPTURE.keepMs + 1
  await ask(['pricing'])
  const remote = createRemote({ origin: hosted.origin, token: pusher })
  const captured = []
  const pushed = []
  const lines = []
  const worker = createRecaptureWorker({
    remote,
    config,
    log: (line) => lines.push(line),
    capture: async ({ only }) => {
      captured.push(...only)
      return { ok: true, total: only.length, failed: 0 }
    },
    push: async ({ pages }) => {
      pushed.push(pages)
      return { files: 1 }
    },
  })
  const took = await worker.tick()
  assert.match(took, /^rj_/)
  assert.deepEqual(captured, ['pricing'])
  assert.deepEqual(Object.keys(pushed[0]), ['pricing'])
  const job = (await view()).json.job
  assert.equal(job.state, 'done')
  assert.equal(job.pages.pricing.state, 'done')
  // No job: nothing runs.
  assert.equal(await worker.tick(), null)
})

test('the machine side: a job cancelled while it captures is not pushed', async () => {
  await ask(['home'])
  const remote = createRemote({ origin: hosted.origin, token: pusher })
  const pushed = []
  const worker = createRecaptureWorker({
    remote,
    config,
    heartbeatMs: 20,
    capture: async () => {
      await cancel()
      await new Promise((resolve) => setTimeout(resolve, 80))
      return { ok: true, total: 1, failed: 0 }
    },
    push: async ({ pages }) => pushed.push(pages),
  })
  await worker.tick()
  assert.deepEqual(pushed, [])
  assert.equal((await view()).json.job.state, 'cancelled')
})

test('the machine side: a token without push turns the worker off', async () => {
  const worker = createRecaptureWorker({ remote: createRemote({ origin: hosted.origin, token: reader }), config })
  assert.equal(await worker.tick(), null)
  assert.match(worker.off, /push/)
})
