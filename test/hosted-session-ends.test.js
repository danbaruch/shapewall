// How a session ends (src/hosted/session-ends.js): the cap on tailnet sessions, expiry and the operator
// each leave one account event; the browser whose session ended is told why once, on its next
// GET /auth/me, and its cookie never counts again.

import assert from 'node:assert/strict'
import test, { after } from 'node:test'
import { relinkMember } from '../src/hosted/operator-access.js'
import { tokenHashes } from '../src/hosted/auth.js'
import { TAILNET_DEVICE_SESSIONS } from '../src/hosted/tailnet-routes.js'
import { ENDED_KEEP_DAYS, endTag, endedReason, publicDetail, rememberEnded } from '../src/hosted/session-ends.js'
import { openDatabase } from '../src/hosted/db.js'
import { sessionCookieName } from '../src/hosted/cookies.js'
import { ROLLBACK_30 } from './fixtures/hosted-rollbacks.js'
import { tempDir } from './helpers.js'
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
  assert.equal(ended[0].detail.ended, undefined, 'no lookup tag in the event')
  assert.equal(server.db.prepare('SELECT reason FROM ended_sessions WHERE tag = ?').get(endTag(staleHash)).reason, 'replaced')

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
  assert.equal(row.detail.sessionsEnded, undefined, 'one event per session: nothing to count')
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
  assert.equal(
    events(server, ada.user.id, 'session_ended').length,
    0,
    'replaced by the same account in its own browser: its signed_in says it',
  )
  // The same cookie arriving with another identity does not count there; the sign-in it leads to replaces it.
  const made = await ada.browser.post(`/api/workspaces/${ada.workspaceId}/invites`, { role: 'member', tailnetLogin: BEN.login })
  assert.equal(made.status, 201, made.text)
  const benDevice = await server.device(BEN)
  const shared = benDevice.browser()
  for (const [name, value] of browser.jar) shared.jar.set(name, value)
  assert.equal((await shared.post('/auth/tailnet/join', {})).status, 201)
  assert.equal(sessionsOf(server, ada.user.id), 0, 'the browser’s earlier session ended with the new sign-in')
  // Ada's session ended because someone else signed in on that browser: said once, on Ada's own log.
  const ended = events(server, ada.user.id, 'session_ended')
  assert.equal(ended.length, 1)
  assert.equal(ended[0].detail.reason, 'replaced')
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

test('a cookie that is no session and never ended here: no audit-log read, nothing said, the cookie cleared', async () => {
  const server = await tailnet('session-ends-miss')
  const device = await server.device(ADA)
  await signUp(server.as(device), { handle: 'ada', displayName: 'Ada', linkTailnet: true })
  // A busy log: a lookup that read it would have plenty to read.
  const insert = server.db.prepare(
    'INSERT INTO audit_log (workspace_id, user_id, action, target, ip, at, detail) VALUES (NULL, NULL, \'signed_in\', NULL, NULL, ?, \'{"ended":["x"]}\')',
  )
  for (let i = 0; i < 2000; i += 1) insert.run('2026-01-01T00:00:00.000Z')
  const stranger = server.direct()
  const cookie = sessionCookieName(server.origin.startsWith('https:'))
  stranger.jar.set(cookie, 'a'.repeat(43))
  const asked = await askMe(stranger)
  assert.equal(asked.json.user, null)
  assert.equal(asked.json.sessionEnded, undefined, 'nothing to say')
  assert.match(String(asked.headers['set-cookie']), /sw_session=;[^,]*Max-Age=0/, 'cleared on a miss too')
  assert.equal(stranger.jar.has(cookie), false)

  // What the lookup reads, on a fresh handle (so no statement comes from a cache): only keyed rows of
  // sessions and ended_sessions, never the audit log.
  const seen = []
  const watched = new Proxy(server.db, {
    get(target, prop) {
      if (prop === 'prepare')
        return (sql) => {
          seen.push(sql)
          return target.prepare(sql)
        }
      const value = target[prop]
      return typeof value === 'function' ? value.bind(target) : value
    },
  })
  assert.deepEqual(endedReason(watched, tokenHashes('b'.repeat(43))), { ended: null })
  assert.ok(seen.length > 0)
  for (const sql of seen) {
    assert.doesNotMatch(sql, /audit_log/)
    assert.match(sql, /WHERE (token_hash|tag) = :(hash|tag)$/)
  }
})

test('a cookie of a live session that does not count on this request is left alone', async () => {
  const server = await tailnet('session-ends-live')
  const adaDevice = await server.device(ADA)
  await signUp(server.as(adaDevice), { handle: 'ada', displayName: 'Ada', linkTailnet: true })
  const browser = adaDevice.browser()
  assert.equal((await me(browser)).json.user.handle, 'ada')
  // The same tailnet cookie seen from a device of someone else: not Ada here, and not ended either.
  const benDevice = await server.device(BEN)
  const elsewhere = benDevice.browser()
  for (const [name, value] of browser.jar) elsewhere.jar.set(name, value)
  const asked = await askMe(elsewhere)
  assert.equal(asked.json.user, null)
  assert.equal(asked.json.sessionEnded, undefined)
  assert.doesNotMatch(String(asked.headers['set-cookie'] || ''), /sw_session=;/)
  assert.equal((await askMe(browser)).json.user.handle, 'ada', 'still Ada’s on her own device')
})

test('ended_sessions keeps ENDED_KEEP_DAYS, and the documented rollback of migration 30 takes it out', async () => {
  const db = await openDatabase(`${tempDir('session-ends-sweep')}/shapewall.db`)
  try {
    const day = 86_400_000
    const now = Date.parse('2026-12-09T00:00:00.000Z')
    rememberEnded(db, ['old-hash'], 'expired', new Date(now - (ENDED_KEEP_DAYS + 1) * day).toISOString())
    assert.equal(endedReason(db, ['old-hash']).ended.reason, 'expired')
    rememberEnded(db, ['new-hash'], 'operator', new Date(now).toISOString())
    assert.deepEqual(endedReason(db, ['old-hash']), { ended: null }, 'swept')
    assert.equal(endedReason(db, ['new-hash']).ended.reason, 'operator')
    assert.throws(() => rememberEnded(db, ['x'], 'bogus', new Date(now).toISOString()), /unknown session end/)
    db.exec(ROLLBACK_30)
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE name = 'ended_sessions'").get().n, 0)
    assert.equal(db.prepare('PRAGMA user_version').get().user_version, 29)
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM schema_migrations WHERE version = 30').get().n, 0)
  } finally {
    db.close()
  }
})

test('sign-ins in the same millisecond never evict the session they just made', async () => {
  const server = await tailnet('session-ends-same-ms')
  const device = await server.device(ADA)
  const ada = await signUp(server.as(device), { handle: 'ada', displayName: 'Ada', linkTailnet: true })
  const browsers = []
  for (let i = 0; i < TAILNET_DEVICE_SESSIONS + 2; i += 1) {
    // Every row with the same timestamps, so ordering alone cannot tell the new one apart.
    server.db.prepare("UPDATE sessions SET last_seen_at = '2026-01-01T00:00:00.000Z', created_at = '2026-01-01T00:00:00.000Z'").run()
    const browser = device.browser()
    assert.equal((await me(browser)).json.user.handle, 'ada', `sign-in ${i} keeps its own session`)
    browsers.push(browser)
  }
  assert.equal(sessionsOf(server, ada.user.id), TAILNET_DEVICE_SESSIONS)
  assert.equal((await askMe(browsers.at(-1))).json.user.handle, 'ada')
})

test('publicDetail keeps the lookup tags on the server', () => {
  assert.deepEqual(publicDetail({ reason: 'replaced', ended: ['a', 'b'] }), { reason: 'replaced', sessionsEnded: 2 })
  assert.deepEqual(publicDetail({ via: 'tailnet' }), { via: 'tailnet' })
})
