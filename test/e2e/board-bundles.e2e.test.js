// End to end in Chromium: portable board bundles (.shapewall.zip) across two
// independent hosted Shapewall servers (desktop 1440px and phone 390px).
// - Alice exports a board from the Board Views menu (comments OFF by default, live HTML ON)
// - Bob imports Alice's .shapewall.zip from his Console Projects page into a new project
//   (instant client-side preview, XHR upload progress, Done -> Open board)
// - Bob sees all the exact same views with real loaded images and zero console errors
// - Bob imports the same bundle again into the same project to verify collision UX (Keep both vs Replace existing)
// - Phone 390px layout verified for both Export (Board More menu) and Import (Console Projects page).
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { chromium } from 'playwright'
import { main } from '../../src/cli.js'
import { loadConfig } from '../../src/config.js'
import { createProject, createToken, signUp as apiSignUp, startHostedServer, writeLocalCaptures } from '../hosted-helpers.js'
import { tempDir } from '../helpers.js'
import { ROOT_DIR } from './helpers.js'

let serverA
let serverB
let browser
let aliceApi
let bobApi
let projectA
let downloadedBundlePath

async function openSignedInContext(hosted, apiUser, { width = 1440, height = 900, phone = false } = {}) {
  const context = await browser.newContext({
    viewport: { width, height },
    acceptDownloads: true,
    ...(phone ? { isMobile: true, hasTouch: true } : {}),
  })
  const url = new URL(hosted.origin)
  const cookies = [...apiUser.browser.jar].map(([name, value]) => ({
    name,
    value,
    domain: url.hostname,
    path: '/',
    httpOnly: true,
  }))
  await context.addCookies(cookies)
  const page = await context.newPage()
  const errors = []
  page.on('console', (msg) => {
    if (msg.type() === 'error' && !/favicon/.test(msg.text())) errors.push(msg.text())
  })
  page.on('pageerror', (err) => errors.push(err.message || String(err)))
  return { context, page, errors }
}

before(async () => {
  const clientDir = path.join(ROOT_DIR, 'dist', 'client')
  const consoleDir = path.join(ROOT_DIR, 'dist', 'console')
  assert.ok(fs.existsSync(path.join(clientDir, 'index.html')), 'run "npm run build" before E2E tests')
  assert.ok(fs.existsSync(path.join(consoleDir, 'console.html')), 'run "npm run build" before E2E tests')

  serverA = await startHostedServer('e2e-bundle-a', { clientDir, consoleDir })
  serverB = await startHostedServer('e2e-bundle-b', { clientDir, consoleDir })

  aliceApi = await apiSignUp(serverA, { handle: 'alice', displayName: 'Alice Sender' })
  bobApi = await apiSignUp(serverB, { handle: 'bob', displayName: 'Bob Receiver' })

  projectA = await createProject(aliceApi, aliceApi.workspaceId, 'Lumen Web')
  const pushToken = await createToken(aliceApi, aliceApi.workspaceId, projectA.id, ['read', 'reply', 'status', 'resolve', 'push'])

  const srcDir = tempDir('e2e-bundle-src')
  const configFile = path.join(srcDir, 'shapewall.config.json')
  fs.writeFileSync(
    configFile,
    JSON.stringify({
      title: 'Lumen Web',
      boards: [
        {
          id: 'lumen-main',
          title: 'Lumen Main',
          baseUrl: 'http://127.0.0.1:9',
          groups: ['Marketing', 'App'],
          pages: [
            { id: 'home', path: '/', title: 'Home', group: 'Marketing' },
            { id: 'pricing', path: '/pricing', title: 'Pricing', group: 'Marketing' },
            { id: 'workspace', path: '/app', title: 'Workspace', group: 'App', viewports: ['desktop'] },
          ],
          journeys: [{ id: 'signup', name: 'Sign up', steps: ['home', 'pricing', 'workspace'] }],
        },
      ],
    }),
  )
  const cfg = loadConfig(configFile)
  writeLocalCaptures(cfg, 'lumen-main', {
    html: '<!DOCTYPE html><html><body><h1>Lumen Live</h1></body></html>',
  })

  const savedToken = process.env.SHAPEWALL_TOKEN
  process.env.SHAPEWALL_TOKEN = pushToken
  try {
    const code = await main(['push', '--remote', serverA.origin, '--config', configFile], { out: () => {}, err: () => {} })
    assert.equal(code, 0, 'seed push failed')
  } finally {
    if (savedToken === undefined) delete process.env.SHAPEWALL_TOKEN
    else process.env.SHAPEWALL_TOKEN = savedToken
  }

  // Seed one comment so we can assert comments are OFF by default on export.
  const seeded = await aliceApi.browser.post(`/w/${aliceApi.workspaceId}/p/${projectA.id}/api/boards/lumen-main/comments`, {
    pageId: 'home',
    viewport: 'desktop',
    x: 30,
    y: 30,
    body: 'Private team note',
  })
  assert.equal(seeded.status, 201)

  browser = await chromium.launch()
})

after(async () => {
  await browser?.close()
  await serverB?.close()
  await serverA?.close()
})

test('desktop 1440: Alice exports .shapewall.zip from Board Views menu; Bob imports it on Server B and opens the exact views', async () => {
  const alice = await openSignedInContext(serverA, aliceApi)
  const bob = await openSignedInContext(serverB, bobApi)
  try {
    // 1. Alice opens her board and exports a .shapewall.zip bundle.
    await alice.page.goto(`${serverA.origin}/w/${aliceApi.workspaceId}/p/${projectA.id}/`)
    await alice.page.waitForSelector('[data-sw-view-menu="true"]')
    await alice.page.click('[data-sw-view-menu="true"]')
    await alice.page.click('[data-sw-bundle-export-open="true"]')
    await alice.page.waitForSelector('[data-sw-bundle-export-dialog="true"]')

    // Live summary loaded, HTML ON by default, Comments OFF by default.
    await alice.page.waitForSelector('[data-sw-bundle-export-summary="true"]')
    const summaryText = await alice.page.textContent('[data-sw-bundle-export-summary="true"]')
    assert.match(summaryText, /3 pages/)
    assert.match(summaryText, /5 shots/)
    assert.equal(await alice.page.isChecked('[data-sw-bundle-include-html="true"]'), true)
    assert.equal(await alice.page.isChecked('[data-sw-bundle-include-comments="true"]'), false)

    const [download] = await Promise.all([alice.page.waitForEvent('download'), alice.page.click('[data-sw-bundle-export-submit="true"]')])
    assert.match(download.suggestedFilename(), /\.shapewall\.zip$/)
    downloadedBundlePath = path.join(tempDir('e2e-bundle-dl'), download.suggestedFilename())
    await download.saveAs(downloadedBundlePath)
    await alice.page.waitForSelector('[data-sw-bundle-export-done="true"]')
    assert.deepEqual(alice.errors, [])

    // 2. Bob opens his Console Projects page on Server B and imports Alice's file.
    await bob.page.goto(`${serverB.origin}/w/${bobApi.workspaceId}`)
    await bob.page.waitForSelector('[data-sw-import-bundle]')
    await bob.page.click('[data-sw-import-bundle]')
    await bob.page.waitForSelector('[data-sw-bundle-import-dialog="true"]')

    await bob.page.setInputFiles('[data-sw-bundle-file-input="true"]', downloadedBundlePath)
    await bob.page.waitForSelector('[data-sw-bundle-preview-title="true"]')
    const previewTitle = await bob.page.textContent('[data-sw-bundle-preview-title="true"]')
    assert.match(previewTitle, /Lumen Main/)
    // Comments were NOT exported, so the opt-in comments checkbox should not appear.
    assert.equal(await bob.page.locator('[data-sw-bundle-import-comments="true"]').count(), 0)

    await bob.page.click('[data-sw-bundle-import-submit="true"]')
    await bob.page.waitForSelector('[data-sw-bundle-import-done="true"]')

    // Click "Open board" and verify every imported page view renders cleanly.
    await Promise.all([bob.page.waitForNavigation(), bob.page.click('[data-sw-bundle-open-board="true"]')])
    await bob.page.waitForSelector('[data-sw-view-menu="true"]')
    await bob.page.waitForFunction(() => document.querySelectorAll('img').length >= 3)
    const loadedImgs = await bob.page.evaluate(
      () => [...document.querySelectorAll('img')].filter((img) => img.complete && img.naturalWidth > 0).length,
    )
    assert.ok(loadedImgs >= 3, `expected at least 3 loaded board images, got ${loadedImgs}`)

    // 3. Re-import the same bundle into the same project via Board Views menu -> verify collision UI ("Keep both" vs "Replace existing").
    await bob.page.click('[data-sw-view-menu="true"]')
    await bob.page.click('[data-sw-bundle-import-open="true"]')
    await bob.page.waitForSelector('[data-sw-bundle-import-dialog="true"]')
    await bob.page.setInputFiles('[data-sw-bundle-file-input="true"]', downloadedBundlePath)
    await bob.page.waitForSelector('[data-sw-bundle-mode-create="true"]')
    await bob.page.waitForSelector('[data-sw-bundle-mode-replace="true"]')
    await bob.page.click('[data-sw-bundle-mode-create="true"]')
    await bob.page.click('[data-sw-bundle-import-submit="true"]')
    await bob.page.waitForSelector('[data-sw-bundle-import-done="true"]')
    const doneText = await bob.page.textContent('[data-sw-bundle-import-done="true"]')
    assert.match(doneText, /Imported 1 board/)
    await bob.page.click('[data-sw-bundle-open-board="true"]')
    await bob.page.waitForFunction(() => window.location.search.includes('board=lumen-main-2'))

    assert.deepEqual(bob.errors, [])
  } finally {
    await alice.context.close()
    await bob.context.close()
  }
})

test('phone 390: Export dialog (Board More menu) and Import dialog (Console) fit cleanly without horizontal overflow', async () => {
  assert.ok(downloadedBundlePath && fs.existsSync(downloadedBundlePath), 'bundle from desktop test must exist')
  const alicePhone = await openSignedInContext(serverA, aliceApi, { width: 390, height: 844, phone: true })
  const bobPhone = await openSignedInContext(serverB, bobApi, { width: 390, height: 844, phone: true })
  try {
    // Export on phone via Board More menu.
    await alicePhone.page.goto(`${serverA.origin}/w/${aliceApi.workspaceId}/p/${projectA.id}/`)
    await alicePhone.page.waitForSelector('[data-sw-menu="true"]')
    await alicePhone.page.click('[data-sw-menu="true"]')
    await alicePhone.page.waitForSelector('[data-sw-bundle-export-open="true"]')
    await alicePhone.page.click('[data-sw-bundle-export-open="true"]')
    await alicePhone.page.waitForSelector('[data-sw-bundle-export-summary="true"]')

    const expOverflow = await alicePhone.page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
    assert.ok(expOverflow <= 2, `export dialog overflowed 390px by ${expOverflow}px`)
    const expBtn = await alicePhone.page.locator('[data-sw-bundle-export-submit="true"]').boundingBox()
    assert.ok(expBtn && expBtn.x + expBtn.width <= 390, 'export submit button fits in 390px')
    assert.deepEqual(alicePhone.errors, [])

    // Import on phone via Console Projects page.
    await bobPhone.page.goto(`${serverB.origin}/w/${bobApi.workspaceId}`)
    await bobPhone.page.waitForSelector('[data-sw-import-bundle]')
    await bobPhone.page.click('[data-sw-import-bundle]')
    await bobPhone.page.waitForSelector('[data-sw-bundle-import-dialog="true"]')
    await bobPhone.page.setInputFiles('[data-sw-bundle-file-input="true"]', downloadedBundlePath)
    await bobPhone.page.waitForSelector('[data-sw-bundle-preview-title="true"]')

    const impOverflow = await bobPhone.page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
    assert.ok(impOverflow <= 2, `import dialog overflowed 390px by ${impOverflow}px`)
    const impBtn = await bobPhone.page.locator('[data-sw-bundle-import-submit="true"]').boundingBox()
    assert.ok(impBtn && impBtn.x + impBtn.width <= 390, 'import submit button fits in 390px')
    assert.deepEqual(bobPhone.errors, [])
  } finally {
    await alicePhone.context.close()
    await bobPhone.context.close()
  }
})
