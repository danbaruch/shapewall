// HTTP routes for portable board bundles (.shapewall.zip):
// - Board API (/w/:ws/p/:pid/api): export one board (+ info/size preview) and
//   import a bundle into the current project (works identically on hosted
//   servers and local solo engine; never mounted on share links or public views).
// - Console API (/api/workspaces/:ws/...): multi-board project export (+ info),
//   import into an existing project, and import creating a new project.

import express from 'express'
import fs from 'node:fs'
import {
  BUNDLE_MAX_ARCHIVE_BYTES,
  BundleError,
  bundleExportInfo,
  importBoardBundle,
  parseBundleManifest,
  readZipSafe,
  streamBoardBundle,
} from './bundle.js'
import { ID_RE } from '../config.js'
import { createPushStore } from './push.js'
import { HttpError } from './http.js'
import { NEEDS } from './permissions.js'
import { slugFor } from './projects.js'
import { roleAtLeast } from './tenancy.js'

const PKG_VERSION = JSON.parse(fs.readFileSync(new URL('../../package.json', import.meta.url), 'utf8')).version

const rawZipBody = express.raw({
  type: 'application/zip',
  limit: BUNDLE_MAX_ARCHIVE_BYTES,
})

function safeFilenameSlug(raw, fallback = 'shapewall-board') {
  const slug = String(raw || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64)
  return slug || fallback
}

function dateStamp(now) {
  return now.toISOString().slice(0, 10)
}

function parseBoolParam(raw, fallback) {
  if (raw === undefined || raw === null || raw === '') return fallback
  const s = String(raw).toLowerCase()
  if (s === '1' || s === 'true' || s === 'yes') return true
  if (s === '0' || s === 'false' || s === 'no') return false
  return fallback
}

function parseBoardList(raw, allIds) {
  if (!raw) return allIds
  const requested = String(raw)
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
  if (!requested.length) return allIds
  for (const id of requested) {
    if (!ID_RE.test(id)) throw new BundleError(400, 'invalid_board_id', `Invalid board id "${id}".`)
    if (!allIds.includes(id)) throw new BundleError(404, 'no_board', `Board "${id}" was not found in this project.`)
  }
  return [...new Set(requested)]
}

function makeWriter(res) {
  return (chunk) =>
    new Promise((resolve, reject) => {
      if (res.destroyed) return reject(new Error('client disconnected'))
      if (res.write(chunk)) return resolve()
      const onDrain = () => {
        cleanup()
        resolve()
      }
      const onClose = () => {
        cleanup()
        reject(new Error('client disconnected'))
      }
      const cleanup = () => {
        res.off('drain', onDrain)
        res.off('close', onClose)
        res.off('error', onClose)
      }
      res.once('drain', onDrain)
      res.once('close', onClose)
      res.once('error', onClose)
    })
}

async function sendBundleDownload({ res, t, dataDir, projectId, boardIds, title, includeHtml, includeComments, now, onDone }) {
  const filename = `${safeFilenameSlug(title)}-${dateStamp(now)}.shapewall.zip`
  // Validate board existence before sending response headers.
  bundleExportInfo({ t, dataDir, projectId, boardIds })
  res.setHeader('Content-Type', 'application/zip')
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`)
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('Cache-Control', 'no-store')
  const stats = await streamBoardBundle({
    write: makeWriter(res),
    t,
    dataDir,
    projectId,
    boardIds,
    title,
    appVersion: PKG_VERSION,
    includeHtml,
    includeComments,
    now,
  })
  onDone?.(stats)
  res.end()
}

function runImport({ req, db, dataDir, cleaner, quotas, workspaceQuota, now, projectId }) {
  if (!Buffer.isBuffer(req.body) || !req.body.length) {
    throw new BundleError(400, 'empty_bundle', 'Upload a .shapewall.zip file as the request body.')
  }
  const quotaBytes = workspaceQuota ?? quotas?.of?.(req.t.workspaceId)?.storageBytes ?? Infinity
  const pushStore = createPushStore(req.t, { db, dataDir, workspaceQuota: quotaBytes })
  const mode = String(req.query?.mode || 'create') === 'replace' ? 'replace' : 'create'
  const boardId = typeof req.query?.boardId === 'string' && req.query.boardId.trim() ? req.query.boardId.trim() : null
  const title = typeof req.query?.title === 'string' && req.query.title.trim() ? req.query.title.trim() : null
  const includeComments = parseBoolParam(req.query?.comments, true)
  return importBoardBundle({
    buffer: req.body,
    db,
    t: req.t,
    projectId,
    userId: req.user?.id || null,
    pushStore,
    cleaner,
    quotaBytes,
    options: { mode, boardId, title, includeComments, now: now() },
  })
}

// Mounted on `boardApi` (/w/:ws/p/:pid/api): authenticated members only (never
// on share link guests or public boards).
export function mountBoardBundleRoutes(boardApi, { db, dataDir, handle, auditOf, cleaner = null, quotas = null, workspaceQuota, now }) {
  const requireMember = (req) => {
    if (!roleAtLeast(req.role, 'member')) {
      throw new HttpError(403, 'forbidden', 'Only workspace members can export board bundles.')
    }
  }
  const requireAdmin = (req) => {
    if (!roleAtLeast(req.role, NEEDS.projects)) {
      throw new HttpError(403, 'forbidden', 'Only workspace admins can import board bundles.')
    }
  }

  boardApi.get(
    '/boards/:bid/bundle/info',
    handle((req, res) => {
      requireMember(req)
      const bid = req.params.bid
      if (!ID_RE.test(bid)) throw new BundleError(400, 'invalid_board_id', 'Invalid board id.')
      res.json(bundleExportInfo({ t: req.t, dataDir, projectId: req.project.id, boardIds: [bid] }))
    }),
  )

  boardApi.get(
    '/boards/:bid/bundle',
    handle(async (req, res) => {
      requireMember(req)
      const bid = req.params.bid
      if (!ID_RE.test(bid)) throw new BundleError(400, 'invalid_board_id', 'Invalid board id.')
      const includeHtml = parseBoolParam(req.query?.html, true)
      const includeComments = parseBoolParam(req.query?.comments, false)
      const info = bundleExportInfo({ t: req.t, dataDir, projectId: req.project.id, boardIds: [bid] })
      await sendBundleDownload({
        res,
        t: req.t,
        dataDir,
        projectId: req.project.id,
        boardIds: [bid],
        title: info.boards[0]?.title || bid,
        includeHtml,
        includeComments,
        now: now(),
        onDone: (stats) => auditOf(req, 'board_bundle_exported', `${req.project.id}/${bid}`, { ...stats, includeHtml, includeComments }),
      })
    }),
  )

  boardApi.post(
    '/import-bundle',
    (req, res, next) => {
      try {
        requireAdmin(req)
        next()
      } catch (error) {
        next(error)
      }
    },
    rawZipBody,
    handle(async (req, res) => {
      const result = await runImport({
        req,
        db,
        dataDir,
        cleaner,
        quotas,
        workspaceQuota,
        now,
        projectId: req.project.id,
      })
      auditOf(req, 'board_bundle_imported', req.project.id, {
        boards: result.boards.map((b) => b.id),
        shots: result.boards.reduce((n, b) => n + b.shots, 0),
        comments: result.boards.reduce((n, b) => n + b.comments, 0),
      })
      res.status(201).json(result)
    }),
  )
}

// Mounted on `consoleApi` (/api): multi-board project export and project/board import.
export function mountConsoleBundleRoutes(
  consoleApi,
  { db, dataDir, handle, inWorkspace, inProject, auditOf, cleaner = null, quotas = null, workspaceQuota, now },
) {
  consoleApi.get(
    '/workspaces/:ws/projects/:pid/bundle/info',
    inWorkspace('member'),
    inProject,
    handle((req, res) => {
      const allIds = req.t
        .all('SELECT board_id FROM boards WHERE workspace_id = :ws AND project_id = :project ORDER BY created_at ASC', {
          project: req.project.id,
        })
        .map((row) => row.board_id)
      const boardIds = parseBoardList(req.query?.boards, allIds)
      res.json(bundleExportInfo({ t: req.t, dataDir, projectId: req.project.id, boardIds }))
    }),
  )

  consoleApi.get(
    '/workspaces/:ws/projects/:pid/bundle',
    inWorkspace('member'),
    inProject,
    handle(async (req, res) => {
      const allIds = req.t
        .all('SELECT board_id FROM boards WHERE workspace_id = :ws AND project_id = :project ORDER BY created_at ASC', {
          project: req.project.id,
        })
        .map((row) => row.board_id)
      const boardIds = parseBoardList(req.query?.boards, allIds)
      const includeHtml = parseBoolParam(req.query?.html, true)
      const includeComments = parseBoolParam(req.query?.comments, false)
      await sendBundleDownload({
        res,
        t: req.t,
        dataDir,
        projectId: req.project.id,
        boardIds,
        title: boardIds.length === 1 ? req.project.name + '-' + boardIds[0] : req.project.name,
        includeHtml,
        includeComments,
        now: now(),
        onDone: (stats) =>
          auditOf(req, 'board_bundle_exported', req.project.id, { boards: boardIds, ...stats, includeHtml, includeComments }),
      })
    }),
  )

  consoleApi.post(
    '/workspaces/:ws/projects/:pid/import-bundle',
    inWorkspace(NEEDS.projects),
    inProject,
    rawZipBody,
    handle(async (req, res) => {
      const result = await runImport({
        req,
        db,
        dataDir,
        cleaner,
        quotas,
        workspaceQuota,
        now,
        projectId: req.project.id,
      })
      auditOf(req, 'board_bundle_imported', req.project.id, {
        boards: result.boards.map((b) => b.id),
        shots: result.boards.reduce((n, b) => n + b.shots, 0),
        comments: result.boards.reduce((n, b) => n + b.comments, 0),
      })
      res.status(201).json(result)
    }),
  )

  // Create a new project AND import all boards from the bundle atomically.
  // If bundle validation or import fails, deletes the newly created empty project.
  consoleApi.post(
    '/workspaces/:ws/projects/import-bundle',
    inWorkspace(NEEDS.projects),
    rawZipBody,
    handle(async (req, res) => {
      if (!Buffer.isBuffer(req.body) || !req.body.length) {
        throw new BundleError(400, 'empty_bundle', 'Upload a .shapewall.zip file as the request body.')
      }
      const rawName = typeof req.query?.projectName === 'string' && req.query.projectName.trim() ? req.query.projectName.trim() : null
      if (!rawName) throw new BundleError(400, 'missing_name', 'Give the new project a name.')
      // Validate zip + manifest before creating the project row.
      parseBundleManifest(readZipSafe(req.body))
      const taken = new Set(req.projects.list().map((p) => p.slug))
      const baseSlug = slugFor(rawName)
      let slug = baseSlug
      let n = 2
      while (taken.has(slug)) {
        const suffix = `-${n}`
        slug = `${baseSlug.slice(0, Math.max(1, 40 - suffix.length))}${suffix}`
        n += 1
      }
      const project = req.projects.create({ name: rawName, slug, userId: req.user.id, now: now() })
      try {
        const result = await runImport({
          req,
          db,
          dataDir,
          cleaner,
          quotas,
          workspaceQuota,
          now,
          projectId: project.id,
        })
        auditOf(req, 'project_created', project.id)
        auditOf(req, 'board_bundle_imported', project.id, {
          boards: result.boards.map((b) => b.id),
          shots: result.boards.reduce((n, b) => n + b.shots, 0),
          comments: result.boards.reduce((n, b) => n + b.comments, 0),
        })
        res.status(201).json({
          project: {
            id: project.id,
            name: project.name,
            slug: project.slug,
            createdAt: project.created_at,
            boardUrl: `/w/${project.workspace_id}/p/${project.id}/`,
          },
          ...result,
        })
      } catch (error) {
        try {
          req.projects.remove(project.id)
        } catch {
          /* best effort cleanup */
        }
        throw error
      }
    }),
  )
}
