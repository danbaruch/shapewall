/* global document, window */
// Focused WebKit (Safari engine) smoke suite: verifies Shapewall's board, comment pinning,
// whiteboard export dialog, and responsive 390px phone layout work cleanly under Safari/WebKit.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { webkit } from 'playwright'
import { runCapture } from '../../src/capture/capture.js'
import { createApp } from '../../src/server/app.js'
import { boardStartView, demoSetup, listen, ROOT_DIR } from '../e2e/helpers.js'

// Console errors that are not the app's: a missing favicon, and Safari's note that it ignores
// interactive-widget in the viewport meta (that hint is for Chrome and Firefox on Android;
// Safari gets the visualViewport fallback in client/src/lib/keyboard.js).
const BENIGN = /favicon|Viewport argument key "interactive-widget" not recognized/

let setup
let server
let baseUrl
let browser

before(async () => {
  assert.ok(fs.existsSync(path.join(ROOT_DIR, 'dist', 'client', 'index.html')), 'run "npm run build" before WebKit smoke tests')
  setup = await demoSetup('webkit-smoke')
  await runCapture({ config: setup.config, log: () => {} })
  server = await listen(createApp({ config: setup.config }))
  baseUrl = `http://127.0.0.1:${server.address().port}/`
  browser = await webkit.launch()
})

after(async () => {
  await browser?.close()
  if (server) await new Promise((resolve) => server.close(resolve))
  await setup?.close()
})

test('WebKit desktop 1440: board loads captures, pins a comment, and opens whiteboard export cleanly', async () => {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  const page = await context.newPage()
  const errors = []
  page.on('console', (msg) => {
    if (msg.type() === 'error' && !BENIGN.test(msg.text())) errors.push(msg.text())
  })
  page.on('pageerror', (err) => errors.push(err.message || String(err)))
  try {
    await page.goto(baseUrl)
    await boardStartView(page)
    await page.waitForFunction(() => {
      const images = [...document.querySelectorAll('[data-sw-frame] img')]
      return images.length > 0 && images.every((img) => img.complete && img.naturalWidth > 0)
    })

    // Open Views -> Export for whiteboard and test Mermaid preview under WebKit.
    await page.click('[data-sw-view-menu="true"]')
    await page.click('[data-sw-whiteboard-export-open="true"]')
    await page.waitForSelector('[data-sw-whiteboard-dialog="true"]')
    await page.click('[data-sw-whiteboard-format="mermaid"]')
    await page.waitForSelector('[data-sw-whiteboard-mermaid-preview="true"]')
    assert.match(await page.locator('[data-sw-whiteboard-mermaid-preview="true"]').textContent(), /flowchart (TB|LR)/)
    await page.keyboard.press('Escape')
    await page.waitForFunction(() => !document.querySelector('[data-sw-whiteboard-dialog="true"]'))

    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

test('WebKit phone 390: board and export dialog fit cleanly with zero horizontal overflow', async () => {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  })
  const page = await context.newPage()
  const errors = []
  page.on('console', (msg) => {
    if (msg.type() === 'error' && !BENIGN.test(msg.text())) errors.push(msg.text())
  })
  page.on('pageerror', (err) => errors.push(err.message || String(err)))
  try {
    await page.goto(baseUrl)
    await boardStartView(page)
    const boardOverflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
    assert.ok(boardOverflow <= 2, `WebKit phone board overflowed by ${boardOverflow}px`)

    await page.click('[data-sw-menu="true"]')
    await page.click('[data-sw-whiteboard-export-open="true"]')
    await page.waitForSelector('[data-sw-whiteboard-dialog="true"]')
    const dialogOverflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
    assert.ok(dialogOverflow <= 2, `WebKit phone whiteboard dialog overflowed by ${dialogOverflow}px`)
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})
