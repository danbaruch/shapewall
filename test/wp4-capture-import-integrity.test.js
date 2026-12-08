import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { normalizeConfig } from '../src/config.js'
import { runCapture } from '../src/capture/capture.js'
import { boardDir, listVersions, readManifest } from '../src/store.js'
import { currentPidNamespace, isLockLive } from '../src/lock.js'
import { pushBoard } from '../src/remote/cli.js'
import { fingerprint } from '../src/hosted/import.js'
import { openDatabase } from '../src/hosted/db.js'
import { sweepStagedImages } from '../src/hosted/comment-files.js'
import { tenant } from '../src/hosted/tenancy.js'
import { tempDir } from './helpers.js'

// Minimal 1x1 PNG encoded in base64 so capture unit tests run without Playwright Chromium.
const TINY_PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='

function stubChromium(statusForUrl) {
  return {
    launch: async () => ({
      newContext: async () => ({
        route: async () => {},
        addInitScript: async () => {},
        newPage: async () => {
          let currentUrl = 'http://127.0.0.1:4100/'
          return {
            on: () => {},
            off: () => {},
            goto: async (url) => {
              currentUrl = url
              const code = statusForUrl(url)
              return { status: () => code }
            },
            url: () => currentUrl,
            waitForLoadState: async () => {},
            evaluate: async () => ({ x: 0, y: 0 }),
          }
        },
        newCDPSession: async () => ({
          send: async () => ({ data: TINY_PNG_B64 }),
        }),
        close: async () => {},
      }),
      close: async () => {},
    }),
  }
}

test('live-local-1: partial recapture failure preserves the failing page last good capture and archives a version', async () => {
  let failAbout = false
  const chromium = stubChromium((url) => (url.endsWith('/about') && failAbout ? 404 : 200))
  const dir = tempDir('wp4-partial-recapture')
  const config = normalizeConfig(
    {
      liveHtml: false,
      boards: [
        {
          id: 'site',
          name: 'Site',
          baseUrl: 'http://127.0.0.1:4100',
          viewports: { desktop: { width: 800, height: 600 } },
          pages: [
            { id: 'home', name: 'Home', path: '/', viewports: ['desktop'] },
            { id: 'about', name: 'About', path: '/about', viewports: ['desktop'] },
          ],
        },
      ],
    },
    dir,
  )
  const first = await runCapture({ config, boardId: 'site', chromium, checkLinks: false, log: () => {} })
  assert.equal(first.ok, true)
  const capturesDir = path.join(boardDir(config, 'site'), 'captures')
  const aboutPngBefore = fs.readFileSync(path.join(capturesDir, 'about.desktop.png'))
  assert.ok(aboutPngBefore.length > 0)

  failAbout = true
  const second = await runCapture({ config, boardId: 'site', chromium, checkLinks: false, log: () => {} })
  assert.equal(second.ok, false)
  const aboutShot = second.shots.find((s) => s.page === 'about')
  assert.equal(aboutShot.status, 'failed')
  assert.match(String(aboutShot.error), /404/)

  // Previous good PNG, archived version, and manifest entry must all survive.
  assert.equal(fs.existsSync(path.join(capturesDir, 'about.desktop.png')), true, 'about PNG must survive failed recapture')
  assert.deepEqual(fs.readFileSync(path.join(capturesDir, 'about.desktop.png')), aboutPngBefore)
  const manifest = readManifest(config, 'site')
  assert.equal(manifest.pages.about.desktop.status, 'ok')
  assert.match(String(manifest.pages.about.desktop.lastError), /404/)
  const versions = listVersions(config, 'site')
  assert.ok((versions.about?.desktop || []).length >= 1, 'about version archived')
})

test('CLI-1 / CLI-4: foreign PID namespace and foreign host locks are not falsely declared stale', () => {
  const now = Date.parse('2026-12-07T12:00:00.000Z')
  const localNs = currentPidNamespace() || 'pid:[1111111111]'
  const foreignNsLock = {
    pid: 999999,
    start: '12345',
    pidNs: 'pid:[9999999999]',
    host: 'container-a',
    startedAt: '2026-12-07T11:30:00.000Z',
  }
  assert.equal(isLockLive(foreignNsLock, { now, pidNs: localNs, host: 'host-a' }), true)
  const expiredForeignLock = { ...foreignNsLock, startedAt: '2026-12-07T01:00:00.000Z' }
  assert.equal(isLockLive(expiredForeignLock, { now, pidNs: localNs, host: 'host-a' }), false)

  const foreignHostLock = {
    pid: 999999,
    start: null,
    host: 'other-host',
    startedAt: '2026-12-07T11:30:00.000Z',
  }
  assert.equal(isLockLive(foreignHostLock, { now, pidNs: null, host: 'this-host' }), true)
})

test('CLI-3: pushBoard aborts without committing when a capture file exceeds the upload limit', async () => {
  const dir = tempDir('wp4-oversized-push')
  const config = normalizeConfig(
    {
      boards: [
        {
          id: 'site',
          name: 'Site',
          baseUrl: 'http://127.0.0.1:4100',
          viewports: { desktop: { width: 800, height: 600 } },
          pages: [{ id: 'home', name: 'Home', path: '/', viewports: ['desktop'] }],
        },
      ],
    },
    dir,
  )
  const capturesDir = path.join(boardDir(config, 'site'), 'captures')
  fs.mkdirSync(capturesDir, { recursive: true })
  fs.writeFileSync(path.join(capturesDir, 'home.desktop.png'), Buffer.alloc(2048, 0x41))
  fs.writeFileSync(
    path.join(capturesDir, 'manifest.json'),
    JSON.stringify({ capturedAt: '2026-12-07T00:00:00.000Z', pages: { home: { desktop: { status: 'ok', file: 'home.desktop.png' } } } }),
  )
  let committed = false
  const remote = {
    startPush: async () => ({ id: 'push_1', limits: { png: 512, html: 512, elements: 512, checks: false } }),
    pushFile: async () => {},
    commitPush: async () => {
      committed = true
      return { files: 0, url: 'https://example.com' }
    },
  }
  await assert.rejects(() => pushBoard({ config, board: config.boards[0], remote }), /exceed the server upload limit/)
  assert.equal(committed, false, 'commitPush must not be called when a file was skipped as oversized')
})

test('DATA-3: import fingerprint ignores unknown future columns added to comments', () => {
  const baseRow = {
    id: 1,
    workspace_id: 'ws_1',
    project_id: 'pr_1',
    board_id: 'site',
    number: 1,
    page_id: 'home',
    viewport: 'desktop',
    x: 10,
    y: 20,
    body: 'Fix button',
    author: 'Ada',
    status: 'open',
    replies: '[]',
    reactions: '[]',
    created_at: '2026-12-07T00:00:00.000Z',
    updated_at: '2026-12-07T00:00:00.000Z',
  }
  assert.equal(fingerprint(baseRow), fingerprint({ ...baseRow, future_schema_column: 'new-value' }))
})

test('DATA-12: sweepStagedImages preserves staged files for an open import session while sweeping orphans', async () => {
  const dir = tempDir('wp4-staged-sweep')
  const db = await openDatabase(path.join(dir, 'hosted.db'))
  try {
    const ws = 'ws_000000000000000000000001'
    const pr = 'pr_000000000000000000000001'
    const createdAt = '2026-12-07T00:00:00.000Z'
    db.prepare('INSERT INTO workspaces (id, workspace_id, name, created_at) VALUES (?, ?, ?, ?)').run(ws, ws, 'W', createdAt)
    db.prepare('INSERT INTO projects (id, workspace_id, name, slug, created_at) VALUES (?, ?, ?, ?, ?)').run(pr, ws, 'P', 'p', createdAt)
    db.prepare(
      'INSERT INTO import_sessions (workspace_id, project_id, session_id, token_id, created_at, committed_at) VALUES (?, ?, ?, ?, ?, NULL)',
    ).run(ws, pr, 'sess_open', 'tok_1', createdAt)
    db.prepare(
      'INSERT INTO import_sessions (workspace_id, project_id, session_id, token_id, created_at, committed_at) VALUES (?, ?, ?, ?, ?, ?)',
    ).run(ws, pr, 'sess_done', 'tok_1', createdAt, '2026-12-07T00:10:00.000Z')
    const insertFile = db.prepare(
      `INSERT INTO comment_files (workspace_id, project_id, board_id, file, comment_number, reply_id, name, media_type, bytes, width, height, data, import_session, import_ref, created_at)
       VALUES (?, ?, 'site', ?, NULL, NULL, 'img.png', 'image/png', 4, 1, 1, ?, ?, 'ref1', ?)`,
    )
    const blob = Buffer.from([1, 2, 3, 4])
    insertFile.run(ws, pr, 'open.png', blob, 'sess_open', createdAt)
    insertFile.run(ws, pr, 'done.png', blob, 'sess_done', createdAt)
    insertFile.run(ws, pr, 'orphan.png', blob, null, createdAt)

    // 3 hours later: past STAGED_IMAGE_MS (2h), but within OPEN_IMPORT_SESSION_MS (24h).
    const removed = sweepStagedImages(db, new Date('2026-12-07T03:00:00.000Z'))
    assert.equal(removed, 2)
    const remaining = tenant(db, ws)
      .all('SELECT file FROM comment_files WHERE workspace_id = :ws')
      .map((r) => r.file)
    assert.deepEqual(remaining, ['open.png'])
  } finally {
    db.close()
  }
})
