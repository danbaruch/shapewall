// The composer's option model (client/src/chat/composerModel.js): a chat's
// own choices, the last used per agent as the default for a new chat, what
// the first turn sends, the footer's labels and layout, and the answer's
// meta line. No browser: the storage is a Map.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  OPTION_PREFS_KEY,
  agentOptionKey,
  agentPicks,
  chatOptionKey,
  choicesFor,
  compactOptionsLabel,
  hostedAgentLines,
  modelSections,
  currentLabel,
  footerLayout,
  isOptionNote,
  keepChoices,
  loadOptionPrefs,
  rememberChoice,
  saveOptionPrefs,
  turnOptionsLine,
  valueLabel,
  withChoices,
} from '../client/src/chat/composerModel.js'

const storage = () => {
  const map = new Map()
  return { getItem: (key) => map.get(key) ?? null, setItem: (key, value) => map.set(key, String(value)), map }
}

const OPTIONS = [
  {
    id: 'model',
    name: 'Model',
    category: 'model',
    currentValue: 'fast',
    values: [
      { value: 'fast', name: 'Fast (recommended)', description: 'Quick answers' },
      { value: 'deep', name: 'Deep', description: 'Slower, more careful' },
    ],
  },
  {
    id: 'effort',
    name: 'Effort',
    category: 'thought_level',
    currentValue: 'medium',
    values: ['low', 'medium', 'high'].map((value) => ({ value, name: value[0].toUpperCase() + value.slice(1) })),
  },
  {
    id: 'mode',
    name: 'Mode',
    category: 'mode',
    currentValue: 'ask',
    values: [
      { value: 'ask', name: 'Ask' },
      { value: 'plan', name: 'Plan' },
    ],
  },
]

test('a pick is the chat’s own choice and the agent’s default for the next new chat, not for older chats', () => {
  const chat = chatOptionKey('board', 'chat-1')
  const agent = agentOptionKey('claude')
  let prefs = loadOptionPrefs(storage())
  assert.deepEqual(prefs, { chats: {}, agents: {} })
  prefs = rememberChoice(prefs, { chat, agent, configId: 'model', value: 'deep', base: { effort: 'medium' }, now: 1 })
  assert.deepEqual(choicesFor(prefs, { chat, agent }), { effort: 'medium', model: 'deep' })
  // A new chat (no message yet) starts from the agent's last used values.
  assert.deepEqual(choicesFor(prefs, { chat: chatOptionKey('board', 'chat-2'), agent, fresh: true }), { model: 'deep' })
  // A chat that already ran keeps what it ran with.
  const older = chatOptionKey('board', 'chat-0')
  prefs = keepChoices(prefs, { chat: older, choices: { model: 'fast' }, now: 2 })
  prefs = rememberChoice(prefs, { chat, agent, configId: 'model', value: 'fast', now: 3 })
  prefs = rememberChoice(prefs, { chat, agent, configId: 'effort', value: 'high', now: 4 })
  assert.deepEqual(choicesFor(prefs, { chat: older, agent }), { model: 'fast' })
  // keepChoices never overwrites a chat's own choices.
  assert.equal(keepChoices(prefs, { chat, choices: { model: 'deep' } }), prefs)
  // Another agent has its own defaults.
  assert.deepEqual(choicesFor(prefs, { chat: chatOptionKey('board', 'chat-3'), agent: agentOptionKey('codex'), fresh: true }), {})
})

test('the first turn sends what was chosen before any message, and the server’s options show it', () => {
  const chat = chatOptionKey('board', 'chat-1')
  const agent = agentOptionKey('claude')
  const prefs = rememberChoice(loadOptionPrefs(storage()), { chat, agent, configId: 'effort', value: 'high', now: 1 })
  const first = choicesFor(prefs, { chat, agent, fresh: true })
  assert.deepEqual(first, { effort: 'high' })
  const shown = withChoices(OPTIONS, { ...first, model: 'gone' })
  assert.equal(shown[1].currentValue, 'high')
  assert.equal(shown[0].currentValue, 'fast', 'a value the agent no longer lists is ignored')
})

test('prefs survive a reload, stay small, and a broken store reads as empty', () => {
  const store = storage()
  let prefs = loadOptionPrefs(store)
  for (let index = 0; index < 205; index += 1)
    prefs = rememberChoice(prefs, { chat: `b/chat-${index}`, agent: 'a:A', configId: 'model', value: 'deep', now: index })
  saveOptionPrefs(prefs, store)
  const back = loadOptionPrefs(store)
  assert.equal(Object.keys(back.chats).length, 200)
  assert.ok(!back.chats['b/chat-0'], 'the oldest chats are forgotten')
  assert.deepEqual(back.agents, { 'a:A': { model: 'deep' } })
  store.setItem(OPTION_PREFS_KEY, '{not json')
  assert.deepEqual(loadOptionPrefs(store), { chats: {}, agents: {} })
  store.setItem(OPTION_PREFS_KEY, JSON.stringify({ agents: { x: { model: 7, ok: 'yes' } } }))
  assert.deepEqual(loadOptionPrefs(store).agents, { x: { ok: 'yes' } })
})

test('labels: real names, never "Default (recommended) · ..."', () => {
  assert.equal(currentLabel(OPTIONS[0]), 'Fast')
  const model = { category: 'model', name: 'Model' }
  // The default names the model it runs, so the chip does not say "Default model · ..." (B-14).
  assert.equal(valueLabel(model, { name: 'Default (recommended)', description: 'Opus 5.5 · Best for everyday tasks' }), 'Opus 5.5')
  assert.equal(valueLabel(model, { name: 'Default (recommended)', description: 'Fable 5.2' }), 'Fable 5.2')
  assert.equal(valueLabel(model, { name: 'Default (recommended)', description: 'Best for everyday tasks' }), 'Default model')
  assert.equal(valueLabel({ category: 'thought_level', name: 'Effort' }, { name: 'xhigh' }), 'Extra high')
  assert.equal(valueLabel({ category: 'thought_level', name: 'Effort' }, { name: 'Xhigh' }), 'Extra high')
  assert.equal(valueLabel(model, { name: 'Default (currently Sonnet 5.5)' }), 'Sonnet 5.5')
  assert.equal(valueLabel(model, { name: 'Default', description: 'Uses the default model (currently Opus 5.5)' }), 'Opus 5.5')
  assert.equal(valueLabel({ category: 'thought_level', name: 'Effort' }, { name: 'Default' }), 'Default effort')
})

test('footer layout: a menu per option with room, one combined control when narrow, the usage ring shrinks first', () => {
  assert.deepEqual(footerLayout({ width: 0, options: [] }), { layout: 'none', usage: 'full' })
  assert.equal(footerLayout({ width: 0, options: OPTIONS }).layout, 'split', 'before it is measured')
  assert.equal(footerLayout({ width: 341, options: OPTIONS }).layout, 'split', 'the default panel (a 384 px rail)')
  assert.equal(footerLayout({ width: 277, options: OPTIONS }).layout, 'combined', 'a 320 px panel')
  assert.deepEqual(footerLayout({ width: 320, options: OPTIONS, usage: true }), { layout: 'split', usage: 'ring' })
  assert.deepEqual(footerLayout({ width: 477, options: OPTIONS, usage: true }), { layout: 'split', usage: 'full' })
  // Touch targets are larger, so a phone collapses sooner.
  assert.equal(footerLayout({ width: 341, options: OPTIONS, touch: true }).layout, 'combined')
})

test('the meta line: the model and level an answer ran with, from its record or its older notes', () => {
  const message = {
    options: [
      { category: 'model', name: 'Model', value: 'Sonnet 5.5' },
      { category: 'thought_level', name: 'Effort', value: 'Medium' },
    ],
  }
  assert.equal(turnOptionsLine(message), 'Sonnet 5.5 · Medium')
  const old = {
    cards: [
      { kind: 'note', label: 'Configured model: Default (currently Sonnet 5.5)' },
      { kind: 'note', label: 'Configured reasoning effort: high' },
      { kind: 'note', label: 'Something else' },
    ],
  }
  assert.equal(turnOptionsLine(old), 'Sonnet 5.5 · high')
  assert.deepEqual(old.cards.map(isOptionNote), [true, true, false])
  assert.equal(turnOptionsLine({}), '')
})

test('an agent’s picks are kept under its id: renaming it keeps them, and picks saved under the old name-based key carry over once', () => {
  assert.equal(agentOptionKey('claude'), 'claude')
  assert.equal(agentOptionKey(null), 'default')
  const chat = chatOptionKey('board', 'chat-1')
  const agent = agentOptionKey('claude')
  // A pick today; the agent is then renamed (Agents > Edit). Nothing about the key is its name.
  let prefs = rememberChoice(loadOptionPrefs(storage()), { chat, agent, configId: 'model', value: 'deep', now: 1 })
  assert.deepEqual(prefs.agents, { claude: { model: 'deep' } })
  assert.deepEqual(choicesFor(prefs, { chat: chatOptionKey('board', 'chat-2'), agent: agentOptionKey('claude'), fresh: true }), {
    model: 'deep',
  })

  // A browser that saved picks before: under "<profile>:<label>", whatever the label was.
  const store = storage()
  store.setItem(
    'shapewall.chat.options',
    JSON.stringify({
      chats: {},
      agents: { 'claude:Claude Code': { model: 'deep', effort: 'high' }, 'codex:Codex': { model: 'fast' }, 'claudette:X': { model: 'no' } },
    }),
  )
  const old = loadOptionPrefs(store)
  // Read as they are, also after a rename to something else.
  assert.deepEqual(agentPicks(old, 'claude'), { model: 'deep', effort: 'high' })
  assert.deepEqual(choicesFor(old, { chat, agent: 'claude', fresh: true }), { model: 'deep', effort: 'high' })
  assert.deepEqual(choicesFor(old, { chat, agent: 'codex', fresh: true }), { model: 'fast' })
  assert.deepEqual(agentPicks(old, 'goose'), {})
  // The next pick moves them to the id, once: the old key goes, other agents' stay.
  const moved = rememberChoice(old, { chat, agent: 'claude', configId: 'effort', value: 'low', now: 2 })
  assert.deepEqual(moved.agents, {
    'codex:Codex': { model: 'fast' },
    'claudette:X': { model: 'no' },
    claude: { model: 'deep', effort: 'low' },
  })
  // And a reload reads the same.
  saveOptionPrefs(moved, store)
  assert.deepEqual(agentPicks(loadOptionPrefs(store), 'claude'), { model: 'deep', effort: 'low' })
})

test('a long model list: the newest of each family in front, earlier versions under More models (B-15)', () => {
  const names = [
    'Opus 5.5',
    'Fable 5.2',
    'Sonnet 5.5',
    'Haiku 5.5',
    'Fable 5.1',
    'Haiku 4.5',
    'Sonnet 5',
    'Opus 5',
    'Fable 5',
    'Opus 4.8',
    'Opus 4.7',
  ]
  const option = {
    category: 'model',
    currentValue: 'Opus 4.7',
    values: [
      { value: 'default', name: 'Default (recommended)', description: 'Fable 5.2' },
      ...names.map((name) => ({ value: name, name, description: 'Some words' })),
    ],
  }
  const { main, more } = modelSections(option)
  assert.deepEqual(
    main.map((item) => item.value),
    ['default', 'Opus 5.5', 'Fable 5.2', 'Sonnet 5.5', 'Haiku 5.5', 'Opus 4.7'],
    'the default, the newest per family and the one in use',
  )
  assert.deepEqual(
    more.map((item) => item.value),
    ['Fable 5.1', 'Haiku 4.5', 'Sonnet 5', 'Opus 5', 'Fable 5', 'Opus 4.8'],
  )
  assert.equal(
    new Set(more.filter((item) => item.value.startsWith('Fable')).map((item) => item.description)).size,
    1,
    'siblings read the same',
  )
  // A short list, or another kind of option, is left alone.
  assert.equal(modelSections({ ...option, values: option.values.slice(0, 4) }).more.length, 0)
  assert.equal(modelSections({ ...option, category: 'thought_level' }).more.length, 0)
})

test('the footer in one control: the model, and the effort only when chosen (B-14)', () => {
  const model = {
    category: 'model',
    currentValue: 'default',
    values: [{ value: 'default', name: 'Default (recommended)', description: 'Fable 5.2' }],
  }
  const effort = {
    category: 'thought_level',
    name: 'Effort',
    currentValue: 'default',
    values: [
      { value: 'default', name: 'Default' },
      { value: 'high', name: 'High' },
    ],
  }
  assert.equal(compactOptionsLabel({ model, effort }), 'Fable 5.2')
  assert.equal(compactOptionsLabel({ model, effort: { ...effort, currentValue: 'high' } }), 'Fable 5.2 · High')
})

test('a hosted agent says what it really does from the chat and from Fix with (B-05)', () => {
  const lines = (states) => Object.entries(states).map(([id, state]) => ({ id, state }))
  const reads = hostedAgentLines({ label: 'Harry', edits: { mode: 'none' } })
  assert.match(reads.chat, /does not change files or run commands from here/)
  assert.match(reads.fix, /Fixes from the board are off/)
  const fixes = hostedAgentLines({
    label: 'Harry',
    edits: { mode: 'ask', text: 'Edits on a branch, each allowed by an admin' },
    chatCan: { lines: lines({ edits: 'off', shell: 'off', browser: 'off' }) },
  })
  assert.match(fixes.chat, /does not change files or run commands from here/)
  assert.equal(fixes.fix, 'Fix with Harry on a comment makes the change on a branch there: edits on a branch, each allowed by an admin.')
  const runs = hostedAgentLines({
    label: 'Harry',
    edits: { mode: 'auto', text: 'Edits on a branch, allowed without asking' },
    chatCan: { lines: lines({ shell: 'on' }) },
  })
  assert.match(runs.chat, /can run commands on its computer/)
  assert.doesNotMatch(runs.chat, /run commands from here/)
  assert.match(hostedAgentLines({ label: 'Harry', chatCan: { lines: lines({ shell: 'ask' }) } }).chat, /can ask to run commands/)
})

test('an answer repeats its model line only when it changed, and the box names the agent', async () => {
  const { composerPrompt, optionsBefore } = await import('../client/src/chat/composerModel.js')
  const answer = (model, level) => ({
    role: 'assistant',
    options: [
      { category: 'model', name: 'Model', value: model },
      { category: 'thought_level', name: 'Thinking', value: level },
    ],
  })
  const list = [
    { role: 'user' },
    answer('Fast', 'Medium'),
    { role: 'user' },
    answer('Fast', 'Medium'),
    { role: 'user' },
    answer('Deep', 'High'),
  ]
  assert.equal(optionsBefore(list, 1), '', 'the first answer always says it')
  assert.equal(optionsBefore(list, 3), 'Fast · Medium')
  assert.equal(optionsBefore(list, 5), 'Fast · Medium', 'a change shows against the one before')

  assert.equal(composerPrompt({ agentName: 'Demo agent' }), 'Message Demo agent, @ to mention, / for commands')
  assert.equal(composerPrompt({ agentName: 'Demo agent', touch: true }), 'Message Demo agent')
  assert.equal(composerPrompt({ comment: true, touch: true }), 'Ask about this comment')
  assert.equal(composerPrompt({}), 'Ask about this board, @ to mention, / for commands')
})
