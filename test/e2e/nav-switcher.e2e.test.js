// End to end: the workspace switcher at the top of the sidebar, on the public
// demo export (scripts/demo-export.js over dist/demo-app). The top says where
// you are (the workspace and the project) and opens one menu: the workspace's
// projects, Workspace home, Members, Workspace settings, then your other
// workspaces. The avatar says who you are: Account and security is there, and
// the sidebar has no Workspace, Account or Board rows. Collapsed, the logo
// opens the same menu; on a phone the bar's title does. A guest has no
// switcher. Long names truncate. Light and dark; nothing logs an error.
// Needs "npm run build:demo" first. SHAPEWALL_SHOTS=<dir> keeps screenshots.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { prepareDemo } from './prepare-demo.js'
import fs from 'node:fs'
import path from 'node:path'
import express from 'express'
import { chromium } from 'playwright'
import { SANDBOX_ID, WORKSPACE_ID } from '../../client/src/demo/fixtures.js'
import { ROOT_DIR, listen } from './helpers.js'

const SHOTS = process.env.SHAPEWALL_SHOTS ? path.resolve(process.env.SHAPEWALL_SHOTS) : null
const RAIL = '[data-sw-app-rail]'
const SWITCHER = '[data-sw-workspace-switcher]'
const MENU = '[data-sw-switcher-menu]'
const STATE_KEY = 'shapewall.demo.state.v1'
const LONG = 'A workspace with a very long name for tests'.slice(0, 40)
const LONG_PROJECT = 'A project with a rather long name to trim'.slice(0, 40)

let server
let browser
let base

before(async () => {
  assert.ok(fs.existsSync(path.join(ROOT_DIR, 'dist', 'demo-app', 'console.html')), 'run "npm run build:demo" before the switcher e2e test')
  const out = path.join(ROOT_DIR, 'test', '.output', 'nav-switcher-e2e', 'demo')
  await prepareDemo(out)
  const app = express()
  app.use('/demo', express.static(out))
  server = await listen(app)
  base = `http://127.0.0.1:${server.address().port}/demo/`
  browser = await chromium.launch()
  if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true })
})

after(async () => {
  await browser?.close()
  await new Promise((resolve) => (server ? server.close(resolve) : resolve()))
})

async function open({ colorScheme = 'light', width = 1440, height = 900, sidebar = 'expanded', phone = false } = {}) {
  const context = await browser.newContext({ viewport: { width, height }, colorScheme, isMobile: phone, hasTouch: phone })
  await context.addInitScript((value) => {
    if (window !== window.top) return
    window.localStorage.setItem('shapewall.sidebar', value)
    window.localStorage.setItem('shapewall.tip.board', '1')
  }, sidebar)
  const page = await context.newPage()
  const errors = []
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text())
  })
  page.on('pageerror', (error) => errors.push(error.message))
  return { context, page, errors }
}

async function openBoard(page) {
  await page.goto(base)
  await page.waitForSelector('[data-sw-node="home"]', { timeout: 20000 })
}

async function shot(page, name) {
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `nav-switcher-${name}.png`) })
}

const ids = (page, selector, attr) => page.locator(selector).evaluateAll((els, a) => els.map((el) => el.getAttribute(a)), attr)
const overflow = (page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)

test('board, desktop: the switcher names the workspace and project, lists projects and workspaces, and goes there', async () => {
  const { context, page, errors } = await open()
  try {
    await openBoard(page)
    const trigger = page.locator(`${RAIL} ${SWITCHER}`)
    assert.equal(await trigger.getAttribute('data-sw-workspace-switcher'), 'rail')
    assert.equal((await trigger.locator('[data-sw-switcher-workspace]').textContent()).trim(), 'Lumen')
    assert.equal((await trigger.locator('[data-sw-switcher-title]').textContent()).trim(), 'Lumen Notes')
    assert.equal(await trigger.getAttribute('aria-haspopup'), 'menu')
    // No Board, Workspace or Account rows: the switcher, search and the page tree lead.
    assert.equal(await page.locator(`${RAIL} [data-sw-rail-item]`).count(), 0)
    assert.ok(!(await page.locator(RAIL).textContent()).includes('Account and security'))
    await trigger.click()
    await page.waitForSelector(`${MENU} [data-sw-switcher-project]:nth-of-type(2)`)
    const projects = await ids(page, `${MENU} [data-sw-switcher-project]`, 'data-sw-switcher-project')
    assert.ok(projects.length >= 2, 'the workspace projects')
    assert.equal(await page.locator(`${MENU} [data-sw-switcher-project][aria-current="page"]`).count(), 1, 'this project is checked')
    for (const id of ['workspace-home', 'members', 'workspace-settings'])
      assert.equal(await page.locator(`${MENU} [data-sw-switcher-item="${id}"]`).count(), 1, id)
    assert.deepEqual(await ids(page, `${MENU} [data-sw-switcher-workspace]`, 'data-sw-switcher-workspace'), [WORKSPACE_ID, SANDBOX_ID])
    assert.equal(await page.locator(`${MENU} [data-sw-switcher-item="new-workspace"]`).count(), 0, 'the board does not create workspaces')
    await shot(page, 'board-open')
    // Esc closes it and focus goes back to the button.
    await page.keyboard.press('Escape')
    await page.waitForSelector(MENU, { state: 'detached' })
    assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('data-sw-workspace-switcher')), 'rail')
    // The keyboard opens it and moves through it.
    await page.keyboard.press('Enter')
    await page.waitForSelector(MENU)
    await page.keyboard.press('ArrowDown')
    assert.ok(await page.evaluate(() => Boolean(document.activeElement?.closest('[data-sw-switcher-menu]'))), 'focus is in the menu')
    await page.keyboard.press('Escape')
    await page.waitForSelector(MENU, { state: 'detached' })
    // Another project: its board.
    await trigger.click()
    const other = page.locator(`${MENU} [data-sw-switcher-project]:not([aria-current])`).first()
    const otherId = await other.getAttribute('data-sw-switcher-project')
    await Promise.all([page.waitForURL((url) => url.searchParams.get('project') === otherId), other.click()])
    await page.waitForSelector(`${RAIL} ${SWITCHER}`)
    assert.notEqual((await page.locator(`${RAIL} [data-sw-switcher-title]`).textContent()).trim(), 'Lumen Notes')
    // Members: the console's members page.
    await page.locator(`${RAIL} ${SWITCHER}`).click()
    await page.click(`${MENU} [data-sw-switcher-item="members"]`)
    await page.waitForSelector('[data-sw-members]', { timeout: 20000 })
    assert.match(page.url(), new RegExp(`console\\.html#/w/${WORKSPACE_ID}/members$`))
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

test('board: Account and security is in the profile menu at the bottom, and leads to the account page', async () => {
  const { context, page, errors } = await open()
  try {
    await openBoard(page)
    await page.click(`${RAIL} [data-sw-profile-menu]`)
    const account = page.locator('[data-sw-profile-item="account"]')
    assert.equal((await account.textContent()).trim(), 'Account and security')
    assert.equal(await page.locator('[data-sw-profile-item="console"]').count(), 0, 'the workspace is the switcher, not the profile menu')
    await shot(page, 'board-profile')
    await account.click()
    await page.waitForFunction(() => window.location.hash === '#/account', null, { timeout: 20000 })
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

test('board, collapsed: the logo opens the same menu, and there are no workspace or account icons (dark)', async () => {
  const { context, page, errors } = await open({ sidebar: 'collapsed', colorScheme: 'dark' })
  try {
    await openBoard(page)
    await page.waitForSelector(`${RAIL}[data-sw-app-rail="collapsed"]`)
    const items = await ids(page, `${RAIL} [data-sw-rail-item]`, 'data-sw-rail-item')
    assert.deepEqual(items, ['search', 'pages', 'journeys'])
    const logo = page.locator(`${RAIL} ${SWITCHER}`)
    assert.equal(await logo.getAttribute('data-sw-workspace-switcher'), 'icon')
    await logo.click()
    await page.waitForSelector(`${MENU} [data-sw-switcher-workspace]`)
    assert.equal(await page.locator(`${MENU} [data-sw-switcher-item="members"]`).count(), 1)
    // Dark: the menu is the surface colour, not white.
    const bg = await page.locator(MENU).evaluate((el) => getComputedStyle(el).backgroundColor)
    assert.notEqual(bg, 'rgb(255, 255, 255)')
    await shot(page, 'board-collapsed-dark')
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

test('console: the switcher lists the projects, the workspace places, the other workspaces and Create workspace; no Account or Workspace rows', async () => {
  const { context, page, errors } = await open()
  try {
    await page.goto(`${base}console.html#/w/${WORKSPACE_ID}`)
    const trigger = page.locator(`${RAIL} ${SWITCHER}`)
    await trigger.waitFor({ timeout: 20000 })
    assert.equal((await trigger.locator('[data-sw-switcher-title]').textContent()).trim(), 'Lumen')
    // Of the places, only the way back to the board (the rest are the workspace's own sections).
    const rows = await ids(page, `${RAIL} [data-sw-rail-item]`, 'data-sw-rail-item')
    assert.equal(rows[0], 'board')
    assert.ok(!rows.includes('workspace') && !rows.includes('account'), rows.join(','))
    assert.ok(!(await page.locator(RAIL).textContent()).includes('Account and security'))
    assert.equal(await page.locator('header [data-sw-workspace-switcher]').count(), 0, 'once, in the sidebar')
    await trigger.click()
    await page.waitForSelector(`${MENU} [data-sw-switcher-project]`)
    for (const id of ['workspace-home', 'members', 'workspace-settings', 'board', 'new-workspace'])
      assert.equal(await page.locator(`${MENU} [data-sw-switcher-item="${id}"]`).count(), 1, id)
    assert.deepEqual(await ids(page, `${MENU} [data-sw-workspace]`, 'data-sw-workspace'), [WORKSPACE_ID, SANDBOX_ID])
    await shot(page, 'console-open')
    await page.click('[data-sw-switcher-item="all-workspaces"]')
    await page.waitForSelector('[data-sw-new-workspace]')
    await trigger.click()
    await page.click('[data-sw-switcher-item="new-workspace"]')
    await page.waitForSelector('[role="dialog"]')
    await page.keyboard.press('Escape')
    await page.waitForSelector('[role="dialog"]', { state: 'hidden' })
    await page.goto(`${base}console.html#/w/${WORKSPACE_ID}`)
    await trigger.click()
    await page.waitForSelector(`${MENU} [data-sw-switcher-project]`)
    // A project: its page, and the switcher names it under the workspace.
    const project = page.locator(`${MENU} [data-sw-switcher-project]`).first()
    const name = (await project.textContent()).trim()
    await project.click()
    await page.waitForFunction(() => /\/projects\//.test(window.location.hash))
    await page.waitForFunction(
      (value) => document.querySelector('[data-sw-app-rail] [data-sw-switcher-title]')?.textContent.trim() === value,
      name,
    )
    assert.equal((await trigger.locator('[data-sw-switcher-workspace]').textContent()).trim(), 'Lumen')
    // The other workspace.
    await trigger.click()
    await page.click(`${MENU} [data-sw-workspace="${SANDBOX_ID}"]`)
    await page.waitForFunction((id) => window.location.hash === `#/w/${id}`, SANDBOX_ID)
    await page.waitForFunction(
      () => document.querySelector('[data-sw-app-rail] [data-sw-switcher-title]')?.textContent.trim() === "Robin's sandbox",
    )
    // The account menu: Account and security and Sign out, no workspace list.
    await page.click(`${RAIL} [data-sw-account-menu]`)
    assert.equal(await page.locator('[data-sw-profile-item="account"]').count(), 1)
    assert.equal(await page.locator('[data-sw-profile-content] [data-sw-workspace]').count(), 0)
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

test('a guest through a share link has no switcher, only the board name', async () => {
  const { context, page, errors } = await open()
  try {
    await openBoard(page)
    await page.click(`${RAIL} [data-sw-profile-menu]`)
    await Promise.all([page.waitForEvent('load'), page.click('[data-sw-view-as="guest"]')])
    await page.waitForSelector('[data-sw-demo-banner="guest"]', { timeout: 20000 })
    await page.waitForSelector(RAIL)
    assert.equal(await page.locator(SWITCHER).count(), 0)
    assert.ok((await page.textContent('[data-sw-rail-title]')).trim().length > 0, 'the board name stays')
    await page.click(`${RAIL} [data-sw-profile-menu]`)
    assert.equal(await page.locator('[data-sw-profile-item="account"]').count(), 0)
    await page.keyboard.press('Escape')
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

test('phone 390: the board title and the console title open the same menu, 44 px rows, no sideways scroll', async () => {
  const { context, page, errors } = await open({ width: 390, height: 844, phone: true })
  try {
    await openBoard(page)
    const title = page.locator(`[data-sw-toolbar="compact"] ${SWITCHER}`)
    assert.equal(await title.getAttribute('data-sw-workspace-switcher'), 'bar')
    assert.ok((await title.boundingBox()).height >= 44)
    await title.tap()
    await page.waitForSelector(`${MENU} [data-sw-switcher-workspace]`)
    for (const id of ['workspace-home', 'members', 'workspace-settings'])
      assert.equal(await page.locator(`${MENU} [data-sw-switcher-item="${id}"]`).count(), 1, id)
    // Its layout height (the menu zooms in as it opens).
    const row = await page.locator(`${MENU} [data-sw-switcher-item="members"]`).evaluate((el) => el.offsetHeight)
    assert.ok(row >= 44, `a finger-sized row: ${row}`)
    const box = await page.locator(MENU).boundingBox()
    assert.ok(box.x >= 0 && box.x + box.width <= 390, 'the menu fits the screen')
    assert.equal(await overflow(page), 0)
    await shot(page, 'phone-board-open')
    await page.keyboard.press('Escape')

    await page.goto(`${base}console.html#/w/${WORKSPACE_ID}`)
    const bar = page.locator(`header ${SWITCHER}`)
    await bar.waitFor({ timeout: 20000 })
    await bar.tap()
    await page.waitForSelector(`${MENU} [data-sw-switcher-project]`)
    assert.equal(await page.locator(`${MENU} [data-sw-switcher-item="members"]`).count(), 1)
    assert.equal(await overflow(page), 0)
    await shot(page, 'phone-console-open')
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

test('long names (40 characters) truncate in the sidebar, the phone bar and the menu', async () => {
  for (const [width, height, phone] of [
    [1440, 900, false],
    [390, 844, true],
  ]) {
    const { context, page, errors } = await open({ width, height, phone })
    try {
      await openBoard(page)
      // Rename the workspace and the project in the demo's saved state, then reload.
      await page.evaluate(
        ([key, ws, wsName, projectName]) => {
          const state = JSON.parse(window.localStorage.getItem(key))
          state.workspaces.find((item) => item.id === ws).name = wsName
          state.projects.find((item) => item.workspaceId === ws).name = projectName
          window.localStorage.setItem(key, JSON.stringify(state))
        },
        [STATE_KEY, WORKSPACE_ID, LONG, LONG_PROJECT],
      )
      await page.reload()
      await page.waitForSelector('[data-sw-node="home"]', { timeout: 20000 })
      const trigger = page.locator(phone ? `[data-sw-toolbar="compact"] ${SWITCHER}` : `${RAIL} ${SWITCHER}`)
      const cut = (locator) => locator.evaluate((el) => el.scrollWidth > el.clientWidth)
      if (!phone) {
        assert.equal((await trigger.locator('[data-sw-switcher-workspace]').textContent()).trim(), LONG)
        assert.ok(await cut(trigger.locator('[data-sw-switcher-title]')), 'the project name is cut with an ellipsis')
        const rail = await page.locator(RAIL).boundingBox()
        const box = await trigger.boundingBox()
        assert.ok(box.x + box.width <= rail.x + rail.width, 'the button stays inside the sidebar')
      }
      await trigger.click()
      await page.waitForSelector(`${MENU} [data-sw-switcher-project]`)
      const heading = page.locator(`${MENU} [data-sw-switcher-heading] span`).first()
      assert.equal((await heading.textContent()).trim(), LONG)
      const menu = await page.locator(MENU).boundingBox()
      assert.ok(menu.x >= 0 && menu.x + menu.width <= width, 'the menu fits the screen')
      assert.equal(await overflow(page), 0)
      await shot(page, `long-${width}`)
      assert.deepEqual(errors, [])
    } finally {
      await context.close()
    }
  }
})
