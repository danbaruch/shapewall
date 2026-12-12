import { execFile } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { promisify } from 'node:util'
import { ROOT_DIR } from './helpers.js'

// CI runs one test file at a time and creates a fresh directory for each shard.
// Publish only a finished export. Every suite gets its own data and browser state.
export async function prepareDemo(out) {
  const root = process.env.SHAPEWALL_TEST_FIXTURES
  const fixture = root && path.join(root, 'lumen')
  if (!fixture || !fs.existsSync(fixture)) {
    const target = fixture ? fs.mkdtempSync(path.join(root, 'building-')) : out
    await promisify(execFile)(process.execPath, [path.join(ROOT_DIR, 'scripts', 'demo-export.js'), target, '--app', 'lumen'], {
      cwd: ROOT_DIR,
      maxBuffer: 16 * 1024 * 1024,
    })
    if (!fixture) return
    fs.renameSync(target, fixture)
  }
  fs.cpSync(fixture, out, { recursive: true })
}
