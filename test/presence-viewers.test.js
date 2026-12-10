import { test } from 'node:test'
import assert from 'node:assert/strict'
import { viewers } from '../client/src/board/presence/viewers.js'

const peer = (id, person, viewport = { x: 0, y: 0, zoom: 1 }) => ({ id, person, name: 'Dan', color: '#123456', viewport })

test('B-36: your other tabs are not other viewers, two tabs of one person are one, unnamed viewers still count', () => {
  // Me (tab 1), my second tab, Dana with two tabs, one public viewer: 5 sockets.
  const peers = [peer(2, 'me'), peer(3, 'dana', null), peer(4, 'dana')]
  const shown = viewers(peers, 5, 'me')
  assert.equal(shown.myOtherTabs, 1)
  assert.deepEqual(
    shown.others.map((item) => item.id),
    [4],
    'one entry for Dana, the tab with a view to follow',
  )
  assert.equal(shown.viewing, 3)
})

test('no person key (an older server): every peer is its own viewer', () => {
  const shown = viewers([peer(2, null), peer(3, null)], 3, null)
  assert.equal(shown.others.length, 2)
  assert.equal(shown.viewing, 3)
  assert.equal(viewers([], 0, null).viewing, 1)
})
