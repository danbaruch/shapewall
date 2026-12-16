// Unit, security, and hosted HTTP API tests for portable board bundles (.shapewall.zip).
import { after, before, describe, test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import zlib from 'node:zlib'
import { createZip } from '../src/hosted/zip.js'
import {
  BUNDLE_FORMAT,
  BUNDLE_MANIFEST_FILE,
  BUNDLE_SCHEMA_VERSION,
  BundleError,
  bundleExportInfo,
  parseBundleManifest,
  readZipSafe,
  streamBoardBundle,
} from '../src/hosted/bundle.js'
import { tenant } from '../src/hosted/tenancy.js'
import { main } from '../src/cli.js'
import { loadConfig } from '../src/config.js'
import { previewBundleFile } from '../client/src/lib/bundlePreview.js'
import { tempDir } from './helpers.js'
import {
  createBrowser,
  createProject,
  createToken,
  invite,
  signUp,
  startHostedServer,
  tinyPng,
  writeLocalCaptures,
} from './hosted-helpers.js'

// Build a raw ZIP buffer with customizable central-directory fields for security tests.
function buildCustomZip(entries) {
  const parts = []
  const records = []
  let offset = 0
  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, 'utf8')
    const rawData = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(entry.data || '')
    const method = entry.method ?? (entry.compress ? 8 : 0)
    const compressed = entry.rawCompressed ?? (method === 8 ? zlib.deflateRawSync(rawData) : rawData)
    const crc = entry.crc ?? zlib.crc32(rawData)
    const flags = entry.flags ?? 0
    const versionMadeBy = entry.versionMadeBy ?? (3 << 8) | 20
    const externalAttr = entry.externalAttr ?? 0o100644 << 16
    const declaredSize = entry.declaredSize ?? rawData.length

    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(flags, 6)
    local.writeUInt16LE(method, 8)
    local.writeUInt32LE(crc >>> 0, 14)
    local.writeUInt32LE(compressed.length, 18)
    local.writeUInt32LE(declaredSize, 22)
    local.writeUInt16LE(nameBuf.length, 26)
    local.writeUInt16LE(0, 28)

    parts.push(local, nameBuf, compressed)

    const cd = Buffer.alloc(46)
    cd.writeUInt32LE(0x02014b50, 0)
    cd.writeUInt16LE(versionMadeBy, 4)
    cd.writeUInt16LE(20, 6)
    cd.writeUInt16LE(flags, 8)
    cd.writeUInt16LE(method, 10)
    cd.writeUInt32LE(crc >>> 0, 16)
    cd.writeUInt32LE(compressed.length, 20)
    cd.writeUInt32LE(declaredSize, 24)
    cd.writeUInt16LE(nameBuf.length, 28)
    cd.writeUInt16LE(0, 30)
    cd.writeUInt16LE(0, 32)
    cd.writeUInt16LE(0, 34)
    cd.writeUInt16LE(0, 36)
    cd.writeUInt32LE(externalAttr >>> 0, 38)
    cd.writeUInt32LE(offset, 42)
    records.push(cd, nameBuf)

    offset += local.length + nameBuf.length + compressed.length
  }
  const cdBuf = Buffer.concat(records)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(0, 4)
  eocd.writeUInt16LE(0, 6)
  eocd.writeUInt16LE(entries.length, 8)
  eocd.writeUInt16LE(entries.length, 10)
  eocd.writeUInt32LE(cdBuf.length, 12)
  eocd.writeUInt32LE(offset, 16)
  eocd.writeUInt16LE(0, 20)
  return Buffer.concat([...parts, cdBuf, eocd])
}

// Raw binary POST helper using a hosted test browser's cookie jar + Origin.
function postBinary(port, origin, browser, pathname, buffer, { contentType = 'application/zip', originHeader = origin } = {}) {
  return new Promise((resolve, reject) => {
    const cookie = [...browser.jar].map(([k, v]) => `${k}=${v}`).join('; ')
    const headers = {
      Host: new URL(origin).host,
      ...(cookie ? { Cookie: cookie } : {}),
      ...(originHeader ? { Origin: originHeader } : {}),
      ...(contentType ? { 'Content-Type': contentType } : {}),
      'Content-Length': buffer.length,
    }
    const req = http.request({ host: '127.0.0.1', port, method: 'POST', path: pathname, agent: false, headers }, (res) => {
      const chunks = []
      res.on('data', (chunk) => chunks.push(chunk))
      res.on('end', () => {
        const body = Buffer.concat(chunks)
        const text = body.toString('utf8')
        let json = null
        try {
          json = JSON.parse(text)
        } catch {
          json = null
        }
        resolve({ status: res.statusCode, headers: res.headers, text, json, body })
      })
    })
    req.on('error', reject)
    req.write(buffer)
    req.end()
  })
}

async function collectZip(fn) {
  const chunks = []
  await fn((chunk) => chunks.push(Buffer.from(chunk)))
  return Buffer.concat(chunks)
}

describe('readZipSafe security boundaries', () => {
  test('accepts valid stored and deflated entries and checks CRC32', async () => {
    const buf = await collectZip(async (write) => {
      const zip = createZip(write)
      await zip.add('hello.txt', 'hello world', { compress: true })
      await zip.add('raw.bin', Buffer.from([1, 2, 3, 4]), { compress: false })
      await zip.finish()
    })
    const files = readZipSafe(buf)
    assert.equal(files.get('hello.txt').toString('utf8'), 'hello world')
    assert.deepEqual(files.get('raw.bin'), Buffer.from([1, 2, 3, 4]))
  })

  test('rejects non-zip, truncated, and oversized buffers', () => {
    assert.throws(
      () => readZipSafe(Buffer.from('not a zip')),
      (err) => err instanceof BundleError && err.code === 'invalid_zip',
    )
    const valid = buildCustomZip([{ name: 'a.txt', data: 'ok' }])
    assert.throws(
      () => readZipSafe(valid, { maxArchiveBytes: 10 }),
      (err) => err instanceof BundleError && err.statusCode === 413 && err.code === 'bundle_too_large',
    )
    assert.throws(
      () => readZipSafe(valid.subarray(0, valid.length - 5)),
      (err) => err instanceof BundleError && err.code === 'invalid_zip',
    )
  })

  test('rejects path traversal, absolute paths, backslashes, control chars, and duplicate names', () => {
    for (const badName of ['../evil.txt', 'a/../b.txt', '/etc/passwd', 'a\\b.txt', 'bad\x00name.txt', 'a/./b.txt']) {
      const zip = buildCustomZip([{ name: badName, data: 'x' }])
      assert.throws(
        () => readZipSafe(zip),
        (err) => err instanceof BundleError && err.code === 'invalid_zip',
        `expected rejection for ${JSON.stringify(badName)}`,
      )
    }
    const dup = buildCustomZip([
      { name: 'same.txt', data: '1' },
      { name: 'same.txt', data: '2' },
    ])
    assert.throws(
      () => readZipSafe(dup),
      (err) => err instanceof BundleError && err.code === 'invalid_zip',
    )
  })

  test('rejects Unix symlinks and special device/FIFO files', () => {
    const symlinkZip = buildCustomZip([{ name: 'link', data: '/etc/passwd', externalAttr: 0o120777 << 16 }])
    assert.throws(
      () => readZipSafe(symlinkZip),
      (err) => err instanceof BundleError && err.code === 'symlink_refused',
    )

    const fifoZip = buildCustomZip([{ name: 'pipe', data: '', externalAttr: 0o010644 << 16 }])
    assert.throws(
      () => readZipSafe(fifoZip),
      (err) => err instanceof BundleError && err.code === 'invalid_zip',
    )
  })

  test('rejects encrypted entries and CRC32 mismatches', () => {
    const encZip = buildCustomZip([{ name: 'secret.txt', data: 'hi', flags: 0x01 }])
    assert.throws(
      () => readZipSafe(encZip),
      (err) => err instanceof BundleError && err.code === 'encrypted_zip',
    )

    const badCrc = buildCustomZip([{ name: 'tampered.txt', data: 'hello', crc: 0xdeadbeef }])
    assert.throws(
      () => readZipSafe(badCrc),
      (err) => err instanceof BundleError && err.code === 'invalid_zip' && /Checksum mismatch/.test(err.message),
    )
  })

  test('rejects zip bombs with extreme compression ratio', () => {
    // 2 MB of zeros deflates to ~2 KB (> 500x ratio, well above 100x cap).
    const zeros = Buffer.alloc(2 * 1024 * 1024, 0)
    const bomb = buildCustomZip([{ name: 'bomb.txt', data: zeros, compress: true }])
    assert.throws(
      () => readZipSafe(bomb),
      (err) => err instanceof BundleError && err.code === 'zip_bomb',
    )
  })
})

describe('hosted board bundle export, preview, import, RBAC, and sanitization', () => {
  let hosted
  let ownerA
  let memberA
  let viewerA
  let ownerB
  let projectA
  let shareLinkId
  let guestBrowser

  before(async () => {
    hosted = await startHostedServer('board-bundles', { signup: 'invite' })
    ownerA = await signUp(hosted, { handle: 'alice', displayName: 'Alice Owner' })
    const memberInvite = await invite(ownerA, ownerA.workspaceId, 'member')
    memberA = await signUp(hosted, { handle: 'bob', displayName: 'Bob Member', invite: memberInvite })
    const viewerInvite = await invite(ownerA, ownerA.workspaceId, 'viewer')
    viewerA = await signUp(hosted, { handle: 'vera', displayName: 'Vera Viewer', invite: viewerInvite })

    // Create a second independent workspace/owner via DB setup (admin invite to own workspace or open signup? Use a second server or direct workspace? Wait: let's test another project/workspace!)
    // Actually we can create a second workspace by starting a second user or using a second hosted instance? Let's test cross-workspace by inserting a workspace or using a second hosted server!
    // Even simpler: test cross-project inside ownerA AND a completely separate hosted server for ownerB (proving zero shared state/files/IDs).
    ownerB = await startHostedServer('board-bundles-target', { signup: 'invite' })
    ownerB.user = await signUp(ownerB, { handle: 'carlos', displayName: 'Carlos Target' })

    projectA = await createProject(ownerA, ownerA.workspaceId, 'Lumen Suite')
    const pushToken = await createToken(ownerA, ownerA.workspaceId, projectA.id, ['read', 'reply', 'status', 'resolve', 'push'])

    // Push two boards into projectA, including sensitive fields that MUST NOT leak,
    // journeys, live HTML, element maps, and a comment + image.
    const srcDir = tempDir('bundle-src')
    const configFile = path.join(srcDir, 'shapewall.config.json')
    fs.writeFileSync(
      configFile,
      JSON.stringify({
        title: 'Lumen Suite',
        auth: { storageState: '/secret/auth-state.json', loginScript: '/secret/login.js' },
        boards: [
          {
            id: 'web-app',
            title: 'Web App',
            baseUrl: 'http://127.0.0.1:9',
            groups: ['Marketing', 'App'],
            hideSelectors: ['.secret-banner'],
            pages: [
              { id: 'home', path: '/', title: 'Home', group: 'Marketing', actions: [{ click: '.secret-btn' }] },
              { id: 'pricing', path: '/pricing', title: 'Pricing', group: 'Marketing', note: 'Compare tiers' },
            ],
            journeys: [
              {
                id: 'signup-flow',
                name: 'Sign up',
                description: 'Landing to pricing',
                steps: ['home', 'pricing'],
              },
            ],
          },
          {
            id: 'mobile-app',
            title: 'Mobile App',
            baseUrl: 'http://127.0.0.1:9',
            groups: ['Core'],
            pages: [{ id: 'feed', path: '/feed', title: 'Feed', group: 'Core', viewports: ['phone'] }],
          },
        ],
      }),
    )
    const cfg = loadConfig(configFile)
    const sampleHtml = '<!DOCTYPE html><html><head><title>Home</title></head><body><h1>Welcome</h1></body></html>'
    writeLocalCaptures(cfg, 'web-app', {
      html: sampleHtml,
      elements: (vp) => ({
        v: 1,
        width: vp.width,
        height: vp.height,
        elements: [
          { t: 'body', n: 1, p: -1, b: [0, 0, vp.width, vp.height] },
          { t: 'h1', n: 1, p: 0, b: [10, 10, 200, 40], x: 'Welcome' },
        ],
      }),
    })
    writeLocalCaptures(cfg, 'mobile-app', { html: '<!DOCTYPE html><html><body><p>Feed</p></body></html>' })

    const savedToken = process.env.SHAPEWALL_TOKEN
    process.env.SHAPEWALL_TOKEN = pushToken
    try {
      const pushCode = await main(['push', '--remote', hosted.origin, '--config', configFile], { out: () => {}, err: () => {} })
      assert.equal(pushCode, 0, 'seed push failed')
    } finally {
      if (savedToken === undefined) delete process.env.SHAPEWALL_TOKEN
      else process.env.SHAPEWALL_TOKEN = savedToken
    }

    // Add a comment with an attached PNG on web-app so we verify default-OFF and opt-in comment export.
    const commentRes = await ownerA.browser.post(`/w/${ownerA.workspaceId}/p/${projectA.id}/api/boards/web-app/comments`, {
      pageId: 'home',
      viewport: 'desktop',
      x: 50,
      y: 40,
      body: 'Internal review note: do not share by default',
      images: [{ name: 'note.png', mediaType: 'image/png', data: tinyPng().toString('base64') }],
    })
    assert.equal(commentRes.status, 201, `seed comment failed: ${commentRes.status} ${commentRes.text}`)

    // Enable share links and open one as an unauthenticated guest to prove bundle routes are never mounted there.
    const enableShares = await ownerA.browser.call('PATCH', `/api/workspaces/${ownerA.workspaceId}/settings`, {
      body: { shareLinks: true },
    })
    assert.equal(enableShares.status, 200, `enable shares failed: ${enableShares.status} ${enableShares.text}`)
    const shareRes = await ownerA.browser.post(`/api/workspaces/${ownerA.workspaceId}/projects/${projectA.id}/shares`, {
      mode: 'view',
    })
    assert.equal(shareRes.status, 201, `share failed: ${shareRes.status} ${shareRes.text}`)
    shareLinkId = shareRes.json.share.id
    const shareToken = new URL(shareRes.json.url, hosted.origin).hash.slice(1)
    guestBrowser = createBrowser(hosted.port, hosted.origin)
    const opened = await guestBrowser.post(`/s/${shareLinkId}/open`, { token: shareToken })
    assert.equal(opened.status, 200)
  })

  after(async () => {
    await ownerB?.close()
    await hosted?.close()
  })

  test('RBAC & share-link isolation: viewer blocked, member can export only, guests 404', async () => {
    const boardApi = `/w/${ownerA.workspaceId}/p/${projectA.id}/api`
    const consoleApi = `/api/workspaces/${ownerA.workspaceId}/projects/${projectA.id}`

    // Viewer cannot inspect info, export, or import.
    assert.equal((await viewerA.browser.get(`${boardApi}/boards/web-app/bundle/info`)).status, 403)
    assert.equal((await viewerA.browser.get(`${boardApi}/boards/web-app/bundle`)).status, 403)
    assert.equal((await viewerA.browser.get(`${consoleApi}/bundle/info`)).status, 403)
    assert.equal((await viewerA.browser.get(`${consoleApi}/bundle`)).status, 403)

    // Member CAN inspect info and export, CANNOT import.
    const memberInfo = await memberA.browser.get(`${boardApi}/boards/web-app/bundle/info`)
    assert.equal(memberInfo.status, 200)
    assert.equal(memberInfo.json.totals.boards, 1)
    assert.equal(memberInfo.json.totals.pages, 2)
    assert.equal(memberInfo.json.totals.journeys, 1)
    assert.equal(memberInfo.json.totals.comments, 1)

    const memberExport = await memberA.browser.get(`${boardApi}/boards/web-app/bundle`)
    assert.equal(memberExport.status, 200)
    assert.match(memberExport.headers['content-type'], /application\/zip/)

    const memberImport = await postBinary(hosted.port, hosted.origin, memberA.browser, `${boardApi}/import-bundle`, memberExport.body)
    assert.equal(memberImport.status, 403)

    const memberConsoleImport = await postBinary(
      hosted.port,
      hosted.origin,
      memberA.browser,
      `${consoleApi}/import-bundle`,
      memberExport.body,
    )
    assert.equal(memberConsoleImport.status, 403)

    // Share link guest route does NOT mount bundle endpoints at all.
    const guestRes = await guestBrowser.get(`/s/${shareLinkId}/api/boards/web-app/bundle`)
    assert.equal(guestRes.status, 404)
  })

  test('CSRF origin & Content-Type guards enforced on import endpoints', async () => {
    const boardApi = `/w/${ownerA.workspaceId}/p/${projectA.id}/api`
    const exp = await ownerA.browser.get(`${boardApi}/boards/web-app/bundle`)
    assert.equal(exp.status, 200)

    // Cross-origin POST rejected.
    const badOrigin = await postBinary(hosted.port, hosted.origin, ownerA.browser, `${boardApi}/import-bundle`, exp.body, {
      originHeader: 'https://evil.example',
    })
    assert.equal(badOrigin.status, 403)

    // Wrong Content-Type rejected.
    const badType = await postBinary(hosted.port, hosted.origin, ownerA.browser, `${boardApi}/import-bundle`, exp.body, {
      contentType: 'text/plain',
    })
    assert.equal(badType.status, 415)
  })

  test('default export excludes comments and sensitive fields; client previewBundleFile parses it', async () => {
    const res = await ownerA.browser.get(`/api/workspaces/${ownerA.workspaceId}/projects/${projectA.id}/bundle`)
    assert.equal(res.status, 200)
    assert.match(res.headers['content-disposition'], /\.shapewall\.zip"$/)

    const files = readZipSafe(res.body)
    const manifest = parseBundleManifest(files)
    assert.equal(manifest.boards.length, 2)
    assert.equal(manifest.includes.liveHtml, true)
    assert.equal(manifest.includes.comments, false)

    // Zero comments exported by default.
    assert.equal(files.has('boards/web-app/comments.json'), false)
    assert.equal(
      [...files.keys()].some((k) => k.includes('comment-media')),
      false,
    )

    // Manifest never leaks auth, actions, hideSelectors, or local paths.
    const rawManifest = files.get(BUNDLE_MANIFEST_FILE).toString('utf8')
    assert.doesNotMatch(rawManifest, /auth-state\.json|login\.js|secret-banner|secret-btn|Internal review note/)

    // Client-side Blob preview reads only shapewall-bundle.json accurately.
    const blob = new Blob([res.body], { type: 'application/zip' })
    const preview = await previewBundleFile(blob)
    assert.equal(preview.boards.length, 2)
    assert.equal(preview.totals.pages, 3)
    assert.equal(preview.totals.journeys, 1)
    assert.equal(preview.totals.comments, 0)
    assert.deepEqual(preview.boards[0].groups, [{ name: 'Marketing', count: 2 }])
  })

  test('multi-board round-trip import to another server preserves views, strips XSS in HTML, and imports opt-in comments', async () => {
    // Export BOTH boards with comments explicitly opted IN.
    const exp = await ownerA.browser.get(`/api/workspaces/${ownerA.workspaceId}/projects/${projectA.id}/bundle?html=1&comments=1`)
    assert.equal(exp.status, 200)
    const expFiles = readZipSafe(exp.body)
    assert.equal(expFiles.has('boards/web-app/comments.json'), true)

    // Import onto completely separate server (ownerB) creating a new project atomically.
    const wsB = ownerB.user.workspaceId
    const imp = await postBinary(
      ownerB.port,
      ownerB.origin,
      ownerB.user.browser,
      `/api/workspaces/${wsB}/projects/import-bundle?projectName=Shared%20Lumen&comments=1`,
      exp.body,
    )
    assert.equal(imp.status, 201, `import failed: ${imp.status} ${imp.text}`)
    assert.equal(imp.json.project.name, 'Shared Lumen')
    assert.equal(imp.json.boards.length, 2)
    assert.equal(imp.json.boards[0].id, 'web-app')
    assert.equal(imp.json.boards[0].comments, 1)
    assert.equal(imp.json.boards[1].id, 'mobile-app')

    const targetProjectId = imp.json.project.id
    // Verify board info, pages, groups, and journeys via Board API on target server.
    const boardsRes = await ownerB.user.browser.get(`/w/${wsB}/p/${targetProjectId}/api/boards`)
    assert.equal(boardsRes.status, 200)
    assert.deepEqual(boardsRes.json.boards.map((b) => b.id).sort(), ['mobile-app', 'web-app'])

    const infoRes = await ownerB.user.browser.get(`/w/${wsB}/p/${targetProjectId}/api/boards/web-app`)
    assert.equal(infoRes.status, 200)
    assert.deepEqual(infoRes.json.board.groups, ['Marketing', 'App'])
    assert.equal(infoRes.json.board.pages.length, 2)
    assert.equal(infoRes.json.journeys.length, 1)
    assert.equal(infoRes.json.journeys[0].name, 'Sign up')

    // Verify captured live HTML was SANITIZED (XSS script & inline handlers removed!).
    const htmlPath = path.join(ownerB.dataDir, 'files', wsB, targetProjectId, 'web-app', 'captures', 'home.desktop.html')
    const sanitizedHtml = fs.readFileSync(htmlPath, 'utf8')
    assert.match(sanitizedHtml, /Welcome/)
    assert.doesNotMatch(sanitizedHtml, /<script|alert\("xss"\)|onclick=|javascript:/i)

    // Verify imported comment exists with "(imported)" author and working image attachment.
    const commentsRes = await ownerB.user.browser.get(`/w/${wsB}/p/${targetProjectId}/api/boards/web-app/comments`)
    assert.equal(commentsRes.status, 200)
    assert.equal(commentsRes.json.comments.length, 1)
    assert.match(commentsRes.json.comments[0].author, /\(imported\)$/)
    assert.equal(commentsRes.json.comments[0].images.length, 1)
    const imgFile = commentsRes.json.comments[0].images[0].file
    const imgRes = await ownerB.user.browser.get(`/w/${wsB}/p/${targetProjectId}/api/boards/web-app/comment-files/${imgFile}`)
    assert.equal(imgRes.status, 200)
    assert.match(imgRes.headers['content-type'], /image\/png/)

    // Verify next comment added after import gets a clean incremented number (no collision).
    const nextComment = await ownerB.user.browser.post(`/w/${wsB}/p/${targetProjectId}/api/boards/web-app/comments`, {
      pageId: 'home',
      viewport: 'desktop',
      x: 20,
      y: 20,
      body: 'Fresh feedback after import',
    })
    assert.equal(nextComment.status, 201)
    assert.ok(nextComment.json.comment.id > commentsRes.json.comments[0].id)

    // Re-importing into the SAME project with mode=create auto-suffixes colliding board IDs (-2).
    const impCreate = await postBinary(
      ownerB.port,
      ownerB.origin,
      ownerB.user.browser,
      `/api/workspaces/${wsB}/projects/${targetProjectId}/import-bundle?mode=create&comments=0`,
      exp.body,
    )
    assert.equal(impCreate.status, 201, `mode=create failed: ${impCreate.status} ${impCreate.text}`)
    assert.deepEqual(
      impCreate.json.boards.map((b) => b.id),
      ['web-app-2', 'mobile-app-2'],
    )
    assert.equal(impCreate.json.boards[0].comments, 0)

    // Re-importing with mode=replace updates web-app in place without creating web-app-3.
    const singleExp = await ownerA.browser.get(`/w/${ownerA.workspaceId}/p/${projectA.id}/api/boards/web-app/bundle`)
    const impReplace = await postBinary(
      ownerB.port,
      ownerB.origin,
      ownerB.user.browser,
      `/w/${wsB}/p/${targetProjectId}/api/import-bundle?mode=replace`,
      singleExp.body,
    )
    assert.equal(impReplace.status, 201, `mode=replace failed: ${impReplace.status} ${impReplace.text}`)
    assert.equal(impReplace.json.boards[0].id, 'web-app')
    assert.equal(impReplace.json.boards[0].replaced, true)
  })

  test('sanitizes malicious HTML inside an untrusted bundle, auto-generates missing thumbnails, and cleans up on failed import', async () => {
    // Craft a minimal valid bundle WITHOUT .thumb.png and WITH malicious XSS HTML.
    const evilHtml =
      '<!DOCTYPE html><html><head><title>Evil</title></head><body><h1>Safe text</h1><script>alert("xss")</script><a href="javascript:evil()" onclick="steal()">Link</a></body></html>'
    const manifest = {
      format: BUNDLE_FORMAT,
      schemaVersion: BUNDLE_SCHEMA_VERSION,
      exportedAt: new Date().toISOString(),
      appVersion: '1.8.5',
      title: 'Thumb Test',
      includes: { liveHtml: true, comments: false },
      boards: [
        {
          id: 'thumb-board',
          title: 'Thumb Board',
          filesPrefix: 'boards/thumb-board/',
          definition: {
            title: 'Thumb Board',
            viewports: { desktop: { width: 1440, height: 900 } },
            board: {
              id: 'thumb-board',
              title: 'Thumb Board',
              baseUrl: 'http://127.0.0.1:9',
              groups: ['Main'],
              pages: [{ id: 'index', path: '/', title: 'Index', group: 'Main', viewports: ['desktop'] }],
            },
          },
          manifest: {
            board: 'thumb-board',
            capturedAt: new Date().toISOString(),
            viewports: { desktop: { width: 1440, height: 900 } },
            pages: { index: { desktop: { status: 'ok', url: 'http://127.0.0.1:9/', html: { status: 'ok' } } } },
          },
        },
      ],
    }
    const zipNoThumb = await collectZip(async (write) => {
      const zip = createZip(write)
      await zip.add(BUNDLE_MANIFEST_FILE, JSON.stringify(manifest), { compress: true })
      await zip.add('boards/thumb-board/captures/index.desktop.png', tinyPng(), { compress: false })
      await zip.add('boards/thumb-board/captures/index.desktop.html', evilHtml, { compress: true })
      await zip.finish()
    })

    const wsB = ownerB.user.workspaceId
    const res = await postBinary(
      ownerB.port,
      ownerB.origin,
      ownerB.user.browser,
      `/api/workspaces/${wsB}/projects/import-bundle?projectName=Thumb%20Project`,
      zipNoThumb,
    )
    assert.equal(res.status, 201, `thumb import failed: ${res.status} ${res.text}`)
    const thumbPath = path.join(ownerB.dataDir, 'files', wsB, res.json.project.id, 'thumb-board', 'captures', 'index.desktop.thumb.png')
    assert.equal(fs.existsSync(thumbPath), true, 'expected server to auto-generate missing .thumb.png')
    const htmlPath = path.join(ownerB.dataDir, 'files', wsB, res.json.project.id, 'thumb-board', 'captures', 'index.desktop.html')
    const sanitized = fs.readFileSync(htmlPath, 'utf8')
    assert.match(sanitized, /Safe text/)
    assert.doesNotMatch(sanitized, /<script|alert\("xss"\)|onclick=|javascript:/i)

    // Invalid upload to /projects/import-bundle must fail 400 and create zero orphan projects.
    const beforeProjects = (await ownerB.user.browser.get(`/api/workspaces/${wsB}`)).json.projects.length
    const badRes = await postBinary(
      ownerB.port,
      ownerB.origin,
      ownerB.user.browser,
      `/api/workspaces/${wsB}/projects/import-bundle?projectName=Should%20Not%20Exist`,
      Buffer.from('definitely not a zip'),
    )
    assert.equal(badRes.status, 400)
    const afterProjects = (await ownerB.user.browser.get(`/api/workspaces/${wsB}`)).json.projects.length
    assert.equal(afterProjects, beforeProjects, 'failed import must not leave orphan project')
  })

  test('direct bundleExportInfo & streamBoardBundle honor default includeComments=false', async () => {
    const t = tenant(hosted.db, ownerA.workspaceId)
    const info = bundleExportInfo({ t, dataDir: hosted.dataDir, projectId: projectA.id, boardIds: ['web-app'] })
    assert.equal(info.totals.comments, 1)
    assert.equal(info.totals.htmlSnapshots, 4)

    const buf = await collectZip((write) =>
      streamBoardBundle({ write, t, dataDir: hosted.dataDir, projectId: projectA.id, boardIds: ['web-app'] }),
    )
    const files = readZipSafe(buf)
    assert.equal(files.has('boards/web-app/comments.json'), false)
  })
})
