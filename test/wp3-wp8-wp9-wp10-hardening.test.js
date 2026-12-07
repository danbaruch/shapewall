import assert from 'node:assert/strict'
import path from 'node:path'
import { test } from 'node:test'
import { createRateLimiter, ACCOUNT_LIMITS } from '../src/shared/ratelimit.js'
import { rateLimitKeyForIp } from '../src/hosted/guards.js'
import { migrate, openDatabase } from '../src/hosted/db.js'
import { tempDir } from './helpers.js'

test('AUTH-3: rate limiter stays bounded under attacker-chosen keys and deletes undone entries', () => {
  const limiter = createRateLimiter({ maxEntries: 100 })
  // Fill the IP bucket (limit 30).
  for (let i = 0; i < 30; i += 1) {
    const attempt = limiter.attempt([
      ['recoveryFail', `h${i}\u00001.2.3.4`, ACCOUNT_LIMITS.recoveryFail],
      ['recoveryFailIp', '1.2.3.4', ACCOUNT_LIMITS.recoveryFailIp],
    ])
    assert.equal(attempt.ok, true)
  }
  const sizeAtLimit = limiter.size()
  // 2000 subsequent blocked attempts with unique handles must NOT allocate any new Map entries.
  for (let i = 0; i < 2000; i += 1) {
    const attempt = limiter.attempt([
      ['recoveryFail', `attacker-${i}\u00001.2.3.4`, ACCOUNT_LIMITS.recoveryFail],
      ['recoveryFailIp', '1.2.3.4', ACCOUNT_LIMITS.recoveryFailIp],
    ])
    assert.equal(attempt.ok, false)
  }
  assert.equal(limiter.size(), sizeAtLimit, 'blocked attempts must not grow rate-limiter map')

  // Distinct keys beyond maxEntries stay strictly capped.
  for (let i = 0; i < 250; i += 1) {
    limiter.hit('ceremony', `198.51.100.${i}`, ACCOUNT_LIMITS.ceremony)
  }
  assert.ok(limiter.size() <= 100, `rate-limiter map must stay <= maxEntries (got ${limiter.size()})`)

  // Successful attempt removes entries whose count drops to 0.
  limiter.reset()
  const ok = limiter.attempt([
    ['recoveryFail', 'alice\u00001.2.3.4', ACCOUNT_LIMITS.recoveryFail],
    ['recoveryFailIp', '1.2.3.4', ACCOUNT_LIMITS.recoveryFailIp],
  ])
  assert.equal(ok.ok, true)
  assert.equal(limiter.size(), 2)
  ok.success()
  assert.equal(limiter.size(), 0)
})

test('AUTH-3: IPv6 addresses collapse to their /64 prefix for per-IP rate limiting', () => {
  assert.equal(rateLimitKeyForIp('2001:db8:abcd:1234::1'), '2001:0db8:abcd:1234::/64')
  assert.equal(rateLimitKeyForIp('2001:db8:abcd:1234:ffff:ffff:ffff:9999'), '2001:0db8:abcd:1234::/64')
  assert.equal(rateLimitKeyForIp('::ffff:203.0.113.10'), '203.0.113.10')
  assert.equal(rateLimitKeyForIp('203.0.113.10'), '203.0.113.10')
})

test('DATA-5: migrate refuses a database whose schema version is newer than this binary', async () => {
  const dir = tempDir('wp10-newer-schema')
  const db = await openDatabase(path.join(dir, 'hosted.db'))
  try {
    db.prepare('INSERT INTO schema_migrations(version) VALUES (999)').run()
    assert.throws(() => migrate(db), /newer than this Shapewall build/)
  } finally {
    db.close()
  }
})
