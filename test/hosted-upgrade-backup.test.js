// End-to-end hosted upgrade & CLI backup/restore parity test:
// 1. Runs `shapewall hosted backup` and `shapewall hosted restore` through the real CLI binary on a populated
//    hosted instance (workspace, project, board captures, comments, notification prefs & personal endpoints),
//    boots a server on the restored folder, and verifies zero data loss.
// 2. Seeds a real SQLite DB at an earlier schema version (pre-migration 20), runs current openDatabase()
//    migrations against it, boots createHostedApp, and verifies legacy data + new notification endpoints work.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { openDatabase } from '../src/hosted/db.js'
import { createHostedApp } from '../src/hosted/app.js'
import { createRemote, pushDefinition, pushFiles } from '../src/remote/remote.js'
import { ROLLBACK_24, ROLLBACK_25, ROLLBACK_26, ROLLBACK_27 } from './fixtures/hosted-rollbacks.js'
import { createBrowser, createProject, createToken, signUp, startHostedServer, writeLocalCaptures } from './hosted-helpers.js'
import { sampleConfig, tempDir } from './helpers.js'

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const CLI = path.join(REPO_ROOT, 'bin', 'shapewall.js')

test('CLI hosted backup -> restore drill -> restore preserves boards, comments, and notification settings', async () => {
  const hosted = await startHostedServer('cli-backup-restore')
  let restoredServer, restoredDb, restoredApp
  try {
    const owner = await signUp(hosted, { handle: 'backup-owner', name: 'Backup Owner' })
    const ws = owner.workspaceId
    const project = await createProject(owner, ws, 'Core App')
    const token = await createToken(owner, ws, project.id)

    const config = sampleConfig('cli-backup-captures')
    writeLocalCaptures(config, 'sample')
    const remote = createRemote({ origin: hosted.origin, token })
    const pushed = await remote.startPush(pushDefinition(config, config.boards[0]))
    for (const [area, name, file] of pushFiles(config, config.boards[0])) {
      await remote.pushFile(pushed.id, area, name, fs.readFileSync(file))
    }
    await remote.commitPush(pushed.id, {
      manifest: JSON.parse(fs.readFileSync(path.join(config.outputDir, 'sample/captures/manifest.json'))),
      variants: [],
    })

    // Add a real comment and personal notification preference.
    const created = await owner.browser.post(`/w/${ws}/p/${project.id}/api/boards/sample/comments`, {
      pageId: 'home',
      viewport: 'desktop',
      x: 15,
      y: 25,
      body: 'Survive CLI backup and restore',
    })
    assert.equal(created.status, 201, created.text)
    const notif = await owner.browser.call('PATCH', '/api/account/notifications', {
      body: {
        email: 'owner@example.test',
        emailEnabled: false,
        dmEnabled: true,
        triggers: { mentions: true, replies: true, agentNeedsOk: true, agentDone: false },
        handles: { slack: 'U0123456789', discord: '', telegram: '', buzz: 'backup-owner' },
      },
    })
    assert.equal(notif.status, 200, notif.text)

    // Ensure signing key exists in dataDir so CLI backup captures it.
    const secretFile = path.join(hosted.dataDir, 'secret.key')
    if (!fs.existsSync(secretFile)) fs.writeFileSync(secretFile, 'cli-backup-test-secret-0123456789abcdef', { mode: 0o600 })
    const secret = fs.readFileSync(secretFile, 'utf8').trim()

    const backupRoot = tempDir('cli-backup-out')
    const backupOut = execFileSync(process.execPath, [CLI, 'hosted', 'backup', '--data', hosted.dataDir, '--to', backupRoot], {
      encoding: 'utf8',
    })
    assert.match(backupOut, /shapewall-backup-/)
    const backupDir = path.join(
      backupRoot,
      fs.readdirSync(backupRoot).find((name) => name.startsWith('shapewall-backup-')),
    )
    assert.ok(fs.existsSync(path.join(backupDir, 'backup.json')), 'backup.json written by CLI')

    // Run CLI restore drill (--check).
    const drillOut = execFileSync(process.execPath, [CLI, 'hosted', 'restore', '--from', backupDir, '--check'], {
      encoding: 'utf8',
    })
    assert.match(drillOut, /ok|passed|verified/i)

    // Restore into a brand-new folder via CLI and boot a live hosted server against it.
    const restoredDir = path.join(tempDir('cli-restore-target'), 'data')
    execFileSync(process.execPath, [CLI, 'hosted', 'restore', '--from', backupDir, '--data', restoredDir], {
      encoding: 'utf8',
    })

    restoredDb = await openDatabase(path.join(restoredDir, 'shapewall.db'))
    restoredApp = createHostedApp({
      db: restoredDb,
      dataDir: restoredDir,
      origin: hosted.origin,
      secret,
      sweepEveryMs: 0,
    })
    restoredServer = http.createServer(restoredApp)
    await new Promise((resolve) => restoredServer.listen(0, '127.0.0.1', resolve))

    const browser = createBrowser(restoredServer.address().port, hosted.origin)
    const opts = await browser.post('/auth/login/options', {})
    const signed = await browser.post('/auth/login/verify', { response: owner.authenticator.assert(opts.json.options) })
    assert.equal(signed.status, 200, signed.text)

    const comments = await browser.get(`/w/${ws}/p/${project.id}/api/boards/sample/comments`)
    assert.equal(comments.status, 200, comments.text)
    assert.ok(
      (comments.json.comments || []).some((c) => c.body === 'Survive CLI backup and restore'),
      'comment survived CLI backup + restore',
    )

    const capture = await browser.get(`/w/${ws}/p/${project.id}/api/boards/sample/captures/home.desktop.png`)
    assert.equal(capture.status, 200, 'board capture PNG survived CLI backup + restore')

    const restoredNotif = await browser.get('/api/account/notifications')
    assert.equal(restoredNotif.status, 200, restoredNotif.text)
    assert.equal(restoredNotif.json.notifications?.handles?.slack, 'U0123456789')
    assert.equal(restoredNotif.json.notifications?.triggers?.agentDone, false)
  } finally {
    if (restoredServer) {
      restoredServer.closeAllConnections()
      await new Promise((resolve) => restoredServer.close(resolve))
    }
    await restoredApp?.locals.close()
    restoredDb?.close()
    await hosted.close()
  }
})

test('upgrading a populated schema-v23 hosted SQLite DB preserves existing data and activates newer notifications tables', async () => {
  const hosted = await startHostedServer('hosted-upgrade-e2e')
  let upgraded, app, server
  const dataDir = hosted.dataDir
  const dbPath = path.join(dataDir, 'shapewall.db')
  let owner, ws, project, secret
  try {
    owner = await signUp(hosted, { handle: 'legacy-owner', name: 'Legacy Owner' })
    ws = owner.workspaceId
    project = await createProject(owner, ws, 'Legacy App')
    const token = await createToken(owner, ws, project.id)
    const config = sampleConfig('hosted-upgrade-captures')
    writeLocalCaptures(config, 'sample')
    const remote = createRemote({ origin: hosted.origin, token })
    const pushed = await remote.startPush(pushDefinition(config, config.boards[0]))
    for (const [area, name, file] of pushFiles(config, config.boards[0])) {
      await remote.pushFile(pushed.id, area, name, fs.readFileSync(file))
    }
    await remote.commitPush(pushed.id, {
      manifest: JSON.parse(fs.readFileSync(path.join(config.outputDir, 'sample/captures/manifest.json'))),
      variants: [],
    })
    const created = await owner.browser.post(`/w/${ws}/p/${project.id}/api/boards/sample/comments`, {
      pageId: 'home',
      viewport: 'desktop',
      x: 20,
      y: 30,
      body: 'Pre-upgrade comment must survive migration',
    })
    assert.equal(created.status, 201, created.text)
    secret = 'upgrade-test-secret-0123456789abcdef'
    await hosted.close()

    // Roll the populated DB back to schema version 23 (pre-v1.3.0 / pre-notifications).
    const { DatabaseSync } = await import('node:sqlite')
    const raw = new DatabaseSync(dbPath)
    try {
      raw.exec(ROLLBACK_27)
      raw.exec(ROLLBACK_26)
      raw.exec(ROLLBACK_25)
      raw.exec(ROLLBACK_24)
      assert.equal(raw.prepare('PRAGMA user_version').get().user_version, 23)
    } finally {
      raw.close()
    }

    // Re-open with current release's openDatabase() -> upgrades 23 -> latest cleanly.
    upgraded = await openDatabase(dbPath)
    const latestVersion = upgraded.prepare('PRAGMA user_version').get().user_version
    assert.ok(latestVersion >= 27, `expected upgraded schema >= 27, got ${latestVersion}`)
    assert.equal(upgraded.prepare('PRAGMA integrity_check').get().integrity_check, 'ok')

    app = createHostedApp({
      db: upgraded,
      dataDir,
      origin: hosted.origin,
      secret,
      sweepEveryMs: 0,
    })
    server = http.createServer(app)
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))

    const browser = createBrowser(server.address().port, hosted.origin)
    const opts = await browser.post('/auth/login/options', {})
    const signed = await browser.post('/auth/login/verify', { response: owner.authenticator.assert(opts.json.options) })
    assert.equal(signed.status, 200, signed.text)

    // Verify legacy comment + capture survived upgrade.
    const comments = await browser.get(`/w/${ws}/p/${project.id}/api/boards/sample/comments`)
    assert.equal(comments.status, 200, comments.text)
    assert.ok(
      (comments.json.comments || []).some((c) => c.body === 'Pre-upgrade comment must survive migration'),
      'legacy comment survived schema upgrade',
    )
    const cap = await browser.get(`/w/${ws}/p/${project.id}/api/boards/sample/captures/home.desktop.png`)
    assert.equal(cap.status, 200, 'legacy capture survived schema upgrade')

    // Verify brand-new v27 notifications endpoints work on the upgraded DB.
    const notifGet = await browser.get('/api/account/notifications')
    assert.equal(notifGet.status, 200, notifGet.text)
    const notifSave = await browser.call('PATCH', '/api/account/notifications', {
      body: {
        email: 'upgraded@example.test',
        emailEnabled: false,
        dmEnabled: true,
        triggers: { mentions: true, replies: true, agentNeedsOk: true, agentDone: true },
        handles: { slack: 'U9876543210', discord: '', telegram: '', buzz: '' },
      },
    })
    assert.equal(notifSave.status, 200, notifSave.text)
    assert.equal(notifSave.json.notifications?.handles?.slack, 'U9876543210')
  } finally {
    if (server) {
      server.closeAllConnections()
      await new Promise((resolve) => server.close(resolve))
    }
    await app?.locals.close()
    upgraded?.close()
  }
})
