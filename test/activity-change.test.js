// Activity's "before and after" (src/shared/activity-core.js changeOf): only what changed, in the
// settings screens' words, never raw keys or upload ids.
import assert from 'node:assert/strict'
import test from 'node:test'
import { activityCsv, activityEntry, changeOf, publicDetail } from '../src/shared/activity-core.js'
import { auditEntry } from '../src/hosted/admin.js'

test('agent settings saved together: only the fields that changed, with their labels', () => {
  const before = { maxTier: 'solo', shell: true, browser: true, draftPr: false, onlyMentions: false, dailyClaims: 50 }
  const after = { ...before, shell: false, dailyClaims: 20 }
  assert.deepEqual(changeOf('agent_settings_changed', { name: 'Harry', before, after }), {
    before: 'Shell commands: on; Runs per day: 50',
    after: 'Shell commands: off; Runs per day: 20',
  })
})

test('an uploaded icon reads as one, never as its id', () => {
  const change = changeOf('agent_identity_changed', {
    before: { icon: 'bot', tint: 'blue', kind: 'claude' },
    after: { icon: 'upload:6d0159f7aaaaaaaaaaaaaaaaaaaaaaaa', tint: null, kind: 'claude' },
  })
  assert.deepEqual(change, { before: 'Icon: bot; Color: blue', after: 'Icon: uploaded image; Color: none' })
  assert.doesNotMatch(JSON.stringify(change), /upload:|6d0159f7|kind/)
})

test('a lone setting stays a bare value; simple from/to entries are unchanged', () => {
  assert.deepEqual(changeOf('agent_approval_rule_changed', { before: { rule: 'ask' }, after: { rule: 'auto' } }), {
    before: 'ask',
    after: 'auto',
  })
  assert.deepEqual(changeOf('member_role_changed', { from: 'member', to: 'admin' }), { before: 'member', after: 'admin' })
  assert.deepEqual(changeOf('share_links_enabled', {}), { before: 'off', after: 'on' })
  assert.deepEqual(
    changeOf('agent_audience_changed', { before: { audience: 'all', users: [] }, after: { audience: 'some', users: ['us_1', 'us_2'] } }),
    {
      before: 'Who can use it: all; People: 0 people',
      after: 'Who can use it: some; People: 2 people',
    },
  )
})

test('session lookup tags never leave the server: account rows in Activity, the Audit log and both exports', () => {
  const tag = 'b33e8007dcdd666bbc5160263bdf83e6'
  const row = {
    id: 7,
    action: 'sessions_revoked',
    target: null,
    at: '2026-12-09T00:00:00.000Z',
    ip: '127.0.0.1',
    handle: 'ada',
    user_name: 'Ada',
    token_id: null,
    detail: JSON.stringify({ ended: [tag, tag.replace('b', 'c')] }),
  }
  const audit = auditEntry(row)
  assert.deepEqual(audit.detail, { sessionsEnded: 2 })
  const names = () => ({ agent: new Map(), project: new Map() })
  // An entry that reached Activity with its raw detail (the demo builds its own) is stripped there too.
  const entry = activityEntry({ ...audit, detail: JSON.parse(row.detail) }, names, { account: true })
  assert.deepEqual(entry.detail, { sessionsEnded: 2 })
  const csv = activityCsv([entry])
  assert.doesNotMatch(csv, new RegExp(tag))
  assert.doesNotMatch(JSON.stringify(entry), /"ended"/)
  assert.deepEqual(publicDetail({ via: 'tailnet' }), { via: 'tailnet' })
})
