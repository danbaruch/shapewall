import test from 'node:test'
import assert from 'node:assert/strict'
import { runPinFix, edit, editors } from '../src/cli/agent-fix.js'

function fixture() {
  const current = { body: 'Edit', status: 'open', page: { id: 'home' }, agentStatus: null, agentStatusAt: null }
  const replies = [],
    events = []
  const remote = {
    comment: async () => ({ comment: { ...current } }),
    setAgentStatus: async (b, id, next, { onlyFrom, expected }) => {
      assert.equal(expected.at, current.agentStatusAt)
      assert.ok(onlyFrom.includes(current.agentStatus))
      current.agentStatus = next
      current.agentStatusAt = String(events.push(next))
      return { comment: { ...current }, changed: true }
    },
    reply: async (b, id, { body, expected }) => {
      assert.equal(expected.at, current.agentStatusAt)
      replies.push(body)
    },
  }
  const run = (options) =>
    runPinFix({
      remote,
      board: 'site',
      id: 1,
      comment: { ...current },
      name: 'Editor',
      out: () => {},
      runEdit: async () => events.push('edit'),
      recapture: async () => {
        events.push('capture')
        return ['desktop', 'phone']
      },
      ...options,
    })
  return { run, current, replies, events }
}
test('the foreground process owns capture and posts a single review reply', async () => {
  const { run, current, replies, events } = fixture()
  assert.equal(await run(), 0)
  assert.deepEqual(events, ['working', 'edit', 'capture', 'done'])
  assert.equal(current.status, 'open')
  assert.equal(replies.length, 1)
  assert.match(replies[0], /desktop, phone/)
})
test('a capture failure can be recovered without another edit', async () => {
  const { run, events } = fixture()
  await assert.rejects(
    run({
      recapture: async () => {
        throw Error('offline')
      },
    }),
    /Recapture incomplete/,
  )
  await run({ runEdit: null })
  assert.deepEqual(events, ['working', 'edit', 'needs-human', 'working', 'capture', 'done'])
})
test('changing the request prevents the stale reply and releases the original status', async () => {
  const { run, current, replies } = fixture()
  await assert.rejects(
    run({
      runEdit: async () => {
        current.body = 'Different'
      },
    }),
  )
  assert.equal(current.agentStatus, 'needs-human')
  assert.deepEqual(replies, [])
})
test('a replacement run keeps its status even if capture finishes late', async () => {
  const { run, current, replies } = fixture()
  await assert.rejects(
    run({
      recapture: async () => {
        current.agentStatusAt = 'another run'
        return ['desktop']
      },
    }),
  )
  assert.equal(current.agentStatus, 'working')
  assert.deepEqual(replies, [])
})
test('an interrupted editor cannot complete the pin', async () => {
  const { run, events } = fixture()
  const controller = new AbortController()
  await assert.rejects(run({ signal: controller.signal, runEdit: async () => controller.abort() }))
  assert.deepEqual(events, ['working', 'needs-human'])
})
test('a clean exit alone is insufficient, and children get no board or unrelated credentials', async () => {
  const spawnFixture = (script) =>
    edit(
      process.execPath,
      ['-e', script],
      process.cwd(),
      'request',
      { ...process.env, SHAPEWALL_TOKEN: 'fixture', GH_TOKEN: 'fixture' },
      new AbortController().signal,
      () => {},
    )
  await assert.rejects(spawnFixture('process.stdin.resume()'), /No edit confirmed/)
  await spawnFixture(
    "process.stdin.on('data',chunk=>{if(!process.env.SHAPEWALL_TOKEN&&!process.env.GH_TOKEN&&String(chunk).trim()==='request')console.log('SHAPEWALL_EDITED')})",
  )
})

test('Antigravity print mode takes an argument and keeps the request off the command line', () => {
  const args = editors.antigravity[2]
  assert.ok(args.includes('--sandbox'))
  assert.ok(args.includes('--disable-slash-commands'))
  assert.ok(args.includes('--print'))
  assert.match(args[args.indexOf('--print') + 1], /stdin/)
})
test('editor failures give safe next steps without posting process output', async () => {
  for (const [stream, reason, expected] of [
    ['log', 'Error: No provider configured. Run goose configure', /goose configure/],
    ['error', 'Error 429\\nQuota exhausted', /usage limit/],
    ['log', 'Individual quota reached. Please upgrade your subscription to increase your limits.', /usage limit/],
    ['error', 'status: 429 RESOURCE_EXHAUSTED', /usage limit/],
    ['log', 'Failed to authenticate: this login reached its time limit. Run claude auth login', /claude auth login/],
    ['log', 'Not logged in', /Sign in to the agent/],
    ['error', 'unknown problem', /file permissions/],
  ]) {
    const { run, replies, events } = fixture()
    await assert.rejects(
      run({
        runEdit: () =>
          edit(
            process.execPath,
            ['-e', `console.${stream}("${reason} private-output");process.exitCode=1`],
            process.cwd(),
            'test',
            process.env,
            new AbortController().signal,
            () => {},
          ),
      }),
      expected,
    )
    assert.deepEqual(events, ['working', 'needs-human'])
    assert.match(replies[0], expected)
    assert.doesNotMatch(replies[0], /private-output/)
  }
})
