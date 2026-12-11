import assert from 'node:assert/strict'
import { test } from 'node:test'
import { chromium } from 'playwright'
import { createServer } from '../../scripts/serve.mjs'

test('journey and feature previews work on desktop and phone, including direct links and Back', async (t) => {
  const server = createServer()
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => new Promise((resolve) => server.close(resolve)))
  const origin = `http://127.0.0.1:${server.address().port}`
  const browser = await chromium.launch()
  t.after(() => browser.close())
  for (const width of [1360, 390]) {
    const page = await browser.newPage({ viewport: { width, height: 900 }, reducedMotion: 'reduce' })
    page.setDefaultTimeout(5000)
    await page.goto(origin)
    const journey = page.locator('section[aria-labelledby="journeys"]')
    await journey.getByRole('button', { name: /3 Sign in/ }).click()
    const login = journey.locator('picture img')
    await login.scrollIntoViewIfNeeded()
    await login.evaluate((img) => img.decode())
    const src = await login.evaluate((img) => img.currentSrc)
    assert.match(src, width < 640 ? /page-login-phone/ : /page-login(?!-phone)/)
    await journey.getByRole('button', { name: 'Next step' }).click()
    assert.equal(await journey.getByRole('button', { name: 'Next step' }).isDisabled(), true)
    await page.keyboard.press('Escape')
    await journey.getByRole('button', { name: 'Signed in', exact: true }).click()
    await journey.getByRole('button', { name: /2 Pricing/ }).click()
    await journey.getByRole('button', { name: 'Next step' }).click()
    await journey.getByRole('dialog').getByText('Dashboard').waitFor()
    await journey.getByRole('button', { name: 'Previous step' }).click()
    await journey.getByRole('dialog').getByText('Pricing').waitFor()
    await journey.getByRole('button', { name: 'Close preview' }).click()
    await page.goto(origin + '/features#compare')
    const selected = (id) => page.locator(`[data-preview="${id}"]`).waitFor({ state: 'visible' })
    await selected('compare')
    assert.equal(await page.locator('[data-preview]:visible').count(), 5)
    await page.locator('#review a[href$="#variants"]').click()
    await selected('variants')
    await page.goBack()
    await selected('compare')
    assert.equal(await page.locator('[data-preview]').count(), 17)
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width)
    await page.close()
  }
})
