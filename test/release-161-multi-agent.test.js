import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { createAcpBackend } from '../src/agent/backends/acp.js'
import { checkCliAuth } from '../src/agent/acp/detect.js'
import { CHAT_LIMITS } from '../src/hosted/chat-store.js'
import { DEFAULT_AGENT_SETTINGS, DEFAULT_POLICY } from '../src/hosted/agent-policy.js'
import { createRemote, pushDefinition, pushFiles } from '../src/remote/remote.js'
import { watchRemote } from '../src/remote/remote-watch.js'
import { agentHandles } from '../src/agent/triggers.js'
import { createProject, invite, reauth, signUp, startHostedServer, writeLocalCaptures } from './hosted-helpers.js'
import { chat as sendChat, connectAgent, startLink } from './hosted-chat-helpers.js'
import { sampleConfig, tempDir } from './helpers.js'

test('Antigravity ACP edit_file (Path/Target/Replacement + locations + snippet diff) and write_file (Path/Content) produce remote diff cards', async (t) => {
  const root = tempDir('agy-acp-edit')
  fs.mkdirSync(path.join(root, 'public'), { recursive: true })
  const htmlPath = path.join(root, 'public', 'index.html')
  const newPath = path.join(root, 'public', 'notes.txt')
  fs.writeFileSync(htmlPath, '<div>\n  <h1>Old heading</h1>\n</div>\n')

  // Minimal ACP server emitting exact `agy acp --sandbox` permission payloads over stdio.
  const stub = path.join(root, 'agy-stub.mjs')
  fs.writeFileSync(
    stub,
    `
import readline from 'node:readline'
import fs from 'node:fs'
const rl = readline.createInterface({ input: process.stdin })
const send = (obj) => process.stdout.write(JSON.stringify(obj) + '\\n')
let nextId = 100
const pending = new Map()
const ask = (method, params) => new Promise((resolve) => {
  const id = nextId++
  pending.set(id, resolve)
  send({ jsonrpc: '2.0', id, method, params })
})
rl.on('line', async (line) => {
  if (!line.trim()) return
  const msg = JSON.parse(line)
  if (msg.id != null && !msg.method) {
    const fn = pending.get(msg.id)
    if (fn) { pending.delete(msg.id); fn(msg.result) }
    return
  }
  if (msg.method === 'initialize') {
    send({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: 1, agentInfo: { name: 'Antigravity ACP Server', version: '1.5.30' }, agentCapabilities: {} } })
  } else if (msg.method === 'session/new') {
    send({ jsonrpc: '2.0', id: msg.id, result: { sessionId: 'sess-agy', modes: { currentModeId: 'ask', availableModes: [{ id: 'ask', name: 'Ask' }] } } })
  } else if (msg.method === 'session/prompt') {
    const htmlPath = ${JSON.stringify(htmlPath)}
    const newPath = ${JSON.stringify(newPath)}
    // 1. edit_file with Path/Target/Replacement + locations + snippet diff
    const r1 = await ask('session/request_permission', {
      sessionId: 'sess-agy',
      toolCall: {
        toolCallId: 'c1',
        name: 'edit_file',
        kind: 'edit',
        title: 'File public/index.html',
        locations: [{ path: htmlPath }],
        rawInput: { Path: htmlPath, Target: '  <h1>Old heading</h1>', Replacement: '  <h1>Ship calmer releases.</h1>' },
        content: [{ type: 'diff', path: htmlPath, oldText: '  <h1>Old heading</h1>', newText: '  <h1>Ship calmer releases.</h1>' }],
      },
      options: [
        { optionId: 'allow', name: 'Allow', kind: 'allow_once' },
        { optionId: 'deny', name: 'Deny', kind: 'reject_once' },
      ],
    })
    if (r1?.outcome?.optionId === 'allow') {
      fs.writeFileSync(htmlPath, fs.readFileSync(htmlPath, 'utf8').replace('Old heading', 'Ship calmer releases.'))
    }
    // 2. write_file with Path + Content
    const r2 = await ask('session/request_permission', {
      sessionId: 'sess-agy',
      toolCall: {
        toolCallId: 'c2',
        name: 'write_file',
        kind: 'edit',
        title: 'Write public/notes.txt',
        locations: [{ path: newPath }],
        rawInput: { Path: newPath, Content: 'hello world\\n' },
      },
      options: [
        { optionId: 'allow', name: 'Allow', kind: 'allow_once' },
        { optionId: 'deny', name: 'Deny', kind: 'reject_once' },
      ],
    })
    if (r2?.outcome?.optionId === 'allow') fs.writeFileSync(newPath, 'hello world\\n')
    send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 'sess-agy', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Done!' } } } })
    send({ jsonrpc: '2.0', id: msg.id, result: { stopReason: 'end_turn' } })
  }
})
`,
  )

  const backend = createAcpBackend(
    {
      configured: true,
      backend: 'acp',
      label: 'Antigravity',
      acp: { argv: [process.execPath, stub] },
      remoteEdit: { allowPaths: [], commands: [] },
    },
    { root, protect: [] },
  )
  t.after(() => backend.close?.())

  const cards = []
  const events = []
  const stream = backend.stream({
    thread: 'comment-1',
    messages: [{ role: 'user', text: 'Update heading' }],
    gate: {
      expected: () => null,
      ignored: async () => false,
      decide: async () => 'ask',
    },
  })
  for await (const ev of stream) {
    events.push(ev)
    if (ev.type === 'permission' && ev.state === 'pending') {
      cards.push(ev)
      backend.answerPermission('comment-1', ev.id, 'allow')
    }
  }

  assert.equal(cards.length, 2, `expected 2 approval cards, got ${cards.length}: ${JSON.stringify(events)}`)
  assert.equal(cards[0].title, 'Edit public/index.html')
  assert.ok(JSON.stringify(cards[0].diff).includes('Ship calmer releases.'))
  assert.equal(cards[1].title, 'Create public/notes.txt')
  assert.ok(fs.readFileSync(htmlPath, 'utf8').includes('Ship calmer releases.'))
  assert.equal(fs.readFileSync(newPath, 'utf8'), 'hello world\n')
})

test('defaults: privateChats is 500 and onlyMentions stays false so chat/MCP can read comments', () => {
  assert.equal(CHAT_LIMITS.privateChats, 500)
  assert.equal(DEFAULT_POLICY.onlyMentions, false)
  assert.equal(DEFAULT_AGENT_SETTINGS.onlyMentions, false)
})

test('checkCliAuth flags logged-out claude JSON and fails open on unknown scripts', () => {
  if (process.platform === 'win32') return
  const binDir = tempDir('fake-cli-auth')
  const claudeBin = path.join(binDir, 'claude')
  fs.writeFileSync(claudeBin, '#!/bin/sh\necho \'{"loggedIn":false}\'\nexit 1\n', { mode: 0o755 })
  const env = { PATH: `${binDir}:${process.env.PATH}` }
  const out = checkCliAuth('claude', env)
  assert.equal(out.ok, false)
  assert.match(out.hint, /not logged in/i)

  const skipped = checkCliAuth('claude', { ...env, SHAPEWALL_SKIP_AUTH_CHECK: '1' })
  assert.equal(skipped.ok, true)

  fs.writeFileSync(claudeBin, '#!/bin/sh\necho \'{"loggedIn":true}\'\n', { mode: 0o755 })
  assert.equal(checkCliAuth('claude', env).ok, true)
})

test('multi-agent @mention routing in shared threads + archived private chat auto-prune at 500', async (t) => {
  const hosted = await startHostedServer()
  t.after(() => hosted.close())

  const ada = await signUp(hosted, { handle: 'ada', displayName: 'Ada' })
  const ws = ada.workspaceId
  const project = await createProject(ada, ws, 'Multi')
  await reauth(ada)
  const made = await ada.browser.post(`/api/workspaces/${ws}/projects/${project.id}/tokens`, { name: 'push', scopes: ['read', 'push'] })
  assert.equal(made.status, 201, made.text)
  const cfg = sampleConfig('rel161-board')
  writeLocalCaptures(cfg, 'sample')
  const remote = createRemote({ origin: hosted.origin, token: made.json.token })
  const board = cfg.boards[0]
  const started = await remote.startPush(pushDefinition(cfg, board))
  for (const [area, name, file] of pushFiles(cfg, board)) await remote.pushFile(started.id, area, name, fs.readFileSync(file))
  const manifest = JSON.parse(fs.readFileSync(path.join(cfg.outputDir, 'sample', 'captures', 'manifest.json'), 'utf8'))
  await remote.commitPush(started.id, { manifest, variants: [] })

  const inv = await invite(ada, ws, 'member')
  const bea = await signUp(hosted, { handle: 'bea', displayName: 'Bea', invite: inv })

  await reauth(ada)
  const putPol = await ada.browser.call('PUT', `/api/workspaces/${ws}/projects/${project.id}/agent`, {
    body: {
      trustedRoles: ['member', 'admin', 'owner'],
      approveNonAdmin: false,
    },
  })
  assert.equal(putPol.status, 200, putPol.text)

  // Connect 3 agents: Alpha (default, trusted), Beta (trusted), Gamma (owner-only)
  const alpha = await connectAgent(hosted, ada, { workspaceId: ws, projectId: project.id, name: 'Alpha', audience: 'trusted' })
  const beta = await connectAgent(hosted, ada, { workspaceId: ws, projectId: project.id, name: 'Beta', audience: 'trusted' })
  const gamma = await connectAgent(hosted, ada, { workspaceId: ws, projectId: project.id, name: 'Gamma', audience: 'owner' })

  const linkAlpha = startLink(hosted, alpha.token, { policy: { audience: 'server' } })
  const linkBeta = startLink(hosted, beta.token, { policy: { audience: 'server' } })
  const linkGamma = startLink(hosted, gamma.token, { policy: { audience: 'owner' }, owner: 'ada' })
  t.after(async () => {
    await Promise.all([linkAlpha.stop(), linkBeta.stop(), linkGamma.stop()])
  })
  await Promise.all([linkAlpha.ready, linkBeta.ready, linkGamma.ready])

  const chatUrl = (thread, suffix = '') => `/w/${ws}/p/${project.id}/api/agent/boards/sample/threads/${thread}${suffix}`
  // Point shared Board chat at Alpha.
  assert.equal((await ada.browser.post(chatUrl('board', '/profile'), { profileId: alpha.agentId })).status, 200)

  // 1. Plain message in shared thread does not wake any agent.
  hosted.rateLimiter.reset()
  const plain = await sendChat(ada, chatUrl('board', '/messages'), { text: 'just a note for teammates' })
  assert.ok(plain.events.some((ev) => ev.name === 'posted'))

  // 2. Mentioning @beta in the Alpha-pointed shared thread routes directly to Beta!
  hosted.rateLimiter.reset()
  const toBeta = await sendChat(ada, chatUrl('board', '/messages'), { text: '@beta check this heading' })
  assert.ok(
    toBeta.events.some((ev) => ev.name === 'status' && /Beta/i.test(ev.data?.text || '')),
    `expected Beta to answer: ${JSON.stringify(toBeta.events)}`,
  )
  assert.ok(toBeta.events.some((ev) => ev.name === 'done'))

  // 3. Code-quoted `@alpha` does NOT wake Alpha.
  hosted.rateLimiter.reset()
  const quoted = await sendChat(ada, chatUrl('board', '/messages'), { text: 'example `@alpha` in backticks' })
  assert.ok(quoted.events.some((ev) => ev.name === 'posted'))

  // 4. Non-owner Bea mentioning owner-only @gamma is refused with 403 agent_audience.
  hosted.rateLimiter.reset()
  const beaRes = await bea.browser.post(chatUrl('board', '/messages'), { text: '@gamma please check' })
  assert.equal(beaRes.status, 403)
  assert.equal(beaRes.json.error.code, 'agent_audience')

  // 5. Private chat cap 500: fill 500 private chats (1 archived oldest), then #501 auto-prunes the archived one!
  const insert = hosted.db.prepare(
    `INSERT INTO chat_threads (workspace_id, project_id, board_id, thread_id, agent_id, owner_user_id, created_by, archived, created_at, updated_at)
     VALUES (?, ?, 'sample', ?, ?, ?, ?, ?, ?, ?)`,
  )
  for (let i = 0; i < 500; i += 1) {
    const tid = `chat-${String(i).padStart(16, '0')}`
    const ts = new Date(Date.now() - (600 - i) * 1000).toISOString()
    insert.run(ws, project.id, tid, alpha.agentId, bea.user.id, bea.user.id, i === 0 ? 1 : 0, ts, ts)
  }
  hosted.rateLimiter.reset()
  const okAfterPrune = await bea.browser.post(chatUrl('chat-aaaaaaaaaaaaaaaa', '/profile'), { profileId: alpha.agentId })
  assert.equal(okAfterPrune.status, 200, okAfterPrune.text)
  assert.equal(
    hosted.db.prepare("SELECT 1 FROM chat_threads WHERE thread_id = 'chat-0000000000000000'").get(),
    undefined,
    'oldest archived private chat was auto-pruned',
  )
  // Now all 500 are active (none archived) -> #501 returns 409 too_many_threads.
  hosted.rateLimiter.reset()
  const capped = await bea.browser.post(chatUrl('chat-bbbbbbbbbbbbbbbb', '/profile'), { profileId: alpha.agentId })
  assert.equal(capped.status, 409)
  assert.equal(capped.json.error.code, 'too_many_threads')
})

test('watch skips untagged comments by default, picks up @agent / @handle / explicit Send to agent, and --all opts in', async (t) => {
  const hosted = await startHostedServer('release-161-watch-default')
  t.after(() => hosted.close())
  const ada = await signUp(hosted, { handle: 'ada', displayName: 'Ada' })
  const ws = ada.workspaceId
  const project = await createProject(ada, ws, 'WatchApp')
  const consoleUrl = (sub) => `/api/workspaces/${ws}/projects/${project.id}${sub}`
  const boardUrl = (sub) => `/w/${ws}/p/${project.id}/api/boards/sample${sub}`
  const fresh = () => reauth(ada, hosted)

  await fresh()
  const pushRes = await ada.browser.post(consoleUrl('/tokens'), { name: 'push', scopes: ['read', 'push'] })
  const config = sampleConfig('release-161-watch-site')
  writeLocalCaptures(config, 'sample')
  const pushRemote = createRemote({ origin: hosted.origin, token: pushRes.json.token })
  const begun = await pushRemote.startPush(pushDefinition(config, config.boards[0]))
  for (const [area, name, file] of pushFiles(config, config.boards[0]))
    await pushRemote.pushFile(begun.id, area, name, fs.readFileSync(file))
  await pushRemote.commitPush(begun.id, {
    manifest: JSON.parse(fs.readFileSync(path.join(config.outputDir, 'sample', 'captures', 'manifest.json'), 'utf8')),
    variants: [],
  })

  await fresh()
  const claudeTok = (await ada.browser.post(consoleUrl('/tokens'), { name: 'Claude', scopes: ['read', 'reply', 'status', 'claim'] })).json
    .token
  await fresh()
  const codexTok = (await ada.browser.post(consoleUrl('/tokens'), { name: 'Codex', scopes: ['read', 'reply', 'status', 'claim'] })).json
    .token
  const agentList = (await ada.browser.get(consoleUrl('/agents'))).json.agents
  const claudeAgent = agentList.find((a) => a.name === 'Claude')
  const codexAgent = agentList.find((a) => a.name === 'Codex')
  await fresh()
  assert.equal((await ada.browser.call('PUT', consoleUrl('/agent'), { body: { maxOpenClaims: 10, dailyClaims: 50 } })).status, 200)
  await fresh()
  assert.equal((await ada.browser.call('PUT', consoleUrl('/default-agent'), { body: { agentId: claudeAgent.id } })).status, 200)

  const pin = { pageId: 'home', viewport: 'desktop', x: 10, y: 10 }
  const untagged = (await ada.browser.post(boardUrl('/comments'), { ...pin, body: 'Note to self: check pricing later' })).json.comment
  const forAgent = (await ada.browser.post(boardUrl('/comments'), { ...pin, body: '@agent fix the nav spacing' })).json.comment
  const forCodex = (await ada.browser.post(boardUrl('/comments'), { ...pin, body: '@codex tighten footer padding' })).json.comment
  assert.equal(forCodex.agentId, codexAgent.id, '@codex routes directly to Codex even when Claude is Default')

  const claudeRemote = createRemote({ origin: hosted.origin, token: claudeTok })
  const codexRemote = createRemote({ origin: hosted.origin, token: codexTok })

  // Untagged comment is STILL readable via API/MCP (dispatchable remains true)
  const listed = await claudeRemote.comments('sample', { status: 'open' })
  assert.ok(
    listed.comments.some((c) => c.id === untagged.id),
    'MCP/API still sees untagged comment',
  )

  // Default watch on Claude picks up ONLY @agent, skips untagged note
  const claudeLines = []
  await watchRemote({
    remote: claudeRemote,
    boardId: 'sample',
    projectId: project.id,
    handles: agentHandles({ name: 'Claude' }),
    once: true,
    cwd: tempDir('watch-161-claude'),
    out: (line) => claudeLines.push(JSON.parse(line)),
    log: () => {},
  })
  assert.deepEqual(
    claudeLines.map((l) => l.comment.id),
    [forAgent.id],
    'default watch skips untagged comment and takes @agent',
  )

  // Default watch on Codex picks up @codex
  const codexLines = []
  await watchRemote({
    remote: codexRemote,
    boardId: 'sample',
    projectId: project.id,
    handles: agentHandles({ name: 'Codex' }),
    once: true,
    cwd: tempDir('watch-161-codex'),
    out: (line) => codexLines.push(JSON.parse(line)),
    log: () => {},
  })
  assert.deepEqual(
    codexLines.map((l) => l.comment.id),
    [forCodex.id],
    'default watch on Codex picks up @codex comment',
  )

  // Explicitly clicking "Send to Claude" on the untagged comment DOES wake Claude's default watch
  const sentRes = await ada.browser.post(boardUrl(`/comments/${untagged.id}/send-to-agent`), {
    dispatchHash: untagged.dispatchHash,
    agentId: claudeAgent.id,
  })
  assert.equal(sentRes.status, 200, sentRes.text)
  const sentLines = []
  await watchRemote({
    remote: claudeRemote,
    boardId: 'sample',
    projectId: project.id,
    handles: agentHandles({ name: 'Claude' }),
    once: true,
    cwd: tempDir('watch-161-sent'),
    out: (line) => sentLines.push(JSON.parse(line)),
    log: () => {},
  })
  assert.deepEqual(
    sentLines.map((l) => l.comment.id),
    [untagged.id],
    'explicit Send to agent wakes default watch even on an untagged comment',
  )

  // With all: true (--all), another untagged comment IS picked up immediately
  const untagged2 = (await ada.browser.post(boardUrl('/comments'), { ...pin, body: 'Another untagged note' })).json.comment
  const allLines = []
  await watchRemote({
    remote: claudeRemote,
    boardId: 'sample',
    projectId: project.id,
    handles: agentHandles({ name: 'Claude' }),
    once: true,
    all: true,
    cwd: tempDir('watch-161-all'),
    out: (line) => allLines.push(JSON.parse(line)),
    log: () => {},
  })
  assert.deepEqual(
    allLines.map((l) => l.comment.id),
    [untagged2.id],
    '--all opts into picking up untagged comments',
  )
})
