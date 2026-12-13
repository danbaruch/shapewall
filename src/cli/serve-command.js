// `shapewall serve`: starts the solo engine for this project.
// Initial captures written before the first `serve` (`init` -> `capture` -> `serve`)
// are adopted automatically when the solo engine mounts the project.

import path from 'node:path'
import { loadConfig } from '../config.js'
import { engineDir } from '../engine-folder.js'
import { isLockLive, readLock } from '../lock.js'

const engineRunning = (config) => isLockLive(readLock(path.join(engineDir(config.outputDir), 'serve.lock')))

// startEngine: src/cli.js hands in the engine's start (src/hosted/ops-cli.js serveEngine), the one place core loads it;
// preflight its cheap checks (the flags, the port free now: preflightEngine).
export async function serveCommand(flags, out, { env = process.env, startEngine, preflight = null } = {}) {
  const config = loadConfig(flags.config)
  if (!engineRunning(config) && preflight) await preflight(flags)
  return startEngine(flags, out, { env })
}
