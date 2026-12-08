import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { after, before, test } from 'node:test'
import { createRemote, pushDefinition, pushFiles } from '../src/remote/remote.js'
import { changeEventType } from '../src/hosted/events.js'
import { cleanImportedComment } from '../src/hosted/import.js'
import { sweepWorkspaceClaims } from '../src/hosted/claim-sweep.js'
import { createAgentStore } from '../src/hosted/agents.js'
import { tenant } from '../src/hosted/tenancy.js'
import { sampleConfig } from './helpers.js'
import { createProject, createToken, invite, signUp, startHostedServer, writeLocalCaptures } from './hosted-helpers.js'
import { connectAgent } from './hosted-chat-helpers.js'

let hosted, owner, ws, project, remote, base, t
let clock = Date.parse('2026-12-07T12:00:00.000Z')
const now = () => new Date(clock)

before(async () => {
  hosted = await startHostedServer('wp1-claim-lifecycle', { now, signup: 'open' })
  owner = await signUp(hosted, { handle: 'ownr' })
  ws = owner.workspaceId
  project = await createProject(owner, ws, 'Board')
  const token = await createToken(owner, ws, project.id, ['read', 'reply', 'status', 'claim', 'push', 'resolve'])
  remote = createRemote({ origin: hosted.origin, token })
  const config = sampleConfig('wp1-claim-lifecycle')
  writeLocalCaptures(config, 'sample')
  const board = config.boards[0]
  const start = await remote.startPush(pushDefinition(config, board))
  for (const [area, name, file] of pushFiles(config, board)) await remote.pushFile(start.id, area, name, fs.readFileSync(file))
  await remote.commitPush(start.id, {
    manifest: JSON.parse(fs.readFileSync(path.join(config.outputDir, 'sample/captures/manifest.json'), 'utf8')),
    variants: [],
  })
  base = `/w/${ws}/p/${project.id}/api/boards/sample`
  t = tenant(hosted.db, ws)
})
after(async () => hosted?.close())

test('AGENTS-1: toggling onlyMentions mid-claim does not end the active claim or strand the comment', async () => {
  const madeA = await owner.browser.post(`${base}/comments`, { pageId: 'home', viewport: 'desktop', x: 10, y: 10, body: 'Fix the header' })
  const a = madeA.json.comment.id
  assert.equal((await remote.setAgentStatus('sample', a, 'queued', { onlyFrom: [null] })).changed, true)
  assert.equal((await remote.setAgentStatus('sample', a, 'working')).changed, true)

  // Admin tightens project policy to onlyMentions while comment A is actively working.
  t.run('UPDATE projects SET agent_policy = :p WHERE workspace_id = :ws AND id = :id', {
    id: project.id,
    p: JSON.stringify({ onlyMentions: true }),
  })

  const madeB = await owner.browser.post(`${base}/comments`, {
    pageId: 'home',
    viewport: 'desktop',
    x: 20,
    y: 20,
    body: '@agent fix the footer',
  })
  const b = madeB.json.comment.id
  assert.equal((await remote.setAgentStatus('sample', b, 'queued', { onlyFrom: [null] })).changed, true)

  // Claim A must still be open so the holder can finish it cleanly.
  const openClaimsA = t.all(
    "SELECT id, ended_at FROM agent_claims WHERE workspace_id = :ws AND board_id = 'sample' AND comment_number = :id AND ended_at IS NULL",
    { id: a },
  )
  assert.equal(openClaimsA.length, 1, 'active claim on A must stay open when policy tightens mid-work')
  assert.equal((await remote.setAgentStatus('sample', a, 'done')).changed, true)
  assert.equal((await remote.setAgentStatus('sample', b, 'done')).changed, true)

  // Restore default project policy for subsequent tests.
  t.run("UPDATE projects SET agent_policy = '{}' WHERE workspace_id = :ws AND id = :id", { id: project.id })
})

test('PR-5: member-connected agent maxOpenClaims is enforced across concurrent claims', async () => {
  const memInvite = await invite(owner, ws, 'member')
  const member = await signUp(hosted, { handle: 'mem1', invite: memInvite })
  const connected = await connectAgent(hosted, member, {
    workspaceId: ws,
    projectId: project.id,
    name: 'Helper',
    kind: 'claude',
    audience: 'trusted',
  })
  const memRemote = createRemote({ origin: hosted.origin, token: connected.token })
  const agentId = connected.agentId

  // Set per-agent maxOpenClaims to 1 on the member's agent.
  const save = await member.browser.call('PUT', `/api/workspaces/${ws}/projects/${project.id}/agents/${agentId}/settings`, {
    body: { maxOpenClaims: 1 },
  })
  assert.equal(save.status, 200, save.text)

  const c1 = (await owner.browser.post(`${base}/comments`, { pageId: 'home', viewport: 'desktop', x: 15, y: 15, body: 'Task 1' })).json
    .comment.id
  const c2 = (await owner.browser.post(`${base}/comments`, { pageId: 'home', viewport: 'desktop', x: 25, y: 25, body: 'Task 2' })).json
    .comment.id
  assert.equal((await memRemote.setAgentStatus('sample', c1, 'queued', { onlyFrom: [null] })).changed, true)
  // Second concurrent claim must be refused by maxOpenClaims: 1 instead of closing c1's claim.
  await assert.rejects(() => memRemote.setAgentStatus('sample', c2, 'queued', { onlyFrom: [null] }), /limit|budget/i)
  assert.equal((await memRemote.setAgentStatus('sample', c1, 'done')).changed, true)
})

test('PR-1: default agent with onlyMentions falls back to any agent on plain comments and hides them in list', async () => {
  const agents = (await owner.browser.get(`/api/workspaces/${ws}/projects/${project.id}/agents`)).json.agents
  const primary = agents.find((a) => a.name !== 'Helper')
  assert.ok(primary)
  assert.equal(
    (
      await owner.browser.call('PUT', `/api/workspaces/${ws}/projects/${project.id}/default-agent`, {
        body: { agentId: primary.id },
      })
    ).status,
    200,
  )
  assert.equal(
    (
      await owner.browser.call('PUT', `/api/workspaces/${ws}/projects/${project.id}/agents/${primary.id}/settings`, {
        body: { onlyMentions: true },
      })
    ).status,
    200,
  )

  const plain = await owner.browser.post(`${base}/comments`, {
    pageId: 'home',
    viewport: 'desktop',
    x: 30,
    y: 30,
    body: 'Plain note without mention',
  })
  assert.equal(plain.status, 201)
  assert.equal(plain.json.comment.agentId, null, 'plain comment must not be stranded on a mention-only default agent')

  const listed = await remote.comments('sample')
  assert.ok(
    !listed.comments.some((c) => c.id === plain.json.comment.id),
    'mention-only agent listing must not include comments without @agent or its handle',
  )

  // Clean up default & setting.
  await owner.browser.call('PUT', `/api/workspaces/${ws}/projects/${project.id}/default-agent`, { body: { agentId: null } })
  await owner.browser.call('PUT', `/api/workspaces/${ws}/projects/${project.id}/agents/${primary.id}/settings`, {
    body: { onlyMentions: false },
  })
})

test('DATA-1 / PR-10: changeEventType covers waiting-ok, token revoke, agent settings/icon, claim-tokens, and github routes', () => {
  assert.equal(changeEventType('/w/ws_1/p/pr_1/api/boards/main/waiting-ok/send', 'POST'), 'comment.vouched')
  assert.equal(changeEventType('/api/v1/boards/main/waiting-ok/send', 'POST'), 'comment.vouched')
  assert.equal(changeEventType('/api/workspaces/ws_1/projects/pr_1/tokens/tk_1', 'DELETE'), 'comment.updated')
  assert.equal(changeEventType('/api/workspaces/ws_1/projects/pr_1/tokens/tk_1', 'PATCH'), null)
  assert.equal(changeEventType('/api/workspaces/ws_1/projects/pr_1/agents/ag_1/settings', 'PUT'), 'comment.updated')
  assert.equal(changeEventType('/api/workspaces/ws_1/projects/pr_1/agents/ag_1/icon', 'PUT'), 'comment.updated')
  assert.equal(changeEventType('/api/workspaces/ws_1/projects/pr_1/claim-tokens/tk_1/agent', 'POST'), 'comment.updated')
  assert.equal(changeEventType('/api/workspaces/ws_1/projects/pr_1/claim-tokens/tk_1/claim', 'POST'), 'comment.updated')
  assert.equal(changeEventType('/api/v1/boards/main/comments/4/github/issue', 'POST'), 'comment.updated')
  assert.equal(changeEventType('/api/v1/boards/main/comments/4/github/pulls', 'POST'), 'comment.updated')
})

test('DATA-11: importing a comment with local working/queued status clears agent_status instead of stranding it', () => {
  const baseItem = {
    importKey: 'a'.repeat(64),
    localId: 91,
    pageId: 'home',
    viewport: 'desktop',
    x: 50,
    y: 50,
    body: 'Imported working comment',
    author: 'Local',
    status: 'open',
    createdAt: '2026-12-07T00:00:00.000Z',
    updatedAt: '2026-12-07T00:00:00.000Z',
    replies: [],
  }
  assert.equal(cleanImportedComment({ ...baseItem, agentStatus: 'working' }).agentStatus, null)
  assert.equal(cleanImportedComment({ ...baseItem, agentStatus: 'queued' }).agentStatus, null)
  assert.equal(cleanImportedComment({ ...baseItem, agentStatus: 'done' }).agentStatus, 'done')
  assert.equal(cleanImportedComment({ ...baseItem, agentStatus: 'needs-human' }).agentStatus, 'needs-human')
  assert.equal(cleanImportedComment({ ...baseItem, agentStatus: 'branch-ready' }).agentStatus, 'branch-ready')
})

test('AGENTS-8: claim sweep only skips stale claims for active fix turns, not regular chat turns', async () => {
  const made = await owner.browser.post(`${base}/comments`, {
    pageId: 'home',
    viewport: 'desktop',
    x: 40,
    y: 40,
    body: 'Stale watcher task',
  })
  const cid = made.json.comment.id
  assert.equal((await remote.setAgentStatus('sample', cid, 'queued', { onlyFrom: [null] })).changed, true)
  assert.equal((await remote.setAgentStatus('sample', cid, 'working')).changed, true)

  // Advance past staleMs (10 min).
  clock += 15 * 60_000
  const fakeHub = {
    ofThread: (_ws, _pr, _board, threadId) => (threadId === `comment-${cid}` ? { kind: 'chat' } : null),
  }
  const handed = sweepWorkspaceClaims({
    db: hosted.db,
    t,
    agentsFor: (tenantHandle) => createAgentStore(tenantHandle, { now }),
    hub: fakeHub,
    now,
  })
  assert.ok(
    handed.some((item) => item.number === cid),
    'stale watcher claim must still sweep during a non-fix chat turn',
  )
})
