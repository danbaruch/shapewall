// Hosted console API routes for unified project notification channels and
// personal account notification preferences (src/hosted/notifications.js).
// Mounted under /api after needSession.

import { HttpError } from './http.js'
import { HOSTED_EVENTS } from '../notify/adapters.js'
import { PROJECT_CHANNEL_KINDS } from './notifications.js'

const CHANNEL_ID_RE = /^nc_[a-f0-9]{24}$/

export function mountNotificationRoutes(consoleApi, { notifier, handle, inWorkspace, inProject, auditOf, rateLimiter = null }) {
  const cleanChannelId = (raw) => {
    const id = String(raw || '')
    if (!CHANNEL_ID_RE.test(id)) throw new HttpError(404, 'unknown_channel', 'That notification channel does not exist.')
    return id
  }
  const limitTest = (req, res, next) => {
    if (!rateLimiter) return next()
    const result = rateLimiter.hit('notifyTest', req.user.id, { limit: 15, windowMs: 10 * 60_000 })
    if (result.ok) return next()
    res.setHeader('Retry-After', String(result.retryAfter))
    return res
      .status(429)
      .json({ error: { code: 'rate_limited', message: 'Too many test notifications. Wait a few minutes and try again.' } })
  }

  // ---- Workspace-global channels (admin/owner, apply to all projects) ------

  consoleApi.get(
    '/workspaces/:ws/notifications',
    inWorkspace('admin'),
    handle((req, res) => {
      res.json({
        channels: notifier.listWorkspaceChannels(req.t),
        kinds: PROJECT_CHANNEL_KINDS,
        events: HOSTED_EVENTS,
      })
    }),
  )

  consoleApi.post(
    '/workspaces/:ws/notifications',
    inWorkspace('admin'),
    handle((req, res) => {
      const channel = notifier.createChannel(req.t, null, req.body, { userId: req.user.id })
      auditOf(req, 'notification_channel_created', channel.id, {
        scope: 'workspace',
        kind: channel.kind,
        name: channel.name,
      })
      res.status(201).json({ channel })
    }),
  )

  consoleApi.patch(
    '/workspaces/:ws/notifications/:nid',
    inWorkspace('admin'),
    handle((req, res) => {
      const id = cleanChannelId(req.params.nid)
      const channel = notifier.updateChannel(req.t, null, id, req.body)
      auditOf(req, 'notification_channel_updated', channel.id, {
        scope: 'workspace',
        kind: channel.kind,
        enabled: channel.enabled,
      })
      res.json({ channel })
    }),
  )

  consoleApi.delete(
    '/workspaces/:ws/notifications/:nid',
    inWorkspace('admin'),
    handle((req, res) => {
      const id = cleanChannelId(req.params.nid)
      const removed = notifier.deleteChannel(req.t, null, id)
      auditOf(req, 'notification_channel_deleted', removed.id, {
        scope: 'workspace',
        kind: removed.kind,
        name: removed.name,
      })
      res.json({ ok: true })
    }),
  )

  consoleApi.post(
    '/workspaces/:ws/notifications/:nid/test',
    limitTest,
    inWorkspace('admin'),
    handle(async (req, res) => {
      const id = cleanChannelId(req.params.nid)
      const result = await notifier.testWorkspaceChannel(req.t, id)
      res.json(result)
    }),
  )

  // ---- Project-level shared channels (admin/owner) -------------------------

  consoleApi.get(
    '/workspaces/:ws/projects/:pid/notifications',
    inWorkspace('admin'),
    inProject,
    handle((req, res) => {
      res.json({
        channels: notifier.listChannels(req.t, req.project.id),
        workspaceChannels: notifier.listWorkspaceChannels(req.t),
        kinds: PROJECT_CHANNEL_KINDS,
        events: HOSTED_EVENTS,
      })
    }),
  )

  consoleApi.post(
    '/workspaces/:ws/projects/:pid/notifications',
    inWorkspace('admin'),
    inProject,
    handle((req, res) => {
      const channel = notifier.createChannel(req.t, req.project.id, req.body, { userId: req.user.id })
      auditOf(req, 'notification_channel_created', channel.id, {
        project: req.project.id,
        kind: channel.kind,
        name: channel.name,
      })
      res.status(201).json({ channel })
    }),
  )

  consoleApi.patch(
    '/workspaces/:ws/projects/:pid/notifications/:nid',
    inWorkspace('admin'),
    inProject,
    handle((req, res) => {
      const id = cleanChannelId(req.params.nid)
      const channel = notifier.updateChannel(req.t, req.project.id, id, req.body)
      auditOf(req, 'notification_channel_updated', channel.id, {
        project: req.project.id,
        kind: channel.kind,
        enabled: channel.enabled,
      })
      res.json({ channel })
    }),
  )

  consoleApi.delete(
    '/workspaces/:ws/projects/:pid/notifications/:nid',
    inWorkspace('admin'),
    inProject,
    handle((req, res) => {
      const id = cleanChannelId(req.params.nid)
      const removed = notifier.deleteChannel(req.t, req.project.id, id)
      auditOf(req, 'notification_channel_deleted', removed.id, {
        project: req.project.id,
        kind: removed.kind,
        name: removed.name,
      })
      res.json({ ok: true })
    }),
  )

  consoleApi.post(
    '/workspaces/:ws/projects/:pid/notifications/:nid/test',
    limitTest,
    inWorkspace('admin'),
    inProject,
    handle(async (req, res) => {
      const id = cleanChannelId(req.params.nid)
      const result = await notifier.testProjectChannel(req.t, req.project, id)
      res.json(result)
    }),
  )

  // ---- Account-level personal notification prefs (strictly self) -----------

  consoleApi.get(
    '/account/notifications',
    handle((req, res) => {
      res.json({ notifications: notifier.getUserPrefs(req.user.id) })
    }),
  )

  consoleApi.patch(
    '/account/notifications',
    handle((req, res) => {
      const notifications = notifier.saveUserPrefs(req.user.id, req.body)
      res.json({ notifications })
    }),
  )

  consoleApi.post(
    '/account/notifications/test',
    limitTest,
    handle(async (req, res) => {
      const result = await notifier.testUserNotifications(req.user.id)
      res.json(result)
    }),
  )
}
