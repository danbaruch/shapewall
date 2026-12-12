import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { tempDir } from './helpers.js'
import { pinLauncher, whileAssigned } from '../src/cli/agent-fix.js'
import { pinReviewQueue, mountPinEditor } from '../src/hosted/solo/pin-editor.js'

test('a pin review is bound to its session and consumed once, with only one editor at a time', async () => {
  const queue = pinReviewQueue()
  let runs = 0
  const plan = { run: async () => ++runs }
  const old = queue.offer('owner', plan)
  const review = queue.offer('owner', plan)
  assert.equal(queue.confirm('owner', old), null)
  assert.equal(queue.confirm('other', review), null)
  assert.equal(runs, 0)
  const done = queue.confirm('owner', review)
  assert.equal(queue.busy(), true)
  assert.equal(queue.offer('owner', plan), null)
  assert.equal(queue.confirm('owner', review), null)
  assert.equal(await done, 1)
  assert.equal(queue.busy(), false)
  assert.equal(queue.confirm('owner', review), null)
})
test('shutdown aborts the edit, waits for cleanup and refuses further previews', async () => {
  const queue = pinReviewQueue()
  let finished = false
  const review = queue.offer('owner', {
    run: async (signal) => {
      await new Promise((resolve) => signal.addEventListener('abort', resolve, { once: true }))
      finished = true
    },
  })
  const done = queue.confirm('owner', review)
  await Promise.resolve()
  await queue.close()
  await done
  assert.equal(finished, true)
  assert.equal(queue.offer('owner', {}), null)
})
test('only an interactive writable solo engine with chat and capture mounts the action', () => {
  const base = { pinEditor: true, signIn: 'local', allowCapture: true, chat: true }
  for (const option of [{ readOnly: true }, { allowCapture: false }, { chat: false }, { pinEditor: false }, { signIn: 'other' }])
    assert.equal(mountPinEditor({ solo: { ...base, ...option }, boardApi: {}, localGate: {} }, {}), null)
})
test('a withdrawn request stops the editor', async () => {
  let checks = 0
  await assert.rejects(
    whileAssigned(
      new AbortController().signal,
      async () => ++checks === 1,
      (signal) => new Promise((resolve) => signal.addEventListener('abort', resolve, { once: true })),
    ),
    { name: 'AbortError' },
  )
})
test('project launchers and a changed executable are refused', () => {
  const dir = tempDir('pin-launcher')
  const project = path.join(dir, 'project')
  fs.mkdirSync(project)
  const local = path.join(project, 'codex'),
    external = path.join(dir, 'codex')
  fs.writeFileSync(local, 'local')
  fs.writeFileSync(external, 'external')
  const env = { PATH: [project, dir].join(path.delimiter) }
  assert.throws(() => pinLauncher(project, local, env), /outside/)
  const launch = pinLauncher(project, external, env)
  assert.equal(launch().env.PATH, dir)
  fs.renameSync(external, external + '.old')
  fs.writeFileSync(external, 'replacement')
  assert.throws(launch, /changed/)
})
