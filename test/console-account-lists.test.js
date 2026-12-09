// The Account page's lists (client/src/console/lib/account-lists.js): sessions grouped by device and
// address, repeats in Account activity folded, and which device labels are phones.
import assert from 'node:assert/strict'
import test from 'node:test'
import { collapseEvents, groupSessions, isMobileDevice, sameVia } from '../client/src/console/lib/account-lists.js'
import { securityLabel } from '../client/src/console/lib/security-labels.js'

const session = (id, device, ip, lastSeenAt, extra = {}) => ({
  id,
  device,
  ip,
  via: 'tailnet',
  createdAt: '2026-12-01T00:00:00.000Z',
  lastSeenAt,
  current: false,
  ...extra,
})

test('identical device and address rows are one, with a count; this browser’s row comes first', () => {
  const groups = groupSessions([
    session('a', 'Chrome on Linux · box', '100.64.0.2', '2026-12-09T08:00:00.000Z'),
    session('b', 'Chrome on Linux · box', '100.64.0.2', '2026-12-09T09:00:00.000Z'),
    session('c', 'Chrome on Linux · box', '100.64.0.2', '2026-12-09T07:00:00.000Z', { current: true }),
    session('d', 'Chrome on Android · phone', '100.64.0.9', '2026-12-09T10:00:00.000Z'),
    session('e', 'Chrome on Linux · box', '100.64.0.3', '2026-12-08T10:00:00.000Z'),
  ])
  assert.deepEqual(
    groups.map((group) => [group.device, group.ip, group.count, group.current, group.others.length]),
    [
      ['Chrome on Linux · box', '100.64.0.2', 3, true, 2],
      ['Chrome on Android · phone', '100.64.0.9', 1, false, 1],
      ['Chrome on Linux · box', '100.64.0.3', 1, false, 1],
    ],
  )
  assert.equal(groups[0].lastSeenAt, '2026-12-09T09:00:00.000Z', 'the most recent activity of the group')
  assert.equal(sameVia(groups.flatMap((group) => group.sessions)), 'tailnet')
  assert.equal(sameVia([session('x', 'a', 'b', 'c'), session('y', 'a', 'b', 'c', { via: 'passkey' })]), null)
})

test('phones and tablets get the phone icon, iPhone included', () => {
  for (const device of ['Safari on iPhone', 'Chrome on Android · pixel', 'Safari on iPad', 'Safari on iOS'])
    assert.equal(isMobileDevice(device), true)
  for (const device of ['Chrome on Linux', 'Firefox on Windows', 'Safari on macOS', null, '']) assert.equal(isMobileDevice(device), false)
})

test('consecutive identical account events fold into the newest, with how many and since when', () => {
  const signIn = (id, at, ip = '100.64.0.2') => ({ id, at, ip, action: 'signed_in', detail: { via: 'tailnet', device: 'Chrome on Linux' } })
  const events = [
    signIn(9, '2026-12-09T09:00:00.000Z'),
    signIn(8, '2026-12-09T08:00:00.000Z'),
    signIn(7, '2026-12-09T07:00:00.000Z'),
    { id: 6, at: '2026-12-09T06:00:00.000Z', action: 'passkey_added', detail: {} },
    signIn(5, '2026-12-09T05:00:00.000Z'),
    signIn(4, '2026-12-09T04:00:00.000Z', '100.64.0.3'),
  ]
  const rows = collapseEvents(events, (event) => [event.action, securityLabel(event), event.ip].join('|'))
  assert.deepEqual(
    rows.map((row) => [row.id, row.count, row.earliestAt]),
    [
      [9, 3, '2026-12-09T07:00:00.000Z'],
      [6, 1, '2026-12-09T06:00:00.000Z'],
      [5, 1, '2026-12-09T05:00:00.000Z'],
      [4, 1, '2026-12-09T04:00:00.000Z'],
    ],
  )
})

test('a session the server ended says why', () => {
  assert.equal(
    securityLabel({ action: 'session_ended', detail: { reason: 'replaced' } }),
    'Signed out: older session replaced by a newer sign-in',
  )
  assert.equal(securityLabel({ action: 'session_ended', detail: { reason: 'expired' } }), 'Signed out: session expired')
  assert.equal(securityLabel({ action: 'session_ended', detail: { reason: 'operator' } }), 'Signed out by the server operator')
  assert.equal(securityLabel({ action: 'session_ended', detail: { reason: 'constructor' } }), 'Signed out')
})
