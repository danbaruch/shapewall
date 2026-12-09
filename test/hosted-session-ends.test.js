// How a session ends (src/hosted/session-ends.js): the cap on tailnet sessions, expiry and the operator
// each leave one account event; the browser whose session ended is told why once, on its next
// GET /auth/me, and its cookie never counts again.

import assert from 'node:assert/strict'
import test, { after } from 'node:test'
import { relinkMember } from '../src/hosted/operator-access.js'
import { tokenHashes } from '../src/hosted/auth.js'
import { TAILNET_DEVICE_SESSIONS } from '../src/hosted/tailnet-routes.js'
import { endTag, publicDetail } from '../src/hosted/session-ends.js'
import { signUp } from './hosted-helpers.js'
import { askMe, me, startTailnet } from './tailnet-helpers.js'

const servers = []
after(async () => {
  for (const server of servers) await server.close()
})
async function tailnet(name, options) {
  const server = await startTailnet(name, options)
  servers.push(server)
  return server
}
const ADA = { login: 'ada@example.com', name: 'Ada Lovelace' }
const BEN = { login: 'ben@example.com', name: 'Ben' }

const events = (server, userId, action) =>
  server.db
    .prepare('SELECT action, target, detail FROM audit_log WHERE workspace_id IS NULL AND user_id = ? AND action = ? ORDER BY id')
    .all(userId, action)
    .map((row) => ({ ...row, detail: JSON.parse(row.detail) }))
const sessionsOf = (server, userId) =>
  server.db.prepare('SELECT COUNT(*) AS n FROM sessions WHERE user_id = ? AND tailnet_login IS NOT NULL').get(userId).n

test('the per-device cap ends the least recently used session, logs it once, and tells its browser why once', async () => {
  const server = await tailnet('session-ends-cap')
  const device = await server.device(ADA)
  const ada = await signUp(server.as(device), { handle: 'ada', displayName: 'Ada', linkTailnet: true })
  const browsers = []
  for (let i = 0; i < TAILNET_DEVICE_SESSIONS; i += 1) {
    const browser = device.browser()
    assert.equal((await me(browser)).json.user.handle, 'ada')
    browsers.push(browser)
  }
  // The newest of them was last used long ago, the others just now: it is the one to go, not the oldest.
  const stale = browsers.at(-1)
  const staleHash = tokenHashes([...stale.jar.values()][0])[1]
  server.db.prepare("UPDATE sessions SET last_seen_at = '2000-01-01T00:00:00.000Z' WHERE token_hash = ?").run(staleHash)
  const evictedCookie = [...stale.jar]
  assert.equal(events(server, ada.user.id, 'session_ended').length, 0)

  const newest = device.browser()
  assert.equal((await me(newest)).json.user.handle, 'ada')
  assert.equal(sessionsOf(server, ada.user.id), TAILNET_DEVICE_SESSIONS)
  const ended = events(server, ada.user.id, 'session_ended')
  assert.equal(ended.length, 1, 'one event for the one session the cap ended')
  assert.equal(ended[0].detail.reason, 'replaced')
  assert.deepEqual(ended[0].detail.ended, [endTag(staleHash)])

  // The evicted browser: told why, once; its cookie goes and nothing signs it back in by itself.
  const first = await askMe(stale)
  assert.equal(first.json.user, null)
  assert.equal(first.json.sessionEnded.reason, 'replaced')
  assert.match(String(first.headers['set-cookie']), /Max-Age=0/)
  const second = await askMe(stale)
  assert.equal(second.json.sessionEnded, undefined, 'said once: the cookie is gone')
  // The old cookie sent again on purpose: still nobody, and the session stays gone.
  for (const [name, value] of evictedCookie) stale.jar.set(name, value)
  const replayed = await stale.get('/auth/sessions')
  assert.equal(replayed.status, 401)
  assert.equal(sessionsOf(server, ada.user.id), TAILNET_DEVICE_SESSIONS)
  // The other browsers were used more recently and are untouched.
  assert.equal((await askMe(browsers[0])).json.user.handle, 'ada', 'the oldest, used recently, stays')

  // In the account's own log, without the lookup tags.
  const log = await newest.get('/auth/security-log')
  const row = log.json.events.find((event) => event.action === 'session_ended')
  assert.equal(row.detail.reason, 'replaced')
  assert.equal(row.detail.ended, undefined)
  assert.equal(row.detail.sessionsEnded, 1)
})

test('a sign-in from a browser that still holds an earlier cookie replaces that session instead of adding a row', async () => {
  const server = await tailnet('session-ends-replace-own')
  const adaDevice = await server.device(ADA)
  const ada = await signUp(server.as(adaDevice), { handle: 'ada', displayName: 'Ada', linkTailnet: true })
  const browser = adaDevice.browser()
  assert.equal((await me(browser)).json.user.handle, 'ada')
  assert.equal(sessionsOf(server, ada.user.id), 1)
  // Signing in again from the same browser: still one row.
  assert.equal((await browser.post('/auth/tailnet/sign-in', {}, { headers: { 'Sec-Fetch-Site': 'same-origin' } })).status, 200)
  assert.equal(sessionsOf(server, ada.user.id), 1)
  // The same cookie arriving with another identity does not count there; the sign-in it leads to replaces it.
  const made = await ada.browser.post(`/api/workspaces/${ada.workspaceId}/invites`, { role: 'member', tailnetLogin: BEN.login })
  assert.equal(made.status, 201, made.text)
  const benDevice = await server.device(BEN)
  const shared = benDevice.browser()
  for (const [name, value] of browser.jar) shared.jar.set(name, value)
  assert.equal((await shared.post('/auth/tailnet/join', {})).status, 201)
  assert.equal(sessionsOf(server, ada.user.id), 0, 'the browser’s earlier session ended with the new sign-in')
  assert.equal(events(server, ada.user.id, 'session_ended').length, 0, 'replaced in its own browser: no end to report')
})

test('expiry and the operator each log one end, and the browser learns which', async () => {
  const server = await tailnet('session-ends-expiry')
  const device = await server.device(ADA)
  const ada = await signUp(server.as(device), { handle: 'ada', displayName: 'Ada', linkTailnet: true })
  const browser = device.browser()
  assert.equal((await me(browser)).json.user.handle, 'ada')
  server.db
    .prepare("UPDATE sessions SET expires_at = '2000-01-01T00:00:00.000Z' WHERE user_id = ? AND tailnet_login IS NOT NULL")
    .run(ada.user.id)
  const expired = await askMe(browser)
  assert.equal(expired.json.user, null)
  assert.equal(expired.json.sessionEnded.reason, 'expired')
  assert.equal(events(server, ada.user.id, 'session_ended').length, 1)
  await askMe(browser)
  assert.equal(events(server, ada.user.id, 'session_ended').length, 1, 'logged once')

  // The operator relinks the login: the tailnet session ends as the operator's doing.
  const again = device.browser()
  assert.equal((await me(again)).json.user.handle, 'ada')
  relinkMember(server.db, { handle: 'ada', operator: 'test' })
  const ended = events(server, ada.user.id, 'session_ended')
  assert.equal(ended.length, 2)
  assert.equal(ended[1].detail.reason, 'operator')
  assert.equal((await askMe(again)).json.sessionEnded.reason, 'operator')
})

test('a session ended from another device: its browser is told it was signed out elsewhere', async () => {
  const server = await tailnet('session-ends-elsewhere')
  const device = await server.device(ADA)
  const ada = await signUp(server.as(device), { handle: 'ada', displayName: 'Ada', linkTailnet: true })
  const other = device.browser()
  assert.equal((await me(other)).json.user.handle, 'ada')
  const revoked = await ada.browser.post('/auth/sessions/revoke-others', {})
  assert.equal(revoked.status, 200, revoked.text)
  const told = await askMe(other)
  assert.equal(told.json.sessionEnded.reason, 'elsewhere')
  assert.equal(events(server, ada.user.id, 'session_ended').length, 0, 'sessions_revoked is the one event for it')
})

test('publicDetail keeps the lookup tags on the server', () => {
  assert.deepEqual(publicDetail({ reason: 'replaced', ended: ['a', 'b'] }), { reason: 'replaced', sessionsEnded: 2 })
  assert.deepEqual(publicDetail({ via: 'tailnet' }), { via: 'tailnet' })
})
