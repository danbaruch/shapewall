// A sideways-scrolling row in the chat (the phone's prompt chips, a wide
// table in an answer) fades at an edge that has more behind it
// (client/src/chat/edgeFade.js).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { edgeFadeStyle, scrollEdges } from '../client/src/chat/edgeFade.js'

test('scrollEdges: nothing hidden, more to the right, both sides, the end', () => {
  assert.deepEqual(scrollEdges({ scrollLeft: 0, scrollWidth: 300, clientWidth: 300 }), { start: false, end: false })
  assert.deepEqual(scrollEdges({ scrollLeft: 0, scrollWidth: 650, clientWidth: 388 }), { start: false, end: true })
  assert.deepEqual(scrollEdges({ scrollLeft: 120, scrollWidth: 650, clientWidth: 388 }), { start: true, end: true })
  assert.deepEqual(scrollEdges({ scrollLeft: 262, scrollWidth: 650, clientWidth: 388 }), { start: true, end: false })
  // A pixel of rounding is not "more".
  assert.deepEqual(scrollEdges({ scrollLeft: 0, scrollWidth: 301, clientWidth: 300 }), { start: false, end: false })
  // Right to left: scrollLeft runs negative.
  assert.deepEqual(scrollEdges({ scrollLeft: -120, scrollWidth: 650, clientWidth: 388 }), { start: true, end: true })
})

test('edgeFadeStyle: a mask only where something is hidden', () => {
  assert.equal(edgeFadeStyle({ start: false, end: false }), null)
  const end = edgeFadeStyle({ start: false, end: true })
  assert.match(end.maskImage, /^linear-gradient\(to right, #000,.*transparent\)$/)
  assert.equal(end.WebkitMaskImage, end.maskImage)
  const both = edgeFadeStyle({ start: true, end: true })
  assert.match(both.maskImage, /^linear-gradient\(to right, transparent,.*transparent\)$/)
})
