import assert from 'node:assert/strict'
import { test } from 'node:test'
import { chromium } from 'playwright'
import { createServer } from '../../scripts/serve.mjs'

test('getting started keeps commands visible, copies exact text and tracks the current section', async (t) => {
  const server = createServer()
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => new Promise((resolve) => server.close(resolve)))
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const origin = `http://127.0.0.1:${server.address().port}`
  for (const width of [1440, 390]) {
    const page = await browser.newPage({ viewport: { width, height: 844 }, permissions: ['clipboard-write', 'clipboard-read'] })
    page.setDefaultTimeout(8000)
    await page.goto(origin + '/docs/getting-started')
    const quickstart = page.locator('.prose-docs .code').first()
    const copy = quickstart.getByRole('button', { name: 'Copy', exact: true })
    await copy.waitFor()
    assert.ok((await copy.boundingBox()).y < 800)
    assert.equal(await page.locator('article details[open]').count(), 0)
    await copy.click()
    await quickstart.getByText('Copied', { exact: true }).waitFor()
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), await quickstart.locator('code').textContent())
    await page.locator('[data-doc-video="docs-quickstart"] .film-play').waitFor()
    await page.getByRole('button', { name: 'Copy agent setup prompt' }).click()
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), await page.locator('[data-agent-setup] code').textContent())
    if (width >= 1280) {
      const install = page.locator('aside a[href="#install"]')
      await install.click()
      await page.locator('aside a[href="#install"][aria-current="location"]').waitFor()
    }
    await page.goto(origin + '/docs')
    await page.locator('[data-doc-video="tour"] .film-play').waitFor()
    await page.getByRole('button', { name: 'Copy agent setup prompt' }).waitFor()
    await page.close()
  }
})
