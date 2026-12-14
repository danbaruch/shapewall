// End to end, the board's Recapture menu on a hosted board: a real hosted
// server, a signed-in member and a viewer in real browsers, and a machine
// played through the token API (claim, progress, finish), so each step of a
// job can be held and looked at. (The real worker in `shapewall watch
// --remote` runs against a real server in test/hosted-recapture.test.js.)
//   - the menu's choices and their page counts
//   - no machine ready: the command for the chosen pages, with Copy
//   - selection mode: tick pages in the sidebar, Recapture N pages
//   - a job: waiting, claimed (a second claim gets nothing), capturing with
//     marks on the cards and sidebar rows and "Recapturing 1 of 2", done
//   - cancel from the board: late reports are refused
//   - a lease that runs out: the job ends and says why
//   - a viewer sees no menu and the server refuses them
//   - the phone: Recapture in the More menu, no sideways scroll, 44 px targets
// Set SHAPEWALL_SHOTS=<dir> to keep screenshots.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { chromium } from 'playwright'
import { loadConfig } from '../../src/config.js'
import { pushBoard } from '../../src/remote/cli.js'
import { createRemote } from '../../src/remote/remote.js'
import { RECAPTURE } from '../../src/shared/recapture-job.js'
import { createProject, createToken, invite, signUp, startHostedServer, tokenCall, writeLocalCaptures } from '../hosted-helpers.js'
import { SAMPLE, tempDir } from '../helpers.js'
import { ROOT_DIR } from './helpers.js'

const SHOTS = process.env.SHAPEWALL_SHOTS ? path.resolve(process.env.SHAPEWALL_SHOTS) : null
let clock = Date.parse('2026-12-11T10:00:00.000Z')
let hosted
let browser
let owner
let viewer
let project
let pusher
let second
const contexts = []

const shot = async (page, name) =>
  SHOTS && page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage: false, animations: 'disabled' })
const boardPage = () => `${hosted.origin}/w/${owner.workspaceId}/p/${project.id}/?board=sample`
const jobUrl = () => `/w/${owner.workspaceId}/p/${project.id}/api/boards/sample/recapture`
const claim = (token = pusher) => tokenCall(hosted, token, 'POST', '/api/v1/recapture/claim', { body: {} })
const report = (kind, id, lease, pages = {}, token = pusher) =>
  tokenCall(hosted, token, 'POST', `/api/v1/recapture/${id}/${kind}`, { body: { lease, pages } })

async function until(check, label, ms = 15_000) {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (await check()) return
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  throw new Error(`timed out waiting for ${label}`)
}

async function open(user, { width = 1440, height = 900, phone = false, dark = false } = {}) {
  const context = await browser.newContext({
    viewport: { width, height },
    colorScheme: dark ? 'dark' : 'light',
    ...(phone ? { isMobile: true, hasTouch: true } : {}),
  })
  contexts.push(context)
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: hosted.origin })
  await context.addCookies([...user.browser.jar].map(([name, value]) => ({ name, value, url: hosted.origin })))
  const page = await context.newPage()
  const errors = []
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text())
  })
  page.on('pageerror', (error) => errors.push(error.message))
  await page.goto(boardPage())
  await page.locator('[data-sw-node="home"]').first().waitFor()
  return { page, errors }
}
const status = (page) => page.locator('[data-sw-recapture-status]').first()
async function openMenu(page) {
  await page.locator('[data-sw-toolbar-zone] [data-sw-recapture-menu]').click()
  await page.locator('[data-sw-recapture-content]').waitFor()
}
// Back to no job on the board: whatever runs is cancelled, and the ended one is dismissed.
async function clear() {
  await owner.browser.post(`${jobUrl()}/cancel`, { id: (await owner.browser.get(jobUrl())).json.job?.id })
  clock += RECAPTURE.keepMs + 1000
}

before(async () => {
  assert.ok(fs.existsSync(path.join(ROOT_DIR, 'dist', 'client', 'index.html')), 'run "npm run build" before the recapture e2e test')
  if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true })
  hosted = await startHostedServer('recapture-e2e', { clientDir: path.join(ROOT_DIR, 'dist', 'client'), now: () => new Date(clock) })
  owner = await signUp(hosted, { handle: 'pia', displayName: 'Pia' })
  project = await createProject(owner, owner.workspaceId, 'Lumen')
  pusher = await createToken(owner, owner.workspaceId, project.id, ['read', 'push'])
  second = await createToken(owner, owner.workspaceId, project.id, ['read', 'push'])
  viewer = await signUp(hosted, { handle: 'vic', displayName: 'Vic', invite: await invite(owner, owner.workspaceId, 'viewer') })
  const dir = tempDir('recapture-e2e-machine')
  fs.writeFileSync(path.join(dir, 'shapewall.config.json'), JSON.stringify(SAMPLE))
  const config = loadConfig(path.join(dir, 'shapewall.config.json'))
  writeLocalCaptures(config, 'sample')
  await pushBoard({ config, board: config.boards[0], remote: createRemote({ origin: hosted.origin, token: pusher }) })
  // One open comment, on Pricing.
  const made = await owner.browser.post(`/w/${owner.workspaceId}/p/${project.id}/api/boards/sample/comments`, {
    pageId: 'pricing',
    viewport: 'desktop',
    x: 20,
    y: 20,
    body: 'The price is wrong',
  })
  assert.equal(made.status, 201, made.text)
  browser = await chromium.launch()
})

after(async () => {
  for (const context of contexts) await context.close().catch(() => {})
  await browser?.close()
  await hosted?.close()
})

test('a failed agent check offers retry before falling back to the command', async () => {
  const { page } = await open(owner)
  await page.route('**/recapture', (route) => route.fulfill({ status: 503, json: { error: { message: 'Unavailable' } } }))
  await page.reload()
  await openMenu(page)
  const retry = page.locator('[data-sw-recapture-retry]')
  await retry.waitFor()
  assert.equal(await page.locator('[data-sw-recapture-content] [data-sw-recapture-scope="all"]').getAttribute('aria-disabled'), 'true')
  await page.unroute('**/recapture')
  await retry.click()
  await page.getByText(/No capture runner is connected. Pick pages/).waitFor()
  await page.close()
})

test('no machine ready: the menu counts each choice, and a choice shows the command with Copy', async () => {
  const { page, errors } = await open(owner)
  await openMenu(page)
  const scope = (id) => page.locator(`[data-sw-recapture-content] [data-sw-recapture-scope="${id}"]`)
  assert.equal(await scope('all').getAttribute('data-sw-recapture-count'), '3')
  assert.equal(await scope('comments').getAttribute('data-sw-recapture-count'), '1')
  assert.match(await scope('selected').textContent(), /Select pages/)
  assert.match(await page.locator('[data-sw-recapture-content] [data-sw-recapture-note]').textContent(), /No capture runner is connected/)
  await shot(page, 'menu-no-agent-1440')
  await scope('comments').click()
  const dialog = page.locator('[data-sw-recapture-command-dialog]')
  await dialog.waitFor()
  const command = await page.locator('[data-sw-recapture-command]').textContent()
  assert.equal(command, `npx shapewall push --remote ${hosted.origin} --board sample --pages "pricing" --capture`)
  await page.click('[data-sw-recapture-copy]')
  await page.locator('[data-sw-recapture-copy]:has-text("Copied")').waitFor()
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), command)
  await shot(page, 'no-agent-command-1440')
  // Nothing was asked of the server.
  assert.equal((await owner.browser.get(jobUrl())).json.job, null)
  // A focused page adds "This group" with its group's pages.
  await page.keyboard.press('Escape')
  await page.locator('[data-sw-node="app"]').first().click()
  await openMenu(page)
  await until(async () => (await scope('group').count()) === 1, 'the group choice')
  assert.match(await scope('group').textContent(), /This group: App/)
  assert.equal(await scope('group').getAttribute('data-sw-recapture-count'), '1')
  await page.keyboard.press('Escape')
  assert.deepEqual(errors, [])
})

test('selection mode, then a job through claimed, capturing and done; a second claim gets nothing', async () => {
  // The machine asks for work: it is ready now.
  assert.equal((await claim()).json.job, null)
  const { page, errors } = await open(owner)
  await openMenu(page)
  await page.locator('[data-sw-recapture-content] [data-sw-recapture-note]:has-text("Connected:")').waitFor()
  // No tick boxes until selection mode.
  assert.equal(await page.locator('[data-sw-pages-item][role="checkbox"]').count(), 0)
  await page.click('[data-sw-recapture-content] [data-sw-recapture-scope="selected"]')
  await page.locator('[data-sw-pages-item="home"][role="checkbox"]').waitFor()
  await page.click('[data-sw-pages-item="home"]')
  await page.click('[data-sw-pages-item="app"]')
  assert.equal(await page.getAttribute('[data-sw-pages-item="home"]', 'aria-checked'), 'true')
  assert.equal(await page.getAttribute('[data-sw-pages-item="pricing"]', 'aria-checked'), 'false')
  assert.equal(await page.getAttribute('[data-sw-recapture-selecting]', 'data-sw-recapture-selecting'), '2')
  await shot(page, 'selection-mode-1440')
  assert.equal(await page.locator('[data-sw-toolbar] [data-sw-recapture-selected]').textContent(), 'Recapture 2 pages')
  await page.click('[data-sw-toolbar] [data-sw-recapture-selected]')
  // Selection mode ends; the job waits for the machine.
  await page.locator('[data-sw-pages-item][role="checkbox"]').first().waitFor({ state: 'detached' })
  await until(async () => (await status(page).getAttribute('data-sw-recapture-status')) === 'queued', 'the queued job')
  assert.match(await status(page).textContent(), /Waiting for an agent \(2 pages\)/)

  // The machine claims it; another one asking gets nothing.
  const claimed = await claim()
  assert.equal(claimed.status, 200, claimed.text)
  assert.deepEqual(claimed.json.job.pageIds, ['home', 'app'])
  const { id } = claimed.json.job
  const { lease } = claimed.json.job
  assert.equal((await claim(second)).json.job, null, 'one machine per job')
  // Capturing: a mark on the card and in the sidebar while a page captures.
  assert.equal((await report('progress', id, lease, { home: { state: 'done' }, app: { state: 'capturing' } })).status, 200)
  await until(async () => (await status(page).getAttribute('data-sw-recapture-status')) === 'capturing', 'capturing')
  await until(async () => /Recapturing 1 of 2/.test(await status(page).textContent()), 'the count')
  await page.locator('[data-sw-node="app"] [data-sw-recapture-badge="capturing"]').first().waitFor()
  await page.locator('[data-sw-recapture-page="app"][data-sw-recapture-page-state="capturing"]').waitFor()
  assert.equal(await page.locator('[data-sw-node="home"] [data-sw-recapture-badge]').count(), 0, 'a page done has no mark')
  await shot(page, 'progress-1440')
  // Done: the marks go.
  assert.equal((await report('finish', id, lease, { app: { state: 'done' } })).status, 200)
  await until(async () => (await status(page).getAttribute('data-sw-recapture-status')) === 'done', 'done')
  assert.match(await status(page).textContent(), /Recaptured 2 pages/)
  await page.locator('[data-sw-recapture-badge]').first().waitFor({ state: 'detached' })
  // A late report on an ended job is refused.
  assert.equal((await report('progress', id, lease, { app: { state: 'capturing' } })).status, 409)
  // The request is in the audit log.
  const audit = await owner.browser.get(`/api/workspaces/${owner.workspaceId}/audit?limit=50`)
  const actions = (audit.json.entries || audit.json.items || []).map((entry) => entry.action)
  for (const action of ['recapture_requested', 'recapture_claimed', 'recapture_finished'])
    assert.ok(actions.includes(action), `${action} in ${actions.join(', ')}`)
  assert.deepEqual(errors, [])
  await clear()
})

test('Cancel on the board ends a running job; the machine is told to stop', async () => {
  assert.equal((await claim()).json.job, null)
  const { page, errors } = await open(owner, { dark: true })
  await openMenu(page)
  await page.click('[data-sw-recapture-content] [data-sw-recapture-scope="all"]')
  const claimed = await claim()
  const { id } = claimed.json.job
  await report('progress', id, claimed.json.job.lease, { home: { state: 'capturing' } })
  await until(async () => (await status(page).getAttribute('data-sw-recapture-status')) === 'capturing', 'capturing')
  await shot(page, 'progress-1440-dark')
  await page.click('[data-sw-recapture-cancel]')
  await until(async () => (await status(page).getAttribute('data-sw-recapture-status')) === 'cancelled', 'cancelled')
  const late = await report('progress', id, claimed.json.job.lease, { home: { state: 'done' } })
  assert.equal(late.status, 409)
  assert.equal(late.json.error.code, 'job_ended')
  assert.deepEqual(errors, [])
  await clear()
})

test('a machine that stops answering: the lease runs out and the board says so', async () => {
  assert.equal((await claim()).json.job, null)
  const asked = await owner.browser.post(jobUrl(), { pages: ['pricing'] })
  assert.equal(asked.status, 201, asked.text)
  const claimed = await claim()
  const { page, errors } = await open(owner)
  await until(async () => (await status(page).getAttribute('data-sw-recapture-status')) === 'claimed', 'claimed')
  clock += RECAPTURE.leaseMs + 1000
  await until(async () => (await status(page).getAttribute('data-sw-recapture-status')) === 'expired', 'expired')
  assert.match(await status(page).textContent(), /The agent stopped answering/)
  await page.locator('[data-sw-node="pricing"] [data-sw-recapture-badge="failed"]').first().waitFor()
  await shot(page, 'expired-1440')
  assert.equal((await report('finish', claimed.json.job.id, claimed.json.job.lease)).status, 409)
  // A second request while one runs is refused with why; here the expired one is over, so it starts.
  assert.equal((await claim()).json.job, null)
  assert.equal((await owner.browser.post(jobUrl(), { pages: ['home'] })).status, 201)
  await claim()
  const again = await owner.browser.post(jobUrl(), { pages: ['app'] })
  assert.equal(again.status, 409)
  assert.match(again.json.error.message, /already running/)
  await page.click('[data-sw-recapture-cancel]')
  assert.deepEqual(errors, [])
  await clear()
})

test('a viewer has no Recapture menu, and the server refuses them', async () => {
  const { page, errors } = await open(viewer)
  await page.locator('[data-sw-toolbar]').first().waitFor()
  assert.equal(await page.locator('[data-sw-recapture-menu]').count(), 0)
  const refused = await viewer.browser.post(jobUrl(), { pages: ['home'] })
  assert.equal(refused.status, 403)
  assert.deepEqual(errors, [])
})

test('the phone: Recapture in the More menu, 44 px targets, no sideways scroll, and a running job', async () => {
  assert.equal((await claim()).json.job, null)
  const { page, errors } = await open(owner, { width: 390, height: 844, phone: true })
  await page.click('[data-sw-menu]')
  const section = page.locator('[data-sw-recapture-section]')
  await section.waitFor()
  for (const button of await section.locator('button').all()) {
    const box = await button.boundingBox()
    assert.ok(box.height >= 44, `a ${box.height}px target`)
  }
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'no sideways scroll')
  await section.scrollIntoViewIfNeeded()
  await shot(page, 'phone-more-menu-390')
  // Selected pages: a list of pages to tick, in place.
  await section.locator('[data-sw-recapture-scope="selected"]').click()
  await page.locator('[data-sw-recapture-pick="pricing"]').click()
  assert.equal(await page.getAttribute('[data-sw-recapture-pick="pricing"]', 'aria-checked'), 'true')
  await shot(page, 'phone-select-390')
  await page.click('[data-sw-recapture-picker] [data-sw-recapture-selected]')
  await until(async () => (await status(page).getAttribute('data-sw-recapture-status')) === 'queued', 'the queued job')
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'no sideways scroll with the status')
  await shot(page, 'phone-status-390')
  assert.deepEqual(errors, [])
  await clear()
})
