// The background "is there a newer Shapewall?" check (docs/updates.md).
//
// Privacy: the server alone asks, never the browser. It sends one GET to the
// public npm registry for the latest published version number of the
// `shapewall` package: no cookies, no query, nothing about the user or the
// project, only a generic User-Agent ("shapewall/<version>"). At most once a
// day (a failed check is tried again after an hour), and only after an installation owner
// reads the update status, so an install nobody manages never asks. The
// answer is kept in memory for this process.
//
// Off: SHAPEWALL_UPDATE_CHECK=off (also 0, false, no). Under test (node
// --test sets NODE_TEST_CONTEXT, or NODE_ENV=test) it is off unless a test
// points SHAPEWALL_UPDATE_REGISTRY_URL at its own fixture server, so tests
// never reach the real network.
//
// States and transitions: src/update/signal.js (shared with the client).
import { CHECK_ENV, isVersion, nextReleaseCheck } from './signal.js'

export const REGISTRY_URL = 'https://registry.npmjs.org/shapewall/latest'
export const CHECK_EVERY_MS = 24 * 3_600_000
// After a failed check (offline, a timeout, a bad answer): the next try.
export const RETRY_AFTER_FAILURE_MS = 3_600_000
const TIMEOUT_MS = 5000
const MAX_BYTES = 256 * 1024

const OFF = new Set(['off', '0', 'false', 'no'])

// processEnv: this process's own environment (a server can be handed a
// different env object, and a test must still never reach the network).
export function releaseCheckEnabled(env = process.env, processEnv = process.env) {
  if (
    OFF.has(
      String(env[CHECK_ENV] ?? '')
        .trim()
        .toLowerCase(),
    )
  )
    return false
  const underTest = [env, processEnv].some((vars) => Boolean(vars.NODE_TEST_CONTEXT) || vars.NODE_ENV === 'test')
  return !underTest || Boolean(env.SHAPEWALL_UPDATE_REGISTRY_URL)
}

export function registryUrl(env = process.env) {
  const value = env.SHAPEWALL_UPDATE_REGISTRY_URL
  if (!value) return REGISTRY_URL
  try {
    const url = new URL(value)
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : null
  } catch {
    return null
  }
}

// The registry's answer, read with a size cap: the version string, or throws.
export async function fetchLatestVersion({
  env = process.env,
  url = registryUrl(env),
  current = null,
  userAgent = `shapewall/${isVersion(current) ? current : 'unknown'}`,
  fetchImpl = globalThis.fetch,
  timeoutMs = TIMEOUT_MS,
} = {}) {
  if (!url) throw new Error('invalid update registry URL')
  if (typeof fetchImpl !== 'function') throw new Error('fetch is not available')
  const response = await fetchImpl(url, {
    method: 'GET',
    headers: { Accept: 'application/json', 'User-Agent': userAgent },
    // Node's fetch keeps no cookies; a redirect is refused rather than followed.
    redirect: 'error',
    signal: AbortSignal.timeout(timeoutMs),
  })
  if (!response.ok) throw new Error(`registry answered ${response.status}`)
  const length = Number(response.headers?.get?.('content-length'))
  if (Number.isFinite(length) && length > MAX_BYTES) throw new Error('registry answer too large')
  const text = await response.text()
  if (text.length > MAX_BYTES) throw new Error('registry answer too large')
  const version = JSON.parse(text)?.version
  if (!isVersion(version)) throw new Error('registry answer has no version')
  return version
}

// current: the running version. processEnv/now/fetchImpl/timeoutMs: test seams.
export function createReleaseCheck({
  env = process.env,
  processEnv = process.env,
  current,
  fetchImpl = globalThis.fetch,
  now = Date.now,
  timeoutMs = TIMEOUT_MS,
} = {}) {
  const url = registryUrl(env)
  const enabled = releaseCheckEnabled(env, processEnv) && Boolean(url) && typeof fetchImpl === 'function'
  let check = { state: enabled ? 'unknown' : 'off', latest: null, checkedAt: null }
  let attemptedAt = null
  let running = null
  const userAgent = `shapewall/${isVersion(current) ? current : 'unknown'}`

  const due = () =>
    enabled &&
    !running &&
    (attemptedAt === null || now() - attemptedAt >= (check.state === 'error' ? RETRY_AFTER_FAILURE_MS : CHECK_EVERY_MS))

  // Starts a check when one is due; never waits for it. Returns the promise of
  // the check it started (or the one running), for tests.
  function refresh() {
    if (!due()) return running || Promise.resolve()
    attemptedAt = now()
    check = nextReleaseCheck(check, { type: 'start' })
    running = fetchLatestVersion({ url, userAgent, fetchImpl, timeoutMs })
      .then(
        (latest) => {
          check = nextReleaseCheck(check, { type: 'success', latest, current, at: new Date(now()).toISOString() })
        },
        () => {
          check = nextReleaseCheck(check, { type: 'failure', at: new Date(now()).toISOString() })
        },
      )
      .finally(() => {
        running = null
      })
    return running
  }

  return {
    enabled,
    refresh,
    // { state, latest, checkedAt }: a copy.
    view: () => ({ ...check }),
  }
}
