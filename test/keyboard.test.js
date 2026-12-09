// The phone's on-screen keyboard as the sheets see it (client/src/lib/keyboard.js):
// Safari on iOS shrinks only the visual viewport, so a bottom sheet is lifted
// onto the keyboard by hand; Chrome on Android resizes the layout instead, and
// the two must not add up.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { KEYBOARD_MIN, SHEET_TOP_GAP, keyboardRoom, sheetOverKeyboard } from '../client/src/lib/keyboard.js'

// A Pixel-sized phone in Chrome: 412 x 915, the keyboard taking 400.
const WINDOW = 915
const KEYBOARD = 400

test('no keyboard: the visible area is the window, nothing moves', () => {
  assert.equal(keyboardRoom({ windowHeight: WINDOW, viewportHeight: WINDOW }), null)
  assert.equal(sheetOverKeyboard(null, 500), null)
})

test('a browser bar sliding in or out is not a keyboard', () => {
  assert.equal(keyboardRoom({ windowHeight: WINDOW, viewportHeight: WINDOW - KEYBOARD_MIN }), null)
  assert.equal(keyboardRoom({ windowHeight: WINDOW, viewportHeight: WINDOW - 56 }), null)
})

test('the keyboard up: the sheet stands on it and fits what is visible', () => {
  const keyboard = keyboardRoom({ windowHeight: WINDOW, viewportHeight: WINDOW - KEYBOARD })
  assert.deepEqual(keyboard, { inset: KEYBOARD, height: WINDOW - KEYBOARD })
  assert.deepEqual(sheetOverKeyboard(keyboard), { maxHeight: WINDOW - KEYBOARD - SHEET_TOP_GAP, paddingBottom: 0 })
})

test('Android resized the layout for the keyboard: up, but nothing to stand on, so the inset is not counted twice', () => {
  // interactive-widget=resizes-content: the window shrank with the visible
  // area, and the sheet at bottom 0 already sits on the keyboard.
  const keyboard = keyboardRoom({ windowHeight: WINDOW - KEYBOARD, viewportHeight: WINDOW - KEYBOARD, fullHeight: WINDOW })
  assert.deepEqual(keyboard, { inset: 0, height: WINDOW - KEYBOARD })
  // The same reading without the tallest height seen looks like no keyboard.
  assert.equal(keyboardRoom({ windowHeight: WINDOW - KEYBOARD, viewportHeight: WINDOW - KEYBOARD }), null)
})

test('the browser scrolled to reveal the field: the inset is what is left under the visible area', () => {
  // Chrome pans the visual viewport down to show the focused field; the
  // sheet's bottom has to meet the bottom of what is visible, not the keyboard's top
  // as measured from the window.
  const keyboard = keyboardRoom({ windowHeight: WINDOW, viewportHeight: WINDOW - KEYBOARD, offsetTop: 150 })
  assert.deepEqual(keyboard, { inset: KEYBOARD - 150, height: WINDOW - KEYBOARD })
  // Never below the bottom of the window.
  assert.equal(keyboardRoom({ windowHeight: WINDOW, viewportHeight: WINDOW - KEYBOARD, offsetTop: 900 }).inset, 0)
})

test('a sheet with its own ceiling keeps the lower of the two', () => {
  const keyboard = keyboardRoom({ windowHeight: WINDOW, viewportHeight: WINDOW - KEYBOARD })
  assert.equal(sheetOverKeyboard(keyboard, 300).maxHeight, 300)
  assert.equal(sheetOverKeyboard(keyboard, 700).maxHeight, WINDOW - KEYBOARD - SHEET_TOP_GAP)
})

test('a pinch zoom shrinks the visible area too, but is not a keyboard', () => {
  assert.equal(keyboardRoom({ windowHeight: WINDOW, viewportHeight: WINDOW / 2, scale: 2 }), null)
})

test('no visual viewport reading: no keyboard', () => {
  assert.equal(keyboardRoom({ windowHeight: WINDOW, viewportHeight: 0 }), null)
  assert.equal(keyboardRoom({ windowHeight: 0, viewportHeight: 500 }), null)
})
