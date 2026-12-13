// `shapewall serve`: starts the solo engine, adopts initial captures written
// before the first start (`init -> capture -> serve`), and points `boardHome`
// at the engine's board folders once it holds the project.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { loadConfig } from '../src/config.js'
import { serveCommand } from '../src/cli/serve-command.js'
import { boardHome } from '../src/cli/board-home.js'
import { engineDir } from '../src/engine-folder.js'
import { quietSqliteWarning } from '../src/hosted/db.js'
import { startHosted } from '../src/hosted/server.js'
import { serveEngine } from '../src/hosted/solo/serve.js'
import { share } from '../src/remote/share.js'
import { SAMPLE, isolatedEnv, tempDir } from './helpers.js'

quietSqliteWarning()
const ENV = isolatedEnv('serve-command-env', { SHAPEWALL_USER_NAME: 'Robin Tester' })
const noExit = (options) => startHosted({ ...options, exitOnStop: false })

function project(name) {
  const dir = tempDir(name)
  const file = path.join(dir, 'shapewall.config.json')
  fs.writeFileSync(file, JSON.stringify({ ...structuredClone(SAMPLE), title: 'Serve Notes' }, null, 2))
  return loadConfig(file)
}

test('serveCommand: runs preflight and starts the solo engine', async () => {
  const config = project('serve-start')
  const calls = []
  const preflight = async (flags) => calls.push(['preflight', flags])
  const startEngine = async (flags) => {
    calls.push(['start', flags])
    return 'handle'
  }
  const flags = { config: config.file }
  assert.equal(await serveCommand(flags, () => {}, { env: ENV, preflight, startEngine }), 'handle')
  assert.deepEqual(calls, [
    ['preflight', flags],
    ['start', flags],
  ])
})

test('first serve adopts initial captures into the solo engine and boardHome points there afterwards', async () => {
  const config = project('serve-adopt')
  const boardId = config.boards[0].id
  const capDir = path.join(config.outputDir, boardId, 'captures')
  fs.mkdirSync(capDir, { recursive: true })
  fs.writeFileSync(path.join(capDir, 'manifest.json'), JSON.stringify({ capturedAt: '2026-12-12T00:00:00Z', pages: {} }))
  fs.writeFileSync(path.join(capDir, 'home.desktop.png'), 'png')

  assert.equal((await boardHome(config)).engine, false, 'before first serve: project outputDir')

  const handle = await serveEngine({ config: config.file, port: 0, 'no-chat': true }, () => {}, { env: ENV, start: noExit })
  try {
    const home = await boardHome(config)
    assert.equal(home.engine, true)
    assert.ok(home.config.outputDir.startsWith(path.join(engineDir(config.outputDir), 'files') + path.sep))
    assert.match(path.relative(engineDir(config.outputDir), home.config.outputDir), /^files[/\\]ws_[a-f0-9]{24}[/\\]pr_[a-f0-9]{24}$/)
    assert.ok(fs.existsSync(path.join(home.config.outputDir, boardId, 'captures', 'home.desktop.png')), 'initial capture adopted')
    assert.equal(fs.existsSync(capDir), false, 'initial capture moved out of top-level board folder')
  } finally {
    await handle.stop()
  }

  await assert.rejects(
    share({ config: config.file, remote: 'https://board.example.test', 'dry-run': true }, () => {}, { env: ENV }),
    /lives in the solo engine/,
  )
})
