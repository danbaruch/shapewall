// `shapewall serve` liveness: serve.json survives pid reuse detection.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { recordedServe, runningBoardUrl, writeServeState } from '../src/serve-state.js'
import { sampleConfig } from './helpers.js'

test('serve.json: a recycled pid is not a running server', () => {
  const config = sampleConfig('serve-state-reuse')
  assert.equal(writeServeState(config, 'http://127.0.0.1:4777/'), true)
  assert.equal(runningBoardUrl(config), 'http://127.0.0.1:4777/')
  const file = path.join(config.outputDir, 'serve.json')
  const state = JSON.parse(fs.readFileSync(file, 'utf8'))
  if (state.start === null) return // no /proc start times here: the pid alone decides
  // Same pid (alive), another start time: a crashed server's pid now in use.
  fs.writeFileSync(file, JSON.stringify({ ...state, start: '1' }))
  assert.equal(runningBoardUrl(config), null)
  assert.equal(recordedServe(config).alive, false)
  assert.equal(recordedServe(config).port, 4777, 'still says which port it was')
  // A file from an older Shapewall (no start time): the pid decides, as before.
  const { start, ...legacy } = state
  assert.equal(typeof start, 'string')
  fs.writeFileSync(file, JSON.stringify(legacy))
  assert.equal(runningBoardUrl(config), 'http://127.0.0.1:4777/')
})
