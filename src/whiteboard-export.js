// Whiteboard exports for local Shapewall boards:
//   - excalidraw (.excalidraw v2 JSON with embedded screenshots, group frames, and bound arrows)
//   - tldraw (.tldr v1 JSON with frames, image assets, labels, and arrow bindings)
//   - images (grouped PNG folder + manifest.json for FigJam, Miro, Lucidchart, Slides)
// Also powers the MCP `export_whiteboard_manifest` tool so Claude Code / Codex can hand
// screenshots + layout coordinates + flow arrows directly to Figma MCP or Miro MCP.

import fs from 'node:fs'
import path from 'node:path'
import { getBoard } from './config.js'
import { boardView } from './server/app.js'
import { resolveFile } from './store.js'
import {
  WHITEBOARD_FORMATS,
  buildExcalidraw,
  buildMermaid,
  buildTldraw,
  imageDimensions,
  planWhiteboard,
  safeSlug,
} from './shared/whiteboard.js'

export { WHITEBOARD_FORMATS }

export function defaultWhiteboardOut({ format, boardId, journeyId = null }) {
  const base = journeyId ? `${safeSlug(boardId, 'board')}-${safeSlug(journeyId, 'journey')}` : safeSlug(boardId, 'board')
  if (format === 'excalidraw') return `${base}.excalidraw`
  if (format === 'tldraw') return `${base}.tldr`
  if (format === 'mermaid') return `${base}.mmd`
  if (format === 'images') return `${base}-screens`
  return 'shapewall-export'
}

function mimeFor(filePath) {
  const ext = path.extname(filePath).toLowerCase()
  if (ext === '.webp') return 'image/webp'
  if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg'
  return 'image/png'
}

// Build a whiteboard layout plan and resolve every captured screenshot file on disk.
export function buildLocalWhiteboardPlan(
  config,
  { boardId = null, journey: journeyArg = null, viewport = 'desktop', includeArrows = true } = {},
) {
  const board = getBoard(config, boardId)
  const view = boardView(config, board)
  const vpMode = String(viewport || 'desktop').toLowerCase()
  const knownViewports = Object.keys(view.viewports || {})
  if (vpMode !== 'all' && !knownViewports.includes(vpMode)) {
    throw new Error(`Unknown viewport "${viewport}". Choose one of: ${[...knownViewports, 'all'].join(', ')}.`)
  }

  let pickedJourney = null
  if (journeyArg) {
    const needle = String(journeyArg).trim().toLowerCase()
    pickedJourney =
      view.journeys.find((item) => item.id === journeyArg || item.id.toLowerCase() === needle) ||
      view.journeys.find((item) => item.name.toLowerCase() === needle)
    if (!pickedJourney) {
      const available = view.journeys.map((item) => item.id).join(', ')
      throw new Error(
        available
          ? `Unknown journey "${journeyArg}". Available journeys: ${available}.`
          : `No journeys are configured on board "${board.id}".`,
      )
    }
  }

  // Locate captured PNG/WebP files and read their exact dimensions from binary headers.
  const fileByKey = new Map()
  const dimensionsByKey = new Map()
  for (const page of view.board.pages) {
    const cap = view.captures?.[page.id] || {}
    for (const [vp, entry] of Object.entries(cap)) {
      if (!entry?.file) continue
      const fullPath = resolveFile(config, board.id, 'captures', entry.file)
      if (!fullPath) continue
      const key = `${page.id}:${vp}`
      fileByKey.set(key, fullPath)
      try {
        const fd = fs.openSync(fullPath, 'r')
        try {
          const head = Buffer.alloc(32)
          const read = fs.readSync(fd, head, 0, 32, 0)
          const dims = imageDimensions(head.subarray(0, read))
          if (dims) dimensionsByKey.set(key, dims)
        } finally {
          fs.closeSync(fd)
        }
      } catch {
        // Fall back to viewport dimensions if header cannot be read.
      }
    }
  }

  const plan = planWhiteboard({
    title: view.board.title,
    boardId: board.id,
    pages: view.board.pages,
    groups: view.board.groups,
    viewports: view.viewports,
    links: view.links,
    journey: pickedJourney,
    viewport: vpMode,
    includeArrows: Boolean(includeArrows),
    dimensionsByKey,
    availableByKey: (pageId, vp) => fileByKey.has(`${pageId}:${vp}`),
  })

  if (!plan.screens.length) {
    throw new Error(
      pickedJourney
        ? `No captured screenshots found for journey "${pickedJourney.name}". Run "shapewall capture" first.`
        : `No captured screenshots found for board "${board.id}". Run "shapewall capture" first.`,
    )
  }

  const filesByScreenId = new Map()
  for (const screen of plan.screens) {
    const fullPath = fileByKey.get(`${screen.pageId}:${screen.viewport}`)
    if (fullPath) {
      filesByScreenId.set(screen.id, {
        path: fullPath,
        mimeType: mimeFor(fullPath),
      })
    }
  }

  // Enrich manifest screens with local absolute paths for agent / MCP workflows.
  const manifestWithPaths = {
    ...plan.manifest,
    screens: plan.manifest.screens.map((s) => ({
      ...s,
      sourcePath: filesByScreenId.get(s.id)?.path || null,
    })),
  }

  return { board, view, plan, filesByScreenId, manifest: manifestWithPaths }
}

function loadEmbeddedAssets(filesByScreenId) {
  const assets = new Map()
  for (const [screenId, info] of filesByScreenId.entries()) {
    const bytes = fs.readFileSync(info.path)
    assets.set(screenId, {
      mimeType: info.mimeType,
      dataURL: `data:${info.mimeType};base64,${bytes.toString('base64')}`,
    })
  }
  return assets
}

export function exportWhiteboard(
  config,
  { format, out = null, boardId = null, journey = null, viewport = 'desktop', includeArrows = true } = {},
) {
  const fmt = String(format || '').toLowerCase()
  if (!WHITEBOARD_FORMATS.includes(fmt)) {
    throw new Error(`Unknown export format "${format}". Choose static, ${WHITEBOARD_FORMATS.join(', ')}.`)
  }
  const { board, plan, filesByScreenId, manifest } = buildLocalWhiteboardPlan(config, {
    boardId,
    journey,
    viewport,
    includeArrows,
  })
  const target = path.resolve(out || defaultWhiteboardOut({ format: fmt, boardId: board.id, journeyId: plan.journey?.id || null }))

  if (fmt === 'mermaid') {
    if (fs.existsSync(target) && fs.statSync(target).isDirectory()) {
      throw new Error(`${target} is a folder; pass a file path ending in .mmd.`)
    }
    const text = buildMermaid(plan)
    fs.mkdirSync(path.dirname(target), { recursive: true })
    fs.writeFileSync(target, text, 'utf8')
    return {
      format: fmt,
      out: target,
      board: board.id,
      journey: plan.journey ? plan.journey.id : null,
      screens: plan.screens.length,
      groups: plan.frames.length,
      arrows: plan.arrows.length,
      files: 1,
    }
  }

  if (fmt === 'excalidraw' || fmt === 'tldraw') {
    if (fs.existsSync(target) && fs.statSync(target).isDirectory()) {
      throw new Error(`${target} is a folder; pass a file path ending in .${fmt === 'excalidraw' ? 'excalidraw' : 'tldr'}.`)
    }
    const assets = loadEmbeddedAssets(filesByScreenId)
    const doc = fmt === 'excalidraw' ? buildExcalidraw(plan, assets) : buildTldraw(plan, assets)
    fs.mkdirSync(path.dirname(target), { recursive: true })
    fs.writeFileSync(target, JSON.stringify(doc, null, 2))
    return {
      format: fmt,
      out: target,
      board: board.id,
      journey: plan.journey ? plan.journey.id : null,
      screens: plan.screens.length,
      groups: plan.frames.length,
      arrows: plan.arrows.length,
      files: 1,
    }
  }

  // fmt === 'images': clean grouped folder + manifest.json
  if (fs.existsSync(target) && fs.readdirSync(target).length && !fs.existsSync(path.join(target, 'manifest.json'))) {
    throw new Error(`${target} is not empty and is not a previous Shapewall image export; pick another folder.`)
  }
  fs.rmSync(target, { recursive: true, force: true })
  fs.mkdirSync(target, { recursive: true })

  let written = 0
  for (const screen of plan.screens) {
    const info = filesByScreenId.get(screen.id)
    if (!info) continue
    const ext = path.extname(info.path) || '.png'
    const relName = screen.fileName.replace(/\.png$/i, ext)
    const dest = path.join(target, relName)
    fs.mkdirSync(path.dirname(dest), { recursive: true })
    fs.copyFileSync(info.path, dest)
    written += 1
  }
  // Manifest without local absolute machine paths so the exported folder stays portable.
  const portableManifest = {
    ...manifest,
    screens: plan.manifest.screens,
  }
  fs.writeFileSync(path.join(target, 'manifest.json'), JSON.stringify(portableManifest, null, 2))
  return {
    format: fmt,
    out: target,
    board: board.id,
    journey: plan.journey ? plan.journey.id : null,
    screens: plan.screens.length,
    groups: plan.frames.length,
    arrows: plan.arrows.length,
    files: written + 1,
  }
}
