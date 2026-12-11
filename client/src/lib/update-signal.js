// "Update available" for the profile menu (the dot on the avatar and the row
// at the top of the menu). One read of this page's own server per page
// (GET api/app-update), shared by every profile menu on it; the browser never
// asks npm. The server answers `release` only to the installation owner, so
// nobody else ever sees the signal. A static export or the public demo asks
// nothing. What each state means: src/update/signal.js.

import { useEffect, useSyncExternalStore } from 'react'
import { api, STATIC } from './api'
import { DEMO } from './demo'
import { updateSignal } from '../../../src/update/signal.js'

const ENDPOINT = '/api/app-update'
// A first read can find the server's check still running: read again a few times.
const RETRY_MS = 4000
const RETRIES = 3

let status = null
let started = false
const listeners = new Set()

// The About dialog shares what it reads, so the dot and the dialog agree.
export function shareUpdateStatus(next) {
  status = next && typeof next === 'object' ? next : null
  for (const listener of listeners) listener()
}

async function read(tries) {
  try {
    const next = await api.get(ENDPOINT)
    shareUpdateStatus(next)
    if (next?.release?.state === 'checking' && tries < RETRIES) window.setTimeout(() => void read(tries + 1), RETRY_MS)
  } catch {
    // No update status here (an older server, a team server): no signal.
  }
}

function subscribe(listener) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

// enabled: this page's server answers api/app-update (a local board or
// console, or the solo engine's board). Returns { latest, current } or null.
export function useUpdateSignal(enabled) {
  const current = useSyncExternalStore(
    subscribe,
    () => status,
    () => null,
  )
  useEffect(() => {
    if (!enabled || started || STATIC || DEMO) return
    started = true
    void read(0)
  }, [enabled])
  return enabled ? updateSignal(current) : null
}
