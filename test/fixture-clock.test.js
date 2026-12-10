// The demo export's fixed clock: fixture times read as recent, a visitor's
// own times read as they are.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { formatRelative, setFixtureClock, shownTime } from '../client/src/lib/utils.js'

test('fixture times are shown as if the fixtures were made now', () => {
  const now = Date.parse('2026-12-01T12:00:00Z')
  const fixturesAt = '2026-10-01T15:00:00.000Z'
  setFixtureClock(fixturesAt, now)
  const twoDaysBefore = new Date(Date.parse(fixturesAt) - 2 * 86400000).toISOString()
  assert.equal(shownTime(twoDaysBefore), now - 2 * 86400000)
  assert.match(formatRelative(twoDaysBefore, now), /2 days ago/)
  // A comment a visitor added after the fixtures: its real time.
  const visitor = new Date(now - 60000).toISOString()
  assert.equal(shownTime(visitor), now - 60000)
  assert.match(formatRelative(visitor, now), /1 minute ago/)
  // No fixture clock (every board but the demo): times as they are.
  setFixtureClock(null, now)
  assert.equal(shownTime(twoDaysBefore), Date.parse(twoDaysBefore))
  assert.ok(Number.isNaN(shownTime('nope')))
})

test('formatRelative: one wording, a day may be a word but weeks and months are numbers', () => {
  setFixtureClock(null)
  const now = Date.parse('2026-12-09T12:00:00Z')
  const at = (ms) => new Date(now + ms).toISOString()
  const DAY = 24 * 3600 * 1000
  assert.equal(formatRelative(at(-20 * 1000), now), 'just now')
  assert.equal(formatRelative(at(-DAY), now), 'yesterday')
  assert.equal(formatRelative(at(DAY), now), 'tomorrow')
  assert.equal(formatRelative(at(-3 * DAY), now), '3 days ago')
  // Never "last week" or "next month": they read badly after "Last seen" or "Expires".
  assert.equal(formatRelative(at(-8 * DAY), now), '1 week ago')
  assert.equal(formatRelative(at(31 * DAY), now), 'in 1 month')
  assert.equal(formatRelative(at(-400 * DAY), now), '1 year ago')
})
