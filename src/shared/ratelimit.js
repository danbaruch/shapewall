// Fixed-window rate limits in memory (one process, one host). Keys are
// bucket + client (IP, token id or handle). Old windows are swept as they go.

const MAX_WINDOWS = 50_000

export function createRateLimiter({ now = () => Date.now(), maxEntries = MAX_WINDOWS } = {}) {
  const windows = new Map()
  let sweptAt = 0
  function sweep(time) {
    sweptAt = time
    for (const [id, entry] of windows) if (entry.resetAt <= time) windows.delete(id)
  }
  function makeRoom(time) {
    if (windows.size < maxEntries) return
    sweep(time)
    while (windows.size >= maxEntries) {
      const oldest = windows.keys().next().value
      if (oldest === undefined) break
      windows.delete(oldest)
    }
  }
  // Counts one hit. Returns { ok, retryAfter } (seconds).
  function hit(bucket, key, { limit, windowMs }) {
    const time = now()
    if (time - sweptAt > 60000) sweep(time)
    const id = `${bucket}\u0000${key}`
    let entry = windows.get(id)
    if (!entry || entry.resetAt <= time) {
      if (!entry) makeRoom(time)
      entry = { count: 0, resetAt: time + windowMs }
      windows.set(id, entry)
    }
    entry.count += 1
    return entry.count <= limit ? { ok: true, retryAfter: 0 } : { ok: false, retryAfter: Math.ceil((entry.resetAt - time) / 1000) }
  }
  // Whether the next hit would pass, without counting one (for limits that
  // count only failures).
  function peek(bucket, key, { limit }) {
    const time = now()
    const entry = windows.get(`${bucket}\u0000${key}`)
    if (!entry || entry.resetAt <= time || entry.count < limit) return { ok: true, retryAfter: 0 }
    return { ok: false, retryAfter: Math.ceil((entry.resetAt - time) / 1000) }
  }
  // Takes back one hit (in the same window), e.g. for an attempt that
  // turned out right on a limit that counts only failures. Deletes empty
  // entries so blocked attempts never leak Map memory.
  function undo(bucket, key) {
    const id = `${bucket}\u0000${key}`
    const entry = windows.get(id)
    if (!entry) return
    if (entry.resetAt <= now()) {
      windows.delete(id)
      return
    }
    if (entry.count > 0) entry.count -= 1
    if (entry.count <= 0) windows.delete(id)
  }
  // For limits that count only failures, with checks that take time (scrypt)
  // or could run in parallel: first peek every bucket so an already-exhausted
  // coarse bucket (e.g. per-IP) never allocates fresh per-handle entries; then
  // count up front across all buckets and undo on failure or `success()`.
  function attempt(keys) {
    const peeked = keys.map(([bucket, key, limit]) => peek(bucket, key, limit))
    if (peeked.some((result) => !result.ok)) {
      return { ok: false, retryAfter: Math.max(...peeked.map((result) => result.retryAfter)), success: () => {} }
    }
    const results = keys.map(([bucket, key, limit]) => hit(bucket, key, limit))
    const blocked = results.find((result) => !result.ok)
    if (blocked) {
      for (const [bucket, key] of keys) undo(bucket, key)
      return { ok: false, retryAfter: Math.max(...results.map((result) => result.retryAfter)), success: () => {} }
    }
    return { ok: true, retryAfter: 0, success: () => keys.forEach(([bucket, key]) => undo(bucket, key)) }
  }
  return { hit, peek, undo, attempt, reset: () => windows.clear(), size: () => windows.size }
}

export const ACCOUNT_LIMITS = {
  ceremony: { limit: 30, windowMs: 60_000 },
  // Failed recovery codes only: per handle and IP, and per IP. A stranger
  // cannot use up someone else's attempts from another address.
  recoveryFail: { limit: 5, windowMs: 15 * 60_000 },
  recoveryFailIp: { limit: 30, windowMs: 60 * 60_000 },
}
