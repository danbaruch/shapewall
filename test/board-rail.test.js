import { test } from 'node:test'
import assert from 'node:assert/strict'
import { accountUrlFor, projectAgentsUrlFor } from '../client/src/board/railLinks.js'

test('the account page sits beside the workspace in the same console', () => {
  assert.equal(accountUrlFor('/w/ws_123'), '/account')
  assert.equal(accountUrlFor('console.html#/w/ws_123'), 'console.html#/account')
  assert.equal(accountUrlFor('/w/ws_123/members'), '/account')
})

test('projectAgentsUrlFor targets the project Agents tab in hosted and demo consoles', () => {
  assert.equal(projectAgentsUrlFor('/w/ws_123', 'ws_123', 'pr_456'), '/w/ws_123/projects/pr_456?tab=agents')
  assert.equal(projectAgentsUrlFor('/w/ws_123', 'ws_123', 'pr_456', 'ag_789'), '/w/ws_123/projects/pr_456?tab=agents&agent=ag_789')
  assert.equal(projectAgentsUrlFor('console.html#/w/ws_123', 'ws_123', 'pr_456'), 'console.html#/w/ws_123/projects/pr_456?tab=agents')
  assert.equal(projectAgentsUrlFor('/w/ws_123', null, 'pr_456'), null)
})
