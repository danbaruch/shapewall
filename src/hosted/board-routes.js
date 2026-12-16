// The board client's API (src/hosted/app.js), for members
// (/w/:ws/p/:pid/api), share link guests (/s/:sid/api) and public projects
// (/p/:pubid/api). mountBoardRoutes(app, options) mounts all three and
// returns { approvalApi, soloBoardApi }: the router src/hosted/agent-approvals.js
// adds the board's approval routes to, and on a solo server the router
// mountSolo (src/hosted/solo/index.js) adds its board routes to (null otherwise).
// Checks, journeys, capture and compare have their own files (board-*.js).

import express from 'express'
import { boardSummary } from '../server/app.js'
import { MENTION_HANDLE_RE } from '../mentions.js'
import { resolveFile, validateCommentInput, validateCommentMedia } from '../store.js'
import { avatarUrl } from '../accounts/avatar.js'
import { requireNoRunningFix } from './agent-link.js'
import { mountCaptureRoutes } from './board-capture.js'
import { mountCheckRoutes } from './board-checks.js'
import { mountRecaptureRoutes } from './board-recapture.js'
import { mountCompareRoutes } from './board-compare.js'
import { mountJourneyRoutes } from './board-journeys.js'
import { mountBoardBundleRoutes } from './bundle-routes.js'
import { agentPolicy, dispatchHash } from './agent-policy.js'
import { hostedBoardView, sendPng } from './board-context.js'
import { mountChatRoutes } from './chat-routes.js'
import { guestView, rowToComment } from './comments.js'
import { transaction } from './db.js'
import { publicView } from './guest-view.js'
import { cleanCommentBody, hasCommentMedia } from '../comment-fields.js'
import { extractMentions } from '../mentions.js'
import { HttpError, fail, guestLabel } from './http.js'
import { checkStorageQuota, cleanImages, commentListsFile, readCommentFile, sendImage } from './comment-files.js'
import { boardPermissions, canDeleteComment, canEditComment, guestPermissions } from './permissions.js'
import { boardConfig, createProjectStore } from './projects.js'
import { readPublic } from './public.js'
import { LIMITS } from './ratelimit.js'
import { readGuest } from './shares.js'
import { roleAtLeast, tenant } from './tenancy.js'

export function mountBoardRoutes(
  app,
  {
    agentPresence = null,
    db,
    dataDir,
    iso,
    now,
    rateLimiter,
    reportEmail,
    usercontent,
    guardWrites,
    needSession,
    // Whether a stream's session still signs its person in (guards.js).
    stillSignedIn = null,
    limit,
    inWorkspace,
    inProject,
    handle,
    stepUpOrThrow,
    auditOf,
    clientIp,
    policyFor,
    agentsFor,
    dispatchView,
    boardContext,
    // Cleans comment images off the event loop (src/hosted/cleaner.js).
    cleaner = null,
    // The storage quota comment images count against.
    quotas = null,
    workspaceQuota = undefined,
    // What readGuest needs (the shared deps of src/hosted/app.js).
    deps,
    // Chat with connected agents (src/hosted/chat-routes.js): members only.
    chatFor = null,
    hub = null,
    links = null,
    chat = null,
    // The solo profile (src/hosted/solo/index.js): its members-only board
    // routes answer before this API's catch-all.
    solo = false,
    // Live config sync shared from the owner's solo app to its team listener (F19).
    syncBoards = null,
    notifier = null,
    // Recapture jobs (src/hosted/recapture-jobs.js): members ask, a machine takes them.
    recaptureJobs = null,
    // More session board routes that must answer before the catch-all: (boardApi) => void
    // (a team server's "update available" status, src/hosted/app-update.js).
    extraBoardRoutes = null,
  },
) {
  const pageTitleOf = (board, pageId) => board?.pages?.find((item) => item.id === pageId)?.title || pageId || ''
  const participantsOf = (rawRow) => {
    try {
      return JSON.parse(rawRow?.replies || '[]')
        .map((item) => item.user)
        .filter(Boolean)
    } catch {
      return []
    }
  }
  // ---- Usercontent: live HTML through signed URLs ----
  // Served by usercontent.gate (mounted first, src/hosted/usercontent.js).

  // ---- The board client and its API (session, or a share link's guest) ----
  //
  // The same routes serve members (/w/:ws/p/:pid/api, session cookie) and
  // the guests of a share link (/s/:sid/api, a guest cookie scoped to that
  // path; the session cookie is never read there). A guest sees one project
  // and, on a comment link, adds comments and replies; nothing else writes.
  const boardApi = express.Router({ mergeParams: true })
  boardApi.use((req, res, next) => {
    res.setHeader('Cache-Control', 'no-store')
    next()
  })
  boardApi.use(guardWrites)
  // New comments and replies may carry images (base64, 4 of 5 MB): their
  // body is read after the session and role checks, with its own limit
  // (mediaBody); every other route keeps 64 kB.
  // A chat message to a connected agent has its own limit too (chat-routes.js).
  const MEDIA_POST_RE = /^\/(?:boards\/[^/]+\/comments(?:\/[^/]+\/replies)?|agent\/boards\/[^/]+\/threads\/[^/]+\/messages)\/?$/
  const skipMedia = (parser) => (req, res, next) =>
    req.method === 'POST' && MEDIA_POST_RE.test(req.path) ? next() : parser(req, res, next)
  boardApi.use(skipMedia(express.json({ limit: '64kb' })))
  // Per account: API calls in one bucket, a board's files in a larger one.
  const sessionLimits = { api: limit('session', (req) => req.user.id), files: limit('sessionFiles', (req) => req.user.id) }
  const BOARD_FILE_RE =
    /^\/boards\/[^/]+\/(?:captures|variants|versions|live|variant-live|elements|variant-elements|comment-files|envs|diffs|env-elements)\//
  boardApi.use(needSession, (req, res, next) =>
    (req.method === 'GET' && BOARD_FILE_RE.test(req.path) ? sessionLimits.files : sessionLimits.api)(req, res, next),
  )
  boardApi.use(inWorkspace('viewer'), inProject)
  if (syncBoards)
    boardApi.use((req, res, next) => {
      syncBoards(req.project?.id)
      next()
    })

  boardApi.get(
    '/boards/:bid/agent-budget',
    handle((req, res) => {
      const policy = agentPolicy(req.t, req.project.id, req.params.bid)
      const claims = req.t.get(
        'SELECT COUNT(*) AS n FROM agent_claims WHERE workspace_id = :ws AND project_id = :project AND created_at >= :start',
        { project: req.project.id, start: `${iso().slice(0, 10)}T00:00:00.000Z` },
      ).n
      const open = req.t.get(
        'SELECT COUNT(*) AS n FROM agent_claims WHERE workspace_id = :ws AND project_id = :project AND ended_at IS NULL',
        { project: req.project.id },
      ).n
      res.json({
        claims,
        open,
        dailyLimit: policy.dailyClaims,
        openLimit: policy.maxOpenClaims,
        exhausted: claims >= policy.dailyClaims || open >= policy.maxOpenClaims,
      })
    }),
  )

  // The project's agents as this person may see and use them, for the
  // board's Agent panel and "Send to agent": names, faces, states, what each
  // holds on this board, and whether this person may send it work (with the
  // reason when not). Members and viewers only: this router is never
  // mounted for a share link's guests or a public project's visitors. No
  // token ids, prefixes or scopes, and no account ids.
  boardApi.get(
    '/agent/icons/:hash',
    handle((req, res) => {
      const icon = agentsFor(req.t).getIconByHash(req.project.id, req.params.hash)
      if (!icon) throw new HttpError(404, 'icon_missing', 'No such agent icon.')
      res.setHeader('Cache-Control', 'private, max-age=31536000, immutable')
      res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox")
      res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
      res.setHeader('X-Content-Type-Options', 'nosniff')
      res.type('png').send(icon.png)
    }),
  )

  boardApi.get(
    '/boards/:bid/agents',
    handle((req, res) => {
      const ctx = boardContext(req.t, req.project, req.params.bid)
      // Reading the list is also where an agent that is gone lets go of its
      // work, and where a token from an older build is first seen.
      const audit = (action, target, detail) => auditOf(req, action, target, detail)
      res.json(
        transaction(db, () =>
          agentsFor(req.t).boardList(req.project.id, { userId: req.user.id, role: req.role }, { boardId: ctx.board.id, audit }),
        ),
      )
    }),
  )
  const actorOf = (req) => ({
    userId: req.user.id,
    role: req.role,
    audit: (action, target, detail) => auditOf(req, action, target, detail),
  })

  // Sends a comment to an agent. `agentId` names one agent of the project
  // (the sender must be in its audience), null means any agent, and without
  // it the project's default agent is used when the sender may use it (any
  // agent otherwise). An admin's approval of a run someone else asked for
  // keeps where that comment was going.
  boardApi.post(
    '/boards/:bid/comments/:cid/send-to-agent',
    handle((req, res) => {
      const ctx = boardContext(req.t, req.project, req.params.bid)
      const approve = req.body?.approve === true
      const named = Object.hasOwn(req.body || {}, 'agentId')
      if (named && req.body.agentId !== null && typeof req.body.agentId !== 'string')
        throw new HttpError(400, 'invalid_agent', 'agentId: an agent id, or null for any agent.')
      // The vouch covers the text its sender saw: the body carries the
      // comment's dispatchHash (from the board API), compared with the row
      // in the transaction that writes the vouch. Edited meanwhile: 409
      // comment_changed.
      const expect = typeof req.body?.dispatchHash === 'string' ? req.body.dispatchHash : null
      const row = transaction(db, () => {
        const current = ctx.comments.get(req.params.cid)
        if (approve) {
          if (!roleAtLeast(req.role, 'admin')) throw new HttpError(403, 'forbidden', 'Only trusted admins approve runs.')
          stepUpOrThrow(req, 'cards')
        }
        const agents = agentsFor(req.t)
        const going = agents.addressOf(req.project.id, current)
        const wanted = named ? req.body.agentId : approve && current.dispatch_hash ? going : undefined
        // Work an agent already took stays with it, and so does the approval
        // it was taken under: sending it again changes nothing (not who
        // vouched for it, not where it goes), and sending it elsewhere is
        // refused. Without a named agent (an older board) it is "again".
        if (['queued', 'working'].includes(current.agent_status)) {
          if (!roleAtLeast(req.role, 'member') || !agents.trusted(req.project.id, ctx.board.id, req.user.id))
            throw new HttpError(403, 'untrusted_member', 'Only a trusted member may send work to an agent.')
          if (named && wanted !== going) throw new HttpError(409, 'agent_working', 'An agent is already working on this comment.')
          return current
        }
        policyFor(req.t).vouch(req.project.id, ctx.board.id, current, req.user.id, { role: req.role, approve, expect, explicit: true })
        // After the vouch (which refuses people the agent policy does not
        // trust): the audience of the agent it is sent to, checked for the
        // sender, and for the admin who approves someone else's run.
        const agent = agents.address(req.project.id, ctx.board.id, current, { userId: req.user.id, role: req.role }, wanted)
        auditOf(req, 'comment_vouched', `${ctx.board.id}#${current.number}`, { project: req.project.id, approve, agent })
        return current
      })
      res.json({ comment: dispatchView(req.t, req.project.id, ctx.board.id, rowToComment(ctx.comments.get(row.number))) })
    }),
  )

  // "Let any agent take it": a comment that waits for one agent (it is
  // offline, say) goes to whichever agent takes it first. For the people who
  // may send comments to an agent here; not once an agent has taken it.
  boardApi.post(
    '/boards/:bid/comments/:cid/release-agent',
    handle((req, res) => {
      const ctx = boardContext(req.t, req.project, req.params.bid)
      const agents = agentsFor(req.t)
      transaction(db, () => {
        const current = ctx.comments.get(req.params.cid)
        if (!roleAtLeast(req.role, 'member') || !agents.trusted(req.project.id, ctx.board.id, req.user.id))
          throw new HttpError(403, 'untrusted_member', 'Only a trusted member may send work to an agent.')
        if (['queued', 'working'].includes(current.agent_status))
          throw new HttpError(409, 'agent_working', 'An agent is already working on this comment.')
        agents.release(actorOf(req), req.project.id, ctx.board.id, current)
      })
      res.json({ comment: dispatchView(req.t, req.project.id, ctx.board.id, rowToComment(ctx.comments.get(req.params.cid))) })
    }),
  )

  // Chat with the project's connected agents: on the members' API only.
  // A share link's guests and a public project's visitors have no such
  // routes at all (their routers below never mount them).
  const chatApi =
    chatFor && hub && links && chat
      ? mountChatRoutes(boardApi, {
          db,
          handle,
          auditOf,
          agentsFor,
          chatFor,
          hub,
          links,
          chat,
          boardContext,
          rateLimiter,
          quotas,
          workspaceQuota,
          policyFor,
          stepUpOrThrow,
          stillSignedIn,
          cleaner,
          now,
        })
      : null

  const shareApi = express.Router({ mergeParams: true })
  shareApi.use((req, res, next) => {
    res.setHeader('Cache-Control', 'no-store')
    next()
  })
  shareApi.use(guardWrites)
  shareApi.use((req, res, next) => {
    const guest = readGuest(req, deps)
    if (!guest) return fail(res, 401, 'share_ended', 'This share link has ended or needs to be opened again.')
    // Per link and address: one busy guest cannot lock out the others.
    const hits = rateLimiter.hit('guestApi', `${guest.shareId}\u0000${clientIp(req)}`, LIMITS.guestApi)
    if (!hits.ok) {
      res.setHeader('Retry-After', String(hits.retryAfter))
      return fail(res, 429, 'rate_limited', 'Too many requests on this share link.')
    }
    req.guest = guest
    req.t = tenant(db, guest.workspaceId)
    req.role = 'guest'
    req.projects = createProjectStore(req.t, { db, dataDir })
    req.project = req.projects.get(guest.projectId)
    if (!req.project) return fail(res, 401, 'share_ended', 'This share link has ended.')
    next()
  })
  shareApi.use(skipMedia(express.json({ limit: '16kb' })))

  // A public project's board API (src/hosted/public.js): no cookie, view only.
  const publicApi = express.Router({ mergeParams: true })
  publicApi.use((req, res, next) => {
    res.setHeader('Cache-Control', 'no-store')
    if (!['GET', 'HEAD'].includes(req.method))
      return fail(res, 403, 'public_read_only', 'A public board is view-only. Ask the team for a comment link to comment.')
    const found = readPublic(req, db)
    if (!found) return fail(res, 404, 'not_found', 'No such public board.')
    const hits = rateLimiter.hit('publicApi', clientIp(req), LIMITS.publicApi)
    if (!hits.ok) {
      res.setHeader('Retry-After', String(hits.retryAfter))
      return fail(res, 429, 'rate_limited', 'Too many requests.')
    }
    req.publicViewer = true
    req.t = tenant(db, found.workspaceId)
    req.role = 'public'
    req.projects = createProjectStore(req.t, { db, dataDir })
    req.project = req.projects.get(found.projectId)
    if (!req.project) return fail(res, 404, 'not_found', 'No such public board.')
    next()
  })

  // Changes to existing comments: members and up, never guests.
  const canWrite = (req, res, next) => {
    if (req.guest) return fail(res, 403, 'guest_read_only', 'Guests add comments and replies; people in the workspace resolve and edit.')
    return roleAtLeast(req.role, 'member') ? next() : fail(res, 403, 'read_only', 'Viewers cannot change comments.')
  }
  // New comments and replies: members and up, and guests of a comment link
  // (rate limited per link and address).
  const canComment = (req, res, next) => {
    if (!req.guest) return canWrite(req, res, next)
    if (req.guest.mode !== 'comment') return fail(res, 403, 'read_only', 'This share link is view-only.')
    const hits = rateLimiter.hit('guestComment', `${req.guest.shareId}\u0000${clientIp(req)}`, LIMITS.guestComment)
    if (!hits.ok) {
      res.setHeader('Retry-After', String(hits.retryAfter))
      return fail(res, 429, 'rate_limited', 'That is a lot of comments. Wait a while and try again.')
    }
    next()
  }
  // The body of a new comment or reply: members may attach images (4 of
  // 5 MB as base64, about 28 MB); a guest's carries a drawing at most.
  const memberMediaJson = express.json({ limit: '28mb' })
  const guestMediaJson = express.json({ limit: '160kb' })
  const mediaBody = (req, res, next) => (req.guest ? guestMediaJson : memberMediaJson)(req, res, next)
  // A new comment's or reply's images and drawing, checked and the images
  // cleaned (nothing stored yet). Guests of a share link draw, but never
  // upload: their images are refused before anything is decoded.
  async function mediaOf(req) {
    const raw = req.body || {}
    if (req.guest && raw.images !== undefined && raw.images !== null && !(Array.isArray(raw.images) && !raw.images.length))
      throw new HttpError(403, 'guest_no_images', 'Guests on a share link cannot attach images.')
    const media = validateCommentMedia(raw)
    return { images: media.images.length ? await cleanImages(cleaner, media.images) : [], drawing: media.drawing }
  }
  const quotaOf = (req) => workspaceQuota ?? quotas?.of(req.t.workspaceId).storageBytes ?? Infinity
  const imageBytes = (media) => media.images.reduce((sum, image) => sum + image.buffer.length, 0)
  // Who a new comment or reply is from. A guest's name always carries
  // "(guest)", so it never reads as a member's.
  const authorOf = (req) =>
    req.guest
      ? { name: `${req.guest.name} (guest)`, shareId: req.guest.shareId, guest: true }
      : { name: req.user.display_name, userId: req.user.id, handle: req.user.handle }
  // Comments as the asker may see them (guests get guestView).
  const shown = (req, comment) =>
    req.publicViewer
      ? publicView(comment)
      : req.guest
        ? guestView(comment, req.guest.shareId)
        : req.ctx
          ? dispatchView(req.t, req.project.id, req.ctx.board.id, comment)
          : comment
  const withBoard = (fn) =>
    handle(async (req, res) => {
      req.ctx = boardContext(req.t, req.project, req.params.bid)
      await fn(req, res, req.ctx)
    })

  // Called inside a transaction for both the editing and action routes.
  function updateComment(req, ctx, row, changes) {
    const lifecycle =
      changes.status === 'resolved' || (changes.status !== undefined && changes.status !== row.status) || changes.agentStatus !== undefined
    if (lifecycle) requireNoRunningFix(hub, req.t.workspaceId, req.project.id, ctx.board.id, row.number)
    let updated = ctx.comments.update(row.number, changes, now())
    // A new text takes the comment back from where it was sent (comments.js
    // drops the vouch with it). An agent that had taken it may no longer
    // read it or report on it, so it lets go now: the status clears and the
    // claim ends, and the comment can be sent again as edited. Not while a
    // connected agent's fix runs on it: that turn works from the text it
    // claimed and writes the status when it ends.
    const takenBack =
      !lifecycle &&
      row.dispatch_hash &&
      ['queued', 'working'].includes(updated.agentStatus) &&
      !ctx.comments.get(row.number).dispatch_hash &&
      hub?.ofThread(req.t.workspaceId, req.project.id, ctx.board.id, `comment-${row.number}`)?.kind !== 'fix'
    if (takenBack) updated = ctx.comments.update(row.number, { agentStatus: null }, now())
    if ((lifecycle || takenBack) && !['queued', 'working'].includes(updated.agentStatus))
      agentsFor(req.t).closeCommentClaims(req.project.id, ctx.board.id, row.number, 'person')
    return updated
  }

  shareApi.get('/info', (req, res) =>
    res.json({
      title: req.project.name,
      readOnly: req.guest.mode !== 'comment',
      allowCapture: false,
      hosted: true,
      guest: true,
      checksAvailable: req.guest.includeChecks === true,
      user: { name: guestLabel(req.guest.name), handle: null },
      role: 'guest',
      // What this guest may do, for clients that hide what they cannot.
      permissions: guestPermissions(req.guest.mode),
      shareExpiresAt: req.guest.expiresAt,
    }),
  )
  const approvalApi = express.Router({ mergeParams: true })
  boardApi.use(approvalApi)
  // Filled by mountSolo (src/hosted/solo/index.js); only on a solo server.
  const soloBoardApi = solo ? express.Router({ mergeParams: true }) : null
  if (soloBoardApi) boardApi.use(soloBoardApi)
  // Batch fixes on the chat (G14a): off until the solo engine turns them on (src/hosted/solo/batch.js).
  if (soloBoardApi && chatApi) soloBoardApi.chatBatch = chatApi.batchFixes
  mountCheckRoutes(boardApi, { handle, boardContext })
  if (recaptureJobs) mountRecaptureRoutes(boardApi, { jobs: recaptureJobs, handle, boardContext, auditOf, rateLimiter })
  extraBoardRoutes?.(boardApi)
  mountCheckRoutes(shareApi, { handle, boardContext, guest: true })
  boardRoutes(boardApi)
  boardRoutes(shareApi)
  publicApi.get('/info', (req, res) =>
    res.json({
      title: req.project.name,
      readOnly: true,
      allowCapture: false,
      hosted: true,
      guest: true,
      public: true,
      checksAvailable: false,
      user: { name: 'Visitor', handle: null },
      role: 'public',
      permissions: { comment: false, reply: false, resolve: false, edit: false, delete: false, react: false },
      ...(reportEmail
        ? { reportUrl: `mailto:${reportEmail}?subject=${encodeURIComponent(`Report a Shapewall board: ${req.params.pubid}`)}` }
        : {}),
    }),
  )
  boardRoutes(publicApi)
  app.use('/w/:ws/p/:pid/api', boardApi)
  app.use('/s/:sid/api', shareApi)
  app.use('/p/:pubid/api', publicApi)

  function hostedAgentInfo(req) {
    try {
      const found = chatApi.chatAgents(req, null)
      if (!found.agents.length) return {}
      return { agent: chatApi.agentInfo(chatApi.defaultOf(found)) }
    } catch {
      return {}
    }
  }

  function boardRoutes(router) {
    router.get('/info', (req, res) =>
      res.json({
        title: req.project.name,
        checksAvailable: true,
        readOnly: !roleAtLeast(req.role, 'member'),
        allowCapture: false,
        hosted: true,
        canEditJourneys: router === boardApi && !solo && roleAtLeast(req.role, 'member'),
        user: { name: req.user.display_name, handle: req.user.handle, avatarUrl: avatarUrl(db, req.user.id) },
        role: req.role,
        permissions: boardPermissions(req.role),
        workspace: (() => {
          const wsRow = req.t.get('SELECT name, member_agents FROM workspaces WHERE workspace_id = :ws')
          return { id: req.t.workspaceId, name: wsRow?.name || null, memberAgents: Boolean(wsRow?.member_agents) }
        })(),
        consoleUrl: `/w/${req.t.workspaceId}`,
        // The board header's way back to the project's page in the console.
        project: { id: req.project.id, name: req.project.name, url: `/w/${req.t.workspaceId}/projects/${req.project.id}` },
        // Chat with a connected agent: for members and up, once an agent
        // that chats is connected to the project (online or not). Never for
        // a share link's guest or a public visitor (their /info is their own).
        ...(router === boardApi && chatApi && roleAtLeast(req.role, 'member') ? hostedAgentInfo(req) : {}),
      }),
    )

    router.get(
      '/boards',
      handle(async (req, res) => {
        const rows = req.projects.boards(req.project.id)
        res.json({
          boards: rows.map((row) => {
            const config = boardConfig(dataDir, req.t.workspaceId, req.project.id, row)
            return boardSummary(config, config.boards[0])
          }),
        })
      }),
    )
    router.get(
      '/boards/:bid',
      withBoard((req, res, ctx) => {
        const trusted =
          !req.guest && !req.publicViewer && policyFor(req.t).trusted(agentPolicy(req.t, req.project.id, ctx.board.id), req.user.id)
        res.json({
          ...hostedBoardView(ctx),
          agentDispatch: Boolean(trusted),
          agentApprove: Boolean(trusted && roleAtLeast(req.role, 'admin')),
          // Whether an agent is listening for this project, for members
          // only (never a share link guest or a public viewer): the token's
          // display name and when it was last heard from.
          ...(agentPresence && !req.guest && !req.publicViewer
            ? { agentListening: agentPresence.of(req.t.workspaceId, req.project.id) }
            : {}),
        })
      }),
    )
    for (const kind of ['captures', 'variants', 'versions']) {
      router.get(
        `/boards/:bid/${kind}/:file`,
        withBoard((req, res, ctx) => {
          const name = req.params.file
          const file = name.endsWith('.png') ? resolveFile(ctx.config, ctx.board.id, kind, name) : null
          if (!file) return fail(res, 404, 'not_found', 'No such image.')
          sendPng(res, file, Boolean(req.query.v))
        }),
      )
    }
    for (const [route, kind] of [
      ['live', 'captures'],
      ['variant-live', 'variants'],
    ]) {
      router.get(
        `/boards/:bid/${route}/:file`,
        withBoard((req, res, ctx) => {
          const name = req.params.file
          if (!name.endsWith('.html') || !resolveFile(ctx.config, ctx.board.id, kind, name))
            return fail(res, 404, 'not_found', 'No such live page.')
          res.redirect(
            302,
            usercontent.signedUrl({
              workspaceId: req.t.workspaceId,
              projectId: req.project.id,
              boardId: ctx.board.id,
              kind,
              file: name,
              shareId: req.guest?.shareId || null,
            }),
          )
        }),
      )
    }
    usercontent.elementRoutes(router, withBoard, fail)
    mountJourneyRoutes(router, { withBoard, writable: router === boardApi && !solo, auditOf, now })
    mountCaptureRoutes(router)

    // An image on a comment or reply of this board: only a file that comment
    // lists, as its stored image type, behind the same rule as the comment
    // (members, the link's guests and a public project's visitors all see
    // every comment of the board; guestView and publicView keep images).
    // Same origin and never a document (nosniff, sandbox CSP), so no signed
    // usercontent URL: an image cannot run script.
    router.get(
      '/boards/:bid/comment-files/:file',
      withBoard((req, res, ctx) => {
        const row = readCommentFile(req.t, req.project.id, ctx.board.id, req.params.file)
        const comment = row ? rowToComment(ctx.comments.get(row.comment_number)) : null
        if (!row || !commentListsFile(shown(req, comment), row)) return fail(res, 404, 'not_found', 'No such image.')
        sendImage(res, row.data, row.media_type)
      }),
    )
    router.get(
      '/boards/:bid/comments',
      withBoard((req, res, ctx) => {
        const status = ['open', 'resolved'].includes(req.query.status) ? req.query.status : null
        const mention =
          typeof req.query.mention === 'string' && MENTION_HANDLE_RE.test(req.query.mention.replace(/^@/, '')) ? req.query.mention : null
        res.json({
          comments: ctx.comments
            .list({ status, mention })
            .map((comment) =>
              shown(req, req.guest || req.publicViewer ? comment : dispatchView(req.t, req.project.id, ctx.board.id, comment)),
            ),
        })
      }),
    )
    router.post(
      '/boards/:bid/comments',
      canComment,
      mediaBody,
      withBoard(async (req, res, ctx) => {
        // The cheap checks first: a bad pin never costs an image decode.
        validateCommentInput(ctx.config, ctx.board, req.body)
        const media = await mediaOf(req)
        const comment = transaction(db, () => {
          checkStorageQuota(req.t, imageBytes(media), quotaOf(req))
          const createdAt = now()
          const made = ctx.comments.create(ctx.config, ctx.board, req.body, authorOf(req), createdAt, media)
          if (!req.guest) {
            policyFor(req.t).autoVouch(req.project.id, ctx.board.id, ctx.comments.get(made.id), req.user.id, req.role, { at: createdAt })
            // Vouched for as it was written: an explicit @<agent-handle> routes to that agent on any board.
            // On the solo engine, an untagged comment goes to "any agent" (null) so interactive agents stay quiet;
            // on a team board, an untagged or @agent comment routes to the default agent when its author may use it.
            const vouched = ctx.comments.get(made.id)
            if (vouched.dispatch_hash) {
              const agents = agentsFor(req.t)
              const asked = agents.mentionedAgent(req.project.id, made.body)
              const wanted = solo ? (asked.asked ? asked.agentId : null) : asked.asked && asked.agentId ? asked.agentId : undefined
              const who = { userId: req.user.id, role: req.role }
              try {
                agents.address(req.project.id, ctx.board.id, vouched, who, wanted)
              } catch (error) {
                // An agent the author may not use, named in the text: it goes where an unnamed comment goes.
                if (!wanted || !(error instanceof HttpError)) throw error
                agents.address(req.project.id, ctx.board.id, vouched, who, solo ? null : undefined)
              }
            }
          }
          if (req.guest) auditOf(req, 'guest_commented', `${ctx.board.id}#${made.id}`, { project: req.project.id, guest: req.guest.name })
          return made
        })
        notifier?.notify({
          type: 'comment.created',
          workspaceId: req.t.workspaceId,
          projectId: req.project.id,
          projectName: req.project.name,
          boardId: ctx.board.id,
          boardTitle: ctx.board.title || ctx.board.id,
          pageId: comment.pageId,
          pageTitle: pageTitleOf(ctx.board, comment.pageId),
          viewport: comment.viewport,
          commentId: comment.id,
          actorUserId: req.user?.id || null,
          actorName: comment.author,
          actorHandle: comment.authorHandle || null,
          authorGuest: Boolean(req.guest),
          quote: comment.body,
          mentions: req.guest ? [] : extractMentions(comment.body),
        })
        res.status(201).json({ comment: shown(req, comment) })
      }),
    )
    router.patch(
      '/boards/:bid/comments/:cid',
      canWrite,
      withBoard((req, res, ctx) => {
        const { body, status, resolution, agentStatus, fixRef } = req.body || {}
        // Agent statuses belong to claims (the token API). On the board an
        // admin may set one; anyone else who writes may only clear it.
        if (agentStatus !== undefined && agentStatus !== null && !roleAtLeast(req.role, 'admin'))
          throw new HttpError(403, 'forbidden', 'Only an admin sets an agent status here; you can clear it.')
        const { comment, commentAuthorUserId, beforeStatus, beforeAgentStatus } = transaction(db, () => {
          const row = ctx.comments.get(req.params.cid)
          if (body !== undefined && !canEditComment({ isAuthor: row.author_user_id === req.user.id }))
            throw new HttpError(403, 'not_author', 'Only the author can edit a comment.')
          return {
            comment: updateComment(req, ctx, row, { body, status, resolution, agentStatus, fixRef }),
            commentAuthorUserId: row.author_user_id || null,
            beforeStatus: row.status,
            beforeAgentStatus: row.agent_status || null,
          }
        })
        if (beforeStatus !== comment.status && (comment.status === 'resolved' || comment.status === 'open')) {
          notifier?.notify({
            type: comment.status === 'resolved' ? 'comment.resolved' : 'comment.reopened',
            workspaceId: req.t.workspaceId,
            projectId: req.project.id,
            projectName: req.project.name,
            boardId: ctx.board.id,
            boardTitle: ctx.board.title || ctx.board.id,
            pageId: comment.pageId,
            pageTitle: pageTitleOf(ctx.board, comment.pageId),
            viewport: comment.viewport,
            commentId: comment.id,
            actorUserId: req.user?.id || null,
            actorName: req.user?.display_name || 'Someone',
            quote: comment.status === 'resolved' ? comment.resolution || comment.body : comment.body,
          })
        }
        if (agentStatus !== undefined && beforeAgentStatus !== (comment.agentStatus || null)) {
          notifier?.notify({
            type: 'comment.agent_status_changed',
            workspaceId: req.t.workspaceId,
            projectId: req.project.id,
            projectName: req.project.name,
            boardId: ctx.board.id,
            boardTitle: ctx.board.title || ctx.board.id,
            pageId: comment.pageId,
            pageTitle: pageTitleOf(ctx.board, comment.pageId),
            viewport: comment.viewport,
            commentId: comment.id,
            actorUserId: req.user?.id || null,
            actorName: req.user?.display_name || 'Admin',
            agentName: req.user?.display_name || 'Admin',
            agentStatus: comment.agentStatus,
            commentAuthorUserId,
            quote: comment.body,
          })
        }
        res.json({ comment: shown(req, comment) })
      }),
    )
    router.post(
      '/boards/:bid/comments/:cid/replies',
      canComment,
      mediaBody,
      withBoard(async (req, res, ctx) => {
        // The comment and the text first, then the images.
        ctx.comments.get(req.params.cid)
        cleanCommentBody(req.body?.body, { media: hasCommentMedia(req.body) })
        const media = await mediaOf(req)
        const {
          made: result,
          commentAuthorUserId,
          participantUserIds,
        } = transaction(db, () => {
          checkStorageQuota(req.t, imageBytes(media), quotaOf(req))
          const beforeRow = ctx.comments.get(req.params.cid)
          const author = authorOf(req)
          const repliedAt = now()
          const made = ctx.comments.reply(
            req.params.cid,
            { body: req.body?.body },
            { name: author.name, handle: author.handle, userId: author.userId, guest: author.guest, shareId: author.shareId },
            repliedAt,
            { ...media, config: ctx.config },
          )
          // A human @mentioning an online connected agent in a reply wakes that
          // agent for a read-only answer on the comment, without interrupting
          // active work or stomping a waiting branch fix.
          if (
            !req.guest &&
            req.user &&
            beforeRow.status === 'open' &&
            !['queued', 'working', 'branch-ready'].includes(beforeRow.agent_status) &&
            !beforeRow.author_share_id &&
            !beforeRow.author_token_id &&
            !(beforeRow.imported_at && !beforeRow.dispatch_hash)
          ) {
            const agents = agentsFor(req.t)
            const targetId = agents.replyMentionTarget(req.project.id, made.reply.body, {
              userId: req.user.id,
              role: req.role,
              boardId: ctx.board.id,
            })
            if (targetId) {
              const latest = ctx.comments.get(beforeRow.number)
              if (!latest.dispatch_hash || latest.dispatch_hash !== dispatchHash(latest))
                policyFor(req.t).autoVouch(req.project.id, ctx.board.id, latest, req.user.id, req.role, { at: repliedAt })
              const vouched = ctx.comments.get(beforeRow.number)
              if (vouched.dispatch_hash && vouched.run_approved) {
                if (vouched.agent_status === 'done' || vouched.agent_status === 'needs-human') {
                  req.t.run(
                    `UPDATE comments SET agent_status = NULL, agent_status_at = NULL
                     WHERE workspace_id = :ws AND project_id = :project AND board_id = :board AND number = :number
                       AND agent_status IN ('done', 'needs-human')`,
                    { project: req.project.id, board: ctx.board.id, number: beforeRow.number },
                  )
                }
                agents.address(
                  req.project.id,
                  ctx.board.id,
                  ctx.comments.get(beforeRow.number),
                  { userId: req.user.id, role: req.role },
                  targetId,
                )
              }
            }
          }
          if (!req.guest && !req.publicViewer)
            made.comment = dispatchView(req.t, req.project.id, ctx.board.id, rowToComment(ctx.comments.get(beforeRow.number)))
          if (req.guest)
            auditOf(req, 'guest_replied', `${ctx.board.id}#${made.comment.id}`, { project: req.project.id, guest: req.guest.name })
          return { made, commentAuthorUserId: beforeRow.author_user_id || null, participantUserIds: participantsOf(beforeRow) }
        })
        notifier?.notify({
          type: 'comment.replied',
          workspaceId: req.t.workspaceId,
          projectId: req.project.id,
          projectName: req.project.name,
          boardId: ctx.board.id,
          boardTitle: ctx.board.title || ctx.board.id,
          pageId: result.comment.pageId,
          pageTitle: pageTitleOf(ctx.board, result.comment.pageId),
          viewport: result.comment.viewport,
          commentId: result.comment.id,
          actorUserId: req.user?.id || null,
          actorName: result.reply.author,
          actorHandle: result.reply.handle || null,
          authorGuest: Boolean(req.guest),
          quote: result.reply.body,
          mentions: req.guest ? [] : extractMentions(result.reply.body),
          commentAuthorUserId,
          participantUserIds,
        })

        res.status(201).json({ ...result, comment: shown(req, result.comment) })
      }),
    )
    // Emoji reactions: people in the workspace who may comment (members and
    // up), never guests or tokens.
    router.post(
      '/boards/:bid/comments/:cid/reactions',
      canWrite,
      withBoard((req, res, ctx) => {
        const { emoji, replyId } = req.body || {}
        const result = transaction(db, () =>
          ctx.comments.react(
            req.params.cid,
            { emoji, replyId: replyId ?? null },
            { name: req.user.display_name, handle: req.user.handle, userId: req.user.id },
          ),
        )
        res.json({ ...result, comment: shown(req, result.comment) })
      }),
    )
    router.post(
      '/boards/:bid/comments/:cid/resolve',
      canWrite,
      withBoard((req, res, ctx) => {
        const { resolution, fixRef } = req.body || {}
        const { comment, changed } = transaction(db, () => {
          const row = ctx.comments.get(req.params.cid)
          const updated = updateComment(req, ctx, row, { status: 'resolved', resolution, fixRef })
          return { comment: updated, changed: row.status !== updated.status }
        })
        auditOf(req, 'comment_resolved', `${ctx.board.id}#${comment.id}`, { project: req.project.id })
        if (changed) {
          notifier?.notify({
            type: 'comment.resolved',
            workspaceId: req.t.workspaceId,
            projectId: req.project.id,
            projectName: req.project.name,
            boardId: ctx.board.id,
            boardTitle: ctx.board.title || ctx.board.id,
            pageId: comment.pageId,
            pageTitle: pageTitleOf(ctx.board, comment.pageId),
            viewport: comment.viewport,
            commentId: comment.id,
            actorUserId: req.user?.id || null,
            actorName: req.user?.display_name || 'Someone',
            quote: comment.resolution || comment.body,
          })
        }
        res.json({ comment: shown(req, comment) })
      }),
    )
    router.post(
      '/boards/:bid/comments/:cid/reopen',
      canWrite,
      withBoard((req, res, ctx) => {
        const { comment, changed } = transaction(db, () => {
          const row = ctx.comments.get(req.params.cid)
          const updated = updateComment(req, ctx, row, { status: 'open' })
          return { comment: updated, changed: row.status !== updated.status }
        })
        // The resolve beside this one is audited and so is the delete below;
        // reopening was not, so the log showed work being closed and never
        // being put back.
        auditOf(req, 'comment_reopened', `${ctx.board.id}#${comment.id}`, { project: req.project.id })
        if (changed) {
          notifier?.notify({
            type: 'comment.reopened',
            workspaceId: req.t.workspaceId,
            projectId: req.project.id,
            projectName: req.project.name,
            boardId: ctx.board.id,
            boardTitle: ctx.board.title || ctx.board.id,
            pageId: comment.pageId,
            pageTitle: pageTitleOf(ctx.board, comment.pageId),
            viewport: comment.viewport,
            commentId: comment.id,
            actorUserId: req.user?.id || null,
            actorName: req.user?.display_name || 'Someone',
            quote: comment.body,
          })
        }
        res.json({ comment: shown(req, comment) })
      }),
    )
    router.delete(
      '/boards/:bid/comments/:cid',
      canWrite,
      withBoard((req, res, ctx) => {
        transaction(db, () => {
          const row = ctx.comments.get(req.params.cid)
          if (!canDeleteComment({ role: req.role, isAuthor: row.author_user_id === req.user.id })) {
            throw new HttpError(403, 'not_author', 'Only the author or an admin can delete a comment.')
          }
          requireNoRunningFix(hub, req.t.workspaceId, req.project.id, ctx.board.id, row.number)
          ctx.comments.remove(row.number)
          agentsFor(req.t).closeCommentClaims(req.project.id, ctx.board.id, row.number, 'person')
          auditOf(req, 'comment_deleted', `${ctx.board.id}#${row.number}`, { project: req.project.id })
        })
        res.json({ ok: true })
      }),
    )
    mountCompareRoutes(router, { withBoard })
    if (router === boardApi) {
      mountBoardBundleRoutes(router, { db, dataDir, handle, auditOf, cleaner, quotas, workspaceQuota, now })
    }
    router.use((req, res) => fail(res, 404, 'not_found', 'No such API route.'))
  }

  return { approvalApi, soloBoardApi, stopTurnsOf: chatApi?.stopTurnsOf || null }
}
