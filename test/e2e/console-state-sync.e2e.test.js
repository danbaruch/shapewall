// End to end, console state-machine invariants:
// 1. Cross-tab state sync: creating and revoking an API token updates the "API tokens" tab badge count live.
// 2. Overlay Back-button stack: opening a dialog pushes history cleanly and browser Back closes it without
//    stranding the page or emitting console/page errors.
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

async function openBrowser({ storageState } = {}) {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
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
  hosted = await startHostedServer('console-state-sync-e2e')
  browser = await chromium.launch()

  const { context, page, errors } = await openBrowser()
  try {
    const link = new URL(hosted.app.locals.setupLink())
    await page.goto(`${hosted.origin}${link.pathname}${link.hash}`)
    await page.fill('[data-sw-signup-handle]', 'sync-owner')
    await page.fill('[data-sw-signup-name]', 'Sync Owner')
    await page.click('[data-sw-signup-submit]')
    await page.waitForSelector('[data-sw-recovery-codes]')
    await page.click('#saved')
    await page.click('[data-sw-codes-done]')
    await page.waitForURL(/\/w\/ws_/)
    workspaceId = /\/w\/(ws_[a-f0-9]{24})/.exec(page.url())[1]
    const created = await page.evaluate(async (ws) => {
      const res = await fetch(`/api/workspaces/${ws}/projects`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Sync Project' }),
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

test('creating & revoking an API token updates the API tokens tab count live, and browser Back closes dialogs cleanly', async () => {
  const { context, page, errors } = await openBrowser({ storageState: ownerState })
  try {
    await page.goto(`${hosted.origin}/w/${workspaceId}/projects/${projectId}?tab=tokens`)
    await page.waitForSelector('button:has-text("New token")')

    // Open New token dialog, create a token, verify the shown-once secret dialog renders.
    await page.click('button:has-text("New token")')
    await page.waitForSelector('[data-sw-token-name]')
    await page.fill('[data-sw-token-name]', 'CI Sync Token')
    await page.click('[data-sw-token-create]')
    await page.waitForSelector('[data-sw-token-done]')

    // Verify API tokens tab badge incremented to 1 live without reloading.
    const tokensTab = page
      .locator('[data-sw-section-tabs] button:has-text("API tokens"), [data-sw-section-tabs] a:has-text("API tokens")')
      .first()
    await page.waitForFunction(() => {
      const tab = [...document.querySelectorAll('[data-sw-section-tabs] button, [data-sw-section-tabs] a')].find((el) =>
        el.textContent.includes('API tokens'),
      )
      return tab?.querySelector('.tabular')?.textContent?.trim() === '1'
    })

    // Close the secret dialog, then test Browser Back on a second modal open.
    await page.click('[data-sw-token-done]')
    await page.waitForFunction(() => !document.querySelector('[data-sw-token-done]'))

    await page.click('button:has-text("New token")')
    await page.waitForSelector('[data-sw-token-name]')
    await page.goBack()
    await page.waitForFunction(() => !document.querySelector('[data-sw-token-name]'))
    // Must remain on the project page cleanly after Back closes the overlay.
    assert.match(page.url(), new RegExp(`/w/${workspaceId}/projects/${projectId}`))

    // Revoke the token and verify API tokens tab badge drops back (no count badge) live without reload.
    const revokeBtn = page.locator('button:has-text("Revoke")').first()
    await revokeBtn.click()
    const confirmBtn = page.locator('[role="dialog"] button:has-text("Revoke"), [role="alertdialog"] button:has-text("Revoke")').last()
    if (await confirmBtn.isVisible().catch(() => false)) await confirmBtn.click()
    await page.waitForFunction(() => {
      const tab = [...document.querySelectorAll('[data-sw-section-tabs] button, [data-sw-section-tabs] a')].find((el) =>
        el.textContent.includes('API tokens'),
      )
      return tab && !tab.querySelector('.tabular')
    })
    assert.match(await tokensTab.textContent(), /API tokens/)
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})
