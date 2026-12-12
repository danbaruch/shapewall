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
    assert.equal(await journey.locator('ol button, ol a, dialog').count(), 0)
    assert.equal(await journey.getByRole('listitem').count(), 4)
    const login = journey.locator('ol img').nth(2)
    await login.scrollIntoViewIfNeeded()
    await login.evaluate((img) => img.decode())
    assert.match(await login.getAttribute('src'), /page-login/)
    await journey.getByRole('button', { name: 'Signed in', exact: true }).click()
    await journey.getByText('Signed-in visitors go straight from Pricing to Dashboard.').waitFor()
    assert.equal(await journey.getByRole('listitem').count(), 3)
    await journey.getByRole('button', { name: 'Signed out' }).click()
    await journey.getByText('Signed-out visitors sign in after choosing a plan.').waitFor()
    assert.equal(await journey.getByRole('listitem').count(), 4)
    await page.goto(origin + '/features#compare')
    const selected = (id) => page.locator(`[data-preview="${id}"]`).waitFor({ state: 'visible' })
    await selected('compare')
    assert.equal(await page.locator('[data-preview]:visible').count(), 5)
    await page.locator('#review a[href="/features#variants"]').click()
    await selected('variants')
    await page.goBack()
    await selected('compare')
    assert.equal(await page.locator('[data-preview]').count(), 17)
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width)
    assert.equal(await page.locator('[data-preview] details').count(), 0)
    assert.equal(await page.locator('[data-preview]:has(ul)').count(), 17)
    await page.locator('section a[href="/features#agent"]').click()
    await page.getByRole('link', { name: 'See what the agent receives' }).click()
    await page.getByRole('tablist', { name: 'Agent interfaces' }).waitFor()
    await page.close()
  }
})
