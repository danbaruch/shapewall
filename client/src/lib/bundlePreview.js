// Client-side preview reader for .shapewall.zip board bundles.
// Reads only the zip tail (EOCD + central directory) and inflates only
// `shapewall-bundle.json`, giving an instant preview even on 100+ MB bundles
// before uploading a single byte.

export const BUNDLE_MAX_ARCHIVE_BYTES = 250 * 1024 * 1024
const BUNDLE_FORMAT = 'shapewall-board-bundle'
const BUNDLE_MANIFEST_FILE = 'shapewall-bundle.json'
const MAX_PREVIEW_MANIFEST_BYTES = 10 * 1024 * 1024

export function formatBytes(bytes) {
  const n = Number(bytes) || 0
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10 * 1024 ? 1 : 0)} KB`
  return `${(n / (1024 * 1024)).toFixed(n < 100 * 1024 * 1024 ? 1 : 0)} MB`
}

async function inflateRaw(bytes) {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('Browser cannot preview compressed bundles; upload directly to validate.')
  }
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'))
  const out = await new Response(stream).arrayBuffer()
  return new Uint8Array(out)
}

function readU16(view, offset) {
  return view.getUint16(offset, true)
}

function readU32(view, offset) {
  return view.getUint32(offset, true)
}

export async function previewBundleFile(file) {
  if (!file || typeof file.size !== 'number') throw new Error('Choose a .shapewall.zip file.')
  if (file.size < 22) throw new Error('This file is too small to be a Shapewall board bundle.')
  if (file.size > BUNDLE_MAX_ARCHIVE_BYTES) {
    throw new Error(`This bundle is ${formatBytes(file.size)}, over the ${Math.round(BUNDLE_MAX_ARCHIVE_BYTES / 1048576)} MB upload limit.`)
  }

  // Read up to the last 66 KB to find EOCD (max 65535 comment + 22 header).
  const tailSize = Math.min(file.size, 66_000)
  const tailStart = file.size - tailSize
  const tailBuf = new Uint8Array(await file.slice(tailStart, file.size).arrayBuffer())
  const tailView = new DataView(tailBuf.buffer, tailBuf.byteOffset, tailBuf.byteLength)

  let endAt = -1
  for (let i = tailBuf.length - 22; i >= 0; i -= 1) {
    if (readU32(tailView, i) === 0x06054b50) {
      const commentLen = readU16(tailView, i + 20)
      if (i + 22 + commentLen === tailBuf.length) {
        endAt = i
        break
      }
    }
  }
  if (endAt < 0) throw new Error('Not a valid .shapewall.zip archive.')

  const totalEntries = readU16(tailView, endAt + 10)
  const cdSize = readU32(tailView, endAt + 12)
  const cdOffset = readU32(tailView, endAt + 16)
  if (totalEntries === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) {
    throw new Error('ZIP64 archives are not supported.')
  }
  if (cdOffset + cdSize > file.size) throw new Error('Archive central directory is truncated.')

  const cdBuf = new Uint8Array(await file.slice(cdOffset, cdOffset + cdSize).arrayBuffer())
  const cdView = new DataView(cdBuf.buffer, cdBuf.byteOffset, cdBuf.byteLength)
  const decoder = new TextDecoder('utf-8')

  let manifestEntry = null
  let at = 0
  for (let i = 0; i < totalEntries; i += 1) {
    if (at + 46 > cdBuf.length || readU32(cdView, at) !== 0x02014b50) {
      throw new Error('Archive central directory is corrupt.')
    }
    const flags = readU16(cdView, at + 8)
    const method = readU16(cdView, at + 10)
    const compressed = readU32(cdView, at + 20)
    const size = readU32(cdView, at + 24)
    const nameLen = readU16(cdView, at + 28)
    const extraLen = readU16(cdView, at + 30)
    const commentLen = readU16(cdView, at + 32)
    const localOffset = readU32(cdView, at + 42)
    const name = decoder.decode(cdBuf.subarray(at + 46, at + 46 + nameLen))
    at += 46 + nameLen + extraLen + commentLen
    if (name === BUNDLE_MANIFEST_FILE) {
      if (flags & 1) throw new Error('Encrypted zip archives are not supported.')
      manifestEntry = { method, compressed, size, localOffset }
      break
    }
  }
  if (!manifestEntry) {
    throw new Error('This zip is not a Shapewall board bundle (missing shapewall-bundle.json).')
  }
  if (manifestEntry.size > MAX_PREVIEW_MANIFEST_BYTES) {
    throw new Error('Bundle manifest is too large.')
  }

  const localHeaderBuf = new Uint8Array(await file.slice(manifestEntry.localOffset, manifestEntry.localOffset + 30).arrayBuffer())
  const localView = new DataView(localHeaderBuf.buffer, localHeaderBuf.byteOffset, localHeaderBuf.byteLength)
  if (readU32(localView, 0) !== 0x04034b50) throw new Error('Corrupt bundle header.')
  const localNameLen = readU16(localView, 26)
  const localExtraLen = readU16(localView, 28)
  const dataStart = manifestEntry.localOffset + 30 + localNameLen + localExtraLen
  const rawPayload = new Uint8Array(await file.slice(dataStart, dataStart + manifestEntry.compressed).arrayBuffer())

  let payload
  if (manifestEntry.method === 0) payload = rawPayload
  else if (manifestEntry.method === 8) payload = await inflateRaw(rawPayload)
  else throw new Error('Unsupported compression method in bundle.')

  let parsed
  try {
    parsed = JSON.parse(decoder.decode(payload))
  } catch {
    throw new Error('Bundle manifest is not valid JSON.')
  }
  if (!parsed || parsed.format !== BUNDLE_FORMAT) {
    throw new Error('Not a recognized Shapewall board bundle.')
  }
  if (parsed.schemaVersion !== 1) {
    throw new Error(`Unsupported bundle version (${parsed.schemaVersion}); update Shapewall first.`)
  }
  if (!Array.isArray(parsed.boards) || !parsed.boards.length) {
    throw new Error('Bundle contains no boards.')
  }

  const boards = parsed.boards.map((entry) => {
    const defBoard = entry?.definition?.board || {}
    const pages = Array.isArray(defBoard.pages) ? defBoard.pages : []
    const viewports = Object.keys(entry?.definition?.viewports || {})
    const groupCounts = new Map()
    for (const p of pages) {
      const g = p.group || 'Pages'
      groupCounts.set(g, (groupCounts.get(g) || 0) + 1)
    }
    const counts = entry.counts || {}
    return {
      id: entry.id,
      title: entry.title || defBoard.title || entry.id,
      pages: counts.pages ?? pages.length,
      shots: counts.shots ?? pages.reduce((n, p) => n + (p.viewports?.length || 1), 0),
      viewports: counts.viewports ?? viewports.length,
      viewportNames: viewports,
      journeys: counts.journeys ?? (defBoard.journeys?.length || 0),
      htmlSnapshots: counts.htmlSnapshots ?? 0,
      comments: counts.comments ?? 0,
      groups: [...groupCounts.entries()].map(([name, count]) => ({ name, count })),
    }
  })

  return {
    title: parsed.title || boards[0].title,
    appVersion: parsed.appVersion || null,
    exportedAt: parsed.exportedAt || null,
    fileSize: file.size,
    includes: {
      liveHtml: parsed.includes?.liveHtml !== false,
      comments: Boolean(parsed.includes?.comments),
    },
    boards,
    totals: {
      boards: boards.length,
      pages: boards.reduce((n, b) => n + b.pages, 0),
      shots: boards.reduce((n, b) => n + b.shots, 0),
      journeys: boards.reduce((n, b) => n + b.journeys, 0),
      htmlSnapshots: boards.reduce((n, b) => n + b.htmlSnapshots, 0),
      comments: boards.reduce((n, b) => n + b.comments, 0),
    },
  }
}
