// The background "update available" check (src/update/release-check.js) and
// its shared state machine (src/update/signal.js). Never reaches the network:
// every check here uses a fake fetch or a local fixture server.
import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import { compareVersions, nextReleaseCheck, updateSignal, updateSteps } from '../src/update/signal.js'
import {
  CHECK_EVERY_MS,
  REGISTRY_URL,
  RETRY_AFTER_FAILURE_MS,
  createReleaseCheck,
  releaseCheckEnabled,
} from '../src/update/release-check.js'
import { createApp, stopChildren } from '../src/server/app.js'
import { request, sampleConfig, tempDir } from './helpers.js'

const LIVE = {} // a process environment that is not under test

function fakeFetch(answer) {
  const calls = []
  const impl = async (url, options) => {
    calls.push({ url, options })
    const value = typeof answer === 'function' ? await answer() : answer
    if (value instanceof Error) throw value
    const text = typeof value === 'string' ? value : JSON.stringify(value)
    return { ok: true, status: 200, headers: new Headers(), text: async () => text }
  }
  return { impl, calls }
}

test('versions compare by SemVer precedence, prereleases included', () => {
  assert.equal(compareVersions('1.5.0', '1.4.0'), 1)
  assert.equal(compareVersions('1.4.0', '1.4.0'), 0)
  assert.equal(compareVersions('v1.4.0', '1.4.0'), 0)
  assert.equal(compareVersions('1.4.0', '1.10.0'), -1)
  assert.equal(compareVersions('2.0.0', '1.99.99'), 1)
  assert.equal(compareVersions('1.5.0-beta.1', '1.5.0'), -1)
  assert.equal(compareVersions('1.5.0', '1.5.0-beta.1'), 1)
  assert.equal(compareVersions('1.5.0-beta.2', '1.5.0-beta.10'), -1)
  assert.equal(compareVersions('1.5.0-alpha', '1.5.0-alpha.1'), -1)
  assert.equal(compareVersions('1.5.0-alpha.1', '1.5.0-beta'), -1)
  assert.equal(compareVersions('1.5.0-1', '1.5.0-alpha'), -1)
  assert.equal(compareVersions('1.5.0+build.7', '1.5.0'), 0)
  assert.equal(compareVersions('1.5', '1.4.0'), null)
  assert.equal(compareVersions('latest', '1.4.0'), null)
  assert.equal(compareVersions('1.5.0', null), null)
})

test('the state machine reaches "available" only from a check with a newer version', () => {
  const at = '2026-12-11T00:00:00.000Z'
  const start = nextReleaseCheck({ state: 'unknown', latest: null, checkedAt: null }, { type: 'start' })
  assert.equal(start.state, 'checking')
  assert.deepEqual(nextReleaseCheck(start, { type: 'success', latest: '1.5.0', current: '1.4.0', at }), {
    state: 'available',
    latest: '1.5.0',
    checkedAt: at,
  })
  assert.equal(nextReleaseCheck(start, { type: 'success', latest: '1.4.0', current: '1.4.0', at }).state, 'up-to-date')
  assert.equal(nextReleaseCheck(start, { type: 'success', latest: '1.4.0', current: '1.5.0-beta.1', at }).state, 'up-to-date')
  assert.equal(nextReleaseCheck(start, { type: 'success', latest: '1.5.0', current: '1.5.0-beta.1', at }).state, 'available')
  assert.equal(nextReleaseCheck(start, { type: 'success', latest: 'nope', current: '1.4.0', at }).state, 'error')
  assert.deepEqual(nextReleaseCheck(start, { type: 'failure', at }), { state: 'error', latest: null, checkedAt: at })
  // A new check clears an earlier "available"; a failed one never brings it back.
  const available = { state: 'available', latest: '1.5.0', checkedAt: at }
  const again = nextReleaseCheck(available, { type: 'start' })
  assert.deepEqual([again.state, again.latest], ['checking', null])
  assert.equal(nextReleaseCheck(again, { type: 'failure', at }).latest, null)
  // Results only land on a running check; off never moves.
  assert.equal(nextReleaseCheck(available, { type: 'failure', at }), available)
  const off = { state: 'off', latest: null, checkedAt: null }
  assert.equal(nextReleaseCheck(off, { type: 'start' }), off)
  assert.equal(nextReleaseCheck({ state: 'bogus' }, { type: 'start' }).state, 'bogus')
})

test('the client signal shows only a strictly newer version than the running server', () => {
  const status = (release, version = '1.4.0') => ({ current: { version }, release })
  assert.deepEqual(updateSignal(status({ state: 'available', latest: '1.5.0' })), { latest: '1.5.0', current: '1.4.0' })
  assert.equal(updateSignal(status({ state: 'available', latest: '1.5.0' }, '1.5.0')), null, 'stale after a restart')
  assert.equal(updateSignal(status({ state: 'up-to-date', latest: '1.4.0' })), null)
  assert.equal(updateSignal(status({ state: 'checking', latest: '1.5.0' })), null)
  assert.equal(updateSignal(status({ state: 'error', latest: '1.5.0' })), null)
  assert.equal(updateSignal(status({ state: 'available', latest: '<b>' })), null)
  assert.equal(updateSignal(status(null)), null)
  assert.equal(updateSignal(null), null)
})

test('manual steps match the install type', () => {
  assert.deepEqual(updateSteps('npm', '1.5.0')[0], { command: 'npm install --save-dev shapewall@latest' })
  assert.ok(updateSteps('git', '1.5.0').some((step) => step.command === 'git checkout v1.5.0'))
  assert.ok(updateSteps('git', 'x').some((step) => step.command === 'git checkout vX.Y.Z'))
  const hosted = updateSteps('hosted', '1.5.0').filter((step) => step.command)
  assert.match(hosted[0].command, /hosted backup --to/, 'a hosted server backs up first')
})

test('off switch, and off under test unless a fixture registry is set', () => {
  assert.equal(releaseCheckEnabled({}, LIVE), true)
  for (const value of ['off', 'OFF', '0', 'false', 'no']) assert.equal(releaseCheckEnabled({ SHAPEWALL_UPDATE_CHECK: value }, LIVE), false)
  assert.equal(releaseCheckEnabled({}, { NODE_TEST_CONTEXT: 'child-v8' }), false)
  assert.equal(releaseCheckEnabled({ NODE_ENV: 'test' }, LIVE), false)
  assert.equal(releaseCheckEnabled({ SHAPEWALL_UPDATE_REGISTRY_URL: 'http://127.0.0.1:1/x' }, { NODE_TEST_CONTEXT: 'child-v8' }), true)
  assert.equal(releaseCheckEnabled({ SHAPEWALL_UPDATE_CHECK: 'off', SHAPEWALL_UPDATE_REGISTRY_URL: 'http://127.0.0.1:1/x' }, LIVE), false)
  // This very process is under test: the default never reaches npm.
  const { impl, calls } = fakeFetch({ version: '9.0.0' })
  const check = createReleaseCheck({ env: {}, current: '1.4.0', fetchImpl: impl })
  assert.equal(check.enabled, false)
  check.refresh()
  assert.equal(check.view().state, 'off')
  assert.equal(calls.length, 0)
  const off = createReleaseCheck({ env: { SHAPEWALL_UPDATE_CHECK: 'off' }, processEnv: LIVE, current: '1.4.0', fetchImpl: impl })
  off.refresh()
  assert.equal(off.view().state, 'off')
  assert.equal(calls.length, 0)
})

test('asks the registry with a generic User-Agent only, at most once a day', async () => {
  let clock = Date.parse('2026-12-11T10:00:00Z')
  let latest = '1.5.0'
  const { impl, calls } = fakeFetch(() => ({ name: 'shapewall', version: latest }))
  const check = createReleaseCheck({ env: {}, processEnv: LIVE, current: '1.4.0', fetchImpl: impl, now: () => clock })
  assert.equal(check.view().state, 'unknown')
  const running = check.refresh()
  assert.equal(check.view().state, 'checking')
  check.refresh() // while one runs: no second request
  await running
  assert.equal(calls.length, 1)
  assert.equal(calls[0].url, REGISTRY_URL)
  assert.deepEqual(Object.keys(calls[0].options.headers).sort(), ['Accept', 'User-Agent'])
  assert.equal(calls[0].options.headers['User-Agent'], 'shapewall/1.4.0')
  assert.equal(calls[0].options.method, 'GET')
  assert.equal(calls[0].options.body, undefined)
  assert.deepEqual(check.view(), { state: 'available', latest: '1.5.0', checkedAt: '2026-12-11T10:00:00.000Z' })
  // Within the day: the cached answer, no request.
  clock += CHECK_EVERY_MS - 1
  await check.refresh()
  assert.equal(calls.length, 1)
  assert.equal(check.view().state, 'available')
  // A day on: one more.
  clock += 1
  latest = '1.4.0'
  await check.refresh()
  assert.equal(calls.length, 2)
  assert.equal(check.view().state, 'up-to-date')
})

test('a failed check is tried again after an hour; a good answer then waits a day', async () => {
  let clock = Date.parse('2026-12-11T10:00:00Z')
  let fail = true
  const { impl, calls } = fakeFetch(() => (fail ? new Error('offline') : { version: '1.5.0' }))
  const check = createReleaseCheck({ env: {}, processEnv: LIVE, current: '1.4.0', fetchImpl: impl, now: () => clock })
  await check.refresh()
  assert.equal(check.view().state, 'error')
  clock += RETRY_AFTER_FAILURE_MS - 1
  await check.refresh()
  assert.equal(calls.length, 1, 'not before the hour')
  clock += 1
  fail = false
  await check.refresh()
  assert.equal(calls.length, 2)
  assert.equal(check.view().state, 'available')
  clock += RETRY_AFTER_FAILURE_MS
  await check.refresh()
  assert.equal(calls.length, 2, 'a success waits the day')
  clock += CHECK_EVERY_MS
  fail = true
  await check.refresh()
  assert.equal(check.view().state, 'error', 'a failed re-check hides the earlier answer')
  assert.equal(check.view().latest, null)
})

test('a failed, slow or malformed answer leaves the status quiet (no "available")', async () => {
  for (const answer of [new Error('offline'), 'not json', { version: 'latest' }, { nope: true }]) {
    const { impl, calls } = fakeFetch(answer)
    const check = createReleaseCheck({ env: {}, processEnv: LIVE, current: '1.4.0', fetchImpl: impl })
    await check.refresh()
    assert.deepEqual([check.view().state, check.view().latest], ['error', null], JSON.stringify(String(answer)))
    // And no retry storm: the next request waits.
    await check.refresh()
    assert.equal(calls.length, 1)
  }
  const notFound = createReleaseCheck({
    env: {},
    processEnv: LIVE,
    current: '1.4.0',
    fetchImpl: async () => ({ ok: false, status: 404, headers: new Headers(), text: async () => '' }),
  })
  await notFound.refresh()
  assert.equal(notFound.view().state, 'error')
  // A registry that never answers: the timeout ends the check.
  const hang = (url, options) =>
    new Promise((resolve, reject) => options.signal.addEventListener('abort', () => reject(options.signal.reason)))
  const slow = createReleaseCheck({ env: {}, processEnv: LIVE, current: '1.4.0', fetchImpl: hang, timeoutMs: 30 })
  // (AbortSignal.timeout's timer does not hold the process open; a server does.)
  const keepAlive = setTimeout(() => {}, 5000)
  await slow.refresh()
  clearTimeout(keepAlive)
  assert.equal(slow.view().state, 'error')
  // A bad registry URL turns the check off rather than asking somewhere else.
  const bad = createReleaseCheck({ env: { SHAPEWALL_UPDATE_REGISTRY_URL: 'file:///etc/passwd' }, processEnv: LIVE, current: '1.4.0' })
  assert.equal(bad.view().state, 'off')
})

// The status route: the owner alone gets `release`, and reading it starts the check.
const servers = []
after(() => {
  for (const { app, server } of servers) {
    stopChildren(app)
    server.close()
  }
})

async function registry(version) {
  const hits = []
  const server = http.createServer((req, res) => {
    hits.push({ url: req.url, headers: req.headers })
    res.setHeader('Content-Type', 'application/json')
    res.end(JSON.stringify({ name: 'shapewall', version }))
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  servers.push({ app: { locals: {} }, server })
  return { url: `http://127.0.0.1:${server.address().port}/shapewall/latest`, hits }
}

async function board(env, options = {}) {
  const app = createApp({
    config: sampleConfig('update-release'),
    clientDir: tempDir('update-release-client'),
    chat: false,
    env,
    settingsToken: 'owner-capability',
    ...options,
  })
  const server = await new Promise((resolve) => {
    const instance = app.listen(0, '127.0.0.1', () => resolve(instance))
  })
  servers.push({ app, server })
  const port = server.address().port
  return (headers = {}) => request(port, 'GET', '/api/app-update', { headers })
}
const OWNER = { 'X-Shapewall-Settings-Token': 'owner-capability' }

async function settled(read) {
  for (let i = 0; i < 100; i++) {
    const answer = (await read(OWNER)).json
    if (answer.release?.state !== 'checking') return answer
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  assert.fail('the check did not finish')
}

test('status: only the owner sees the check, and only the owner starts it', async () => {
  const npm = await registry('99.0.0')
  const read = await board({ SHAPEWALL_UPDATE_REGISTRY_URL: npm.url })
  const visitor = await read()
  assert.equal(visitor.json.release, null)
  assert.equal(npm.hits.length, 0, 'a visitor never makes the server ask')
  const first = await read(OWNER)
  assert.equal(first.json.release.state, 'checking', 'the answer never waits for the registry')
  const done = await settled(read)
  assert.equal(done.release.state, 'available')
  assert.equal(done.release.latest, '99.0.0')
  assert.ok(['npm', 'git'].includes(done.release.install))
  assert.equal(npm.hits.length, 1)
  assert.equal(npm.hits[0].url, '/shapewall/latest')
  assert.match(npm.hits[0].headers['user-agent'], /^shapewall\/\d+\.\d+\.\d+/)
  assert.equal(npm.hits[0].headers.cookie, undefined)
  assert.equal((await read()).json.release, null, 'still nothing for a visitor')
  await read(OWNER)
  assert.equal(npm.hits.length, 1, 'cached for the day')
})

test('status: same version is up to date; off switch and read-only boards ask nothing', async () => {
  const pkg = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
  const same = await registry(pkg.version)
  assert.equal((await settled(await board({ SHAPEWALL_UPDATE_REGISTRY_URL: same.url }))).release.state, 'up-to-date')
  const quiet = await registry('99.0.0')
  const off = await board({ SHAPEWALL_UPDATE_REGISTRY_URL: quiet.url, SHAPEWALL_UPDATE_CHECK: 'off' })
  assert.equal((await off(OWNER)).json.release.state, 'off')
  const readOnly = await board({ SHAPEWALL_UPDATE_REGISTRY_URL: quiet.url }, { readOnly: true })
  assert.equal((await readOnly(OWNER)).json.release, null)
  assert.equal(quiet.hits.length, 0)
})
