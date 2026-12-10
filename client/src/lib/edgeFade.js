// A row that scrolls sideways on a narrow screen (tab strips, filter pills,
// the chat's prompt chips, a wide table in an answer) fades out at an edge
// that has more behind it, so the hidden part reads as "more this way"
// instead of as the end of the row. One helper and one look for the board,
// the chat and the console.
import { useCallback, useEffect, useRef, useState } from 'react'

// How far the fade reaches into the row, on both sides.
export const FADE = '2rem'

// Which edges have more behind them, from one reading of the box. Pure, so
// it is tested without a browser (test/edge-fade.test.js).
export function scrollEdges({ scrollLeft = 0, scrollWidth = 0, clientWidth = 0 }) {
  const max = scrollWidth - clientWidth
  if (!(max > 1)) return { start: false, end: false }
  const left = Math.abs(scrollLeft)
  return { start: left > 1, end: left < max - 1 }
}

// The mask for those edges, or null when nothing is hidden. A mask, not a
// painted gradient, so it works on any background, light or dark.
export function edgeFadeStyle(edges) {
  if (!edges?.start && !edges?.end) return null
  const image = `linear-gradient(to right, ${edges.start ? 'transparent' : '#000'}, #000 ${FADE}, #000 calc(100% - ${FADE}), ${edges.end ? 'transparent' : '#000'})`
  return { maskImage: image, WebkitMaskImage: image }
}

// 'start', 'end', 'both' or 'none', for a data attribute tests can read.
export const edgesWord = (edges) => (edges.start && edges.end ? 'both' : edges.end ? 'end' : edges.start ? 'start' : 'none')

// A strip of tabs or pills: bring the current one ([aria-current="page"])
// into view inside the strip only (scrollIntoView would also scroll the
// page), clear of the fades (the strip's scroll padding).
export function scrollCurrentIntoView(list) {
  const item = list?.querySelector('[aria-current="page"]')
  if (!item) return
  const style = getComputedStyle(list)
  const padLeft = parseFloat(style.scrollPaddingLeft) || 0
  const padRight = parseFloat(style.scrollPaddingRight) || 0
  const box = item.getBoundingClientRect()
  const left = box.left - list.getBoundingClientRect().left + list.scrollLeft
  const right = left + box.width
  if (left - padLeft < list.scrollLeft) list.scrollLeft = Math.max(0, left - padLeft)
  else if (right + padRight > list.scrollLeft + list.clientWidth) list.scrollLeft = right + padRight - list.clientWidth
}

// For the box that scrolls sideways: { ref, onScroll, style, edges }. Spread
// ref, onScroll and style on it. Measured again when its size or its
// children's change (web fonts, late counts) and when `watch` changes (the
// current item, the number of chips); `current: true` also brings the
// current item into view then.
export function useEdgeFade(watch = null, { current = false } = {}) {
  const ref = useRef(null)
  const [edges, setEdges] = useState({ start: false, end: false })
  const measure = useCallback(() => {
    const box = ref.current
    if (!box) return
    const next = scrollEdges(box)
    setEdges((now) => (now.start === next.start && now.end === next.end ? now : next))
  }, [])
  useEffect(() => {
    const box = ref.current
    if (!box) return undefined
    if (current) scrollCurrentIntoView(box)
    measure()
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure)
    observer?.observe(box)
    for (const child of box.children) observer?.observe(child)
    return () => observer?.disconnect()
  }, [watch, current, measure])
  return { ref, onScroll: measure, style: edgeFadeStyle(edges) || undefined, edges }
}
