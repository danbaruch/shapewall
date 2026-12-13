// Quiet 24-hour cached update hint for long-running terminal commands
// (`serve`, `watch`, `hosted`, `agent connect`). Never runs on `mcp`, `--json`,
// CI, or when SHAPEWALL_UPDATE_CHECK=off.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { CHECK_EVERY_MS, RETRY_AFTER_FAILURE_MS, fetchLatestVersion, releaseCheckEnabled } from './release-check.js'
import { compareVersions, isVersion } from './signal.js'

export function updateCachePath(env = process.env, platform = process.platform) {
  const base =
    platform === 'win32'
      ? env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local')
      : env.XDG_CACHE_HOME || path.join(os.homedir(), '.cache')
  return path.join(base, 'shapewall', 'update-check.json')
}

export function readUpdateCache(file) {
  try {
    const data = JSON.parse(fs.readFileSync(file, 'utf8'))
    if (!data || typeof data !== 'object' || Array.isArray(data)) return null
    return {
      latest: isVersion(data.latest) ? data.latest : null,
      checkedAt: Number.isFinite(data.checkedAt) ? data.checkedAt : null,
      failedAt: Number.isFinite(data.failedAt) ? data.failedAt : null,
    }
  } catch {
    return null
  }
}

export function writeUpdateCache(file, entry) {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
    const tmp = `${file}.${process.pid}.${Date.now()}.tmp`
    fs.writeFileSync(tmp, JSON.stringify(entry) + '\n', { mode: 0o600 })
    fs.renameSync(tmp, file)
  } catch {
    /* best effort */
  }
}

export function shouldShowCliUpdateHint({ command, positional = [], flags = {}, env = process.env, processEnv = process.env } = {}) {
  if (flags?.json) return false
  if (env.CI || env.GITHUB_ACTIONS) return false
  if (!releaseCheckEnabled(env, processEnv)) return false
  if (command === 'serve' || command === 'watch') return true
  if (command === 'hosted') return !positional.length || positional[0] === 'start'
  if (command === 'agent') return positional[0] === 'connect' || (positional[0] === 'sandbox' && positional[1] === 'watch')
  return false
}

// Prints a one-line stderr hint when a newer Shapewall release is known, and
// refreshes the 24h cache in the background when due. Never throws or blocks.
export function maybeNotifyCliUpdate({
  current,
  command,
  positional = [],
  flags = {},
  env = process.env,
  processEnv = process.env,
  err = (line) => process.stderr.write(`${line}\n`),
  fetchImpl = globalThis.fetch,
  now = Date.now,
  cacheFile = null,
} = {}) {
  if (!isVersion(current)) return null
  if (!shouldShowCliUpdateHint({ command, positional, flags, env, processEnv })) return null
  const file = cacheFile || updateCachePath(env)
  const cached = readUpdateCache(file)
  const ts = now()
  let notified = false
  const emit = (latest) => {
    if (notified || !isVersion(latest) || compareVersions(latest, current) !== 1) return false
    notified = true
    err(`Update available: ${current} -> ${latest} (run: shapewall update)`)
    return true
  }
  if (cached?.checkedAt && ts - cached.checkedAt < CHECK_EVERY_MS) {
    emit(cached.latest)
    return Promise.resolve({ notified, latest: cached.latest, cached: true })
  }
  if (cached?.failedAt && ts - cached.failedAt < RETRY_AFTER_FAILURE_MS) {
    return Promise.resolve({ notified: false, latest: null, cached: true })
  }
  return fetchLatestVersion({ env, current, fetchImpl, timeoutMs: 3000 })
    .then((latest) => {
      writeUpdateCache(file, { latest, checkedAt: now(), failedAt: null })
      emit(latest)
      return { notified, latest, cached: false }
    })
    .catch(() => {
      writeUpdateCache(file, { latest: cached?.latest || null, checkedAt: cached?.checkedAt || null, failedAt: now() })
      return { notified: false, latest: null, cached: false }
    })
}
