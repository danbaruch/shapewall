// Live @mentions in hosted comment replies: mentioning an online connected
// agent in a human reply re-addresses and wakes it for a read-only answer,
// while offline agents, active claims/branches, resolved threads, backticked
// mentions, and agent-authored replies are never disturbed.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { createRemote, pushDefinition, pushFiles } from '../src/remote/remote.js'
import { createProject, createToken, signUp, startHostedServer, tokenCall, writeLocalCaptures } from './hosted-helpers.js'
import { connectAgent, startLink, until } from './hosted-chat-helpers.js'
import { sampleConfig } from './helpers.js'

let hosted
let ada
let project
let alpha
let beta
let offlineAgent
const links = []
const boardUrl = () => `/w/${ada.workspaceId}/p/${project.id}/api/boards/sample`

before(async () => {
  hosted = await startHostedServer('hosted-reply-mentions', { signup: 'open' })
  ada = await signUp(hosted, { handle: 'ada' })
  project = await createProject(ada, ada.workspaceId, 'Site')
  const pushToken = await createToken(ada, ada.workspaceId, project.id, ['read', 'push'])
  const config = sampleConfig('hosted-reply-mentions')
  writeLocalCaptures(config, 'sample')
  const remote = createRemote({ origin: hosted.origin, token: pushToken })
  const started = await remote.startPush(pushDefinition(config, config.boards[0]))
  for (const [area, name, file] of pushFiles(config, config.boards[0])) await remote.pushFile(started.id, area, name, fs.readFileSync(file))
  const manifest = JSON.parse(fs.readFileSync(path.join(config.outputDir, 'sample', 'captures', 'manifest.json'), 'utf8'))
  await remote.commitPush(started.id, { manifest, variants: [] })

  alpha = await connectAgent(hosted, ada, {
    workspaceId: ada.workspaceId,
    projectId: project.id,
    name: 'Alpha',
    kind: 'codex',
    audience: 'trusted',
  })
  beta = await connectAgent(hosted, ada, {
    workspaceId: ada.workspaceId,
    projectId: project.id,
    name: 'Beta',
    kind: 'claude',
    audience: 'trusted',
  })
  offlineAgent = await connectAgent(hosted, ada, {
    workspaceId: ada.workspaceId,
    projectId: project.id,
    name: 'Offline',
    kind: 'goose',
    audience: 'trusted',
  })
  assert.equal(alpha.status, 200)
  assert.equal(beta.status, 200)
  assert.equal(offlineAgent.status, 200)

  const linkAlpha = startLink(hosted, alpha.token, { kind: 'codex' })
  const linkBeta = startLink(hosted, beta.token, { kind: 'claude' })
  links.push(linkAlpha, linkBeta)
  assert.ok(await linkAlpha.ready)
  assert.ok(await linkBeta.ready)
})

after(async () => {
  for (const link of links) await link.stop()
  await hosted?.close()
})

async function createComment(body) {
  const res = await ada.browser.post(`${boardUrl()}/comments`, {
    pageId: 'home',
    viewport: 'desktop',
    x: 20,
    y: 30,
    body,
  })
  assert.equal(res.status, 201, JSON.stringify(res.json))
  return res.json.comment
}

async function getComment(id) {
  const res = await ada.browser.get(`${boardUrl()}/comments?status=all`)
  assert.equal(res.status, 200)
  return res.json.comments.find((c) => c.id === id)
}

test('reply @mention wakes an online connected agent on a done comment, ignores offline/backticks/agent replies, and protects working/branch-ready/resolved', async () => {
  // 1. Start a comment mentioning @alpha; wait for Alpha to answer and mark it done.
  const made = await createComment('@alpha check the homepage header')
  await until(async () => {
    const current = await getComment(made.id)
    return current?.agentStatus === 'done' && (current.replies || []).length >= 1
  }, 'Alpha to finish answering #1')

  // 2. Mentioning an offline agent in a reply must NOT clear agentStatus or stomp agentId.
  const offReply = await ada.browser.post(`${boardUrl()}/comments/${made.id}/replies`, { body: '@offline are you there?' })
  assert.equal(offReply.status, 201)
  assert.equal(offReply.json.comment.agentStatus, 'done', 'offline mention leaves done status intact')
  assert.equal(offReply.json.comment.agentId, alpha.agentId, 'offline mention does not reassign agentId')

  // 3. Mentioning @beta inside inline code backticks must NOT wake Beta.
  const codeReply = await ada.browser.post(`${boardUrl()}/comments/${made.id}/replies`, { body: 'Mention `@beta` in docs only' })
  assert.equal(codeReply.status, 201)
  assert.equal(codeReply.json.comment.agentStatus, 'done', 'backticked mention does not wake agent')
  assert.equal(codeReply.json.comment.agentId, alpha.agentId)

  // 4. An agent-authored reply via token API mentioning @beta must NOT wake Beta (loop breaker).
  const agentReply = await tokenCall(hosted, alpha.token, 'POST', `/api/v1/boards/sample/comments/${made.id}/replies`, {
    body: { body: '@beta please take a look' },
  })
  assert.equal(agentReply.status, 201)
  const afterAgentReply = await getComment(made.id)
  assert.equal(afterAgentReply.agentStatus, 'done', 'agent-authored reply never wakes another agent')
  assert.equal(afterAgentReply.agentId, alpha.agentId)

  // 5. Human reply mentioning online @beta wakes Beta: clears done -> addresses Beta -> Beta replies!
  const beforeCount = (await getComment(made.id)).replies.length
  const liveReply = await ada.browser.post(`${boardUrl()}/comments/${made.id}/replies`, {
    body: '@beta what do you think of the spacing?',
  })
  assert.equal(liveReply.status, 201)
  assert.equal(liveReply.json.comment.agentId, beta.agentId, 'comment re-addressed to online Beta')
  assert.equal(liveReply.json.comment.agentStatus, null, 'done cleared so Beta can claim and answer')
  await until(async () => {
    const current = await getComment(made.id)
    return (
      current?.agentStatus === 'done' &&
      (current.replies || []).length >= beforeCount + 2 &&
      current.replies.some((r) => r.agentId === beta.agentId || r.author === 'Beta')
    )
  }, 'Beta to claim and answer the reply mention')

  // 6. Protected state: branch-ready must NEVER be stomped by a reply @mention.
  const setBranch = await ada.browser.call('PATCH', `${boardUrl()}/comments/${made.id}`, { body: { agentStatus: 'branch-ready' } })
  assert.equal(setBranch.status, 200)
  const branchReply = await ada.browser.post(`${boardUrl()}/comments/${made.id}/replies`, { body: '@alpha look at this branch' })
  assert.equal(branchReply.status, 201)
  assert.equal(branchReply.json.comment.agentStatus, 'branch-ready', 'branch-ready is never stomped')

  // 7. Resolved comment must NEVER be reopened or re-dispatched by a reply @mention.
  const resClose = await ada.browser.call('PATCH', `${boardUrl()}/comments/${made.id}`, { body: { status: 'resolved' } })
  assert.equal(resClose.status, 200)
  const resolvedReply = await ada.browser.post(`${boardUrl()}/comments/${made.id}/replies`, { body: '@beta post-resolve note' })
  assert.equal(resolvedReply.status, 201)
  assert.equal(resolvedReply.json.comment.status, 'resolved', 'resolved comment stays resolved')
})
