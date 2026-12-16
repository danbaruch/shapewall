// Imports PNG screenshots (and optional thumbnails, live HTML, element maps,
// and manifest metadata) produced by an external capture pipeline into a
// board's capture folder.
//
// Files are validated and staged into a sibling temp folder before any live
// file is replaced, so a corrupt PNG, symlink, or interrupted import never
// leaves a half-updated board. Replaced shots on the default environment are
// archived into versions/ (Before & After and history), and untouched pages
// keep their previous captures.

import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { PNG } from 'pngjs'
import { boardViewports, getBoard, getEnvironment, joinUrl, selectPages, thumbScale } from '../config.js'
import { compareEnvironments } from '../diff.js'
import { BoardBusyError, acquireBoardJob } from '../board-job.js'
import {
  archiveVersion,
  boardDir,
  capturesDir,
  entryVersion,
  pruneVersions,
  readJson,
  versionId,
  writeFileAtomic,
  writeJsonAtomic,
} from '../store.js'
import { cleanShotStages, recoverCaptureSwap } from './capture.js'
import { cleanNetworkSummary } from './network-summary.js'

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const MAX_PNG_BYTES = 25 * 1024 * 1024
const MAX_THUMB_BYTES = 10 * 1024 * 1024
const MAX_HTML_BYTES = 15 * 1024 * 1024
const MAX_ELEMENTS_BYTES = 5 * 1024 * 1024
const MAX_MANIFEST_BYTES = 5 * 1024 * 1024
const MAX_PNG_PIXELS = 50_000_000

const SHOT_STAGE = '.import-'
const importStagePrefix = (outDir) => path.join(path.dirname(outDir), `.${path.basename(outDir)}${SHOT_STAGE}`)

function readRegularSourceFile(file, maxBytes, label) {
  let stat
  try {
    stat = fs.lstatSync(file)
  } catch (error) {
    throw new Error(`${label}: cannot read file (${error.code || error.message})`, { cause: error })
  }
  if (stat.isSymbolicLink()) throw new Error(`${label}: symlinks are not allowed in imported captures`)
  if (!stat.isFile()) throw new Error(`${label}: not a regular file`)
  if (stat.size === 0) throw new Error(`${label}: file is empty`)
  if (stat.size > maxBytes) throw new Error(`${label}: exceeds the ${Math.round(maxBytes / 1048576)} MB import limit`)
  return fs.readFileSync(file)
}

function decodePng(buffer, label) {
  if (buffer.length < 24 || !buffer.subarray(0, 8).equals(PNG_SIGNATURE)) {
    throw new Error(`${label}: not a valid PNG file`)
  }
  // Inspect IHDR dimensions before full inflate to reject decompression bombs early.
  const width = buffer.readUInt32BE(16)
  const height = buffer.readUInt32BE(20)
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1) {
    throw new Error(`${label}: invalid PNG dimensions (${width}x${height})`)
  }
  if (width * height > MAX_PNG_PIXELS) {
    throw new Error(`${label}: PNG dimensions ${width}x${height} exceed the ${MAX_PNG_PIXELS.toLocaleString('en-US')} pixel limit`)
  }
  try {
    return PNG.sync.read(buffer)
  } catch (error) {
    throw new Error(`${label}: corrupt PNG (${String(error?.message || error).split('\n')[0]})`, { cause: error })
  }
}

// Area-averaged box filter downsample in pure JS (uses existing pngjs dep).
export function createThumbnail(png, scale) {
  const factor = Number.isFinite(scale) && scale > 0 && scale < 1 ? scale : 0.25
  const targetWidth = Math.max(1, Math.round(png.width * factor))
  const targetHeight = Math.max(1, Math.round(png.height * factor))
  if (targetWidth >= png.width && targetHeight >= png.height) return PNG.sync.write(png)
  const out = new PNG({ width: targetWidth, height: targetHeight })
  const src = png.data
  const dst = out.data
  const srcW = png.width
  const srcH = png.height
  for (let dy = 0; dy < targetHeight; dy += 1) {
    const sy0 = Math.floor((dy * srcH) / targetHeight)
    const sy1 = Math.max(sy0 + 1, Math.min(srcH, Math.floor(((dy + 1) * srcH) / targetHeight)))
    for (let dx = 0; dx < targetWidth; dx += 1) {
      const sx0 = Math.floor((dx * srcW) / targetWidth)
      const sx1 = Math.max(sx0 + 1, Math.min(srcW, Math.floor(((dx + 1) * srcW) / targetWidth)))
      let r = 0
      let g = 0
      let b = 0
      let a = 0
      let count = 0
      for (let sy = sy0; sy < sy1; sy += 1) {
        let row = (sy * srcW + sx0) * 4
        for (let sx = sx0; sx < sx1; sx += 1) {
          r += src[row]
          g += src[row + 1]
          b += src[row + 2]
          a += src[row + 3]
          row += 4
          count += 1
        }
      }
      const di = (dy * targetWidth + dx) * 4
      dst[di] = Math.round(r / count)
      dst[di + 1] = Math.round(g / count)
      dst[di + 2] = Math.round(b / count)
      dst[di + 3] = Math.round(a / count)
    }
  }
  return PNG.sync.write(out)
}

function cleanUrlString(value) {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  if (!trimmed || trimmed.length > 2048) return null
  if (trimmed.startsWith('/')) return trimmed
  try {
    const parsed = new URL(trimmed)
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? parsed.href : null
  } catch {
    return null
  }
}

function resolveSourceDirectory(rawDir, expectedNames) {
  if (typeof rawDir !== 'string' || !rawDir.trim()) {
    throw new Error('import needs a source folder path: shapewall import <dir>')
  }
  const resolved = path.resolve(rawDir)
  let stat
  try {
    stat = fs.statSync(resolved)
  } catch {
    throw new Error(`Import folder does not exist: ${resolved}`)
  }
  if (!stat.isDirectory()) throw new Error(`Import path is not a folder: ${resolved}`)
  const root = fs.realpathSync(resolved)
  const rootEntries = new Set(fs.readdirSync(root))
  const hasMatch = (entries) => [...expectedNames].some((name) => entries.has(name))
  if (hasMatch(rootEntries)) return { sourceDir: root, entries: rootEntries }

  // Convenience: if someone points at a board folder or export dir containing `captures/`, use it.
  const nested = path.join(root, 'captures')
  if (rootEntries.has('captures')) {
    try {
      const nestedStat = fs.lstatSync(nested)
      if (!nestedStat.isSymbolicLink() && nestedStat.isDirectory()) {
        const nestedEntries = new Set(fs.readdirSync(nested))
        if (hasMatch(nestedEntries)) return { sourceDir: nested, entries: nestedEntries }
      }
    } catch {
      /* ignore */
    }
  }
  return { sourceDir: root, entries: rootEntries }
}

function loadOptionalSourceManifest(sourceDir, entries) {
  if (!entries.has('manifest.json')) return null
  const file = path.join(sourceDir, 'manifest.json')
  const raw = readRegularSourceFile(file, MAX_MANIFEST_BYTES, 'manifest.json')
  try {
    const parsed = JSON.parse(raw.toString('utf8'))
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('top-level value must be a JSON object')
    }
    return parsed
  } catch (error) {
    throw new Error(`Invalid manifest.json in ${sourceDir}: ${String(error?.message || error).split('\n')[0]}`, { cause: error })
  }
}

function buildLiveMeta(htmlBuffer, elementsObj, sourceHtmlMeta) {
  const sha256 = createHash('sha256').update(htmlBuffer).digest('hex')
  const num = (value) => (typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 0)
  const meta = {
    status: 'ok',
    bytes: htmlBuffer.length,
    sha256,
    images: num(sourceHtmlMeta?.images),
    imagesDropped: num(sourceHtmlMeta?.imagesDropped),
    fonts: num(sourceHtmlMeta?.fonts),
    fontsDropped: num(sourceHtmlMeta?.fontsDropped),
  }
  if (sourceHtmlMeta?.colorScheme === 'light' || sourceHtmlMeta?.colorScheme === 'dark') {
    meta.colorScheme = sourceHtmlMeta.colorScheme
  }
  if (elementsObj && Array.isArray(elementsObj.elements)) {
    meta.elements = elementsObj.elements.length
  } else if (typeof sourceHtmlMeta?.elements === 'number' && Number.isFinite(sourceHtmlMeta.elements) && sourceHtmlMeta.elements >= 0) {
    meta.elements = sourceHtmlMeta.elements
  }
  return meta
}

function sameDirectory(a, b) {
  try {
    return fs.realpathSync(a) === fs.realpathSync(b)
  } catch {
    return path.resolve(a) === path.resolve(b)
  }
}

// Imports screenshots from `dir` into the board's captures folder.
// Returns { ok, board, env, imported, skipped, unmatched, total, dir, sourceDir, durationMs, shots }.
export async function importCaptures({ config, dir, boardId = null, envId = null, only = null, log = () => {} }) {
  const board = getBoard(config, boardId)
  const env = getEnvironment(board, envId)
  const isDefault = env.id === board.environments[0].id
  const keepVersions = isDefault && config.versions > 0
  const pages = selectPages(board, only)
  const viewports = boardViewports(config, board)
  const baseUrl = isDefault ? board.baseUrl : env.baseUrl

  const tasks = pages.flatMap((page) => page.viewports.map((viewportName) => ({ page, viewportName })))
  const expectedNames = new Set(tasks.map(({ page, viewportName }) => `${page.id}.${viewportName}.png`))
  const allBoardShotNames = new Set(board.pages.flatMap((page) => page.viewports.map((viewportName) => `${page.id}.${viewportName}.png`)))

  const { sourceDir, entries } = resolveSourceDirectory(dir, expectedNames)
  const finalDir = capturesDir(config, board.id, env.id)
  if (sameDirectory(sourceDir, finalDir)) {
    throw new Error(`Import source folder cannot be the board's own captures folder (${finalDir}).`)
  }

  const matched = []
  const skipped = []
  for (const task of tasks) {
    const filename = `${task.page.id}.${task.viewportName}.png`
    if (entries.has(filename)) matched.push({ ...task, filename })
    else skipped.push({ page: task.page.id, viewport: task.viewportName, file: filename })
  }

  const unmatched = [...entries]
    .filter((name) => name.endsWith('.png') && !name.endsWith('.thumb.png') && !allBoardShotNames.has(name))
    .sort()

  if (!matched.length) {
    const expectedSample = [...expectedNames].slice(0, 4).join(', ')
    const foundPngs = [...entries].filter((name) => name.endsWith('.png') && !name.endsWith('.thumb.png')).sort()
    const foundNote = foundPngs.length
      ? ` (found: ${foundPngs.slice(0, 5).join(', ')}${foundPngs.length > 5 ? ', ...' : ''})`
      : ' (no .png files found)'
    throw new Error(`No matching screenshots found in ${sourceDir}. Expected files named like ${expectedSample}${foundNote}.`)
  }

  const sourceManifest = loadOptionalSourceManifest(sourceDir, entries)
  const boardPageIds = new Set(board.pages.map((page) => page.id))

  const bDir = boardDir(config, board.id)
  fs.mkdirSync(bDir, { recursive: true })
  const job = acquireBoardJob(config, board.id, 'capture')
  if (!job.ok) throw new BoardBusyError(job.holder, board.id)

  const statusFile = path.join(bDir, 'status.json')
  const started = Date.now()
  const status = {
    state: 'running',
    startedAt: new Date().toISOString(),
    finishedAt: null,
    done: 0,
    total: matched.length,
    failed: 0,
    error: null,
    env: isDefault ? null : env.id,
    pid: process.pid,
  }
  const writeStatus = () => writeJsonAtomic(statusFile, status)
  let stageDir = null

  try {
    writeStatus()
    recoverCaptureSwap(finalDir)
    cleanShotStages(finalDir)
    fs.mkdirSync(path.dirname(finalDir), { recursive: true })
    stageDir = fs.mkdtempSync(importStagePrefix(finalDir))

    const where = isDefault ? board.id : `${board.id} (${env.id})`
    log(`Importing ${matched.length} shot${matched.length === 1 ? '' : 's'} into board "${where}" from ${sourceDir}`)

    const stagedShots = []
    for (const item of matched) {
      const { page, viewportName, filename } = item
      const stem = `${page.id}.${viewportName}`
      const pngBuffer = readRegularSourceFile(path.join(sourceDir, filename), MAX_PNG_BYTES, filename)
      const decoded = decodePng(pngBuffer, filename)

      const thumbName = `${stem}.thumb.png`
      let thumbBuffer
      let generatedThumb = false
      if (entries.has(thumbName)) {
        thumbBuffer = readRegularSourceFile(path.join(sourceDir, thumbName), MAX_THUMB_BYTES, thumbName)
        decodePng(thumbBuffer, thumbName)
      } else {
        const scale = thumbScale(viewportName, viewports[viewportName]) || 0.25
        thumbBuffer = createThumbnail(decoded, scale)
        generatedThumb = true
      }

      const htmlName = `${stem}.html`
      let htmlBuffer = null
      if (entries.has(htmlName)) {
        htmlBuffer = readRegularSourceFile(path.join(sourceDir, htmlName), MAX_HTML_BYTES, htmlName)
      }

      const elementsName = `${stem}.elements.json`
      let elementsBuffer = null
      let elementsObj = null
      if (entries.has(elementsName)) {
        elementsBuffer = readRegularSourceFile(path.join(sourceDir, elementsName), MAX_ELEMENTS_BYTES, elementsName)
        try {
          elementsObj = JSON.parse(elementsBuffer.toString('utf8'))
          if (!elementsObj || typeof elementsObj !== 'object' || Array.isArray(elementsObj)) {
            throw new Error('top-level value must be a JSON object')
          }
        } catch (error) {
          throw new Error(`${elementsName}: invalid JSON (${String(error?.message || error).split('\n')[0]})`, { cause: error })
        }
      }

      writeFileAtomic(path.join(stageDir, filename), pngBuffer)
      writeFileAtomic(path.join(stageDir, thumbName), thumbBuffer)
      if (htmlBuffer) writeFileAtomic(path.join(stageDir, htmlName), htmlBuffer)
      if (elementsBuffer) writeFileAtomic(path.join(stageDir, elementsName), elementsBuffer)

      const srcEntry = sourceManifest?.pages?.[page.id]?.[viewportName]
      const defaultUrl = joinUrl(baseUrl, page.path)
      const url = cleanUrlString(srcEntry?.url) || defaultUrl
      const finalUrl = cleanUrlString(srcEntry?.finalUrl) || url
      const httpStatus =
        Number.isInteger(srcEntry?.httpStatus) && srcEntry.httpStatus >= 100 && srcEntry.httpStatus <= 599 ? srcEntry.httpStatus : null
      const ms = typeof srcEntry?.ms === 'number' && Number.isFinite(srcEntry.ms) && srcEntry.ms >= 0 ? srcEntry.ms : 0
      const links = Array.isArray(srcEntry?.links)
        ? [...new Set(srcEntry.links.filter((id) => typeof id === 'string' && boardPageIds.has(id)))].slice(0, 500)
        : null
      const networkSummary = cleanNetworkSummary(srcEntry?.networkSummary)

      const entry = {
        status: 'ok',
        url,
        finalUrl,
        httpStatus,
        ...(httpStatus !== null && srcEntry?.expectedStatus === true ? { expectedStatus: true } : {}),
        networkSummary: networkSummary || null,
        bytes: pngBuffer.length,
        ms,
        html: htmlBuffer ? buildLiveMeta(htmlBuffer, elementsObj, srcEntry?.html) : null,
        ...(links ? { links } : {}),
        version: versionId(new Date()),
        imported: true,
      }

      stagedShots.push({
        page,
        viewportName,
        stem,
        width: decoded.width,
        height: decoded.height,
        hasHtml: Boolean(htmlBuffer),
        hasElements: Boolean(elementsBuffer),
        generatedThumb,
        entry,
      })

      status.done += 1
      writeStatus()
      const extras = [
        `${decoded.width}x${decoded.height}`,
        generatedThumb ? 'thumb generated' : 'thumb imported',
        ...(htmlBuffer ? ['html'] : []),
        ...(elementsBuffer ? ['elements'] : []),
      ]
      log(`  ok   ${page.id} ${viewportName} (${extras.join(', ')})`)
    }

    // All files validated and staged: now commit atomically into finalDir.
    const previous = readJson(path.join(finalDir, 'manifest.json'))
    fs.mkdirSync(finalDir, { recursive: true })

    const manifest = {
      board: board.id,
      capturedAt: new Date().toISOString(),
      durationMs: Date.now() - started,
      viewports,
      pages: {},
      ...(previous?.brokenLinks ? { brokenLinks: previous.brokenLinks } : {}),
    }

    // Preserve previous entries for untouched pages and viewports.
    if (previous?.pages && typeof previous.pages === 'object') {
      for (const page of board.pages) {
        const prevPage = previous.pages[page.id]
        if (!prevPage || typeof prevPage !== 'object') continue
        const kept = {}
        for (const viewportName of page.viewports) {
          if (prevPage[viewportName]) kept[viewportName] = prevPage[viewportName]
        }
        if (Object.keys(kept).length) manifest.pages[page.id] = kept
      }
    }

    for (const shot of stagedShots) {
      const { page, viewportName, stem, entry } = shot
      const prevEntry = previous?.pages?.[page.id]?.[viewportName]
      if (keepVersions && prevEntry?.status === 'ok') {
        archiveVersion(config, board.id, {
          fromDir: finalDir,
          pageId: page.id,
          viewport: viewportName,
          version: entryVersion(prevEntry, previous),
        })
      }
      const moveOrClean = (suffix, present) => {
        const dst = path.join(finalDir, `${stem}.${suffix}`)
        if (present) fs.renameSync(path.join(stageDir, `${stem}.${suffix}`), dst)
        else fs.rmSync(dst, { force: true })
      }
      moveOrClean('thumb.png', true)
      moveOrClean('html', shot.hasHtml)
      moveOrClean('elements.json', shot.hasElements)
      moveOrClean('png', true)

      manifest.pages[page.id] = { ...(manifest.pages[page.id] || {}), [viewportName]: entry }
    }

    manifest.durationMs = Date.now() - started
    writeJsonAtomic(path.join(finalDir, 'manifest.json'), manifest)

    if (keepVersions) pruneVersions(config, board.id)
    if (!isDefault) {
      await compareEnvironments(config, board, board.environments[0].id, env.id).catch((error) =>
        log(`  (diffs not computed: ${error.message})`),
      )
    }

    status.state = 'done'
    status.finishedAt = new Date().toISOString()
    writeStatus()

    if (skipped.length) {
      log(
        `  skipped ${skipped.length} configured shot${skipped.length === 1 ? '' : 's'} not in folder (${skipped
          .slice(0, 5)
          .map((item) => item.file)
          .join(', ')}${skipped.length > 5 ? ', ...' : ''})`,
      )
    }
    if (unmatched.length) {
      log(
        `  ignored ${unmatched.length} unmatched PNG${unmatched.length === 1 ? '' : 's'} (${unmatched.slice(0, 5).join(', ')}${unmatched.length > 5 ? ', ...' : ''})`,
      )
    }
    log(
      `Done: imported ${stagedShots.length} shot${stagedShots.length === 1 ? '' : 's'} (${Math.round(manifest.durationMs / 100) / 10}s). Files in ${finalDir}`,
    )

    return {
      ok: true,
      board: board.id,
      env: env.id,
      imported: stagedShots.length,
      skipped: skipped.map((item) => ({ page: item.page, viewport: item.viewport, file: item.file })),
      unmatched,
      total: tasks.length,
      dir: finalDir,
      sourceDir,
      durationMs: manifest.durationMs,
      shots: stagedShots.map((shot) => ({
        page: shot.page.id,
        viewport: shot.viewportName,
        status: 'ok',
        width: shot.width,
        height: shot.height,
        bytes: shot.entry.bytes,
        thumbGenerated: shot.generatedThumb,
        html: shot.hasHtml,
        elements: shot.hasElements,
        version: shot.entry.version,
      })),
    }
  } catch (error) {
    status.state = 'failed'
    status.error = String(error?.message || error).slice(0, 300)
    status.finishedAt = new Date().toISOString()
    writeStatus()
    throw error
  } finally {
    if (stageDir) fs.rmSync(stageDir, { recursive: true, force: true })
    job.release()
  }
}
