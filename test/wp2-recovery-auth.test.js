import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { askAgain, createBrowser, createProject, createToken, invite, reauth, signUp, startHostedServer } from './hosted-helpers.js'

let hosted
let clock = Date.parse('2026-12-01T00:00:00.000Z')
const now = () => new Date(clock)

before(async () => {
  hosted = await startHostedServer('wp2-recovery-auth', { now, signup: 'open' })
})
after(async () => hosted.close())

test('AUTH-1: recovery session cannot dismiss security notice and recovery-added passkey stays surfaced in heldPasskeys', async () => {
  const owner = await signUp(hosted, { handle: 'ownr1' })
  const thief = createBrowser(hosted.port, hosted.origin)
  assert.equal((await thief.post('/auth/recovery', { handle: 'ownr1', code: owner.recoveryCodes[0] })).status, 200)

  // A recovery session cannot silently clear the security notice.
  const dismiss = await thief.post('/auth/security-notice/seen', {})
  assert.equal(dismiss.status, 403)
  assert.equal(dismiss.json.error.code, 'reauth_required')

  // Thief adds a passkey while in the 30-minute recovery window; it sits on a 24h hold.
  const opts = await thief.post('/auth/passkeys/options', {})
  assert.equal(opts.status, 200)
  const add = await thief.post('/auth/passkeys/verify', {
    response: owner.authenticator.register(opts.json.options),
    nickname: 'Second key',
  })
  assert.equal(add.status, 201)

  // Owner signs back in with their original passkey and still sees BOTH the security notice and the held passkey.
  const loginStart = await owner.browser.post('/auth/login/options', {})
  assert.equal(
    (await owner.browser.post('/auth/login/verify', { response: owner.authenticator.assert(loginStart.json.options) })).status,
    200,
  )
  const me = await owner.browser.get('/auth/me')
  assert.equal(me.json.securityNotice?.kind, 'recovery_code_used')
  assert.equal(me.json.heldPasskeys.length, 1)
  assert.equal(me.json.heldPasskeys[0].source, 'recovery')
  assert.equal(me.json.heldPasskeys[0].canRemove, false)

  // Owner dismisses the notice cleanly and the dismissal is audited.
  assert.equal((await owner.browser.post('/auth/security-notice/seen', {})).status, 200)
  const afterSeen = await owner.browser.get('/auth/me')
  assert.equal(afterSeen.json.securityNotice, null)
  const log = await owner.browser.get('/auth/security-log')
  assert.ok(log.json.events.some((event) => event.action === 'security_notice_dismissed'))
  hosted.rateLimiter.reset()
})

test('AUTH-2: restricted sessions cannot mutate workspace state, invite members, remove members, or revoke tokens', async () => {
  hosted.rateLimiter.reset()
  const owner = await signUp(hosted, { handle: 'ownr2' })
  const ws = owner.workspaceId
  const adminInvite = await invite(owner, ws, 'admin')
  const adm = await signUp(hosted, { handle: 'adm02', invite: adminInvite })
  const memInvite = await invite(owner, ws, 'member')
  const mem = await signUp(hosted, { handle: 'mem02', invite: memInvite })
  const project = await createProject(owner, ws, 'Site')
  const createdToken = await createToken(owner, ws, project.id)

  const thief = createBrowser(hosted.port, hosted.origin)
  assert.equal((await thief.post('/auth/recovery', { handle: 'adm02', code: adm.recoveryCodes[0] })).status, 200)

  // Read-only GET still works.
  assert.equal((await thief.get(`/api/workspaces/${ws}`)).status, 200)

  // All workspace writes are refused as restricted.
  for (const [method, url, body] of [
    ['POST', `/api/workspaces/${ws}/invites`, { role: 'member' }],
    ['DELETE', `/api/workspaces/${ws}/projects/${project.id}/tokens/${createdToken.id}`, undefined],
    ['DELETE', `/api/workspaces/${ws}/members/${mem.user.id}`, {}],
    ['POST', `/api/workspaces/${ws}/projects`, { name: 'Rogue' }],
    ['PATCH', `/api/workspaces/${ws}`, { name: 'Hijacked' }],
  ]) {
    const res = await thief.call(method, url, body === undefined ? {} : { body })
    assert.equal(res.status, 403, `${method} ${url}`)
    assert.equal(res.json.error.code, 'reauth_required', `${method} ${url}`)
    assert.equal(res.json.error.stepUp, 'restricted', `${method} ${url}`)
  }
  hosted.rateLimiter.reset()
})

test('AUTH-6: upgrading a recovery session via passkey reauth rotates the session cookie and invalidates the old token', async () => {
  hosted.rateLimiter.reset()
  const owner = await signUp(hosted, { handle: 'ownr6' })
  const upgraded = createBrowser(hosted.port, hosted.origin)
  assert.equal((await upgraded.post('/auth/recovery', { handle: 'ownr6', code: owner.recoveryCodes[0] })).status, 200)
  const oldCookie = [...upgraded.jar].map(([name, value]) => `${name}=${value}`).join('; ')
  assert.ok(oldCookie, 'recovery session set a cookie')

  // Upgrade the recovery session with the owner's trusted passkey.
  const opts = await upgraded.post('/auth/reauth/options', {})
  assert.equal(opts.status, 200)
  const verify = await upgraded.post('/auth/reauth/verify', { response: owner.authenticator.assert(opts.json.options) })
  assert.equal(verify.status, 200)
  const newCookie = [...upgraded.jar].map(([name, value]) => `${name}=${value}`).join('; ')
  assert.notEqual(newCookie, oldCookie, 'session cookie must rotate on privilege upgrade')

  // Upgraded browser is now a full passkey session.
  const meNew = await upgraded.get('/auth/me')
  assert.equal(meNew.json.via, 'passkey')
  assert.equal(meNew.json.fresh, true)

  // A copied copy of the pre-upgrade cookie is dead.
  const stale = createBrowser(hosted.port, hosted.origin)
  const resOld = await stale.call('GET', '/auth/me', { headers: { Cookie: oldCookie } })
  assert.equal(resOld.json.user, null, 'pre-upgrade session token must be invalidated')
  hosted.rateLimiter.reset()
})

test('AUTH-4: adminIdle covers admin writes on viewer/member-mounted routes such as member removal', async () => {
  hosted.rateLimiter.reset()
  const owner = await signUp(hosted, { handle: 'ownr4' })
  const ws = owner.workspaceId
  const memInvite = await invite(owner, ws, 'member')
  const mem = await signUp(hosted, { handle: 'mem04', invite: memInvite })
  askAgain(hosted, ws, { cards: false, agents: false, tokens: false, members: false, data: false, adminIdle: true })

  clock += 13 * 3_600_000
  const remove = await owner.browser.call('DELETE', `/api/workspaces/${ws}/members/${mem.user.id}`, { body: {} })
  assert.equal(remove.status, 403)
  assert.equal(remove.json.error.code, 'reauth_required')
  assert.equal(remove.json.error.stepUp, 'adminIdle')

  await reauth(owner)
  const removeAfter = await owner.browser.call('DELETE', `/api/workspaces/${ws}/members/${mem.user.id}`, { body: {} })
  assert.equal(removeAfter.status, 200)
  hosted.rateLimiter.reset()
})

test('AUTH-8: share link passcodes require at least 8 characters', async () => {
  hosted.rateLimiter.reset()
  const owner = await signUp(hosted, { handle: 'ownr8' })
  const ws = owner.workspaceId
  const project = await createProject(owner, ws, 'Shares')
  assert.equal((await owner.browser.call('PATCH', `/api/workspaces/${ws}/settings`, { body: { shareLinks: true } })).status, 200)

  const tooShort = await owner.browser.post(`/api/workspaces/${ws}/projects/${project.id}/shares`, {
    mode: 'view',
    passcode: '1234567',
  })
  assert.equal(tooShort.status, 400)
  assert.equal(tooShort.json.error.code, 'invalid_passcode')

  const ok = await owner.browser.post(`/api/workspaces/${ws}/projects/${project.id}/shares`, {
    mode: 'view',
    passcode: '12345678',
  })
  assert.equal(ok.status, 201)
  hosted.rateLimiter.reset()
})
