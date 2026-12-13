// "Update available" for the profile menu and About dialog. One read of this
// page's own server (GET api/app-update), shared across components; the
// browser never asks npm. The server answers `release` only to the
// installation owner (or workspace admin on a hosted server). Static exports
// and the public demo make no requests. What each state means: src/update/signal.js.

import { useEffect, useSyncExternalStore } from 'react'
import { api, STATIC } from './api'
import { DEMO } from './demo'
import { updateSignal } from '../../../src/update/signal.js'

const ENDPOINT = '/api/app-update'
// A first read can find the server's check still running: read again a few times.
const RETRY_MS = 4000
const RETRIES = 3

let status = null
let loaded = false
let inFlight = null
let retryTimer = 0
const listeners = new Set()

function notify() {
  for (const listener of listeners) listener()
}

export function shareUpdateStatus(next) {
  status = next && typeof next === 'object' ? next : null
  loaded = Boolean(status)
  notify()
}

function scheduleRetry(transport, tries) {
  window.clearTimeout(retryTimer)
  if (tries >= RETRIES) return
  retryTimer = window.setTimeout(() => {
    retryTimer = 0
    void fetchUpdateStatus(transport, tries + 1).catch(() => {})
  }, RETRY_MS)
}

export function fetchUpdateStatus(transport = api, tries = 0) {
  if (inFlight) return inFlight
  const pending = transport
    .get(ENDPOINT)
    .then((next) => {
      shareUpdateStatus(next)
      if (next?.release?.state === 'checking') scheduleRetry(transport, tries)
      return next
    })
    .finally(() => {
      if (inFlight === pending) inFlight = null
    })
  inFlight = pending
  return pending
}

function subscribe(listener) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useUpdateStatus() {
  return useSyncExternalStore(
    subscribe,
    () => status,
    () => null,
  )
}

// enabled: this page's server answers api/app-update (a local board or
// console, a team server's board or Console, or the solo engine's).
// transport: how this page asks its server (the board's api by default; the
// hosted Console passes its own). Returns { latest, current } or null.
export function useUpdateSignal(enabled, transport = api) {
  const current = useUpdateStatus()
  useEffect(() => {
    if (!enabled || loaded || STATIC || DEMO) return
    void fetchUpdateStatus(transport, 0).catch(() => {
      // Transient error or older server: leave `loaded` false so a later mount or dialog open can retry.
    })
  }, [enabled, transport])
  return enabled ? updateSignal(current) : null
}
