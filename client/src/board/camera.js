import { contentExtent } from './contentExtent.js'
import { motionDuration } from '../lib/motion.js'

// Camera constants and bounds math for the board canvas.

export const MIN_ZOOM = 0.02
export const MAX_ZOOM = 4
export const FIT_OPTIONS = { padding: 0.16 }

// Bounds to fly to, with room above for the card's title row and the
// selected card's action bar (about `room` screen pixels), so the bar never
// has to sit on the card or its title.
export function withBarRoom(bounds, box, padding, room = 92) {
  if (!box?.width || !box?.height) return bounds
  const zoom = Math.min(box.width / bounds.width, box.height / bounds.height) / (1 + 2 * padding)
  const extra = room / Math.max(zoom, 0.01)
  return { ...bounds, y: bounds.y - extra, height: bounds.height + extra }
}

export function parseCamera(value) {
  const parts = String(value || '')
    .split(',')
    .map(Number)
  if (parts.length !== 3 || parts.some((part) => !Number.isFinite(part)) || parts[2] <= 0) return null
  return { x: parts[0], y: parts[1], zoom: parts[2] }
}

// "Go to page": fly to a page's own content (not the empty rest of its fixed
// frame, measured from its screenshots), with room above for the frame bar.
// Compare on a phone: the pair is wide and short, so it fills the screen
// width, its frames just below the room the frame bar needs.
// `instant`: no animation (the board's first view, from a link's `p`).
// Settles once the camera is placed.
export function flyToPage(flow, target, box, { phoneCompare, shotUrls, instant = false }) {
  const frame = target.frames[0]
  const duration = instant ? 0 : motionDuration(450)
  if (phoneCompare && frame && box?.width) {
    const zoom = Math.min(4, (box.width - 16) / target.w)
    const top = 54 + 16
    return Promise.resolve(flow.setViewport({ x: 8 - target.x * zoom, y: top - (target.y + frame.y) * zoom, zoom }, { duration }))
  }
  const fit = (share) =>
    flow.fitBounds(
      withBarRoom(
        { x: target.x, y: target.y, width: target.w, height: Math.min(target.h, (frame ? frame.y + frame.h * share : target.h) + 16) },
        box,
        0.12,
      ),
      { padding: 0.12, duration },
    )
  if (!frame || !shotUrls.length) return Promise.resolve(fit(1))
  return Promise.all(shotUrls.map((url) => contentExtent(url)))
    .then((shares) => fit(Math.max(0.2, ...shares)))
    .catch(() => fit(1))
}

// The box around a cluster of pins on one frame, with `pad` around them.
export function clusterBounds(target, frame, items, pad = 24) {
  const xs = items.map((item) => target.x + frame.x + (frame.w * item.spot.x) / 100)
  const ys = items.map((item) => target.y + frame.y + (frame.h * item.spot.y) / 100)
  return {
    x: Math.min(...xs) - pad,
    y: Math.min(...ys) - pad,
    width: Math.max(...xs) - Math.min(...xs) + pad * 2,
    height: Math.max(...ys) - Math.min(...ys) + pad * 2,
  }
}

// The first view of a board on a desktop. A board that fits at a readable
// zoom is fitted whole. A big one opens on its first group (the one at the
// top left), at a zoom where cards read as pages, not stamps: the rest of the
// board continues off screen and Fit (Shift+1) shows it all.
export const READABLE_ZOOM = 0.34
const SMALL_BOARD = 12
const START_MAX_ZOOM = 0.75
// Screen room above the first group for its label and the canvas notes.
export const START_TOP_BASE = 72
const START_LEFT = 40

// While the first-run tip or ImportedOk banner sits at the top of the canvas (CanvasNotes.jsx), the first view leaves
// this much more room above the board, so it never covers the first section's name.
export const TIP_ROOM = 48
// While the Follow bar (FollowBar.jsx) and PresenceBar share the row under CanvasNotes (top-14 when a note is open,
// top-3 when no note is open), leave enough extra room above START_TOP_BASE so neither bar covers the first section's name (IC4).
export const FOLLOW_ROOM = 60
export const FOLLOW_ROOM_COMPACT = 20
// On phones (390x844), CanvasNotes sits at top-3 (~12..68px), PresenceBar at top-14 (or top-3 with no note),
// and FollowBar below PresenceBar at top-28 (or top-16 with no note).
export const PHONE_TIP_ROOM = 28
export const PHONE_FOLLOW_ROOM = 120
export const PHONE_FOLLOW_ROOM_COMPACT = 72
// A group's label sits above its frame (nodes.jsx GroupFrameNode): a centred fit keeps this much above the frames.
const LABEL_ROOM = 28

// Fit options for the whole board with `top` extra screen pixels above it (the tip's room), for a canvas `height` high.
// React Flow's number padding is a share of the canvas; the top becomes that share in pixels plus the room.
export function fitOptionsWithRoom(top, height) {
  if (!top || !height) return FIT_OPTIONS
  const share = Math.floor((height - height / (1 + FIT_OPTIONS.padding)) * 0.5)
  return { padding: { x: FIT_OPTIONS.padding, bottom: FIT_OPTIONS.padding, top: `${share + top}px` } }
}

export function startViewport(nodes, box, padding = FIT_OPTIONS.padding, { top: room = 0 } = {}) {
  if (!box?.width || !box?.height || !nodes?.length) return null
  const START_TOP = START_TOP_BASE + room
  const groups = nodes.filter((node) => node.type === 'groupFrame')
  const all = groups.length ? groups : nodes
  const bounds = boundsOf(all)
  if (!bounds) return null
  const fitAll = Math.min(box.width / (bounds.width * (1 + 2 * padding)), box.height / (bounds.height * (1 + 2 * padding)))
  // A small board is fitted whole even when that is a little small to read.
  const pages = nodes.filter((node) => node.type !== 'groupFrame').length
  if (fitAll >= READABLE_ZOOM || !groups.length || pages <= SMALL_BOARD) return null
  const first = [...groups].sort((a, b) => a.position.y - b.position.y || a.position.x - b.position.x)[0]
  const width = first.width ?? first.style?.width ?? 0
  const height = first.height ?? first.style?.height ?? 0
  const fitFirst = Math.min((box.width - START_LEFT * 2) / width, (box.height - START_TOP - 24) / height)
  const zoom = Math.max(fitAll, READABLE_ZOOM, Math.min(START_MAX_ZOOM, fitFirst))
  return { x: START_LEFT - first.position.x * zoom, y: START_TOP - first.position.y * zoom, zoom }
}

// The whole board fitted (the zoom React Flow's fitView gives, with
// `padding`, at most `maxZoom`), centred across, and from the top when the
// fit leaves room above and below: a wide, short wall (a few pages in a row)
// sits under the toolbar, not in the middle of an empty canvas. `top`: screen
// pixels kept clear above it (the first-run tip, the Follow bar), plus the
// first group's label, which sits above the frames. Null when nothing is laid out.
export function fitWholeViewport(nodes, box, { padding = FIT_OPTIONS.padding, top = 0, maxZoom = MAX_ZOOM } = {}) {
  if (!box?.width || !box?.height || !nodes?.length) return null
  const bounds = boundsOf(nodes)
  if (!bounds?.width || !bounds?.height) return null
  // When top > 0 (CanvasNotes, FollowBar, PresenceBar), reserve START_TOP_BASE + top as the top clearance so
  // height-constrained boards never push the first group label behind the top bars; only apply `padding` at the
  // bottom (1 + padding) instead of double-charging top padding on top of `above`.
  const above = top > 0 ? START_TOP_BASE + top : LABEL_ROOM
  const availH = Math.max(1, box.height - above)
  const heightSpan = bounds.height * (1 + (top > 0 ? padding : 2 * padding))
  let fit = Math.min(box.width / (bounds.width * (1 + 2 * padding)), availH / heightSpan)
  // A big canvas (ultrawide, 4K): padding as a share of the board leaves
  // hundreds of empty pixels around it. There the margins are fixed: enough
  // for the tools at the bottom and a gap at the sides, and the board takes
  // the rest.
  if (box.width >= WIDE_CANVAS) {
    const byPixels = Math.min((box.width - 2 * WIDE_SIDE) / bounds.width, (availH - WIDE_BOTTOM) / bounds.height)
    fit = Math.max(fit, byPixels)
  }
  const zoom = Math.max(MIN_ZOOM, Math.min(maxZoom, fit))
  const x = (box.width - bounds.width * zoom) / 2 - bounds.x * zoom
  const centred = above + Math.max(0, availH - bounds.height * zoom) / 2 - bounds.y * zoom
  const fromTop = START_TOP_BASE + top - bounds.y * zoom
  return { x, y: Math.min(centred, fromTop), zoom }
}

// From this canvas width up, Fit keeps fixed margins (see fitWholeViewport).
export const WIDE_CANVAS = 1800
const WIDE_SIDE = 56
const WIDE_BOTTOM = 84

function boundsOf(nodes) {
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const node of nodes) {
    const width = node.width ?? node.style?.width ?? 0
    const height = node.height ?? node.style?.height ?? 0
    minX = Math.min(minX, node.position.x)
    minY = Math.min(minY, node.position.y)
    maxX = Math.max(maxX, node.position.x + width)
    maxY = Math.max(maxY, node.position.y + height)
  }
  return Number.isFinite(minX) ? { x: minX, y: minY, width: maxX - minX, height: maxY - minY } : null
}

// Whether a page can be drawn on as the camera stands, so drawing mode
// leaves the view alone: `frameBox` (flow coordinates, the part with
// content) at `viewport` inside the canvas `box`. No when it is drawn
// narrower than DRAW_WIDTH_MIN, or when less than DRAW_SHOWN_MIN of it is on
// screen (of the canvas instead, when the page is bigger than the canvas:
// zoomed in, a canvas full of page is plenty to draw on).
export const DRAW_SHOWN_MIN = 0.35
export const DRAW_WIDTH_MIN = 240
export function canDrawInPlace(frameBox, viewport, box) {
  if (!frameBox?.width || !frameBox?.height || !box?.width || !box?.height || !viewport?.zoom) return true
  const left = frameBox.x * viewport.zoom + viewport.x
  const top = frameBox.y * viewport.zoom + viewport.y
  const width = frameBox.width * viewport.zoom
  const height = frameBox.height * viewport.zoom
  if (width < DRAW_WIDTH_MIN) return false
  const shownW = Math.max(0, Math.min(left + width, box.width) - Math.max(left, 0))
  const shownH = Math.max(0, Math.min(top + height, box.height) - Math.max(top, 0))
  return (shownW * shownH) / Math.min(width * height, box.width * box.height) >= DRAW_SHOWN_MIN
}

// Drawing on a page (desktop), when it has to be fitted first (see
// canDrawInPlace): the frame in the canvas below the card's title row (`top`
// screen pixels) and above the drawing bar and the board's tools at the
// bottom, at a size to draw on (`frameBox` is the part with content).
// The whole of it fits, so the bar never covers it; only a page so long that
// it would show narrower than DRAW_MIN_WIDTH is shown wider, from its top
// (or around `focus`, 0 to 1 down the frame, when the pin is further down).
export const DRAW_ROOM = { top: 52, bottom: 112, side: 24 }
const DRAW_MIN_WIDTH = 280
const DRAW_MAX_ZOOM = 2
export function drawingViewport(frameBox, box, focus = 0.5) {
  if (!box?.width || !box?.height || !frameBox?.width || !frameBox?.height) return null
  const { top, bottom, side } = DRAW_ROOM
  const width = Math.max(1, box.width - side * 2)
  const height = Math.max(1, box.height - top - bottom)
  const fitWidth = width / frameBox.width
  const fitBoth = Math.min(fitWidth, height / frameBox.height)
  const zoom = Math.min(DRAW_MAX_ZOOM, MAX_ZOOM, Math.max(fitBoth, Math.min(fitWidth, DRAW_MIN_WIDTH / frameBox.width)))
  const shownW = frameBox.width * zoom
  const shownH = frameBox.height * zoom
  const x = side + (width - shownW) / 2 - frameBox.x * zoom
  let y = top + (height - shownH) / 2 - frameBox.y * zoom
  if (shownH > height) {
    y = top - frameBox.y * zoom
    const at = frameBox.y + frameBox.height * Math.min(1, Math.max(0, focus))
    // The pin below the first screenful: centre on it instead.
    if (y + at * zoom > top + height * 0.8) y = Math.max(top + height - (frameBox.y + frameBox.height) * zoom, top + height / 2 - at * zoom)
  }
  return { x, y, zoom }
}
