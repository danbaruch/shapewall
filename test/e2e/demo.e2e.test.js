// End to end: the public demo. Builds the export the way the website deploy
// does (scripts/demo-export.js over the demo client in dist/demo-app), serves
// it under /demo/ with the website's CSP headers and drives it in Chromium:
// "View as" changes what each role may do, an invite shows up on the invites,
// access and audit pages, a share link opens the board as its guest, the
// scripted agent streams its replies with a live activity line, asks before it edits and stops, the appearance
// choice persists and is applied before the app loads, and the phone layout
// fits 390 pixels. Nothing logs an error.
// Set SHAPEWALL_SHOTS=<dir> to keep screenshots of each step.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { prepareDemo } from './prepare-demo.js'
import fs from 'node:fs'
import path from 'node:path'
import express from 'express'
import { chromium } from 'playwright'
import { PNG } from 'pngjs'
import { NOTES_PROJECT, WORKSPACE_ID } from '../../client/src/demo/fixtures.js'
import { fakeSpeechRecognition, observeChatReply, ROOT_DIR, listen } from './helpers.js'

const SHOTS = process.env.SHAPEWALL_SHOTS ? path.resolve(process.env.SHAPEWALL_SHOTS) : null
// The website's headers for /demo/* (website/deploy/shapewall.Caddyfile).
const SHELL_CSP =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; frame-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'; object-src 'none'"
// assets/tts-*.js: the natural voice's worker (its own policy, see the Caddyfile).
const TTS_CSP =
  "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self' https://huggingface.co https://*.hf.co; base-uri 'none'; form-action 'none'"
const LIVE_CSP =
  "default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'self'"

let server
let browser
let base

before(async () => {
  assert.ok(fs.existsSync(path.join(ROOT_DIR, 'dist', 'demo-app', 'console.html')), 'run "npm run build:demo" before the demo e2e test')
  const out = path.join(ROOT_DIR, 'test', '.output', 'demo-e2e', 'demo')
  await prepareDemo(out)
  const app = express()
  app.use('/demo', (req, res, next) => {
    const live = /^\/data\/.*\.html$/.test(req.path)
    const tts = /^\/assets\/tts-[^/]*\.m?js$/.test(req.path)
    res.set('Content-Security-Policy', live ? LIVE_CSP : tts ? TTS_CSP : SHELL_CSP)
    res.set('X-Frame-Options', live ? 'SAMEORIGIN' : 'DENY')
    // Only the board and console pages may use the microphone (dictation).
    const voice = ['/', '/index.html', '/console.html'].includes(req.path)
    res.set('Permissions-Policy', `camera=(), microphone=${voice ? '(self)' : '()'}, geolocation=()`)
    next()
  })
  app.use('/demo', express.static(out))
  server = await listen(app)
  base = `http://127.0.0.1:${server.address().port}/demo/`
  browser = await chromium.launch()
  if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true })
})

after(async () => {
  await browser?.close()
  await new Promise((resolve) => (server ? server.close(resolve) : resolve()))
})

async function open(options = {}) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, ...options })
  const page = await context.newPage()
  const errors = []
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text())
  })
  page.on('pageerror', (error) => errors.push(error.message))
  return { context, page, errors }
}

async function shot(page, name) {
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `demo-${name}.png`) })
}

const consoleUrl = (route) => `${base}console.html#/w/${WORKSPACE_ID}${route}`

// Reset asks first: Cancel keeps everything, Reset starts over as the owner.
// On a phone the console's Demo chip has no Reset: it is in the profile menu.
async function askReset(page) {
  const chip = page.locator('[data-sw-demo-reset]')
  if (await chip.isVisible()) return chip.click()
  await page.click('[data-sw-account-menu]')
  await page.click('[data-sw-demo-reset-item]')
}

async function resetDemo(page) {
  await askReset(page)
  await page.click('[data-sw-demo-reset-cancel]')
  await page.waitForSelector('[data-sw-demo-reset-confirm]', { state: 'detached' })
  await askReset(page)
  await page.click('[data-sw-demo-reset-confirm]')
  await page.waitForSelector('[data-sw-demo-banner="owner"]', { timeout: 20000 })
}

async function openBoard(page, url = base) {
  await page.goto(url)
  await page.waitForSelector('[data-sw-node="home"]', { timeout: 20000 })
  await page.waitForSelector('[data-sw-demo-banner]')
}

async function viewAs(page, role) {
  await page.click('[data-sw-profile-menu]')
  // The choice reloads the page as that person.
  await Promise.all([page.waitForEvent('load'), page.click(`[data-sw-view-as="${role}"]`)])
  await page.waitForSelector(`[data-sw-demo-banner="${role}"]`, { timeout: 20000 })
}

// Opens the first thread in the list (at its pin) and returns its selector.
async function openFirstThread(page) {
  const row = page.locator('[data-sw-comment-list] [data-sw-comment]').first()
  const id = await row.getAttribute('data-sw-comment')
  await row.click()
  const thread = `[data-sw-thread-popover="${id}"]`
  await page.waitForSelector(thread)
  return thread
}

// The edit and delete items in a thread's more menu.
async function menuHooks(page, thread) {
  await page.click(`${thread} [data-sw-thread-menu]`)
  await page.waitForSelector('[role="menu"]')
  const hooks = await page.$$eval('[role="menu"] [role="menuitem"]', (items) =>
    items.flatMap((item) => ['data-sw-edit', 'data-sw-delete'].filter((name) => item.hasAttribute(name))),
  )
  await page.keyboard.press('Escape')
  await page.waitForSelector('[role="menu"]', { state: 'detached' })
  return hooks
}

const navSections = (page) => page.$$eval('[data-sw-nav]', (els) => els.map((el) => el.getAttribute('data-sw-nav')))

test('view as: each role sees what it may do, on the board and in the console', async () => {
  const { context, page, errors } = await open()
  try {
    await openBoard(page)
    assert.equal(await page.getAttribute('[data-sw-demo-banner]', 'data-sw-demo-banner'), 'owner')
    await page.click('[data-sw-profile-menu]')
    await page.waitForSelector('[data-sw-profile-content]')
    for (const role of ['owner', 'admin', 'member', 'viewer', 'guest']) await page.waitForSelector(`[data-sw-view-as="${role}"]`)
    await shot(page, '1-profile-menu')
    await page.keyboard.press('Escape')
    assert.equal((await page.locator('[data-sw-comment-mode]').count()) > 0, true, 'the owner comments')
    // A selected page's bar has Comment first, pointed out once to someone who has not commented here.
    await page.locator('[data-sw-frame]').first().click()
    await page.waitForSelector('[data-sw-frame-bar] > [data-sw-frame-comment][data-sw-frame-comment-emphasis="true"]')
    assert.equal(await page.evaluate(() => window.localStorage.getItem('shapewall.tip.pageComment')), '1')

    // A viewer reads but does not comment.
    await viewAs(page, 'viewer')
    assert.match(await page.textContent('[data-sw-demo-banner]'), /Viewer/)
    assert.equal(await page.locator('[data-sw-comment-mode]').count(), 0, 'a viewer cannot comment')
    assert.equal(await page.locator('[data-sw-tool="draw"]').count(), 0, 'nor draw')
    // A viewer moves around: Select and Hand, live page or not.
    assert.deepEqual(
      await page.$$eval('[data-sw-tools] [data-sw-tool]', (nodes) => nodes.map((node) => node.getAttribute('data-sw-tool'))),
      ['select', 'hand'],
    )
    const viewerFrame = page.locator('[data-sw-frame]').first()
    await viewerFrame.click()
    await page.waitForSelector('[data-sw-frame-bar]')
    assert.equal(await page.locator('[data-sw-frame-comment]').count(), 0, 'a viewer has no Comment on the page bar')
    await page.click('[data-sw-open-live]')
    await page.waitForSelector('[data-sw-frame][data-sw-live="ready"]', { timeout: 20000 })
    await page.waitForSelector('[data-sw-tools]')
    assert.deepEqual(
      await page.$$eval('[data-sw-tools] [data-sw-tool]', (nodes) => nodes.map((node) => node.getAttribute('data-sw-tool'))),
      ['select', 'hand'],
    )
    assert.equal(await page.locator('[data-sw-select-text]').count(), 0, 'a live page has no live-text action on its bar')
    await shot(page, '2-viewer-live')
    await page.click('.react-flow__controls-fitview')
    await shot(page, '2-viewer')

    // A member comments; in the console it has no admin sections.
    await viewAs(page, 'member')
    assert.equal((await page.locator('[data-sw-comment-mode]').count()) > 0, true, 'a member comments')
    assert.equal(await page.locator('[data-sw-tools] [data-sw-tool="draw"]').count(), 1, 'and draws')
    await page.goto(consoleUrl(''))
    await page.waitForSelector('[data-sw-nav="projects"]')
    let nav = await navSections(page)
    assert.ok(!nav.includes('invites') && !nav.includes('audit') && !nav.includes('tokens'), nav.join(','))

    // An admin has them; the deep link survives a reload.
    await page.click('[data-sw-account-menu]')
    await Promise.all([page.waitForEvent('load'), page.click('[data-sw-view-as="admin"]')])
    await page.waitForSelector('[data-sw-demo-banner="admin"]')
    await page.goto(consoleUrl('/members'))
    await page.waitForSelector('[data-sw-members]')
    await page.reload()
    await page.waitForSelector('[data-sw-members]')
    assert.match(page.url(), /#\/w\/ws_[a-f0-9]{24}\/members$/)
    nav = await navSections(page)
    // The Audit log is a tab of Usage & activity, beside Activity, not a rail item of its own.
    assert.ok(nav.includes('notifications') && !nav.includes('audit') && !nav.includes('agents') && !nav.includes('tokens'), nav.join(','))
    // Consolidated workspace rail order (per-project Agents & API tokens live inside each Project).
    const order = [...new Set(nav)].filter((id) => ['members', 'notifications', 'usage', 'settings'].includes(id))
    assert.deepEqual(order, ['members', 'notifications', 'usage', 'settings'], nav.join(','))

    // The guest has no console.
    await page.click('[data-sw-account-menu]')
    await Promise.all([page.waitForEvent('load'), page.click('[data-sw-view-as="guest"]')])
    await page.waitForSelector('[data-sw-demo-guest]')

    // Reset (after a confirmation): back to the owner on the board.
    await resetDemo(page)
    // And the page bar's Comment is pointed out again.
    assert.equal(await page.evaluate(() => window.localStorage.getItem('shapewall.tip.pageComment')), null)
    await openBoard(page)
    await page.locator('[data-sw-frame]').first().click()
    await page.waitForSelector('[data-sw-frame-comment][data-sw-frame-comment-emphasis="true"]')
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

test('view as: threads follow each role (resolve, react, reply, edit, delete)', async () => {
  const { context, page, errors } = await open()
  try {
    await openBoard(page)
    // The owner (Robin) resolves, reacts and replies, and may delete any thread.
    let thread = await openFirstThread(page)
    assert.equal(await page.locator(`${thread} [data-sw-resolve]`).count(), 1)
    assert.equal(await page.locator(`${thread} [data-sw-reply-form]`).count(), 1)
    assert.ok((await page.locator(`${thread} [data-sw-reaction-add]`).count()) >= 1)
    assert.ok((await menuHooks(page, thread)).includes('data-sw-delete'))
    // Reactions toggle, with a count, and are stored in the demo backend.
    await page.hover(`${thread} [data-sw-message="comment"]`)
    await page.click(`${thread} [data-sw-message="comment"] [data-sw-reaction-add]`)
    await page.click('[data-sw-reaction-picker] [data-sw-reaction-pick="🚀"]')
    await page.waitForSelector(`${thread} [data-sw-message="comment"] [data-sw-reaction="🚀"][aria-pressed="true"]`)
    await shot(page, '2b-owner-thread')
    await page.click(`${thread} [data-sw-message="comment"] [data-sw-reaction="🚀"]`)
    await page.waitForSelector(`${thread} [data-sw-message="comment"] [data-sw-reaction="🚀"]`, { state: 'detached' })
    // Seeded reactions show, with who reacted.
    assert.ok((await page.locator('[data-sw-comment-list] [aria-label$="👍"]').count()) >= 1, 'the list shows reactions')

    // A member resolves, reacts and replies, but only deletes their own threads.
    await viewAs(page, 'member')
    thread = await openFirstThread(page)
    assert.equal(await page.locator(`${thread} [data-sw-resolve]`).count(), 1)
    assert.equal(await page.locator(`${thread} [data-sw-reply-form]`).count(), 1)
    assert.ok((await page.locator(`${thread} [data-sw-reaction-add]`).count()) >= 1)
    // A member edits and deletes exactly their own threads, so both or neither show.
    const memberHooks = await menuHooks(page, thread)
    assert.equal(memberHooks.includes('data-sw-edit'), memberHooks.includes('data-sw-delete'), memberHooks.join(','))

    // A viewer reads threads and reactions, and changes nothing.
    await viewAs(page, 'viewer')
    thread = await openFirstThread(page)
    assert.equal(await page.locator(`${thread} [data-sw-resolve], ${thread} [data-sw-reopen]`).count(), 0)
    assert.equal(await page.locator(`${thread} [data-sw-reply-form]`).count(), 0)
    // Where the reply box would be, it says why there is none.
    assert.match(await page.textContent(`${thread} [data-sw-reply-denied]`), /can't reply|Replies are off/)
    assert.equal(await page.locator(`${thread} [data-sw-reaction-add]`).count(), 0)
    assert.equal(await page.locator(`${thread} button[data-sw-reaction]`).count(), 0)
    assert.deepEqual(await menuHooks(page, thread), [])
    await shot(page, '2c-viewer-thread')

    await resetDemo(page)
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

test('an invite shows up on the invites, access and audit pages; a share link opens as its guest', async () => {
  const { context, page, errors } = await open()
  try {
    await openBoard(page)
    // The board's workspace switcher leads to the console.
    await page.click('[data-sw-workspace-switcher]')
    assert.equal((await page.locator('[data-sw-switcher-item="members"]').textContent()).trim(), 'Members')
    await page.click('[data-sw-switcher-item="members"]')
    await page.waitForSelector('[data-sw-nav="members"]')

    await page.goto(consoleUrl('/access'))
    await page.waitForSelector('[data-sw-access]')
    const pendingBefore = Number(/(\d+) pending/.exec((await page.locator('main').textContent()) || '')?.[1] || 0)

    await page.goto(consoleUrl('/members'))
    await page.click('[data-sw-invite-people]')
    await page.click('[data-sw-invite-role]')
    await page.click('[role="option"][data-sw-option="viewer"]')
    await page.click('[data-sw-invite-create]')
    await page.waitForSelector('[data-sw-copy-value="invite"]')
    assert.match((await page.textContent('[data-sw-copy-value="invite"]')).trim(), /^https:\/\/shapewall\.example\/invite#/)
    await shot(page, '3-invite')
    await page.click('[data-sw-invite-done]')

    await page.goto(consoleUrl('/invites'))
    await page.waitForSelector('[data-sw-pending-invites] [data-sw-invite]')
    await page.goto(consoleUrl('/access'))
    await page.waitForSelector('[data-sw-access]')
    await page.waitForFunction((n) => new RegExp(`${n} pending`).test(document.querySelector('main').textContent), pendingBefore + 1)
    await page.goto(consoleUrl('/audit'))
    await page.waitForSelector('[data-sw-audit-entry="invite_created"]')
    assert.match(await page.locator('[data-sw-audit-entry="invite_created"]').first().textContent(), /Robin/)

    // A comment link on Lumen Notes, then the board as that guest.
    await page.goto(consoleUrl(`/projects/${NOTES_PROJECT}`))
    await page.click('[data-sw-new-share]')
    await page.fill('[data-sw-share-label]', 'Agency')
    await page.click('[data-sw-option="comment"]')
    await page.click('[data-sw-share-create]')
    await page.waitForSelector('[data-sw-copy-value="share"]')
    const shareUrl = new URL((await page.textContent('[data-sw-copy-value="share"]')).trim(), page.url()).href
    assert.match(shareUrl, /index\.html\?share=sh_[a-f0-9]{24}$/)
    await page.click('[data-sw-share-done]')
    await page.waitForSelector('[data-sw-share="Agency"]')
    await page.goto(consoleUrl('/audit'))
    await page.waitForSelector('[data-sw-audit-entry="share_created"]')

    await openBoard(page, shareUrl)
    assert.equal(await page.getAttribute('[data-sw-demo-banner]', 'data-sw-demo-banner'), 'guest')
    assert.doesNotMatch(page.url(), /share=/, 'the link leaves the address bar')
    // The guest is this tab only, across reloads; another tab is still the owner.
    await page.reload()
    await page.waitForSelector('[data-sw-demo-banner="guest"]')
    const other = await context.newPage()
    await openBoard(other)
    assert.equal(await other.getAttribute('[data-sw-demo-banner]', 'data-sw-demo-banner'), 'owner')
    assert.equal(await other.title(), 'Lumen Notes board · Shapewall demo')
    // Links that do not open say why.
    for (const [id, status] of [
      ['sh_0123456789abcdef01234567', 'unknown'],
      ['sh_4c756d000000000000000003', 'revoked'],
      ['not-a-share', 'unknown'],
    ]) {
      await other.goto(`${base}index.html?share=${id}`)
      await other.waitForSelector(`[data-sw-share-problem="${status}"]`)
    }
    await shot(other, '4-share-revoked')
    await Promise.all([other.waitForEvent('load'), other.click('[data-sw-share-problem-leave]')])
    await other.waitForSelector('[data-sw-node="home"]', { timeout: 20000 })
    assert.equal(await other.getAttribute('[data-sw-demo-banner]', 'data-sw-demo-banner'), 'owner')
    await other.goto(consoleUrl('/members'))
    await other.waitForSelector('[data-sw-members]')
    await other.waitForFunction(() => document.title === 'Members · Lumen · Shapewall demo')
    await other.close()
    assert.equal((await page.locator('[data-sw-comment-mode]').count()) > 0, true, 'a comment link comments')
    // A guest who may comment has Comment on a page's bar too, and it starts a comment on that page.
    await page.locator('[data-sw-frame]').first().click()
    await page.click('[data-sw-frame-bar] > [data-sw-frame-comment]')
    await page.waitForSelector('[data-sw-comment-hint-page]')
    await page.keyboard.press('Escape')
    await page.waitForSelector('[data-sw-comment-hint]', { state: 'detached' })
    await page.click('[data-sw-frame-bar-close]')
    await page.waitForSelector('[data-sw-frame-bar]', { state: 'detached' })
    assert.equal(await page.locator('[data-sw-workspace-switcher]').count(), 0, 'a guest has no workspace switcher')
    await page.click('[data-sw-profile-menu]')
    assert.equal(await page.locator('[data-sw-profile-item="account"]').count(), 0, 'a guest has no account here')
    await page.keyboard.press('Escape')
    // A guest replies in a thread but does not resolve, react, edit or delete.
    const thread = await openFirstThread(page)
    assert.equal(await page.locator(`${thread} [data-sw-reply-form]`).count(), 1)
    assert.equal(await page.locator(`${thread} [data-sw-resolve], ${thread} [data-sw-reopen]`).count(), 0)
    assert.equal(await page.locator(`${thread} [data-sw-reaction-add]`).count(), 0)
    assert.equal(await page.locator(`${thread} button[data-sw-reaction]`).count(), 0, 'reactions are counts only')
    assert.deepEqual(await menuHooks(page, thread), [])
    await shot(page, '4-guest')
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

test('the scripted agent streams with its steps, asks before it edits, and stops', async () => {
  const { context, page, errors } = await open()
  try {
    await openBoard(page)
    // The Agent tab reopens the visitor's latest private chat (the demo has
    // fictional past ones); New chat starts a fresh one.
    await page.click('[data-sw-chat-toggle]')
    await page.waitForSelector('[data-sw-chat^="chat-"]')
    await page.click('[data-sw-chat-new="header"]')
    await page.waitForSelector('[data-sw-chat^="chat-"] [data-sw-chat-empty="thread"]')
    await page.waitForSelector('[data-sw-chat-label="Demo agent"][data-sw-chat-agent-state="ready"]')
    // Starter prompts until something is sent in the thread.
    assert.equal(await page.locator('[data-sw-chat-suggestion]').count(), 3)

    await observeChatReply(page)
    await page.fill('[data-sw-chat-input]', "What's still open?")
    await page.click('[data-sw-chat-send]')
    await page.waitForSelector('[data-sw-chat-message="assistant"][data-status="streaming"]')
    // The activity line names the step the scripted agent is on.
    await page.locator('[data-sw-chat-activity-label]').getByText('Reading the open comments', { exact: true }).waitFor()
    await page.waitForFunction(
      () => {
        const replies = document.querySelectorAll('[data-sw-chat-message="assistant"]')
        const last = replies[replies.length - 1]
        return last.dataset.status === 'done' && /open comments/.test(last.textContent)
      },
      null,
      { timeout: 20000 },
    )
    const renders = await page.evaluate(() => window.__chatRenders)
    assert.ok(renders.filter((item) => item.status === 'streaming').every((item) => !item.read))
    assert.ok(
      new Set(renders.filter((item) => item.status === 'streaming' && item.text).map((item) => item.text)).size > 3,
      'demo prose streams in word by word',
    )
    const summary = page.locator('[data-sw-chat-message="assistant"]').last().locator('[data-sw-chat-activity="done"]')
    assert.match(await summary.textContent(), /^Worked for \d+s, 2 steps$/)
    await summary.locator('[data-sw-chat-activity-toggle]').click()
    assert.equal(await summary.locator('[data-sw-chat-card="list_comments"]').getAttribute('data-state'), 'done')
    // Read aloud is the browser's voice and a speed: no natural-voice download.
    await page.click('[data-sw-chat-settings]')
    // Chat options clearly separate Agent settings, Project setting (branch mode), Read aloud, and This chat.
    assert.match(
      await page.locator('[data-sw-chat-agent-settings]').getAttribute('href'),
      /^console\.html#\/w\/ws_[a-f0-9]+\/projects\/pr_[a-f0-9]+\?tab=agents$/,
    )
    assert.equal(await page.locator('[data-sw-tts-engine]').getAttribute('data-sw-tts-engine'), 'system')
    assert.equal(await page.locator('[data-sw-tts-engine] [data-sw-option]').count(), 0, 'no voice-type switch')
    assert.equal(await page.locator('[data-sw-chat-voice]').count(), 1)
    assert.equal(await page.locator('[data-sw-tts-speed] [data-sw-option]').count(), 4)
    await page.keyboard.press('Escape')

    await page.fill('[data-sw-chat-input]', 'Fix the next @agent comment')
    await page.click('[data-sw-chat-send]')
    await page.waitForSelector('[data-sw-chat-permission] [data-sw-chat-permission-option="allow"]', { timeout: 20000 })
    // What it said so far stays visible while it waits for the answer.
    await page.waitForSelector('[data-status="streaming"] [data-sw-markdown]')
    assert.equal(await page.locator('[data-sw-chat-activity-label]').textContent(), 'Waiting for your answer')
    await shot(page, '5-chat-approval')
    await page.click('[data-sw-chat-permission-option="allow"]')
    await page.waitForSelector('[data-sw-chat-message="assistant"][data-status="done"] :text("Done.")', { timeout: 20000 })

    await page.fill('[data-sw-chat-input]', "What's still open?")
    await page.click('[data-sw-chat-send]')
    await page.click('[data-sw-chat-stop]')
    await page.waitForSelector('[data-sw-chat-message="assistant"][data-status="stopped"] [data-sw-chat-stopped]')
    await page.waitForSelector('[data-sw-chat-send]')

    // The thread is kept in this browser.
    await page.reload()
    await page.waitForSelector('[data-sw-node="home"]')
    await page.waitForSelector('[data-sw-chat^="chat-"] [data-sw-chat-message="assistant"][data-status="stopped"]')
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

test('Fix with agent: the open thread offers it, the agent works on the comment, and an allowed edit ends as Agent done', async () => {
  const { context, page, errors } = await open()
  try {
    await openBoard(page, `${base}?c=17`)
    await page.click('[data-sw-fix-agent="17"]')
    await page.waitForSelector('[data-sw-chat="comment-17"] [data-sw-chat-fix-request]')
    // While the agent waits for the person, the thread and the list say so.
    await page.waitForSelector('[data-sw-chat-permission] [data-sw-chat-permission-option="allow"]', { timeout: 20000 })
    await page.waitForSelector('[data-sw-chat-label="Demo agent"][data-sw-chat-agent-state="waiting"]')
    await page.click('[data-sw-chat-permission-option="allow"]')
    await page.waitForSelector('[data-sw-chat-message="assistant"][data-status="done"] :text("Done.")', { timeout: 20000 })
    await page.click('[data-sw-chat-close]')
    await page.waitForSelector('[data-sw-comment="17"] [data-sw-agent-status="done"]')
    await page.click('[data-sw-comment="17"]')
    await page.waitForSelector('[data-sw-thread="17"] [data-sw-reply] [data-sw-author="agent"]')
    await page.waitForSelector('[data-sw-fix-agent="17"]:has-text("Fix with")')
    await shot(page, 'fix-with-agent-done')
    // The agent's reply names the button that works, as the button reads; a
    // "not yet" reply and Fix with <agent> run the fix on what it says (B-08).
    const agentReply = await page.locator('[data-sw-thread="17"] [data-sw-reply]:has([data-sw-author="agent"])').last().textContent()
    const button = (await page.locator('[data-sw-fix-agent="17"]').first().textContent()).trim()
    assert.match(button, /^Fix with /)
    assert.ok(agentReply.includes(`choose ${button} again`), `${agentReply} names ${button}`)
    assert.doesNotMatch(agentReply, /reply "not yet"/)
    await page.fill('[data-sw-thread="17"] [data-sw-reply-form] textarea', 'not yet, make it bigger')
    await page.click('[data-sw-thread="17"] [data-sw-reply-send]')
    await page.waitForSelector('[data-sw-thread="17"] [data-sw-reply]:has-text("not yet, make it bigger")')
    await page.click('[data-sw-fix-agent="17"]')
    await page.waitForSelector('[data-sw-chat-permission] [data-sw-chat-permission-option="allow"]', { timeout: 20000 })
    await page.waitForSelector('[data-sw-chat="comment-17"] :text("You replied: \\"not yet, make it bigger\\"")')
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

test('agent activity on the toolbar: working, then needs your OK, then back, with the comments closed and the board elsewhere', async () => {
  const { context, page, errors } = await open()
  try {
    await openBoard(page, `${base}?c=17`)
    const agent = '[data-sw-toolbar="full"] [data-sw-chat-toggle]'
    // The demo opens with agents already at work on other comments, and
    // some comments waiting on a person: the control counts the ones at work.
    await page.waitForSelector(`${agent}[data-sw-agent-activity="working"]`)
    const resting = await page.getAttribute(agent, 'aria-label')
    const atWork = Number(await page.getAttribute(agent, 'data-sw-agent-activity-count'))
    assert.ok(atWork >= 1)
    assert.match(resting, /^Agent\. (Agent working on #\d+|\d+ agents working: #\d+) /)
    assert.doesNotMatch(resting, /#17 /)

    await page.click('[data-sw-fix-agent="17"]')
    await page.waitForSelector('[data-sw-chat="comment-17"] [data-sw-chat-fix-request]')
    // The agent panel closed, the thread closed, the canvas somewhere else:
    // the toolbar still says an agent is at work, and on what.
    await page.click('[data-sw-chat-close]')
    await page.keyboard.press('Escape')
    const canvas = await page.locator('[data-sw-canvas]').boundingBox()
    await page.mouse.move(canvas.x + 300, canvas.y + 300)
    await page.mouse.wheel(900, 600)
    // One more now: the mark carries the count, the words name this one too.
    await page.waitForSelector(`${agent}[data-sw-agent-activity="working"][data-sw-agent-activity-count="${atWork + 1}"]`, {
      timeout: 20000,
    })
    assert.match(await page.getAttribute(agent, 'aria-label'), new RegExp(`${atWork + 1} agents working: `))
    assert.equal((await page.textContent(`${agent} [data-sw-agent-activity-mark="working"]`)).trim(), String(atWork + 1))
    await page.waitForSelector(`${agent} [data-sw-agent-activity-mark="working"][data-sw-agent-activity-pulse]`)
    await shot(page, 'agent-activity-working')

    // It asks before it edits: the control turns to "needs you" and names the comment.
    await page.waitForSelector(`${agent}[data-sw-agent-activity="waiting"]`, { timeout: 20000 })
    assert.match(await page.getAttribute(agent, 'aria-label'), /Agent needs your OK on #17 Home/)
    await shot(page, 'agent-activity-needs-you')
    // One thing needs the person: the control opens the panel on it.
    await page.click(agent)
    await page.waitForSelector('[data-sw-chat="comment-17"] [data-sw-chat-permission-option="allow"]')
    await page.click('[data-sw-chat-permission-option="allow"]')
    await page.waitForSelector('[data-sw-chat-message="assistant"][data-status="done"] :text("Done.")', { timeout: 20000 })
    // The run is over: the control is back to the agents still at work
    // (the "done" settle, when nothing is left, is in board-ux.e2e).
    await page.click('[data-sw-chat-close]')
    await page.waitForFunction(([sel, was]) => document.querySelector(sel)?.getAttribute('aria-label') === was, [agent, resting], {
      timeout: 20000,
    })
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

test('Fix with ...: the caret runs the fix once with the second scripted agent and keeps the default', async () => {
  const { context, page, errors } = await open()
  try {
    await openBoard(page, `${base}?c=17`)
    const main = page.locator('[data-sw-fix-agent="17"]')
    assert.equal((await main.textContent()).trim(), 'Fix with Demo agent')
    await page.click('[data-sw-fix-agent-choose="17"]')
    await page.waitForSelector('[data-sw-agent-menu]')
    assert.equal(await page.locator('[data-sw-agent-menu] [data-sw-agent-option]').count(), 2)
    await page.click('[data-sw-agent-menu] [data-sw-agent-option="second"]')
    await page.waitForSelector('[data-sw-chat-label="Second agent"]', { timeout: 20000 })
    await page.waitForSelector('[data-sw-chat-permission] [data-sw-chat-permission-option="allow"]', { timeout: 20000 })
    await page.click('[data-sw-chat-permission-option="allow"]')
    await page.waitForSelector('[data-sw-chat-message="assistant"][data-status="done"] :text("Second agent, scripted for the demo")', {
      timeout: 20000,
    })
    // The default is still the first agent.
    const status = await page.evaluate(() => fetch('api/agent/status').then((response) => response.json()))
    assert.equal(status.label, 'Demo agent')
    assert.equal(status.profiles.find((item) => item.id === 'default').sameAs, 'demo')
    // The chat picker switches back, with a keyboard, and says so once.
    await page.locator('[data-sw-agent-profile]').first().focus()
    await page.keyboard.press('Enter')
    await page.waitForSelector('[data-sw-agent-menu]')
    await page.keyboard.press('d')
    await page.waitForFunction(() => document.activeElement?.getAttribute('data-sw-agent-option') === 'demo')
    await page.keyboard.press('Enter')
    await page.waitForSelector(':text("Switched to Demo agent. It starts fresh and can read this chat.")')
    await page.waitForSelector('[data-sw-chat-label="Demo agent"]')
    await shot(page, 'fix-with-second-agent')
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

test('the demo console has the real hosted Agents page: every agent, its role, default switching, and Manage detail', async () => {
  const { context, page, errors } = await open()
  try {
    await page.goto(consoleUrl('/agents'))
    await page.waitForSelector('[data-sw-agents-overview] [data-sw-overview-agent="Demo agent"]', { timeout: 20000 })
    const rows = await page
      .locator('[data-sw-overview-agent]')
      .evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-sw-overview-agent')))
    assert.ok(rows.includes('Demo agent'), 'Demo agent listed')
    assert.ok(rows.includes('Second agent'), 'Second agent listed')
    assert.ok(rows.includes('Coding agent'), 'Coding agent listed')
    // Demo agent starts as the default and wears Chat & fix; Coding agent wears Watcher.
    assert.match(await page.locator('[data-sw-overview-agent="Demo agent"]').textContent(), /Default/)
    assert.equal(
      await page.locator('[data-sw-overview-agent="Demo agent"] [data-sw-overview-type]').getAttribute('data-sw-overview-type'),
      'interactive',
    )
    assert.equal(
      await page.locator('[data-sw-overview-agent="Coding agent"] [data-sw-overview-type]').getAttribute('data-sw-overview-type'),
      'watcher',
    )

    // Manage Second agent -> Make default switches the default to Second agent.
    await page.locator('[data-sw-overview-agent="Second agent"] a').click()
    await page.waitForSelector('[data-sw-agent-make-default="Second agent"]', { timeout: 15000 })
    // Static public demo keeps custom agent picture upload off (real installs enable it).
    await page.click('[data-sw-agent-edit="Second agent"]')
    await page.waitForSelector('[data-sw-agent-edit-dialog]')
    assert.equal(await page.locator('[data-sw-agent-icon-upload]').count(), 0, 'demo hides agent icon upload')
    await page.keyboard.press('Escape')
    await page.waitForSelector('[data-sw-agent-edit-dialog]', { state: 'detached' })
    await page.click('[data-sw-agent-make-default="Second agent"]')
    await page.waitForSelector('[data-sw-agent-row="Second agent"] [data-sw-agent-default]')

    // Reset puts Demo agent back as the default.
    // (Reset reloads the console at its start page: wait for that before going on.)
    await Promise.all([page.waitForURL(/console\.html$/), resetDemo(page)])
    await page.goto(consoleUrl('/agents'))
    await page.waitForSelector('[data-sw-overview-agent="Demo agent"]', { timeout: 20000 })
    assert.match(await page.locator('[data-sw-overview-agent="Demo agent"]').textContent(), /Default/)
    assert.equal((await page.locator('h1').first().textContent()).trim(), 'Agents')
    assert.match(await page.title(), /^Agents · /)
    // Agents across projects has its own rail entry, and it is the current one here (W-08).
    assert.equal((await page.locator('[data-sw-nav="all-agents"][aria-current="page"]').count()) > 0, true)
    assert.equal((await page.locator('[data-sw-nav="all-tokens"]').count()) > 0, true)
    // Settings keeps the general workspace settings only.
    await page.locator('[data-sw-nav="settings"]').first().click()
    await page.waitForSelector('[data-sw-settings-name]')
    assert.equal(await page.locator('[data-sw-agents-overview]').count(), 0)
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

test('the links overlay lists the broken link and a card shows its capture network warning', async () => {
  const { context, page, errors } = await open()
  try {
    await openBoard(page)
    await page.waitForSelector('[data-sw-broken-links-badge="1"]')
    // Links live in the toolbar's View menu.
    await page.click('[data-sw-view-menu]')
    await page.click('[data-sw-links-toggle]')
    await page.click('[data-sw-broken-links-toggle]')
    await page.waitForSelector('[data-sw-broken-link="/help/templates/"]')
    await page.keyboard.press('Escape')
    // Comment 25 is on the dashboard: its card's header carries the warning chip.
    await openBoard(page, `${base}?c=25`)
    await page.keyboard.press('Escape')
    await page.locator('[data-sw-capture-warning="dashboard"]').first().click()
    await page.waitForSelector('[data-sw-capture-warning-details] :text("1 other HTTP error")')
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

// Compare mode lays out no variants, and "Changed pages only" drops unchanged
// pages, so a comment on either had no pin and clicking its row in the rail
// did nothing at all. Every row must take you to its comment: the view moves
// out of the way (and says so) and the board flies to the pin.
//
// The whole rail, not a sample: the bug hid in the rows a sampling check
// happened not to pick.
const COMPARE = 'cmp=staging_production'

// Where the canvas is right now, and whether the pin is drawn inside it.
const cameraAt = (page) => page.evaluate(() => document.querySelector('.react-flow__viewport')?.style.transform || '')

async function pinInCanvas(page, id) {
  const pin = `[data-sw-pin="${id}"]`
  await page.waitForSelector(pin, { timeout: 15000 })
  // The arrival ring answers the click, and it only lasts a moment
  // (LANDED_MS), so it is caught as it happens, before the camera settles.
  const landed = await page
    .waitForSelector(`${pin}[data-sw-pin-landed="true"]`, { timeout: 5000 })
    .then(() => true)
    .catch(() => false)
  // The fly is animated: wait for the pin to stop moving before measuring.
  let last = null
  for (let tries = 0; tries < 30; tries += 1) {
    const box = await page.locator(pin).first().boundingBox()
    if (box && last && Math.abs(box.x - last.x) < 0.5 && Math.abs(box.y - last.y) < 0.5) break
    last = box
    await page.waitForTimeout(100)
  }
  const box = await page.locator(pin).first().boundingBox()
  const canvas = await page.locator('.react-flow').first().boundingBox()
  return { box, canvas, landed }
}

// Clicks every row in the rail and reports the rows that did not take the
// reader anywhere. `tap`: a phone, where the rail is a sheet.
async function everyRowGoesSomewhere(page, { tap = false }) {
  const rows = await page.$$eval('[data-sw-comment-list] [data-sw-comment]', (list) =>
    list.map((node) => node.getAttribute('data-sw-comment')),
  )
  const dead = []
  const moved = []
  const notices = {}
  // Which card each pin landed on, so a comment on a variant can be told from
  // one on a page. Read while the pin is on screen: the board only renders
  // the cards in view, so counting them at the end would find none.
  const on = {}
  for (const id of rows) {
    const before = await cameraAt(page)
    const row = `[data-sw-comment-list] [data-sw-comment="${id}"]`
    if (tap) await page.tap(row)
    else await page.click(row)
    // The pin first, and nothing that waits before it: the arrival ring only
    // lasts LANDED_MS, so anything auto-waiting in between (a locator for a
    // notice that this row does not raise) would outlast the thing measured.
    let seen = null
    try {
      seen = await pinInCanvas(page, id)
    } catch {
      dead.push(`#${id}: no pin was ever drawn`)
      continue
    }
    const notice = await page.evaluate(() => {
      const node = document.querySelector('[data-sw-view-notice]')
      return node ? (node.textContent || '').replace(/\s+/g, ' ').trim() : null
    })
    if (notice) notices[id] = notice
    // The card the pin landed on: a page, or a variant beside one. (The
    // board only renders the cards in view, so this is read while the pin is
    // on screen rather than counted at the end.)
    on[id] = await page.evaluate(
      (sel) => document.querySelector(sel)?.closest('[data-sw-node]')?.getAttribute('data-sw-node') || null,
      `[data-sw-pin="${id}"]`,
    )
    const { box, canvas, landed } = seen
    // The pin's middle, not its box: the bubble grows from its pointed corner
    // and a pin resting near a card's top edge on a phone can hang a few
    // pixels over the canvas's own edge. That is 0.7.2 behaviour, measured
    // the same on the live demo, and not what this test is about.
    const at = box && { x: box.x + box.width / 2, y: box.y + box.height / 2 }
    if (!box) dead.push(`#${id}: the pin is not on screen`)
    else if (at.x < canvas.x || at.x > canvas.x + canvas.width || at.y < canvas.y || at.y > canvas.y + canvas.height) {
      dead.push(`#${id}: the pin rests outside the canvas (${Math.round(at.x)}, ${Math.round(at.y)})`)
    } else if (!landed) dead.push(`#${id}: the pin never reported an arrival`)
    if ((await cameraAt(page)) !== before) moved.push(id)
    // On a phone the pin has to be visible, not merely inside the canvas in
    // coordinates: the thread sheet the jump opens covers the bottom of the
    // board, and in compare mode it covered all of it (0.7.3). What is drawn
    // at the pin's middle answers it: the pin, or the sheet's own dimming
    // backdrop with the board behind it; the sheet means it is not there.
    if (tap && box) {
      const over = await page.evaluate(
        ([px, py]) => {
          const element = document.elementFromPoint(px, py)
          const sheet = document.querySelector('[data-sw-thread-sheet]')?.closest('[role="dialog"]')
          const canvas = document.querySelector('[data-sw-canvas]')
          return {
            hit: !element ? 'nothing' : element.closest('[data-sw-pin]') ? 'pin' : element.closest('[role="dialog"]') ? 'sheet' : 'board',
            strip: sheet && canvas ? Math.round(sheet.getBoundingClientRect().top - canvas.getBoundingClientRect().top) : null,
          }
        },
        [at.x, at.y],
      )
      if (over.hit === 'sheet') dead.push(`#${id}: the thread sheet covers the pin`)
      if (over.strip !== null && over.strip < 112) dead.push(`#${id}: the sheet leaves only ${over.strip} px of board above it`)
    }
    // On a phone the jump closed the rail and opened the thread over the
    // board. The sheet is a modal, so nothing behind it can be tapped: the
    // way back to the list is the sheet's own "Comments", which is the one
    // gesture a reader has there (0.7.3 had only an X, and an automated pass
    // spent its time timing out on taps that the backdrop swallowed).
    if (tap && (await page.locator('[data-sw-thread-sheet]').count())) {
      const toList = page.locator('[data-sw-dialog-back]')
      if (!(await toList.count())) dead.push(`#${id}: the sheet offers no way back to the list`)
      else await toList.first().tap()
      await page.waitForSelector('[data-sw-thread-sheet]', { state: 'detached', timeout: 15000 })
    }
    // Compare mode is never turned off by a jump now that variants are laid
    // out inside it, so every row is reached in the view the reader chose. A
    // row that did take it off is a defect, not something to put back.
    if (!(await page.locator('[data-sw-compare-bar]').count())) {
      dead.push(`#${id}: the jump left compare mode`)
      await openBoard(page, `${base}?${COMPARE}`)
      await page.waitForSelector('[data-sw-compare-bar]', { timeout: 20000 })
    }
    // A jump that switched screen size puts it back from the note, which
    // exercises that button on every jump that raises one. On a phone the
    // note rides in the thread sheet, which has just been closed.
    const back = page.locator('[data-sw-viewport-notice-back]')
    if (!tap && (await back.count())) {
      await back.click()
      await page.waitForSelector('[data-sw-view-notice]', { state: 'detached' })
    }
    // The rail is a sheet on a phone: bring it back for the next row.
    if (tap && !(await page.locator('[data-sw-comment-list]').count())) {
      await page.tap('[data-sw-panel-toggle]')
      await page.waitForSelector('[data-sw-comment-list]')
    }
  }
  return { rows, dead, moved, notices, on }
}

test('Recapture: the demo agent takes the job and works through the pages, with no request leaving the demo', async () => {
  const { context, page, errors } = await open()
  const outside = []
  page.on('request', (request) => {
    const url = new URL(request.url())
    if (/^https?:$/.test(url.protocol) && url.origin !== new URL(base).origin) outside.push(request.url())
  })
  try {
    await openBoard(page)
    await page.click('[data-sw-toolbar-zone] [data-sw-recapture-menu]')
    const comments = page.locator('[data-sw-recapture-content] [data-sw-recapture-scope="comments"]')
    await comments.waitFor()
    assert.ok(Number(await comments.getAttribute('data-sw-recapture-count')) > 0)
    await page.locator('[data-sw-recapture-content] [data-sw-recapture-note]:has-text("Demo agent")').waitFor()
    await page.click('[data-sw-recapture-content] [data-sw-recapture-scope="all"]')
    const status = page.locator('[data-sw-recapture-status]').first()
    await page.waitForSelector('[data-sw-recapture-status="capturing"]', { timeout: 10000 })
    assert.match(await status.textContent(), /Recapturing \d+ of \d+/)
    await page.locator('[data-sw-recapture-badge="capturing"]').first().waitFor()
    await shot(page, 'recapture-demo-1440')
    await page.click('[data-sw-recapture-cancel]')
    await page.waitForSelector('[data-sw-recapture-status="cancelled"]')
    assert.deepEqual(outside, [])
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

test('a compare link with a camera keeps that camera once the changed pages arrive', async () => {
  const { context, page, errors } = await open()
  try {
    // "Changed pages only" waits for the comparison: its arrival reshapes the board, which used to refit it and drop
    // the camera the link asked for.
    await openBoard(page, `${base}?${COMPARE}&changed=1&v=-200,-100,1.300`)
    await page.waitForSelector('[data-sw-compare-bar]')
    await page.waitForTimeout(1500)
    assert.match(await cameraAt(page), /scale\(1\.3\)/)
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

test('returning to Comments restores the camera, scroll and keyboard focus', async () => {
  const { context, page, errors } = await open({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' })
  try {
    await openBoard(page, `${base}?v=40,72,0.469`)
    await page.click('[data-sw-panel-toggle]')
    const list = page.locator('[data-sw-comment-list]')
    const row = list.locator('[data-sw-comment]').nth(4)
    await row.scrollIntoViewIfNeeded()
    await row.focus()
    const id = await row.getAttribute('data-sw-comment')
    const scrollTop = await list.evaluate((element) => element.scrollTop)
    const camera = await cameraAt(page)
    await page.keyboard.press('Enter')
    await page.waitForSelector(`[data-sw-thread-sheet="${id}"]`)
    await page.waitForSelector('[data-sw-frame-selected]')
    await page.waitForFunction((previous) => document.querySelector('.react-flow__viewport')?.style.transform !== previous, camera)
    await page.click('[data-sw-dialog-back]')
    await page.waitForFunction((id) => document.activeElement?.getAttribute('data-sw-comment') === id, id)
    assert.equal(await cameraAt(page), camera)
    assert.equal(await list.evaluate((element) => element.scrollTop), scrollTop)
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

test('comparing, desktop 1440: every comment in the rail takes you to its pin, variants included', async () => {
  const { context, page, errors } = await open()
  try {
    await openBoard(page, `${base}?${COMPARE}`)
    await page.waitForSelector('[data-sw-compare-bar]')
    await page.waitForSelector('[data-sw-comment-list]')
    const { rows, dead, moved, notices, on } = await everyRowGoesSomewhere(page, { tap: false })
    // The demo board's open comments, the two on variants among them.
    assert.ok(rows.length >= 20, `the rail has ${rows.length} comments`)
    assert.deepEqual(dead, [])
    assert.equal(moved.length, rows.length, `${moved.length} of ${rows.length} rows moved the board`)
    // The two variant comments are the ones compare mode used to hide, and it
    // does not any more: their variants are laid out beside their pages as
    // single-frame cards, so nothing says it left compare and the compare bar
    // is still up at the end of the walk.
    const left = Object.values(notices).filter((text) => /compare/i.test(text))
    assert.deepEqual(left, [], 'no jump had to leave compare mode')
    assert.equal(await page.locator('[data-sw-compare-bar]').count(), 1, 'still comparing after the whole rail')
    // The two variant comments really landed on their variant's own card,
    // while comparing: that card is the one 0.7.3 had to leave compare to draw.
    const onVariants = Object.entries(on).filter(([, node]) => String(node).startsWith('variant:'))
    assert.equal(onVariants.length, 2, `comments landed on variant cards while comparing: ${JSON.stringify(on)}`)
    await shot(page, 'compare-rail-desktop')
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

test('comparing, phone 390: every comment in the rail takes you to its pin', async () => {
  const { context, page, errors } = await open({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    deviceScaleFactor: 2,
  })
  try {
    await openBoard(page, `${base}?${COMPARE}`)
    await page.waitForSelector('[data-sw-compare-bar]')
    await page.tap('[data-sw-panel-toggle]')
    await page.waitForSelector('[data-sw-comment-list]')
    const started = Date.now()
    const { rows, dead, moved } = await everyRowGoesSomewhere(page, { tap: true })
    const took = Date.now() - started
    assert.ok(rows.length >= 20, `the rail has ${rows.length} comments`)
    // `dead` now also holds every pin the thread sheet covered, and every
    // sheet that left too little board above it to land on.
    assert.deepEqual(dead, [])
    assert.equal(moved.length, rows.length, `${moved.length} of ${rows.length} rows moved the board`)
    // And it is a walk rather than an ordeal: 0.7.3 took about 25 minutes for
    // this, nearly all of it taps timing out on things the sheet covered.
    assert.ok(took < 240000, `walked ${rows.length} comments in ${Math.round(took / 1000)}s`)
    assert.equal(await page.locator('[data-sw-compare-bar]').count(), 1, 'still comparing after the whole rail')
    await shot(page, 'compare-rail-phone')
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

test('appearance: the choice persists across the board and console and applies before the app loads', async () => {
  const { context, page, errors } = await open({ colorScheme: 'light' })
  try {
    await openBoard(page)
    await page.click('[data-sw-profile-menu]')
    await page.click('[data-sw-appearance-mode="dark"]')
    await page.waitForFunction(() => document.documentElement.dataset.mode === 'dark')
    await page.click('[data-sw-theme-option="ocean"]')
    await page.waitForFunction(() => document.documentElement.dataset.theme === 'ocean')
    await shot(page, '6-ocean-dark')
    await page.keyboard.press('Escape')

    // No flash: with the app's scripts held back, the page is already dark.
    await context.route(/\/assets\/.*\.js$/, (route) => route.abort())
    await page.goto(base, { waitUntil: 'domcontentloaded' })
    const early = await page.evaluate(() => ({
      mode: document.documentElement.dataset.mode,
      theme: document.documentElement.dataset.theme,
      background: getComputedStyle(document.body).backgroundColor,
      mounted: Boolean(document.querySelector('[data-sw-board]')),
    }))
    assert.deepEqual({ mode: early.mode, theme: early.theme, mounted: early.mounted }, { mode: 'dark', theme: 'ocean', mounted: false })
    const [r, g, b] = early.background.match(/\d+/g).map(Number)
    assert.ok(r + g + b < 120, `dark before the app loads: ${early.background}`)
    await context.unroute(/\/assets\/.*\.js$/)

    // The console uses the same choice; System follows the browser.
    await page.goto(consoleUrl(''))
    await page.waitForSelector('[data-sw-nav="projects"]')
    assert.deepEqual(await page.evaluate(() => ({ ...document.documentElement.dataset })), { mode: 'dark', theme: 'ocean' })
    await page.click('[data-sw-account-menu]')
    await page.click('[data-sw-appearance-mode="system"]')
    await page.waitForFunction(() => document.documentElement.dataset.mode === 'light')
    await page.emulateMedia({ colorScheme: 'dark' })
    await page.waitForFunction(() => document.documentElement.dataset.mode === 'dark')
    // Errors from the aborted scripts are expected; nothing else.
    assert.deepEqual(
      errors.filter((text) => !/ERR_FAILED|Failed to load resource/.test(text)),
      [],
    )
  } finally {
    await context.close()
  }
})

test('desktop 1440: in the static demo a click at the starting zoom pins a comment to the element, from the element map', async () => {
  const { context, page, errors } = await open()
  try {
    await openBoard(page)
    await page.waitForFunction(() => {
      const images = [...document.querySelectorAll('[data-sw-frame] img')]
      return images.length > 0 && images.every((img) => img.complete && img.naturalWidth > 0)
    })
    // The first desktop page on screen, still a screenshot (not live).
    const frame = await page.evaluate(() => {
      const box = document.querySelector('[data-sw-canvas]').getBoundingClientRect()
      const found = [...document.querySelectorAll('[data-sw-frame$=":desktop"][data-sw-live="off"]')].find((node) => {
        const rect = node.getBoundingClientRect()
        return rect.width > 60 && rect.left >= box.left && rect.top >= box.top && rect.right <= box.right && rect.bottom <= box.bottom
      })
      return found ? `[data-sw-frame="${found.getAttribute('data-sw-frame')}"]` : null
    })
    assert.ok(frame, 'a desktop page is on screen')
    await page.keyboard.press('c')
    await page.waitForSelector('[data-sw-comment-hint="page"][data-sw-comment-hint-mapped="true"]')
    const box = await page.locator(frame).boundingBox()
    const point = { x: box.x + box.width / 2, y: box.y + box.height * 0.12 }
    await page.mouse.move(point.x - 20, point.y - 20)
    await page.mouse.move(point.x, point.y, { steps: 4 })
    await page.waitForSelector(`${frame}[data-sw-shot-anchors="map"]`)
    await page.mouse.move(point.x + 1, point.y)
    await page.waitForSelector(`${frame} [data-sw-hover-outline]`)
    await shot(page, 'pin-at-zoom-hover')
    await page.mouse.click(point.x, point.y)
    await page.waitForSelector('[data-sw-composer-popover] [data-sw-comment-input]')
    await page.waitForSelector(`${frame} [data-sw-picked-outline]`)
    assert.doesNotMatch(await page.textContent('[data-sw-comment-hint-target]'), /a spot on/)
    await page.keyboard.type('Pinned in the demo')
    await page.keyboard.press('Enter')
    await page.waitForSelector('[data-sw-composer]', { state: 'detached' })
    await page.waitForSelector('[data-sw-thread-popover] [data-sw-thread-anchor]')
    assert.match(await page.textContent('[data-sw-thread-popover] [data-sw-thread-anchor]'), /Pinned to/)
    await page.waitForTimeout(400)
    await shot(page, 'pin-at-zoom-posted')
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

test('member names and actions fit beside the tablet sidebar', async () => {
  const { context, page } = await open({ viewport: { width: 768, height: 1024 } })
  try {
    await page.goto(consoleUrl('/members'))
    await page.waitForSelector('[data-sw-member]')
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
    assert.ok(await page.locator('[data-sw-member-activity]').first().isVisible())
    await page.setViewportSize({ width: 1440, height: 900 })
    assert.ok(await page.locator('[data-sw-member-activity]').first().isHidden())
  } finally {
    await context.close()
  }
})

test('phone 390: the board and console fit, the profile menu opens', async () => {
  const { context, page, errors } = await open({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
  const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)
  try {
    await openBoard(page)
    assert.ok(await fits(), 'the board fits')
    await page.tap('[data-sw-profile-menu]')
    await page.waitForSelector('[data-sw-profile-content]')
    const box = await page.locator('[data-sw-profile-content]').boundingBox()
    assert.ok(box.x >= 0 && box.x + box.width <= 390, `menu inside the screen: ${JSON.stringify(box)}`)
    await shot(page, '7-phone-menu')
    await page.keyboard.press('Escape')

    await page.goto(consoleUrl('/members'))
    await page.waitForSelector('[data-sw-members]')
    assert.ok(await fits(), 'the members page fits')
    await page.goto(`${base}console.html#/signin`)
    await page.waitForSelector('[data-sw-demo-signin-button]')
    await page.tap('[data-sw-demo-signin-button]')
    await page.waitForSelector('[data-sw-nav="projects"], [data-sw-workspace-card]', { timeout: 20000 })
    await shot(page, '8-phone-console')

    // The console header on a phone: the Demo chip is only a label (no
    // Reset), so the workspace name has its room; Reset is in the menu.
    await page.goto(consoleUrl('/members'))
    await page.waitForSelector('[data-sw-members]')
    assert.equal(await page.locator('[data-sw-demo-banner] [data-sw-demo-reset]').isVisible(), false, 'no Reset on the phone chip')
    assert.ok(await page.locator('[data-sw-demo-view-as]').isVisible(), 'the Demo chip stays')
    const name = page.locator('[data-sw-workspace-switcher] span.truncate')
    assert.ok(await name.evaluate((el) => el.scrollWidth <= el.clientWidth), `the workspace name is not cut: ${await name.textContent()}`)
    await page.tap('[data-sw-account-menu]')
    await page.waitForSelector('[data-sw-demo-reset-item]')
    await shot(page, '9-phone-console-menu')
    await page.tap('[data-sw-demo-reset-item]')
    await page.waitForSelector('[data-sw-demo-reset-confirm]')
    await page.tap('[data-sw-demo-reset-cancel]')
    await page.waitForSelector('[data-sw-demo-reset-confirm]', { state: 'detached' })
    await page.waitForSelector('[data-sw-members]')
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

// An on-screen keyboard laid over the page, the way Safari on iOS opens it
// (it ignores interactive-widget=resizes-content): the window keeps its
// height and only the visual viewport shrinks. Headless Chromium has no
// keyboard, so the visual viewport is told it is `px` shorter, and a grey
// box (which takes no taps) stands in for the keyboard on screenshots.
async function layKeyboard(page, px) {
  await page.evaluate((px) => {
    const viewport = window.visualViewport
    const height = window.innerHeight
    document.querySelector('[data-test-keyboard]')?.remove()
    if (px) {
      Object.defineProperty(viewport, 'height', { configurable: true, get: () => height - px })
      const box = document.createElement('div')
      box.dataset.testKeyboard = 'true'
      box.style.cssText = `position:fixed;left:0;right:0;bottom:0;height:${px}px;background:#888;opacity:.9;z-index:2147483647;pointer-events:none`
      document.body.append(box)
    } else delete viewport.height
    viewport.dispatchEvent(new Event('resize'))
  }, px)
  // The sheet settles and the focused field is brought into view on the next frame.
  await page.waitForTimeout(400)
}

// Whether `selector` is on screen above the keyboard: inside the visible
// height, and the thing drawn at its middle (not covered or scrolled away;
// a disabled button takes no hits, so a hit on what holds it counts).
async function aboveKeyboard(page, selector, visible) {
  return page
    .locator(selector)
    .first()
    .evaluate((element, visible) => {
      const box = element.getBoundingClientRect()
      const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)
      return {
        top: Math.round(box.top),
        bottom: Math.round(box.bottom),
        drawn: Boolean(hit && (element.contains(hit) || hit.contains(element))),
        fits: box.top >= 0 && box.bottom <= visible + 0.5,
      }
    }, visible)
}

// Where a sheet's bottom edge comes to rest, once its spring has finished.
async function sheetBottom(sheet) {
  let last = null
  for (let tries = 0; tries < 40; tries++) {
    const box = await sheet.boundingBox()
    const bottom = box ? Math.round(box.y + box.height) : null
    if (bottom !== null && bottom === last) return bottom
    last = bottom
    await sheet.page().waitForTimeout(100)
  }
  return last
}

test('phone 412: with the keyboard over the page, the thread and Agent sheets stand on it with their buttons in view', async () => {
  const WIDTH = 412
  const HEIGHT = 915
  const KEYBOARD = 400
  const VISIBLE = HEIGHT - KEYBOARD
  const CLEARANCE = 32
  const { context, page, errors } = await open({ viewport: { width: WIDTH, height: HEIGHT }, isMobile: true, hasTouch: true })
  // Android can resize the layout instead of overlaying the keyboard.
  async function resizeKeyboard(selector) {
    for (const height of [VISIBLE, HEIGHT]) {
      await page.setViewportSize({ width: WIDTH, height })
      await page.waitForFunction(
        ({ selector, clearance, up }) => innerHeight - document.querySelector(selector).getBoundingClientRect().bottom >= clearance === up,
        { selector, clearance: CLEARANCE, up: height === VISIBLE },
      )
    }
  }
  try {
    await openBoard(page)
    assert.match(await page.locator('meta[name="viewport"]').getAttribute('content'), /interactive-widget=resizes-content/)

    // The thread sheet: the reply composer's whole row (image, Draw, mic, send).
    await page.tap('[data-sw-panel-toggle]')
    await page.locator('[role="dialog"] [data-sw-comment]').first().tap()
    await page.waitForSelector('[data-sw-thread-sheet]')
    const sheet = page.locator('[data-sw-thread-sheet]').locator('xpath=ancestor::*[@role="dialog"][1]')
    assert.equal(await sheetBottom(sheet), HEIGHT, 'no keyboard: the sheet sits on the bottom edge')
    const reply = page.locator('[data-sw-thread-sheet] textarea').first()
    await reply.tap()
    await reply.fill('test')
    await resizeKeyboard('[data-sw-reply-send]')
    await layKeyboard(page, KEYBOARD)
    await shot(page, '10-phone-thread-keyboard')
    assert.equal(await sheetBottom(sheet), VISIBLE, 'the sheet stands on the keyboard')
    const lifted = await sheet.boundingBox()
    assert.ok(lifted.y >= 0, `the sheet's top is on screen: ${lifted.y}`)
    const row = await page
      .locator('[data-sw-thread-sheet] form')
      .last()
      .evaluate((form) => [...form.querySelectorAll('button')].map((button) => button.getBoundingClientRect().bottom))
    assert.ok(row.length && row.every((bottom) => bottom <= VISIBLE - CLEARANCE), `the composer's buttons clear the keyboard: ${row}`)
    await layKeyboard(page, 0)
    assert.equal(await sheetBottom(sheet), HEIGHT, 'keyboard gone: the sheet is back on the bottom edge')
    await page.locator('[data-sw-dialog-back], [role="dialog"] [data-dialog-close]').first().tap()
    await page.waitForSelector('[data-sw-thread-sheet]', { state: 'detached' })
    if (await page.locator('[role="dialog"]').count()) {
      await page.locator('[role="dialog"] [data-dialog-close]').first().tap()
      await page.waitForSelector('[role="dialog"]', { state: 'detached' })
    }

    // The Agent sheet: the main composer with its whole button row.
    await page.tap('[data-sw-toolbar="compact"] [data-sw-chat-toggle]')
    await page.waitForSelector('[data-sw-chat-composer], [data-sw-chat-send]')
    // It reopens the visitor's latest private chat (its answer is rated up): wait for it.
    await page.locator('[data-sw-chat-rate]').first().waitFor()
    // A thumb rates in one tap: no note to type above the keyboard.
    assert.equal(await page.locator('[data-sw-chat-feedback-note], [data-sw-chat-feedback-add-note]').count(), 0)
    const ask = page.locator('[data-sw-chat] form textarea').last()
    await ask.tap()
    await ask.fill('hello')
    await resizeKeyboard('[data-sw-chat-send]')
    await layKeyboard(page, KEYBOARD)
    await shot(page, '12-phone-agent-composer-keyboard')
    for (const part of ['[data-sw-chat-attach]', '[data-sw-chat-mic]', '[data-sw-chat-send]']) {
      const at = await aboveKeyboard(page, part, VISIBLE - CLEARANCE)
      assert.ok(at.fits && at.drawn, `${part} is in view above the keyboard: ${JSON.stringify(at)}`)
    }
    await layKeyboard(page, 0)
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

test('profile photo: browser-local upload, persistence, removal and reset at desktop and phone widths', async () => {
  const png = new PNG({ width: 320, height: 280 })
  for (let at = 0; at < png.data.length; at += 4) png.data.set([72, 121, 200, 255], at)
  const file = { name: 'fictional-profile.png', mimeType: 'image/png', buffer: PNG.sync.write(png) }
  for (const width of [1440, 390]) {
    const { context, page, errors } = await open({ viewport: { width, height: 900 } })
    const sent = []
    page.on('request', (request) => {
      if (['PUT', 'DELETE'].includes(request.method())) sent.push(request.url())
    })
    try {
      await page.goto(`${base}console.html#/account`)
      await page.waitForSelector('[data-sw-profile-photo]')
      const upload = async () => {
        await page.setInputFiles('[data-sw-profile-photo-file]', file)
        await page.waitForSelector('[data-sw-profile-photo-remove]')
        await page.waitForFunction(() => document.querySelector('[data-sw-profile-photo] img')?.naturalWidth === 256)
      }
      await upload()
      assert.match(await page.getAttribute('[data-sw-profile-photo] img', 'src'), /^data:image\/png;base64,/)
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'profile fits viewport')
      await page.reload()
      await page.waitForSelector('[data-sw-profile-photo-remove]')
      await page.waitForFunction(() => document.querySelector('[data-sw-profile-photo] img')?.naturalWidth === 256)
      await page.goto(base)
      await page.waitForSelector('[data-sw-profile-menu] [data-sw-avatar-image]')
      await page.goto(`${base}console.html#/account`)
      await page.waitForSelector('[data-sw-profile-photo-remove]')
      await page.click('[data-sw-profile-photo-remove]')
      await page.waitForSelector('[data-sw-profile-photo-remove]', { state: 'detached' })
      assert.equal(await page.locator('[data-sw-profile-photo] img').count(), 0)
      await page.reload()
      await page.waitForSelector('[data-sw-profile-photo]')
      assert.equal(await page.locator('[data-sw-profile-photo] img').count(), 0)
      await upload()
      await Promise.all([page.waitForEvent('load'), resetDemo(page)])
      await page.waitForSelector('[data-sw-demo-banner="owner"]')
      assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('shapewall.demo.state.v1'))?.avatars ?? {}), {})
      assert.equal(await page.locator('[data-sw-avatar-image]').count(), 0)
      assert.deepEqual(sent, [], 'avatar mutations never leave the browser')
      assert.deepEqual(errors, [])
    } finally {
      await context.close()
    }
  }
})

test('dictation: a reply takes speech on the demo board under the site policy; snapshots never get the microphone', async () => {
  const { context, page, errors } = await open()
  await context.addInitScript(fakeSpeechRecognition)
  try {
    const shell = await page.goto(base)
    assert.equal(shell.headers()['permissions-policy'], 'camera=(), microphone=(self), geolocation=()')
    await page.waitForSelector('[data-sw-node="home"]', { timeout: 20000 })
    await page.waitForSelector('[data-sw-demo-banner]')
    assert.equal(await page.evaluate(() => document.featurePolicy.allowsFeature('microphone')), true)
    // A captured page in its frame: its own header denies the microphone.
    const live = await page.request.get(new URL('data/boards/demo/captures/home.desktop.html', base).href)
    assert.equal(live.status(), 200)
    assert.match(live.headers()['permissions-policy'], /microphone=\(\)/)
    const thread = await openFirstThread(page)
    // The microphone is in the reply field's corner; one press listens.
    const mic = `${thread} [data-sw-reply-form] [data-sw-dictate]`
    await page.click(mic)
    await page.waitForSelector(`${mic}[aria-pressed="true"]`)
    await page.evaluate(() => window.__speech.say('looks great on the demo', true))
    await page.waitForFunction((sel) => document.querySelector(sel)?.value === 'Looks great on the demo', `${thread} [data-sw-reply-input]`)
    await shot(page, 'dictation-reply')
    await page.keyboard.press('Escape')
    await page.waitForFunction(() => window.__speech.open() === 0)
    assert.equal(await page.locator(thread).count(), 1, 'Esc stopped dictation, not the thread')
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})
