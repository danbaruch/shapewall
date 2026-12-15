// B-04: the @ list and the mention filter name each agent once, with a role
// when two share a name, and never offer a handle made from a login token's
// name; a line under a message or reply says when a mention reaches no agent.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { boardPeople } from '../src/mentions.js'
import { mentionAgents } from '../client/src/board/hostedAgents.js'
import { deliveryAgents, mentionDelivery, tokenAuthorHandles } from '../client/src/chat/delivery.js'

const list = {
  agents: [
    { id: 'a1', name: 'Harry', kind: 'chat', link: { chats: true }, handles: ['harry'], state: 'online' },
    { id: 'a2', name: 'Harry (ibuypower)', kind: 'watcher', handles: ['harry-ibuypower'], state: 'offline' },
    { id: 'a3', name: 'Codex', kind: 'watcher', handles: ['codex'], state: 'online' },
  ],
}
const comments = [
  { id: 1, author: 'Dan', authorHandle: 'dan', body: 'Fix the header', replies: [{ id: 1, author: 'Harry', agent: true, body: 'Done.' }] },
  { id: 2, author: 'ibuypower (shapewall login)', authorAgent: true, body: 'Captured', replies: [] },
]

test('mentionAgents: each agent once under its handle, with a role only when two share a name', () => {
  const agents = mentionAgents(list)
  assert.deepEqual(
    agents.map((agent) => [agent.handle, agent.role]),
    [
      ['harry', 'Chat'],
      ['harry-ibuypower', 'Watcher'],
      ['codex', null],
    ],
  )
  assert.equal(mentionAgents(null), null, 'not loaded: the board does not know its agents')
})

test('boardPeople with agents: no handle from a login token or an agent reply author, agents listed once', () => {
  const people = boardPeople(comments, { agents: mentionAgents(list) })
  const handles = people.map((person) => person.handle)
  assert.ok(!handles.includes('ibuypower-shapewall-login'), 'a login token is nobody to mention')
  assert.equal(handles.filter((handle) => handle === 'harry').length, 1)
  assert.ok(handles.includes('harry-ibuypower') && handles.includes('codex') && handles.includes('dan'))
  assert.equal(people.find((person) => person.handle === 'harry').role, 'Chat')
  // Without the agents list (a local board) authors count as before.
  assert.ok(boardPeople(comments).some((person) => person.handle === 'ibuypower-shapewall-login'))
})

test('mentionDelivery in a chat: the thread agent is quiet, another agent or a token name gets a line', () => {
  const people = boardPeople(comments, { agents: mentionAgents(list) })
  const base = { where: 'chat', threadHandles: ['agent', 'harry'], people, tokenHandles: tokenAuthorHandles(comments), suggest: 'harry' }
  const agents = mentionAgents(list).map((agent) => ({ name: agent.name, handles: [agent.handle], online: true }))
  assert.equal(mentionDelivery({ ...base, agents, text: '@harry fix it' }), null)
  assert.equal(mentionDelivery({ ...base, agents, text: 'thanks @dan' }), null, 'people are not agents')
  assert.equal(
    mentionDelivery({ ...base, agents, text: '@codex look' }),
    'Codex does not answer in this chat. Mention @harry or use Send to agent.',
  )
  assert.equal(
    mentionDelivery({ ...base, agents, text: '@ibuypower-shapewall-login hi' }),
    'No agent answers @ibuypower-shapewall-login. Mention @harry or use Send to agent.',
  )
  assert.equal(mentionDelivery({ ...base, agents, text: '`@codex` in code' }), null, 'quoted handles are not mentions')
  assert.equal(mentionDelivery({ ...base, agents, text: '@codex', author: { role: 'assistant' } }), null, 'an agent wrote it')
})

test('mentionDelivery on a comment and a reply', () => {
  const people = boardPeople(comments, { agents: mentionAgents(list) })
  const agents = deliveryAgents(list)
  const base = { people, agents, tokenHandles: tokenAuthorHandles(comments), suggest: 'harry' }
  assert.equal(mentionDelivery({ ...base, where: 'comment', text: '@harry please fix' }), null, 'Sent to ... already says it')
  // Online connected chat agent: wakes on reply @mention, so no dead-end disclaimer.
  assert.equal(mentionDelivery({ ...base, where: 'reply', text: '@harry check this' }), null)
  // Offline connected chat agent: clear note without misleading "Use Send to agent".
  assert.equal(
    mentionDelivery({
      ...base,
      agents: [{ name: 'Antigravity', handles: ['antigravity'], online: false, linked: true }],
      where: 'reply',
      text: '@antigravity check this',
    }),
    'Antigravity is offline and will not see this mention until it reconnects.',
  )
  // Legacy watchers without a live link keep the watcher disclaimer.
  assert.equal(
    mentionDelivery({ ...base, where: 'reply', text: '@harry-ibuypower again' }),
    'Harry (ibuypower) is offline and may not see a mention in a reply. Use Send to agent to ask it about this comment.',
  )
  assert.equal(
    mentionDelivery({ ...base, where: 'reply', text: '@codex again' }),
    'Codex may not see a mention in a reply. Use Send to agent to ask it about this comment.',
  )
  assert.equal(
    mentionDelivery({ ...base, agents: [], where: 'reply', text: '@agent please' }),
    'No agent is connected to this project, so @agent reaches nobody yet.',
  )
  // A local board does not know its agents: only a token's name is flagged.
  assert.equal(mentionDelivery({ ...base, agents: [], agentsKnown: false, where: 'reply', text: '@agent @my-bot' }), null)
})
