import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { effectiveAgentSettings, parseAgentSettings } from '../src/hosted/agent-policy.js'
import { TENANT_TABLES, tenant } from '../src/hosted/tenancy.js'
import { createProject, invite, signUp, startHostedServer } from './hosted-helpers.js'
import { connectAgent } from './hosted-chat-helpers.js'

let hosted, owner, ws, project
let clock = Date.parse('2026-12-07T14:00:00.000Z')
const now = () => new Date(clock)

before(async () => {
  hosted = await startHostedServer('wp5-per-agent-settings', { now, signup: 'open' })
  owner = await signUp(hosted, { handle: 'ownr' })
  ws = owner.workspaceId
  project = await createProject(owner, ws, 'Policy')
})
after(async () => hosted?.close())

test('PR-2: sparse per-agent overrides inherit project defaults and null clears an override', async () => {
  const connected = await connectAgent(hosted, owner, { workspaceId: ws, projectId: project.id, name: 'Worker', kind: 'claude' })
  const url = `/api/workspaces/${ws}/projects/${project.id}/agents/${connected.agentId}/settings`

  // Save only one field (onlyMentions: true); other 7 fields must stay un-overridden.
  const first = await owner.browser.call('PUT', url, { body: { onlyMentions: true } })
  assert.equal(first.status, 200, first.text)
  assert.deepEqual(first.json.agent.overrides, { onlyMentions: true })
  assert.equal(first.json.agent.settings.onlyMentions, true)
  assert.equal(first.json.agent.settings.dailyClaims, 50)

  // Changing the project default dailyClaims propagates to the agent because dailyClaims was not overridden.
  const pol = (await owner.browser.get(`/api/workspaces/${ws}/projects/${project.id}/agent`)).json.policy
  assert.equal(
    (await owner.browser.call('PUT', `/api/workspaces/${ws}/projects/${project.id}/agent`, { body: { ...pol, dailyClaims: 12 } })).status,
    200,
  )
  const listed = (await owner.browser.get(`/api/workspaces/${ws}/projects/${project.id}/agents`)).json.agents
  const worker = listed.find((a) => a.id === connected.agentId)
  assert.equal(worker.settings.dailyClaims, 12, 'non-overridden field inherits updated project default')
  assert.equal(worker.projectDefaults.dailyClaims, 12)
  assert.deepEqual(worker.overrides, { onlyMentions: true })

  // Passing null removes the override and restores project default inheritance.
  const cleared = await owner.browser.call('PUT', url, { body: { onlyMentions: null } })
  assert.equal(cleared.status, 200, cleared.text)
  assert.deepEqual(cleared.json.agent.overrides, {})
  assert.equal(cleared.json.agent.settings.onlyMentions, false)

  // Restore project policy.
  await owner.browser.call('PUT', `/api/workspaces/${ws}/projects/${project.id}/agent`, { body: pol })
})

test('PR-3: board override draftPr: true wins as a guardrail over an agent override draftPr: false', async () => {
  const t = tenant(hosted.db, ws)
  const pol = (await owner.browser.get(`/api/workspaces/${ws}/projects/${project.id}/agent`)).json.policy
  assert.equal(
    (
      await owner.browser.call('PUT', `/api/workspaces/${ws}/projects/${project.id}/agent`, {
        body: { ...pol, draftPr: false, boards: { strictboard: { draftPr: true } } },
      })
    ).status,
    200,
  )
  const fakeAgent = { project_id: project.id, settings: JSON.stringify({ draftPr: false }) }
  assert.equal(effectiveAgentSettings(t, fakeAgent, null).draftPr, false)
  assert.equal(effectiveAgentSettings(t, fakeAgent, 'strictboard').draftPr, true)

  await owner.browser.call('PUT', `/api/workspaces/${ws}/projects/${project.id}/agent`, { body: pol })
})

test('PR-4: admins can tighten a member-connected agent settings but cannot loosen them (connector_only)', async () => {
  const memInvite = await invite(owner, ws, 'member')
  const member = await signUp(hosted, { handle: 'mem5', invite: memInvite })
  const connected = await connectAgent(hosted, member, { workspaceId: ws, projectId: project.id, name: 'MemberBot', kind: 'claude' })
  const url = `/api/workspaces/${ws}/projects/${project.id}/agents/${connected.agentId}/settings`

  // Owner (non-connector) can tighten shell off and lower dailyClaims.
  const tightened = await owner.browser.call('PUT', url, { body: { shell: false, dailyClaims: 5 } })
  assert.equal(tightened.status, 200, tightened.text)
  assert.equal(tightened.json.agent.settings.shell, false)
  assert.equal(tightened.json.agent.settings.dailyClaims, 5)

  // Owner (non-connector) cannot loosen shell back on or raise dailyClaims.
  const loosenShell = await owner.browser.call('PUT', url, { body: { shell: true } })
  assert.equal(loosenShell.status, 403)
  assert.equal(loosenShell.json.error.code, 'connector_only')
  const loosenLimit = await owner.browser.call('PUT', url, { body: { dailyClaims: 25 } })
  assert.equal(loosenLimit.status, 403)
  assert.equal(loosenLimit.json.error.code, 'connector_only')

  // The connector themselves CAN loosen back to defaults.
  const selfReset = await member.browser.call('PUT', url, { body: { shell: null, dailyClaims: null } })
  assert.equal(selfReset.status, 200, selfReset.text)
  assert.equal(selfReset.json.agent.settings.shell, true)
})

test('PR-7: parseAgentSettings keeps valid keys when another key is invalid and fails closed on bad safety keys', () => {
  const parsed = parseAgentSettings(JSON.stringify({ shell: false, browser: 'bad', maxTier: 'root', dailyClaims: 10, dailyTurns: -5 }))
  assert.equal(parsed.shell, false)
  assert.equal(parsed.browser, false, 'corrupt browser safety key fails closed')
  assert.equal(parsed.maxTier, 'open', 'corrupt maxTier safety key fails closed')
  assert.equal(parsed.dailyClaims, 10, 'valid keys survive another corrupt key')
  assert.equal(Object.hasOwn(parsed, 'dailyTurns'), false)
})

test('PR-12 / PR-14: agent_icons is in TENANT_TABLES and upload route enforces dedicated rate limit', async () => {
  assert.ok(TENANT_TABLES.includes('agent_icons'))
  hosted.rateLimiter.reset()
  // 21 rapid avatar upload calls must hit the 20/min upload rate limiter before parsing PNG.
  let hit429 = false
  for (let i = 0; i < 22; i += 1) {
    const res = await owner.browser.call('PUT', '/auth/me/avatar', { body: { png: 'not-a-png' } })
    if (res.status === 429) {
      hit429 = true
      break
    }
  }
  assert.equal(hit429, true, 'dedicated upload rate limit must trigger 429 after 20 requests/min')
  hosted.rateLimiter.reset()
})

test('P-05: a per-agent value equal to the project default is not kept as an override', async () => {
  const connected = await connectAgent(hosted, owner, { workspaceId: ws, projectId: project.id, name: 'Equal', kind: 'claude' })
  const url = `/api/workspaces/${ws}/projects/${project.id}/agents/${connected.agentId}/settings`
  const saved = await owner.browser.call('PUT', url, { body: { draftPr: true, shell: true, dailyClaims: 50, onlyMentions: true } })
  assert.equal(saved.status, 200, saved.text)
  assert.deepEqual(saved.json.agent.overrides, { onlyMentions: true }, 'only the real change stays')
  const row = hosted.db.prepare('SELECT settings FROM agents WHERE id = ?').get(connected.agentId)
  assert.deepEqual(JSON.parse(row.settings), { onlyMentions: true })
})

test('P-05: older rows pinned to the default read as "Project default" and follow a later tightening', async () => {
  const connected = await connectAgent(hosted, owner, { workspaceId: ws, projectId: project.id, name: 'Pinned', kind: 'claude' })
  // What an older console stored: every field, equal to the defaults.
  const pinned = {
    maxTier: 'solo',
    shell: true,
    browser: true,
    draftPr: true,
    onlyMentions: false,
    dailyClaims: 50,
    maxOpenClaims: 3,
    dailyTurns: 200,
  }
  hosted.db.prepare('UPDATE agents SET settings = ? WHERE id = ?').run(JSON.stringify(pinned), connected.agentId)
  const list = async () =>
    (await owner.browser.get(`/api/workspaces/${ws}/projects/${project.id}/agents`)).json.agents.find((a) => a.id === connected.agentId)
  assert.deepEqual((await list()).overrides, {}, 'no Custom badge for values equal to the defaults')

  const pol = (await owner.browser.get(`/api/workspaces/${ws}/projects/${project.id}/agent`)).json.policy
  // Tightening the project reaches the agent: it no longer keeps 50 runs a day or non-draft PRs of its own.
  const tightened = await owner.browser.call('PUT', `/api/workspaces/${ws}/projects/${project.id}/agent`, {
    body: { ...pol, dailyClaims: 10, onlyMentions: true },
  })
  assert.equal(tightened.status, 200, tightened.text)
  const after = await list()
  assert.equal(after.settings.dailyClaims, 10)
  assert.equal(after.settings.onlyMentions, true)
  assert.deepEqual(after.overrides, {})

  // Loosening the project does not loosen an agent through a stored value: it stays (and now shows as Custom).
  hosted.db.prepare('UPDATE agents SET settings = ? WHERE id = ?').run(JSON.stringify({ dailyClaims: 10 }), connected.agentId)
  assert.equal(
    (await owner.browser.call('PUT', `/api/workspaces/${ws}/projects/${project.id}/agent`, { body: { ...pol, dailyClaims: 40 } })).status,
    200,
  )
  const loosened = await list()
  assert.equal(loosened.settings.dailyClaims, 10)
  assert.deepEqual(loosened.overrides, { dailyClaims: 10 })
  await owner.browser.call('PUT', `/api/workspaces/${ws}/projects/${project.id}/agent`, { body: pol })
})
