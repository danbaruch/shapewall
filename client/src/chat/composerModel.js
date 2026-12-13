// The composer's logic without React, so it can be tested on its own:
// what "@" can mention, the "/" commands, follow-up chips, text files, the
// usage ring, and which permission cards "Allow for this chat" may answer.

import { splitNextSteps } from '../../../src/agent/next-steps.js'
import { commentText } from '../../../src/comment-fields.js'
import { anchorName } from '../../../src/capture/element-name.js'

const clip = (text, max) => {
  const value = String(text || '')
    .replace(/\s+/g, ' ')
    .trim()
  return value.length > max ? `${value.slice(0, max - 1)}…` : value
}

// ---- "@" mentions -------------------------------------------------------------

export const MENTIONS_MAX = 8
export const MENTION_KINDS = [
  { kind: 'page', label: 'Pages' },
  { kind: 'comment', label: 'Comments' },
  { kind: 'journey', label: 'Journeys' },
  { kind: 'element', label: 'Elements' },
  { kind: 'person', label: 'People' },
]
const PER_KIND = 4
const SHOWN_MAX = 12

// The "@query" just before the caret (after a space or at the start), or null.
export function typedMention(value, caret) {
  const match = /(^|\s)@([^\s@]{0,40})$/.exec(String(value || '').slice(0, caret))
  return match ? { query: match[2].toLowerCase(), start: caret - match[2].length - 1 } : null
}

// Everything on the board that "@" can pick, as
// { key, kind, id, label, hint, search }.
export function mentionCandidates({ pages = [], comments = [], journeys = [], people = [] }) {
  const titles = new Map(pages.map((page) => [page.id, page.title || page.id]))
  const out = []
  for (const page of pages) {
    out.push({ key: `page:${page.id}`, kind: 'page', id: page.id, label: page.title || page.id, hint: page.path || '', search: '' })
  }
  const open = comments.filter((item) => item.status !== 'resolved')
  for (const comment of open) {
    out.push({
      key: `comment:${comment.id}`,
      kind: 'comment',
      id: comment.id,
      label: `#${comment.id} ${clip(commentText(comment), 48)}`,
      hint: `${titles.get(comment.pageId) || comment.pageId} · ${comment.viewport}`,
      search: comment.author || '',
    })
  }
  for (const journey of journeys) {
    const steps = Array.isArray(journey.pages) ? journey.pages.length : 0
    out.push({
      key: `journey:${journey.id}`,
      kind: 'journey',
      id: journey.id,
      label: journey.name || journey.id,
      hint: steps ? `${steps} pages` : 'Journey',
      search: journey.description || '',
    })
  }
  // A commented element: the thing the pin is on, once per page and selector.
  const elements = new Set()
  for (const comment of open) {
    const anchor = comment.anchor
    if (!anchor || (!anchor.text && !anchor.selector)) continue
    const key = `${comment.pageId}|${comment.viewport}|${anchor.selector || anchor.text}`
    if (elements.has(key)) continue
    elements.add(key)
    out.push({
      key: `element:${comment.id}`,
      kind: 'element',
      id: comment.id,
      // What the element is ("Card · Free"), as the board names it.
      label: anchor.selector ? anchorName(anchor) : clip(anchor.text, 40),
      hint: `${titles.get(comment.pageId) || comment.pageId} · ${comment.viewport} · #${comment.id}`,
      search: [anchor.selector, anchor.text].filter(Boolean).join(' '),
    })
  }
  for (const person of people) {
    if (person.agent || person.known === false) continue
    out.push({
      key: `person:${person.handle}`,
      kind: 'person',
      id: person.handle,
      label: person.name || person.handle,
      hint: `@${person.handle}`,
      search: (person.aliases || []).join(' '),
    })
  }
  return out
}

// The candidates for a query, grouped in MENTION_KINDS order: every word of
// the query in the label, hint or search text; "#12" finds comment 12.
export function filterMentions(candidates, query, taken = []) {
  const used = new Set(taken.map((item) => `${item.kind}:${item.id}`))
  const words = String(query || '')
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
  const matches = candidates.filter((item) => {
    if (used.has(`${item.kind}:${item.id}`)) return false
    const text = `${item.label} ${item.hint} ${item.search} ${item.kind === 'comment' ? `#${item.id}` : ''}`.toLowerCase()
    return words.every((word) => text.includes(word))
  })
  const out = []
  for (const { kind } of MENTION_KINDS) {
    const ofKind = matches.filter((item) => item.kind === kind)
    out.push(...ofKind.slice(0, words.length ? SHOWN_MAX : PER_KIND))
  }
  return out.slice(0, SHOWN_MAX)
}

// The words a picked mention leaves in the text, so the message (and the
// thread title made from it) reads naturally: "Look at Pricing", "comment
// #12", "the Checkout journey", "@sam".
export function mentionText(item) {
  if (item.kind === 'comment') return `comment #${item.id}`
  if (item.kind === 'journey') return `the ${item.label} journey`
  if (item.kind === 'element') return `"${item.label}"`
  if (item.kind === 'person') return `@${item.id}`
  return item.label || String(item.id)
}

// What the server gets for each mention: ids only (src/agent/composer.js).
export const mentionsForServer = (mentions) => mentions.map(({ kind, id }) => ({ kind, id }))

// ---- "/" commands -------------------------------------------------------------

// The "/word" when it is all the box holds before the caret, or null.
export function typedCommand(value, caret) {
  const before = String(value || '').slice(0, caret)
  const match = /^\s*\/([a-z]{0,20})$/i.exec(before)
  if (
    !match ||
    String(value || '')
      .slice(caret)
      .trim()
  )
    return null
  return { query: match[1].toLowerCase() }
}

// The commands this person has here. `can`: { comment, ownerWrites,
// fixWithAgent, checks, recapture, clear, newChat }.
export function availableCommands(can = {}) {
  const comment = can.comment || null
  const commands = [
    {
      id: 'fix',
      description: comment ? 'Fix this comment' : 'Fix the next @agent comment, or the one you mention',
    },
    { id: 'review', description: comment ? 'Go through this comment and its replies' : 'Go through the open comments' },
    can.checks && can.ownerWrites ? { id: 'checks', description: 'Run page checks on this board' } : null,
    can.recapture ? { id: 'recapture', description: comment ? 'Recapture the page of this comment' : 'Recapture pages' } : null,
    { id: 'new', description: can.newChat ? 'Start a new chat' : 'Start over in this thread' },
    can.clear ? { id: 'clear', description: 'Clear this chat' } : null,
    { id: 'help', description: 'What you can type here' },
  ]
  return commands.filter(Boolean)
}

// A message that is just "/word": { command } when it is one of `commands`,
// { unknown } when it is not (never sent as text by accident); "//text" sends
// "/text". Anything else (text, a path inside a sentence) is null.
export function slashInput(text, commands) {
  const value = String(text || '').trim()
  if (value.startsWith('//')) return { text: value.slice(1) }
  const match = /^\/([A-Za-z][\w-]{0,30})$/.exec(value)
  if (!match) return null
  const id = match[1].toLowerCase()
  return commands.some((item) => item.id === id) ? { command: id } : { unknown: value }
}

export function filterCommands(commands, query) {
  const value = String(query || '').toLowerCase()
  const starts = commands.filter((item) => item.id.startsWith(value))
  return starts.length ? starts : commands.filter((item) => item.id.includes(value) || item.description.toLowerCase().includes(value))
}

// What /fix and /review send: { text, fix? } (fix: the board's Fix with agent flow).
export function commandPrompt(id, { comment = null, mentions = [], fixWithAgent = false } = {}) {
  const mentioned = mentions.find((item) => item.kind === 'comment' || item.kind === 'element')
  const page = mentions.find((item) => item.kind === 'page')
  if (id === 'fix') {
    if (comment && fixWithAgent && comment.status !== 'resolved') return { text: '', fix: true }
    if (comment) return { text: 'Fix this comment' }
    if (mentioned) return { text: `Fix comment #${mentioned.id}` }
    return { text: 'Fix the next @agent comment' }
  }
  if (id === 'review') {
    if (comment)
      return {
        text: 'Go through this comment and its replies: what it asks for, whether it is clear, and the smallest change that would resolve it.',
      }
    if (mentioned) return { text: `Go through comment #${mentioned.id}: what it asks for and the smallest change that would resolve it.` }
    return {
      text: `Go through the open comments${page ? ` on ${page.label}` : ' on this board'}: group them by page, say what each asks for, and suggest an order to work through them.`,
    }
  }
  return null
}

export const HELP_LINES = [
  ['@', 'Mention a page, comment, journey, element or person. It goes to the agent with your message.'],
  ['/', 'Run a command: /fix, /review, /checks, /recapture, /new, /clear, /help. Start with // to send text that begins with /.'],
  ['Enter', 'Send. Shift+Enter adds a line. While the agent answers, Enter queues your message.'],
  ['Files', 'Attach images, or text files (.txt, .log, .md, .json, .csv up to 100 KB).'],
]

// ---- Follow-up chips ------------------------------------------------------------

const SUGGESTION_MAX = 90

// Up to three follow-ups after an answer: the agent's own (the stored
// `suggestions`, or a <next-steps> block still in the text), otherwise a few
// that fit the thread. Never empty or broken: no blanks, no repeats, nothing
// after a failed or stopped answer.
export function followUps({ message, comment = null, comments = [], fixWithAgent = false }) {
  if (!message || message.role !== 'assistant' || message.status !== 'done' || message.error) return []
  const own = Array.isArray(message.suggestions) && message.suggestions.length ? message.suggestions : splitNextSteps(message.text).steps
  const pick = (list) => {
    const seen = new Set()
    const out = []
    for (const item of list) {
      const text = typeof item === 'string' ? item.replace(/\s+/g, ' ').trim() : ''
      if (!text || text.length > SUGGESTION_MAX || seen.has(text.toLowerCase())) continue
      seen.add(text.toLowerCase())
      out.push(text)
      if (out.length === 3) break
    }
    return out
  }
  const agents = pick(own)
  if (agents.length) return agents
  if (comment) {
    return pick([
      comment.status !== 'resolved' ? (fixWithAgent ? 'Fix this comment' : 'How would you fix this?') : null,
      'Suggest a smaller change',
      'What else is open on this page?',
    ])
  }
  const open = new Set(comments.filter((item) => item.status === 'open').map((item) => item.id))
  const named = [...String(message.text || '').matchAll(/#(\d{1,9})\b/g)].map((match) => Number(match[1])).find((id) => open.has(id))
  const summary = /\bopen comments?\b|busiest/i.test(String(message.text || ''))
  return pick([
    named ? `Fix comment #${named}` : null,
    summary ? 'Fix the next @agent comment' : "What's still open?",
    'Which pages need the most work?',
  ])
}

// ---- Text files -------------------------------------------------------------------

export const TEXT_FILES_MAX = 3
export const TEXT_FILE_BYTES_MAX = 100 * 1000
export const TEXT_TYPES = {
  txt: 'text/plain',
  log: 'text/plain',
  md: 'text/markdown',
  markdown: 'text/markdown',
  json: 'application/json',
  csv: 'text/csv',
}
export const TEXT_ACCEPT = Object.keys(TEXT_TYPES)
  .map((ext) => `.${ext}`)
  .join(',')

const extOf = (name) => /\.([a-z0-9]{1,10})$/i.exec(String(name || ''))?.[1]?.toLowerCase() || ''
export const isTextFile = (file) => Boolean(TEXT_TYPES[extOf(file?.name)])

// A picked or dropped text file -> { id, name, mediaType, bytes, text }.
export async function readTextFile(file) {
  const name = String(file.name || 'file.txt')
  const mediaType = TEXT_TYPES[extOf(name)]
  if (!mediaType) throw new Error(`${name} is not a text file (.txt, .log, .md, .json or .csv).`)
  if (file.size > TEXT_FILE_BYTES_MAX) throw new Error(`${name} is larger than 100 KB.`)
  const text = await file.text()
  if (text.includes('\u0000')) throw new Error(`${name} is not a text file.`)
  return {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    name: name.slice(0, 120),
    mediaType,
    bytes: file.size,
    text: text.replace(/\r\n/g, '\n'),
  }
}

export function formatBytes(bytes) {
  const value = Number(bytes) || 0
  return value < 1000 ? `${value} B` : `${Math.round(value / 100) / 10} KB`
}

// ---- Usage --------------------------------------------------------------------------

const compact = (value) =>
  value >= 1e6 ? `${Math.round(value / 1e5) / 10}M` : value >= 1000 ? `${Math.round(value / 100) / 10}k` : String(value)

// What the ring shows for a reply's usage ({ input, output, total,
// contextUsed, contextSize }), or null when the backend reported nothing.
export function usageSummary(usage) {
  if (!usage || typeof usage !== 'object') return null
  const percent =
    usage.contextSize > 0 && usage.contextUsed >= 0 ? Math.min(100, Math.round((usage.contextUsed / usage.contextSize) * 100)) : null
  const total = Number(usage.total) || (Number(usage.input) || 0) + (Number(usage.output) || 0)
  if (percent === null && !total) return null
  const lines = []
  if (percent !== null) lines.push(`Context: ${percent}% used (${compact(usage.contextUsed)} of ${compact(usage.contextSize)} tokens)`)
  if (total) {
    // The parts add up to the total: what the agent did not split out is
    // context it read again from its cache (or its own reasoning).
    const input = Number(usage.input) || 0
    const output = Number(usage.output) || 0
    const cached = Number(usage.cached) || 0
    const rest = Math.max(0, total - input - output - cached)
    const parts = [
      input ? `${compact(input)} new in` : null,
      output ? `${compact(output)} out` : null,
      cached ? `${compact(cached)} cached` : null,
      rest && (input || output) ? `${compact(rest)} ${cached ? 'other' : 'cached or reasoning'}` : null,
    ].filter(Boolean)
    lines.push(`Last answer: ${compact(total)} tokens${parts.length ? ` (${parts.join(', ')})` : ''}`)
  }
  return { percent, total, label: percent !== null ? `${percent}%` : compact(total), lines }
}

// ---- "Allow for this chat" ------------------------------------------------------------

// Tool kinds a chat rule may answer: reading, searching and editing one
// exact file. Never deleting, moving, running a command, fetching, a mode
// switch or anything unknown.
export const AUTO_ALLOW_KINDS = ['read', 'search', 'edit']

// Whether this pending permission card may get "Allow for this chat": an
// owner's chat, a safe kind, the agent's own allow-once option, and no sign
// it reaches outside the project or changes what runs. When the agent
// offers its own "always" option, that is used instead (no rule here).
export function canAutoAllow(card, { ownerWrites = false } = {}) {
  if (!ownerWrites || card?.kind !== 'permission' || card.state !== 'pending') return false
  if (!AUTO_ALLOW_KINDS.includes(card.name)) return false
  const options = Array.isArray(card.options) ? card.options : []
  if (!options.some((option) => option.kind === 'allow_once')) return false
  if (options.some((option) => option.kind === 'allow_always')) return false
  const label = String(card.label || '')
  const detail = String(card.detail || '')
  if (!label.trim()) return false
  if (/controls what runs|outside the project|\[denied/i.test(`${label}\n${detail}`)) return false
  return true
}

// The rule a card makes: the same tool kind, the same label (verb and
// path) and the same detail (its path or pattern), exactly.
export function autoAllowRule(card) {
  return {
    id: `${card.name}\u0000${card.label}\u0000${card.detail || ''}`,
    kind: card.name,
    label: String(card.label || ''),
    detail: String(card.detail || ''),
  }
}

// What "Allow for this chat" says on the card: exactly what the rule covers
// (one file, one search), so it never reads broader than it is.
export function allowForChatLabel(card) {
  const detail = String(card?.detail || '').trim()
  const fromLabel = String(card?.label || '')
    .replace(/^\s*(edit|read|search|write|view|open|find|grep)(ing)?\b[:\s]*/i, '')
    .trim()
  const oneLine = detail && !detail.includes('\n') && detail.length <= 200 ? detail : ''
  const short = (text) => (text.length > 40 ? `${text.slice(0, 39)}…` : text)
  // A file: the path from the label ("Edit src/home.html"), else the detail; its name.
  const path = fromLabel || oneLine
  const name = short(path.split(/[\\/]/).filter(Boolean).pop() || path)
  if (card?.name === 'edit') return name ? `Allow edits to ${name} in this chat` : 'Allow this edit in this chat'
  if (card?.name === 'read') return name ? `Allow reading ${name} in this chat` : 'Allow this read in this chat'
  if (card?.name === 'search') {
    // A search: its pattern (the detail), else what the label says.
    const query = short(oneLine || fromLabel.replace(/^for\s+/i, ''))
    return query ? `Allow searching for "${query}" in this chat` : 'Allow this search in this chat'
  }
  return 'Allow this in this chat'
}

// The allow-once option of a card one of `rules` covers, or null.
export function autoAllowOption(card, rules, { ownerWrites = false } = {}) {
  if (!rules?.length || !canAutoAllow(card, { ownerWrites })) return null
  const id = autoAllowRule(card).id
  if (!rules.some((rule) => rule.id === id)) return null
  return card.options.find((option) => option.kind === 'allow_once')?.optionId || null
}

// ---- Agent options (model, thinking, mode) ------------------------------------------

// The mode the agent's session is in now, from the composer's options:
// { name, permission } (permission: 'acts' | 'asks' | 'reads' when the
// server could tell, else null), or null when the agent reports no mode or
// no session has started yet.
export function modeInEffect(options) {
  const option = (options || []).find((item) => item?.category === 'mode' && typeof item.currentValue === 'string')
  if (!option) return null
  const value = (option.values || []).find((item) => item.value === option.currentValue)
  return { name: value?.name || option.currentValue, permission: value?.permission || null }
}

// What the panel says about a local agent's permissions. Whether it asks
// before it acts is the agent's own setting, not Shapewall's: one-click
// Connect saves the bare command, so it runs in whatever mode its own
// settings start it in, and some start in one that acts without asking.
export function localPermissionLine(mode) {
  const base = 'It runs under its own permission settings, so it may change files or run commands without asking.'
  if (!mode) return `${base} When it does ask, the request shows here.`
  if (mode.permission === 'acts')
    return `${base} Its mode now is ${mode.name}, which acts without asking. To be asked first, pick another mode in the composer's options or in its own settings.`
  if (mode.permission === 'asks')
    return `Its mode now is ${mode.name}: it asks here before an edit or a command its own settings do not already allow.`
  if (mode.permission === 'reads') return `Its mode now is ${mode.name}: it reads and answers, and does not change files.`
  return `${base} Its mode now is ${mode.name}. When it does ask, the request shows here.`
}

// What a hosted board's connected agent does, from what it really may do
// (the chat panel's Agent section and the chip's tooltip; B-05). `agent`:
// the chat's agent info (src/hosted/chat-routes.js agentInfo): `chatCan`, the
// capability lines of a chat turn this person asks for (the same lines as
// the agent panel's card), and `edits`, how Fix with makes changes.
// { chat, fix }: one sentence each.
const ON_STATES = ['on', 'ask']
export function hostedAgentLines(agent) {
  const name = agent?.label || 'The agent'
  const lines = Array.isArray(agent?.chatCan?.lines) ? agent.chatCan.lines : []
  const state = (id) => lines.find((line) => line.id === id)?.state || null
  const acts = ['shell', 'commands', 'browser'].filter((id) => ON_STATES.includes(state(id)))
  const asks = acts.length && acts.every((id) => state(id) === 'ask')
  const chat = acts.length
    ? `In this chat it reads the project, answers, and ${asks ? 'can ask to run' : 'can run'} commands on its computer. It does not change files from here.`
    : 'In this chat it reads the project and answers. It does not change files or run commands from here.'
  const mode = agent?.edits?.mode || 'none'
  const fix =
    mode === 'none'
      ? `Fixes from the board are off on its computer.`
      : `Fix with ${name} on a comment makes the change on a branch there: ${String(agent.edits.text || 'edits on a branch').replace(/^Edits/, 'edits')}.`
  return { chat, fix }
}

// The choices people made, in this browser like the other chat preferences
// (voice, read aloud): per chat, and the last used per agent, which a new
// chat starts with. { chats: { "<board>/<thread>": { choices, at } },
// agents: { "<profile>": choices } }, choices = { configId: value }. An
// agent's picks are kept under its profile id, not its name: renaming an
// agent (Agents > Edit) keeps them. Picks saved before that, under
// "<profile>:<label>", are read once (agentPicks) and moved on the next pick.
export const OPTION_PREFS_KEY = 'shapewall.chat.options'
const OPTION_CHATS_MAX = 200
const emptyPrefs = () => ({ chats: {}, agents: {} })
const cleanMap = (value) =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? Object.fromEntries(
        Object.entries(value)
          .filter(([key, item]) => typeof item === 'string' && key.length <= 100 && item.length <= 200)
          .slice(0, 8),
      )
    : {}

export function loadOptionPrefs(storage = globalThis.localStorage) {
  try {
    const value = JSON.parse(storage?.getItem(OPTION_PREFS_KEY) || 'null')
    if (!value || typeof value !== 'object') return emptyPrefs()
    const chats = {}
    for (const [key, entry] of Object.entries(value.chats || {}))
      chats[key] = { choices: cleanMap(entry?.choices), at: Number(entry?.at) || 0 }
    const agents = {}
    for (const [key, entry] of Object.entries(value.agents || {})) agents[key] = cleanMap(entry)
    return { chats, agents }
  } catch {
    return emptyPrefs()
  }
}

export function saveOptionPrefs(prefs, storage = globalThis.localStorage) {
  try {
    storage?.setItem(OPTION_PREFS_KEY, JSON.stringify(prefs))
  } catch {
    /* storage full or blocked: the choices last until the page closes */
  }
  return prefs
}

export const chatOptionKey = (boardId, threadId) => `${boardId}/${threadId}`
// `profileId`: the agent's own id (the profile the default connection runs,
// when it runs one: chat/profiles.js pickerProfiles `value`).
export const agentOptionKey = (profileId) => profileId || 'default'

// The keys picks were saved under before: "<profile>:<label>", whatever the
// label was then. A profile id has no ":" in it, so a new key never matches.
const oldAgentKeys = (prefs, agent) => Object.keys(prefs?.agents || {}).filter((key) => key.startsWith(`${agent}:`))

// An agent's last used choices: its own, else what was saved for it under
// its old key (the most recently written one, the last in the store).
export function agentPicks(prefs, agent) {
  if (prefs?.agents?.[agent]) return prefs.agents[agent]
  const old = oldAgentKeys(prefs, agent).at(-1)
  return old ? prefs.agents[old] : {}
}

// What a chat runs with: its own choices; a chat with no message yet starts
// from the agent's last used ones.
export function choicesFor(prefs, { chat, agent, fresh = false }) {
  const own = prefs?.chats?.[chat]?.choices || {}
  return fresh ? { ...agentPicks(prefs, agent), ...own } : { ...own }
}

// A pick: this chat's choice, and the agent's default for new chats. The
// oldest chats are forgotten past OPTION_CHATS_MAX.
const withChat = (prefs, chat, choices, now) => {
  const kept = Object.entries({ ...prefs.chats, [chat]: { choices, at: now } })
    .sort((a, b) => b[1].at - a[1].at)
    .slice(0, OPTION_CHATS_MAX)
  return { ...prefs, chats: Object.fromEntries(kept) }
}

// `base`: what the chat ran with so far (its defaults), kept with the pick.
export function rememberChoice(prefs, { chat, agent, configId, value, base = {}, now = Date.now() }) {
  const next = withChat(prefs, chat, { ...base, ...(prefs.chats[chat]?.choices || {}), [configId]: value }, now)
  // The agent's picks move to its own key here, once: the old keys go.
  const agents = Object.fromEntries(Object.entries(prefs.agents).filter(([key]) => !oldAgentKeys(prefs, agent).includes(key)))
  return { ...next, agents: { ...agents, [agent]: { ...agentPicks(prefs, agent), [configId]: value } } }
}

// A chat's first message keeps what it ran with, so a later default for
// new chats does not change it.
export function keepChoices(prefs, { chat, choices, now = Date.now() }) {
  if (!Object.keys(choices || {}).length || prefs.chats[chat]) return prefs
  return withChat(prefs, chat, { ...choices }, now)
}

// Choices over options the server listed: each one an option offers.
export function withChoices(options, choices) {
  return (options || []).map((option) =>
    option.values.some((item) => item.value === choices?.[option.id]) ? { ...option, currentValue: choices[option.id] } : option,
  )
}

// What a value is called in the footer and the menus: the agent's name
// without "(recommended)"; a value that is just the agent's default says so
// ("Default model"), or names the model the agent says it currently is.
export function valueLabel(option, item) {
  const raw = String(item?.name || item?.value || '')
  const name =
    raw
      .replace(/\s*\([^)]*\)\s*/g, ' ')
      .replace(/\s+/g, ' ')
      .trim() || raw
  if (/^x[- ]?high$/i.test(name)) return 'Extra high'
  if (/^x[- ]?low$/i.test(name)) return 'Extra low'
  if (!/^default$/i.test(name)) return name
  const now = /\bcurrently\s+([^)·,;]+?)\s*(?:\)|·|,|;|$)/i.exec(`${raw} ${item?.description || ''}`)?.[1]?.trim()
  // A default model whose description is just the model it resolves to ("Fable 5.2").
  const resolved = option?.category === 'model' ? modelName(item?.description) : null
  if (option?.category === 'model') return now || resolved || 'Default model'
  const noun = String(option?.name || '').toLowerCase()
  return noun && noun.length <= 20 ? `Default ${noun}` : 'Default'
}

// A description that starts with a model's name and version ("Fable 5.2"), not a sentence.
const MODEL_NAME_RE = /^[A-Z][\w-]*(?: [A-Z][\w-]*)? \d+(?:\.\d+)*$/
const modelName = (text) => {
  // "Opus 5.5 · Best for everyday tasks": the part before the dot.
  const value = String(text || '')
    .split('·')[0]
    .trim()
  return MODEL_NAME_RE.test(value) ? value : null
}

// A model menu with many models (B-15): the newest of each family first
// (plus the default and the one in use), the earlier versions behind "More
// models". Families come from names like "Opus 5.5"; a name without a
// version stays in front. { main, more }: values, in the agent's order.
// Earlier versions get one shared description, so siblings read the same.
export const MODELS_SHOWN = 6
// The agent's own default ("Default (recommended)"), whatever it resolves to.
const isDefaultItem = (item) =>
  /^default$/i.test(
    String(item?.name || item?.value || '')
      .replace(/\s*\([^)]*\)\s*/g, ' ')
      .trim(),
  )
const compareVersions = (a, b) => {
  for (let index = 0; index < Math.max(a.length, b.length); index += 1) {
    const diff = (a[index] || 0) - (b[index] || 0)
    if (diff) return diff
  }
  return 0
}
export function modelSections(option) {
  const values = option?.values || []
  if (option?.category !== 'model' || values.length <= MODELS_SHOWN) return { main: values, more: [] }
  const parse = (item) => /^(.*\S)\s+(\d+(?:\.\d+)*)$/.exec(valueLabel(option, item))
  const newest = new Map()
  for (const item of values) {
    const found = parse(item)
    if (!found || isDefaultItem(item)) continue
    const version = found[2].split('.').map(Number)
    const best = newest.get(found[1])
    if (!best || compareVersions(version, best.version) > 0) newest.set(found[1], { item, version })
  }
  const front = new Set([...newest.values()].map((entry) => entry.item))
  const main = values.filter((item) => item.value === option.currentValue || isDefaultItem(item) || !parse(item) || front.has(item))
  const more = values.filter((item) => !main.includes(item)).map((item) => ({ ...item, description: `Earlier ${parse(item)[1]} version` }))
  return more.length ? { main, more } : { main: values, more: [] }
}

// The footer's single control when space is tight: the model it runs, and
// the effort only when it is not the agent's default ("Fable 5.2 · High").
export function compactOptionsLabel({ model, effort }) {
  const effortItem = effort ? currentValue(effort) : null
  const effortShown = effortItem && !isDefaultItem(effortItem) ? currentLabel(effort) : null
  return [model ? currentLabel(model) : null, effortShown].filter(Boolean).join(' · ')
}

export const currentValue = (option) =>
  option.values.find((item) => item.value === option.currentValue) || { value: option.currentValue, name: option.currentValue }
export const currentLabel = (option) => valueLabel(option, currentValue(option))

// The footer's controls: a model menu, a thinking menu (the agent's own
// label), and everything else under "More options".
export function optionGroups(options) {
  const list = options || []
  const model = list.find((option) => option.category === 'model') || null
  const effort = list.find((option) => option.category === 'thought_level') || null
  return { model, effort, more: list.filter((option) => option !== model && option !== effort) }
}

// The answer's meta line: the model and thinking level it ran with, from
// the turn's own record, or (older answers) its "Configured model" notes.
const LEGACY_NOTE_RE = /^Configured (model|reasoning effort): (.+)$/
export const isOptionNote = (card) => card?.kind === 'note' && LEGACY_NOTE_RE.test(String(card.label || ''))
export function turnOptionsLine(message) {
  const used = Array.isArray(message?.options) && message.options.length ? message.options : null
  const items = used
    ? used.map((item) => valueLabel({ category: item.category, name: item.name }, { name: item.value, description: item.description }))
    : (message?.cards || []).filter(isOptionNote).map((card) => {
        const [, kind, value] = LEGACY_NOTE_RE.exec(card.label)
        return valueLabel({ category: kind === 'model' ? 'model' : 'thought_level', name: 'effort' }, { name: value })
      })
  return items.filter(Boolean).join(' · ')
}

// The model and level line of the last answer before `index`, so an answer
// says what it ran with only when that changed.
export function optionsBefore(list, index) {
  const before = list.slice(0, index).findLast((item) => item.role === 'assistant')
  return before ? turnOptionsLine(before) : ''
}

// The box's empty line: who the message goes to (the agent's name, when the
// chat sends to it), and on a keyboard the @ and / hints.
export function composerPrompt({ agentName = null, comment = false, touch = false }) {
  const lead = agentName ? `Message ${agentName}` : comment ? 'Ask about this comment' : 'Ask about this board'
  return touch ? lead : `${lead}, @ to mention, / for commands`
}

// Unified chat permission mode ("read-only" | "ask" | "auto") for the composer
// shield picker: maps cleanly to local ACP mode options and hosted agent
// ceilings without ever escalating past what the connected machine permits.
export const PERMISSION_PREFS_KEY = 'shapewall.chat.permission'
const VALID_PERMISSIONS = new Set(['read-only', 'ask', 'auto'])

export function loadPermissionPref(agentKey, storage = globalThis.localStorage) {
  if (!agentKey) return null
  try {
    const raw = JSON.parse(storage?.getItem(PERMISSION_PREFS_KEY) || 'null')
    const picked = raw && typeof raw === 'object' ? raw[agentKey] : null
    return VALID_PERMISSIONS.has(picked) ? picked : null
  } catch {
    return null
  }
}

export function savePermissionPref(agentKey, mode, storage = globalThis.localStorage) {
  if (!agentKey || !VALID_PERMISSIONS.has(mode)) return
  try {
    const raw = JSON.parse(storage?.getItem(PERMISSION_PREFS_KEY) || 'null')
    const next = raw && typeof raw === 'object' && !Array.isArray(raw) ? { ...raw } : {}
    next[agentKey] = mode
    storage?.setItem(PERMISSION_PREFS_KEY, JSON.stringify(next))
  } catch {
    /* ignore storage failures */
  }
}

export function chatPermissionState({ hosted = false, agent = null, options = null, pickedMode = null } = {}) {
  const labels = { 'read-only': 'Read only', ask: 'Ask first', auto: 'Auto' }
  const tones = { 'read-only': 'muted', ask: 'default', auto: 'warn' }

  if (!hosted) {
    const modeOption = (options || []).find((option) => option.category === 'mode') || null
    if (!modeOption?.values?.length) return { visible: false, current: 'ask', label: labels.ask, tone: 'default', choices: [], summary: [] }
    const findVal = (perm) => modeOption.values.find((item) => item.permission === perm) || null
    const readVal = findVal('reads')
    const askVal = findVal('asks')
    const actVal = findVal('acts')
    const curVal = modeOption.values.find((item) => item.value === modeOption.currentValue)
    const current = curVal?.permission === 'reads' ? 'read-only' : curVal?.permission === 'acts' ? 'auto' : 'ask'
    const choices = [
      {
        id: 'read-only',
        label: 'Read only',
        description: 'Inspect code and board without changing files or running commands.',
        available: Boolean(readVal),
        reason: readVal ? null : 'This agent does not advertise a read-only mode.',
        localOption: readVal ? { id: modeOption.id, value: readVal.value } : null,
      },
      {
        id: 'ask',
        label: 'Ask first',
        description: 'Asks for approval here before edits or commands.',
        available: Boolean(askVal),
        reason: askVal ? null : 'This agent does not advertise an approval mode.',
        localOption: askVal ? { id: modeOption.id, value: askVal.value } : null,
      },
      {
        id: 'auto',
        label: 'Auto',
        description: 'Acts without asking within the agent’s own settings.',
        available: Boolean(actVal),
        reason: actVal ? null : 'Auto mode is off for this agent session.',
        localOption: actVal ? { id: modeOption.id, value: actVal.value } : null,
      },
    ]
    const activeLine = localPermissionLine(modeInEffect(options))
    return { visible: true, current, label: labels[current], tone: tones[current], choices, summary: [activeLine] }
  }

  if (!agent?.configured)
    return { visible: false, current: 'read-only', label: labels['read-only'], tone: 'muted', choices: [], summary: [] }

  const lines = Array.isArray(agent.chatCan?.lines) ? agent.chatCan.lines : []
  const stateOf = (id) => lines.find((line) => line.id === id)?.state || null
  const hasCommands = ['shell', 'commands', 'browser'].some((id) => ON_STATES.includes(stateOf(id)))
  const autoCommands = ['shell', 'commands', 'browser'].some((id) => stateOf(id) === 'on')
  const editMode = agent.edits?.mode || 'none'
  const isOwner = agent.edits?.owner === true
  const canAsk = editMode !== 'none' || hasCommands || isOwner
  const canAuto = editMode === 'auto' || autoCommands

  const defaultMode = canAuto ? 'auto' : canAsk ? 'ask' : 'read-only'
  const wanted = VALID_PERMISSIONS.has(pickedMode) ? pickedMode : defaultMode
  const current = wanted === 'auto' && !canAuto ? (canAsk ? 'ask' : 'read-only') : wanted === 'ask' && !canAsk ? 'read-only' : wanted

  const choices = [
    {
      id: 'read-only',
      label: 'Read only',
      description: 'Read files, inspect the board, and answer without acting.',
      available: true,
      reason: null,
    },
    {
      id: 'ask',
      label: 'Ask first',
      description: isOwner
        ? 'Use board tools (journeys, checks) and ask before commands or branch edits.'
        : 'Ask for approval on the board before commands or branch edits.',
      available: canAsk,
      reason: canAsk ? null : 'This machine is connected read-only. Reconnect with --approvals to allow actions.',
    },
    {
      id: 'auto',
      label: 'Auto',
      description: 'Run allowed edits and commands without asking on each step.',
      available: canAuto,
      reason: canAuto
        ? null
        : editMode === 'none'
          ? 'Edits and commands are off on this machine. Reconnect with --approvals --auto.'
          : 'Machine requires per-action approval. Reconnect with --auto edits (or commands) to allow Auto.',
    },
  ]
  const hostedLines = hostedAgentLines(agent)
  return {
    visible: true,
    current,
    label: labels[current],
    tone: tones[current],
    choices,
    summary: [hostedLines.chat, hostedLines.fix],
  }
}
