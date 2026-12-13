import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import express from 'express'
import { chromium } from 'playwright'
import { createApp, stopChildren } from '../../src/server/app.js'
import { exportStatic } from '../../src/export.js'
import { demoSetup, listen } from './helpers.js'

let setup, app, server, browser, url
const token = 'fixture-update-owner'
before(async () => {
  setup = await demoSetup('app-updates-ui')
  app = createApp({ config: setup.config, settingsToken: token, chat: false, env: { ...process.env } })
  server = await listen(app)
  url = `http://127.0.0.1:${server.address().port}/`
  browser = await chromium.launch()
})
after(async () => {
  await browser?.close()
  if (app) stopChildren(app)
  if (server) await new Promise((resolve) => server.close(resolve))
  await setup?.close()
})

// About and updates lives in the profile menu (no permanent credit strip).
async function openAbout(page) {
  await page.locator('[data-sw-profile-menu]').first().click()
  await page.locator('[data-sw-app-about="menu"]').click()
}

for (const width of [1440, 390, 320]) {
  test(`about dialog, manual update copy, keyboard and layout at ${width}px`, async () => {
    const context = await browser.newContext({ viewport: { width, height: 844 } })
    const page = await context.newPage()
    const errors = []
    const requests = []
    page.on('pageerror', (error) => errors.push(error.message))
    page.on('request', (request) => {
      if (request.url().includes('/api/app-update'))
        requests.push({ method: request.method(), url: request.url(), headers: request.headers() })
    })
    try {
      await page.goto(`${url}#settings-token=${token}`)
      await page.locator('[data-sw-canvas]').waitFor()
      assert.equal(requests.filter((request) => request.method !== 'GET').length, 0)
      assert.equal(await page.locator('[data-sw-app-about]').count(), 0, 'no permanent credit strip')
      const canvas = await page.locator('[data-sw-canvas]').boundingBox()
      const viewport = page.viewportSize()
      assert.ok(canvas.y + canvas.height >= viewport.height - 1, 'the canvas reaches the bottom of the screen')
      await page.locator('[data-sw-profile-menu]').first().click()
      const item = page.locator('[data-sw-app-about="menu"]')
      assert.match(await item.textContent(), /About Shapewall and updates.*v\d+\.\d+\.\d+/)
      if (width < 1024)
        assert.ok((await item.evaluate((element) => element.offsetHeight)) >= 43.99, 'the menu item keeps a full touch target')
      await item.click()
      await page.locator('[data-sw-app-updates]').waitFor()
      assert.match(await page.locator('[data-sw-app-updates]').textContent(), /Created by Dan Baruch/)
      assert.equal(await page.locator('[data-sw-app-update], [data-sw-app-check]').count(), 0)
      assert.ok(requests.every((request) => request.method === 'GET'))
      assert.ok(
        requests.every((request) => !request.url.includes(token)),
        'owner token stays out of URLs',
      )
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
      await page.keyboard.press('Escape')
      await page.locator('[role="dialog"]').waitFor({ state: 'detached' })
      await page.waitForFunction(() => document.activeElement?.hasAttribute('data-sw-profile-menu'))
      assert.deepEqual(errors, [])
    } finally {
      await context.close()
    }
  })
}

test('visitor view explains manual updates without an install button', async () => {
  const context = await browser.newContext()
  const page = await context.newPage()
  try {
    await page.goto(url)
    await openAbout(page)
    await page.getByText('Updates are managed by the person who installed Shapewall.').waitFor()
    assert.equal(await page.locator('[data-sw-app-update], [data-sw-app-check]').count(), 0)
  } finally {
    await context.close()
  }
})

test('static export shows version and credit without making update requests', async () => {
  const out = path.join(setup.dir, 'static-export')
  await exportStatic(setup.config, { out })
  const files = express()
  files.use(express.static(out))
  const fileServer = await listen(files)
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } })
  const page = await context.newPage()
  const requests = []
  page.on('request', (request) => {
    if (request.url().includes('/api/app-update')) requests.push(request.url())
  })
  try {
    await page.goto(`http://127.0.0.1:${fileServer.address().port}/`)
    await openAbout(page)
    await page.getByText(/This is a static export/).waitFor()
    assert.equal(await page.locator('[data-sw-app-update], [data-sw-app-check]').count(), 0)
    assert.equal(await page.locator('[data-sw-update-dot], [data-sw-update-row]').count(), 0, 'no update signal')
    assert.deepEqual(requests, [])
  } finally {
    await context.close()
    await new Promise((resolve) => fileServer.close(resolve))
  }
})

// The background check (src/update/release-check.js) against a local fixture
// registry: never the real npm. Each case is its own server.
const running = JSON.parse(fs.readFileSync(new URL('../../package.json', import.meta.url), 'utf8')).version
async function checkedBoard(registryVersion, extraEnv = {}) {
  const hits = []
  const registry = express()
  registry.get('/shapewall/latest', (req, res) => {
    hits.push(req.headers)
    res.json({ name: 'shapewall', version: registryVersion })
  })
  const registryServer = await listen(registry)
  const env = {
    ...process.env,
    SHAPEWALL_UPDATE_REGISTRY_URL: `http://127.0.0.1:${registryServer.address().port}/shapewall/latest`,
    ...extraEnv,
  }
  const board = createApp({ config: setup.config, settingsToken: token, chat: false, env })
  const boardServer = await listen(board)
  const base = `http://127.0.0.1:${boardServer.address().port}/`
  // The owner's first read starts the day's check; wait for its answer so the page sees it at once.
  for (let i = 0; i < 100; i++) {
    const answer = await (await fetch(`${base}api/app-update`, { headers: { 'X-Shapewall-Settings-Token': token } })).json()
    if (answer.release?.state !== 'checking') break
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
  return {
    base,
    hits,
    async close() {
      stopChildren(board)
      await new Promise((resolve) => boardServer.close(resolve))
      await new Promise((resolve) => registryServer.close(resolve))
    },
  }
}
const noOverflow = (page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)

for (const width of [1440, 390]) {
  test(`a newer version shows the owner a dot, a menu row and how to update at ${width}px`, async () => {
    const board = await checkedBoard('99.0.0')
    const context = await browser.newContext({ viewport: { width, height: 844 } })
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    const outside = []
    page.on('request', (request) => {
      if (!request.url().startsWith(board.base)) outside.push(request.url())
    })
    try {
      await page.goto(`${board.base}#settings-token=${token}`)
      await page.locator('[data-sw-canvas]').waitFor()
      const trigger = page.locator('[data-sw-profile-menu]:visible')
      await trigger.locator('[data-sw-update-dot]').waitFor()
      assert.match(await trigger.getAttribute('aria-label'), /update available/)
      await trigger.click()
      const row = page.locator('[data-sw-update-row]')
      assert.match(await row.textContent(), /Update available: 99\.0\.0/)
      // The first row of the menu.
      assert.notEqual(await page.locator('[data-sw-profile-content] [role="menuitem"]').first().getAttribute('data-sw-update-row'), null)
      if (width < 1024) assert.ok((await row.evaluate((element) => element.offsetHeight)) >= 43.99, 'a full touch target')
      const menu = await page.locator('[data-sw-profile-content]').boundingBox()
      assert.ok(menu.x >= 0 && menu.x + menu.width <= width, 'the menu fits the screen')
      assert.ok(await noOverflow(page))
      await row.click()
      const dialog = page.locator('[data-sw-app-updates]')
      await dialog.locator('[data-sw-update-jump]').waitFor()
      assert.match(
        await dialog.locator('[data-sw-update-jump]').innerText(),
        new RegExp(`${running.replace(/\./g, '\\.')}\\s*→\\s*99\\.0\\.0`),
      )
      assert.equal(await dialog.locator('[data-sw-update-notes]').getAttribute('href'), 'https://github.com/danbaruch/shapewall/releases')
      // No helper: the steps to run by hand, each with a Copy button, and no install button.
      assert.equal(await page.locator('[data-sw-app-update], [data-sw-app-check]').count(), 0)
      await dialog.locator('[data-sw-update-steps]').waitFor()
      await dialog.locator('[data-sw-option="npm"]').click()
      await dialog.locator('[data-sw-update-command="npm install --save-dev shapewall@latest"]').waitFor()
      await dialog.locator('[data-sw-option="git"]').click()
      await dialog.locator('[data-sw-update-command="git checkout v99.0.0"]').waitFor()
      await dialog.locator('[data-sw-option="hosted"]').click()
      const backup = dialog.locator('[data-sw-update-command^="npx shapewall hosted backup"]')
      await backup.waitFor()
      await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: board.base })
      await backup.locator('[data-sw-update-copy]').click()
      await backup.locator('[data-sw-update-copy="ok"]').waitFor()
      assert.match(await page.evaluate(() => navigator.clipboard.readText()), /^npx shapewall hosted backup --to /)
      if (width < 1024)
        for (const button of await dialog.locator('[data-sw-update-copy], [data-sw-option]').all())
          assert.ok((await button.evaluate((element) => element.offsetHeight)) >= 43.99, 'touch targets')
      assert.match(await dialog.locator('[data-sw-update-privacy]').textContent(), /SHAPEWALL_UPDATE_CHECK=off/)
      const box = await page.locator('[role="dialog"]').boundingBox()
      assert.ok(box.x >= 0 && box.x + box.width <= width, 'the dialog fits the screen')
      assert.ok(await noOverflow(page))
      assert.ok(await dialog.evaluate((element) => element.scrollWidth <= element.clientWidth), 'nothing in the dialog runs sideways')
      assert.deepEqual(outside, [], 'the browser only asks its own server')
      assert.equal(board.hits.length, 1, 'the server asked the registry once')
      assert.match(board.hits[0]['user-agent'], /^shapewall\//)
      await page.keyboard.press('Escape')
      await page.locator('[role="dialog"]').waitFor({ state: 'detached' })
      await page.waitForFunction(() => document.activeElement?.hasAttribute('data-sw-profile-menu'))
      assert.deepEqual(errors, [])
    } finally {
      await context.close()
      await board.close()
    }
  })
}

test('no signal when up to date, for a visitor, or with the check off', async () => {
  const cases = [
    { name: 'same version', board: await checkedBoard(running), owner: true, text: /You are up to date/ },
    { name: 'visitor', board: await checkedBoard('99.0.0'), owner: false },
    { name: 'off', board: await checkedBoard('99.0.0', { SHAPEWALL_UPDATE_CHECK: 'off' }), owner: true, text: /Update checks are off/ },
  ]
  try {
    for (const item of cases) {
      const context = await browser.newContext({ viewport: { width: 390, height: 844 } })
      const page = await context.newPage()
      try {
        await page.goto(item.owner ? `${item.board.base}#settings-token=${token}` : item.board.base)
        await page.locator('[data-sw-canvas]').waitFor()
        await page.waitForLoadState('networkidle')
        assert.equal(await page.locator('[data-sw-update-dot]').count(), 0, item.name)
        await openAbout(page)
        await page.locator('[data-sw-app-updates]').waitFor()
        assert.equal(await page.locator('[data-sw-update-row]').count(), 0, item.name)
        assert.equal(await page.locator('[data-sw-update-whats-new], [data-sw-update-steps]').count(), 0, item.name)
        if (item.text) await page.locator('[data-sw-app-updates]').getByText(item.text).waitFor()
        else await page.getByText('Updates are managed by the person who installed Shapewall.').waitFor()
        assert.ok(!(await page.locator('[data-sw-profile-menu]:visible').getAttribute('aria-label')).includes('update'), item.name)
      } finally {
        await context.close()
      }
    }
    assert.equal(cases[2].board.hits.length, 0, 'off asks nothing')
  } finally {
    for (const item of cases) await item.board.close()
  }
})
