// Update status on the solo engine (src/hosted/solo/update.js): reports the
// daily npm release check only to the bound workspace's signed-in owner on
// this machine, and never exposes check/apply write endpoints.

import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test, { after } from 'node:test'
import { quietSqliteWarning } from '../src/hosted/db.js'
import { createProject, invite, signUp, startHostedServer } from './hosted-helpers.js'
import { bindSoloProject } from '../src/hosted/solo/binding.js'

quietSqliteWarning()

const servers = []
after(async () => {
  for (const server of servers) await server.close()
})

const bind = (hosted, projectId) =>
  bindSoloProject(hosted.db, { projectId, configPath: path.join(hosted.dataDir, 'shapewall.config.json') })

async function start(name, options, { bound = true } = {}) {
  const hosted = await startHostedServer(name, options)
  servers.push(hosted)
  const owner = await signUp(hosted, { handle: 'owner' })
  const project = await createProject(owner, owner.workspaceId, 'Solo update')
  if (bound && options?.solo) bind(hosted, project.id)
  const base = `/w/${owner.workspaceId}/p/${project.id}/api`
  return { hosted, owner, project, base, url: `${base}/app-update` }
}

test('a team server has only a read-only update status and no appUpdates feature', async () => {
  const { owner, base, url } = await start('solo-update-team')
  const status = await owner.browser.get(url)
  assert.equal(status.status, 200)
  assert.equal(status.json.release.state, 'off')
  assert.equal(status.json.release.install, 'hosted')
  for (const action of ['check', 'apply']) assert.equal((await owner.browser.post(`${url}/${action}`, {})).status, 404, action)
  const info = await owner.browser.get(`${base}/info`)
  assert.equal('soloFeatures' in info.json, false)
})

test('solo engine reports read-only update status to the bound owner on this machine', async () => {
  const { hosted, owner, base, url } = await start('solo-update-manual', { solo: { env: {} } })
  const info = await owner.browser.get(`${base}/info`)
  assert.equal(info.json.soloFeatures.appUpdates, true)
  const status = await owner.browser.get(url)
  assert.equal(status.status, 200)
  assert.equal(status.headers['cache-control'], 'no-store')
  assert.match(status.json.reason, /managed by the person who installed/)
  assert.equal(status.json.current.version, JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version)
  assert.deepEqual([status.json.release.state, status.json.release.install], ['off', 'hosted'])

  const consoleStatus = await owner.browser.get('/api/app-update')
  assert.equal(consoleStatus.status, 200)
  assert.deepEqual([consoleStatus.json.release.state, consoleStatus.json.release.install], ['off', 'hosted'])

  for (const action of ['check', 'apply']) assert.equal((await owner.browser.post(`${url}/${action}`, {})).status, 404, action)

  const member = await signUp(hosted, { handle: 'member', invite: await invite(owner, owner.workspaceId, 'member') })
  const memberStatus = await member.browser.get(url)
  assert.equal(memberStatus.status, 200)
  assert.equal(memberStatus.json.release, null)
})

test('solo engine withholds release status when read-only or unbound', async () => {
  const ro = await start('solo-update-ro', { solo: { env: {}, readOnly: true } })
  const roStatus = await ro.owner.browser.get(ro.url)
  assert.equal(roStatus.status, 200)
  assert.equal(roStatus.json.release, null)
  assert.equal(roStatus.json.reason, 'This board is read-only.')

  const unbound = await start('solo-update-unbound', { solo: { env: {} } }, { bound: false })
  const unboundStatus = await unbound.owner.browser.get(unbound.url)
  assert.equal(unboundStatus.status, 200)
  assert.equal(unboundStatus.json.release, null)
})
