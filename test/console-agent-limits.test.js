// The words next to the console's shell, browser and draft switches (P-01),
// the one meaning of a trust tier (P-02) and the "only its connector
// loosens" rule the Manage page mirrors from the server (P-16).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { TIER_ALLOWS, TIER_IDS, TIER_WHO, draftState, limitState, loosens, machineAllows } from '../client/src/console/lib/agent-limits.js'
import { isAgentSettingsLoosening } from '../src/hosted/agent-policy.js'

const linked = (summary) => ({ link: { connected: true, summary } })
const all = (states) => ({ solo: states, team: states, open: states })

test('tiers: most permissive first, one line each, no parentheticals', () => {
  assert.deepEqual(TIER_IDS, ['solo', 'team', 'open'])
  for (const id of TIER_IDS) {
    assert.ok(TIER_WHO[id] && TIER_ALLOWS[id], id)
    assert.doesNotMatch(TIER_ALLOWS[id], /\(|strictest|\u2014/, id)
  }
})

test("a switch is a limit: it says what is in effect on the agent's machine", () => {
  const off = linked({ chat: all({ shell: 'off', commands: 'off', browser: 'off', push: 'off' }) })
  const on = linked({ chat: all({ shell: 'ask', browser: 'on', push: 'on' }) })
  assert.equal(limitState({ key: 'shell', allowedHere: true, agent: off }).text, 'Allowed here, but off on its machine')
  assert.equal(limitState({ key: 'shell', allowedHere: true, agent: on }).text, 'On: its machine allows it')
  assert.equal(limitState({ key: 'browser', allowedHere: false, agent: on }).text, 'Off for this agent')
  assert.equal(limitState({ key: 'browser', allowedHere: true, cappedByProject: true, agent: on }).text, 'Off in project guardrails')
  assert.equal(limitState({ key: 'shell', allowedHere: true, agent: {} }).state, 'unknown', 'a watcher says nothing')
  assert.equal(draftState({ drafts: true, agent: off }).text, 'Its machine opens no pull requests')
  assert.equal(draftState({ drafts: true, agent: on }).state, 'on')
})

test('machineAllows honours the maximum trust tier', () => {
  const soloOnly = linked({ chat: { solo: { shell: 'on' }, team: { shell: 'off' }, open: { shell: 'off' } } })
  assert.equal(machineAllows(soloOnly, ['shell'], 'solo'), 'on')
  assert.equal(machineAllows(soloOnly, ['shell'], 'team'), 'off')
})

test('loosens() agrees with the server rule for every setting', () => {
  const saved = {
    maxTier: 'team',
    shell: false,
    browser: true,
    draftPr: true,
    onlyMentions: true,
    dailyClaims: 10,
    maxOpenClaims: 2,
    dailyTurns: 50,
  }
  const cases = [
    ['maxTier', 'solo'],
    ['maxTier', 'open'],
    ['shell', true],
    ['browser', false],
    ['draftPr', false],
    ['onlyMentions', false],
    ['dailyClaims', 11],
    ['dailyClaims', 9],
    ['maxOpenClaims', 3],
    ['dailyTurns', 50],
  ]
  for (const [key, value] of cases) {
    assert.equal(loosens(key, value, saved), isAgentSettingsLoosening(saved, { ...saved, [key]: value }), `${key}=${value}`)
  }
})
