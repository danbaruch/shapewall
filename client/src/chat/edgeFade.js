// A row that scrolls sideways on a phone (the prompt chips, a wide table in
// an answer) fades out at an edge that has more behind it, so the hidden part
// reads as "more this way" instead of as the end of the row.
import { useEffect, useRef, useState } from 'react'

// How far the fade reaches into the row.
const FADE = '1.75rem'

// Which edges have more behind them, from one reading of the box. Pure, so
// it is tested without a browser (test/edge-fade.test.js).
export function scrollEdges({ scrollLeft = 0, scrollWidth = 0, clientWidth = 0 }) {
  const max = scrollWidth - clientWidth
  if (!(max > 1)) return { start: false, end: false }
  const left = Math.abs(scrollLeft)
  return { start: left > 1, end: left < max - 1 }
}

// The mask for those edges, or null when nothing is hidden.
export function edgeFadeStyle(edges) {
  if (!edges?.start && !edges?.end) return null
  const image = `linear-gradient(to right, ${edges.start ? 'transparent' : '#000'}, #000 ${FADE}, #000 calc(100% - ${FADE}), ${edges.end ? 'transparent' : '#000'})`
  return { maskImage: image, WebkitMaskImage: image }
}

// [ref, style] for a sideways-scrolling box. `watch` changes when its
// content does (the number of chips), so the reading is taken again.
export function useEdgeFade(watch = null) {
  const ref = useRef(null)
  const [edges, setEdges] = useState({ start: false, end: false })
  useEffect(() => {
    const box = ref.current
    if (!box) return undefined
    const update = () => {
      const next = scrollEdges(box)
      setEdges((current) => (current.start === next.start && current.end === next.end ? current : next))
    }
    update()
    box.addEventListener('scroll', update, { passive: true })
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(update)
    observer?.observe(box)
    for (const child of box.children) observer?.observe(child)
    return () => {
      box.removeEventListener('scroll', update)
      observer?.disconnect()
    }
  }, [watch])
  return [ref, edgeFadeStyle(edges)]
}
