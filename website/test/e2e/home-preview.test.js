import assert from 'node:assert/strict'
import { test } from 'node:test'
import { chromium } from 'playwright'
import { createServer } from '../../scripts/serve.mjs'

test('home preview switches screenshots without moving the board or starting the tour', async (t) => {
  const server = createServer()
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => new Promise((resolve) => server.close(resolve)))
  const browser = await chromium.launch()
  t.after(() => browser.close())
  for (const width of [1440, 390, 320]) {
    const page = await browser.newPage({
      reducedMotion: 'reduce',
      viewport: { width, height: 900 },
      colorScheme: width === 390 ? 'dark' : 'light',
    })
    await page.goto(`http://127.0.0.1:${server.address().port}/`)
    await page.evaluate(() => document.fonts.ready)
    const group = page.getByRole('group', { name: 'Product screenshots' })
    const shot = page.locator('.hero-rise img')
    const top = await shot.evaluate((img) => img.getBoundingClientRect().top + scrollY)
    for (const [label, asset] of [
      ['Pin a task', 'live-comment'],
      ['Compare', 'compare-comment'],
      ['Whole app', 'board-overview'],
    ]) {
      const button = group.getByRole('button', { name: label })
      await button.click()
      await group.locator('[aria-pressed=true]', { hasText: label }).waitFor({ timeout: 3000 })
      await shot.evaluate((img) => img.decode())
      assert.ok((await shot.getAttribute('src')).includes(asset))
      assert.equal(await shot.evaluate((img) => img.getBoundingClientRect().top + scrollY), top)
      assert.equal(await page.locator('.hero-rise video').count(), 0)
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    }
    await page.close()
  }
})
