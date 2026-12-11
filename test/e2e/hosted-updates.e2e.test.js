// End to end, "update available" on a team server (src/hosted/app-update.js):
// a workspace's owners and admins see the dot and the menu row in the Console
// and on a board, and the dialog opens on the Hosted steps (back up first);
// members and viewers see nothing. A fixture registry, never the real npm.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { chromium } from 'playwright'
import { createProject, createToken, invite, signUp, startHostedServer, writeLocalCaptures } from '../hosted-helpers.js'
import { sampleConfig } from '../helpers.js'
import { createRemote, pushDefinition, pushFiles } from '../../src/remote/remote.js'
import { ROOT_DIR } from './helpers.js'

let hosted, registry, browser, owner, ws, project
const people = {}
before(async () => {
  assert.ok(fs.existsSync(path.join(ROOT_DIR, 'dist', 'console', 'console.html')), 'run "npm run build" before the hosted e2e test')
  registry = http.createServer((req, res) => {
    res.setHeader('Content-Type', 'application/json')
    res.end(JSON.stringify({ name: 'shapewall', version: '99.0.0' }))
  })
  await new Promise((resolve) => registry.listen(0, '127.0.0.1', resolve))
  hosted = await startHostedServer('hosted-updates-e2e', {
    clientDir: path.join(ROOT_DIR, 'dist', 'client'),
    updateEnv: { SHAPEWALL_UPDATE_REGISTRY_URL: `http://127.0.0.1:${registry.address().port}/shapewall/latest` },
  })
  owner = await signUp(hosted, { handle: 'olga', displayName: 'Olga Owner' })
  ws = owner.workspaceId
  project = await createProject(owner, ws, 'Site')
  // A board to open: a sample pushed like `shapewall push`.
  const config = sampleConfig('hosted-updates-e2e')
  writeLocalCaptures(config, 'sample')
  const remote = createRemote({ origin: hosted.origin, token: await createToken(owner, ws, project.id) })
  const board = config.boards[0]
  const started = await remote.startPush(pushDefinition(config, board))
  for (const [area, file, full] of pushFiles(config, board)) await remote.pushFile(started.id, area, file, fs.readFileSync(full))
  const manifest = JSON.parse(fs.readFileSync(path.join(config.outputDir, 'sample', 'captures', 'manifest.json'), 'utf8'))
  await remote.commitPush(started.id, { manifest, variants: [] })
  for (const role of ['admin', 'member', 'viewer'])
    people[role] = await signUp(hosted, {
      handle: `${role}1`,
      displayName: `${role[0].toUpperCase()}${role.slice(1)} One`,
      invite: await invite(owner, ws, role),
    })
  people.owner = owner
  // The owner's first read starts the server's check; wait for its answer.
  for (let i = 0; i < 100; i++) {
    if ((await owner.browser.get('/api/app-update')).json.release?.state !== 'checking') break
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
  browser = await chromium.launch()
})
after(async () => {
  await browser?.close()
  await hosted?.close()
  await new Promise((resolve) => registry?.close(resolve))
})

async function visit(user, { width = 1440, height = 900, scheme = 'light' } = {}) {
  const context = await browser.newContext({ viewport: { width, height }, colorScheme: scheme })
  await context.addCookies([...user.browser.jar].map(([name, value]) => ({ name, value, url: hosted.origin })))
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  return { context, page, errors }
}
const shots = process.env.SHAPEWALL_SHOTS
const shot = async (page, name) => {
  if (!shots) return
  fs.mkdirSync(shots, { recursive: true })
  await page.screenshot({ path: path.join(shots, name) })
}
const places = () => [
  { name: 'console', url: `${hosted.origin}/w/${ws}`, ready: '[data-sw-workspace-switcher]' },
  { name: 'board', url: `${hosted.origin}/w/${ws}/p/${project.id}/`, ready: '[data-sw-profile-menu]:visible' },
]

for (const role of ['owner', 'admin']) {
  for (const width of [1440, 390]) {
    test(`a workspace ${role} sees the update in the Console and on a board at ${width}px`, async () => {
      for (const place of places()) {
        for (const scheme of role === 'owner' ? ['light', 'dark'] : ['light']) {
          const { context, page, errors } = await visit(people[role], { width, height: width < 1024 ? 844 : 900, scheme })
          try {
            await page.goto(place.url)
            await page.locator(place.ready).first().waitFor()
            const trigger = page.locator('[data-sw-profile-menu]:visible')
            await trigger.locator('[data-sw-update-dot]').waitFor()
            assert.match(await trigger.getAttribute('aria-label'), /update available/)
            await trigger.click()
            const row = page.locator('[data-sw-update-row]')
            assert.match(await row.textContent(), /Update available: 99\.0\.0/)
            if (width < 1024) assert.ok((await row.evaluate((element) => element.offsetHeight)) >= 43.99, 'a full touch target')
            await page.waitForTimeout(250)
            await shot(page, `hosted-${role}-${place.name}-${width < 1024 ? 'phone' : 'desktop'}-${scheme}-menu.png`)
            await row.click()
            const dialog = page.locator('[data-sw-app-updates]')
            await dialog.locator('[data-sw-update-steps="hosted"]').waitFor()
            await dialog.locator('[data-sw-update-command^="npx shapewall hosted backup --to"]').waitFor()
            await dialog.locator('[data-sw-update-command="npm install shapewall@latest"]').waitFor()
            assert.equal(await page.locator('[data-sw-app-update], [data-sw-app-check]').count(), 0, 'no install button')
            assert.match(await dialog.locator('[data-sw-update-jump]').innerText(), /→\s*99\.0\.0/)
            assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
            const box = await page.locator('[role="dialog"]').boundingBox()
            assert.ok(box.x >= 0 && box.x + box.width <= width, 'the dialog fits the screen')
            await page.waitForTimeout(300)
            await shot(page, `hosted-${role}-${place.name}-${width < 1024 ? 'phone' : 'desktop'}-${scheme}-dialog.png`)
            assert.deepEqual(errors, [])
          } finally {
            await context.close()
          }
        }
      }
    })
  }
}

test('members and viewers see no update signal in the Console or on a board', async () => {
  for (const role of ['member', 'viewer']) {
    for (const place of places()) {
      const { context, page, errors } = await visit(people[role], { width: 390, height: 844 })
      const asked = []
      page.on('request', (request) => {
        if (request.url().includes('/app-update')) asked.push(request.url())
      })
      try {
        await page.goto(place.url)
        await page.locator(place.ready).first().waitFor()
        await page.waitForLoadState('networkidle')
        assert.equal(await page.locator('[data-sw-update-dot]').count(), 0, `${role} ${place.name}`)
        assert.ok(!(await page.locator('[data-sw-profile-menu]:visible').getAttribute('aria-label')).includes('update'))
        await page.locator('[data-sw-profile-menu]:visible').click()
        await page.locator('[data-sw-profile-content]').waitFor()
        assert.equal(await page.locator('[data-sw-update-row]').count(), 0, `${role} ${place.name}`)
        assert.deepEqual(asked, [], `${role} ${place.name}: the page does not even ask`)
        assert.deepEqual(errors, [])
      } finally {
        await context.close()
      }
    }
  }
})
