// Self-update on the solo engine (src/hosted/solo/update.js, G10): the same
// router as local serve (src/update/routes.js), at the solo board's
// api/app-update, for the engine's signed-in owner on this machine only. A
// team server has no such route.

import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test, { after } from 'node:test'
import { quietSqliteWarning } from '../src/hosted/db.js'
import { createBrowser, createProject, invite, signUp, startHostedServer } from './hosted-helpers.js'
import { SAMPLE, tempDir } from './helpers.js'
import { bindSoloProject } from '../src/hosted/solo/binding.js'
import { loadConfig } from '../src/config.js'
import { soloOrigin } from '../src/hosted/solo/signin.js'

quietSqliteWarning()

const servers = []
after(async () => {
  for (const server of servers) await server.close()
})

function helper(source) {
  const dir = tempDir('solo-update-helper')
  const file = path.join(dir, 'update')
  fs.writeFileSync(file, `#!${process.execPath}\n${source}\n`, { mode: 0o700 })
  return file
}
const answer = (extra = {}) => JSON.stringify({ latest: { version: '9.9.9', revision: 'abcdef1234567' }, updateAvailable: true, ...extra })

// The solo binding names the project the engine serves (migration 24); the
// engine's start makes it (serve --engine hosted). bound: false leaves it out.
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

async function settled(browser, url) {
  for (let i = 0; i < 300; i++) {
    const response = await browser.get(url)
    if (response.json.job?.state !== 'running') return response.json
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  assert.fail('Update helper did not finish')
}

// A team server answers a read-only status (the "update available" signal,
// src/hosted/app-update.js), never a check or an apply.
test('a team server has only a read-only update status and no appUpdates feature', async () => {
  const { owner, base, url } = await start('solo-update-team')
  const status = await owner.browser.get(url)
  assert.equal(status.status, 200)
  assert.equal(status.json.supported, false)
  assert.equal(status.json.canUpdate, false)
  assert.equal(status.json.job, null)
  // Under test the background check is off unless a fixture registry is set.
  assert.equal(status.json.release.state, 'off')
  assert.equal(status.json.release.install, 'hosted')
  for (const action of ['check', 'apply']) assert.equal((await owner.browser.post(`${url}/${action}`, {})).status, 404, action)
  const info = await owner.browser.get(`${base}/info`)
  assert.equal('soloFeatures' in info.json, false)
})

test('without an installer helper the engine reports manual updates and never runs one', async () => {
  const { owner, base, url } = await start('solo-update-manual', { solo: { env: {} } })
  const info = await owner.browser.get(`${base}/info`)
  assert.equal(info.json.soloFeatures.appUpdates, true)
  const status = await owner.browser.get(url)
  assert.equal(status.status, 200)
  assert.equal(status.headers['cache-control'], 'no-store')
  assert.equal(status.json.supported, false)
  assert.equal(status.json.canUpdate, false)
  assert.match(status.json.reason, /managed by the person who installed/)
  assert.equal(status.json.current.version, JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version)
  // The engine's Console answers the read-only status too: the owner gets the check's state, Hosted steps.
  const consoleStatus = await owner.browser.get('/api/app-update')
  assert.equal(consoleStatus.status, 200)
  assert.deepEqual([consoleStatus.json.release.state, consoleStatus.json.release.install], ['off', 'hosted'])
  assert.equal(consoleStatus.json.canUpdate, false)
  const check = await owner.browser.post(`${url}/check`, {})
  assert.equal(check.status, 503)
  assert.equal(check.json.error.code, 'update_unsupported')
})

test('the owner on this machine checks and applies; the helper sees only the fixed action', async () => {
  const log = path.join(tempDir('solo-update-log'), 'calls')
  const file = helper(`
    import fs from 'node:fs'
    fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify(process.argv.slice(2)) + '\\n')
    console.log(${JSON.stringify(answer({ restartRequired: true }))})
  `)
  let restarts = 0
  const { hosted, owner, url } = await start('solo-update-owner', {
    solo: { env: {}, appUpdate: { helper: file, restartDelayMs: 0, onRestart: () => restarts++ } },
  })
  const before = await owner.browser.get(url)
  assert.equal(before.json.supported, true)
  assert.equal(before.json.canUpdate, true)
  assert.equal(before.json.reason, null)

  // Apply before a positive check is refused.
  const early = await owner.browser.post(`${url}/apply`, {})
  assert.equal(early.status, 409)
  assert.equal(early.json.error.code, 'update_not_available')

  const check = await owner.browser.post(`${url}/check`, {})
  assert.equal(check.status, 202)
  const checked = await settled(owner.browser, url)
  assert.equal(checked.job.state, 'succeeded')
  assert.equal(checked.updateAvailable, true)
  assert.equal(checked.latest.version, '9.9.9')
  assert.equal(restarts, 0, 'a check never restarts')

  const apply = await owner.browser.post(`${url}/apply`, {})
  assert.equal(apply.status, 202)
  assert.equal(hosted.app.locals.appUpdate.applying(), true)
  const applied = await settled(owner.browser, url)
  assert.equal(applied.job.state, 'succeeded')
  await hosted.app.locals.appUpdate.settled()
  for (let i = 0; i < 100 && !restarts; i++) await new Promise((resolve) => setTimeout(resolve, 10))
  assert.equal(restarts, 1, 'the installer opted in to a restart after a successful apply')
  assert.deepEqual(
    fs
      .readFileSync(log, 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line)),
    [['check'], ['apply']],
  )

  // A body is refused, as on a local board.
  const body = await owner.browser.post(`${url}/check`, { action: 'apply' })
  assert.equal(body.status, 400)
})

test('only the owner, on this machine, from the board page, may check or apply', async () => {
  const file = helper(`console.log(${JSON.stringify(answer())})`)
  const { hosted, owner, url } = await start('solo-update-who', { solo: { env: {}, appUpdate: { helper: file } } })

  // No session: the board API refuses before the update router.
  const anonymous = createBrowser(hosted.port, hosted.origin)
  assert.equal((await anonymous.get(url)).status, 401)
  assert.equal((await anonymous.post(`${url}/check`, {})).status, 401)

  // A member (a solo engine has none, but the role check holds).
  const memberInvite = await invite(owner, owner.workspaceId, 'member')
  const member = await signUp(hosted, { handle: 'member', invite: memberInvite })
  const memberStatus = await member.browser.get(url)
  assert.equal(memberStatus.status, 200)
  assert.equal(memberStatus.json.canUpdate, false)
  const memberCheck = await member.browser.post(`${url}/check`, {})
  assert.equal(memberCheck.status, 403)
  assert.equal(memberCheck.json.error.code, 'update_forbidden')

  // Through a proxy or tunnel (proxy headers): not this machine.
  for (const header of ['X-Forwarded-For', 'X-Forwarded-Host', 'Forwarded']) {
    const proxied = await owner.browser.post(`${url}/check`, {}, { headers: { [header]: '203.0.113.9' } })
    assert.equal(proxied.status, 403, header)
    assert.equal(proxied.json.error.code, 'update_forbidden', header)
    const status = await owner.browser.get(url, { headers: { [header]: '203.0.113.9' } })
    assert.equal(status.json.canUpdate, false, header)
  }

  // Another site's page (cross-origin write) is refused: either by the
  // engine's own write guard or by the update router.
  const crossSite = await owner.browser.post(`${url}/check`, {}, { headers: { Origin: 'http://evil.example' } })
  assert.equal(crossSite.status, 403)
  // No Origin at all (not from the board page).
  const noOrigin = await owner.browser.post(`${url}/check`, {}, { sendOrigin: false })
  assert.equal(noOrigin.status, 403)

  // Nothing ran.
  const after = await owner.browser.get(url)
  assert.equal(after.json.job, null)
})

test('a read-only engine shows the version but cannot check or apply', async () => {
  const file = helper(`console.log(${JSON.stringify(answer())})`)
  const { owner, url } = await start('solo-update-read-only', { solo: { env: {}, readOnly: true, appUpdate: { helper: file } } })
  const status = await owner.browser.get(url)
  assert.equal(status.json.canUpdate, false)
  assert.equal(status.json.reason, 'This board is read-only.')
  const check = await owner.browser.post(`${url}/check`, {})
  assert.equal(check.status, 403)
  assert.equal(check.json.error.code, 'read_only')
})

test('stopping the engine waits for an apply and never kills it', async () => {
  const marker = path.join(tempDir('solo-update-slow'), 'done')
  const file = helper(`
    import fs from 'node:fs'
    if (process.argv[2] === 'apply') await new Promise((resolve) => setTimeout(resolve, 400))
    if (process.argv[2] === 'apply') fs.writeFileSync(${JSON.stringify(marker)}, 'ok')
    console.log(${JSON.stringify(answer())})
  `)
  const hosted = await startHostedServer('solo-update-stop', { solo: { env: {}, appUpdate: { helper: file } } })
  const owner = await signUp(hosted, { handle: 'owner' })
  const project = await createProject(owner, owner.workspaceId, 'Solo update stop')
  bind(hosted, project.id)
  const url = `/w/${owner.workspaceId}/p/${project.id}/api/app-update`
  assert.equal((await owner.browser.post(`${url}/check`, {})).status, 202)
  await settled(owner.browser, url)
  assert.equal((await owner.browser.post(`${url}/apply`, {})).status, 202)
  assert.equal(hosted.app.locals.appUpdate.applying(), true)
  await hosted.close()
  assert.equal(fs.readFileSync(marker, 'utf8'), 'ok', 'close returned only after the apply finished')
})

// Review F1: the owner role in a workspace is not the installation's owner.
// Any account can make a workspace of its own and own it.
test('an account that owns a workspace of its own cannot update the installation', async () => {
  const log = path.join(tempDir('solo-update-f1'), 'calls')
  const file = helper(`
    import fs from 'node:fs'
    fs.appendFileSync(${JSON.stringify(log)}, process.argv[2] + '\\n')
    console.log(${JSON.stringify(answer())})
  `)
  const { hosted, owner } = await start('solo-update-f1', { solo: { env: {}, appUpdate: { helper: file } } })
  const viewer = await signUp(hosted, { handle: 'viewer', invite: await invite(owner, owner.workspaceId, 'viewer') })
  const ws = await viewer.browser.post('/api/workspaces', { name: 'Mine' })
  assert.equal(ws.status, 201)
  const mine = await createProject(viewer, ws.json.workspace.id, 'Mine')
  const url = `/w/${ws.json.workspace.id}/p/${mine.id}/api/app-update`
  assert.equal((await viewer.browser.get(url)).json.canUpdate, false)
  for (const action of ['check', 'apply']) {
    const refused = await viewer.browser.post(`${url}/${action}`, {})
    assert.equal(refused.status, 403, action)
    assert.equal(refused.json.error.code, 'update_forbidden', action)
  }
  assert.equal(fs.existsSync(log), false, 'the helper never ran')
})

test('with open sign-up a new account still cannot update the installation', async () => {
  const file = helper(`console.log(${JSON.stringify(answer())})`)
  const { hosted } = await start('solo-update-f1b', { signup: 'open', solo: { env: {}, appUpdate: { helper: file } } })
  const stranger = await signUp(hosted, { handle: 'stranger' })
  const theirs = await createProject(stranger, stranger.workspaceId, 'Theirs')
  const url = `/w/${stranger.workspaceId}/p/${theirs.id}/api/app-update`
  assert.equal((await stranger.browser.get(url)).json.canUpdate, false)
  assert.equal((await stranger.browser.post(`${url}/check`, {})).status, 403)
})

test('the owner on another project of the bound workspace, or with a second owner there, is refused', async () => {
  const file = helper(`console.log(${JSON.stringify(answer())})`)
  const { hosted, owner, url } = await start('solo-update-f1c', { solo: { env: {}, appUpdate: { helper: file } } })
  const other = await createProject(owner, owner.workspaceId, 'Not bound')
  const otherUrl = `/w/${owner.workspaceId}/p/${other.id}/api/app-update`
  assert.equal((await owner.browser.get(otherUrl)).json.canUpdate, false)
  assert.equal((await owner.browser.post(`${otherUrl}/check`, {})).status, 403)
  assert.equal((await owner.browser.get(url)).json.canUpdate, true)

  // A second owner of the bound workspace: which one installed it? Neither.
  const second = await signUp(hosted, { handle: 'second', invite: await invite(owner, owner.workspaceId, 'member') })
  hosted.db.prepare("UPDATE memberships SET role = 'owner' WHERE user_id = ?").run(second.user.id)
  assert.equal((await owner.browser.get(url)).json.canUpdate, false)
  assert.equal((await owner.browser.post(`${url}/check`, {})).status, 403)
  assert.equal((await second.browser.post(`${url}/check`, {})).status, 403)
})

test('no solo binding: nobody can update (fails closed)', async () => {
  const file = helper(`console.log(${JSON.stringify(answer())})`)
  const { owner, url } = await start('solo-update-unbound', { solo: { env: {}, appUpdate: { helper: file } } }, { bound: false })
  const status = await owner.browser.get(url)
  assert.equal(status.status, 200)
  assert.equal(status.json.canUpdate, false)
  const check = await owner.browser.post(`${url}/check`, {})
  assert.equal(check.status, 403)
  assert.equal(check.json.error.code, 'update_forbidden')
})

// PR #53 F4: the engine's own local session (the terminal's one-time link, passkeys off) must pass the
// fixed core before an apply: it types the workspace's name, as for the console's other always-asking
// actions. A check never asks.
test('F4: the owner’s local session confirms an apply by typing the workspace name; a check does not ask', async () => {
  const dir = tempDir('solo-update-local-project')
  const configFile = path.join(dir, 'shapewall.config.json')
  fs.writeFileSync(configFile, JSON.stringify(structuredClone(SAMPLE), null, 2))
  const config = loadConfig(configFile)
  const calls = path.join(tempDir('solo-update-local-log'), 'calls')
  const file = helper(`
    import fs from 'node:fs'
    fs.appendFileSync(${JSON.stringify(calls)}, process.argv[2] + '\\n')
    console.log(${JSON.stringify(answer())})
  `)
  const hosted = await startHostedServer('solo-update-local', {
    origin: (port) => soloOrigin('Sample site', port),
    solo: { signIn: 'local', config, configPath: config.file, ownerName: 'Robin Tester', env: {}, appUpdate: { helper: file } },
  })
  servers.push(hosted)
  const browser = createBrowser(hosted.port, hosted.origin)
  const nonce = /name="nonce" value="([A-Za-z0-9_-]{32})"/.exec(fs.readFileSync(hosted.app.locals.soloOpenFile(), 'utf8'))[1]
  const opened = await browser.post('/open', `nonce=${nonce}`, {
    sendOrigin: false,
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: 'null' },
  })
  assert.equal(opened.status, 200)
  const { owner } = hosted.app.locals.solo
  const url = `/w/${owner.workspaceId}/p/${owner.projectId}/api/app-update`
  const name = hosted.db.prepare('SELECT name FROM workspaces WHERE id = ?').get(owner.workspaceId).name

  const check = await browser.post(`${url}/check`, {})
  assert.equal(check.status, 202, check.text)
  assert.equal((await settled(browser, url)).updateAvailable, true)

  const bare = await browser.post(`${url}/apply`, {})
  assert.equal(bare.status, 403)
  assert.equal(bare.json.error.code, 'confirm_required')
  assert.equal(bare.json.error.confirm, name)
  const wrong = await browser.post(`${url}/apply`, {}, { headers: { 'X-Shapewall-Confirm': encodeURIComponent('not it') } })
  assert.equal(wrong.status, 403)
  assert.equal(wrong.json.error.code, 'confirm_required')
  assert.equal(hosted.app.locals.appUpdate.applying(), false, 'nothing ran without the confirmation')

  const confirmed = await browser.post(`${url}/apply`, {}, { headers: { 'X-Shapewall-Confirm': encodeURIComponent(name) } })
  assert.equal(confirmed.status, 202, confirmed.text)
  assert.equal((await settled(browser, url)).job.state, 'succeeded')
  await hosted.app.locals.appUpdate.settled()
  assert.deepEqual(fs.readFileSync(calls, 'utf8').trim().split('\n'), ['check', 'apply'])
})
