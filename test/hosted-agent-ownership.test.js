// Agent ownership & Member BYO Agent IAM (Migration 26):
//   - Only the person who connected an agent can widen its audience; admins and owners can always narrow or revoke.
//   - Regular members can connect and manage ONLY their own connected agents while workspace.member_agents is on (default).
//   - Only a workspace owner can toggle memberAgents; turning it off immediately pauses member agents and blocks new ones.
//   - Demoting a member to viewer revokes their agent token; viewers can never connect agents.
//   - A member who connected their own agent with --approvals owner can answer its permission cards (and nobody else can).

import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { isAudienceWidening, tokenCreatorOk } from '../src/shared/permissions.js'
import { createRemote, pushDefinition, pushFiles } from '../src/remote/remote.js'
import { createProject, invite, signUp, startHostedServer, tokenCall, writeLocalCaptures } from './hosted-helpers.js'
import { connectAgent } from './hosted-chat-helpers.js'
import { sampleConfig } from './helpers.js'

const servers = []
after(async () => {
  for (const server of servers) await server.close()
})

test('isAudienceWidening enforces owner < members(U) < trusted lattice', () => {
  // From trusted: anything is equal or narrowing.
  assert.equal(isAudienceWidening({ audience: 'trusted', users: [] }, { audience: 'trusted', users: [] }), false)
  assert.equal(isAudienceWidening({ audience: 'trusted', users: [] }, { audience: 'members', users: ['u1', 'u2'] }), false)
  assert.equal(isAudienceWidening({ audience: 'trusted', users: [] }, { audience: 'owner', users: [] }), false)

  // From members([u1, u2]): dropping users or going to owner is narrowing; adding u3 or going to trusted is widening.
  assert.equal(isAudienceWidening({ audience: 'members', users: ['u1', 'u2'] }, { audience: 'owner', users: [] }), false)
  assert.equal(isAudienceWidening({ audience: 'members', users: ['u1', 'u2'] }, { audience: 'members', users: ['u1'] }), false)
  assert.equal(isAudienceWidening({ audience: 'members', users: ['u1', 'u2'] }, { audience: 'members', users: ['u1', 'u2'] }), false)
  assert.equal(isAudienceWidening({ audience: 'members', users: ['u1', 'u2'] }, { audience: 'members', users: ['u1', 'u3'] }), true)
  assert.equal(isAudienceWidening({ audience: 'members', users: ['u1', 'u2'] }, { audience: 'trusted', users: [] }), true)

  // From owner: moving to members (even empty) or trusted is widening; only owner stays owner.
  assert.equal(isAudienceWidening({ audience: 'owner', users: [] }, { audience: 'owner', users: [] }), false)
  assert.equal(isAudienceWidening({ audience: 'owner', users: [] }, { audience: 'members', users: [] }), true)
  assert.equal(isAudienceWidening({ audience: 'owner', users: [] }, { audience: 'members', users: ['u1'] }), true)
  assert.equal(isAudienceWidening({ audience: 'owner', users: [] }, { audience: 'trusted', users: [] }), true)

  // tokenCreatorOk allows member ONLY for pure connected-agent tokens (never extra admin scopes like push/resolve).
  assert.equal(tokenCreatorOk('member', { scopes: ['read', 'push'], memberAgents: true }), false)
  assert.equal(tokenCreatorOk('member', { scopes: ['read', 'reply', 'status', 'claim'], memberAgents: true }), false)
  assert.equal(tokenCreatorOk('member', { scopes: ['read', 'reply', 'status', 'claim', 'agent', 'push'], memberAgents: true }), false)
  assert.equal(tokenCreatorOk('member', { scopes: ['read', 'reply', 'status', 'claim', 'agent', 'resolve'], memberAgents: true }), false)
  assert.equal(tokenCreatorOk('member', { scopes: ['read', 'reply', 'status', 'claim', 'agent'], memberAgents: true }), true)
  assert.equal(tokenCreatorOk('member', { scopes: ['read', 'reply', 'status', 'claim', 'agent'], memberAgents: false }), false)
  assert.equal(tokenCreatorOk('viewer', { scopes: ['read', 'reply', 'status', 'claim', 'agent'], memberAgents: true }), false)
  assert.equal(tokenCreatorOk('admin', { scopes: ['read', 'push'], memberAgents: false }), true)
})

test('agent ownership & member BYO agent end-to-end: connector-only widening, admin narrowing, owner toggle, demotion', async () => {
  const hosted = await startHostedServer('agent-ownership-iam')
  servers.push(hosted)
  const fresh = () => hosted.db.prepare('UPDATE sessions SET verified_at = ?').run(new Date().toISOString())
  const api = (user, method, url, body) => user.browser.call(method, url, body === undefined ? {} : { body })

  const ada = await signUp(hosted, { handle: 'ada', displayName: 'Ada' })
  const ws = ada.workspaceId
  const ben = await signUp(hosted, { handle: 'ben', displayName: 'Ben', invite: await invite(ada, ws, 'admin') })
  const cyd = await signUp(hosted, { handle: 'cyd', displayName: 'Cyd', invite: await invite(ada, ws, 'member') })
  const dan = await signUp(hosted, { handle: 'dan', displayName: 'Dan', invite: await invite(ada, ws, 'member') })
  const eve = await signUp(hosted, { handle: 'eve', displayName: 'Eve', invite: await invite(ada, ws, 'viewer') })
  const project = await createProject(ada, ws, 'TeamApp')
  const consoleUrl = (rest = '') => `/api/workspaces/${ws}/projects/${project.id}${rest}`

  // Push a sample board and trust members in project agent policy.
  fresh()
  const pushTok = await ada.browser.post(consoleUrl('/tokens'), { name: 'push', scopes: ['read', 'push'] })
  const config = sampleConfig('agent-ownership-site')
  writeLocalCaptures(config, 'sample')
  const remote = createRemote({ origin: hosted.origin, token: pushTok.json.token })
  const begun = await remote.startPush(pushDefinition(config, config.boards[0]))
  for (const [area, name, file] of pushFiles(config, config.boards[0])) await remote.pushFile(begun.id, area, name, fs.readFileSync(file))
  await remote.commitPush(begun.id, {
    manifest: JSON.parse(fs.readFileSync(path.join(config.outputDir, 'sample', 'captures', 'manifest.json'), 'utf8')),
    variants: [],
  })
  assert.equal(
    (await api(ada, 'PUT', consoleUrl('/agent'), { trustedRoles: ['member', 'admin', 'owner'], approveNonAdmin: false })).status,
    200,
  )

  // Owner Ada connects her own agent; Member Cyd connects her own agent; Viewer Eve is refused.
  fresh()
  const adaAgent = await connectAgent(hosted, ada, { workspaceId: ws, projectId: project.id, name: 'AdaBot' })
  assert.ok(adaAgent.token)
  const cydAgent = await connectAgent(hosted, cyd, { workspaceId: ws, projectId: project.id, name: 'CydBot' })
  assert.ok(cydAgent.token)
  const eveAgent = await connectAgent(hosted, eve, { workspaceId: ws, projectId: project.id, name: 'EveBot' })
  assert.equal(eveAgent.status, 403)

  // Member Cyd cannot approve a plain (non-agent) `shapewall login` token.
  const plainStart = await (
    await fetch(`${hosted.origin}/api/v1/device/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'cyd-cli', purpose: 'login' }),
    })
  ).json()
  const plainApprove = await cyd.browser.post('/api/device/approve', {
    code: plainStart.userCode,
    workspaceId: ws,
    projectId: project.id,
    scopes: ['read', 'push'],
  })
  assert.equal(plainApprove.status, 403)

  // Console visibility: Ada & Ben see both agents; Cyd sees ONLY CydBot; Dan sees none; Eve gets 403.
  const adaList = await ada.browser.get(consoleUrl('/agents'))
  assert.deepEqual(adaList.json.agents.map((a) => a.name).sort(), ['AdaBot', 'CydBot'])
  const cydList = await cyd.browser.get(consoleUrl('/agents'))
  assert.equal(cydList.status, 200)
  assert.equal(cydList.json.scope, 'own')
  assert.deepEqual(
    cydList.json.agents.map((a) => a.name),
    ['CydBot'],
  )
  const danList = await dan.browser.get(consoleUrl('/agents'))
  assert.deepEqual(danList.json.agents, [])
  assert.equal((await eve.browser.get(consoleUrl('/agents'))).status, 403)

  // Member Cyd cannot touch AdaBot or admin-only endpoints (default agent, claim tokens).
  assert.equal((await api(cyd, 'PATCH', consoleUrl(`/agents/${adaAgent.agentId}`), { name: 'Stolen' })).status, 403)
  assert.equal((await api(cyd, 'DELETE', consoleUrl(`/agents/${adaAgent.agentId}`))).status, 403)
  assert.equal((await api(cyd, 'PUT', consoleUrl('/default-agent'), { agentId: cydAgent.agentId })).status, 403)
  assert.equal((await cyd.browser.get(consoleUrl('/claim-tokens'))).status, 403)

  // Board view marks `mine: true` only for the connector.
  const cydBoard = await cyd.browser.get(`/w/${ws}/p/${project.id}/api/boards/sample/agents`)
  assert.equal(cydBoard.json.agents.find((a) => a.name === 'CydBot').mine, true)
  assert.equal(cydBoard.json.agents.find((a) => a.name === 'AdaBot').mine, false)

  // CONNECTOR-ONLY WIDENING: neither Owner Ada nor Admin Ben can widen CydBot's audience!
  fresh()
  for (const actor of [ada, ben]) {
    const toMembers = await api(actor, 'PUT', consoleUrl(`/agents/${cydAgent.agentId}/audience`), {
      audience: 'members',
      users: [ben.user.id],
    })
    assert.equal(toMembers.status, 403, `non-connector ${actor.user.handle} blocked from widening to members`)
    assert.equal(toMembers.json.error.code, 'connector_only')
    const toTrusted = await api(actor, 'PUT', consoleUrl(`/agents/${cydAgent.agentId}/audience`), { audience: 'trusted' })
    assert.equal(toTrusted.status, 403, `non-connector ${actor.user.handle} blocked from widening to trusted`)
    assert.equal(toTrusted.json.error.code, 'connector_only')
  }

  // Connector Cyd CAN rename and widen her own agent (owner -> members([ben]) -> trusted).
  assert.equal((await api(cyd, 'PATCH', consoleUrl(`/agents/${cydAgent.agentId}`), { name: 'CydLaptop' })).status, 200)
  assert.equal(
    (
      await api(cyd, 'PUT', consoleUrl(`/agents/${cydAgent.agentId}/audience`), {
        audience: 'members',
        users: [ben.user.id],
      })
    ).status,
    200,
  )
  // Ben still cannot add Dan to CydLaptop's members list (widening!).
  const addDan = await api(ben, 'PUT', consoleUrl(`/agents/${cydAgent.agentId}/audience`), {
    audience: 'members',
    users: [ben.user.id, dan.user.id],
  })
  assert.equal(addDan.status, 403)
  assert.equal(addDan.json.error.code, 'connector_only')

  // Cyd widens to trusted; now Admin Ben CAN narrow it back to members([ben]) and then to owner!
  assert.equal((await api(cyd, 'PUT', consoleUrl(`/agents/${cydAgent.agentId}/audience`), { audience: 'trusted' })).status, 200)
  assert.equal(
    (
      await api(ben, 'PUT', consoleUrl(`/agents/${cydAgent.agentId}/audience`), {
        audience: 'members',
        users: [ben.user.id],
      })
    ).status,
    200,
  )
  assert.equal((await api(ben, 'PUT', consoleUrl(`/agents/${cydAgent.agentId}/audience`), { audience: 'owner' })).status, 200)

  // Approvals when CydLaptop's machine says --approvals owner: ONLY Cyd can answer (even though Cyd is a member!).
  hosted.db
    .prepare('UPDATE agents SET capabilities = ? WHERE id = ?')
    .run(JSON.stringify({ chat: true, edits: true, policy: { audience: 'owner', approvals: 'owner', auto: ['edits'] } }), cydAgent.agentId)
  // Cyd can toggle auto-approve on her own --approvals owner agent when changeRole is default ('admin');
  // Ada cannot take Cyd out of the loop, and if Owner Ada locks changeRole = 'owner', Cyd cannot bypass it!
  assert.equal((await api(ada, 'PUT', consoleUrl(`/agents/${cydAgent.agentId}/approval`), { rule: 'auto' })).status, 403)
  assert.equal((await api(cyd, 'PUT', consoleUrl(`/agents/${cydAgent.agentId}/approval`), { rule: 'auto' })).status, 200)
  // Ada CAN narrow it back to 'ask', and once Owner Ada locks changeRole = 'owner', Cyd gets 403 trying to turn auto back on.
  assert.equal(
    (await api(ada, 'PUT', consoleUrl(`/agents/${cydAgent.agentId}/approval`), { rule: 'ask', changeRole: 'owner' })).status,
    200,
  )
  assert.equal((await api(cyd, 'PUT', consoleUrl(`/agents/${cydAgent.agentId}/approval`), { rule: 'auto' })).status, 403)
  assert.equal((await api(cyd, 'PUT', consoleUrl(`/agents/${cydAgent.agentId}/approval`), { answerRole: 'owner' })).status, 403)
  // Restore changeRole = 'admin' cleanly.
  assert.equal((await api(ada, 'PUT', consoleUrl(`/agents/${cydAgent.agentId}/approval`), { changeRole: 'admin' })).status, 200)

  // Check board edits.answer: Cyd can answer CydLaptop's cards, Ada & Ben cannot.
  const cydBoard2 = await cyd.browser.get(`/w/${ws}/p/${project.id}/api/boards/sample/agents`)
  assert.equal(cydBoard2.json.agents.find((a) => a.id === cydAgent.agentId).edits.answer.ok, true)
  const adaBoard2 = await ada.browser.get(`/w/${ws}/p/${project.id}/api/boards/sample/agents`)
  assert.equal(adaBoard2.json.agents.find((a) => a.id === cydAgent.agentId).edits.answer.ok, false)

  // OWNER TOGGLE memberAgents: Admin Ben gets 403; Owner Ada toggles OFF -> pauses CydLaptop immediately; ON -> restores.
  assert.equal((await api(ben, 'PATCH', `/api/workspaces/${ws}/settings`, { memberAgents: false })).status, 403)
  assert.equal((await api(ada, 'PATCH', `/api/workspaces/${ws}/settings`, { memberAgents: false })).status, 200)
  assert.equal((await tokenCall(hosted, cydAgent.token, 'GET', '/api/v1/project')).status, 401, 'paused immediately')
  assert.equal((await cyd.browser.get(consoleUrl('/agents'))).status, 403)
  const blocked = await connectAgent(hosted, dan, { workspaceId: ws, projectId: project.id, name: 'DanBot' })
  assert.equal(blocked.status, 403)
  assert.equal(blocked.error.code, 'member_agents_disabled')

  // Turn memberAgents back ON: CydLaptop works again.
  assert.equal((await api(ada, 'PATCH', `/api/workspaces/${ws}/settings`, { memberAgents: true })).status, 200)
  assert.equal((await tokenCall(hosted, cydAgent.token, 'GET', '/api/v1/project')).status, 200)

  // Demoting Cyd to Viewer revokes her connected agent token permanently.
  fresh()
  assert.equal((await api(ada, 'PATCH', `/api/workspaces/${ws}/members/${cyd.user.id}`, { role: 'viewer' })).status, 200)
  assert.equal((await tokenCall(hosted, cydAgent.token, 'GET', '/api/v1/project')).status, 401)
  assert.equal((await cyd.browser.get(consoleUrl('/agents'))).status, 403)
})
