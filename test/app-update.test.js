// Update status endpoint (src/update/routes.js): returns running version and,
// for the installation owner only, the daily npm release check. Shapewall never
// accepts update check/apply writes.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createApp } from '../src/server/app.js'
import { request, sampleConfig } from './helpers.js'

const TOKEN = 'fixture-owner'

async function fixture({ shared = false, readOnly = false, env = {} } = {}) {
  const config = sampleConfig('app-update-status')
  const app = createApp({ config, shared, readOnly, settingsToken: TOKEN, chat: false, env })
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s))
  })
  return {
    port: server.address().port,
    close: () => new Promise((resolve) => server.close(resolve)),
  }
}

test('GET /api/app-update reports running version and owner-only release status with no-store', async () => {
  const instance = await fixture()
  try {
    const owner = await request(instance.port, 'GET', '/api/app-update', {
      headers: { 'X-Shapewall-Settings-Token': TOKEN },
    })
    assert.equal(owner.status, 200)
    assert.equal(owner.headers['cache-control'], 'no-store')
    assert.equal(typeof owner.json.current.version, 'string')
    assert.equal(owner.json.release.state, 'off')

    const other = await request(instance.port, 'GET', '/api/app-update')
    assert.equal(other.status, 200)
    assert.equal(other.json.release, null)
    assert.match(other.json.reason, /managed by the person who installed/)

    for (const action of ['check', 'apply']) {
      const write = await request(instance.port, 'POST', `/api/app-update/${action}`, {
        body: {},
        headers: { Origin: `http://127.0.0.1:${instance.port}`, 'X-Shapewall-Settings-Token': TOKEN },
      })
      assert.equal(write.status, 404, action)
    }
  } finally {
    await instance.close()
  }
})

test('read-only and shared non-local boards withhold release status', async () => {
  const ro = await fixture({ readOnly: true })
  try {
    const res = await request(ro.port, 'GET', '/api/app-update', {
      headers: { 'X-Shapewall-Settings-Token': TOKEN },
    })
    assert.equal(res.status, 200)
    assert.equal(res.json.release, null)
    assert.equal(res.json.reason, 'This board is read-only.')
  } finally {
    await ro.close()
  }

  const shared = await fixture({ shared: true })
  try {
    const remote = await request(shared.port, 'GET', '/api/app-update', {
      headers: { 'X-Shapewall-Settings-Token': TOKEN, 'X-Forwarded-For': '203.0.113.10' },
    })
    assert.equal(remote.status, 200)
    assert.equal(remote.json.release, null)
  } finally {
    await shared.close()
  }
})
