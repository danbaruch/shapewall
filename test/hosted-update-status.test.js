// "Update available" on a team server (src/hosted/app-update.js): a status
// only (no check or apply routes), `release` for a workspace's owners and
// admins alone, from one shared background check against a fixture registry.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { createBrowser, createProject, createToken, invite, reauth, signUp, startHostedServer, tokenCall } from './hosted-helpers.js'

let hosted, registry, owner, ws, project
const hits = []
const people = {}
before(async () => {
  registry = http.createServer((req, res) => {
    hits.push({ url: req.url, headers: req.headers })
    res.setHeader('Content-Type', 'application/json')
    res.end(JSON.stringify({ name: 'shapewall', version: '99.0.0' }))
  })
  await new Promise((resolve) => registry.listen(0, '127.0.0.1', resolve))
  hosted = await startHostedServer('hosted-update-status', {
    updateEnv: { SHAPEWALL_UPDATE_REGISTRY_URL: `http://127.0.0.1:${registry.address().port}/shapewall/latest` },
  })
  owner = await signUp(hosted, { handle: 'olga' })
  ws = owner.workspaceId
  project = await createProject(owner, ws, 'Site')
  for (const role of ['admin', 'member', 'viewer'])
    people[role] = await signUp(hosted, { handle: `${role}1`, invite: await invite(owner, ws, role) })
})
after(async () => {
  await hosted?.close()
  await new Promise((resolve) => registry?.close(resolve))
})

const consoleStatus = (user) => user.browser.get('/api/app-update')
const boardStatus = (user) => user.browser.get(`/w/${ws}/p/${project.id}/api/app-update`)
async function settled(read) {
  for (let i = 0; i < 100; i++) {
    const answer = await read()
    if (answer.json?.release?.state !== 'checking') return answer
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  assert.fail('the check did not finish')
}

test('members and viewers get no release and never start the check', async () => {
  for (const role of ['member', 'viewer']) {
    for (const read of [consoleStatus, boardStatus]) {
      const answer = await read(people[role])
      assert.equal(answer.status, 200, `${role} ${answer.text}`)
      assert.equal(answer.json.release, null, role)
      assert.equal(answer.json.canUpdate, false)
      assert.equal(answer.json.supported, false)
    }
  }
  assert.equal(hits.length, 0, 'nobody who may see it asked yet')
})

test('owners and admins see the newer version, with Hosted steps, from one daily check', async () => {
  const first = await consoleStatus(owner)
  assert.equal(first.status, 200)
  assert.equal(first.json.release.state, 'checking', 'never waits for the registry')
  const done = await settled(() => consoleStatus(owner))
  assert.deepEqual([done.json.release.state, done.json.release.latest, done.json.release.install], ['available', '99.0.0', 'hosted'])
  for (const user of [owner, people.admin]) {
    for (const read of [consoleStatus, boardStatus]) {
      const answer = await read(user)
      assert.equal(answer.json.release.state, 'available')
      assert.equal(answer.json.release.install, 'hosted')
      assert.equal(answer.json.canUpdate, false, 'a hosted server never applies an update itself')
    }
  }
  assert.equal(hits.length, 1, 'one request for the whole server')
  assert.equal(hits[0].url, '/shapewall/latest')
  assert.match(hits[0].headers['user-agent'], /^shapewall\//)
  assert.equal(hits[0].headers.cookie, undefined)
  // Members still get nothing, after the check too.
  assert.equal((await boardStatus(people.member)).json.release, null)
  assert.equal((await consoleStatus(people.viewer)).json.release, null)
})

test('no check or apply routes on a team server', async () => {
  for (const action of ['check', 'apply']) {
    assert.notEqual((await owner.browser.post('/api/app-update/' + action, {})).status, 202)
    assert.notEqual((await owner.browser.post(`/w/${ws}/p/${project.id}/api/app-update/${action}`, {})).status, 202)
  }
})

test('signed-out visitors, share-link guests and agent tokens get nothing', async () => {
  const stranger = createBrowser(hosted.port, hosted.origin)
  assert.equal((await stranger.get('/api/app-update')).status, 401)
  assert.equal((await stranger.get(`/w/${ws}/p/${project.id}/api/app-update`)).status, 401)
  await reauth(owner)
  const on = await owner.browser.call('PATCH', `/api/workspaces/${ws}/settings`, { body: { shareLinks: true } })
  assert.equal(on.status, 200, on.text)
  const share = await owner.browser.post(`/api/workspaces/${ws}/projects/${project.id}/shares`, { mode: 'comment' })
  assert.equal(share.status, 201, share.text)
  const guest = createBrowser(hosted.port, hosted.origin)
  assert.equal((await guest.post('/api/shares/open', { token: new URL(share.json.url).hash.slice(1), name: 'Gus' })).status, 200)
  const guestAnswer = await guest.get(`/s/${share.json.share.id}/api/app-update`)
  assert.ok(guestAnswer.status === 404 || guestAnswer.json?.release == null, `guest ${guestAnswer.status}`)
  assert.equal(guestAnswer.json?.release ?? null, null)
  const token = await createToken(owner, ws, project.id)
  for (const pathname of ['/api/v1/app-update', '/api/app-update', `/w/${ws}/p/${project.id}/api/app-update`]) {
    const answer = await tokenCall(hosted, token, 'GET', pathname)
    assert.notEqual(answer.status, 200, pathname)
    assert.equal(answer.json?.release ?? null, null, pathname)
  }
})
