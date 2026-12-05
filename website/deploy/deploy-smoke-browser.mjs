#!/usr/bin/env node
// Post-deploy headless Chromium smoke check for shapewall.com (and staging).
// Usage:
//   node website/deploy/deploy-smoke-browser.mjs --url https://shapewall.com [--demo 1|0] [--cookie-stdin]
// Reads an optional staging gate cookie ("name=value") on stdin so it never appears in process arguments.
import fs from 'node:fs'
import { chromium } from 'playwright'

function parseArgs(argv) {
  const args = { url: '', demo: '1', cookieStdin: false }
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i]
    if (token === '--url') args.url = argv[++i] || ''
    else if (token === '--demo') args.demo = argv[++i] ?? '1'
    else if (token === '--cookie-stdin') args.cookieStdin = true
    else throw new Error(`Unknown option: ${token}`)
  }
  if (!args.url) throw new Error('--url is required')
  return args
}

function parseCookieHeader(raw, origin) {
  const out = []
  for (const part of String(raw || '').split(';')) {
    const trimmed = part.trim()
    const eq = trimmed.indexOf('=')
    if (eq <= 0) continue
    out.push({
      name: trimmed.slice(0, eq).trim(),
      value: trimmed.slice(eq + 1).trim(),
      url: origin,
    })
  }
  return out
}

const args = parseArgs(process.argv.slice(2))
const base = new URL(args.url)
const origin = base.origin
const rawCookie = args.cookieStdin ? fs.readFileSync(0, 'utf8').trim() : ''
const cookies = rawCookie ? parseCookieHeader(rawCookie, origin) : []

const routes = [
  { path: '/', widths: [1440, 390] },
  { path: '/features', widths: [1440, 390] },
  { path: '/docs/getting-started', widths: [1440, 390] },
  { path: '/changelog', widths: [1440] },
  { path: '/contact', widths: [1440] },
  { path: '/privacy', widths: [1440] },
]
if (args.demo === '1') {
  routes.push({ path: '/demo/', widths: [1440, 390], isDemo: true })
}

const browser = await chromium.launch()
const failures = []

try {
  for (const route of routes) {
    for (const width of route.widths) {
      const context = await browser.newContext({
        viewport: { width, height: width <= 420 ? 844 : 900 },
        isMobile: width <= 420,
        hasTouch: width <= 420,
      })
      if (cookies.length) await context.addCookies(cookies)
      const page = await context.newPage()
      const consoleErrors = []
      const pageErrors = []
      const badResponses = []

      page.on('console', (msg) => {
        if (msg.type() === 'error') consoleErrors.push(msg.text())
      })
      page.on('pageerror', (err) => pageErrors.push(err.message || String(err)))
      page.on('response', (res) => {
        try {
          const url = new URL(res.url())
          if (url.origin === origin && res.status() >= 400) {
            badResponses.push(`${res.status()} ${url.pathname}`)
          }
        } catch {
          // ignore non-HTTP URLs
        }
      })

      const targetUrl = new URL(route.path, origin).href
      try {
        const response = await page.goto(targetUrl, { waitUntil: 'networkidle', timeout: 30_000 })
        if (!response || response.status() !== 200) {
          failures.push(`${route.path} @${width}: HTTP ${response ? response.status() : 'no response'}`)
        }
        if (route.isDemo) {
          await page.waitForSelector('button, [role="toolbar"], canvas, [data-board-canvas], .board-canvas', { timeout: 20_000 })
          // Wait briefly for demo data hydration
          await page.waitForTimeout(800)
          const hasContent = await page.evaluate(() => (document.body.innerText || '').trim().length > 20)
          if (!hasContent) failures.push(`${route.path} @${width}: demo rendered empty body`)
        }
        const metrics = await page.evaluate(async () => {
          const brokenImgs = []
          for (const img of document.querySelectorAll('img')) {
            const style = window.getComputedStyle(img)
            if (style.display === 'none' || style.visibility === 'hidden') continue
            if (img.complete && img.naturalWidth > 0) continue
            const src = img.getAttribute('src') || ''
            if (img.loading === 'lazy' && src) {
              try {
                const r = await fetch(img.currentSrc || src, { method: 'HEAD' })
                if (r.ok) continue
              } catch {
                // fall through
              }
            }
            brokenImgs.push(src || '(no src)')
          }
          const overflow = document.documentElement.scrollWidth - window.innerWidth
          return { brokenImgs, overflow }
        })
        if (metrics.brokenImgs.length) {
          failures.push(`${route.path} @${width}: broken images: ${metrics.brokenImgs.join(', ')}`)
        }
        if (width <= 420 && metrics.overflow > 2) {
          failures.push(`${route.path} @${width}: horizontal overflow +${metrics.overflow}px`)
        }
        if (consoleErrors.length) {
          failures.push(`${route.path} @${width}: console errors: ${consoleErrors.slice(0, 3).join(' | ')}`)
        }
        if (pageErrors.length) {
          failures.push(`${route.path} @${width}: page errors: ${pageErrors.slice(0, 3).join(' | ')}`)
        }
        if (badResponses.length) {
          failures.push(`${route.path} @${width}: failed requests: ${badResponses.slice(0, 5).join(', ')}`)
        }
        console.log(`browser smoke ok   ${route.path} @${width}`)
      } catch (err) {
        failures.push(`${route.path} @${width}: ${err.message || String(err)}`)
      } finally {
        await context.close()
      }
    }
  }
} finally {
  await browser.close()
}

if (failures.length) {
  console.error(`browser smoke FAIL for ${origin}:\n- ${failures.join('\n- ')}`)
  process.exit(1)
}
console.log(`browser smoke passed for ${origin}`)
