import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { loadConfig } from '../src/config.js'
import { createRecaptureJobs } from '../src/hosted/recapture-jobs.js'
import { createRecaptureWorker } from '../src/remote/recapture-worker.js'
import { createRemote, pushDefinition, pushFiles } from '../src/remote/remote.js'
import { SAMPLE, tempDir } from './helpers.js'
import { createProject, createToken, signUp, startHostedServer, writeLocalCaptures } from './hosted-helpers.js'

async function pushBoardWithConfig(remote, config, boardId = 'sample') {
  const board = config.boards.find((b) => b.id === boardId)
  writeLocalCaptures(config, boardId)
  const started = await remote.startPush(pushDefinition(config, board))
  for (const [area, name, file] of pushFiles(config, board)) await remote.pushFile(started.id, area, name, fs.readFileSync(file))
  const manifest = JSON.parse(fs.readFileSync(path.join(config.outputDir, boardId, 'captures', 'manifest.json'), 'utf8'))
  return remote.commitPush(started.id, { manifest, variants: [] })
}

test('hosted team boards support member and token API journey CRUD while protecting config journeys', async (t) => {
  const hosted = await startHostedServer('release-170-journeys')
  t.after(() => hosted.close())

  const dir = tempDir('release-170-config')
  const configFile = path.join(dir, 'shapewall.config.json')
  const raw = structuredClone(SAMPLE)
  raw.journeys = [{ id: 'config-flow', name: 'Config Flow', steps: ['home', 'pricing'] }]
  fs.writeFileSync(configFile, JSON.stringify(raw, null, 2))
  const config = loadConfig(configFile)

  const owner = await signUp(hosted, { handle: 'owner', displayName: 'Owner' })
  const project = await createProject(owner, owner.workspaceId, 'JourneysApp')
  const pushToken = await createToken(owner, owner.workspaceId, project.id, ['read', 'reply', 'push'])
  const remote = createRemote({ origin: hosted.origin, token: pushToken })
  await pushBoardWithConfig(remote, config, 'sample')

  const boardBase = `/w/${owner.workspaceId}/p/${project.id}/api`
  // Member creates a board journey
  const created = await owner.browser.post(`${boardBase}/boards/sample/journeys`, {
    name: 'Sign up flow',
    description: 'Landing to pricing to app',
    steps: ['home', 'pricing', 'app'],
  })
  assert.equal(created.status, 201, created.text)
  assert.equal(created.json.journey.id, 'sign-up-flow')
  assert.equal(created.json.journey.source, 'board')

  // Config-defined journey stays read-only
  const configEdit = await owner.browser.call('PATCH', `${boardBase}/boards/sample/journeys/config-flow`, {
    body: { name: 'Hacked' },
  })
  assert.equal(configEdit.status, 409)
  assert.equal(configEdit.json.error.code, 'config_journey')

  // Token API / remote client can list, create, update, and delete board journeys
  const listed = await remote.journeys('sample')
  assert.deepEqual(
    listed.journeys.map((j) => j.id),
    ['config-flow', 'sign-up-flow'],
  )

  const aiCreated = await remote.createJourney('sample', {
    name: 'AI Discovered Flow',
    description: 'Mapped by agent from link graph',
    steps: ['home', 'app'],
  })
  assert.equal(aiCreated.journey.id, 'ai-discovered-flow')
  assert.equal(aiCreated.journey.source, 'board')

  const aiUpdated = await remote.updateJourney('sample', 'ai-discovered-flow', {
    name: 'AI Onboarding Flow',
    steps: ['home', 'pricing', 'app'],
  })
  assert.equal(aiUpdated.journey.name, 'AI Onboarding Flow')
  assert.deepEqual(aiUpdated.journey.steps, ['home', 'pricing', 'app'])

  // Board-authored journeys survive a subsequent whole-board push
  await pushBoardWithConfig(remote, config, 'sample')
  const afterPush = await remote.journeys('sample')
  assert.deepEqual(
    afterPush.journeys.map((j) => j.id),
    ['config-flow', 'sign-up-flow', 'ai-discovered-flow'],
  )

  const deleted = await remote.deleteJourney('sample', 'ai-discovered-flow')
  assert.equal(deleted.ok, true)
  const finalListed = await remote.journeys('sample')
  assert.deepEqual(
    finalListed.journeys.map((j) => j.id),
    ['config-flow', 'sign-up-flow'],
  )
})

test('hosted recapture jobs support checks and capture-and-checks modes through jobs store and worker', async () => {
  const jobs = createRecaptureJobs()
  const { job } = jobs.request('ws_1', 'pr_1', 'main', ['home', 'pricing'], { userId: 'u_1', name: 'Dan' }, { mode: 'checks', seo: true })
  assert.equal(job.mode, 'checks')
  assert.equal(job.seo, true)

  // A different mode does not merge into a queued checks job
  assert.throws(() => jobs.request('ws_1', 'pr_1', 'main', ['app'], { userId: 'u_1', name: 'Dan' }, { mode: 'capture', seo: false }), {
    code: 'recapture_running',
  })

  const claimed = jobs.claim('ws_1', 'pr_1', { tokenId: 'tok_1', name: 'Runner', boards: ['main'] })
  assert.equal(claimed.mode, 'checks')
  assert.equal(claimed.seo, true)

  const checksCalls = []
  const pushWithChecksCalls = []
  const finished = []
  const fakeRemote = {
    async claimRecapture() {
      return { job: claimed }
    },
    async recaptureProgress(id, body) {
      jobs.progress('ws_1', 'pr_1', id, { tokenId: 'tok_1', ...body })
    },
    async finishRecapture(id, body) {
      const done = jobs.finish('ws_1', 'pr_1', id, { tokenId: 'tok_1', ...body })
      finished.push(done)
    },
  }
  const fakeConfig = {
    boards: [
      {
        id: 'main',
        pages: [
          { id: 'home', viewports: ['desktop'] },
          { id: 'pricing', viewports: ['desktop'] },
        ],
      },
    ],
  }
  const worker = createRecaptureWorker({
    remote: fakeRemote,
    config: fakeConfig,
    checks: async (opts) => {
      checksCalls.push(opts)
      return { ok: true, total: 2, failed: 0 }
    },
    pushWithChecks: async (opts) => {
      pushWithChecksCalls.push(opts)
      return { files: 4, checks: 2 }
    },
  })
  const took = await worker.tick()
  assert.equal(took, claimed.id)
  assert.equal(checksCalls.length, 1)
  assert.deepEqual(checksCalls[0].only, ['home', 'pricing'])
  assert.equal(checksCalls[0].seo, true)
  assert.equal(pushWithChecksCalls.length, 1)
  assert.equal(pushWithChecksCalls[0].includeChecks, true)
  assert.equal(finished.length, 1)
  assert.equal(finished[0].state, 'done')
  assert.equal(finished[0].done, 2)
})
