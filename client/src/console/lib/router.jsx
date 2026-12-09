// A small path router: pushState navigation, links that stay in the app,
// and the current path as React state. Board pages (/w/:ws/p/:pid/ and
// /s/:sid/) are a different app and load normally.
//
// Dialogs own a history entry (Back closes them; see useOverlayEntry), which
// lands back on the same URL: a popstate to the path we already show changes
// nothing here.
//
// The public demo is static files under a sub-path (shapewall.com/demo/),
// so there the route lives in the fragment: console.html#/w/<ws>/members.
// A fragment survives a reload on any static host. A route's own fragment
// (/w/<ws>/access#roles) follows a second '#'.

import { useCallback, useEffect, useSyncExternalStore } from 'react'
import { DEMO } from '../../lib/demo'

const listeners = new Set()
// The page on screen (path and query, no fragment) and its whole URL, as of the last notify: what Back or
// Forward would leave, and what a cancelled Back puts back.
let shownPage = null
let shownUrl = null
const remember = () => {
  shownPage = pageOfLocation()
  shownUrl = window.location.pathname + window.location.search + window.location.hash
}
const notify = () => {
  if (typeof window !== 'undefined') remember()
  listeners.forEach((listener) => listener())
}
// Back and Forward with unsaved edits (useLeaveGuard) ask too. Cancelled, the page that was on screen is put
// back as the current entry and nothing re-renders. A popstate to the same page (a dialog's own entry, a
// fragment) never asks.
const onPopState = () => {
  if (leaveGuards.size && shownUrl !== null && pageOfLocation() !== shownPage && !mayLeave()) {
    window.history.pushState(null, '', shownUrl)
    return
  }
  notify()
}
if (typeof window !== 'undefined') {
  remember()
  window.addEventListener('popstate', onPopState)
  if (DEMO) window.addEventListener('hashchange', onPopState)
}

// Path and query of the page in the address bar, without its own fragment ("/w/x/access?y=1").
function pageOfLocation() {
  if (!DEMO) return window.location.pathname + window.location.search
  const { path, search } = demoRoute()
  return path + search
}
// The same for a link's target (null: not a page of this app).
function pageOfTarget(to) {
  if (typeof to !== 'string') return null
  if (DEMO) return isDemoRoute(to) ? to.split('#')[0] : null
  const url = new URL(to, window.location.origin)
  return url.origin === window.location.origin ? url.pathname + url.search : null
}

const subscribe = (listener) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

// The route in the fragment (demo): "/w/x/access#roles" -> path and hash.
function demoRoute() {
  const raw = window.location.hash.slice(1)
  const route = raw.startsWith('/') ? raw : '/'
  const hashAt = route.indexOf('#')
  const beforeHash = hashAt >= 0 ? route.slice(0, hashAt) : route
  return {
    path: beforeHash.split('?')[0] || '/',
    search: beforeHash.includes('?') ? beforeHash.slice(beforeHash.indexOf('?')) : '',
    hash: hashAt >= 0 ? route.slice(hashAt) : '',
  }
}

export const currentPath = () => (DEMO ? demoRoute().path : window.location.pathname)
// The route's own fragment ("#roles") and query string.
export const currentHash = () => (DEMO ? demoRoute().hash : window.location.hash)
export const currentSearch = () => (DEMO ? demoRoute().search : window.location.search)

export function usePath() {
  return useSyncExternalStore(subscribe, currentPath, () => '/')
}
// The query string, for pages that keep their state in it (Usage, Activity).
export function useSearch() {
  return useSyncExternalStore(subscribe, currentSearch, () => '')
}
export function useHash() {
  return useSyncExternalStore(subscribe, currentHash, () => '')
}
// Changes only the query string of the page that is open: no scroll, and by
// default no new history entry (`push` adds one, so Back undoes the change).
export function setSearch(search, { push = false } = {}) {
  const text = String(search || '').replace(/^\?/, '')
  if (DEMO) {
    const next = `#${currentPath()}${text ? `?${text}` : ''}`
    if (push) window.history.pushState(null, '', next)
    else window.history.replaceState(null, '', next)
  } else {
    const next = `${window.location.pathname}${text ? `?${text}` : ''}`
    if (push) window.history.pushState(window.history.state, '', next)
    else window.history.replaceState(window.history.state, '', next)
  }
  notify()
}

const isAppPath = (pathname) => !/^\/(w\/[^/]+\/p|s)\//.test(pathname) && !pathname.startsWith('/_console/')
// Demo: routes are absolute paths ("/w/..."); anything else (index.html?...) is the board.
const isDemoRoute = (to) => typeof to === 'string' && to.startsWith('/') && !to.startsWith('//') && isAppPath(to.split(/[?#]/)[0])

// Forms with unsaved edits (useLeaveGuard): navigating away inside the app asks first. A full page
// load or closing the tab is the browser's own "Leave site?" (beforeunload).
const leaveGuards = new Set()
const mayLeave = () => [...leaveGuards].every((guard) => guard())

export function useLeaveGuard(active, message) {
  useEffect(() => {
    if (!active) return undefined
    const guard = () => window.confirm(message)
    const warn = (event) => {
      event.preventDefault()
      event.returnValue = ''
    }
    leaveGuards.add(guard)
    window.addEventListener('beforeunload', warn)
    return () => {
      leaveGuards.delete(guard)
      window.removeEventListener('beforeunload', warn)
    }
  }, [active, message])
}

export function navigate(to, { replace = false } = {}) {
  // Unsaved edits ask first, unless this stays on the page that is open (only its fragment changes, say).
  if (!replace && leaveGuards.size && pageOfTarget(to) !== pageOfLocation() && !mayLeave()) return
  if (DEMO) {
    if (!isDemoRoute(to)) {
      window.location.assign(new URL(to, window.location.href).href)
      return
    }
    const next = `#${to}`
    if (replace) window.history.replaceState(null, '', next)
    else if (next !== window.location.hash) window.history.pushState(null, '', next)
    window.scrollTo(0, 0)
    notify()
    return
  }
  const url = new URL(to, window.location.origin)
  if (url.origin !== window.location.origin || !isAppPath(url.pathname)) {
    window.location.assign(url.href)
    return
  }
  const next = url.pathname + url.search + url.hash
  if (replace) window.history.replaceState(null, '', next)
  else if (next !== window.location.pathname + window.location.search + window.location.hash) window.history.pushState(null, '', next)
  window.scrollTo(0, 0)
  notify()
}

// A full page load of an app path, after something that changes the session
// (leaving or deleting a workspace, signing out). The demo has no sign-in
// page: it goes to its home instead.
export function leaveTo(path) {
  if (!DEMO) {
    window.location.assign(path)
    return
  }
  window.location.hash = `#${path === '/signin' ? '/' : path}`
  window.location.reload()
}

// Navigation from inside a menu or dialog: closing it goes Back one history
// entry, asynchronously, and a push made before that lands would be undone.
// So this waits for that Back (or a short timeout when there is none).
export function navigateSoon(to) {
  let done = false
  const go = () => {
    if (done) return
    done = true
    window.removeEventListener('popstate', go)
    window.setTimeout(() => navigate(to), 0)
  }
  window.addEventListener('popstate', go)
  window.setTimeout(go, 400)
}

// <Link to="/w/..."> renders an <a> that navigates in the app (new tabs and
// modified clicks behave as links do).
export function Link({ to, onClick, children, ...props }) {
  const handle = useCallback(
    (event) => {
      onClick?.(event)
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
      if (DEMO ? !isDemoRoute(to) : !isAppPath(new URL(to, window.location.origin).pathname)) return
      event.preventDefault()
      navigate(to)
    },
    [onClick, to],
  )
  return (
    <a href={DEMO && isDemoRoute(to) ? `#${to}` : to} onClick={handle} {...props}>
      {children}
    </a>
  )
}

// A URL with one more query parameter.
export const withParam = (url, key, value) => `${url}${url.includes('?') ? '&' : '?'}${key}=${encodeURIComponent(value)}`

// A "next" path from a query string, only if it is a path on this site (lib/next.js).
export { safeNext } from './next.js'

// Sets the route's own fragment ("#activity") in place: no new history entry, no scroll (the page has
// scrolled already) and no re-render, so a section a page jumped to has a link that can be shared.
export function replaceHash(hash) {
  const fragment = hash ? '#' + String(hash).replace(/^#/, '') : ''
  if (DEMO) window.history.replaceState(window.history.state, '', '#' + currentPath() + currentSearch() + fragment)
  else window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search + fragment)
}
