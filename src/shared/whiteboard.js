// Pure, isomorphic whiteboard export builders (shared by CLI, MCP, and browser).
// Emits:
//  - Excalidraw (.excalidraw, version 2) with group frames, screen images, labels, and bound flow arrows
//  - tldraw (.tldr, file format version 1) with frames, image assets, labels, and arrow bindings
//  - Organized image manifest + zero-dependency Store ZIP builder for FigJam / Miro / Lucidchart / Slides

const DESKTOP_CARD_W = 360
const PHONE_CARD_W = 156
const MAX_CARD_H = 720
const FRAME_GAP_X = 16
const CARD_GAP_X = 72
const CARD_GAP_Y = 96
const LABEL_H = 28
const FRAME_PAD_X = 48
const FRAME_PAD_TOP = 56
const FRAME_PAD_BOTTOM = 44
const GROUP_GAP_X = 120
const GROUP_GAP_Y = 120
const PAGES_PER_ROW = 4
const GROUPS_PER_ROW = 2

export const WHITEBOARD_FORMATS = ['excalidraw', 'tldraw', 'images', 'mermaid']

export function safeSlug(value, fallback = 'item') {
  const clean = String(value || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48)
  return clean || fallback
}

// Deterministic short hash (FNV-1a 32-bit) for stable element IDs and seeds.
function fnv1a(text) {
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return h
}

function stableId(prefix, key) {
  const a = fnv1a(key).toString(36).padStart(7, '0')
  const b = fnv1a(`${key}#2`).toString(36).padStart(7, '0')
  return `${prefix}_${a}${b}`
}

// Parse PNG or WebP dimensions from raw bytes without external decoders.
export function imageDimensions(bytes) {
  if (!bytes || bytes.length < 24) return null
  // PNG signature: 89 50 4E 47 0D 0A 1A 0A, IHDR width/height at offsets 16..23 (big-endian)
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    const width = view.getUint32(16, false)
    const height = view.getUint32(20, false)
    if (width > 0 && height > 0) return { width, height }
  }
  // WebP: "RIFF" .... "WEBP"
  if (
    bytes.length >= 30 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    const chunk = String.fromCharCode(bytes[12], bytes[13], bytes[14], bytes[15])
    if (chunk === 'VP8X' && bytes.length >= 30) {
      const width = 1 + (bytes[24] | (bytes[25] << 8) | (bytes[26] << 16))
      const height = 1 + (bytes[27] | (bytes[28] << 8) | (bytes[29] << 16))
      if (width > 0 && height > 0) return { width, height }
    }
    if (chunk === 'VP8 ' && bytes.length >= 30) {
      const width = (bytes[26] | (bytes[27] << 8)) & 0x3fff
      const height = (bytes[28] | (bytes[29] << 8)) & 0x3fff
      if (width > 0 && height > 0) return { width, height }
    }
    if (chunk === 'VP8L' && bytes.length >= 25) {
      const bits = bytes[21] | (bytes[22] << 8) | (bytes[23] << 16) | (bytes[24] << 24)
      const width = (bits & 0x3fff) + 1
      const height = ((bits >> 14) & 0x3fff) + 1
      if (width > 0 && height > 0) return { width, height }
    }
  }
  return null
}

function cardSize(viewport, viewports, rawDims) {
  const vp = viewports?.[viewport]
  const fallbackW = vp?.width || (viewport === 'phone' ? 390 : 1440)
  const fallbackH = vp?.height || (viewport === 'phone' ? 844 : 960)
  const imgWidth = rawDims?.width || fallbackW
  const imgHeight = rawDims?.height || fallbackH
  const targetW = viewport === 'phone' ? PHONE_CARD_W : DESKTOP_CARD_W
  const ratio = imgHeight / Math.max(1, imgWidth)
  const height = Math.max(80, Math.min(MAX_CARD_H, Math.round(targetW * ratio)))
  return { width: targetW, height, imgWidth, imgHeight }
}

function resolveViewports(mode, viewports, pageViewports) {
  const all = Object.keys(viewports || { desktop: { width: 1440, height: 960 }, phone: { width: 390, height: 844 } })
  const wanted = mode === 'all' ? all : [all.includes(mode) ? mode : all[0]]
  if (!Array.isArray(pageViewports) || !pageViewports.length) return wanted
  const kept = wanted.filter((vp) => pageViewports.includes(vp))
  return kept.length ? kept : [all.find((vp) => pageViewports.includes(vp)) || wanted[0]]
}

// Compute deterministic coordinates, frames, screens, and flow arrows for a board or single journey.
// `dimensionsByKey`: optional Map/object mapping `${pageId}:${viewport}` -> { width, height }.
// `availableByKey`: optional Set/predicate checking whether `${pageId}:${viewport}` has a captured image.
export function planWhiteboard({
  title = 'Shapewall',
  boardId = 'board',
  pages = [],
  groups = [],
  viewports = { desktop: { width: 1440, height: 960 }, phone: { width: 390, height: 844 } },
  links = {},
  journey = null,
  viewport = 'desktop',
  includeArrows = true,
  dimensionsByKey = null,
  availableByKey = null,
} = {}) {
  const pageById = new Map(pages.map((p) => [p.id, p]))
  const getDims = (pageId, vp) => {
    const key = `${pageId}:${vp}`
    if (!dimensionsByKey) return null
    return dimensionsByKey instanceof Map ? dimensionsByKey.get(key) || null : dimensionsByKey[key] || null
  }
  const hasCapture = (pageId, vp) => {
    if (!availableByKey) return true
    const key = `${pageId}:${vp}`
    return typeof availableByKey === 'function' ? availableByKey(pageId, vp) : availableByKey.has(key)
  }

  const frames = []
  const screens = []
  const arrows = []
  const primaryScreenByPage = new Map()
  const vpLabel = (vp) => (vp === 'desktop' ? 'Desktop' : vp === 'phone' ? 'Phone' : vp[0].toUpperCase() + vp.slice(1))

  const placePageItem = ({ page, originX, originY, frameId, stepNumber = null, folderPrefix = '' }) => {
    const vps = resolveViewports(viewport, viewports, page.viewports).filter((vp) => hasCapture(page.id, vp))
    if (!vps.length) return { width: 0, height: 0, primary: null }
    let x = originX
    let maxH = 0
    let primary = null
    for (const vp of vps) {
      const dims = cardSize(vp, viewports, getDims(page.id, vp))
      const id = stableId('scr', `${boardId}:${journey?.id || 'all'}:${stepNumber ?? ''}:${page.id}:${vp}`)
      const baseTitle = stepNumber !== null ? `${stepNumber}. ${page.title || page.id}` : page.title || page.id
      const label = vps.length > 1 ? `${baseTitle} (${vpLabel(vp)})` : baseTitle
      const fileSlug = safeSlug(page.id)
      const stepPrefix = stepNumber !== null ? `${String(stepNumber).padStart(2, '0')}-` : ''
      const fileName = `${folderPrefix}${stepPrefix}${fileSlug}-${safeSlug(vp)}.png`
      const screen = {
        id,
        pageId: page.id,
        title: page.title || page.id,
        label,
        path: page.path || '',
        group: page.group || 'Pages',
        viewport: vp,
        stepNumber,
        frameId,
        fileName,
        x,
        y: originY + LABEL_H,
        width: dims.width,
        height: dims.height,
        imgWidth: dims.imgWidth,
        imgHeight: dims.imgHeight,
      }
      screens.push(screen)
      if (!primary) primary = screen
      x += dims.width + FRAME_GAP_X
      if (dims.height > maxH) maxH = dims.height
    }
    if (primary && !primaryScreenByPage.has(page.id)) primaryScreenByPage.set(page.id, primary)
    return { width: x - originX - FRAME_GAP_X, height: LABEL_H + maxH, primary }
  }

  if (journey) {
    // Lay out each path of the journey as a clean left-to-right flow row.
    const paths =
      Array.isArray(journey.paths) && journey.paths.length
        ? journey.paths
        : [
            {
              labels: [],
              steps: (journey.steps || []).filter((s) => typeof s === 'string'),
            },
          ]
    const frameId = stableId('frm', `${boardId}:journey:${journey.id}`)
    let maxRight = FRAME_PAD_X
    let curY = FRAME_PAD_TOP
    const edgeSeen = new Set()
    const screenAt = new Map() // `${pathIdx}:${stepIdx}` -> primary screen
    // Deduplicate shared prefix / pages across branches while keeping flow order readable.
    const placedByPage = new Map()

    paths.forEach((p, pathIdx) => {
      const stepPageIds = (p.steps || []).filter((pid) => pageById.has(pid))
      if (!stepPageIds.length) return
      let curX = FRAME_PAD_X
      let rowH = 0
      let prevScreen = null
      const branchLabel = Array.isArray(p.labels) && p.labels.length ? p.labels.join(' / ') : ''
      stepPageIds.forEach((pid, stepIdx) => {
        let screen = placedByPage.get(pid)
        if (!screen) {
          const placed = placePageItem({
            page: pageById.get(pid),
            originX: curX,
            originY: curY,
            frameId,
            stepNumber: placedByPage.size + 1,
          })
          screen = placed.primary
          if (screen) {
            placedByPage.set(pid, screen)
            curX += placed.width + CARD_GAP_X
            if (placed.height > rowH) rowH = placed.height
          }
        } else if (curX <= screen.x + screen.width) {
          curX = screen.x + screen.width + CARD_GAP_X
        }
        if (screen) {
          screenAt.set(`${pathIdx}:${stepIdx}`, screen)
          if (includeArrows && prevScreen && prevScreen.id !== screen.id) {
            const edgeKey = `${prevScreen.id}->${screen.id}`
            if (!edgeSeen.has(edgeKey)) {
              edgeSeen.add(edgeKey)
              arrows.push({
                id: stableId('arr', `${boardId}:j:${journey.id}:${edgeKey}`),
                fromScreenId: prevScreen.id,
                toScreenId: screen.id,
                fromPageId: prevScreen.pageId,
                toPageId: screen.pageId,
                label: pathIdx > 0 && stepIdx === 1 && branchLabel ? branchLabel : '',
              })
            }
          }
          prevScreen = screen
        }
      })
      if (curX - CARD_GAP_X > maxRight) maxRight = curX - CARD_GAP_X
      if (rowH > 0) curY += rowH + CARD_GAP_Y
    })

    const frameW = Math.max(480, maxRight + FRAME_PAD_X)
    const frameH = Math.max(320, curY - (curY > FRAME_PAD_TOP ? CARD_GAP_Y : 0) + FRAME_PAD_BOTTOM)
    frames.push({
      id: frameId,
      title: `${journey.name || journey.id} (Journey)`,
      x: 0,
      y: 0,
      width: frameW,
      height: frameH,
    })
  } else {
    // Whole board: place groups in a clean 2-column grid of labelled frames.
    const groupOrder = [...new Set([...(groups || []), ...pages.map((p) => p.group || 'Pages')])]
    const groupBlocks = []

    groupOrder.forEach((groupName, groupIdx) => {
      const members = pages.filter((p) => (p.group || 'Pages') === groupName)
      if (!members.length) return
      const frameId = stableId('frm', `${boardId}:group:${groupName}`)
      const folderPrefix = `${String(groupIdx + 1).padStart(2, '0')}-${safeSlug(groupName, 'pages')}/`

      // First measure and place relative to (0, 0), then translate to final block coordinates.
      const localScreensStart = screens.length
      let col = 0
      let curX = FRAME_PAD_X
      let curY = FRAME_PAD_TOP
      let rowH = 0
      let maxRight = FRAME_PAD_X

      for (const page of members) {
        const placed = placePageItem({ page, originX: curX, originY: curY, frameId, folderPrefix })
        if (!placed.primary) continue
        curX += placed.width + CARD_GAP_X
        if (curX - CARD_GAP_X > maxRight) maxRight = curX - CARD_GAP_X
        if (placed.height > rowH) rowH = placed.height
        col += 1
        if (col >= PAGES_PER_ROW) {
          col = 0
          curX = FRAME_PAD_X
          curY += rowH + CARD_GAP_Y
          rowH = 0
        }
      }

      const localScreens = screens.slice(localScreensStart)
      if (!localScreens.length) return
      const contentBottom = rowH > 0 ? curY + rowH : curY - CARD_GAP_Y
      groupBlocks.push({
        id: frameId,
        title: groupName,
        width: Math.max(420, maxRight + FRAME_PAD_X),
        height: Math.max(260, contentBottom + FRAME_PAD_BOTTOM),
        screens: localScreens,
      })
    })

    // Arrange group blocks into rows of GROUPS_PER_ROW.
    let bx = 0
    let by = 0
    let rowMaxH = 0
    groupBlocks.forEach((block, idx) => {
      if (idx > 0 && idx % GROUPS_PER_ROW === 0) {
        bx = 0
        by += rowMaxH + GROUP_GAP_Y
        rowMaxH = 0
      }
      frames.push({ id: block.id, title: block.title, x: bx, y: by, width: block.width, height: block.height })
      for (const s of block.screens) {
        s.x += bx
        s.y += by
      }
      bx += block.width + GROUP_GAP_X
      if (block.height > rowMaxH) rowMaxH = block.height
    })

    // Add real discovered page-to-page link arrows, filtering out global & section-wide
    // navbar/sidebar/footer hubs (>=50% of pages overall or within a group, min 3) so
    // whole-board exports show meaningful flows instead of navbar spaghetti.
    if (includeArrows && links && typeof links === 'object') {
      const normalized = new Map()
      for (const [fromId, list] of Object.entries(links)) {
        if (!primaryScreenByPage.has(fromId) || !Array.isArray(list)) continue
        const targets = new Set()
        for (const item of list) {
          const toId = typeof item === 'string' ? item : item?.to || item?.target || item?.pageId
          if (toId && toId !== fromId && primaryScreenByPage.has(toId)) targets.add(toId)
        }
        if (targets.size) normalized.set(fromId, targets)
      }

      // 1. Global nav hubs (linked from >=50% of pages with outgoing links, min 3)
      const hiddenTargets = new Set()
      if (normalized.size >= 3) {
        const globalCounts = new Map()
        for (const targets of normalized.values()) {
          for (const t of targets) globalCounts.set(t, (globalCounts.get(t) || 0) + 1)
        }
        const globalThreshold = Math.max(3, Math.ceil(normalized.size * 0.45))
        for (const [t, count] of globalCounts) {
          if (count >= globalThreshold) hiddenTargets.add(t)
        }
      }

      // 2. Per-group nav hubs (e.g., Marketing header/footer linked from >=50% of pages in that group, min 3)
      const hiddenByGroup = new Map()
      const sourcesByGroup = new Map()
      for (const fromId of normalized.keys()) {
        const g = pageById.get(fromId)?.group || 'Pages'
        if (!sourcesByGroup.has(g)) sourcesByGroup.set(g, [])
        sourcesByGroup.get(g).push(fromId)
      }
      for (const [g, groupSources] of sourcesByGroup) {
        if (groupSources.length < 3) continue
        const counts = new Map()
        for (const fromId of groupSources) {
          for (const t of normalized.get(fromId) || []) counts.set(t, (counts.get(t) || 0) + 1)
        }
        const threshold = Math.max(3, Math.ceil(groupSources.length * 0.5))
        const hide = new Set()
        for (const [t, count] of counts) {
          if (count >= threshold) hide.add(t)
        }
        if (hide.size) hiddenByGroup.set(g, hide)
      }

      const seen = new Set()
      for (const [fromId, targets] of normalized) {
        const fromScreen = primaryScreenByPage.get(fromId)
        const groupHide = hiddenByGroup.get(pageById.get(fromId)?.group || 'Pages')
        for (const toId of targets) {
          if (hiddenTargets.has(toId) || groupHide?.has(toId)) continue
          const toScreen = primaryScreenByPage.get(toId)
          if (!toScreen) continue
          const key = `${fromScreen.id}->${toScreen.id}`
          if (seen.has(key)) continue
          seen.add(key)
          arrows.push({
            id: stableId('arr', `${boardId}:link:${key}`),
            fromScreenId: fromScreen.id,
            toScreenId: toScreen.id,
            fromPageId: fromId,
            toPageId: toId,
            label: '',
          })
        }
      }
    }
  }

  const manifest = {
    schema: 'shapewall.whiteboard.v1',
    title,
    boardId,
    journey: journey ? { id: journey.id, name: journey.name || journey.id } : null,
    viewport,
    counts: { screens: screens.length, groups: frames.length, arrows: arrows.length },
    frames: frames.map(({ id, title: name, x, y, width, height }) => ({ id, title: name, x, y, width, height })),
    screens: screens.map((s) => ({
      id: s.id,
      pageId: s.pageId,
      title: s.title,
      path: s.path,
      group: s.group,
      viewport: s.viewport,
      stepNumber: s.stepNumber,
      file: s.fileName,
      x: s.x,
      y: s.y,
      width: s.width,
      height: s.height,
      imgWidth: s.imgWidth,
      imgHeight: s.imgHeight,
    })),
    arrows: arrows.map(({ id, fromPageId, toPageId, fromScreenId, toScreenId, label }) => ({
      id,
      fromPageId,
      toPageId,
      fromScreenId,
      toScreenId,
      ...(label ? { label } : {}),
    })),
  }

  return { title, boardId, journey, viewport, frames, screens, arrows, manifest }
}

// Compute clean start/end endpoints on two screen rectangles.
function arrowEndpoints(a, b) {
  const acx = a.x + a.width / 2
  const acy = a.y + a.height / 2
  const bcx = b.x + b.width / 2
  const bcy = b.y + b.height / 2
  const dx = bcx - acx
  const dy = bcy - acy
  const gap = 8
  if (Math.abs(dx) >= Math.abs(dy)) {
    if (dx >= 0) {
      return { x1: a.x + a.width + gap, y1: acy, x2: b.x - gap, y2: bcy }
    }
    return { x1: a.x - gap, y1: acy, x2: b.x + b.width + gap, y2: bcy }
  }
  if (dy >= 0) {
    return { x1: acx, y1: a.y + a.height + gap, x2: bcx, y2: b.y - gap }
  }
  return { x1: acx, y1: a.y - gap, x2: bcx, y2: b.y + b.height + gap }
}

// ---- Excalidraw (.excalidraw, version 2) ----

export function buildExcalidraw(plan, assetsByScreenId, { now = Date.now() } = {}) {
  const elements = []
  const files = {}
  const screenById = new Map(plan.screens.map((s) => [s.id, s]))
  const boundArrowsByScreen = new Map()
  for (const arrow of plan.arrows) {
    if (!boundArrowsByScreen.has(arrow.fromScreenId)) boundArrowsByScreen.set(arrow.fromScreenId, [])
    if (!boundArrowsByScreen.has(arrow.toScreenId)) boundArrowsByScreen.set(arrow.toScreenId, [])
    boundArrowsByScreen.get(arrow.fromScreenId).push({ id: arrow.id, type: 'arrow' })
    boundArrowsByScreen.get(arrow.toScreenId).push({ id: arrow.id, type: 'arrow' })
  }

  const baseEl = (id, overrides) => ({
    id,
    fillStyle: 'solid',
    strokeWidth: 1,
    strokeStyle: 'solid',
    roughness: 0,
    opacity: 100,
    angle: 0,
    strokeColor: '#94a3b8',
    backgroundColor: 'transparent',
    seed: fnv1a(id) & 0x7fffffff,
    version: 1,
    versionNonce: fnv1a(`${id}:v1`) & 0x7fffffff,
    isDeleted: false,
    groupIds: [],
    frameId: null,
    roundness: null,
    boundElements: null,
    updated: now,
    link: null,
    locked: false,
    ...overrides,
  })

  // 1. Frames
  for (const frame of plan.frames) {
    elements.push(
      baseEl(frame.id, {
        type: 'frame',
        name: frame.title,
        x: frame.x,
        y: frame.y,
        width: frame.width,
        height: frame.height,
        strokeColor: '#cbd5e1',
      }),
    )
  }

  // 2. Screen labels & embedded images
  for (const screen of plan.screens) {
    const asset = assetsByScreenId instanceof Map ? assetsByScreenId.get(screen.id) : assetsByScreenId?.[screen.id]
    if (!asset?.dataURL) continue
    const fileId = stableId('file', screen.id)
    files[fileId] = {
      mimeType: asset.mimeType || 'image/png',
      id: fileId,
      dataURL: asset.dataURL,
      created: now,
      lastRetrieved: now,
    }
    const labelId = stableId('lbl', screen.id)
    elements.push(
      baseEl(labelId, {
        type: 'text',
        x: screen.x,
        y: screen.y - LABEL_H + 4,
        width: screen.width,
        height: 20,
        frameId: screen.frameId,
        strokeColor: '#0f172a',
        text: screen.label,
        originalText: screen.label,
        fontSize: 15,
        fontFamily: 2,
        textAlign: 'left',
        verticalAlign: 'top',
        lineHeight: 1.25,
        containerId: null,
        autoResize: true,
      }),
    )
    elements.push(
      baseEl(screen.id, {
        type: 'image',
        x: screen.x,
        y: screen.y,
        width: screen.width,
        height: screen.height,
        frameId: screen.frameId,
        fileId,
        status: 'saved',
        scale: [1, 1],
        strokeColor: 'transparent',
        roundness: { type: 3 },
        boundElements: boundArrowsByScreen.get(screen.id) || null,
      }),
    )
  }

  // 3. Bound flow arrows (teal for journeys, quieter slate for whole-board link graphs)
  const isJourney = Boolean(plan.journey)
  const arrowColor = isJourney ? '#0f766e' : '#64748b'
  const arrowOpacity = isJourney ? 85 : 55
  for (const arrow of plan.arrows) {
    const a = screenById.get(arrow.fromScreenId)
    const b = screenById.get(arrow.toScreenId)
    if (!a || !b) continue
    const { x1, y1, x2, y2 } = arrowEndpoints(a, b)
    const dx = x2 - x1
    const dy = y2 - y1
    const labelElId = arrow.label ? stableId('albl', arrow.id) : null
    elements.push(
      baseEl(arrow.id, {
        type: 'arrow',
        x: x1,
        y: y1,
        width: Math.abs(dx),
        height: Math.abs(dy),
        strokeColor: arrowColor,
        strokeWidth: isJourney ? 2 : 1.5,
        opacity: arrowOpacity,
        points: [
          [0, 0],
          [dx, dy],
        ],
        lastCommittedPoint: null,
        startBinding: { elementId: a.id, focus: 0, gap: 6 },
        endBinding: { elementId: b.id, focus: 0, gap: 6 },
        startArrowhead: null,
        endArrowhead: 'arrow',
        elbowed: false,
        boundElements: labelElId ? [{ id: labelElId, type: 'text' }] : null,
      }),
    )
    if (labelElId) {
      elements.push(
        baseEl(labelElId, {
          type: 'text',
          x: x1 + dx / 2 - 40,
          y: y1 + dy / 2 - 10,
          width: 80,
          height: 20,
          strokeColor: '#0f766e',
          text: arrow.label,
          originalText: arrow.label,
          fontSize: 13,
          fontFamily: 2,
          textAlign: 'center',
          verticalAlign: 'middle',
          lineHeight: 1.25,
          containerId: arrow.id,
          autoResize: true,
        }),
      )
    }
  }

  return {
    type: 'excalidraw',
    version: 2,
    source: 'https://shapewall.com',
    elements,
    appState: {
      gridSize: null,
      viewBackgroundColor: '#f8fafc',
    },
    files,
  }
}

// ---- tldraw (.tldr, file format version 1) ----

// Minimal monotonic fractional index sequence ("a0", "a1", ... "a9", "aA" ... "az", "b0"...).
const INDEX_CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'
function fractionalIndex(n) {
  const base = INDEX_CHARS.length
  const hi = Math.floor(n / base)
  const lo = n % base
  if (hi < base) return `a${INDEX_CHARS[hi]}${INDEX_CHARS[lo]}`
  return `b${INDEX_CHARS[Math.floor(hi / base) % base]}${INDEX_CHARS[hi % base]}${INDEX_CHARS[lo]}`
}

const TLDRAW_SCHEMA = {
  schemaVersion: 2,
  sequences: {
    'com.tldraw.store': 5,
    'com.tldraw.asset': 1,
    'com.tldraw.camera': 1,
    'com.tldraw.document': 2,
    'com.tldraw.instance': 26,
    'com.tldraw.instance_page_state': 5,
    'com.tldraw.page': 1,
    'com.tldraw.instance_presence': 6,
    'com.tldraw.pointer': 1,
    'com.tldraw.shape': 4,
    'com.tldraw.user': 1,
    'com.tldraw.asset.image': 6,
    'com.tldraw.asset.video': 5,
    'com.tldraw.asset.bookmark': 2,
    'com.tldraw.shape.group': 0,
    'com.tldraw.shape.text': 4,
    'com.tldraw.shape.bookmark': 4,
    'com.tldraw.shape.draw': 5,
    'com.tldraw.shape.geo': 14,
    'com.tldraw.shape.note': 15,
    'com.tldraw.shape.line': 5,
    'com.tldraw.shape.frame': 1,
    'com.tldraw.shape.arrow': 8,
    'com.tldraw.shape.highlight': 4,
    'com.tldraw.shape.embed': 4,
    'com.tldraw.shape.image': 7,
    'com.tldraw.shape.video': 6,
    'com.tldraw.binding.arrow': 1,
  },
}

function richText(text) {
  const value = String(text || '')
  return {
    type: 'doc',
    content: [value ? { type: 'paragraph', content: [{ type: 'text', text: value }] } : { type: 'paragraph' }],
  }
}

export function buildTldraw(plan, assetsByScreenId) {
  const pageId = 'page:page'
  const records = [
    {
      gridSize: 10,
      name: plan.title || 'Shapewall',
      meta: {},
      id: 'document:document',
      typeName: 'document',
    },
    {
      meta: {},
      id: pageId,
      name: plan.journey ? plan.journey.name || plan.journey.id : plan.title || 'Board',
      index: 'a1',
      typeName: 'page',
    },
  ]

  let order = 1
  const nextIndex = () => fractionalIndex(order++)
  const frameById = new Map(plan.frames.map((f) => [f.id, f]))
  const screenShapeId = new Map()
  const screenById = new Map(plan.screens.map((s) => [s.id, s]))

  // 1. Group / journey frames
  for (const frame of plan.frames) {
    const id = `shape:${frame.id}`
    records.push({
      id,
      typeName: 'shape',
      type: 'frame',
      x: frame.x,
      y: frame.y,
      rotation: 0,
      isLocked: false,
      opacity: 1,
      meta: {},
      parentId: pageId,
      index: nextIndex(),
      props: {
        w: frame.width,
        h: frame.height,
        name: frame.title,
        color: 'grey',
      },
    })
  }

  // 2. Screen image assets, shapes, and titles
  for (const screen of plan.screens) {
    const asset = assetsByScreenId instanceof Map ? assetsByScreenId.get(screen.id) : assetsByScreenId?.[screen.id]
    if (!asset?.dataURL) continue
    const frame = frameById.get(screen.frameId)
    const parentId = frame ? `shape:${frame.id}` : pageId
    const relX = frame ? screen.x - frame.x : screen.x
    const relY = frame ? screen.y - frame.y : screen.y
    const assetId = `asset:${stableId('img', screen.id)}`
    const shapeId = `shape:${screen.id}`
    screenShapeId.set(screen.id, shapeId)

    records.push({
      id: assetId,
      typeName: 'asset',
      type: 'image',
      meta: {},
      props: {
        name: screen.fileName,
        src: asset.dataURL,
        w: screen.imgWidth,
        h: screen.imgHeight,
        mimeType: asset.mimeType || 'image/png',
        isAnimated: false,
      },
    })

    records.push({
      id: `shape:${stableId('txt', screen.id)}`,
      typeName: 'shape',
      type: 'text',
      x: relX,
      y: relY - LABEL_H + 2,
      rotation: 0,
      isLocked: false,
      opacity: 1,
      meta: {},
      parentId,
      index: nextIndex(),
      props: {
        color: 'black',
        size: 's',
        w: screen.width,
        font: 'sans',
        textAlign: 'start',
        autoSize: true,
        scale: 1,
        richText: richText(screen.label),
      },
    })

    records.push({
      id: shapeId,
      typeName: 'shape',
      type: 'image',
      x: relX,
      y: relY,
      rotation: 0,
      isLocked: false,
      opacity: 1,
      meta: {},
      parentId,
      index: nextIndex(),
      props: {
        w: screen.width,
        h: screen.height,
        assetId,
        playing: true,
        url: '',
        crop: null,
        flipX: false,
        flipY: false,
        altText: screen.label,
      },
    })
  }

  // 3. Flow arrows + bindings
  for (const arrow of plan.arrows) {
    const a = screenById.get(arrow.fromScreenId)
    const b = screenById.get(arrow.toScreenId)
    const fromShape = screenShapeId.get(arrow.fromScreenId)
    const toShape = screenShapeId.get(arrow.toScreenId)
    if (!a || !b || !fromShape || !toShape) continue
    const { x1, y1, x2, y2 } = arrowEndpoints(a, b)
    const arrowShapeId = `shape:${arrow.id}`
    records.push({
      id: arrowShapeId,
      typeName: 'shape',
      type: 'arrow',
      x: x1,
      y: y1,
      rotation: 0,
      isLocked: false,
      opacity: plan.journey ? 0.9 : 0.6,
      meta: {},
      parentId: pageId,
      index: nextIndex(),
      props: {
        kind: 'arc',
        elbowMidPoint: 0.5,
        dash: 'draw',
        size: 's',
        fill: 'none',
        color: plan.journey ? 'green' : 'grey',
        labelColor: 'black',
        bend: 0,
        start: { x: 0, y: 0 },
        end: { x: x2 - x1, y: y2 - y1 },
        arrowheadStart: 'none',
        arrowheadEnd: 'arrow',
        richText: richText(arrow.label || ''),
        labelPosition: 0.5,
        font: 'sans',
        scale: 1,
      },
    })
    records.push({
      id: `binding:${stableId('bs', arrow.id)}`,
      typeName: 'binding',
      type: 'arrow',
      fromId: arrowShapeId,
      toId: fromShape,
      meta: {},
      props: {
        isPrecise: false,
        isExact: false,
        normalizedAnchor: { x: 0.5, y: 0.5 },
        snap: 'none',
        terminal: 'start',
      },
    })
    records.push({
      id: `binding:${stableId('be', arrow.id)}`,
      typeName: 'binding',
      type: 'arrow',
      fromId: arrowShapeId,
      toId: toShape,
      meta: {},
      props: {
        isPrecise: false,
        isExact: false,
        normalizedAnchor: { x: 0.5, y: 0.5 },
        snap: 'none',
        terminal: 'end',
      },
    })
  }

  return {
    tldrawFileFormatVersion: 1,
    schema: TLDRAW_SCHEMA,
    records,
  }
}

// ---- Mermaid flowchart (.mmd) -- works natively in FigJam, Miro, Notion, GitHub, Linear, Lucidchart ----

function mermaidId(prefix, raw) {
  const clean = String(raw || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 36)
  return `${prefix}_${clean || 'node'}`
}

function mermaidLabel(text) {
  return String(text || '')
    .replace(/[\r\n]+/g, ' ')
    .replace(/"/g, "'")
    .trim()
}

export function buildMermaid(plan) {
  const isJourney = Boolean(plan.journey)
  const lines = [isJourney ? 'flowchart LR' : 'flowchart TB']

  // One node per unique pageId (Mermaid represents screens/flows, not duplicate viewports).
  const nodeByPage = new Map()
  const uniqueScreens = []
  for (const screen of plan.screens) {
    if (nodeByPage.has(screen.pageId)) continue
    let id = mermaidId('p', screen.pageId)
    while ([...nodeByPage.values()].includes(id)) id = `${id}_${nodeByPage.size}`
    nodeByPage.set(screen.pageId, id)
    uniqueScreens.push({ id, screen })
  }

  if (isJourney) {
    for (const { id, screen } of uniqueScreens) {
      const text = screen.stepNumber !== null ? `${screen.stepNumber}. ${screen.title}` : screen.title
      lines.push(`  ${id}["${mermaidLabel(text)}"]`)
    }
  } else {
    const byFrame = new Map()
    for (const frame of plan.frames) byFrame.set(frame.id, { frame, items: [] })
    for (const item of uniqueScreens) {
      const bucket = byFrame.get(item.screen.frameId)
      if (bucket) bucket.items.push(item)
    }
    const usedSubIds = new Set()
    for (const { frame, items } of byFrame.values()) {
      if (!items.length) continue
      let subId = mermaidId('g', frame.title)
      while (usedSubIds.has(subId)) subId = `${subId}_${usedSubIds.size}`
      usedSubIds.add(subId)
      lines.push(`  subgraph ${subId}["${mermaidLabel(frame.title)}"]`)
      for (const { id, screen } of items) {
        lines.push(`    ${id}["${mermaidLabel(screen.title)}"]`)
      }
      lines.push('  end')
    }
  }

  const seenEdges = new Set()
  for (const arrow of plan.arrows) {
    const from = nodeByPage.get(arrow.fromPageId)
    const to = nodeByPage.get(arrow.toPageId)
    if (!from || !to || from === to) continue
    const edgeKey = `${from}->${to}:${arrow.label || ''}`
    if (seenEdges.has(edgeKey)) continue
    seenEdges.add(edgeKey)
    if (arrow.label) {
      lines.push(`  ${from} -->|"${mermaidLabel(arrow.label)}"| ${to}`)
    } else {
      lines.push(`  ${from} --> ${to}`)
    }
  }

  return `${lines.join('\n')}\n`
}

// ---- Zero-dependency uncompressed Store ZIP builder (for browser PNG pack downloads) ----

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let i = 0; i < 256; i += 1) {
    let c = i
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[i] = c >>> 0
  }
  return table
})()

function crc32(bytes) {
  let c = 0xffffffff
  for (let i = 0; i < bytes.length; i += 1) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

export function buildZip(entries) {
  const encoder = new TextEncoder()
  const localParts = []
  const centralParts = []
  let offset = 0

  for (const entry of entries) {
    const nameBytes = encoder.encode(entry.name)
    const data = entry.bytes instanceof Uint8Array ? entry.bytes : encoder.encode(String(entry.bytes))
    const crc = crc32(data)
    const size = data.length

    const local = new Uint8Array(30 + nameBytes.length)
    const lv = new DataView(local.buffer)
    lv.setUint32(0, 0x04034b50, true) // local file header signature
    lv.setUint16(4, 20, true) // version needed (2.0)
    lv.setUint16(6, 0x0800, true) // UTF-8 filename flag
    lv.setUint16(8, 0, true) // compression: 0 = store
    lv.setUint32(14, crc, true)
    lv.setUint32(18, size, true)
    lv.setUint32(22, size, true)
    lv.setUint16(26, nameBytes.length, true)
    local.set(nameBytes, 30)
    localParts.push(local, data)

    const central = new Uint8Array(46 + nameBytes.length)
    const cv = new DataView(central.buffer)
    cv.setUint32(0, 0x02014b50, true) // central directory header
    cv.setUint16(4, 20, true)
    cv.setUint16(6, 20, true)
    cv.setUint16(8, 0x0800, true)
    cv.setUint16(10, 0, true)
    cv.setUint32(16, crc, true)
    cv.setUint32(20, size, true)
    cv.setUint32(24, size, true)
    cv.setUint16(28, nameBytes.length, true)
    cv.setUint32(42, offset, true)
    central.set(nameBytes, 46)
    centralParts.push(central)

    offset += local.length + data.length
  }

  const centralSize = centralParts.reduce((sum, part) => sum + part.length, 0)
  const end = new Uint8Array(22)
  const ev = new DataView(end.buffer)
  ev.setUint32(0, 0x06054b50, true)
  ev.setUint16(8, entries.length, true)
  ev.setUint16(10, entries.length, true)
  ev.setUint32(12, centralSize, true)
  ev.setUint32(16, offset, true)

  const total = offset + centralSize + end.length
  const out = new Uint8Array(total)
  let pos = 0
  for (const part of localParts) {
    out.set(part, pos)
    pos += part.length
  }
  for (const part of centralParts) {
    out.set(part, pos)
    pos += part.length
  }
  out.set(end, pos)
  return out
}
