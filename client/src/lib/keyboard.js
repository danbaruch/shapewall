// The phone's on-screen keyboard, as the page can see it.
//
// Two ways a browser opens the keyboard:
//
// - It resizes the layout. Chrome and Firefox on Android do this because the
//   pages' viewport meta asks for it (interactive-widget=resizes-content, in
//   client/index.html and client/console.html): the window gets shorter,
//   `dvh` follows, and a sheet pinned to bottom 0 already sits on the
//   keyboard.
// - It lays the keyboard over the page. Safari on iOS ignores that meta (and
//   Chrome before 108 had no choice): the layout viewport keeps its height and
//   only the visual viewport shrinks, so anything pinned to the bottom of the
//   window ends up under the keyboard, and the browser scrolls only the
//   focused field itself into view, not the buttons under it.
//
// One subscription to the visual viewport serves both. It publishes the gap
// between the bottom of the window and the bottom of what is visible as the
// CSS variable --sw-keyboard-inset, which every bottom sheet stands on: 0 when
// the layout was resized (so the two never add up), the keyboard's height
// when it is laid over the page. And it says the keyboard is up either way,
// with how much is visible, so a sheet can fit its content into that.
import { useSyncExternalStore } from 'react'

// Less than this off the visible height is a browser bar sliding in or out,
// not a keyboard.
export const KEYBOARD_MIN = 120

// The CSS variable the bottom sheets stand on.
export const INSET_VAR = '--sw-keyboard-inset'

// The keyboard from one reading, or null when there is none. `fullHeight` is
// the tallest the visible area has been at this width: a layout resized for
// the keyboard shrinks the window along with the visible area, so the window
// alone cannot tell. A pinch zoom also shrinks the visible area, so only an
// unzoomed page counts. Pure, so it is tested without a browser
// (test/keyboard.test.js).
export function keyboardRoom({ windowHeight, viewportHeight, fullHeight = windowHeight, offsetTop = 0, scale = 1 }) {
  if (!(windowHeight > 0) || !(viewportHeight > 0)) return null
  if (Math.abs((scale || 1) - 1) > 0.01) return null
  const full = Math.max(fullHeight || 0, windowHeight)
  if (full - viewportHeight <= KEYBOARD_MIN) return null
  // What is left of the window under the visible area: the keyboard laid
  // over the page, less any scroll the browser made to reveal the field.
  const inset = Math.max(0, Math.round(windowHeight - viewportHeight - Math.max(0, offsetTop || 0)))
  return { inset, height: Math.round(viewportHeight) }
}

let current = null
let key = ''
// The tallest visible height seen, per window width (a rotation starts over).
let full = { width: 0, height: 0 }
const listeners = new Set()

function publish(next) {
  const root = document.documentElement
  if (next?.inset) root.style.setProperty(INSET_VAR, `${next.inset}px`)
  else root.style.removeProperty(INSET_VAR)
}

function read() {
  const viewport = window.visualViewport
  if (!viewport) return
  const width = window.innerWidth
  if (width !== full.width) full = { width, height: 0 }
  const scale = viewport.scale || 1
  if (Math.abs(scale - 1) <= 0.01) full.height = Math.max(full.height, window.innerHeight, viewport.height)
  const next = keyboardRoom({
    windowHeight: window.innerHeight,
    viewportHeight: viewport.height,
    fullHeight: full.height,
    offsetTop: viewport.offsetTop,
    scale,
  })
  const nextKey = next ? `${next.inset}:${next.height}` : ''
  if (nextKey === key) return
  key = nextKey
  current = next
  publish(next)
  for (const listener of listeners) listener()
}

function subscribe(listener) {
  const viewport = typeof window === 'undefined' ? null : window.visualViewport
  if (!viewport) return () => {}
  if (!listeners.size) {
    viewport.addEventListener('resize', read)
    viewport.addEventListener('scroll', read)
    window.addEventListener('resize', read)
    read()
  }
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
    if (listeners.size) return
    viewport.removeEventListener('resize', read)
    viewport.removeEventListener('scroll', read)
    window.removeEventListener('resize', read)
    current = null
    key = ''
    publish(null)
  }
}

const off = () => () => {}
const none = () => null

// The keyboard ({ inset, height } in CSS pixels) while it is up, else null.
// `enabled` false (a wide screen) never subscribes and always reads null.
export function useKeyboard(enabled = true) {
  return useSyncExternalStore(enabled ? subscribe : off, enabled ? () => current : none, none)
}

// A gap kept between the top of the visible area and a sheet the keyboard
// pushed up, so it still reads as a sheet over the page.
export const SHEET_TOP_GAP = 8

// The style a phone bottom sheet takes while the keyboard is up (its bottom
// edge is --sw-keyboard-inset all the time): no taller than what is visible,
// and without the safe-area padding, since the home indicator is under the
// keyboard. `maxHeight` is the sheet's own ceiling in pixels, if it has one.
export function sheetOverKeyboard(keyboard, maxHeight = null) {
  if (!keyboard) return null
  const room = Math.max(0, keyboard.height - SHEET_TOP_GAP)
  return {
    maxHeight: Number.isFinite(maxHeight) ? Math.min(maxHeight, room) : room,
    paddingBottom: 0,
  }
}

// The field that has focus in `container`, brought into view inside the
// sheet's own scrolling boxes together with the buttons that go with it: its
// form (a rating's note and its Cancel / Save rating), or the closest
// [data-sw-field-group]. The browser only scrolls the field itself.
export function revealFocused(container) {
  const field = typeof document === 'undefined' ? null : document.activeElement
  if (!container || !field || !container.contains(field) || !field.matches?.('input, textarea, select, [contenteditable="true"]')) return
  const group = field.closest('form, [data-sw-field-group]')
  const target = group && container.contains(group) ? group : field
  target.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  // A group taller than the room shows its top; the field itself still wins.
  if (target !== field) field.scrollIntoView({ block: 'nearest', inline: 'nearest' })
}
