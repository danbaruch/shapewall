// 2.0.0 (plan R5b): once the solo engine holds the project, every command
// works on the engine's board or says why it cannot, never on the stale 1.x
// files. Here with the engine stopped (the database a migration made); the
// running engine is test/contract-1x.test.js.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { main } from '../src/cli.js'
import { loadConfig } from '../src/config.js'
import { boardHome } from '../src/cli/board-home.js'
import { engineMode } from '../src/cli/engine-mode.js'
import { autoMigrate } from '../src/cli/serve-command.js'
import { quietSqliteWarning } from '../src/hosted/db.js'
import { createJourney } from '../src/journeys.js'
import { createComment } from '../src/store.js'
import { startEngineHeadless } from '../src/hosted/ops-cli.js'
import { engineTarget } from '../src/engine-target.js'
import { SAMPLE, isolatedEnv, tempDir } from './helpers.js'
import { b64, solidPng } from './comment-media-fixtures.js'

quietSqliteWarning()
const CLI = fileURLToPath(new URL('../bin/shapewall.js', import.meta.url))
const ENV = isolatedEnv('engine-everywhere-env', { SHAPEWALL_USER_NAME: 'Robin Tester' })

async function migratedProject(name, { image = false } = {}) {
  const dir = tempDir(name)
  const file = path.join(dir, 'shapewall.config.json')
  fs.writeFileSync(file, JSON.stringify({ ...structuredClone(SAMPLE), title: 'Everywhere Notes' }, null, 2))
  const config = loadConfig(file)
  const board = config.boards[0]
  await createComment(config, board, {
    pageId: 'home',
    viewport: 'desktop',
    x: 10,
    y: 10,
    body: 'Bigger logo',
    author: 'Robin',
    ...(image ? { images: [{ name: 'shot.png', mediaType: 'image/png', data: b64(solidPng(8, 8)) }] } : {}),
  })
  await createJourney(config, board, { name: 'Upgrade from 1x', steps: ['pricing', 'app'] })
  const lines = []
  assert.equal((await autoMigrate(config, (line) => lines.push(line), { env: ENV })).migrated, true, lines.join('\n'))
  const home = (await boardHome(config, { env: ENV })).config
  return { config, board, file, home }
}

async function cli(argv) {
  const lines = []
  const errs = []
  try {
    const code = await main(argv, { out: (line) => lines.push(String(line)), err: (line) => errs.push(String(line)) })
    return { code, out: lines.join('\n'), err: errs.join('\n') }
  } catch (error) {
    return { code: 1, out: lines.join('\n'), err: `${errs.join('\n')}\n${error.message}` }
  }
}

test('engine stopped: comments, watch and mcp start it for themselves and stop it after; legacy keeps the 1.x files', async () => {
  const { config, file } = await migratedProject('everywhere-rest')
  // Without a start (an agent's own process has none): a refusal that says what to do.
  for (const command of ['comments', 'watch', 'mcp'])
    await assert.rejects(
      engineMode(command, { config: file }, { env: ENV }),
      /migrated to the solo engine|not running\. Start it with shapewall serve/,
    )
  // Legacy: the 1.x files, which refuse a board the migration moved.
  await assert.rejects(
    engineMode('comments', { config: file }, { env: { ...ENV, SHAPEWALL_ENGINE: 'legacy' } }),
    /migrated to the solo engine/,
  )

  // The CLI: the engine starts headless, answers with the moved comment in the 1.x shape, and stops.
  const listed = await cli(['comments', 'list', '--config', file, '--json'])
  assert.equal(listed.code, 0, listed.err)
  assert.deepEqual(
    JSON.parse(listed.out).comments.map((item) => item.body),
    ['Bigger logo'],
  )
  assert.match(listed.err, /Solo engine: started for this command at http:\/\/[a-z0-9-]+\.shapewall\.localhost:\d+/)
  assert.equal(engineTarget(config), null, 'stopped again when the command ended')

  // An agent's own process never starts it.
  for (const command of ['comments', 'mcp'])
    await assert.rejects(
      engineMode(command, { config: file }, { env: { ...ENV, SHAPEWALL_NO_ENGINE: '1' }, startEngine: startEngineHeadless }),
      /migrated to the solo engine|not running/,
    )

  // mcp and watch: the engine runs as long as they do, with the command's own token.
  for (const command of ['mcp', 'watch']) {
    const flags = { config: file }
    const mode = await engineMode(command, flags, { env: ENV, startEngine: startEngineHeadless })
    assert.ok(mode?.stop, `${command}: started its own engine`)
    assert.equal(flags.remote, mode.target.origin)
    assert.ok(engineTarget(config, { which: command === 'watch' ? 'watch' : 'cli' }), `${command}: the engine answers`)
    await mode.stop()
    assert.equal(engineTarget(config), null, `${command}: stopped after`)
  }

  // One already running (started by another command or by serve): used, not started again.
  const running = await startEngineHeadless(config, { env: ENV })
  try {
    const flags = { config: file }
    const mode = await engineMode('comments', flags, { env: ENV, startEngine: startEngineHeadless })
    assert.equal(mode.stop, null, 'attached, so not ours to stop')
    assert.equal(flags.remote, engineTarget(config).origin)
  } finally {
    await running.stop()
  }
})

test("export: the engine's comments through its token API (started for the command), its captures with --no-comments", async () => {
  const { config, file } = await migratedProject('everywhere-export', { image: true })
  // Without a start: still the refusal.
  await assert.rejects(engineMode('export', { config: file }, { env: ENV }), /holds this project's comments.*--no-comments/)

  const out = path.join(config.dir, 'exported')
  const run = await cli(['export', '--config', file, '--out', out])
  assert.equal(run.code, 0, run.err)
  const exported = JSON.parse(fs.readFileSync(path.join(out, 'data', 'boards', 'sample', 'comments.json'), 'utf8')).comments
  assert.deepEqual(
    exported.map((comment) => [comment.body, comment.pageId, comment.status]),
    [['Bigger logo', 'home', 'open']],
  )
  const view = JSON.parse(fs.readFileSync(path.join(out, 'data', 'boards', 'sample.json'), 'utf8'))
  assert.deepEqual(view.commentCounts, { home: { open: 1, resolved: 0 } })
  // The image, read from the engine under the name the comment lists.
  const [image] = exported[0].images
  assert.match(image.file, /^[a-f0-9]{24}\.png$/)
  assert.ok(fs.statSync(path.join(out, 'data', 'boards', 'sample', 'comment-files', image.file)).size > 0)
  assert.equal(engineTarget(config), null, 'the engine stopped after the export')

  const bare = path.join(config.dir, 'exported-bare')
  const captures = await cli(['export', '--config', file, '--no-comments', '--out', bare])
  assert.equal(captures.code, 0, captures.err)
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(bare, 'data', 'boards', 'sample', 'comments.json'), 'utf8')).comments, [])
})

test("journeys and variants read the engine's board folder; github goes to the engine", async () => {
  const { board, file, home } = await migratedProject('everywhere-folders')
  // Only in the engine's folder: proves the command reads there, not .shapewall/<board>/.
  await createJourney(home, board, { name: 'Made on the engine', steps: ['home', 'pricing'] })
  const listed = await cli(['journeys', '--config', file, '--json'])
  assert.equal(listed.code, 0, listed.err)
  const names = JSON.parse(listed.out).journeys.map((journey) => journey.name)
  assert.ok(names.includes('Upgrade from 1x'), names.join(', '))
  assert.ok(names.includes('Made on the engine'), names.join(', '))

  const variants = await cli(['variant', 'list', '--config', file, '--json'])
  assert.equal(variants.code, 0, variants.err)
  assert.deepEqual(JSON.parse(variants.out).variants, [])

  const github = await cli(['github', 'issue', '1', '--config', file])
  assert.notEqual(github.code, 0)
  // The engine's comment, found (test/github-engine.test.js has the whole flow): only GitHub is not set up here.
  assert.match(github.err, /Solo engine: started for this command/)
  assert.match(github.err, /GitHub/)
  assert.doesNotMatch(github.err, /works on the 1\.x board files/)
})

test('share --remote stays refused on an engine board', async () => {
  const { file } = await migratedProject('everywhere-share')
  const run = await cli(['share', '--config', file, '--remote', 'https://board.example.test', '--dry-run'])
  assert.notEqual(run.code, 0)
  assert.match(run.err, /lives in the solo engine now/)
})

test('an agent starts shapewall mcp with no serve running: the tools answer from the engine, and it stops with the session', async () => {
  const { config, file } = await migratedProject('everywhere-mcp')
  const client = new Client({ name: 'engine-everywhere', version: '1.0.0' })
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [CLI, 'mcp', '--config', file],
      cwd: config.dir,
      env: { ...process.env, ...ENV },
      stderr: 'pipe',
    }),
  )
  let closed = false
  try {
    const { tools } = await client.listTools()
    assert.ok(tools.some((tool) => tool.name === 'list_comments'))
    const listed = await client.callTool({ name: 'list_comments', arguments: {} })
    assert.match(JSON.stringify(listed.content), /Bigger logo/)
    assert.ok(engineTarget(config), 'the engine runs while the session does')
    await client.close()
    closed = true
    const until = Date.now() + 15000
    while (engineTarget(config) && Date.now() < until) await new Promise((resolve) => setTimeout(resolve, 100))
    assert.equal(engineTarget(config), null, 'the engine stopped with the session')
  } finally {
    if (!closed) await client.close()
  }
})

test('watch --no-claim on the engine hands out only dispatchable comments and claims nothing (IC4 B2b, B-20)', async () => {
  const { file } = await migratedProject('everywhere-noclaim')
  // B-20: the migrated 1.x comment (stamped as not the owner's, so a label) is not dispatchable: --no-claim hands out
  // nothing (before, it handed out every open comment, --exec included). It is not one of the owner's 1.x comments
  // either, so approve --imported has none; the owner sends such a comment from the board.
  const looked = await cli(['watch', '--once', '--no-claim', '--config', file])
  assert.equal(looked.code, 0, looked.err)
  assert.doesNotMatch(looked.err, /not with --remote/)
  assert.equal(looked.out.trim(), '')
  const approved = await cli(['comments', 'approve', '--imported', '--yes', '--config', file])
  assert.equal(approved.code, 0, approved.err)
  assert.match(approved.out, /No 1\.x comments wait for your OK/)
  const listed = await cli(['comments', 'list', '--config', file, '--json'])
  assert.equal(listed.code, 0, listed.err)
  assert.deepEqual(
    JSON.parse(listed.out).comments.map((item) => item.agentStatus),
    [null],
    'no agent status written',
  )
  // An explicit --remote is another server: still refused there, with a message that says so.
  const remote = await cli(['watch', '--once', '--no-claim', '--remote', 'http://127.0.0.1:9', '--board', 'sample'])
  assert.notEqual(remote.code, 0)
  assert.match(remote.err, /--no-claim works on this project's board only \(its solo engine or a 1\.x board\), not with --remote/)
})

test('F5: export excludes share-link guest comments and images by default; --include-guests opts in', async () => {
  const { openDatabase } = await import('../src/hosted/db.js')
  const { engineDir } = await import('../src/engine-folder.js')
  const { readSoloBinding } = await import('../src/hosted/solo/binding.js')
  const { config, file } = await migratedProject('everywhere-export-guests', { image: true })
  const db = await openDatabase(path.join(engineDir(config.outputDir), 'shapewall.db'))
  const bound = readSoloBinding(db)
  const at = new Date().toISOString()
  // Seed a share-link guest comment with an attached image in the engine database.
  db.prepare(
    `INSERT INTO shares (workspace_id, id, project_id, token_hash, name, mode, created_by, created_at, expires_at)
     VALUES (?, 'sh_guest1', ?, 'hash_guest1', 'Guest link', 'comment', ?, ?, '2099-01-01T00:00:00.000Z')`,
  ).run(bound.workspaceId, bound.projectId, db.prepare('SELECT id FROM users LIMIT 1').get().id, at)
  const guestImgFile = 'a'.repeat(24) + '.png'
  const guestImages = JSON.stringify([{ file: guestImgFile, name: 'guest.png', mediaType: 'image/png', bytes: 8, width: 8, height: 8 }])
  db.prepare(
    `INSERT INTO comments (workspace_id, project_id, board_id, number, page_id, viewport, x, y, body, author, author_share_id, status, images, created_at, updated_at)
     VALUES (?, ?, 'sample', 2, 'home', 'desktop', 20, 20, 'Untrusted guest note', 'Mallory', 'sh_guest1', 'open', ?, ?, ?)`,
  ).run(bound.workspaceId, bound.projectId, guestImages, at, at)
  db.prepare(
    `INSERT INTO comment_files (workspace_id, project_id, board_id, file, comment_number, reply_id, name, media_type, bytes, width, height, data, created_at)
     VALUES (?, ?, 'sample', ?, 2, NULL, 'guest.png', 'image/png', ?, 8, 8, ?, ?)`,
  ).run(bound.workspaceId, bound.projectId, guestImgFile, solidPng(8, 8).length, solidPng(8, 8), at)
  db.close()

  // Default export: guest comment and guest image are excluded.
  const outDefault = path.join(config.dir, 'exported-no-guests')
  const runDefault = await cli(['export', '--config', file, '--out', outDefault])
  assert.equal(runDefault.code, 0, runDefault.err)
  const defaultComments = JSON.parse(fs.readFileSync(path.join(outDefault, 'data', 'boards', 'sample', 'comments.json'), 'utf8')).comments
  assert.deepEqual(
    defaultComments.map((comment) => comment.body),
    ['Bigger logo'],
  )
  assert.equal(fs.existsSync(path.join(outDefault, 'data', 'boards', 'sample', 'comment-files', guestImgFile)), false)

  // Explicit --include-guests: guest comment and guest image are included.
  const outWithGuests = path.join(config.dir, 'exported-with-guests')
  const runWithGuests = await cli(['export', '--config', file, '--include-guests', '--out', outWithGuests])
  assert.equal(runWithGuests.code, 0, runWithGuests.err)
  const guestComments = JSON.parse(fs.readFileSync(path.join(outWithGuests, 'data', 'boards', 'sample', 'comments.json'), 'utf8')).comments
  assert.deepEqual(guestComments.map((comment) => comment.body).sort(), ['Bigger logo', 'Untrusted guest note'])
  assert.equal(fs.existsSync(path.join(outWithGuests, 'data', 'boards', 'sample', 'comment-files', guestImgFile)), true)
})

test('F7: shapewall open works on a 2.0 solo engine (running and stopped headless)', async (t) => {
  const { serveEngine } = await import('../src/hosted/solo/serve.js')
  const { startHosted } = await import('../src/hosted/server.js')
  const { config, file } = await migratedProject('everywhere-open')

  // Stopped engine: resolves comment #1 via headless start, reports running: false on default port, and cleans up.
  const stopped = await cli(['open', '--comment', '1', '--json', '--config', file])
  assert.equal(stopped.code, 0, stopped.err)
  const stoppedJson = JSON.parse(stopped.out)
  assert.equal(stoppedJson.running, false)
  assert.equal(stoppedJson.comment, 1)
  assert.equal(stoppedJson.viewport, 'desktop')
  assert.match(
    stoppedJson.url,
    /^http:\/\/[a-z0-9-]+\.shapewall\.localhost:4600\/w\/[^/]+\/p\/[^/]+\/\?board=sample&c=1&filter=all&vp=desktop$/,
  )
  assert.equal(engineTarget(config), null, 'headless engine stopped cleanly after open')

  // Running full serve: returns live *.shapewall.localhost:<port> URL with running: true.
  const handle = await serveEngine({ engine: 'hosted', config: file, port: 0, 'no-chat': true }, () => {}, {
    env: ENV,
    start: (options) => startHosted({ ...options, exitOnStop: false, handleSignals: false }),
  })
  t.after(() => handle.stop())
  const live = await cli(['open', '--comment', '1', '--json', '--config', file])
  assert.equal(live.code, 0, live.err)
  const liveJson = JSON.parse(live.out)
  assert.equal(liveJson.running, true)
  assert.equal(liveJson.comment, 1)
  assert.equal(liveJson.viewport, 'desktop')
  assert.ok(liveJson.url.startsWith(handle.origin), `expected ${liveJson.url} to start with ${handle.origin}`)
  assert.match(liveJson.url, /\?board=sample&c=1&filter=all&vp=desktop$/)
})

test('F9: headless shapewall mcp cleans up serve.lock on SIGINT', async () => {
  const { spawn } = await import('node:child_process')
  const { engineDir } = await import('../src/engine-folder.js')
  const { config, file } = await migratedProject('everywhere-mcp-sigint')
  const lockPath = path.join(engineDir(config.outputDir), 'serve.lock')
  const child = spawn(process.execPath, [CLI, 'mcp', '--config', file], {
    cwd: config.dir,
    env: { ...process.env, ...ENV },
    stdio: ['pipe', 'pipe', 'pipe'],
  })
  // Send an MCP initialize request and wait for the JSON-RPC response so we know runRemoteMcp is live.
  const ready = new Promise((resolve, reject) => {
    let buf = ''
    child.stdout.on('data', (chunk) => {
      buf += String(chunk)
      if (buf.includes('"id":1')) resolve()
    })
    child.once('exit', (code, signal) => reject(new Error(`mcp exited before ready (${code}, ${signal})`)))
  })
  child.stdin.write(
    `${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'test', version: '1.0.0' } } })}\n`,
  )
  await Promise.race([ready, new Promise((_, reject) => setTimeout(() => reject(new Error('mcp did not initialize')), 15000))])
  assert.ok(fs.existsSync(lockPath), 'headless mcp holds serve.lock')
  const exited = new Promise((resolve) => child.once('exit', (code, signal) => resolve({ code, signal })))
  child.kill('SIGINT')
  const status = await Promise.race([
    exited,
    new Promise((_, reject) => setTimeout(() => reject(new Error('mcp hung after SIGINT')), 10000)),
  ])
  assert.equal(status.code, 0, `expected clean exit 0, got ${JSON.stringify(status)}`)
  assert.equal(fs.existsSync(lockPath), false, 'serve.lock removed on SIGINT')
  assert.equal(engineTarget(config), null)
})

test('F10: concurrent headless CLI commands serialize cleanly and serve --open refuses headless', async () => {
  const { execFile } = await import('node:child_process')
  const { promisify } = await import('node:util')
  const { serveEngine } = await import('../src/hosted/solo/serve.js')
  const execFileAsync = promisify(execFile)
  const { config, file } = await migratedProject('everywhere-concurrent')
  const runChild = () =>
    execFileAsync(process.execPath, [CLI, 'comments', 'list', '--config', file, '--json'], {
      cwd: config.dir,
      env: { ...process.env, ...ENV },
      timeout: 25000,
    })
  const results = await Promise.all([runChild(), runChild(), runChild()])
  for (const res of results) {
    assert.deepEqual(
      JSON.parse(res.stdout).comments.map((item) => item.body),
      ['Bigger logo'],
    )
  }
  assert.equal(engineTarget(config), null, 'no leaked lock after concurrent headless calls')

  // Interactive serve --open refuses to attach to a long-lived headless engine.
  const headless = await startEngineHeadless(config, { env: ENV })
  try {
    await assert.rejects(
      serveEngine({ engine: 'hosted', config: file, open: true }, () => {}, { env: ENV }),
      /A headless solo engine is running for this project/,
    )
  } finally {
    await headless.stop()
  }
})

test('F11, F13d & F15: SHAPEWALL_REMOTE does not break export, SHAPEWALL_NO_ENGINE blocks 1.x fallback on fresh engine, export --no-comments works under NO_ENGINE, and --since filters engine comments', async (t) => {
  const { serveEngine } = await import('../src/hosted/solo/serve.js')
  const { startHosted } = await import('../src/hosted/server.js')
  const { config, file } = await migratedProject('everywhere-env-since')

  // F15: --since filters solo engine comments.
  const none = await cli(['comments', 'list', '--since', '2099-01-01', '--json', '--config', file])
  assert.equal(none.code, 0, none.err)
  assert.equal(JSON.parse(none.out).count, 0)
  assert.deepEqual(JSON.parse(none.out).comments, [])
  const some = await cli(['comments', 'list', '--since', '2020-01-01', '--json', '--config', file])
  assert.equal(some.code, 0, some.err)
  assert.equal(JSON.parse(some.out).count, 1)

  // F11: SHAPEWALL_REMOTE in env does not bypass engineMode for export.
  const savedRemote = process.env.SHAPEWALL_REMOTE
  process.env.SHAPEWALL_REMOTE = 'http://127.0.0.1:9'
  try {
    const outDir = path.join(config.dir, 'exported-with-env-remote')
    const exported = await cli(['export', '--config', file, '--out', outDir])
    assert.equal(exported.code, 0, exported.err)
    const rows = JSON.parse(fs.readFileSync(path.join(outDir, 'data', 'boards', 'sample', 'comments.json'), 'utf8')).comments
    assert.deepEqual(
      rows.map((comment) => comment.body),
      ['Bigger logo'],
    )
  } finally {
    if (savedRemote === undefined) delete process.env.SHAPEWALL_REMOTE
    else process.env.SHAPEWALL_REMOTE = savedRemote
  }

  // F13d: export --no-comments succeeds even when serve is running AND SHAPEWALL_NO_ENGINE=1.
  const handle = await serveEngine({ engine: 'hosted', config: file, port: 0, 'no-chat': true }, () => {}, {
    env: ENV,
    start: (options) => startHosted({ ...options, exitOnStop: false, handleSignals: false }),
  })
  t.after(() => handle.stop())
  const savedNoEngine = process.env.SHAPEWALL_NO_ENGINE
  process.env.SHAPEWALL_NO_ENGINE = '1'
  try {
    const bareOut = path.join(config.dir, 'exported-no-comments-agent')
    const bare = await cli(['export', '--no-comments', '--config', file, '--out', bareOut])
    assert.equal(bare.code, 0, bare.err)
  } finally {
    if (savedNoEngine === undefined) delete process.env.SHAPEWALL_NO_ENGINE
    else process.env.SHAPEWALL_NO_ENGINE = savedNoEngine
  }

  // F11: fresh 2.0 solo engine project (no MIGRATED-TO-2) refuses 1.x fallback under SHAPEWALL_NO_ENGINE=1.
  const freshDir = tempDir('everywhere-fresh-no-fallback')
  const freshFile = path.join(freshDir, 'shapewall.config.json')
  fs.writeFileSync(freshFile, JSON.stringify({ ...structuredClone(SAMPLE), title: 'Fresh Solo' }, null, 2))
  const freshConfig = loadConfig(freshFile)
  const freshHandle = await serveEngine({ engine: 'hosted', config: freshFile, port: 0, 'no-chat': true }, () => {}, {
    env: ENV,
    start: (options) => startHosted({ ...options, exitOnStop: false, handleSignals: false }),
  })
  await freshHandle.stop()
  process.env.SHAPEWALL_NO_ENGINE = '1'
  try {
    const blocked = await cli(['comments', 'add', '--page', 'home', '--body', 'No split brain', '--config', freshFile])
    assert.notEqual(blocked.code, 0)
    assert.equal(fs.existsSync(path.join(freshConfig.outputDir, 'sample', 'comments.json')), false)
  } finally {
    if (savedNoEngine === undefined) delete process.env.SHAPEWALL_NO_ENGINE
    else process.env.SHAPEWALL_NO_ENGINE = savedNoEngine
  }
})

test('E2E-1: solo owner CLI and MCP can set comment status working/done/clear without missing_scope', async (t) => {
  const { serveEngine } = await import('../src/hosted/solo/serve.js')
  const { startHosted } = await import('../src/hosted/server.js')
  const { config, file } = await migratedProject('everywhere-owner-status')
  const handle = await serveEngine({ engine: 'hosted', config: file, port: 0, 'no-chat': true }, () => {}, {
    env: ENV,
    start: (options) => startHosted({ ...options, exitOnStop: false, handleSignals: false }),
  })
  t.after(() => handle.stop())

  // CLI comments status working -> done -> clear works with solo cli.token.
  const working = await cli(['comments', 'status', '1', 'working', '--config', file, '--json'])
  assert.equal(working.code, 0, working.err)
  assert.equal(JSON.parse(working.out).comment.agentStatus, 'working')

  const done = await cli(['comments', 'status', '1', 'done', '--config', file, '--json'])
  assert.equal(done.code, 0, done.err)
  assert.equal(JSON.parse(done.out).comment.agentStatus, 'done')

  const cleared = await cli(['comments', 'status', '1', 'clear', '--config', file, '--json'])
  assert.equal(cleared.code, 0, cleared.err)
  assert.equal(JSON.parse(cleared.out).comment.agentStatus, null)

  // MCP set_comment_status("working") -> "done" works against the live solo engine.
  const client = new Client({ name: 'everywhere-status-mcp', version: '1.0.0' })
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [CLI, 'mcp', '--config', file],
      cwd: config.dir,
      env: { ...process.env, ...ENV },
      stderr: 'pipe',
    }),
  )
  t.after(() => client.close())
  const mcpWorking = await client.callTool({ name: 'set_comment_status', arguments: { id: 1, agentStatus: 'working' } })
  assert.ok(!mcpWorking.isError, mcpWorking.content?.[0]?.text)
  assert.equal(JSON.parse(mcpWorking.content[0].text).agentStatus, 'working')
  const mcpDone = await client.callTool({ name: 'set_comment_status', arguments: { id: 1, agentStatus: 'done' } })
  assert.ok(!mcpDone.isError, mcpDone.content?.[0]?.text)
  assert.equal(JSON.parse(mcpDone.content[0].text).agentStatus, 'done')
})
