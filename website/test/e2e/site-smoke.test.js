// Full-site rendered browser smoke crawl: opens every prerendered route in ROUTES at desktop width
// (and key marketing + docs routes at 390px phone width) to catch runtime crashes, broken images,
// failed same-origin requests, and mobile horizontal overflow.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { createServer } from '../../scripts/serve.mjs'
import { ROUTES } from '../../src/routes.js'

const WEBSITE_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const HAS_LOCAL_MEDIA = fs.existsSync(path.join(WEBSITE_DIR, 'media'))

const PHONE_ROUTES = new Set([
  '/',
  '/features',
  '/open-source',
  '/changelog',
  '/contact',
  '/privacy',
  '/docs',
  '/docs/getting-started',
  '/docs/cli',
  '/docs/hosted',
  '/docs/notifications',
])

test('every prerendered site route renders cleanly on desktop and key routes fit on phone without console or network errors', async (t) => {
  const server = createServer()
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  let browser
  t.after(async () => {
    try {
      await browser?.close()
    } finally {
      await new Promise((resolve) => {
        server.close(resolve)
        server.closeAllConnections()
      })
    }
  })
  const origin = `http://127.0.0.1:${server.address().port}`

  browser = await chromium.launch()

  const failures = []

  // Desktop crawl of all routes in a single reused context for speed.
  const desktopContext = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  const desktopPage = await desktopContext.newPage()

  let consoleErrors = []
  let pageErrors = []
  let badResponses = []
  const attachListeners = (page) => {
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        const text = msg.text()
        const locUrl = msg.location()?.url || ''
        // website/media/ is git-ignored in CI checkouts; ignore 404 console noise for /media/ only when absent locally.
        // Any non-/media/ 4xx/5xx request is still caught deterministically by the response listener below.
        if (!HAS_LOCAL_MEDIA && (/\/media\//.test(text) || /\/media\//.test(locUrl))) return
        consoleErrors.push(text)
      }
    })
    page.on('pageerror', (err) => pageErrors.push(err.message || String(err)))
    page.on('response', (res) => {
      try {
        const url = new URL(res.url())
        if (url.origin !== origin) return
        if (!HAS_LOCAL_MEDIA && url.pathname.startsWith('/media/')) return
        if (res.status() >= 400) badResponses.push(`${res.status()} ${url.pathname}`)
      } catch {
        // ignore
      }
    })
  }
  attachListeners(desktopPage)

  for (const route of ROUTES) {
    consoleErrors = []
    pageErrors = []
    badResponses = []
    if (process.env.CI) console.log('desktop', route.path)
    const res = await desktopPage.goto(`${origin}${route.path}`, { waitUntil: 'networkidle' })
    if (!res || res.status() !== 200) {
      failures.push(`desktop ${route.path}: HTTP ${res ? res.status() : 'none'}`)
      continue
    }
    const check = await desktopPage.evaluate(async (hasMedia) => {
      const h1 = document.querySelector('h1')
      const brokenImgs = []
      for (const img of document.querySelectorAll('img')) {
        const src = img.getAttribute('src') || ''
        if (!hasMedia && src.startsWith('/media/')) continue
        const style = window.getComputedStyle(img)
        if (style.display === 'none' || style.visibility === 'hidden') continue
        if (img.complete && img.naturalWidth > 0) continue
        if (img.loading === 'lazy' && src) {
          try {
            const r = await fetch(img.currentSrc || src, { method: 'HEAD', signal: AbortSignal.timeout(5000) })
            if (r.ok) continue
          } catch {
            // fall through to broken
          }
        }
        brokenImgs.push(src || '(no src)')
      }
      return { hasH1: Boolean(h1 && h1.textContent.trim().length > 0), brokenImgs }
    }, HAS_LOCAL_MEDIA)
    if (!check.hasH1) failures.push(`desktop ${route.path}: missing non-empty <h1>`)
    if (check.brokenImgs.length) failures.push(`desktop ${route.path}: broken images: ${check.brokenImgs.join(', ')}`)
    if (consoleErrors.length) failures.push(`desktop ${route.path}: console errors: ${consoleErrors.join(' | ')}`)
    if (pageErrors.length) failures.push(`desktop ${route.path}: page errors: ${pageErrors.join(' | ')}`)
    if (badResponses.length) failures.push(`desktop ${route.path}: bad responses: ${badResponses.join(', ')}`)
  }

  // Phone crawl (390px) for key marketing and docs routes, verifying zero horizontal overflow.
  const phoneContext = await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  })
  const phonePage = await phoneContext.newPage()
  attachListeners(phonePage)

  for (const routePath of PHONE_ROUTES) {
    consoleErrors = []
    pageErrors = []
    badResponses = []
    if (process.env.CI) console.log('phone', routePath)
    const res = await phonePage.goto(`${origin}${routePath}`, { waitUntil: 'networkidle' })
    if (!res || res.status() !== 200) {
      failures.push(`phone ${routePath}: HTTP ${res ? res.status() : 'none'}`)
      continue
    }
    const overflow = await phonePage.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
    if (overflow > 2) failures.push(`phone ${routePath}: horizontal overflow +${overflow}px`)
    if (consoleErrors.length) failures.push(`phone ${routePath}: console errors: ${consoleErrors.join(' | ')}`)
    if (pageErrors.length) failures.push(`phone ${routePath}: page errors: ${pageErrors.join(' | ')}`)
    if (badResponses.length) failures.push(`phone ${routePath}: bad responses: ${badResponses.join(', ')}`)
  }

  assert.deepEqual(failures, [], `Site smoke failures:\n${failures.join('\n')}`)
})
