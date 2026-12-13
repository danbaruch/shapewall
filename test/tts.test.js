// Browser read-aloud settings (client/src/chat/tts/settings.js).

import assert from 'node:assert/strict'
import test from 'node:test'
import {
  DEFAULT_READ_ALOUD,
  READ_ALOUD_KEY,
  SPEEDS,
  loadReadAloud,
  normalizeReadAloud,
  saveReadAloud,
} from '../client/src/chat/tts/settings.js'

function memoryStorage() {
  const data = new Map()
  return {
    data,
    getItem: (key) => (data.has(key) ? data.get(key) : null),
    setItem: (key, value) => data.set(key, String(value)),
  }
}

test('read-aloud settings normalize speed and tolerate corrupt or missing storage', () => {
  const storage = memoryStorage()
  assert.deepEqual(loadReadAloud(storage), DEFAULT_READ_ALOUD)
  assert.deepEqual(SPEEDS, [0.8, 1, 1.2, 1.5])
  const saved = saveReadAloud({ speed: 1.2, natural: true, voice: 'am_michael' }, storage)
  assert.deepEqual(saved, { speed: 1.2 })
  assert.deepEqual(JSON.parse(storage.data.get(READ_ALOUD_KEY)), saved)
  assert.deepEqual(loadReadAloud(storage), saved)
  assert.deepEqual(normalizeReadAloud({ speed: 99 }), { speed: 1 })
  storage.setItem(READ_ALOUD_KEY, '{not json')
  assert.deepEqual(loadReadAloud(storage), DEFAULT_READ_ALOUD)
  assert.deepEqual(loadReadAloud(null), DEFAULT_READ_ALOUD)
})
