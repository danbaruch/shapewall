// `shapewall import <dir>`: ingests externally produced PNG screenshots (and
// optional thumbnails, live HTML, element maps, and manifest metadata) into a
// board's capture folder (local or solo engine) and optionally pushes to a
// hosted project.

import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { after, test } from 'node:test'
import { PNG } from 'pngjs'
import { importCaptures } from '../src/capture/import.js'
import { main } from '../src/cli.js'
import { loadConfig } from '../src/config.js'
import { quietSqliteWarning } from '../src/hosted/db.js'
import { soloOrigin } from '../src/hosted/solo/signin.js'
import { encodePng } from '../src/png.js'
import { createRemote } from '../src/remote/remote.js'
import { boardDir, captureFiles, capturesDir, readManifest, versionsDir } from '../src/store.js'
import { SAMPLE, sampleConfig, tempDir } from './helpers.js'
import { createProject, createToken, signUp, startHostedServer } from './hosted-helpers.js'

quietSqliteWarning()

const servers = []
after(async () => {
  for (const server of servers) await server.close()
})

function makePng(width, height, fill = [40, 120, 200]) {
  const pixels = Buffer.alloc(width * height * 3)
  for (let i = 0; i < width * height; i += 1) {
    pixels[i * 3] = fill[0]
    pixels[i * 3 + 1] = fill[1]
    pixels[i * 3 + 2] = fill[2]
  }
  return encodePng({ width, height, channels: 3, colorType: 2, pixels })
}

function writeProject(name, overrides = {}) {
  const dir = tempDir(name)
  const file = path.join(dir, 'shapewall.config.json')
  fs.writeFileSync(file, JSON.stringify({ ...structuredClone(SAMPLE), agentDocs: false, ...overrides }, null, 2))
  return { dir, file, config: loadConfig(file) }
}

test('imports PNG-only directory, generates thumbnails, and writes valid manifest', async () => {
  const config = sampleConfig('import-png-only')
  const src = tempDir('import-png-only-src')
  fs.writeFileSync(path.join(src, 'home.desktop.png'), makePng(120, 80, [10, 90, 180]))
  fs.writeFileSync(path.join(src, 'home.phone.png'), makePng(60, 100, [20, 100, 190]))
  fs.writeFileSync(path.join(src, 'pricing.desktop.png'), makePng(120, 80, [30, 110, 200]))
  fs.writeFileSync(path.join(src, 'pricing.phone.png'), makePng(60, 100, [40, 120, 210]))
  fs.writeFileSync(path.join(src, 'app.desktop.png'), makePng(120, 80, [50, 130, 220]))
  fs.writeFileSync(path.join(src, 'extra-unknown.desktop.png'), makePng(40, 40, [99, 99, 99]))

  const logs = []
  const result = await importCaptures({ config, dir: src, boardId: 'sample', log: (line) => logs.push(line) })

  assert.equal(result.ok, true)
  assert.equal(result.board, 'sample')
  assert.equal(result.imported, 5)
  assert.deepEqual(result.skipped, [])
  assert.deepEqual(result.unmatched, ['extra-unknown.desktop.png'])
  assert.ok(logs.some((line) => line.includes('extra-unknown.desktop.png')))

  const outDir = capturesDir(config, 'sample')
  const thumb = PNG.sync.read(fs.readFileSync(path.join(outDir, 'home.desktop.thumb.png')))
  assert.ok(thumb.width > 0 && thumb.width < 120)
  assert.ok(thumb.height > 0 && thumb.height < 80)

  const manifest = readManifest(config, 'sample')
  assert.equal(manifest.board, 'sample')
  assert.equal(manifest.pages.home.desktop.status, 'ok')
  assert.equal(manifest.pages.home.desktop.imported, true)
  assert.ok(manifest.pages.home.desktop.version)
  assert.equal(manifest.pages.app.desktop.status, 'ok')

  const files = captureFiles(config, config.boards[0])
  assert.equal(files.home.desktop.file, 'home.desktop.png')
  assert.equal(files.home.desktop.thumb, 'home.desktop.thumb.png')
  assert.equal(files.home.desktop.live, null)
})

test('imports optional thumb, html, elements.json, manifest metadata, and auto-detects captures/ subdir', async () => {
  const config = sampleConfig('import-sidecars')
  const bundleRoot = tempDir('import-sidecars-src')
  const src = path.join(bundleRoot, 'captures')
  fs.mkdirSync(src, { recursive: true })

  fs.writeFileSync(path.join(src, 'home.desktop.png'), makePng(80, 60, [10, 20, 30]))
  fs.writeFileSync(path.join(src, 'home.desktop.thumb.png'), makePng(22, 16, [10, 20, 30]))
  fs.writeFileSync(path.join(src, 'home.desktop.html'), '<!doctype html><html><body><h1>Home</h1></body></html>')
  fs.writeFileSync(
    path.join(src, 'home.desktop.elements.json'),
    JSON.stringify({ elements: [{ selector: 'h1', text: 'Home', box: { x: 0, y: 0, w: 80, h: 20 } }] }),
  )
  fs.writeFileSync(
    path.join(src, 'manifest.json'),
    JSON.stringify({
      pages: {
        home: {
          desktop: {
            url: 'https://example.test/',
            finalUrl: 'https://example.test/welcome',
            httpStatus: 200,
            ms: 420,
            links: ['pricing', 'unknown-page'],
            html: { images: 3, fonts: 1, colorScheme: 'light' },
            secretField: 'must-not-be-copied',
          },
        },
      },
    }),
  )

  // Pass parent bundleRoot; importCaptures should detect bundleRoot/captures automatically.
  const result = await importCaptures({ config, dir: bundleRoot, boardId: 'sample' })
  assert.equal(result.imported, 1)
  assert.equal(result.sourceDir, fs.realpathSync(src))
  assert.equal(result.shots[0].thumbGenerated, false)
  assert.equal(result.shots[0].html, true)
  assert.equal(result.shots[0].elements, true)

  const outDir = capturesDir(config, 'sample')
  const thumb = PNG.sync.read(fs.readFileSync(path.join(outDir, 'home.desktop.thumb.png')))
  assert.equal(thumb.width, 22)
  assert.equal(thumb.height, 16)

  const manifest = readManifest(config, 'sample')
  const entry = manifest.pages.home.desktop
  assert.equal(entry.url, 'https://example.test/')
  assert.equal(entry.finalUrl, 'https://example.test/welcome')
  assert.equal(entry.httpStatus, 200)
  assert.equal(entry.ms, 420)
  assert.deepEqual(entry.links, ['pricing'])
  assert.equal(entry.html.status, 'ok')
  assert.equal(entry.html.images, 3)
  assert.equal(entry.html.elements, 1)
  assert.equal(entry.secretField, undefined)

  const files = captureFiles(config, config.boards[0])
  assert.equal(files.home.desktop.live, 'home.desktop.html')
  assert.equal(files.home.desktop.elements, 'home.desktop.elements.json')
})

test('re-import archives previous shots into versions/ and partial import preserves untouched pages', async () => {
  const config = sampleConfig('import-versions')
  const src1 = tempDir('import-versions-src1')
  fs.writeFileSync(path.join(src1, 'home.desktop.png'), makePng(64, 48, [10, 10, 10]))
  fs.writeFileSync(path.join(src1, 'pricing.desktop.png'), makePng(64, 48, [20, 20, 20]))

  await importCaptures({ config, dir: src1, boardId: 'sample' })
  const firstManifest = readManifest(config, 'sample')
  const firstHomeVersion = firstManifest.pages.home.desktop.version
  const firstPricingVersion = firstManifest.pages.pricing.desktop.version

  // Second import updates only `home` via --only; `pricing` stays untouched.
  const src2 = tempDir('import-versions-src2')
  fs.writeFileSync(path.join(src2, 'home.desktop.png'), makePng(96, 48, [200, 10, 10]))
  fs.writeFileSync(path.join(src2, 'pricing.desktop.png'), makePng(96, 48, [200, 20, 20]))

  const second = await importCaptures({ config, dir: src2, boardId: 'sample', only: ['home'] })
  assert.equal(second.imported, 1)
  assert.deepEqual(second.unmatched, [])

  const updated = readManifest(config, 'sample')
  assert.notEqual(updated.pages.home.desktop.version, firstHomeVersion)
  assert.equal(updated.pages.pricing.desktop.version, firstPricingVersion)

  const vDir = versionsDir(config, 'sample')
  const archivedPng = path.join(vDir, `home.desktop.${firstHomeVersion}.png`)
  assert.equal(fs.existsSync(archivedPng), true, 'previous home.desktop shot should be archived in versions/')

  const outDir = capturesDir(config, 'sample')
  assert.equal(PNG.sync.read(fs.readFileSync(path.join(outDir, 'home.desktop.png'))).width, 96)
  assert.equal(PNG.sync.read(fs.readFileSync(path.join(outDir, 'pricing.desktop.png'))).width, 64)
})

test('non-default --env import writes env captures and computes pixel diffs against default', async () => {
  const config = sampleConfig('import-env', {
    baseUrl: undefined,
    environments: [
      { id: 'staging', baseUrl: 'https://staging.example.test' },
      { id: 'production', baseUrl: 'https://prod.example.test' },
    ],
  })
  const stagingSrc = tempDir('import-env-staging')
  const prodSrc = tempDir('import-env-prod')
  fs.writeFileSync(path.join(stagingSrc, 'home.desktop.png'), makePng(40, 40, [0, 0, 255]))
  fs.writeFileSync(path.join(prodSrc, 'home.desktop.png'), makePng(40, 40, [255, 0, 0]))

  await importCaptures({ config, dir: stagingSrc, boardId: 'sample' })
  const prodRes = await importCaptures({ config, dir: prodSrc, boardId: 'sample', envId: 'production' })

  assert.equal(prodRes.env, 'production')
  assert.equal(fs.existsSync(path.join(capturesDir(config, 'sample', 'production'), 'home.desktop.png')), true)
  const diffDir = path.join(boardDir(config, 'sample'), 'diffs', 'staging_production')
  assert.equal(fs.existsSync(path.join(diffDir, 'home.desktop.png')), true)
})

test('rejects symlinks, corrupt PNGs, decompression bombs, self-import, and empty matches without clobbering existing captures', async () => {
  const config = sampleConfig('import-security')
  const goodSrc = tempDir('import-security-good')
  fs.writeFileSync(path.join(goodSrc, 'home.desktop.png'), makePng(48, 32, [10, 200, 10]))
  await importCaptures({ config, dir: goodSrc, boardId: 'sample' })
  const beforeVersion = readManifest(config, 'sample').pages.home.desktop.version

  // 1. Symlink rejected without touching live board
  const symSrc = tempDir('import-security-sym')
  fs.symlinkSync(path.join(goodSrc, 'home.desktop.png'), path.join(symSrc, 'home.desktop.png'))
  await assert.rejects(() => importCaptures({ config, dir: symSrc, boardId: 'sample' }), /symlinks are not allowed/i)

  // 2. Corrupt PNG rejected atomically (even if another shot in the same folder is valid)
  const badSrc = tempDir('import-security-corrupt')
  fs.writeFileSync(path.join(badSrc, 'home.desktop.png'), makePng(64, 32, [255, 0, 0]))
  fs.writeFileSync(path.join(badSrc, 'pricing.desktop.png'), Buffer.from('not-a-png-file'))
  await assert.rejects(() => importCaptures({ config, dir: badSrc, boardId: 'sample' }), /not a valid PNG/i)

  // 3. Decompression bomb header (10000 x 10000 = 100M pixels > 50M cap) rejected before inflate
  const bombSrc = tempDir('import-security-bomb')
  const fakeHeader = Buffer.alloc(32)
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(fakeHeader, 0)
  fakeHeader.writeUInt32BE(13, 8)
  fakeHeader.write('IHDR', 12)
  fakeHeader.writeUInt32BE(10000, 16)
  fakeHeader.writeUInt32BE(10000, 20)
  fs.writeFileSync(path.join(bombSrc, 'home.desktop.png'), fakeHeader)
  await assert.rejects(() => importCaptures({ config, dir: bombSrc, boardId: 'sample' }), /pixel limit/i)

  // 4. Self-import rejected
  await assert.rejects(() => importCaptures({ config, dir: capturesDir(config, 'sample'), boardId: 'sample' }), /own captures folder/i)

  // 5. Folder with no matching PNGs rejected cleanly
  const emptySrc = tempDir('import-security-empty')
  fs.writeFileSync(path.join(emptySrc, 'wrong-name.png'), makePng(20, 20))
  await assert.rejects(() => importCaptures({ config, dir: emptySrc, boardId: 'sample' }), /No matching screenshots found/i)

  // Existing board capture is completely intact after all failed attempts.
  assert.equal(readManifest(config, 'sample').pages.home.desktop.version, beforeVersion)
  assert.equal(PNG.sync.read(fs.readFileSync(path.join(capturesDir(config, 'sample'), 'home.desktop.png'))).width, 48)
})

test('CLI `shapewall import` writes into solo engine board folder via boardHome', async () => {
  const project = writeProject('import-solo-engine')
  const engineDir = path.join(project.config.outputDir, '.engine')
  const hosted = await startHostedServer('import-solo-engine-srv', {
    dataDir: engineDir,
    origin: (port) => soloOrigin('Import solo', port),
    solo: {
      signIn: 'local',
      config: project.config,
      configPath: project.file,
      ownerName: 'Robin Tester',
    },
  })
  servers.push(hosted)

  const src = tempDir('import-solo-src')
  fs.writeFileSync(path.join(src, 'home.desktop.png'), makePng(100, 60, [15, 160, 90]))

  const stdout = []
  const stderr = []
  const code = await main(['import', src, '--config', project.file, '--json'], {
    out: (line) => stdout.push(line),
    err: (line) => stderr.push(line),
  })
  assert.equal(code, 0)
  const payload = JSON.parse(stdout.join('\n'))
  assert.equal(payload.ok, true)
  assert.equal(payload.totals.imported, 1)
  assert.ok(payload.dir.includes(path.join('.engine', 'files')), `expected solo engine dir, got: ${payload.dir}`)
  assert.equal(fs.existsSync(path.join(payload.dir, 'home.desktop.png')), true)
  assert.equal(fs.existsSync(path.join(payload.dir, 'home.desktop.thumb.png')), true)
})

test('CLI `shapewall import --push --remote` ingests locally and pushes full board and --only pages to hosted server', async () => {
  const hosted = await startHostedServer('import-remote-push')
  servers.push(hosted)
  const owner = await signUp(hosted, { handle: 'ava', displayName: 'Ava' })
  const proj = await createProject(owner, owner.workspaceId, 'Import Demo')
  const token = await createToken(owner, owner.workspaceId, proj.id, ['read', 'reply', 'status', 'resolve', 'push'])
  const tokenFile = path.join(tempDir('import-token'), 'token')
  fs.writeFileSync(tokenFile, `${token}\n`, { mode: 0o600 })

  const project = writeProject('import-remote-proj')
  const src1 = tempDir('import-remote-src1')
  fs.writeFileSync(path.join(src1, 'home.desktop.png'), makePng(70, 50, [20, 40, 200]))
  fs.writeFileSync(path.join(src1, 'pricing.desktop.png'), makePng(70, 50, [40, 180, 60]))

  const out1 = []
  const err1 = []
  const code1 = await main(['import', src1, '--config', project.file, '--remote', hosted.origin, '--token-file', tokenFile, '--json'], {
    out: (line) => out1.push(line),
    err: (line) => err1.push(line),
  })
  assert.equal(code1, 0)
  const json1 = JSON.parse(out1.join('\n'))
  assert.equal(json1.totals.imported, 2)
  assert.ok(json1.pushed?.url)
  assert.ok(json1.pushed?.files >= 4)

  const remote = createRemote({ origin: hosted.origin, token })
  const hostedHome1 = await remote.download(`${hosted.origin}/api/v1/boards/sample/files/captures/home.desktop.png`)
  assert.equal(hostedHome1.readUInt32BE(16), 70)

  // Now do a targeted `--only home --push` update and verify only `home` changed on hosted.
  const src2 = tempDir('import-remote-src2')
  fs.writeFileSync(path.join(src2, 'home.desktop.png'), makePng(112, 50, [220, 40, 40]))
  const out2 = []
  const err2 = []
  const code2 = await main(
    ['import', src2, '--config', project.file, '--only', 'home', '--push', '--remote', hosted.origin, '--token-file', tokenFile, '--json'],
    { out: (line) => out2.push(line), err: (line) => err2.push(line) },
  )
  assert.equal(code2, 0)
  const json2 = JSON.parse(out2.join('\n'))
  assert.equal(json2.totals.imported, 1)
  assert.ok(json2.pushed?.files >= 2)

  const hostedHome2 = await remote.download(`${hosted.origin}/api/v1/boards/sample/files/captures/home.desktop.png`)
  const hostedPricing2 = await remote.download(`${hosted.origin}/api/v1/boards/sample/files/captures/pricing.desktop.png`)
  assert.equal(hostedHome2.readUInt32BE(16), 112)
  assert.equal(hostedPricing2.readUInt32BE(16), 70)
})
