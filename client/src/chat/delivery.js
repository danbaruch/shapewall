// Where an @mention of an agent goes, said under the message or reply that
// has it (B-04): another agent that does not answer in this chat, a mention
// in a reply that an agent may not see (online or offline), or "No agent
// answers @x" with the handle that would work.
// Without it a mention that reaches nobody looks the same as one that did.
// Pure functions of what the board already knows (no fetching), unit-tested
// in test/mention-delivery.test.js. Wording only: the rules that decide who
// answers stay in src/agent/triggers.js and the server.

import { extractMentions, handleFor, isAgentHandle } from '../../../src/mentions.js'
import { addressableText, isAgentAuthored } from '../../../src/agent/triggers.js'

// The handles the names of token-written comments and replies would make
// ("ibuypower (shapewall login)" -> "ibuypower-shapewall-login"): a plain
// login token or an agent's old name. A mention of one reaches no agent
// unless a live agent goes by it.
export function tokenAuthorHandles(comments) {
  const out = new Set()
  for (const comment of Array.isArray(comments) ? comments : []) {
    if (isAgentAuthored(comment) && comment.author) out.add(handleFor(comment.author))
    for (const reply of comment?.replies || []) if (isAgentAuthored(reply) && reply.author) out.add(handleFor(reply.author))
  }
  out.delete('')
  return out
}

const agentFor = (agents, handle) =>
  (agents || []).find((agent) => (agent.handles || []).map((value) => String(value).toLowerCase()).includes(handle)) || null

const tail = (suggest) => (suggest ? ` Mention @${suggest} or use Send to agent.` : ' Use Send to agent.')

// One line, or null when there is nothing to say.
//   text        the message or reply
//   author      the message itself (an agent's text never wakes an agent: no line)
//   where       "chat" (a chat thread: the thread's own agent answers a
//               mention of `threadHandles`), "comment" (a comment's own text)
//               or "reply" (a reply on a comment)
//   agents      [{ name, handles, online }]: the project's agents
//   threadHandles   chat only: the handles this thread's agent answers
//   people      boardPeople: a handle a person goes by is theirs, not an agent's
//   tokenHandles   tokenAuthorHandles of the board
//   suggest     the handle that would work (no "@")
export function mentionDelivery({
  text,
  author = null,
  where = 'chat',
  agents = [],
  threadHandles = [],
  people = [],
  tokenHandles = new Set(),
  suggest = null,
  // false: the board does not know its agents (a local board); only handles
  // that are certainly nobody's (a login token's name) get a line.
  agentsKnown = true,
}) {
  if (isAgentAuthored(author)) return null
  const said = extractMentions(addressableText(text))
  if (!said.length) return null
  const isPerson = (handle) =>
    (people || []).some((person) => !person.agent && person.known && (person.handle === handle || (person.aliases || []).includes(handle)))
  const lines = []
  for (const handle of said) {
    if (where === 'chat' && threadHandles.includes(handle)) continue
    const agent = agentFor(agents, handle)
    if (agent) {
      // A new comment: "Sent to ..." under it already says where it went (SendToAgent.jsx).
      if (where === 'comment') continue
      if (where === 'chat') {
        lines.push(`${agent.name} does not answer in this chat.${tail(suggest)}`)
      } else if (agent.linked) {
        // Connected agents wake on human @mentions in replies when online
        // (src/hosted/board-routes.js); only flag when offline.
        if (!agent.online) lines.push(`${agent.name} is offline and will not see this mention until it reconnects.`)
      } else {
        // Legacy watchers without a live link only poll comments sent to them.
        lines.push(
          `${agent.name}${agent.online ? '' : ' is offline and'} may not see a mention in a reply. Use Send to agent to ask it about this comment.`,
        )
      }
      continue
    }
    if (handle === 'agent') {
      if (where !== 'chat' && agentsKnown && !(agents || []).length)
        lines.push('No agent is connected to this project, so @agent reaches nobody yet.')
      continue
    }
    if (isPerson(handle)) continue
    if (tokenHandles.has(handle) || (agentsKnown && isAgentHandle(handle))) lines.push(`No agent answers @${handle}.${tail(suggest)}`)
  }
  return lines.length ? [...new Set(lines)].join(' ') : null
}

// The board's agents list (hostedAgents.js, GET api/boards/:id/agents) in
// the shape above.
export function deliveryAgents(list) {
  return (list?.agents || []).map((agent) => ({
    name: agent.name,
    handles: agent.handles || [],
    online: agent.state !== 'offline',
    linked: Boolean(agent.link?.chats),
  }))
}
