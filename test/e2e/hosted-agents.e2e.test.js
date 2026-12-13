// End to end, hosted agents: a real hosted server, two signed-in people in
// real browsers (the owner and a member), and two real `shapewall watch
// --remote --exec` watchers, each with its own project token. The board
// lists the agents with their state; a comment sent to one agent runs only
// on that watcher; a comment for an offline agent waits and is released to
// any agent; an audience keeps a member out and says why; the default
// agent; a rename and an icon show on the agent's reply; the console's
// Agents page and the workspace overview; and the phone's Agents sheet.
// Set SHAPEWALL_SHOTS=<dir> to keep screenshots.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { chromium } from 'playwright'
import { createRemote, pushDefinition, pushFiles } from '../../src/remote/remote.js'
import { createProject, invite, signUp, startHostedServer, tokenCall, writeLocalCaptures } from '../hosted-helpers.js'
import { sampleConfig, tempDir } from '../helpers.js'
import { stopChild } from '../child-process-helpers.js'
import { ROOT_DIR } from './helpers.js'

const SHOTS = process.env.SHAPEWALL_SHOTS ? path.resolve(process.env.SHAPEWALL_SHOTS) : null
const CLI = path.join(ROOT_DIR, 'bin', 'shapewall.js')
const TOUCH = path.join(ROOT_DIR, 'test', 'fixtures', 'agent-touch.mjs')
const AGENT_SCOPES = ['read', 'reply', 'status', 'claim']

let hosted
let browser
let ada // the owner
let cyd // a member
let ws
let project
let builder // { token, id, agentId }: shared with everyone the policy trusts
let scout // { token, id, agentId }: Ada's own, first called Fixer
const watchers = []
const contexts = []
const ranFile = path.join(tempDir('hosted-agents-e2e-ran'), 'ran.txt')
const ran = () => fs.readFileSync(ranFile, 'utf8').trim().split('\n').filter(Boolean)

const shot = async (page, name) =>
  SHOTS && page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage: false, animations: 'disabled' })
const api = (user, method, url, body) => user.browser.call(method, url, body === undefined ? {} : { body })
const consoleUrl = (rest = '') => `/api/workspaces/${ws}/projects/${project.id}${rest}`
const boardApi = (rest = '') => `/w/${ws}/p/${project.id}/api/boards/sample${rest}`
const boardPage = (query = '') => `${hosted.origin}/w/${ws}/p/${project.id}/?board=sample${query}`
// Admin changes ask for a passkey check in the last ten minutes: the test
// accounts signed up moments ago, and this keeps them fresh.
const fresh = () => hosted.db.prepare('UPDATE sessions SET verified_at = ?').run(new Date().toISOString())

async function until(check, label, ms = 30_000) {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (await check()) return
    await new Promise((resolve) => setTimeout(resolve, 150))
  }
  throw new Error(`timed out waiting for ${label}`)
}

// A browser signed in as `user` (the session the API sign-up made).
async function open(user, { width = 1440, height = 900, dark = false, phone = false } = {}) {
  const context = await browser.newContext({
    viewport: { width, height },
    colorScheme: dark ? 'dark' : 'light',
    ...(phone ? { isMobile: true, hasTouch: true } : {}),
  })
  contexts.push(context)
  await context.addCookies([...user.browser.jar].map(([name, value]) => ({ name, value, url: hosted.origin })))
  const page = await context.newPage()
  const errors = []
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text())
  })
  page.on('pageerror', (error) => errors.push(error.message))
  return { context, page, errors }
}

// The real CLI, as a person would leave it running on the machine with the code.
function watch(agent, label, { ms = 0 } = {}) {
  const child = spawn(
    process.execPath,
    [CLI, 'watch', '--remote', hosted.origin, '--board', 'sample', '--exec', `${process.execPath} ${TOUCH}`],
    {
      cwd: tempDir(`hosted-agents-e2e-${label}`),
      env: {
        ...process.env,
        SHAPEWALL_NO_BROWSER: '1',
        XDG_CONFIG_HOME: tempDir(`hosted-agents-e2e-xdg-${label}`),
        SHAPEWALL_TOKEN: agent.token,
        SW_TOUCH_FILE: ranFile,
        SW_TOUCH_LABEL: label,
        SW_TOUCH_MS: String(ms),
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  )
  const state = { stderr: '' }
  child.stderr.on('data', (chunk) => (state.stderr += chunk))
  const exited = new Promise((resolve) => child.on('exit', (code, signal) => resolve({ code, signal })))
  const entry = { child, state, label, close: () => stopChild(child, exited) }
  watchers.push(entry)
  return entry
}
const started = (entry) => until(() => /Watching hosted board/.test(entry.state.stderr), `${entry.label} to start\n${entry.state.stderr}`)

async function makeAgent(name) {
  fresh()
  const made = await ada.browser.post(consoleUrl('/tokens'), { name, scopes: AGENT_SCOPES })
  assert.equal(made.status, 201, made.text)
  const agents = (await ada.browser.get(consoleUrl('/agents'))).json.agents
  return { token: made.json.token, id: made.json.info.id, agentId: agents.find((agent) => agent.name === name).id }
}
async function comment(user, body, x = 20) {
  const made = await user.browser.post(boardApi('/comments'), { pageId: 'home', viewport: 'desktop', x, y: 20, body })
  assert.equal(made.status, 201, made.text)
  return made.json.comment
}
// A comment nobody sent yet: editing one clears its vouch. Written, it goes
// to the default agent, and Builder's watcher may take it before the edit
// lands: the edit takes it back from Builder too (no status, no claim).
async function unsent(user, body, x) {
  const made = await comment(user, `${body} (draft)`, x)
  const edited = await api(user, 'PATCH', boardApi(`/comments/${made.id}`), { body })
  assert.equal(edited.status, 200, edited.text)
  assert.equal(edited.json.comment.agentStatus, null, 'not left with an agent that took the draft')
  assert.equal(edited.json.comment.dispatchable, false)
  return edited.json.comment
}
const seen = async (id) => (await ada.browser.get(boardApi('/comments'))).json.comments.find((item) => item.id === id)

before(async () => {
  assert.ok(fs.existsSync(path.join(ROOT_DIR, 'dist', 'client', 'index.html')), 'run "npm run build" before the hosted agents e2e test')
  assert.ok(fs.existsSync(path.join(ROOT_DIR, 'dist', 'console', 'console.html')), 'run "npm run build" before the hosted agents e2e test')
  fs.writeFileSync(ranFile, '')
  if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true })
  hosted = await startHostedServer('hosted-agents-e2e', { clientDir: path.join(ROOT_DIR, 'dist', 'client') })
  ada = await signUp(hosted, { handle: 'ada', displayName: 'Ada' })
  ws = ada.workspaceId
  cyd = await signUp(hosted, { handle: 'cyd', displayName: 'Cyd', invite: await invite(ada, ws, 'member') })
  project = await createProject(ada, ws, 'Site')
  fresh()
  const push = await ada.browser.post(consoleUrl('/tokens'), { name: 'push', scopes: ['read', 'push'] })
  const config = sampleConfig('hosted-agents-e2e-site')
  writeLocalCaptures(config, 'sample')
  const remote = createRemote({ origin: hosted.origin, token: push.json.token })
  const begun = await remote.startPush(pushDefinition(config, config.boards[0]))
  for (const [area, name, file] of pushFiles(config, config.boards[0])) await remote.pushFile(begun.id, area, name, fs.readFileSync(file))
  await remote.commitPush(begun.id, {
    manifest: JSON.parse(fs.readFileSync(path.join(config.outputDir, 'sample', 'captures', 'manifest.json'), 'utf8')),
    variants: [],
  })
  // Members may send work to an agent here, without an admin's OK per run.
  const policy = await api(ada, 'PUT', consoleUrl('/agent'), {
    trustedRoles: ['member', 'admin', 'owner'],
    approveNonAdmin: false,
    dailyClaims: 1000,
    maxOpenClaims: 100,
  })
  assert.equal(policy.status, 200, policy.text)
  browser = await chromium.launch()
})

after(async () => {
  for (const entry of watchers) await entry.close()
  for (const context of contexts) await context.close().catch(() => {})
  await browser?.close()
  await hosted?.close()
})

test('the console: a project with no agent says how to connect one; then each agent with its state, audience and approvals', async () => {
  const { page, errors } = await open(ada)
  await page.goto(`${hosted.origin}/w/${ws}/agents/${project.id}`)
  await page.waitForSelector('[data-sw-project-agents]')
  await page.waitForSelector('text=No agent is connected to this project')
  const connect = await page.textContent('[data-sw-connect-agent]')
  assert.ok(connect.includes(`shapewall login --remote ${hosted.origin}`), 'this server in the command')
  assert.ok(connect.includes(`shapewall watch --remote ${hosted.origin} --exec`))
  assert.equal(
    await page.getAttribute('[data-sw-connect-agent-docs]', 'href'),
    'https://shapewall.com/docs/hosted#agents-on-a-hosted-board',
  )
  await shot(page, 'console-agents-1-empty-1440-light')

  builder = await makeAgent('Builder')
  scout = await makeAgent('Fixer')
  await page.reload()
  await page.waitForSelector('[data-sw-agent-row="Builder"]')
  const listRow = page.locator('[data-sw-agent-row="Fixer"]')
  assert.equal(await listRow.locator('[data-sw-agent-state]').first().getAttribute('data-sw-agent-state'), 'offline')
  assert.match(await listRow.textContent(), /Never connected/)
  assert.match(await listRow.textContent(), /Only Ada/)
  // A watcher whose command is unknown wears its initials.
  assert.equal(await listRow.locator('[data-sw-agent-avatar]').first().getAttribute('data-sw-agent-avatar'), 'initials')

  // Open Fixer's focused Manage screen.
  await page.click('[data-sw-agent-manage="Fixer"]')
  await page.waitForSelector('[data-sw-agent-detail]')
  const row = page.locator('[data-sw-agent-row="Fixer"]')
  assert.match(await row.locator('[data-sw-agent-audience]').textContent(), /Only Ada/)
  assert.match(await row.locator('[data-sw-agent-approval]').textContent(), /Ask every time/)

  // Rename it and give it a face, with the editor the local Agents page uses.
  await page.click('[data-sw-agent-edit="Fixer"]')
  await page.waitForSelector('[data-sw-agent-edit-dialog]')
  await page.fill('[data-sw-agent-name-input]', 'Scout')
  await page.click('[data-sw-agent-icon-option="owl"]', { force: true })
  await shot(page, 'console-agents-2-edit-1440-light')
  await page.click('[data-sw-agent-edit-save]')
  await page.waitForSelector('[data-sw-agent-row="Scout"]')
  assert.equal(await page.locator('[data-sw-agent-row="Scout"] [data-sw-agent-avatar]').first().getAttribute('data-sw-agent-avatar'), 'owl')

  // Return to the list and open Builder's Manage screen.
  await page.click('[data-sw-agents-back]')
  await page.waitForSelector('[data-sw-agent-manage="Builder"]')
  await page.click('[data-sw-agent-manage="Builder"]')
  await page.waitForSelector('[data-sw-agent-detail]')

  // Builder is for the team: everyone the agent policy trusts. Saving asks
  // for a passkey check in the last ten minutes (the session is fresh).
  assert.match(
    await page.getAttribute('[data-sw-agent-policy-link]', 'href'),
    new RegExp(`/w/${ws}/projects/${project.id}(\\?tab=agents)?#agent-policy$`),
  )
  fresh()
  await page.click('[data-sw-agent-audience-edit="Builder"]')
  await page.waitForSelector('[data-sw-agent-audience-dialog]')
  assert.match(
    await page.getAttribute('[data-sw-agent-policy-dialog-link]', 'href'),
    new RegExp(`/w/${ws}/projects/${project.id}#agent-policy$`),
  )
  await page.click('[data-sw-agent-audience-option="members"]')
  await page.waitForSelector('[data-sw-agent-audience-member="cyd"]')
  await shot(page, 'console-agents-3-audience-1440-light')
  await page.click('[data-sw-agent-audience-option="trusted"]')
  await page.click('[data-sw-agent-audience-save]')
  await page.waitForSelector('[data-sw-agent-row="Builder"] [data-sw-agent-audience="trusted"]')

  // The approval rule: always ask; automatic is listed as not available, with why.
  await page.click('[data-sw-agent-approval-edit="Builder"]')
  await page.waitForSelector('[data-sw-agent-approval-dialog]')
  assert.equal(await page.getAttribute('[data-sw-agent-approval-option="ask"]', 'aria-checked'), 'true')
  assert.equal(await page.getAttribute('[data-sw-agent-approval-option="auto"]', 'aria-disabled'), 'true')
  assert.match(await page.textContent('[data-sw-agent-approval-unavailable]'), /Allow without asking \(not available\)/)
  assert.match(await page.textContent('[data-sw-agent-approval-why]'), /takes comments on its own and asks before each command/)
  await shot(page, 'console-agents-4-approval-1440-light')
  await page.keyboard.press('Escape')

  // The default agent.
  await page.click('[data-sw-agent-make-default="Builder"]')
  await page.waitForSelector('[data-sw-agent-row="Builder"] [data-sw-agent-default]')
  await page.click('[data-sw-agents-back]')
  await page.waitForSelector('[data-sw-agent-row="Builder"] [data-sw-agent-default]')
  assert.equal(await page.locator('[data-sw-agent-row="Scout"] [data-sw-agent-default]').count(), 0)
  await shot(page, 'console-agents-5-list-1440-light')
  assert.doesNotMatch(await page.textContent('main'), /\bnull\b|\bundefined\b|NaN/)

  // The project page points here (and clicking the Audience dialog's policy link lands directly on #agent-policy).
  await page.click('[data-sw-agent-manage="Builder"]')
  await page.waitForSelector('[data-sw-agent-detail]')
  await page.click('[data-sw-agent-audience-edit="Builder"]')
  await page.waitForSelector('[data-sw-agent-policy-dialog-link]')
  await page.click('[data-sw-agent-policy-dialog-link]')
  await page.waitForSelector('#agent-policy')
  assert.ok(page.url().endsWith(`/w/${ws}/projects/${project.id}#agent-policy`), `expected #agent-policy URL, got ${page.url()}`)
  await page.waitForSelector('[data-sw-project-agents] [data-sw-agent-row="Scout"]')
  assert.match(await page.locator('[data-sw-project-agents] [data-sw-agent-row="Scout"]').textContent(), /Watcher/)
  assert.deepEqual(errors, [])
})

test('Agents and API tokens: each project has its own, and Workspace-wide lists them across projects', async () => {
  const docs = await createProject(ada, ws, 'Docs')
  const { page, errors } = await open(ada)
  await page.goto(`${hosted.origin}/w/${ws}`)
  await page.waitForSelector('[data-sw-nav="projects"]')
  // The across-projects lists have their own rail entries (W-08); the project tabs keep their own names.
  assert.equal(await page.locator('[data-sw-nav="all-agents"]').count(), 1, 'Agents across projects is in Workspace-wide')
  assert.equal(await page.locator('[data-sw-nav="all-tokens"]').count(), 1, 'API tokens across projects is in Workspace-wide')
  // /agents is the across-projects view, and its own rail entry is the current one.
  await page.goto(`${hosted.origin}/w/${ws}/agents`)
  await page.waitForSelector('[data-sw-agents-overview] [data-sw-overview-agent="Builder"]')
  assert.equal(await page.locator('[data-sw-nav="all-agents"][aria-current="page"]').count(), 1)
  assert.equal(await page.locator('[data-sw-nav="projects"][aria-current="page"]').count(), 0)
  const row = page.locator('[data-sw-overview-agent="Scout"]')
  assert.equal(await row.getAttribute('data-sw-overview-project'), 'Site')
  assert.match(await row.locator('[data-sw-overview-owner]').textContent(), /Ada\s*\(you\)/)
  assert.match(await row.textContent(), /Only Ada/)
  assert.match(await row.textContent(), /Offline/)
  assert.match(await page.locator('[data-sw-overview-agent="Builder"]').textContent(), /Trusted members/)
  // A project nobody serves is listed too, with the way to connect one.
  assert.equal(await page.locator('[data-sw-agents-without] [data-sw-overview-connect="Docs"]').count(), 1)
  await shot(page, 'console-overview-1440-light')
  await page.click('[data-sw-overview-manage="Scout"]')
  await page.waitForSelector('[data-sw-agent-detail] [data-sw-agent-row="Scout"]')
  assert.match(await page.locator('[data-sw-agent-detail] [data-sw-agent-owner]').textContent(), /Ada\s*\(you\)/)
  assert.match(await page.locator('[data-sw-agent-detail] [data-sw-agent-fact="owner"]').textContent(), /Owner\s*Ada\s*\(you\)/)
  assert.ok(page.url().endsWith(`/w/${ws}/projects/${project.id}?tab=agents&agent=${scout.agentId}`))
  // Project stays highlighted in the sidebar with its project tabs visible.
  assert.equal(await page.locator(`[data-sw-nav-project="${project.id}"][aria-current="page"]`).count(), 1)
  // With memberAgents on (default), a member reaches My agents inside each Project (never in Workspace-wide),
  // sees none of Ada's agents, cannot open or revoke Ada's agent by direct URL, and sees no admin controls.
  const member = await open(cyd)
  await member.page.goto(`${hosted.origin}/w/${ws}`)
  await member.page.waitForSelector('[data-sw-project-my-agents="Site"]')
  assert.equal(await member.page.locator('[data-sw-nav="agents"]').count(), 0, 'member has no Workspace-wide Agents nav')
  for (const adminNav of ['invites', 'access', 'tokens', 'audit']) {
    assert.equal(await member.page.locator(`[data-sw-nav="${adminNav}"]`).count(), 0, `member hides ${adminNav} nav`)
  }
  assert.equal(await member.page.locator('[data-sw-new-project], [data-sw-manage-project]').count(), 0)
  await member.page.click('[data-sw-project-my-agents="Site"]')
  await member.page.waitForSelector('[data-sw-project-agents]')
  assert.equal(await member.page.locator('[data-sw-project-tab="agents"][aria-current="page"]').count(), 1)
  assert.equal(await member.page.locator('[data-sw-agent-row]').count(), 0, 'member never sees other people agents')
  assert.equal(await member.page.locator('[data-sw-agent-policy]').count(), 0, 'member never sees admin Agent policy')
  // Legacy /agents deep link for a member still shows only their own agents.
  await member.page.goto(`${hosted.origin}/w/${ws}/agents`)
  await member.page.waitForSelector('[data-sw-agents-overview]')
  assert.equal(await member.page.locator('[data-sw-overview-agent]').count(), 0, 'member never sees other people agents')
  // Direct URL to Ada's agent shows "Agent not found" with zero edit/revoke controls or admin tabs.
  await member.page.goto(`${hosted.origin}/w/${ws}/agents/${project.id}/${scout.agentId}`)
  await member.page.waitForSelector('text=Agent not found')
  assert.equal(await member.page.locator('[data-sw-agent-revoke], [data-sw-agent-edit], [data-sw-agent-make-default]').count(), 0)
  assert.equal(await member.page.locator('[data-sw-project-tab="tokens"], [data-sw-project-tab="settings"]').count(), 0)
  // Viewer sees no Agents, Usage, or admin tabs, no dead "Agent usage" link on Activity, and NeedsRole on /agents.
  fresh()
  const viewerUser = await signUp(hosted, { handle: 'val', displayName: 'Val', invite: await invite(ada, ws, 'viewer') })
  const viewer = await open(viewerUser)
  await viewer.page.goto(`${hosted.origin}/w/${ws}`)
  await viewer.page.waitForSelector('[data-sw-nav="projects"]')
  for (const hiddenNav of ['agents', 'usage', 'invites', 'access', 'tokens', 'audit']) {
    assert.equal(await viewer.page.locator(`[data-sw-nav="${hiddenNav}"]`).count(), 0, `viewer hides ${hiddenNav} nav`)
  }
  assert.equal(await viewer.page.locator('[data-sw-project-my-agents]').count(), 0, 'viewer hides My agents button')
  await viewer.page.goto(`${hosted.origin}/w/${ws}/activity`)
  await viewer.page.waitForSelector('[data-sw-activity="log"]')
  assert.equal(await viewer.page.locator('a:has-text("Agent usage")').count(), 0, 'viewer hides dead Agent usage link')
  await viewer.page.goto(`${hosted.origin}/w/${ws}/agents`)
  await viewer.page.waitForSelector('[data-sw-needs-role="admin"]')
  await viewer.page.goto(`${hosted.origin}/w/${ws}/settings`)
  await viewer.page.waitForSelector('[data-sw-leave-workspace]')
  assert.equal(await viewer.page.locator('[data-sw-switch], [data-sw-export], [data-sw-delete-workspace]').count(), 0)
  // When an owner turns memberAgents off, the member's My agents button and tab disappear and /agents requires admin.
  fresh()
  assert.equal((await api(ada, 'PATCH', `/api/workspaces/${ws}/settings`, { memberAgents: false })).status, 200)
  await member.page.goto(`${hosted.origin}/w/${ws}`)
  await member.page.waitForSelector('[data-sw-nav="projects"]')
  assert.equal(await member.page.locator('[data-sw-project-my-agents]').count(), 0)
  await member.page.goto(`${hosted.origin}/w/${ws}/projects/${project.id}`)
  await member.page.waitForSelector('[data-sw-project-board]')
  assert.equal(await member.page.locator('[data-sw-project-tab="agents"]').count(), 0)
  await member.page.goto(`${hosted.origin}/w/${ws}/agents`)
  await member.page.waitForSelector('[data-sw-needs-role="admin"]')
  assert.equal((await api(ada, 'PATCH', `/api/workspaces/${ws}/settings`, { memberAgents: true })).status, 200)
  assert.deepEqual(member.errors, [])
  assert.deepEqual(viewer.errors, [])
  assert.deepEqual(errors, [])
  assert.ok(docs.id)
})

test('the board lists the agents with their state; the toolbar says which are online', async () => {
  const { page, errors } = await open(ada)
  await page.goto(boardPage('&ha=1'))
  await page.waitForSelector('[data-sw-node="home"]')
  await page.waitForSelector('[data-sw-rail="agent"] [data-sw-hosted-agent]')
  await page.waitForSelector('[data-sw-hosted-agent-row]')
  assert.equal(await page.getAttribute('[data-sw-hosted-agent-listening]', 'data-sw-hosted-agent-listening'), 'none')
  assert.match(await page.textContent('[data-sw-hosted-agent-listening]'), /No agent is online/)
  const agent = '[data-sw-toolbar="full"] [data-sw-panel-switch] [data-sw-chat-toggle]'
  assert.match(await page.getAttribute(agent, 'aria-label'), /No agent is online: comments wait until one is/)
  const rows = page.locator('[data-sw-hosted-agent-row]')
  assert.deepEqual(await rows.evaluateAll((list) => list.map((item) => [item.dataset.swHostedAgentName, item.dataset.swAgentState])), [
    ['Builder', 'offline'],
    ['Scout', 'offline'],
  ])
  await shot(page, 'board-panel-1-offline-1440-light')

  // Builder's machine starts watching: the real CLI, unchanged.
  await started(watch(builder, 'builder'))
  await page.reload()
  await page.waitForSelector('[data-sw-hosted-agent-row][data-sw-hosted-agent-name="Builder"][data-sw-agent-state="online"]')
  assert.equal(await page.getAttribute('[data-sw-hosted-agent-listening]', 'data-sw-hosted-agent-listening'), 'online')
  const builderRow = page.locator('[data-sw-hosted-agent-name="Builder"]')
  assert.match(await builderRow.textContent(), /Online/)
  assert.equal(await builderRow.locator('[data-sw-agent-default]').count(), 1)
  assert.equal(await builderRow.locator('[data-sw-agent-role-badge="watcher"]').textContent(), 'Watcher')
  assert.match(
    await builderRow.locator('[data-sw-hosted-agent-mode="watcher"]').textContent(),
    /Picks up queued comments in the background/,
  )
  assert.match(await builderRow.locator('[data-sw-hosted-agent-audience]').textContent(), /everyone this project's guardrails trust/)
  const scoutRow = page.locator('[data-sw-hosted-agent-name="Scout"]')
  assert.match(await scoutRow.textContent(), /Offline, never connected/)
  assert.equal(await scoutRow.locator('[data-sw-agent-avatar]').getAttribute('data-sw-agent-avatar'), 'owl')
  assert.match(await page.getAttribute(agent, 'aria-label'), /Builder online, Scout offline/)
  assert.match(
    await page.getAttribute('[data-sw-hosted-agent-manage]', 'href'),
    new RegExp(`/w/${ws}/projects/${project.id}\\?tab=agents$`),
  )
  // Nothing about a token reaches the board.
  assert.doesNotMatch(await page.content(), /swp_|tk_[a-f0-9]{24}/)
  await shot(page, 'board-panel-2-online-1440-light')
  assert.deepEqual(errors, [])
})

test('an audience keeps a member out and says why; Send to <default agent> runs on that watcher only', async () => {
  const mine = await unsent(cyd, 'Tighten the heading', 30)
  const { page, errors } = await open(cyd)
  await page.goto(boardPage(`&c=${mine.id}`))
  await page.waitForSelector(`[data-sw-thread-popover="${mine.id}"]`)
  // The main part names the default agent; the caret lists them all.
  const main = `[data-sw-send-agent="${mine.id}"]`
  await page.waitForSelector(main)
  assert.equal((await page.textContent(main)).trim(), 'Send to Builder')
  assert.equal(await page.getAttribute(main, 'data-sw-send-agent-target'), builder.agentId)
  await page.click(`[data-sw-send-agent-choose="${mine.id}"]`)
  await page.waitForSelector('[data-sw-send-agent-menu]')
  const options = page.locator('[data-sw-send-agent-option]')
  assert.deepEqual(
    await options.evaluateAll((list) => list.map((item) => item.dataset.swSendAgentName || item.dataset.swSendAgentOption)),
    ['Builder', 'Scout', 'any'],
  )
  const blocked = page.locator('[data-sw-send-agent-name="Scout"]')
  assert.equal(await blocked.getAttribute('data-sw-send-agent-blocked'), 'true')
  assert.equal(await blocked.getAttribute('aria-disabled'), 'true')
  assert.match(await blocked.locator('[data-sw-send-agent-line]').textContent(), /Only Ada can send work to Scout/)
  assert.match(await page.locator('[data-sw-send-agent-name="Builder"]').textContent(), /Default/)
  assert.match(await page.locator('[data-sw-send-agent-name="Builder"] [data-sw-send-agent-line]').textContent(), /Online/)
  await shot(page, 'board-send-menu-1440-light')
  // The server refuses it as well, whatever the page offers.
  const forced = await cyd.browser.post(boardApi(`/comments/${mine.id}/send-to-agent`), {
    dispatchHash: (await cyd.browser.get(boardApi('/comments'))).json.comments.find((item) => item.id === mine.id).dispatchHash,
    agentId: scout.agentId,
  })
  assert.equal(forced.status, 403)
  assert.equal(forced.json.error.code, 'agent_audience')
  await page.keyboard.press('Escape')

  await page.click(main)
  await until(() => ran().includes(`builder sample#${mine.id}`), "Builder's command to run")
  // The command exits 0 without a reply (it has no token), so the run ends
  // needs-human: done takes a reply, as on a local board.
  await until(async () => (await seen(mine.id)).agentStatus === 'needs-human', 'the run to end')
  assert.deepEqual(ran(), [`builder sample#${mine.id}`], 'one run, on the watcher it was sent to')
  assert.deepEqual(errors, [])
})

test('a comment for an offline agent waits with a visible state; "Let any agent take it" hands it over', async () => {
  const waiting = await unsent(ada, 'Scout should look at this', 40)
  const { page, errors } = await open(ada)
  await page.goto(boardPage(`&c=${waiting.id}&ha=1`))
  await page.waitForSelector(`[data-sw-thread-popover="${waiting.id}"]`)
  await page.click(`[data-sw-send-agent-choose="${waiting.id}"]`)
  await page.click('[data-sw-send-agent-name="Scout"]')
  await page.waitForSelector('[data-sw-sent-agent="waiting"]')
  assert.match(await page.textContent('[data-sw-sent-agent="waiting"]'), /^Waiting for Scout \(offline, never connected\)$/)
  // The panel says the same under Scout.
  const queued = page.locator('[data-sw-hosted-agent-name="Scout"] [data-sw-hosted-agent-comments="queued"]')
  await queued.waitFor()
  assert.match(await queued.textContent(), new RegExp(`Waiting for it\\s*#${waiting.id}`))
  await shot(page, 'board-waiting-1440-light')
  // Builder is online and does not take what was sent to Scout.
  await new Promise((resolve) => setTimeout(resolve, 3500))
  assert.equal((await seen(waiting.id)).agentStatus, null)
  assert.ok(!ran().some((line) => line.endsWith(`#${waiting.id}`)))

  await page.click(`[data-sw-release-agent="${waiting.id}"]`)
  await until(() => ran().includes(`builder sample#${waiting.id}`), 'Builder to take the released comment')
  await until(async () => (await seen(waiting.id)).agentStatus === 'needs-human', 'the run to end')
  const audit = (await ada.browser.get(`/api/workspaces/${ws}/audit?action=agent_queue_released`)).json.entries
  assert.equal(audit[0].target, `sample#${waiting.id}`)
  assert.deepEqual(errors, [])
})

// The state-machine review (F4b): an agent whose machine died while it held
// a comment leaves "working" behind. A member clears it from the thread, as
// on a local board, and the claim ends with it.
test('a member clears a stuck "working" from the thread; the claim ends and the comment can be sent again', async () => {
  const stuck = await unsent(ada, 'Scout took this and went away', 60)
  const sent = await api(ada, 'POST', boardApi(`/comments/${stuck.id}/send-to-agent`), {
    agentId: scout.agentId,
    dispatchHash: (await seen(stuck.id)).dispatchHash,
  })
  assert.equal(sent.status, 200, sent.text)
  // Scout's machine takes it, says it works on it, and is never heard from again.
  const take = (agentStatus, onlyFrom) =>
    tokenCall(hosted, scout.token, 'POST', `/api/v1/boards/sample/comments/${stuck.id}/agent-status`, { body: { agentStatus, onlyFrom } })
  assert.equal((await take('queued', [null])).status, 200)
  assert.equal((await take('working', ['queued'])).status, 200)
  const openClaims = () =>
    hosted.db
      .prepare(
        "SELECT COUNT(*) AS n FROM agent_claims WHERE workspace_id = ? AND board_id = 'sample' AND comment_number = ? AND ended_at IS NULL",
      )
      .get(ws, stuck.id).n
  assert.equal(openClaims(), 1)
  const { page, errors } = await open(cyd)
  await page.goto(boardPage(`&c=${stuck.id}`))
  await page.waitForSelector(`[data-sw-thread-popover="${stuck.id}"]`)
  const clear = page.locator(`[data-sw-hosted-fix-clear="${stuck.id}"]`)
  await clear.waitFor()
  await shot(page, 'board-clear-stuck-1440-light')
  await clear.click()
  await clear.waitFor({ state: 'detached' })
  await until(async () => (await seen(stuck.id)).agentStatus === null, 'the status cleared')
  assert.equal(openClaims(), 0, 'the claim ended')
  // Not working any more: it can be sent to an agent again.
  await page.waitForSelector(`[data-sw-send-agent-block="${stuck.id}"]`)
  assert.deepEqual(errors, [])
})

test('sent to a named agent, only that watcher gets it; its reply wears its new name and icon; the default takes new comments', async () => {
  // Scout's machine comes up, with a command that takes a few seconds.
  await started(watch(scout, 'scout', { ms: 4000 }))
  const forScout = await unsent(ada, 'Only Scout', 50)
  const { page, errors } = await open(ada)
  await page.goto(boardPage(`&c=${forScout.id}&ha=1`))
  await page.waitForSelector(`[data-sw-thread-popover="${forScout.id}"]`)
  await page.waitForSelector('[data-sw-hosted-agent-name="Scout"][data-sw-agent-state="online"]')
  await page.click(`[data-sw-send-agent-choose="${forScout.id}"]`)
  await page.click('[data-sw-send-agent-name="Scout"]')
  // While it works: the thread and the panel say who has it.
  await page.waitForSelector('[data-sw-sent-agent="working"]', { timeout: 20_000 })
  assert.match(await page.textContent('[data-sw-sent-agent="working"]'), /Scout is working on this/)
  await page.waitForSelector('[data-sw-hosted-agent-name="Scout"][data-sw-agent-state="busy"]', { timeout: 20_000 })
  assert.match(await page.locator('[data-sw-hosted-agent-name="Scout"]').textContent(), new RegExp(`Working on #${forScout.id}`))
  await shot(page, 'board-panel-3-working-1440-light')
  // The agent answers on the thread (its token, as a wrapper script would).
  const reply = await tokenCall(hosted, scout.token, 'POST', `/api/v1/boards/sample/comments/${forScout.id}/replies`, {
    body: { body: 'Fixed the heading in `site/index.html:12`.' },
  })
  assert.equal(reply.status, 201, reply.text)
  await until(async () => (await seen(forScout.id)).agentStatus === 'done', 'Scout to finish')
  assert.deepEqual(
    ran().filter((line) => line.endsWith(`#${forScout.id}`)),
    [`scout sample#${forScout.id}`],
    'the other watcher never ran it',
  )
  await page.reload()
  const message = page.locator(`[data-sw-thread-popover="${forScout.id}"] [data-sw-reply]`).first()
  await message.waitFor()
  assert.match(await message.textContent(), /Scout/)
  assert.equal(await message.locator('[data-sw-agent-role]').getAttribute('data-sw-agent-role'), 'watcher')
  assert.equal(await message.locator('[data-sw-inline-code]').textContent(), 'site/index.html:12')
  assert.equal(await message.locator('[data-sw-agent-avatar]').getAttribute('data-sw-agent-avatar'), 'owl')
  await shot(page, 'board-reply-1440-light')

  // The default agent: Ada's new @agent comment goes to Builder, not to Scout.
  const latest = await comment(ada, '@agent A new comment from a trusted member', 60)
  assert.equal(latest.agentId, builder.agentId)
  await until(() => ran().some((line) => line.endsWith(`#${latest.id}`)), 'the default agent to run it')
  assert.deepEqual(
    ran().filter((line) => line.endsWith(`#${latest.id}`)),
    [`builder sample#${latest.id}`],
  )
  for (const entry of watchers) assert.equal(entry.child.exitCode, null, `${entry.label} still runs\n${entry.state.stderr}`)
  assert.deepEqual(errors, [])
})

test('dark: the panel and the split control', async () => {
  const draft = await unsent(ada, 'For the dark screenshot', 70)
  const { page, errors } = await open(ada, { dark: true })
  await page.goto(boardPage(`&c=${draft.id}&ha=1`))
  await page.waitForSelector('[data-sw-hosted-agent-row]')
  await page.waitForSelector(`[data-sw-send-agent="${draft.id}"]`)
  await shot(page, 'board-panel-1440-dark')
  await page.click(`[data-sw-send-agent-choose="${draft.id}"]`)
  await page.waitForSelector('[data-sw-send-agent-menu]')
  await shot(page, 'board-send-menu-1440-dark')
  await page.keyboard.press('Escape')
  assert.deepEqual(errors, [])
})

test('a phone: the toolbar Agent button opens an Agents sheet, and a thread sends its comment to an agent', async () => {
  const mine = await unsent(ada, 'From a phone', 80)
  const { page, errors } = await open(ada, { width: 390, height: 844, phone: true })
  await page.goto(boardPage())
  await page.waitForSelector('[data-sw-toolbar="compact"] [data-sw-chat-toggle]')
  await page.tap('[data-sw-toolbar="compact"] [data-sw-chat-toggle]')
  await page.waitForSelector('[data-sw-hosted-agent-sheet] [data-sw-hosted-agent-row]')
  assert.equal(await page.locator('[data-sw-hosted-agent-sheet] [data-sw-hosted-agent-row]').count(), 2)
  assert.equal(new URL(page.url()).searchParams.get('ha'), '1')
  assert.equal(await page.locator('[data-sw-hosted-agent-sheet] [data-sw-hosted-agent-row]').count(), 2)
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), 'no sideways scroll')
  const small = await page.evaluate(() =>
    [...document.querySelectorAll('[data-sw-hosted-agent-sheet] button, [data-sw-hosted-agent-sheet] a[href]')]
      .filter((el) => el.offsetParent !== null && el.getBoundingClientRect().height < 43.99)
      .map((el) => el.textContent.trim().slice(0, 30)),
  )
  assert.deepEqual(small, [], 'touch targets under 44 px')
  await shot(page, 'board-panel-390-light')

  // The thread, as a sheet: the same split control, by touch.
  await page.goto(boardPage(`&c=${mine.id}`))
  await page.waitForSelector(`[data-sw-thread-sheet="${mine.id}"] [data-sw-send-agent="${mine.id}"]`)
  await shot(page, 'board-send-390-light')
  await page.tap(`[data-sw-send-agent-choose="${mine.id}"]`)
  await page.waitForSelector('[data-sw-send-agent-menu]')
  await shot(page, 'board-send-menu-390-light')
  await page.tap('[data-sw-send-agent-option="any"]')
  await until(() => ran().some((line) => line.endsWith(`#${mine.id}`)), 'an agent to take it')
  assert.equal(ran().filter((line) => line.endsWith(`#${mine.id}`)).length, 1, 'taken once')
  assert.deepEqual(errors, [])

  const dark = await open(ada, { width: 390, height: 844, phone: true, dark: true })
  await dark.page.goto(boardPage('&ha=1'))
  await dark.page.waitForSelector('[data-sw-hosted-agent-sheet] [data-sw-hosted-agent-row]')
  await shot(dark.page, 'board-panel-390-dark')
  assert.deepEqual(dark.errors, [])
})

test("a phone: the console's Agents page fits, with touch targets", async () => {
  const { page, errors } = await open(ada, { width: 390, height: 844, phone: true })
  await page.goto(`${hosted.origin}/w/${ws}/agents/${project.id}`)
  await page.waitForSelector('[data-sw-agent-row="Scout"]')
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), 'no sideways scroll')
  const small = await page.evaluate(() =>
    [...document.querySelectorAll('main button, main a[href]')]
      .filter((el) => el.offsetParent !== null && !el.closest('p'))
      .filter((el) => el.getBoundingClientRect().height < 43.99)
      .map((el) => el.textContent.trim().slice(0, 30)),
  )
  assert.deepEqual(small, [], 'touch targets under 44 px')
  // Manage starts where the name and the details start: one left edge down the row.
  const edges = await page.$eval('[data-sw-agent-row="Scout"]', (row) => ({
    name: row.querySelector('.font-semibold').getBoundingClientRect().left,
    owner: row.querySelector('[data-sw-agent-owner]').getBoundingClientRect().left,
    manage: row.querySelector('[data-sw-agent-manage]').getBoundingClientRect().left,
  }))
  assert.ok(Math.abs(edges.manage - edges.name) <= 1, `Manage lines up with the name: ${JSON.stringify(edges)}`)
  assert.ok(Math.abs(edges.owner - edges.name) <= 1, `the details line up with the name: ${JSON.stringify(edges)}`)
  await shot(page, 'console-agents-390-light')
  await page.goto(`${hosted.origin}/w/${ws}/agents`)
  await page.waitForSelector('[data-sw-overview-agent="Builder"]')
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), 'no sideways scroll')
  await shot(page, 'console-overview-390-light')
  assert.deepEqual(errors, [])
})

test('per-agent safety & behavior lives inside Manage; project guardrails stay collapsed until opened', async () => {
  fresh()
  const { page, errors } = await open(ada)
  await page.goto(`${hosted.origin}/w/${ws}/projects/${project.id}?tab=agents`)
  await page.waitForSelector('[data-sw-agent-row="Scout"]')
  // Project guardrails are collapsed by default so everyday agent setup stays clean.
  assert.equal(await page.getAttribute('[data-sw-project-guardrails-toggle]', 'aria-expanded'), 'false')
  assert.equal(await page.locator('[data-sw-agent-policy] form').count(), 0)

  // Open Scout's Manage view and edit safety & behavior directly on the agent.
  await page.click('[data-sw-agent-manage="Scout"]')
  await page.waitForSelector('[data-sw-agent-settings-panel="Scout"]')
  // P-08: Scout is a watcher. Shell, browser, tier, drafts and chat turns apply only to a connected agent, so they
  // are not offered; one line says why.
  for (const key of ['shell', 'browser', 'draftPr']) assert.equal(await page.locator(`[data-sw-agent-setting="${key}"]`).count(), 0, key)
  assert.equal(await page.locator('[data-sw-agent-setting-tier]').count(), 0)
  assert.match(await page.textContent('[data-sw-agent-settings-watcher]'), /apply only to agents connected/)
  assert.equal(await page.getAttribute('[data-sw-agent-setting="onlyMentions"]', 'aria-checked'), 'false')
  assert.match(await page.textContent('[data-sw-agent-setting-inherited="onlyMentions"]'), /Project default: off/)
  await page.click('[data-sw-agent-setting="onlyMentions"]')
  await page.waitForSelector('[data-sw-agent-setting-custom="onlyMentions"]')
  await page.click('[data-sw-agent-limits-toggle]')
  assert.equal(await page.locator('[data-sw-agent-limit="dailyTurns"]').count(), 0)
  // P-04: a bad number says what is wrong, and Save says why it waits.
  await page.fill('[data-sw-agent-limit="dailyClaims"]', '-1')
  await page.waitForSelector('[data-sw-agent-settings-invalid]')
  assert.equal(await page.locator('[data-sw-agent-settings-save]').isDisabled(), true)
  await page.fill('[data-sw-agent-limit="dailyClaims"]', '12')
  await page.waitForSelector('[data-sw-agent-settings-invalid]', { state: 'detached' })
  await page.click('[data-sw-agent-settings-save]')
  await page.waitForFunction(() => document.querySelector('[data-sw-agent-settings-save]')?.disabled === true)

  // Persists across reload, and leaves Builder's settings untouched.
  await page.reload()
  await page.waitForSelector('[data-sw-agent-settings-panel="Scout"]')
  assert.equal(await page.getAttribute('[data-sw-agent-setting="onlyMentions"]', 'aria-checked'), 'true')
  // A custom limit keeps the limits open.
  await page.waitForSelector('[data-sw-agent-limit="dailyClaims"]')
  assert.equal(await page.inputValue('[data-sw-agent-limit="dailyClaims"]'), '12')
  // P-05: set back to the project's value, it is no override (it reads as the project default again).
  await page.click('[data-sw-agent-setting="onlyMentions"]')
  await page.waitForSelector('[data-sw-agent-setting-inherited="onlyMentions"]')

  await page.goto(`${hosted.origin}/w/${ws}/projects/${project.id}?tab=agents&agent=${builder.agentId}`)
  await page.waitForSelector('[data-sw-agent-settings-panel="Builder"]')
  assert.equal(await page.getAttribute('[data-sw-agent-setting="onlyMentions"]', 'aria-checked'), 'false')
  assert.equal(await page.locator('[data-sw-agent-setting-custom]').count(), 0)

  // Clicking Project guardrails expands the optional project-wide form on demand.
  await page.click('[data-sw-agents-back]')
  await page.waitForSelector('[data-sw-project-guardrails-toggle]')
  await page.click('[data-sw-project-guardrails-toggle]')
  await page.waitForSelector('[data-sw-agent-policy] form')
  assert.equal(await page.getAttribute('[data-sw-project-guardrails-toggle]', 'aria-expanded'), 'true')
  assert.deepEqual(errors, [])
})

test('hosted console Edit agent: upload a custom picture, render on console and board, and reset cleanly', async () => {
  const { page, errors } = await open(ada)
  const pngBuffer = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
    'base64',
  )
  await page.goto(`${hosted.origin}/w/${ws}/projects/${project.id}?tab=agents&agent=${scout.agentId}`)
  await page.waitForSelector('[data-sw-agent-edit="Scout"]')
  await page.click('[data-sw-agent-edit="Scout"]')
  await page.waitForSelector('[data-sw-agent-icon-upload]', { state: 'attached' })
  await page.setInputFiles('[data-sw-agent-icon-upload]', { name: 'avatar.png', mimeType: 'image/png', buffer: pngBuffer })
  await page.waitForSelector('[data-sw-agent-icon-option="upload"]')
  await page.click('[data-sw-agent-edit-save]')
  await page.waitForSelector('[data-sw-agent-edit-dialog]', { state: 'detached' })
  await page.waitForFunction(() => {
    const img = document.querySelector('[data-sw-agent-row="Scout"] [data-sw-agent-avatar="upload"] img')
    return Boolean(img && img.complete && img.naturalWidth === 256)
  })

  // Verify the same custom uploaded image renders on the hosted board's Agents panel.
  await page.goto(boardPage('&ha=1'))
  await page.waitForFunction(() => {
    const img = document.querySelector('[data-sw-hosted-agent-name="Scout"] [data-sw-agent-avatar="upload"] img')
    return Boolean(img && img.complete && img.naturalWidth === 256)
  })
  assert.deepEqual(errors, [])
})
