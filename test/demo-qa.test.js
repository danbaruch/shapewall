// The public demo after the QA pass: the scripted agent works on the comment
// a request names, says variants by their titles, share links that do not
// open say why, every person has one mention handle, the export's times sit
// on the state's clock, and the console's tab titles name the page.
import fs from 'node:fs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createDemoBackend } from '../client/src/demo/backend.js'
import { matchComment, pickScript } from '../client/src/demo/agent.js'
import { NOTES_PROJECT, REVIEW_SHARE, WORKSPACE_ID, fixedId, seedState } from '../client/src/demo/fixtures.js'
import { consoleTitle } from '../client/src/demo/titles.js'

const FIXTURES_AT = '2026-10-01T15:00:00.000Z'
const DAY = 86_400_000
const PAGES = [
  { id: 'home', title: 'Home', group: 'Marketing', viewports: ['desktop', 'phone'] },
  { id: 'pricing', title: 'Pricing', group: 'Marketing', viewports: ['desktop', 'phone'] },
  { id: 'dashboard', title: 'Dashboard', group: 'App', viewports: ['desktop', 'phone'] },
]
const VARIANTS = [{ id: 'yearly-toggle', pageId: 'pricing', title: 'Yearly toggle' }]
const comment = (id, pageId, body, extra = {}) => ({
  id,
  pageId,
  viewport: 'desktop',
  x: 10,
  y: 10,
  body,
  author: 'Robin',
  status: 'open',
  createdAt: new Date(Date.parse(FIXTURES_AT) - id * DAY).toISOString(),
  updatedAt: new Date(Date.parse(FIXTURES_AT) - id * DAY).toISOString(),
  replies: [],
  ...extra,
})
const COMMENTS = [
  comment(1, 'pricing', 'Make Plus the primary button. @agent'),
  comment(2, 'dashboard', 'Sort this table by last edited, newest first. @agent'),
  comment(3, 'home', 'Shorter label on phones: "Start free".', { author: 'Jo' }),
  comment(4, 'variant:yearly-toggle', '"-17%" reads like a discount code. @jo-park can you look?'),
]
const EXPORT = {
  'data/boards/demo.json': {
    board: { id: 'demo', title: 'Lumen Notes (demo)', groups: ['Marketing', 'App'], pages: PAGES },
    viewports: { desktop: { width: 1440, height: 2200 }, phone: { width: 390, height: 1800 } },
    manifest: { pages: { home: { desktop: { capturedAt: '2026-09-29T15:10:00.000Z' } }, pricing: {}, dashboard: {} } },
    captures: { home: {}, pricing: {}, dashboard: {} },
    links: {},
    journeys: [],
    versions: {},
    environments: [{ id: 'staging' }],
    variants: VARIANTS,
    commentCounts: {},
  },
  'data/boards/demo/comments.json': { comments: COMMENTS },
}

function demo({ seedAt = Date.parse(FIXTURES_AT), now = seedAt, change = () => {} } = {}) {
  const state = seedState(seedAt, { fixturesAt: FIXTURES_AT })
  change(state)
  const backend = createDemoBackend({
    state,
    now: () => now,
    location: { project: NOTES_PROJECT, fixturesAt: FIXTURES_AT },
    loadJson: async (url) => structuredClone(EXPORT[url] ?? Promise.reject(new Error(url))),
  })
  return { state, backend, call: (method, path, body) => backend.handle({ method, path, body }) }
}
const context = (threadId = 'board') => ({ threadId, comments: COMMENTS, pages: PAGES, variants: VARIANTS, attachments: [] })
const said = (script) =>
  script
    .map((step) => step.say || step.tool?.label || step.detail || '')
    .filter(Boolean)
    .join('\n')

test('"fix ..." works on the comment the request names', () => {
  const open = COMMENTS
  assert.equal(matchComment('Fix #3 please', open, context()).id, 3)
  assert.equal(matchComment('can you fix comment 2', open, context()).id, 2)
  assert.equal(matchComment('Fix the sort on the dashboard table', open, context()).id, 2)
  assert.equal(matchComment('Change the Start free label on phones', open, context()).id, 3)
  // Nothing named: no match, so the next @agent comment is picked.
  assert.equal(matchComment('Fix the next @agent comment', open, context()), null)
  assert.match(said(pickScript('Fix the next @agent comment', context())), /Read comment #1/)
  assert.match(said(pickScript('please fix the dashboard sorting', context())), /Read comment #2/)
})

test('variants are named by their titles, never by their ids', () => {
  const summary = said(pickScript("What's still open?", { ...context(), comments: COMMENTS.slice(2), board: { title: 'Lumen Notes' } }))
  assert.match(summary, /Yearly toggle \(variant of Pricing\)/)
  assert.doesNotMatch(summary, /variant:/)
  const fix = said(pickScript('fix the discount code wording', context()))
  assert.match(fix, /Read comment #4/)
  assert.match(fix, /Yearly toggle \(variant of Pricing\)/)
  assert.doesNotMatch(fix, /variant:/)
})

test('one handle per person: mentions of a name-made alias count as that person', async () => {
  const { call } = demo()
  const list = (await call('GET', '/api/boards/demo/comments')).json.comments
  const variant = list.find((item) => item.id === 4)
  assert.deepEqual(variant.mentions, ['jo'])
  // Authors are accounts with their own handles.
  assert.equal(list.find((item) => item.id === 3).authorHandle, 'jo')
})

test('share links: the backend says why a link does not open', () => {
  const { backend } = demo({
    change: (state) => {
      state.shares.push({ ...state.shares[0], id: fixedId('sh', 9), expiresAt: new Date(Date.parse(FIXTURES_AT) - DAY).toISOString() })
    },
  })
  assert.deepEqual(backend.shareStatus(REVIEW_SHARE), { status: 'ok', at: null })
  assert.equal(backend.shareStatus(fixedId('sh', 3)).status, 'revoked')
  assert.equal(backend.shareStatus(fixedId('sh', 9)).status, 'expired')
  assert.equal(backend.shareStatus('sh_0123456789abcdef01234567').status, 'unknown')
  assert.equal(backend.shareStatus('nonsense').status, 'unknown')
  const off = demo({ change: (state) => (state.workspaces[0].shareLinks = false) })
  assert.equal(off.backend.shareStatus(REVIEW_SHARE).status, 'off')
})

test("the export's times move onto the state's clock", async () => {
  const seedAt = Date.parse(FIXTURES_AT) + 35 * DAY
  const { state, call } = demo({ seedAt })
  assert.equal(state.timeShift, 35 * DAY)
  const info = await call('GET', '/api/info')
  assert.equal(info.json.fixturesAt, null, 'no fixture clock on the board: the times are already moved')
  const view = await call('GET', '/api/boards/demo')
  assert.equal(view.json.manifest.pages.home.desktop.capturedAt, new Date(Date.parse('2026-09-29T15:10:00.000Z') + 35 * DAY).toISOString())
  const list = (await call('GET', '/api/boards/demo/comments')).json.comments
  // Comment 1 was a day before the fixtures: now a day before the seed, like the console's data.
  assert.equal(list.find((item) => item.id === 1).createdAt, new Date(seedAt - DAY).toISOString())
  assert.ok(state.audit.every((entry) => Date.parse(entry.at) <= seedAt))
  // A comment made now keeps its real time.
  const made = await call('POST', '/api/boards/demo/comments', { pageId: 'home', viewport: 'desktop', x: 5, y: 5, body: 'New' })
  assert.equal(made.json.comment.createdAt, new Date(seedAt).toISOString())
})

test("the console's tab title names the page and the workspace", () => {
  const state = seedState(Date.parse(FIXTURES_AT))
  assert.equal(consoleTitle(`#/w/${WORKSPACE_ID}/members`, state), 'Members · Lumen · Shapewall demo')
  assert.equal(consoleTitle(`#/w/${WORKSPACE_ID}`, state), 'Projects · Lumen · Shapewall demo')
  assert.equal(consoleTitle(`#/w/${WORKSPACE_ID}/projects/${NOTES_PROJECT}`, state), 'Lumen Notes · Lumen · Shapewall demo')
  assert.equal(consoleTitle(`#/w/${WORKSPACE_ID}/audit#entries`, state), 'Audit log · Lumen · Shapewall demo')
  assert.equal(consoleTitle(`#/w/${WORKSPACE_ID}/agents`, state), 'Agents · Lumen · Shapewall demo')
  // W-17: every section the console has is named as the console names it.
  assert.equal(consoleTitle(`#/w/${WORKSPACE_ID}/notifications`, state), 'Notifications · Lumen · Shapewall demo')
  assert.equal(consoleTitle(`#/w/${WORKSPACE_ID}/agents/${NOTES_PROJECT}`, state), 'Agents of Lumen Notes · Lumen · Shapewall demo')
  const routes = fs.readFileSync(new URL('../client/src/console/pages/workspace.jsx', import.meta.url), 'utf8')
  for (const [, section, title] of routes.matchAll(/^\s+([a-z]+): \{ title: '([^']+)', least:/gm))
    assert.equal(consoleTitle(`#/w/${WORKSPACE_ID}/${section}`, state), `${title} · Lumen · Shapewall demo`, section)
  assert.equal(consoleTitle('#/account', state), 'Account · Shapewall demo')
  assert.equal(consoleTitle('', state), 'Workspaces · Shapewall demo')
  assert.equal(consoleTitle('#/signin?next=%2F', state), 'Sign in · Shapewall demo')
  assert.equal(consoleTitle('#/', { ...state, viewAs: 'guest' }), 'Guest · Shapewall demo')
})

test('the demo Agents page names only fictional people, folders and addresses', async () => {
  const { call } = demo()
  const text = JSON.stringify((await call('GET', '/api/agent/settings')).json)
  // Every folder is the sample user's, every address the reserved example domain.
  for (const folder of text.match(/"\/[^"]*"/g) || []) assert.match(folder, /^"\/home\/robin\/code\/lumen-notes/, folder)
  for (const url of text.match(/https?:\/\/[^"]*/g) || []) assert.match(url, /^https:\/\/api\.example\.com\//, url)
  for (const host of [...text.matchAll(/"host":"([^"]*)"/g)].map((match) => match[1])) assert.equal(host, 'api.example.com')
  // A step that would run something on a computer says so in plain words.
  const note = (await call('POST', '/api/agent/settings/profiles/connect', { agentId: 'codex' })).json.demoNote
  assert.equal(note, 'In the demo nothing runs on a computer. On your install this connects the agent.')
})

// B-08, B-09: the scripted agent answers what was asked, about the element
// and page pinned, says one true thing about recapturing, and its reply on
// the comment names the step that works (Fix with <agent> again).
const answerOf = async (answer, call, threadId) => {
  let done = null
  for await (const [name, data] of answer.events) {
    if (name === 'tool' && data.kind === 'permission' && data.state === 'pending')
      await call('POST', `/api/agent/boards/demo/threads/${threadId}/permissions/${data.id}`, { optionId: 'allow' })
    if (name === 'done') done = data.message
  }
  return done
}

test('Fix with agent: the answer and the reply are about the pinned element, and Fix with Demo agent picks up "not yet"', async () => {
  const { call } = demo()
  const made = await call('POST', '/api/boards/demo/comments', {
    pageId: 'pricing',
    viewport: 'desktop',
    x: 40,
    y: 10,
    body: 'Make this heading bigger',
    anchor: { selector: 'main:nth-of-type(1) > h1:nth-of-type(1)', text: 'Plans for every team', dx: 0.5, dy: 0.5 },
  })
  const id = made.json.comment.id
  const thread = `comment-${id}`
  const text = (
    await answerOf(await call('POST', `/api/agent/boards/demo/threads/${thread}/messages`, { text: 'Fix this', fix: true }), call, thread)
  ).text
  assert.match(text, /made the heading "Plans for every team" bigger/)
  assert.match(text, /font-size/)
  assert.doesNotMatch(text, /button/i)
  // One true line about recapturing, in the chat and on the comment.
  assert.match(text, /no file changed and \[\[page:pricing\]\] was not recaptured/)
  assert.doesNotMatch(text, /In a real run/)
  let comment = (await call('GET', '/api/boards/demo/comments')).json.comments.find((item) => item.id === id)
  assert.equal(comment.agentStatus, 'done')
  const reply = comment.replies.at(-1)
  assert.match(reply.body, /^Made the heading "Plans for every team" bigger\./)
  assert.match(reply.body, /choose Fix with Demo agent again/)
  assert.match(reply.body, /the page was not recaptured/)
  assert.doesNotMatch(reply.body, /reply "not yet"|recaptured the page\./)

  // "Not yet": a reply says what is still wrong, Fix with Demo agent works on it.
  await call('POST', `/api/boards/demo/comments/${id}/replies`, { body: 'not yet, rename it to "Pick a plan"' })
  const again = await answerOf(
    await call('POST', `/api/agent/boards/demo/threads/${thread}/messages`, { text: 'Fix this', fix: true }),
    call,
    thread,
  )
  assert.match(again.text, /You replied: "not yet, rename it to "Pick a plan""/)
  assert.match(again.text, /changed the words of the heading "Plans for every team" to "Pick a plan"/)
  assert.match(again.summary.files[0].diff.preview, /\+ {2}<h1>Pick a plan<\/h1>/)
  comment = (await call('GET', '/api/boards/demo/comments')).json.comments.find((item) => item.id === id)
  assert.match(comment.replies.at(-1).body, /to "Pick a plan"/)
})

test('chat answers the page asked about, and says what works when it does not know', () => {
  const ask = (text) => said(pickScript(text, { ...context(), board: { title: 'Lumen Notes' } }))
  const pricing = ask('What is still open on the pricing page?')
  assert.match(pricing, /^Read the comments on Pricing/)
  assert.match(pricing, /Pricing has \*\*1 open comment\*\*/)
  assert.match(pricing, /\[\[comment:1\]\] Make Plus the primary button/)
  assert.doesNotMatch(pricing, /busiest/)
  assert.match(ask('anything open on Home?'), /Home has \*\*1 open comment\*\*:\n\n- \[\[comment:3\]\]/)
  // The board as a whole.
  assert.match(ask("What's still open?"), /busiest pages/)
  assert.match(ask('What is the status?'), /busiest pages/)
  // Not something the script knows: an honest answer and prompts that work.
  const unknown = ask('Who designed this app?')
  assert.match(unknown, /scripted demo agent/)
  assert.match(unknown, /What is open on Pricing\?/)
  assert.match(unknown, /Fix comment #1/)
  // "Fix ..." that names no comment asks which, rather than fixing another.
  const which = ask('can you fix it')
  assert.match(which, /could not tell which comment/)
  assert.doesNotMatch(which, /Read comment #/)
})
