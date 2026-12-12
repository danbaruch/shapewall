import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import http from 'node:http'
import { execFileSync } from 'node:child_process'
import { openDatabase, migrate } from '../src/hosted/db.js'
import { createHostedApp } from '../src/hosted/app.js'
import { backup, restore, restoreDrill } from '../src/hosted/backup.js'
import { planWorkspaceExport, writeWorkspaceExport } from '../src/hosted/admin.js'
import { tenant } from '../src/hosted/tenancy.js'
import { readZip } from '../src/hosted/zip.js'
import { listWorkspaces, operatorLog, suspendWorkspace, resumeWorkspace, createReport, closeReport } from '../src/hosted/operator.js'
import { createQuotas, parseQuotas } from '../src/hosted/quotas.js'
import { planBoardRetention, runRetention } from '../src/hosted/retention.js'
import { shareOnly, shareOnlyAllowed, startTailscale } from '../src/hosted/tailscale.js'
import { renderCompose, renderCaddyfile, setupHosted, startCompose } from '../src/hosted/setup.js'
import { createRemote, pushDefinition, pushFiles } from '../src/remote/remote.js'
import { ROLLBACK_17, ROLLBACK_18 } from './fixtures/hosted-rollbacks.js'
import {
  createBrowser,
  signUp,
  reauth,
  createProject,
  createToken,
  startHostedServer,
  tokenCall,
  writeLocalCaptures,
} from './hosted-helpers.js'
import { sampleConfig, tempDir, request } from './helpers.js'

async function fixture(name, options = {}) {
  const hosted = await startHostedServer(name, options)
  const owner = await signUp(hosted, { handle: 'operator-fixture' })
  const ws = owner.workspaceId
  const project = await createProject(owner, ws, 'Fixture')
  const token = await createToken(owner, ws, project.id)
  const config = sampleConfig(`${name}-captures`)
  writeLocalCaptures(config, 'sample')
  const remote = createRemote({ origin: hosted.origin, token })
  const pushed = await remote.startPush(pushDefinition(config, config.boards[0]))
  for (const [area, name, file] of pushFiles(config, config.boards[0])) await remote.pushFile(pushed.id, area, name, fs.readFileSync(file))
  await remote.commitPush(pushed.id, {
    manifest: JSON.parse(fs.readFileSync(path.join(config.outputDir, 'sample/captures/manifest.json'))),
    variants: [],
  })
  return { hosted, owner, ws, project, token }
}

test('migration ledger applies missing reservations after version 7, exactly once', async () => {
  // Independent fixture migrations: this remains valid when W6/W7's real
  // reserved migrations land alongside this workstream.
  const { DatabaseSync } = await import('node:sqlite')
  const db = new DatabaseSync(':memory:')
  try {
    migrate(db, ['CREATE TABLE base_fixture(id INTEGER)', null, null, null, null, null, 'CREATE TABLE ops_fixture(id INTEGER)'])
    assert.deepEqual(
      db
        .prepare('SELECT version FROM schema_migrations ORDER BY version')
        .all()
        .map((x) => x.version),
      [1, 7],
    )
    const future = [null, null, null, null, 'CREATE TABLE w6_fixture(id INTEGER)', 'CREATE TABLE w7_fixture(id INTEGER)']
    migrate(db, future)
    migrate(db, future)
    assert.deepEqual(
      db
        .prepare('SELECT version FROM schema_migrations ORDER BY version')
        .all()
        .map((x) => x.version),
      [1, 5, 6, 7],
    )
    assert.equal(db.prepare('PRAGMA user_version').get().user_version, 7)
  } finally {
    db.close()
  }
})

test('operator suspension refuses existing tokens and board writes, preserves reads/export, resume restores token access', async () => {
  const { hosted, owner, ws, project, token } = await fixture('ops-suspension')
  try {
    await owner.browser.call('PATCH', `/api/workspaces/${ws}/settings`, { body: { shareLinks: true } })
    const share = await owner.browser.post(`/api/workspaces/${ws}/projects/${project.id}/shares`, {
      name: 'Guest',
      mode: 'view',
      expiresInDays: 7,
    })
    assert.equal(share.status, 201, share.text)
    const shareToken = new URL(share.json.url).hash.slice(1)
    assert.equal((await owner.browser.call('PATCH', `/api/workspaces/${ws}/public-projects`, { body: { enabled: true } })).status, 200)
    const published = await owner.browser.call('PUT', `/api/workspaces/${ws}/projects/${project.id}/public`, { body: { public: true } })
    assert.equal(published.status, 200, published.text)
    const publicApi = `${published.json.public.url}api/info`
    assert.equal((await owner.browser.get(publicApi)).status, 200)
    suspendWorkspace(hosted.db, { workspaceId: ws, reason: 'Fixture review', operator: 'test' })
    assert.equal((await owner.browser.get(publicApi)).status, 404, 'operator kill switch also stops anonymous public boards')
    assert.equal((await tokenCall(hosted, token, 'GET', '/api/v1/project')).status, 401)
    assert.equal((await owner.browser.get(`/api/workspaces/${ws}`)).status, 200)
    assert.equal((await owner.browser.post(`/api/workspaces/${ws}/projects`, { name: 'Forbidden' })).json.error.code, 'workspace_suspended')
    const board = `/w/${ws}/p/${project.id}/api/boards/sample`
    assert.equal((await owner.browser.get(board)).status, 200)
    assert.equal(
      (await owner.browser.post(`${board}/comments`, { pageId: 'home', viewport: 'desktop', body: 'Forbidden', selector: 'p' })).status,
      403,
    )
    assert.equal((await owner.browser.post('/api/shares/preview', { token: shareToken })).status, 404)
    await reauth(owner)
    assert.equal((await owner.browser.post(`/api/workspaces/${ws}/export`, {})).status, 200)
    resumeWorkspace(hosted.db, { workspaceId: ws, operator: 'test' })
    assert.equal((await owner.browser.get(publicApi)).status, 200)
    assert.equal((await tokenCall(hosted, token, 'GET', '/api/v1/project')).status, 200)
    assert.deepEqual(
      operatorLog(hosted.db).map((x) => x.action),
      ['resume', 'suspend'],
    )
    assert.equal(listWorkspaces(hosted.db)[0].boards, 1)
  } finally {
    await hosted.close()
  }
})

test('quotas reject invalid config, inherit workspace overrides, and preserve last good edit', () => {
  const ws = 'ws_' + '1'.repeat(24)
  assert.throws(() => parseQuotas('{"default":{"unknown":2}}'), /unknown quota/)
  assert.throws(() => parseQuotas('{"default":{"members":1.2}}'), /whole number/)
  const file = path.join(tempDir('quotas'), 'quotas.json')
  fs.writeFileSync(file, JSON.stringify({ default: { projects: 2 }, workspaces: { [ws]: { storageGB: 1 } } }))
  let now = 10
  const logs = []
  const quotas = createQuotas({ file, checkEveryMs: 0, now: () => ++now, log: (x) => logs.push(x) })
  assert.equal(quotas.of(ws).projects, 2)
  assert.equal(quotas.of(ws).storageBytes, 1024 ** 3)
  fs.writeFileSync(file, '{broken')
  fs.utimesSync(file, new Date(2000), new Date(2000))
  assert.equal(quotas.of(ws).projects, 2)
  assert.ok(logs.some((x) => x.includes('keeping the previous')))
})

test('retention keeps the newest two older captures plus a referenced older version, and updates quota bytes', async () => {
  const { hosted, owner, ws, project } = await fixture('ops-retention')
  try {
    const dir = path.join(hosted.dataDir, 'files', ws, project.id, 'sample', 'versions')
    fs.mkdirSync(dir)
    const versions = Array.from({ length: 5 }, (_, i) => `2026110${i + 1}T100000000Z-ab12`)
    for (const version of versions)
      for (const suffix of ['png', 'thumb.png', 'html']) fs.writeFileSync(path.join(dir, `home.desktop.${version}.${suffix}`), 'fixture')
    // Reference old version using a real comment, then set its historical pin.
    const comment = await owner.browser.post(`/w/${ws}/p/${project.id}/api/boards/sample/comments`, {
      pageId: 'home',
      viewport: 'desktop',
      x: 20,
      y: 20,
      body: 'Keep this',
    })
    assert.equal(comment.status, 201, comment.text)
    hosted.db.prepare('UPDATE comments SET capture_version=? WHERE workspace_id=?').run(versions[0], ws)
    const before = hosted.db.prepare('SELECT bytes FROM boards WHERE workspace_id=?').get(ws).bytes
    assert.equal(runRetention({ db: hosted.db, dataDir: hosted.dataDir, dryRun: true }).files, 6)
    assert.equal(fs.readdirSync(dir).length, 15)
    const result = runRetention({ db: hosted.db, dataDir: hosted.dataDir })
    assert.equal(result.files, 6)
    assert.equal(fs.readdirSync(dir).length, 9)
    assert.ok(fs.existsSync(path.join(dir, `home.desktop.${versions[0]}.png`)))
    assert.equal(hosted.db.prepare('SELECT bytes FROM boards WHERE workspace_id=?').get(ws).bytes, Math.max(0, before - result.bytes))
    assert.deepEqual(planBoardRetention({ home: { desktop: [{ version: 'old', file: 'old.png' }] } }, new Set(), 0), ['old.png'])
  } finally {
    await hosted.close()
  }
})

test('backup restores a live snapshot, boots it and signs in with the fixture passkey', async () => {
  const { hosted, owner, ws, token } = await fixture('ops-backup')
  const remote = createRemote({ origin: hosted.origin, token })
  const config = sampleConfig('ops-backup-partial')
  const partial = await remote.startPush(pushDefinition(config, config.boards[0]))
  let server, db, app
  try {
    fs.writeFileSync(path.join(hosted.dataDir, 'secret.key'), 'fixture-secret-value-for-backup-012345')
    const originalCopy = fs.copyFileSync
    let competingWriteRan = false
    fs.copyFileSync = (...args) => {
      if (!competingWriteRan) {
        execFileSync(
          process.execPath,
          [
            '--input-type=module',
            '-e',
            `import {DatabaseSync} from 'node:sqlite';const db=new DatabaseSync(process.argv[1]);try {db.exec('BEGIN IMMEDIATE');db.exec('ROLLBACK')} finally{db.close()}`,
            path.join(hosted.dataDir, 'shapewall.db'),
          ],
          { stdio: 'pipe' },
        )
        competingWriteRan = true
      }
      return originalCopy(...args)
    }
    let saved
    try {
      saved = await backup({ dataDir: hosted.dataDir, to: tempDir('backups') })
    } finally {
      fs.copyFileSync = originalCopy
    }
    assert.equal(competingWriteRan, true, 'the server can write while board files are copied')
    assert.equal(saved.manifest.files.skipped, undefined)
    assert.equal(fs.statSync(saved.dir).mode & 0o777, 0o700)
    assert.equal(fs.statSync(path.join(saved.dir, 'shapewall.db')).mode & 0o777, 0o600)
    const target = path.join(tempDir('restore-parent'), 'restored')
    await restore({ from: saved.dir, data: target })
    db = await openDatabase(path.join(target, 'shapewall.db'))
    assert.equal(db.prepare('SELECT status FROM pushes WHERE id=?').get(partial.id).status, 'failed')
    assert.equal(hosted.db.prepare('SELECT status FROM pushes WHERE id=?').get(partial.id).status, 'open')
    app = createHostedApp({ db, dataDir: target, origin: hosted.origin, secret: 'fixture-secret-value-for-backup-012345', sweepEveryMs: 0 })
    server = http.createServer(app)
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
    const browser = createBrowser(server.address().port, hosted.origin)
    const options = await browser.post('/auth/login/options', {})
    const signed = await browser.post('/auth/login/verify', { response: owner.authenticator.assert(options.json.options) })
    assert.equal(signed.status, 200, signed.text)
    assert.equal((await browser.get(`/api/workspaces/${ws}`)).status, 200)
    const drill = await restoreDrill({ from: saved.dir })
    assert.equal(drill.ok, true, JSON.stringify(drill.checks))
    const existing = tempDir('keep-existing')
    fs.writeFileSync(path.join(existing, 'keep'), 'must survive')
    await assert.rejects(restoreDrill({ from: saved.dir, scratch: existing }), /already exists/)
    assert.ok(fs.existsSync(path.join(existing, 'keep')))
    await assert.rejects(restore({ from: saved.dir, data: hosted.dataDir }), /not empty/)
    const png = Object.keys(saved.manifest.hashes).find((name) => name.endsWith('.png'))
    fs.appendFileSync(path.join(saved.dir, png), 'damage')
    await assert.rejects(restore({ from: saved.dir, data: path.join(target, 'new') }), /do(?:es)? not match/)
  } finally {
    if (server) {
      server.closeAllConnections()
      await new Promise((resolve) => server.close(resolve))
    }
    await app?.locals.close()
    db?.close()
    await hosted.close()
  }
})

// Review finding 03: files were copied after the lock, so a backup could hold
// a newer generation than its database, or leave files out, and the drill
// still passed. Now the lock pins the snapshot's files (hard links); what
// happens on the server after the lock does not reach the backup.
test('backup holds the snapshot generation: a push, a deletion and a prune after the lock do not reach it', async () => {
  const { hosted, ws, project } = await fixture('ops-backup-live')
  try {
    const rel = `${ws}/${project.id}`
    const board = path.join(hosted.dataDir, 'files', ws, project.id, 'sample')
    const vanish = path.join(hosted.dataDir, 'files', ws, project.id, 'vanish')
    hosted.db
      .prepare(
        `INSERT INTO boards (workspace_id, project_id, board_id, definition, pushed_at, push_count, bytes, created_at)
         SELECT workspace_id, project_id, 'vanish', definition, pushed_at, push_count, bytes, created_at FROM boards WHERE board_id = 'sample'`,
      )
      .run()
    fs.cpSync(board, vanish, { recursive: true })
    const pruned = 'pricing.phone.png'
    const original = fs.readFileSync(path.join(board, 'captures', 'home.desktop.png'))
    const originalCopy = fs.copyFileSync
    let changedLive = false
    fs.copyFileSync = (...args) => {
      if (!changedLive) {
        // After the lock, before the first file is copied: a push commit
        // swaps in a new folder, another board is deleted (rows, then files)
        // and a capture is removed.
        changedLive = true
        fs.cpSync(board, `${board}.next`, { recursive: true })
        fs.writeFileSync(`${board}.next/captures/home.desktop.png`, 'a newer generation')
        fs.renameSync(board, `${board}.prev`)
        fs.renameSync(`${board}.next`, board)
        fs.rmSync(`${board}.prev`, { recursive: true })
        hosted.db.prepare("DELETE FROM boards WHERE board_id = 'vanish'").run()
        fs.rmSync(vanish, { recursive: true })
        fs.rmSync(path.join(board, 'captures', pruned))
      }
      return originalCopy(...args)
    }
    let saved
    try {
      saved = await backup({ dataDir: hosted.dataDir, to: tempDir('backups-live') })
    } finally {
      fs.copyFileSync = originalCopy
    }
    assert.equal(changedLive, true)
    assert.equal(saved.manifest.complete, true)
    assert.equal(saved.manifest.files.skipped, undefined)
    const backedUp = (...parts) => path.join(saved.dir, 'files', rel, ...parts)
    assert.deepEqual(fs.readFileSync(backedUp('sample', 'captures', 'home.desktop.png')), original, 'the snapshot generation')
    assert.ok(fs.existsSync(backedUp('sample', 'captures', pruned)))
    assert.ok(fs.existsSync(backedUp('vanish', 'captures', 'manifest.json')))
    assert.deepEqual(
      fs.readdirSync(hosted.dataDir).filter((name) => name.startsWith('.backup-pin-')),
      [],
      'the pin is gone',
    )
    const drill = await restoreDrill({ from: saved.dir, out: () => {} })
    assert.equal(drill.ok, true, JSON.stringify(drill.checks))
    assert.ok(drill.checks.some((check) => check.name === 'board files' && check.ok))
  } finally {
    await hosted.close()
  }
})

test('backup: where hard links fail, files are copied straight into the backup, never a second time into the data folder', async () => {
  const { hosted } = await fixture('ops-backup-nolink')
  try {
    const originalLink = fs.linkSync
    const originalCopy = fs.copyFileSync
    const copiedInto = []
    let links = 0
    fs.linkSync = (from, to) => {
      // The board job locks the backup holds while pinning (B-7) are not pin links.
      if (/capture\.lock$/.test(String(to))) return originalLink(from, to)
      links += 1
      throw Object.assign(new Error('cross-device link not permitted'), { code: 'EXDEV' })
    }
    fs.copyFileSync = (from, to, ...rest) => {
      copiedInto.push(path.resolve(String(to)))
      return originalCopy(from, to, ...rest)
    }
    const lines = []
    let saved
    try {
      saved = await backup({ dataDir: hosted.dataDir, to: tempDir('backups-nolink'), log: (line) => lines.push(line) })
    } finally {
      fs.linkSync = originalLink
      fs.copyFileSync = originalCopy
    }
    assert.equal(links, 1, 'given up at the first link that failed')
    const data = path.resolve(hosted.dataDir) + path.sep
    assert.deepEqual(
      copiedInto.filter((file) => file.startsWith(data)),
      [],
      'nothing copied into the data folder',
    )
    assert.deepEqual(
      fs.readdirSync(hosted.dataDir).filter((name) => name.startsWith('.backup-pin-')),
      [],
      'no pin left',
    )
    assert.ok(
      lines.some((line) => /hard links/.test(line) && /lock/.test(line)),
      lines.join('\n'),
    )
    assert.equal(saved.manifest.complete, true)
    assert.ok(saved.manifest.files.files > 0)
    const drill = await restoreDrill({ from: saved.dir, out: () => {} })
    assert.equal(drill.ok, true, JSON.stringify(drill.checks))
  } finally {
    await hosted.close()
  }
})

test('backup: a capture its manifest names but the board lacks fails the drill', async () => {
  const { hosted, ws, project } = await fixture('ops-backup-missing-png')
  try {
    const to = tempDir('backups-missing-png')
    const previous = await backup({ dataDir: hosted.dataDir, to, now: new Date(Date.now() - 7 * 86400000) })
    fs.rmSync(path.join(hosted.dataDir, 'files', ws, project.id, 'sample', 'captures', 'pricing.phone.png'))
    const saved = await backup({ dataDir: hosted.dataDir, to, keepDays: 1 })
    assert.equal(saved.manifest.complete, false)
    assert.ok(fs.existsSync(previous.dir))
    const legacy = { ...saved.manifest, complete: true }
    delete legacy.files.skipped
    fs.writeFileSync(path.join(saved.dir, 'backup.json'), JSON.stringify(legacy))
    await assert.rejects(restore({ from: saved.dir, data: tempDir('missing-image') }), /incomplete/)
    const lines = []
    const drill = await restoreDrill({ from: saved.dir, out: (line) => lines.push(line) })
    assert.equal(drill.ok, false)
    const files = drill.checks.find((check) => check.name === 'board files')
    assert.equal(files.ok, false)
    assert.match(files.detail, /sample\/captures\/pricing\.phone\.png missing/)
    assert.ok(lines.some((line) => line.startsWith('FAIL board files')))
  } finally {
    await hosted.close()
  }
})

test('backup: a backup that left files out is not a recovery point, also one from before the pin', async () => {
  const { hosted, ws, project } = await fixture('ops-backup-legacy')
  try {
    const saved = await backup({ dataDir: hosted.dataDir, to: tempDir('backups-legacy') })
    // As an older build wrote it: a capture deleted while copying was left
    // out and listed, and nothing said the backup was incomplete.
    const rel = `${ws}/${project.id}`
    const file = path.join(saved.dir, 'files', rel, 'sample', 'captures', 'pricing.phone.png')
    fs.rmSync(file)
    const manifest = JSON.parse(fs.readFileSync(path.join(saved.dir, 'backup.json'), 'utf8'))
    delete manifest.complete
    delete manifest.hashes[`files/${rel}/sample/captures/pricing.phone.png`]
    manifest.files.files -= 1
    manifest.files.skipped = { vanished: [], changed: [], missing: [`${rel}/sample/captures/pricing.phone.png`] }
    fs.writeFileSync(path.join(saved.dir, 'backup.json'), JSON.stringify(manifest))
    await assert.rejects(restore({ from: saved.dir, data: tempDir('legacy-incomplete') }), /incomplete/)
    const drill = await restoreDrill({ from: saved.dir, out: () => {} })
    assert.equal(drill.ok, false)
    assert.equal(drill.checks.find((check) => check.name === 'recovery point complete').ok, false)
    assert.equal(drill.checks.find((check) => check.name === 'board files').ok, false)
  } finally {
    await hosted.close()
  }
})

test('backup: a missing board folder whose row is still live is listed as missing and fails the drill', async () => {
  const { hosted, ws, project } = await fixture('ops-backup-orphan')
  try {
    const to = tempDir('backups-orphan')
    const previous = await backup({ dataDir: hosted.dataDir, to, now: new Date(Date.now() - 7 * 86400000) })
    hosted.db
      .prepare(
        `INSERT INTO boards (workspace_id, project_id, board_id, definition, pushed_at, push_count, bytes, created_at)
         SELECT workspace_id, project_id, 'orphan', definition, pushed_at, push_count, bytes, created_at FROM boards WHERE board_id = 'sample'`,
      )
      .run()
    const saved = await backup({ dataDir: hosted.dataDir, to, keepDays: 1 })
    assert.deepEqual(saved.pruned, [])
    assert.ok(fs.existsSync(previous.dir))
    const target = path.join(tempDir('incomplete'), 'new')
    await assert.rejects(restore({ from: to, data: target }), /incomplete/)
    assert.ok(!fs.existsSync(target))
    const rel = `${ws}/${project.id}`
    assert.deepEqual(saved.manifest.files.skipped, { vanished: [], changed: [], missing: [`${rel}/orphan/`] })
    assert.equal(saved.manifest.complete, false)
    const drill = await restoreDrill({ from: saved.dir, out: () => {} })
    assert.equal(drill.ok, false)
    assert.ok(drill.checks.some((check) => check.name === 'board folders' && !check.ok))
    assert.ok(drill.checks.some((check) => check.name === 'recovery point complete' && !check.ok))
    // The backup command says so and exits non-zero, so a timer's failure shows.
    const { hostedCommand } = await import('../src/hosted/ops-cli.js')
    const lines = []
    const status = await hostedCommand(['backup'], { data: hosted.dataDir, to: tempDir('backups-orphan-cli') }, (line) => lines.push(line))
    assert.equal(status, 1)
    assert.ok(
      lines.some((line) => line.includes('INCOMPLETE: 1 board folders')),
      lines.join('\n'),
    )
  } finally {
    await hosted.close()
  }
})

test('Funnel rejects console/auth/token routes even with an owner cookie, permits only guest paths', async () => {
  const seen = []
  const server = http.createServer(
    shareOnly((req, res) => {
      seen.push(req.headers.cookie)
      res.end('guest')
    }),
  )
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  try {
    for (const p of ['/signin', '/signup', '/auth/login/options', '/api/workspaces', '/api/v1/project', '/device', '/invite', '/w/ws_fake'])
      assert.equal((await request(server.address().port, 'GET', p)).status, 404, p)
    const guest = await request(server.address().port, 'GET', '/share', {
      headers: { Cookie: '__Host-sw_session=owner; sw_ceremony=secret; sw_guest=guest' },
    })
    assert.equal(guest.status, 200)
    assert.equal(seen[0].trim(), 'sw_guest=guest')
    assert.equal(shareOnlyAllowed('POST', '/uc/x'), false)
    assert.equal(shareOnlyAllowed('GET', '/api/legal'), true)
  } finally {
    await new Promise((resolve) => server.close(resolve))
  }
})

test('Tailscale mocks refuse occupied ports, malformed status and failed Funnel rolls back own Serve only', async () => {
  const status = { BackendState: 'Running', Self: { DNSName: 'fixture.tailnet.ts.net.' }, CertDomains: ['fixture.tailnet.ts.net'] }
  const calls = []
  let active = false
  const run = async (_, args) => {
    calls.push(args.join(' '))
    if (args[0] === 'status') return { code: 0, stdout: JSON.stringify(status) }
    if (args[1] === 'status')
      return {
        code: 0,
        stdout: JSON.stringify(
          active
            ? {
                TCP: { 443: { HTTPS: true } },
                Web: { 'fixture.tailnet.ts.net:443': { Handlers: { '/': { Proxy: 'http://127.0.0.1:4700' } } } },
              }
            : {},
        ),
      }
    if (args[0] === 'funnel') return { code: 1, stderr: 'funnel disabled' }
    active = args.at(-1) !== 'off'
    return { code: 0, stdout: '' }
  }
  await assert.rejects(startTailscale({ localPort: 4700, funnel: { httpsPort: 8443, localPort: 4701 }, run }), /Funnel/)
  assert.ok(calls.includes('serve --https=443 off'))
  active = true
  await assert.rejects(startTailscale({ localPort: 4700, run }), /already serves/)
  await assert.rejects(
    startTailscale({
      localPort: 4700,
      run: async (_, args) => (args[0] === 'status' ? { code: 0, stdout: JSON.stringify(status) } : { code: 0, stdout: 'broken' }),
    }),
    /invalid JSON/,
  )
})

test('setup generation writes locked-down env and examples, refuses overwrite and does not start Docker', async () => {
  const dir = path.join(tempDir('ops-setup'), 'deployment')
  const resolve = { resolve4: async () => ['192.0.2.1'], resolve6: async () => [] }
  const result = await setupHosted({ domain: 'app.example.com', usercontentDomain: 'usercontent.example.net', dir, resolve })
  assert.equal(fs.statSync(path.join(dir, '.env')).mode & 0o777, 0o600)
  assert.equal(result.warnings.length, 0)
  await assert.rejects(setupHosted({ domain: 'app.example.com', dir, resolve }), /already has/)
  const examples = path.resolve('examples/hosted')
  assert.equal(fs.readFileSync(path.join(examples, 'compose.yml'), 'utf8'), renderCompose())
  assert.equal(
    fs.readFileSync(path.join(examples, 'Caddyfile.compose'), 'utf8'),
    renderCaddyfile({ domain: 'app.example.com', usercontentDomain: 'usercontent.example.net' }),
  )
  const calls = []
  const started = await startCompose({
    dir,
    run: async (_, args) => {
      calls.push(args)
      return { code: 0, stdout: args.includes('cat') ? 'https://app.example.com/signup#setup=fixture' : '' }
    },
  })
  assert.equal(started.setupLink, 'https://app.example.com/signup#setup=fixture')
  assert.ok(
    calls.every((args) => !args.includes('logs')),
    'setup codes never scraped from logs',
  )
})

test('abuse report records and closing are audited without trusting report HTML', async () => {
  const { hosted, ws, project } = await fixture('ops-reports')
  try {
    const publicId = `pb_${'a'.repeat(32)}`
    hosted.db.prepare('UPDATE workspaces SET public_projects = 1 WHERE id = ?').run(ws)
    hosted.db.prepare('UPDATE projects SET public_id = ? WHERE id = ?').run(publicId, project.id)
    const report = createReport(hosted.db, { url: `${hosted.origin}/p/${publicId}/`, reason: 'other', origins: [hosted.origin] })
    assert.equal(hosted.db.prepare('SELECT target_workspace FROM reports WHERE id = ?').get(report.id).target_workspace, ws)
    const made = createReport(hosted.db, {
      url: 'https://app.example.com/share#sensitive',
      reason: 'other',
      details: '<script>x</script>',
      origins: [hosted.origin],
    })
    closeReport(hosted.db, { id: made.id, operator: 'test', note: 'Reviewed' })
    assert.equal(operatorLog(hosted.db)[0].action, 'report_closed')
    const form = await request(hosted.port, 'GET', '/report?url=%22%3E%3Cscript%3Ex%3C/script%3E')
    assert.equal(form.status, 200)
    assert.ok(!form.text.includes('"><script>'))
    assert.match(form.headers['content-security-policy'], /form-action 'self'/)
  } finally {
    await hosted.close()
  }
})

test('a workspace export lists board files removed mid-export instead of failing', async () => {
  const { hosted, ws, project } = await fixture('ops-export-vanish')
  try {
    const t = tenant(hosted.db, ws)
    const iso = () => new Date().toISOString()
    const exported = planWorkspaceExport(t, { dataDir: hosted.dataDir, projects: [project], iso })
    const gone = exported.plan[0].files.find(([relative]) => relative.endsWith('.png'))
    fs.rmSync(gone[1]) // a push swap or retention after the plan
    const chunks = []
    const result = await writeWorkspaceExport(t, exported, {
      write: (b) => chunks.push(Buffer.from(b)),
      now: new Date(),
      iso,
      exportedBy: 'fixture',
    })
    assert.equal(result.skipped, 1)
    const files = readZip(Buffer.concat(chunks))
    const root = Object.keys(files)[0].split('/')[0]
    const skipped = JSON.parse(files[`${root}/skipped-files.json`])
    assert.deepEqual(skipped.files, [`projects/${project.slug}/boards/sample/files/${gone[0]}`])
    assert.ok(!files[`${root}/projects/${project.slug}/boards/sample/files/${gone[0]}`])
    assert.ok(files[`${root}/projects/${project.slug}/boards/sample/board.json`])
  } finally {
    await hosted.close()
  }
})

test('a moving-project login approval respects the project quota and audits the new project', async () => {
  let projects = 1
  const { hosted, owner, ws } = await fixture('ops-device-project', {
    quotas: {
      of: () => ({ projects, members: 5, boardsPerProject: 5, shareLinksPerProject: 5, pushesPerHour: 50, storageBytes: 1024 ** 3 }),
    },
  })
  try {
    const approve = async (name) => {
      const started = await createBrowser(hosted.port, hosted.origin).post('/api/v1/device/start', { name: 'Fixture', purpose: 'import' })
      assert.equal(started.status, 201, started.text)
      return owner.browser.post('/api/device/approve', {
        code: started.json.userCode,
        workspaceId: ws,
        newProjectName: name,
        scopes: ['read', 'push', 'import'],
      })
    }
    const refused = await approve('Over quota')
    assert.equal(refused.status, 409, refused.text)
    assert.equal(refused.json.error.code, 'too_many_projects')
    assert.equal(hosted.db.prepare('SELECT COUNT(*) AS n FROM projects WHERE workspace_id = ?').get(ws).n, 1)
    projects = 2
    const made = await approve('Moved in')
    assert.equal(made.status, 200, made.text)
    const logged = hosted.db.prepare("SELECT target FROM audit_log WHERE workspace_id = ? AND action = 'project_created'").all(ws)
    assert.ok(logged.some((row) => row.target === made.json.project.id))
  } finally {
    await hosted.close()
  }
})

test('workspace quotas are enforced at the project, share, member and push HTTP boundaries', async () => {
  const { hosted, owner, ws, project, token } = await fixture('ops-quota-boundaries', {
    quotas: {
      of: () => ({ projects: 1, members: 1, boardsPerProject: 1, shareLinksPerProject: 0, pushesPerHour: 1, storageBytes: 1024 ** 3 }),
    },
  })
  try {
    assert.equal((await owner.browser.post(`/api/workspaces/${ws}/projects`, { name: 'Overflow' })).json.error.code, 'too_many_projects')
    await owner.browser.call('PATCH', `/api/workspaces/${ws}/settings`, { body: { shareLinks: true } })
    assert.equal(
      (await owner.browser.post(`/api/workspaces/${ws}/projects/${project.id}/shares`, { name: 'Overflow', mode: 'view' })).status,
      409,
    )
    const made = await owner.browser.post(`/api/workspaces/${ws}/invites`, { role: 'member' })
    assert.equal(made.status, 201, made.text)
    await assert.rejects(signUp(hosted, { handle: 'overflow-member', invite: new URL(made.json.url).hash.slice(1) }), /workspace_full/)
    const config = sampleConfig('ops-push-limit')
    const result = await tokenCall(hosted, token, 'POST', '/api/v1/pushes', pushDefinition(config, config.boards[0]))
    assert.equal(result.status, 429, result.text)
  } finally {
    await hosted.close()
  }
})

test('operator CLI logs reads, rejects wrong deletion confirmation, and removes fixture data on confirmed deletion', async () => {
  const { hosted, ws, project } = await fixture('ops-cli-audit')
  try {
    const { hostedCommand } = await import('../src/hosted/ops-cli.js')
    const lines = []
    const flags = { data: hosted.dataDir, json: true, operator: 'fixture-operator' }
    assert.equal(await hostedCommand(['admin', 'list'], flags, (x) => lines.push(x)), 0)
    assert.equal(JSON.parse(lines[0])[0].id, ws)
    assert.equal(operatorLog(hosted.db)[0].action, 'list')
    assert.equal(await hostedCommand(['admin', 'delete', ws], { ...flags, confirm: 'wrong' }, () => {}), 1)
    assert.ok(fs.existsSync(path.join(hosted.dataDir, 'files', ws, project.id)))
    const name = listWorkspaces(hosted.db)[0].name
    assert.equal(await hostedCommand(['admin', 'delete', ws], { ...flags, confirm: name }, () => {}), 0)
    assert.equal(listWorkspaces(hosted.db).length, 0)
    assert.equal(fs.existsSync(path.join(hosted.dataDir, 'files', ws)), false)
    assert.equal(operatorLog(hosted.db)[0].action, 'delete')
  } finally {
    await hosted.close()
  }
})

test('systemd and file credentials load without logging their contents', async () => {
  const { loadCredentials } = await import('../src/hosted/server.js')
  const dir = tempDir('ops-credentials')
  const fixtureValue = 'synthetic-key-not-a-real-secret-0123456789'
  fs.writeFileSync(path.join(dir, 'shapewall-secret'), fixtureValue)
  const env = { CREDENTIALS_DIRECTORY: dir }
  assert.deepEqual(loadCredentials(env), ['SHAPEWALL_HOSTED_SECRET'])
  assert.equal(env.SHAPEWALL_HOSTED_SECRET, fixtureValue)
  env.SHAPEWALL_HOSTED_SECRET = 'explicit-fixture-value'
  assert.deepEqual(loadCredentials(env), [])
  assert.equal(env.SHAPEWALL_HOSTED_SECRET, 'explicit-fixture-value')
  assert.throws(() => loadCredentials({ SHAPEWALL_HOSTED_SECRET_FILE: path.join(dir, 'missing') }), /cannot read/)
})

test('secondary guest listener cannot mint setup codes', async () => {
  const dataDir = tempDir('ops-secondary')
  const db = await openDatabase(path.join(dataDir, 'shapewall.db'))
  db.prepare('INSERT INTO server_state(key, value, updated_at) VALUES (?, ?, ?)').run(
    'origin',
    JSON.stringify({ origin: 'https://canonical.example.com' }),
    new Date().toISOString(),
  )
  let app
  try {
    app = createHostedApp({
      db,
      dataDir,
      origin: 'https://fixture.tailnet.ts.net:8443',
      secret: 'synthetic-key-not-a-real-secret-0123456789',
      guestOnly: true,
      sweepEveryMs: 0,
    })
    assert.equal(app.locals.setupLink(), null)
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM setup_codes').get().n, 0)
    assert.deepEqual(
      JSON.parse(db.prepare("SELECT value FROM server_state WHERE key='origin'").get().value),
      {
        origin: 'https://canonical.example.com',
      },
      'the public listener must not overwrite the primary passkey origin',
    )
  } finally {
    await app?.locals.close()
    db.close()
  }
})

test('migration 17 (sign-in) and 16 (usage layouts) reach a database in either order, and the documented rollback of 17 leaves 16 alone', async () => {
  const versions = (db) =>
    db
      .prepare('SELECT version FROM schema_migrations ORDER BY version')
      .all()
      .map((row) => row.version)
  const columns = (db, table) =>
    db
      .prepare(`PRAGMA table_info(${table})`)
      .all()
      .map((row) => row.name)
  const layoutsTable = (db) => db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE name = 'usage_layouts'").get().n
  const file = path.join(tempDir('migration-17'), 'shapewall.db')
  let db = await openDatabase(file)
  assert.deepEqual(versions(db).slice(-15), [16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30])
  assert.equal(db.prepare('PRAGMA user_version').get().user_version, 30)
  // 17 first, 16 later: a database made by this branch before 16 was merged (16 absent, 17 ran).
  db.exec('DROP TABLE usage_layouts; DELETE FROM schema_migrations WHERE version = 16;')
  assert.deepEqual(versions(db).slice(-15), [15, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30])
  db.close()
  db = await openDatabase(file)
  assert.deepEqual(
    versions(db).slice(-15),
    [16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30],
    '16 runs when it arrives, 17 is not run again',
  )
  assert.equal(layoutsTable(db), 1)
  assert.ok(columns(db, 'users').includes('tailnet_user_id'))
  // Roll back 18 first (its check names sessions.tailnet_login, which 17's rollback drops), then 17.
  db.exec(ROLLBACK_18)
  assert.deepEqual(versions(db).slice(-15), [15, 16, 17, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30])
  assert.match(ROLLBACK_17, /DELETE FROM schema_migrations WHERE version = 17;$/)
  db.exec(ROLLBACK_17)
  db.exec('PRAGMA user_version = 16')
  assert.deepEqual(versions(db).slice(-13), [16, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30])
  for (const gone of ['tailnet_login', 'tailnet_linked_at', 'tailnet_user_id']) assert.ok(!columns(db, 'users').includes(gone), gone)
  assert.ok(!columns(db, 'passkeys').includes('tailnet_added_from'))
  assert.ok(!columns(db, 'workspaces').includes('step_up'))
  for (const table of ['tailnet_visitors', 'server_settings'])
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table' AND name = ?").get(table).n, 0, table)
  assert.equal(layoutsTable(db), 1)
  db.close()
  // 16 first (a database that ran only 16, as staging's build left it), then this build: 17 runs, 16 is not run again.
  db = await openDatabase(file)
  assert.equal(layoutsTable(db), 1)
  assert.deepEqual(versions(db).slice(-15), [16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30])
  assert.equal(db.prepare('PRAGMA user_version').get().user_version, 30)
  assert.ok(columns(db, 'users').includes('tailnet_user_id'))
  assert.ok(columns(db, 'workspaces').includes('step_up'))
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table' AND name = 'server_settings'").get().n, 1)
  db.close()
})

test('a database from an early build of this release, where the sign-in migration was still numbered 16, is repaired: 17 marked, 16 left to run, nothing applied twice', async () => {
  const versions = (db) =>
    db
      .prepare('SELECT version FROM schema_migrations ORDER BY version')
      .all()
      .map((row) => row.version)
  const columns = (db, table) =>
    db
      .prepare(`PRAGMA table_info(${table})`)
      .all()
      .map((row) => row.name)
  const file = path.join(tempDir('migration-early-16'), 'shapewall.db')
  const layoutsTable = (db) => db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE name = 'usage_layouts'").get().n
  // Reproduce pre-16/17/18 schema.
  const without18 = ROLLBACK_18
  const early =
    without18 +
    `
    DROP TABLE usage_layouts;
    ALTER TABLE users DROP COLUMN tailnet_user_id;
    ALTER TABLE passkeys DROP COLUMN tailnet_added_from;
    DROP TABLE server_settings;
    DELETE FROM schema_migrations WHERE version = 17;
    PRAGMA user_version = 16;
  `
  let db = await openDatabase(file)
  db.exec(`
    INSERT INTO users (id, handle, display_name, webauthn_user_id, created_at, tailnet_login, tailnet_linked_at)
      VALUES ('us_early', 'ada', 'Ada', 'w', '2026-11-01T00:00:00.000Z', 'ada@example.com', '2026-11-01T00:00:00.000Z');
    ${early}
  `)
  assert.deepEqual(versions(db).slice(-13), [16, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30])
  assert.equal(layoutsTable(db), 0)
  db.close()
  // This build opens it: no "duplicate column", 17 marked, and the real 16 (the layouts) runs once.
  db = await openDatabase(file)
  assert.deepEqual(versions(db).slice(-15), [16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30])
  assert.equal(db.prepare('PRAGMA user_version').get().user_version, 30)
  assert.equal(layoutsTable(db), 1, 'the layouts table is made')
  assert.ok(columns(db, 'usage_layouts').includes('layout'))
  assert.ok(columns(db, 'users').includes('tailnet_user_id'))
  assert.ok(columns(db, 'passkeys').includes('tailnet_added_from'))
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table' AND name = 'server_settings'").get().n, 1)
  assert.equal(db.prepare("SELECT tailnet_login FROM users WHERE id = 'us_early'").get().tailnet_login, 'ada@example.com')
  db.close()
  // Opened again: with the layouts there, 16 is theirs; nothing to repair, nothing run twice.
  db = await openDatabase(file)
  assert.deepEqual(
    versions(db).slice(-15),
    [16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30],
    'with the layouts there, 16 is theirs: left alone',
  )
  db.close()
  // The other way round for that early database: a build with only 16 (the layouts) opened it first. It
  // believed the ledger ("16 ran") and made no table; this build then sees the same signs and repairs.
  const second = path.join(tempDir('migration-early-16-b'), 'shapewall.db')
  db = await openDatabase(second)
  db.exec(early)
  migrate(db, [...Array(15).fill(null), 'CREATE TABLE usage_layouts (id TEXT PRIMARY KEY)'])
  assert.equal(layoutsTable(db), 0, 'skipped: the ledger said 16')
  db.close()
  db = await openDatabase(second)
  assert.deepEqual(versions(db).slice(-15), [16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30])
  assert.equal(layoutsTable(db), 1)
  assert.ok(columns(db, 'usage_layouts').includes('layout'), 'the real 16, not a stand-in')
  db.close()
})
