// Portable Shapewall board bundles (.shapewall.zip): export one or more boards
// from a local solo engine or hosted workspace into a single self-contained zip
// archive, and import them safely into another Shapewall workspace or machine.
//
// Security boundaries:
// - Export never includes auth sessions, tokens, localStorage, actions, setup,
//   block lists, hideSelectors, agent chats, or local filesystem paths.
// - Comments are opt-in on export (default OFF) and scrubbed on import through
//   cleanImportedComment + cleanImages (authors marked "(imported)", running
//   agent claims cleared).
// - Zip unpacking is strictly bounded: path traversal, backslashes, control
//   chars, symlinks, encrypted entries, duplicate names, zip-bomb compression
//   ratios, oversized entries, and CRC mismatches are all refused before any
//   board state is touched.
// - Every imported board, PNG, live HTML snapshot, and element map passes
//   through cleanDefinition + pushStore (worker-thread HTML/PNG cleaning,
//   storage quotas, atomic swap with rollback journal).

import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import { PNG } from 'pngjs'
import { ID_RE, thumbScale } from '../config.js'
import { HttpError } from '../shared/http.js'
import { createThumbnail } from '../capture/import.js'
import { cleanDefinition, PushError } from './push.js'
import { createZip } from './zip.js'
import { projectDir } from './projects.js'
import { createCommentStore } from './comments.js'
import { checkStorageQuota, cleanImages, readCommentFile, storeImages } from './comment-files.js'
import { cleanImportedComment } from './import.js'
import { transaction, hasCommentPolicy } from './db.js'
import { parseImageInputs } from '../comment-media.js'
import { portableManifest } from '../portable-capture.js'
import { CAPTURE_FILE_RE, readJson } from '../store.js'
import { listJourneys } from '../journeys.js'

export const BUNDLE_FORMAT = 'shapewall-board-bundle'
export const BUNDLE_SCHEMA_VERSION = 1
export const BUNDLE_MANIFEST_FILE = 'shapewall-bundle.json'
export const BUNDLE_MAX_ARCHIVE_BYTES = 250 * 1024 * 1024
export const BUNDLE_MAX_UNCOMPRESSED_BYTES = 600 * 1024 * 1024
export const BUNDLE_MAX_ENTRY_BYTES = 30 * 1024 * 1024
export const BUNDLE_MAX_MANIFEST_BYTES = 10 * 1024 * 1024
export const BUNDLE_MAX_ENTRIES = 10_000
export const BUNDLE_MAX_BOARDS = 20
export const BUNDLE_MAX_COMMENTS_PER_BOARD = 2_000
export const BUNDLE_MAX_BOMB_RATIO = 100
const BOMB_CHECK_MIN_BYTES = 1024 * 1024

export class BundleError extends HttpError {
  constructor(status, code, message) {
    super(status, code, message)
    this.name = 'BundleError'
    this.status = status
  }
}

const isObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value)

function safeZipEntryName(rawName) {
  if (typeof rawName !== 'string' || !rawName || rawName.length > 240) {
    throw new BundleError(400, 'invalid_zip', 'Archive contains an invalid file path.')
  }
  if (rawName.includes('\\') || rawName.startsWith('/')) {
    throw new BundleError(400, 'invalid_zip', 'Archive contains a disallowed file path.')
  }
  for (let i = 0; i < rawName.length; i += 1) {
    const code = rawName.charCodeAt(i)
    if (code < 32 || code === 127) throw new BundleError(400, 'invalid_zip', 'Archive contains control characters in a file path.')
  }
  if (rawName.endsWith('/')) return null // pure directory entry
  const segments = rawName.split('/')
  if (segments.some((seg) => !seg || seg === '.' || seg === '..')) {
    throw new BundleError(400, 'invalid_zip', 'Archive contains a path traversal segment.')
  }
  return rawName
}

// Strict bounded zip reader for untrusted uploads. Validates EOCD, central
// directory, file modes (refuses symlinks & special files), names, compression
// ratios, declared & actual uncompressed bounds, and CRC32.
export function readZipSafe(
  buffer,
  {
    maxArchiveBytes = BUNDLE_MAX_ARCHIVE_BYTES,
    maxUncompressedBytes = BUNDLE_MAX_UNCOMPRESSED_BYTES,
    maxEntryBytes = BUNDLE_MAX_ENTRY_BYTES,
    maxEntries = BUNDLE_MAX_ENTRIES,
  } = {},
) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 22) {
    throw new BundleError(400, 'invalid_zip', 'Not a valid .shapewall.zip archive.')
  }
  if (buffer.length > maxArchiveBytes) {
    throw new BundleError(413, 'bundle_too_large', `Bundle exceeds the ${Math.round(maxArchiveBytes / 1048576)} MB upload limit.`)
  }
  // Scan backwards for End of Central Directory (max 65535-byte comment + 22-byte header).
  const minEnd = Math.max(0, buffer.length - 65557)
  let endAt = -1
  for (let i = buffer.length - 22; i >= minEnd; i -= 1) {
    if (buffer.readUInt32LE(i) === 0x06054b50) {
      const commentLen = buffer.readUInt16LE(i + 20)
      if (i + 22 + commentLen === buffer.length) {
        endAt = i
        break
      }
    }
  }
  if (endAt < 0) throw new BundleError(400, 'invalid_zip', 'Not a valid .shapewall.zip archive.')
  const diskNum = buffer.readUInt16LE(endAt + 4)
  const cdDisk = buffer.readUInt16LE(endAt + 6)
  const diskEntries = buffer.readUInt16LE(endAt + 8)
  const totalEntries = buffer.readUInt16LE(endAt + 10)
  const cdSize = buffer.readUInt32LE(endAt + 12)
  const cdOffset = buffer.readUInt32LE(endAt + 16)
  if (diskNum !== 0 || cdDisk !== 0 || diskEntries !== totalEntries) {
    throw new BundleError(400, 'invalid_zip', 'Multi-disk zip archives are not supported.')
  }
  if (totalEntries === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) {
    throw new BundleError(400, 'invalid_zip', 'ZIP64 archives are not supported.')
  }
  if (totalEntries > maxEntries) {
    throw new BundleError(413, 'too_many_files', `Archive contains more than ${maxEntries} entries.`)
  }
  if (cdOffset + cdSize > endAt) {
    throw new BundleError(400, 'invalid_zip', 'Archive central directory is truncated or corrupt.')
  }

  const files = new Map()
  let at = cdOffset
  let totalUncompressed = 0
  const cdEnd = cdOffset + cdSize

  for (let index = 0; index < totalEntries; index += 1) {
    if (at + 46 > cdEnd || buffer.readUInt32LE(at) !== 0x02014b50) {
      throw new BundleError(400, 'invalid_zip', 'Corrupt archive central directory.')
    }
    const versionMadeBy = buffer.readUInt16LE(at + 4)
    const flags = buffer.readUInt16LE(at + 8)
    const method = buffer.readUInt16LE(at + 10)
    const crc = buffer.readUInt32LE(at + 16)
    const compressed = buffer.readUInt32LE(at + 20)
    const declaredSize = buffer.readUInt32LE(at + 24)
    const nameLen = buffer.readUInt16LE(at + 28)
    const extraLen = buffer.readUInt16LE(at + 30)
    const commentLen = buffer.readUInt16LE(at + 32)
    const externalAttr = buffer.readUInt32LE(at + 38)
    const localOffset = buffer.readUInt32LE(at + 42)

    const recordEnd = at + 46 + nameLen + extraLen + commentLen
    if (recordEnd > cdEnd) throw new BundleError(400, 'invalid_zip', 'Truncated archive entry header.')

    if (flags & 0x01) throw new BundleError(400, 'encrypted_zip', 'Encrypted zip archives are not supported.')
    if (method !== 0 && method !== 8) {
      throw new BundleError(400, 'unsupported_zip', 'Archive uses an unsupported compression method.')
    }

    // Refuse Unix symlinks, FIFOs, devices, sockets.
    const madeByUnix = versionMadeBy >> 8 === 3
    if (madeByUnix) {
      const mode = (externalAttr >>> 16) & 0o170000
      if (mode === 0o120000) throw new BundleError(400, 'symlink_refused', 'Symlinks are not allowed in board bundles.')
      if (mode && mode !== 0o100000 && mode !== 0o040000) {
        throw new BundleError(400, 'invalid_zip', 'Special file types are not allowed in board bundles.')
      }
    }

    const rawName = buffer.subarray(at + 46, at + 46 + nameLen).toString('utf8')
    at = recordEnd
    const name = safeZipEntryName(rawName)
    if (!name) continue
    if (files.has(name)) throw new BundleError(400, 'invalid_zip', `Duplicate file in archive: ${name}`)

    if (declaredSize > maxEntryBytes) {
      throw new BundleError(413, 'entry_too_large', `File ${name} exceeds the ${Math.round(maxEntryBytes / 1048576)} MB file limit.`)
    }
    if (declaredSize > BOMB_CHECK_MIN_BYTES && compressed > 0 && declaredSize / compressed > BUNDLE_MAX_BOMB_RATIO) {
      throw new BundleError(400, 'zip_bomb', 'Archive rejected: suspicious compression ratio.')
    }
    if (totalUncompressed + declaredSize > maxUncompressedBytes) {
      throw new BundleError(
        413,
        'bundle_too_large',
        `Uncompressed archive size exceeds the ${Math.round(maxUncompressedBytes / 1048576)} MB limit.`,
      )
    }

    if (localOffset + 30 > cdOffset || buffer.readUInt32LE(localOffset) !== 0x04034b50) {
      throw new BundleError(400, 'invalid_zip', `Corrupt file header for ${name}.`)
    }
    const localNameLen = buffer.readUInt16LE(localOffset + 26)
    const localExtraLen = buffer.readUInt16LE(localOffset + 28)
    const dataAt = localOffset + 30 + localNameLen + localExtraLen
    if (dataAt + compressed > cdOffset) {
      throw new BundleError(400, 'invalid_zip', `Truncated file payload for ${name}.`)
    }
    const raw = buffer.subarray(dataAt, dataAt + compressed)
    let data
    if (method === 0) {
      data = Buffer.from(raw)
    } else {
      try {
        data = zlib.inflateRawSync(raw, { maxOutputLength: maxEntryBytes })
      } catch (error) {
        if (error?.code === 'ERR_BUFFER_TOO_LARGE') {
          throw new BundleError(413, 'entry_too_large', `File ${name} exceeds the uncompressed file limit.`)
        }
        throw new BundleError(400, 'invalid_zip', `Corrupt compressed data for ${name}.`)
      }
    }
    if (data.length > maxEntryBytes) {
      throw new BundleError(413, 'entry_too_large', `File ${name} exceeds the uncompressed file limit.`)
    }
    if (data.length > BOMB_CHECK_MIN_BYTES && compressed > 0 && data.length / compressed > BUNDLE_MAX_BOMB_RATIO) {
      throw new BundleError(400, 'zip_bomb', 'Archive rejected: suspicious compression ratio.')
    }
    totalUncompressed += data.length
    if (totalUncompressed > maxUncompressedBytes) {
      throw new BundleError(
        413,
        'bundle_too_large',
        `Uncompressed archive size exceeds the ${Math.round(maxUncompressedBytes / 1048576)} MB limit.`,
      )
    }
    if (declaredSize !== data.length) {
      throw new BundleError(400, 'invalid_zip', `Size mismatch for ${name}.`)
    }
    if (zlib.crc32(data) >>> 0 !== crc) {
      throw new BundleError(400, 'invalid_zip', `Checksum mismatch for ${name}.`)
    }
    files.set(name, data)
  }

  return files
}

function regularFileSize(file) {
  try {
    const stat = fs.lstatSync(file)
    if (stat.isSymbolicLink() || !stat.isFile()) return null
    return stat.size
  } catch {
    return null
  }
}

function readRegularFile(file) {
  try {
    const stat = fs.lstatSync(file)
    if (stat.isSymbolicLink() || !stat.isFile()) return null
    return fs.readFileSync(file)
  } catch {
    return null
  }
}

function mergedJourneys(boardDef, boardFolder) {
  const fromDef = Array.isArray(boardDef?.journeys) ? boardDef.journeys : []
  let combined = fromDef
  try {
    combined = listJourneys({ outputDir: path.dirname(boardFolder) }, { id: boardDef.id, journeys: fromDef, pages: boardDef.pages || [] })
  } catch {
    combined = fromDef
  }
  const seen = new Set()
  const out = []
  for (const item of combined) {
    if (!item?.id || seen.has(item.id)) continue
    seen.add(item.id)
    out.push({
      id: item.id,
      name: item.name || item.id,
      ...(item.description ? { description: item.description } : {}),
      steps: item.steps,
    })
  }
  return out
}

function exportableComments(t, projectId, boardId) {
  const store = createCommentStore(t, projectId, boardId)
  const list = store.list()
  const mediaFiles = new Set()
  const items = list.slice(0, BUNDLE_MAX_COMMENTS_PER_BOARD).map((comment, idx) => {
    const mapImages = (images) =>
      (images || [])
        .filter((img) => typeof img?.file === 'string' && img.file)
        .map((img) => {
          mediaFiles.add(img.file)
          return { file: img.file, name: img.name || 'image' }
        })
    const safeKind = (kind) => (['local', 'agent', 'guest'].includes(kind) ? kind : 'local')
    const replies = (comment.replies || []).map((reply) => ({
      id: reply.id,
      body: reply.body || '',
      author: reply.author || 'anonymous',
      authorKind: safeKind(reply.authorKind),
      createdAt: reply.createdAt,
      ...(reply.editedAt ? { editedAt: reply.editedAt } : {}),
      ...(reply.drawing ? { drawing: reply.drawing } : {}),
      ...(reply.images?.length ? { images: mapImages(reply.images) } : {}),
    }))
    const keySeed = `${boardId}:${comment.id}:${comment.createdAt}:${comment.body}`
    return {
      importKey: createHash('sha256').update(keySeed).digest('hex'),
      localId: Number.isSafeInteger(comment.id) && comment.id > 0 ? comment.id : idx + 1,
      pageId: comment.pageId,
      viewport: comment.viewport,
      x: comment.x,
      y: comment.y,
      body: comment.body || '',
      author: comment.author || 'anonymous',
      authorKind: safeKind(comment.authorKind),
      anchor: comment.anchor || null,
      captureVersion: comment.captureVersion || null,
      status: comment.status === 'resolved' ? 'resolved' : 'open',
      createdAt: comment.createdAt,
      updatedAt: comment.updatedAt || comment.createdAt,
      resolvedAt: comment.resolvedAt || null,
      resolution: comment.resolution || null,
      agentStatus: ['queued', 'working'].includes(comment.agentStatus) ? null : comment.agentStatus || null,
      agentStatusAt: comment.agentStatusAt || null,
      reopenCount: comment.reopenCount || 0,
      reopenedAt: comment.reopenedAt || null,
      fixRef: comment.fixRef || null,
      editedAt: comment.editedAt || null,
      reactions: Array.isArray(comment.reactions)
        ? comment.reactions
            .filter((r) => r && typeof r.emoji === 'string' && Number.isInteger(r.count) && r.count >= 1)
            .map((r) => ({ emoji: r.emoji, count: r.count }))
        : [],
      ...(comment.drawing ? { drawing: comment.drawing } : {}),
      ...(comment.images?.length ? { images: mapImages(comment.images) } : {}),
      replies,
    }
  })
  return { items, mediaFiles: [...mediaFiles] }
}

function loadBoardExportState({ t, dataDir, projectId, boardId }) {
  const row = t.get(
    'SELECT board_id, definition, pushed_at FROM boards WHERE workspace_id = :ws AND project_id = :project AND board_id = :board',
    {
      project: projectId,
      board: boardId,
    },
  )
  if (!row) throw new BundleError(404, 'no_board', `Board "${boardId}" was not found.`)
  let stored
  try {
    stored = JSON.parse(row.definition)
  } catch {
    throw new BundleError(500, 'invalid_board', `Board "${boardId}" definition is unreadable.`)
  }
  const clean = cleanDefinition(stored, { environments: false })
  const board = clean.board
  const boardFolder = path.join(projectDir(dataDir, t.workspaceId, projectId), board.id)
  const capturesFolder = path.join(boardFolder, 'captures')
  const rawManifest = readJson(path.join(capturesFolder, 'manifest.json'))
  const journeys = mergedJourneys(board, boardFolder)
  const boardDef = { ...board, journeys }
  const definition = { ...clean, board: boardDef }

  const pngFiles = []
  const htmlFiles = []
  let pngBytes = 0
  let htmlBytes = 0
  if (fs.existsSync(capturesFolder)) {
    for (const name of fs.readdirSync(capturesFolder).sort()) {
      if (!CAPTURE_FILE_RE.test(name)) continue
      const full = path.join(capturesFolder, name)
      const size = regularFileSize(full)
      if (size === null) continue
      if (name.endsWith('.png')) {
        pngFiles.push({ name, full, size })
        pngBytes += size
      } else if (name.endsWith('.html') || name.endsWith('.elements.json')) {
        htmlFiles.push({ name, full, size })
        htmlBytes += size
      }
    }
  }

  const shots = pngFiles.filter((f) => !f.name.endsWith('.thumb.png')).length
  const htmlSnapshots = htmlFiles.filter((f) => f.name.endsWith('.html')).length
  const comments = exportableComments(t, projectId, board.id)
  let commentBytes = comments.items.length ? Buffer.byteLength(JSON.stringify(comments.items)) : 0
  const commentMedia = []
  for (const file of comments.mediaFiles) {
    const loaded = readCommentFile(t, projectId, board.id, file)
    if (loaded?.data) {
      const buffer = Buffer.from(loaded.data.buffer, loaded.data.byteOffset, loaded.data.byteLength)
      commentMedia.push({ file, buffer, mediaType: loaded.media_type })
      commentBytes += buffer.length
    }
  }

  return {
    id: board.id,
    title: board.title || board.id,
    definition,
    manifest: rawManifest ? portableManifest(rawManifest, boardDef) : null,
    pngFiles,
    htmlFiles,
    comments: comments.items,
    commentMedia,
    counts: {
      pages: board.pages.length,
      shots,
      viewports: Object.keys(clean.viewports || {}).length,
      journeys: journeys.length,
      htmlSnapshots,
      comments: comments.items.length,
    },
    estimatedBytes: {
      base: pngBytes,
      html: htmlBytes,
      comments: commentBytes,
    },
  }
}

export function bundleExportInfo({ t, dataDir, projectId, boardIds }) {
  const uniqueIds = [...new Set(boardIds || [])]
  if (!uniqueIds.length) throw new BundleError(400, 'no_boards', 'Pick at least one board to export.')
  if (uniqueIds.length > BUNDLE_MAX_BOARDS) {
    throw new BundleError(400, 'too_many_boards', `Export at most ${BUNDLE_MAX_BOARDS} boards in one bundle.`)
  }
  const boards = uniqueIds.map((boardId) => loadBoardExportState({ t, dataDir, projectId, boardId }))
  const totals = {
    boards: boards.length,
    pages: 0,
    shots: 0,
    journeys: 0,
    htmlSnapshots: 0,
    comments: 0,
  }
  const estimatedBytes = { base: 0, html: 0, comments: 0 }
  for (const board of boards) {
    totals.pages += board.counts.pages
    totals.shots += board.counts.shots
    totals.journeys += board.counts.journeys
    totals.htmlSnapshots += board.counts.htmlSnapshots
    totals.comments += board.counts.comments
    estimatedBytes.base += board.estimatedBytes.base
    estimatedBytes.html += board.estimatedBytes.html
    estimatedBytes.comments += board.estimatedBytes.comments
  }
  return {
    boards: boards.map((board) => ({
      id: board.id,
      title: board.title,
      counts: board.counts,
      estimatedBytes: board.estimatedBytes,
    })),
    totals,
    estimatedBytes,
  }
}

export async function streamBoardBundle({
  write,
  t,
  dataDir,
  projectId,
  boardIds,
  title = 'Shapewall',
  appVersion = '1.8.5',
  includeHtml = true,
  includeComments = false,
  now = new Date(),
}) {
  const uniqueIds = [...new Set(boardIds || [])]
  if (!uniqueIds.length) throw new BundleError(400, 'no_boards', 'Pick at least one board to export.')
  if (uniqueIds.length > BUNDLE_MAX_BOARDS) {
    throw new BundleError(400, 'too_many_boards', `Export at most ${BUNDLE_MAX_BOARDS} boards in one bundle.`)
  }
  const states = uniqueIds.map((boardId) => loadBoardExportState({ t, dataDir, projectId, boardId }))

  const bundleManifest = {
    format: BUNDLE_FORMAT,
    schemaVersion: BUNDLE_SCHEMA_VERSION,
    exportedAt: now.toISOString(),
    appVersion,
    title: String(title || states[0].title || 'Shapewall').slice(0, 120),
    includes: {
      liveHtml: Boolean(includeHtml),
      comments: Boolean(includeComments),
    },
    boards: states.map((state) => ({
      id: state.id,
      title: state.title,
      filesPrefix: `boards/${state.id}/`,
      definition: state.definition,
      manifest: state.manifest,
      counts: {
        ...state.counts,
        htmlSnapshots: includeHtml ? state.counts.htmlSnapshots : 0,
        comments: includeComments ? state.counts.comments : 0,
      },
      ...(includeComments && state.comments.length ? { commentsFile: `boards/${state.id}/comments.json` } : {}),
    })),
  }

  const zip = createZip(write, { now })
  await zip.add(BUNDLE_MANIFEST_FILE, JSON.stringify(bundleManifest, null, 2), { compress: true })

  for (const state of states) {
    const prefix = `boards/${state.id}/`
    for (const file of state.pngFiles) {
      const bytes = readRegularFile(file.full)
      if (!bytes) continue
      await zip.add(`${prefix}captures/${file.name}`, bytes, { compress: false })
    }
    if (includeHtml) {
      for (const file of state.htmlFiles) {
        const bytes = readRegularFile(file.full)
        if (!bytes) continue
        await zip.add(`${prefix}captures/${file.name}`, bytes, { compress: true })
      }
    }
    if (includeComments && state.comments.length) {
      await zip.add(`${prefix}comments.json`, JSON.stringify({ comments: state.comments }, null, 2), { compress: true })
      for (const media of state.commentMedia) {
        await zip.add(`${prefix}comment-media/${media.file}`, media.buffer, { compress: false })
      }
    }
  }

  await zip.finish()
  return {
    boards: states.length,
    shots: states.reduce((sum, s) => sum + s.counts.shots, 0),
    comments: includeComments ? states.reduce((sum, s) => sum + s.counts.comments, 0) : 0,
  }
}

export function parseBundleManifest(files) {
  const raw = files.get(BUNDLE_MANIFEST_FILE)
  if (!raw) {
    throw new BundleError(400, 'missing_manifest', 'This archive is not a Shapewall board bundle (missing shapewall-bundle.json).')
  }
  if (raw.length > BUNDLE_MAX_MANIFEST_BYTES) {
    throw new BundleError(413, 'manifest_too_large', 'Bundle manifest is too large.')
  }
  let parsed
  try {
    parsed = JSON.parse(raw.toString('utf8'))
  } catch {
    throw new BundleError(400, 'invalid_manifest', 'shapewall-bundle.json is not valid JSON.')
  }
  if (!isObject(parsed) || parsed.format !== BUNDLE_FORMAT) {
    throw new BundleError(400, 'invalid_manifest', 'Not a recognized Shapewall board bundle.')
  }
  if (parsed.schemaVersion !== BUNDLE_SCHEMA_VERSION) {
    throw new BundleError(400, 'unsupported_version', `Unsupported bundle version (${parsed.schemaVersion}); update Shapewall first.`)
  }
  if (!Array.isArray(parsed.boards) || !parsed.boards.length || parsed.boards.length > BUNDLE_MAX_BOARDS) {
    throw new BundleError(400, 'invalid_manifest', `Bundle must contain between 1 and ${BUNDLE_MAX_BOARDS} boards.`)
  }
  const seenIds = new Set()
  const boards = parsed.boards.map((entry, idx) => {
    if (!isObject(entry) || !isObject(entry.definition)) {
      throw new BundleError(400, 'invalid_manifest', `Bundle board ${idx + 1} is missing its board definition.`)
    }
    const id = typeof entry.id === 'string' ? entry.id : ''
    if (!ID_RE.test(id)) throw new BundleError(400, 'invalid_manifest', `Bundle board ${idx + 1} has an invalid id.`)
    if (seenIds.has(id)) throw new BundleError(400, 'invalid_manifest', `Bundle contains duplicate board id "${id}".`)
    seenIds.add(id)
    const filesPrefix = typeof entry.filesPrefix === 'string' ? entry.filesPrefix : `boards/${id}/`
    if (!/^boards\/[a-z0-9][a-z0-9-]{0,63}\/$/.test(filesPrefix)) {
      throw new BundleError(400, 'invalid_manifest', `Bundle board "${id}" has an invalid files prefix.`)
    }
    let clean
    try {
      clean = cleanDefinition(entry.definition, { environments: false })
    } catch (error) {
      throw new BundleError(400, 'invalid_board', error instanceof PushError ? error.message : `Invalid board "${id}" definition.`)
    }
    return {
      id,
      title: typeof entry.title === 'string' && entry.title.trim() ? entry.title.trim().slice(0, 120) : clean.board.title || id,
      filesPrefix,
      definition: clean,
      manifest: isObject(entry.manifest) ? entry.manifest : null,
      commentsFile: typeof entry.commentsFile === 'string' ? entry.commentsFile : null,
    }
  })
  return {
    title: typeof parsed.title === 'string' && parsed.title.trim() ? parsed.title.trim().slice(0, 120) : boards[0].title,
    appVersion: typeof parsed.appVersion === 'string' ? parsed.appVersion.slice(0, 32) : null,
    exportedAt: typeof parsed.exportedAt === 'string' ? parsed.exportedAt.slice(0, 40) : null,
    includes: {
      liveHtml: parsed.includes?.liveHtml !== false,
      comments: Boolean(parsed.includes?.comments),
    },
    boards,
  }
}

function uniqueBoardId(baseId, taken) {
  if (!taken.has(baseId)) return baseId
  for (let n = 2; n <= 999; n += 1) {
    const suffix = `-${n}`
    const candidate = `${baseId.slice(0, 64 - suffix.length)}${suffix}`
    if (!taken.has(candidate)) return candidate
  }
  throw new BundleError(409, 'board_id_conflict', `Could not pick a free board id for "${baseId}".`)
}

function slugBoardId(raw) {
  const cleaned = String(raw || '')
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64)
  return ID_RE.test(cleaned) ? cleaned : null
}

async function importBoardComments({ db, t, projectId, board, files, filesPrefix, commentsFile, cleaner, quotaBytes, userId, now }) {
  const rawBuf = commentsFile ? files.get(commentsFile) : null
  if (!rawBuf) return 0
  let parsed
  try {
    parsed = JSON.parse(rawBuf.toString('utf8'))
  } catch {
    throw new BundleError(400, 'invalid_comments', 'Bundle comments.json is not valid JSON.')
  }
  const rawList = Array.isArray(parsed?.comments) ? parsed.comments : Array.isArray(parsed) ? parsed : null
  if (!rawList) throw new BundleError(400, 'invalid_comments', 'Bundle comments.json has an invalid shape.')
  if (rawList.length > BUNDLE_MAX_COMMENTS_PER_BOARD) {
    throw new BundleError(400, 'too_many_comments', `Bundle exceeds ${BUNDLE_MAX_COMMENTS_PER_BOARD} comments per board.`)
  }
  const pageIds = new Set(board.pages.map((p) => p.id))
  const at = now.toISOString()
  let importedCount = 0

  for (const rawItem of rawList) {
    if (!isObject(rawItem)) continue
    // Prepare any comment/reply media files bundled under <filesPrefix>comment-media/<file>.
    const mediaMap = new Map()
    const collectMedia = async (images) => {
      if (!Array.isArray(images) || !images.length) return []
      const refs = []
      for (const img of images) {
        if (!img || typeof img.file !== 'string') continue
        const mediaBuf = files.get(`${filesPrefix}comment-media/${img.file}`)
        if (!mediaBuf) continue
        const mime =
          img.file.endsWith('.jpg') || img.file.endsWith('.jpeg')
            ? 'image/jpeg'
            : img.file.endsWith('.webp')
              ? 'image/webp'
              : img.file.endsWith('.gif')
                ? 'image/gif'
                : 'image/png'
        const parsedImgs = parseImageInputs([{ name: img.name || 'image', mediaType: mime, data: mediaBuf.toString('base64') }])
        const [cleaned] = await cleanImages(cleaner, parsedImgs)
        const ref = createHash('sha256').update(cleaned.buffer).digest('hex')
        mediaMap.set(ref, { cleaned, name: img.name || 'image' })
        refs.push({ ref, name: img.name || 'image' })
      }
      return refs
    }
    const imageRefs = await collectMedia(rawItem.images)
    const repliesWithRefs = []
    for (const reply of Array.isArray(rawItem.replies) ? rawItem.replies : []) {
      if (!isObject(reply)) continue
      const rRefs = await collectMedia(reply.images)
      repliesWithRefs.push({ ...reply, images: rRefs })
    }
    let clean
    try {
      clean = cleanImportedComment({ ...rawItem, images: imageRefs, replies: repliesWithRefs })
    } catch {
      continue // skip malformed comment rather than aborting valid captures
    }
    if (!pageIds.has(clean.pageId) && !clean.pageId.startsWith('variant:')) continue

    transaction(db, () => {
      const key = { project: projectId, board: board.id }
      const boardRow = t.get(
        'SELECT next_comment FROM boards WHERE workspace_id = :ws AND project_id = :project AND board_id = :board',
        key,
      )
      const nextNum = boardRow?.next_comment || 1
      t.run('UPDATE boards SET next_comment = :next WHERE workspace_id = :ws AND project_id = :project AND board_id = :board', {
        ...key,
        next: nextNum + 1,
      })
      t.run(
        `INSERT INTO comments (workspace_id, project_id, board_id, number, page_id, viewport, x, y, body, author, status, created_at, updated_at)
         VALUES (:ws, :project, :board, :number, :page, :viewport, :x, :y, :body, :author, :status, :created, :updated)`,
        {
          ...key,
          number: nextNum,
          page: clean.pageId,
          viewport: clean.viewport,
          x: clean.x,
          y: clean.y,
          body: clean.body,
          author: clean.author,
          status: clean.status,
          created: clean.createdAt,
          updated: clean.updatedAt,
        },
      )
      const storeAttached = (refs, replyId) => {
        const out = []
        for (const item of refs || []) {
          const entry = mediaMap.get(item.ref)
          if (!entry) continue
          if (Number.isFinite(quotaBytes)) checkStorageQuota(t, entry.cleaned.buffer.length, quotaBytes)
          const [stored] = storeImages(t, {
            projectId,
            boardId: board.id,
            commentNumber: nextNum,
            replyId,
            images: [entry.cleaned],
            at,
          })
          out.push({
            id: stored.file.split('.')[0],
            file: stored.file,
            name: item.name,
            mediaType: stored.mediaType,
            bytes: stored.bytes,
            width: stored.width,
            height: stored.height,
          })
        }
        return out
      }
      const commentImages = storeAttached(clean.images, null)
      const storedReplies = clean.replies.map((reply) => {
        const rImgs = storeAttached(reply.images, reply.id)
        const rest = { ...reply }
        delete rest.images
        return rImgs.length ? { ...rest, images: rImgs } : rest
      })
      const policySql = hasCommentPolicy(db)
        ? ', imported = 1, dispatch_hash = NULL, dispatch_by = NULL, dispatch_at = NULL, run_approved = 0'
        : ''
      t.run(
        `UPDATE comments SET
           anchor = :anchor, capture_version = :version, resolved_at = :resolvedAt, resolution = :resolution,
           replies = :replies, images = :images, drawing = :drawing, agent_status = :agentStatus,
           agent_status_at = :agentStatusAt, reopen_count = :reopenCount, reopened_at = :reopenedAt,
           fix_ref = :fixRef, edited_at = :editedAt, reactions = '[]', imported_by = :importedBy,
           import_author_kind = :authorKind, imported_at = :importedAt, import_orphan = 0,
           imported_reactions = :importedReactions${policySql}
         WHERE workspace_id = :ws AND project_id = :project AND board_id = :board AND number = :number`,
        {
          ...key,
          number: nextNum,
          anchor: clean.anchor ? JSON.stringify(clean.anchor) : null,
          version: clean.captureVersion,
          resolvedAt: clean.resolvedAt,
          resolution: clean.resolution,
          replies: JSON.stringify(storedReplies),
          images: commentImages.length ? JSON.stringify(commentImages) : null,
          drawing: clean.drawing ? JSON.stringify(clean.drawing) : null,
          agentStatus: clean.agentStatus,
          agentStatusAt: clean.agentStatusAt,
          reopenCount: clean.reopenCount,
          reopenedAt: clean.reopenedAt,
          fixRef: clean.fixRef,
          editedAt: clean.editedAt,
          importedBy: userId || null,
          authorKind: clean.authorKind,
          importedAt: at,
          importedReactions: JSON.stringify(clean.reactions || []),
        },
      )
      importedCount += 1
    })
  }
  return importedCount
}

export async function importBoardBundle({
  buffer,
  db,
  t,
  projectId,
  userId = null,
  pushStore,
  cleaner = null,
  quotaBytes = Infinity,
  options = {},
}) {
  const mode = options.mode === 'replace' ? 'replace' : 'create'
  const includeComments = options.includeComments !== false
  const now = options.now instanceof Date ? options.now : new Date()
  const files = readZipSafe(buffer)
  const bundle = parseBundleManifest(files)

  const existingRows = t.all('SELECT board_id FROM boards WHERE workspace_id = :ws AND project_id = :project', { project: projectId })
  const existingSet = new Set(existingRows.map((row) => row.board_id))
  const claimedIds = new Set(existingSet)

  // Plan target IDs & titles before touching pushStore.
  const plan = bundle.boards.map((entry) => {
    let targetId = entry.id
    let targetTitle = entry.title
    if (bundle.boards.length === 1) {
      if (typeof options.title === 'string' && options.title.trim()) {
        targetTitle = options.title.trim().slice(0, 120)
      }
      if (typeof options.boardId === 'string' && options.boardId.trim()) {
        const explicit = slugBoardId(options.boardId)
        if (!explicit) throw new BundleError(400, 'invalid_board_id', 'Board id must use lowercase letters, digits, and dashes.')
        targetId = explicit
      }
    }
    const existed = existingSet.has(targetId)
    if (mode === 'create' && existed) {
      targetId = uniqueBoardId(targetId, claimedIds)
    }
    claimedIds.add(targetId)
    return {
      ...entry,
      targetId,
      targetTitle,
      replaced: mode === 'replace' && existed,
    }
  })

  const openPushes = []
  const results = []
  try {
    for (const item of plan) {
      const defBoard = {
        ...item.definition.board,
        id: item.targetId,
        title: item.targetTitle,
      }
      const rawDef = {
        title: item.definition.title || bundle.title,
        viewports: item.definition.viewports,
        versions: item.definition.versions,
        board: defBoard,
      }
      const started = pushStore.start({ projectId, tokenId: null, raw: rawDef, now })
      openPushes.push(started.id)

      const capturesPrefix = `${item.filesPrefix}captures/`
      const captureEntries = []
      const thumbPresent = new Set()
      for (const [name, data] of files.entries()) {
        if (!name.startsWith(capturesPrefix)) continue
        const rel = name.slice(capturesPrefix.length)
        if (!rel || rel.includes('/') || !CAPTURE_FILE_RE.test(rel)) continue
        captureEntries.push({ name: rel, data })
        if (rel.endsWith('.thumb.png')) thumbPresent.add(rel)
      }

      let shots = 0
      let htmlSnapshots = 0
      for (const entry of captureEntries) {
        await pushStore.receive({
          pushId: started.id,
          projectId,
          area: 'captures',
          name: entry.name,
          body: entry.data,
          cleaner,
          now: () => now,
        })
        if (entry.name.endsWith('.png') && !entry.name.endsWith('.thumb.png')) {
          shots += 1
          const stem = entry.name.slice(0, -4)
          const thumbName = `${stem}.thumb.png`
          if (!thumbPresent.has(thumbName)) {
            const parts = stem.split('.')
            const viewportName = parts[parts.length - 1]
            const scale = thumbScale(viewportName, item.definition.viewports?.[viewportName]) || 0.25
            const decoded = PNG.sync.read(entry.data)
            const thumbBuf = createThumbnail(decoded, scale)
            await pushStore.receive({
              pushId: started.id,
              projectId,
              area: 'captures',
              name: thumbName,
              body: thumbBuf,
              cleaner,
              now: () => now,
            })
            thumbPresent.add(thumbName)
          }
        } else if (entry.name.endsWith('.html')) {
          htmlSnapshots += 1
        }
      }

      const manifest = item.manifest
        ? { ...item.manifest, board: item.targetId }
        : { board: item.targetId, capturedAt: bundle.exportedAt || now.toISOString(), viewports: item.definition.viewports, pages: {} }

      pushStore.commit({
        pushId: started.id,
        projectId,
        manifest,
        variants: [],
        now,
      })
      // Remove from rollback list once committed.
      const idx = openPushes.indexOf(started.id)
      if (idx >= 0) openPushes.splice(idx, 1)

      let importedComments = 0
      if (includeComments && item.commentsFile) {
        importedComments = await importBoardComments({
          db,
          t,
          projectId,
          board: defBoard,
          files,
          filesPrefix: item.filesPrefix,
          commentsFile: item.commentsFile,
          cleaner,
          quotaBytes,
          userId,
          now,
        })
      }

      results.push({
        id: item.targetId,
        sourceId: item.id,
        title: item.targetTitle,
        replaced: item.replaced,
        pages: defBoard.pages.length,
        shots,
        htmlSnapshots,
        journeys: (defBoard.journeys || []).length,
        comments: importedComments,
        boardUrl: `/w/${t.workspaceId}/p/${projectId}/?board=${encodeURIComponent(item.targetId)}`,
      })
    }
  } catch (error) {
    for (const pushId of openPushes) {
      try {
        pushStore.expire(pushId, now)
      } catch {
        /* best effort cleanup */
      }
    }
    if (error instanceof BundleError || error instanceof PushError) throw error
    throw new BundleError(400, 'import_failed', String(error?.message || error).slice(0, 240))
  }

  return {
    title: bundle.title,
    boards: results,
  }
}
