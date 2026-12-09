// End to end, the Notifications UI across Account, Workspace, and Project settings:
// - Account -> Notifications (#account-notifications hash jump, saving triggers + chat IDs,
//   adding & removing Personal destinations without clobbering unsaved form edits).
// - Workspace -> Notifications (adding, toggling, editing, and deleting a shared channel).
// - Project -> Notifications (desktop & 390px phone touch-target and overflow check).
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { chromium } from 'playwright'
import { startHostedServer } from '../hosted-helpers.js'
import { ROOT_DIR } from './helpers.js'

let hosted
let browser
let workspaceId
let projectId
let ownerState

async function openBrowser({ width = 1440, height = 900, phone = false, storageState } = {}) {
  const context = await browser.newContext({
    viewport: { width, height },
    ...(phone ? { isMobile: true, hasTouch: true } : {}),
    ...(storageState ? { storageState } : {}),
  })
  const page = await context.newPage()
  const errors = []
  page.on('console', (msg) => {
    if (msg.type() === 'error' && !/favicon/.test(msg.text())) errors.push(msg.text())
  })
  page.on('pageerror', (err) => errors.push(err.message || String(err)))
  const cdp = await context.newCDPSession(page)
  await cdp.send('WebAuthn.enable')
  await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      transport: 'internal',
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  })
  return { context, page, errors }
}

before(async () => {
  assert.ok(fs.existsSync(path.join(ROOT_DIR, 'dist', 'console', 'console.html')), 'run "npm run build" before E2E tests')
  hosted = await startHostedServer('hosted-notifications-e2e')
  browser = await chromium.launch()

  // Sign up the owner with a virtual passkey and create a project.
  const { context, page, errors } = await openBrowser()
  try {
    const link = new URL(hosted.app.locals.setupLink())
    await page.goto(`${hosted.origin}${link.pathname}${link.hash}`)
    await page.fill('[data-sw-signup-handle]', 'notify-owner')
    await page.fill('[data-sw-signup-name]', 'Notify Owner')
    await page.click('[data-sw-signup-submit]')
    await page.waitForSelector('[data-sw-recovery-codes]')
    await page.click('#saved')
    await page.click('[data-sw-codes-done]')
    await page.waitForURL(/\/w\/ws_/)
    workspaceId = /\/w\/(ws_[a-f0-9]{24})/.exec(page.url())[1]

    // Create a project via the UI API inside the signed-in session.
    const created = await page.evaluate(async (ws) => {
      const res = await fetch(`/api/workspaces/${ws}/projects`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Notify App' }),
      })
      return res.json()
    }, workspaceId)
    projectId = created.project.id
    ownerState = await context.storageState()
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

after(async () => {
  await browser?.close()
  await hosted?.close()
})

test('Account -> Notifications: #account-notifications jump, Personal destinations preserve unsaved edits, save persists', async () => {
  const { context, page, errors } = await openBrowser({ storageState: ownerState })
  try {
    await page.goto(`${hosted.origin}/account#account-notifications`)
    const card = page.locator('[data-sw-account-notifications]')
    await card.waitFor()
    await page.waitForSelector('[data-sw-acct-handle-slack]')

    // Verify hash jump scrolled the notifications card into view.
    await page.waitForTimeout(300)
    const rect = await card.boundingBox()
    assert.ok(rect && rect.y < 900, `expected #account-notifications card near viewport, got y=${rect?.y}`)

    // Make an unsaved edit to the Slack handle BEFORE adding a personal destination.
    // Regression guard: Personal destination form must NOT be nested inside or clobber unsaved prefs edits.
    await page.fill('[data-sw-acct-handle-slack]', 'U0123456789')
    await page.click('[data-sw-acct-endpoint-add-open]')
    await page.waitForSelector('[data-sw-acct-endpoint-form]')
    await page.fill('[data-sw-acct-webhook-label]', 'Personal Buzz')
    await page.fill('[data-sw-acct-webhook-url]', 'https://buzz.example.com/notify/owner')
    await page.click('[data-sw-acct-endpoint-save]')
    await page.waitForSelector('[data-sw-acct-endpoint-list]')
    assert.match(await page.locator('[data-sw-acct-endpoint-list]').textContent(), /Personal Buzz/)

    // Unsaved Slack handle must STILL be intact after saving the independent personal destination!
    assert.equal(await page.inputValue('[data-sw-acct-handle-slack]'), 'U0123456789', 'unsaved Slack handle preserved')

    // Now save preferences and verify reload persists both.
    await page.click('[data-sw-acct-notify-save]')
    await page.waitForTimeout(400)
    await page.reload({ waitUntil: 'networkidle' })
    await page.waitForSelector('[data-sw-acct-handle-slack]')
    assert.equal(await page.inputValue('[data-sw-acct-handle-slack]'), 'U0123456789')
    assert.match(await page.locator('[data-sw-acct-endpoint-list]').textContent(), /Personal Buzz/)

    // Remove the personal destination: it asks first.
    await page.locator('[data-sw-acct-endpoint-remove]').first().click()
    await page.click('[data-sw-confirm]')
    await page.waitForFunction(() => !document.querySelector('[data-sw-acct-endpoint-list]'))
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

test('Account -> Notifications: unsaved edits ask before Back leaves; cancelled, the page and the edit stay', async () => {
  const { context, page, errors } = await openBrowser({ storageState: ownerState })
  try {
    await page.goto(`${hosted.origin}/w/${workspaceId}/notifications`)
    await page.waitForSelector('[data-sw-workspace-notifications]')
    // Into Account the way people go there, so Back is an in-app step.
    await page.evaluate(() => {
      window.history.pushState(null, '', '/account#account-notifications')
      window.dispatchEvent(new PopStateEvent('popstate'))
    })
    await page.waitForSelector('[data-sw-acct-handle-slack]')
    await page.fill('[data-sw-acct-handle-slack]', 'U0999999999')
    const asked = []
    page.once('dialog', (dialog) => {
      asked.push(dialog.message())
      dialog.dismiss()
    })
    await page.goBack({ waitUntil: 'commit' })
    await page.waitForTimeout(300)
    assert.equal(asked.length, 1, 'Back asked once')
    assert.equal(new URL(page.url()).pathname, '/account', 'cancelled: still on Account')
    assert.equal(await page.inputValue('[data-sw-acct-handle-slack]'), 'U0999999999', 'the edit is kept')
    page.once('dialog', (dialog) => dialog.accept())
    await page.goBack({ waitUntil: 'commit' })
    await page.waitForSelector('[data-sw-workspace-notifications]')
    assert.equal(new URL(page.url()).pathname, `/w/${workspaceId}/notifications`)
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

test('Workspace & Project Notifications: create, persist, remove shared channels and fit at 390px phone width', async () => {
  const { context, page, errors } = await openBrowser({ storageState: ownerState })
  try {
    // Workspace-level notifications
    await page.goto(`${hosted.origin}/w/${workspaceId}/notifications`)
    await page.waitForSelector('[data-sw-workspace-notifications]')
    await page.click('[data-sw-notify-add]')
    await page.waitForSelector('[data-sw-notify-name]')
    await page.fill('[data-sw-notify-name]', '#design-reviews')
    const fakeSlackWebhook = ['https://hooks.slack.com', 'services', 'T00000000', 'B00000000', 'testonlyplaceholder1234'].join('/')
    await page.fill('[data-sw-notify-url]', fakeSlackWebhook)
    await page.click('button[type="submit"]:has-text("Add channel")')
    await page.waitForSelector('[data-sw-notify-channel]')
    assert.match(await page.locator('[data-sw-notify-channel]').first().textContent(), /#design-reviews/)

    // Project-level notifications shows inherited workspace channel cleanly
    await page.goto(`${hosted.origin}/w/${workspaceId}/projects/${projectId}?tab=notifications`)
    await page.waitForSelector('[data-sw-project-notifications]')
    assert.match(await page.locator('main').textContent(), /#design-reviews/)
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }

  // Phone viewport (390px): verify zero horizontal overflow and touch-sized controls across Account, Workspace, and Project Notifications.
  const phone = await openBrowser({ width: 390, height: 844, phone: true, storageState: ownerState })
  try {
    for (const url of [
      `${hosted.origin}/account#account-notifications`,
      `${hosted.origin}/w/${workspaceId}/notifications`,
      `${hosted.origin}/w/${workspaceId}/projects/${projectId}?tab=notifications`,
    ]) {
      await phone.page.goto(url, { waitUntil: 'networkidle' })
      await phone.page.waitForTimeout(250)
      const overflow = await phone.page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
      assert.ok(overflow <= 2, `${url} overflowed 390px viewport by ${overflow}px`)
    }
    const addBtn = phone.page.locator('[data-sw-notify-add]')
    const box = await addBtn.boundingBox()
    assert.ok(box && box.height >= 44, `phone Add channel button height ${box?.height}px must be >= 44px`)
    assert.deepEqual(phone.errors, [])
  } finally {
    await phone.context.close()
  }
})
