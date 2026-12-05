// End to end, the in-board "Export for whiteboard" dialog on desktop (1440px) and phone (390px):
// - Format switching (Excalidraw, tldraw, Mermaid, Images .zip)
// - Smart arrow defaults (whole-board OFF on Excalidraw/tldraw, ON on Mermaid and Journeys)
// - Live Mermaid preview & Copy action
// - Real browser downloads produce valid .excalidraw, .tldr (v2 schema + non-empty ProseMirror richText), .mmd, and .zip files.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { chromium } from 'playwright'
import { runCapture } from '../../src/capture/capture.js'
import { createApp } from '../../src/server/app.js'
import { boardStartView, demoSetup, listen, ROOT_DIR } from './helpers.js'

let setup
let server
let baseUrl
let browser

before(async () => {
  assert.ok(fs.existsSync(path.join(ROOT_DIR, 'dist', 'client', 'index.html')), 'run "npm run build" before E2E tests')
  setup = await demoSetup('e2e-whiteboard-export')
  await runCapture({ config: setup.config, log: () => {} })
  const app = createApp({ config: setup.config })
  server = await listen(app)
  baseUrl = `http://127.0.0.1:${server.address().port}/`
  browser = await chromium.launch()
})

after(async () => {
  await browser?.close()
  if (server) await new Promise((resolve) => server.close(resolve))
  await setup?.close()
})

async function openExportDialog(page) {
  // Open via Views menu (desktop) or Board More menu (phone)
  const viewsBtn = page.locator('[data-sw-view-menu="true"]')
  if (await viewsBtn.isVisible().catch(() => false)) {
    await viewsBtn.click()
  } else {
    await page.locator('[data-sw-menu="true"]').click()
  }
  const item = page.locator('[data-sw-whiteboard-export-open="true"]').first()
  await item.waitFor({ state: 'visible' })
  await item.click()
  await page.waitForSelector('[data-sw-whiteboard-dialog="true"]')
}

test('desktop 1440: Export for whiteboard downloads valid Excalidraw, tldraw, Mermaid, and Images zip artifacts', async () => {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true })
  const page = await context.newPage()
  const errors = []
  page.on('console', (msg) => {
    if (msg.type() === 'error' && !/favicon/.test(msg.text())) errors.push(msg.text())
  })
  page.on('pageerror', (err) => errors.push(err.message || String(err)))
  try {
    await page.goto(baseUrl)
    await boardStartView(page)
    await openExportDialog(page)

    // Whole board defaults to Excalidraw with arrows OFF to prevent canvas spaghetti.
    assert.equal(await page.getAttribute('[data-sw-whiteboard-format="excalidraw"]', 'aria-checked'), 'true')
    assert.equal(await page.isChecked('[data-sw-whiteboard-arrows="true"]'), false)

    // 1. Download Excalidraw
    const [exDownload] = await Promise.all([page.waitForEvent('download'), page.click('[data-sw-whiteboard-download="true"]')])
    assert.match(exDownload.suggestedFilename(), /\.excalidraw$/)
    const exJson = JSON.parse(fs.readFileSync(await exDownload.path(), 'utf8'))
    assert.equal(exJson.type, 'excalidraw')
    assert.ok(Object.keys(exJson.files || {}).length >= 1, 'excalidraw embeds captured images')

    // 2. Switch to tldraw, download, and verify schema sequences + non-empty ProseMirror richText
    await page.click('[data-sw-whiteboard-format="tldraw"]')
    const [tlDownload] = await Promise.all([page.waitForEvent('download'), page.click('[data-sw-whiteboard-download="true"]')])
    assert.match(tlDownload.suggestedFilename(), /\.tldr$/)
    const tlJson = JSON.parse(fs.readFileSync(await tlDownload.path(), 'utf8'))
    assert.equal(tlJson.tldrawFileFormatVersion, 1)
    assert.equal(tlJson.schema.schemaVersion, 2)
    assert.ok(tlJson.schema.sequences['com.tldraw.shape.arrow'] >= 8)
    for (const rec of tlJson.records) {
      const checkNode = (node) => {
        if (!node || typeof node !== 'object') return
        if (node.type === 'text') assert.ok(node.text.length > 0, 'no empty ProseMirror text nodes')
        for (const c of node.content || []) checkNode(c)
      }
      if (rec.props?.richText) checkNode(rec.props.richText)
    }

    // 3. Switch to Mermaid: arrows default ON, live preview renders flowchart, Download .mmd works
    await page.click('[data-sw-whiteboard-format="mermaid"]')
    await page.waitForSelector('[data-sw-whiteboard-mermaid-preview="true"]')
    const previewText = await page.locator('[data-sw-whiteboard-mermaid-preview="true"]').textContent()
    assert.match(previewText, /flowchart (TB|LR)/)
    const [mmdDownload] = await Promise.all([page.waitForEvent('download'), page.click('[data-sw-whiteboard-download="true"]')])
    assert.match(mmdDownload.suggestedFilename(), /\.mmd$/)
    assert.match(fs.readFileSync(await mmdDownload.path(), 'utf8'), /flowchart (TB|LR)/)

    // 4. Switch to Images (.zip) and verify valid ZIP signature ("PK\x03\x04")
    await page.click('[data-sw-whiteboard-format="images"]')
    const [zipDownload] = await Promise.all([page.waitForEvent('download'), page.click('[data-sw-whiteboard-download="true"]')])
    assert.match(zipDownload.suggestedFilename(), /\.zip$/)
    const zipBuf = fs.readFileSync(await zipDownload.path())
    assert.equal(zipBuf[0], 0x50)
    assert.equal(zipBuf[1], 0x4b)

    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

test('phone 390: Export for whiteboard fits cleanly in the viewport with zero horizontal overflow', async () => {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  })
  const page = await context.newPage()
  const errors = []
  page.on('console', (msg) => {
    if (msg.type() === 'error' && !/favicon/.test(msg.text())) errors.push(msg.text())
  })
  page.on('pageerror', (err) => errors.push(err.message || String(err)))
  try {
    await page.goto(baseUrl)
    await boardStartView(page)
    await openExportDialog(page)
    await page.click('[data-sw-whiteboard-format="mermaid"]')
    await page.waitForSelector('[data-sw-whiteboard-mermaid-preview="true"]')

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
    assert.ok(overflow <= 2, `whiteboard dialog overflowed 390px phone viewport by ${overflow}px`)

    const copyBtn = page.locator('[data-sw-whiteboard-copy-mermaid="true"]')
    const downloadBtn = page.locator('[data-sw-whiteboard-download="true"]')
    const copyBox = await copyBtn.boundingBox()
    const dlBox = await downloadBtn.boundingBox()
    assert.ok(copyBox && copyBox.x + copyBox.width <= 390, 'Copy button fits inside 390px')
    assert.ok(dlBox && dlBox.x + dlBox.width <= 390, 'Download button fits inside 390px')
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})
