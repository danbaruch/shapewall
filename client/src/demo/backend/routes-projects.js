// The console's project routes: projects, their agent policy, API tokens
// and share links.

import { SHARE_DAYS, TOKEN_SCOPES } from '../fixtures.js'
import { DAY, SHARES_PER_PROJECT, TOKENS_PER_PROJECT, fail, newId, randomToken, cleanText } from './util.js'
import { effectiveDemoAgentSettings, isDemoSettingsLoosening, projectAgentDefaults } from './routes-agents.js'

// After a project's defaults change, an agent value that matched the old
// default follows the new one, unless that loosens the agent (the server's
// followProjectDefaults, src/hosted/agent-policy.js).
export function followProjectDefaults(own, oldDefaults, newDefaults) {
  let kept = { ...own }
  for (const key of Object.keys(own)) {
    if (own[key] !== oldDefaults[key]) continue
    const without = { ...kept }
    delete without[key]
    if (!isDemoSettingsLoosening(effectiveDemoAgentSettings(newDefaults, kept), effectiveDemoAgentSettings(newDefaults, without)))
      kept = without
  }
  return kept
}

const DEFAULT_AGENT_POLICY = {
  trustedHandles: [],
  trustedRoles: ['admin', 'owner'],
  boards: {},
  onlyMentions: false,
  dailyClaims: 50,
  maxOpenClaims: 3,
  dailyTurns: 200,
  approveNonAdmin: true,
  draftPr: true,
  maxTier: 'solo',
  shell: true,
  browser: true,
}
// The server's rules for an agent policy (src/hosted/agent-policy.js
// cleanPolicy), so the demo refuses what a server refuses and keeps only
// what a server keeps. Per-board rules are checked as far as their shape.
function cleanAgentPolicy(input) {
  const bad = (what) => fail(400, 'invalid_policy', `Invalid ${what}.`)
  if (!input || typeof input !== 'object' || Array.isArray(input)) fail(400, 'invalid_policy', 'Expected an agent policy.')
  const out = { ...DEFAULT_AGENT_POLICY, boards: {} }
  for (const key of ['trustedHandles', 'trustedRoles']) {
    if (input[key] === undefined) continue
    const ok = (value) =>
      typeof value === 'string' &&
      (key === 'trustedRoles' ? ['member', 'admin', 'owner'].includes(value) : /^[a-z][\w.-]{0,39}$/.test(value))
    if (!Array.isArray(input[key]) || input[key].length > 100 || !input[key].every(ok)) bad(key)
    out[key] = [...new Set(input[key])]
  }
  if (input.maxTier !== undefined) {
    if (!['open', 'team', 'solo'].includes(input.maxTier)) fail(400, 'invalid_policy', 'maxTier: solo, team or open.')
    out.maxTier = input.maxTier
  }
  for (const key of ['onlyMentions', 'approveNonAdmin', 'draftPr', 'shell', 'browser']) {
    if (input[key] === undefined) continue
    if (typeof input[key] !== 'boolean') bad(key)
    out[key] = input[key]
  }
  for (const [key, max] of [
    ['dailyClaims', 10000],
    ['maxOpenClaims', 100],
    ['dailyTurns', 100000],
  ]) {
    if (input[key] === undefined) continue
    if (!Number.isInteger(input[key]) || input[key] < 0 || input[key] > max) bad(key)
    out[key] = input[key]
  }
  if (input.boards !== undefined) {
    const boards = input.boards
    if (!boards || typeof boards !== 'object' || Array.isArray(boards) || Object.keys(boards).length > 100) bad('board overrides')
    for (const [id, value] of Object.entries(boards)) {
      if (!/^[a-zA-Z0-9][\w-]{0,63}$/.test(id) || !value || typeof value !== 'object' || Array.isArray(value)) bad('board overrides')
      out.boards[id] = value
    }
  }
  return out
}

export function projectRoutes(ctx) {
  const { state, iso, audit, inWorkspace, projectIn, publicProject, listTokens, publicShare, forgetProject, shareUrl } = ctx

  return [
    [
      'GET',
      /^\/api\/workspaces\/([a-z0-9_]+)\/tokens$/,
      ({ params }) => {
        inWorkspace(params[0], 'tokens')
        return {
          tokens: listTokens(params[0]),
          projects: state.projects.filter((item) => item.workspaceId === params[0]).map((item) => ({ id: item.id, name: item.name })),
        }
      },
    ],
    [
      'POST',
      /^\/api\/workspaces\/([a-z0-9_]+)\/projects$/,
      ({ params, body }) => {
        const ws = params[0]
        inWorkspace(ws, 'projects')
        const name = cleanText(body?.name, 81)
        if (!name || name.length > 80) fail(400, 'invalid_name', 'Project name: 1 to 80 characters.')
        const slug =
          cleanText(body?.slug || name, 40)
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/^-+|-+$/g, '') || 'project'
        if (state.projects.some((item) => item.workspaceId === ws && item.slug === slug))
          fail(409, 'slug_taken', 'A project already has that slug.')
        const project = { id: newId('pr'), workspaceId: ws, name, slug, createdAt: iso(), boards: [] }
        state.projects.push(project)
        audit(ws, 'project_created', { target: project.id })
        return { status: 201, json: { project: publicProject(project) } }
      },
    ],
    [
      'DELETE',
      /^\/api\/workspaces\/([a-z0-9_]+)\/projects\/([a-z0-9_]+)$/,
      ({ params }) => {
        inWorkspace(params[0], 'projects')
        const project = projectIn(params[0], params[1])
        state.projects = state.projects.filter((item) => item !== project)
        state.tokens = state.tokens.filter((item) => item.projectId !== project.id)
        state.shares = state.shares.filter((item) => item.projectId !== project.id)
        forgetProject(project.id)
        audit(params[0], 'project_deleted', { target: project.id, detail: { name: project.name } })
        return { ok: true }
      },
    ],
    [
      // Removing one board: in the demo it leaves the project's list until Reset.
      'DELETE',
      /^\/api\/workspaces\/([a-z0-9_]+)\/projects\/([a-z0-9_]+)\/boards\/([a-z0-9-]+)$/,
      ({ params }) => {
        inWorkspace(params[0], 'projects')
        const project = projectIn(params[0], params[1])
        if (!project.boards.some((item) => item.id === params[2])) fail(404, 'unknown_board', 'No such board.')
        project.boards = project.boards.filter((item) => item.id !== params[2])
        audit(params[0], 'board_removed', { target: `${project.id}/${params[2]}`, detail: { project: project.name } })
        return { ok: true, board: params[2] }
      },
    ],
    [
      'GET',
      /^\/api\/workspaces\/([a-z0-9_]+)\/projects\/([a-z0-9_]+)\/agent$/,
      ({ params }) => {
        inWorkspace(params[0], 'tokens')
        const project = projectIn(params[0], params[1])
        return {
          policy: project.agentPolicy || DEFAULT_AGENT_POLICY,
        }
      },
    ],
    [
      'PUT',
      /^\/api\/workspaces\/([a-z0-9_]+)\/projects\/([a-z0-9_]+)\/agent$/,
      ({ params, body }) => {
        inWorkspace(params[0], 'tokens')
        const project = projectIn(params[0], params[1])
        const oldDefaults = projectAgentDefaults(project.agentPolicy)
        project.agentPolicy = cleanAgentPolicy(body)
        const newDefaults = projectAgentDefaults(project.agentPolicy)
        for (const agent of state.hostedAgents?.items || [])
          if (agent.projectId === project.id && agent.settings && Object.keys(agent.settings).length)
            agent.settings = followProjectDefaults(agent.settings, oldDefaults, newDefaults)
        return { policy: project.agentPolicy }
      },
    ],
    [
      'GET',
      /^\/api\/workspaces\/([a-z0-9_]+)\/projects\/([a-z0-9_]+)\/tokens$/,
      ({ params }) => {
        inWorkspace(params[0], 'tokens')
        projectIn(params[0], params[1])
        return { tokens: listTokens(params[0], params[1]) }
      },
    ],
    [
      'POST',
      /^\/api\/workspaces\/([a-z0-9_]+)\/projects\/([a-z0-9_]+)\/tokens$/,
      ({ params, body }) => {
        const { user } = inWorkspace(params[0], 'tokens')
        const project = projectIn(params[0], params[1])
        const name = cleanText(body?.name, 61)
        if (!name || name.length > 60) fail(400, 'invalid_name', 'Token name: 1 to 60 characters.')
        const scopes = Array.isArray(body?.scopes) ? [...new Set(body.scopes)] : ['read']
        // As on the server (src/hosted/tokens.js): the pre-0.4 scope "comment" was removed in 1.0.
        if (scopes.includes('comment'))
          fail(400, 'invalid_scopes', 'The "comment" scope was removed in Shapewall 1.0; ask for "reply" and "status" instead.')
        if (!scopes.length || scopes.some((scope) => !TOKEN_SCOPES.includes(scope)))
          fail(400, 'invalid_scopes', `Scopes: ${TOKEN_SCOPES.join(', ')}.`)
        const days = body?.expiresInDays
        if (days !== undefined && days !== null && (!Number.isInteger(days) || days < 1 || days > 365))
          fail(400, 'invalid_expiry', 'expiresInDays: 1 to 365, or leave it out.')
        if (state.tokens.filter((item) => item.projectId === project.id && !item.revokedAt).length >= TOKENS_PER_PROJECT)
          fail(409, 'too_many_tokens', `Revoke an old token first (${TOKENS_PER_PROJECT} per project).`)
        const token = `swp_${randomToken().slice(0, 43)}`
        const id = newId('tk')
        state.tokens.push({
          id,
          workspaceId: params[0],
          projectId: project.id,
          name,
          prefix: token.slice(0, 12),
          scopes: scopes.sort(),
          createdBy: user.id,
          createdAt: iso(),
          expiresAt: days ? iso(days * DAY) : null,
          lastUsedAt: null,
          revokedAt: null,
        })
        audit(params[0], 'token_created', { target: id, detail: { project: project.id, scopes } })
        return { status: 201, json: { token, info: listTokens(params[0], project.id).find((item) => item.id === id) } }
      },
    ],
    [
      // Renaming a token (src/hosted/console-routes.js): what a watcher is called from now on.
      'PATCH',
      /^\/api\/workspaces\/([a-z0-9_]+)\/projects\/([a-z0-9_]+)\/tokens\/([a-z0-9_]+)$/,
      ({ params, body }) => {
        inWorkspace(params[0], 'tokens')
        projectIn(params[0], params[1])
        const name = cleanText(body?.name, 61)
        if (!name || name.length > 60) fail(400, 'invalid_name', 'Token name: 1 to 60 characters.')
        const token = state.tokens.find((item) => item.projectId === params[1] && item.id === params[2] && !item.revokedAt)
        if (!token) fail(404, 'unknown_token', 'No such token.')
        if (token.name !== name) {
          audit(params[0], 'token_renamed', { target: token.id, detail: { from: token.name, to: name } })
          token.name = name
        }
        return { token: listTokens(params[0], params[1]).find((item) => item.id === token.id) }
      },
    ],
    [
      'DELETE',
      /^\/api\/workspaces\/([a-z0-9_]+)\/projects\/([a-z0-9_]+)\/tokens\/([a-z0-9_]+)$/,
      ({ params }) => {
        inWorkspace(params[0], 'tokens')
        projectIn(params[0], params[1])
        const token = state.tokens.find((item) => item.projectId === params[1] && item.id === params[2] && !item.revokedAt)
        if (!token) fail(404, 'unknown_token', 'No such token.')
        token.revokedAt = iso()
        audit(params[0], 'token_revoked', { target: token.id })
        return { ok: true }
      },
    ],

    [
      'GET',
      /^\/api\/workspaces\/([a-z0-9_]+)\/shares$/,
      ({ params }) => {
        inWorkspace(params[0], 'shares')
        return {
          shares: state.shares
            .filter((item) => item.workspaceId === params[0])
            .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
            .map(publicShare),
        }
      },
    ],
    [
      'GET',
      /^\/api\/workspaces\/([a-z0-9_]+)\/projects\/([a-z0-9_]+)\/shares$/,
      ({ params }) => {
        inWorkspace(params[0], 'shares')
        projectIn(params[0], params[1])
        return {
          shares: state.shares
            .filter((item) => item.projectId === params[1])
            .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
            .map(publicShare),
        }
      },
    ],
    [
      'POST',
      /^\/api\/workspaces\/([a-z0-9_]+)\/projects\/([a-z0-9_]+)\/shares$/,
      ({ params, body }) => {
        const { user, workspace } = inWorkspace(params[0], 'shares')
        const project = projectIn(params[0], params[1])
        if (!workspace.shareLinks) fail(409, 'shares_off', 'Share links are off in this workspace. An admin turns them on in Settings.')
        const mode = body?.mode ?? 'view'
        if (!['view', 'comment'].includes(mode)) fail(400, 'invalid_mode', 'mode: view or comment.')
        if (body?.includeChecks !== undefined && typeof body.includeChecks !== 'boolean')
          fail(400, 'invalid_checks_policy', 'includeChecks must be true or false.')
        const includeChecks = body?.includeChecks === true
        const days = body?.expiresInDays ?? 7
        if (!SHARE_DAYS.includes(days)) fail(400, 'invalid_expiry', `expiresInDays: one of ${SHARE_DAYS.join(', ')}.`)
        const name = cleanText(body?.name, 61) || (mode === 'comment' ? 'Comment link' : 'View link')
        if (name.length > 60) fail(400, 'invalid_name', 'Link name: up to 60 characters.')
        const passcode = body?.passcode
        if (
          passcode !== undefined &&
          passcode !== null &&
          passcode !== '' &&
          (typeof passcode !== 'string' || passcode.length < 4 || passcode.length > 64)
        )
          fail(400, 'invalid_passcode', 'Passcode: 4 to 64 characters, or none.')
        const active = state.shares.filter((item) => item.projectId === project.id && !item.revokedAt && item.expiresAt > iso()).length
        if (active >= SHARES_PER_PROJECT) fail(409, 'too_many_shares', `Revoke an old link first (${SHARES_PER_PROJECT} per project).`)
        const share = {
          id: newId('sh'),
          workspaceId: params[0],
          projectId: project.id,
          name,
          mode,
          passcode: Boolean(passcode),
          includeChecks,
          createdBy: user.id,
          createdAt: iso(),
          expiresAt: iso(days * DAY),
          revokedAt: null,
          lastUsedAt: null,
          opens: 0,
        }
        state.shares.push(share)
        audit(params[0], 'share_created', { target: share.id, detail: { project: project.id, mode, days, passcode: Boolean(passcode) } })
        // In the demo the link opens the board as this link's guest.
        return { status: 201, json: { share: publicShare(share), url: shareUrl(share.id) } }
      },
    ],
    [
      'DELETE',
      /^\/api\/workspaces\/([a-z0-9_]+)\/projects\/([a-z0-9_]+)\/shares\/([a-z0-9_]+)$/,
      ({ params }) => {
        inWorkspace(params[0], 'shares')
        projectIn(params[0], params[1])
        const share = state.shares.find((item) => item.projectId === params[1] && item.id === params[2] && !item.revokedAt)
        if (!share) fail(404, 'unknown_share', 'No such share link.')
        share.revokedAt = iso()
        audit(params[0], 'share_revoked', { target: share.id, detail: { project: params[1] } })
        return { ok: true }
      },
    ],
    [
      'GET',
      /^\/api\/workspaces\/([a-z0-9_]+)\/notifications$/,
      ({ params }) => {
        inWorkspace(params[0], 'projects')
        const wsId = params[0]
        state.workspaceNotificationChannels ||= {}
        if (!state.workspaceNotificationChannels[wsId]) {
          state.workspaceNotificationChannels[wsId] = [
            {
              id: 'nc_000000000000000000000010',
              projectId: null,
              scope: 'workspace',
              name: '#all-boards',
              kind: 'buzz',
              enabled: true,
              events: ['comment.created', 'comment.replied', 'comment.agent_status_changed', 'agent.approval_needed'],
              boards: null,
              config: { hostHint: 'buzz.brackwell.example', hasSigningSecret: true },
              hasSecret: true,
              lastStatus: 'ok',
              lastError: null,
              lastSentAt: iso(-1800_000),
              createdAt: iso(-21 * DAY),
              updatedAt: iso(-1800_000),
            },
          ]
        }
        return { channels: state.workspaceNotificationChannels[wsId] }
      },
    ],
    [
      'POST',
      /^\/api\/workspaces\/([a-z0-9_]+)\/notifications$/,
      ({ params, body }) => {
        inWorkspace(params[0], 'projects')
        const wsId = params[0]
        const name = cleanText(body?.name, 80)
        if (!name) fail(400, 'invalid_name', 'Channel name: 1 to 80 characters.')
        const kind = body?.kind || 'webhook'
        const cfg = body?.config && typeof body.config === 'object' ? { ...body.config } : {}
        if ((kind === 'slack' || kind === 'discord') && cfg.mode === 'bot') cfg.supportsDm = true
        if (kind === 'telegram') cfg.supportsDm = true
        if (!cfg.hostHint && body?.secrets?.url) {
          try {
            cfg.hostHint = new URL(body.secrets.url).host
          } catch {
            cfg.hostHint = 'example.com'
          }
        }
        const channel = {
          id: newId('nc'),
          projectId: null,
          scope: 'workspace',
          name,
          kind,
          enabled: body?.enabled !== false,
          events: Array.isArray(body?.events) && body.events.length ? body.events : ['comment.created'],
          boards: null,
          config: cfg,
          hasSecret: true,
          lastStatus: null,
          lastError: null,
          lastSentAt: null,
          createdAt: iso(),
          updatedAt: iso(),
        }
        state.workspaceNotificationChannels ||= {}
        state.workspaceNotificationChannels[wsId] ||= []
        state.workspaceNotificationChannels[wsId].push(channel)
        audit(wsId, 'notification_channel_created', { target: channel.id, detail: { scope: 'workspace', kind, name } })
        return { status: 201, json: { channel } }
      },
    ],
    [
      'PATCH',
      /^\/api\/workspaces\/([a-z0-9_]+)\/notifications\/([a-z0-9_]+)$/,
      ({ params, body }) => {
        inWorkspace(params[0], 'projects')
        const list = state.workspaceNotificationChannels?.[params[0]] || []
        const channel = list.find((item) => item.id === params[1])
        if (!channel) fail(404, 'unknown_channel', 'That notification channel does not exist.')
        if (body?.name !== undefined) channel.name = cleanText(body.name, 80) || channel.name
        if (body?.enabled !== undefined) channel.enabled = Boolean(body.enabled)
        if (Array.isArray(body?.events) && body.events.length) channel.events = body.events
        if (body?.config && typeof body.config === 'object') {
          channel.config = { ...channel.config, ...body.config }
          if ((channel.kind === 'slack' || channel.kind === 'discord') && channel.config.mode) {
            channel.config.supportsDm = channel.config.mode === 'bot'
          }
        }
        channel.updatedAt = iso()
        audit(params[0], 'notification_channel_updated', { target: channel.id, detail: { scope: 'workspace', enabled: channel.enabled } })
        return { channel }
      },
    ],
    [
      'DELETE',
      /^\/api\/workspaces\/([a-z0-9_]+)\/notifications\/([a-z0-9_]+)$/,
      ({ params }) => {
        inWorkspace(params[0], 'projects')
        const list = state.workspaceNotificationChannels?.[params[0]] || []
        const idx = list.findIndex((item) => item.id === params[1])
        if (idx < 0) fail(404, 'unknown_channel', 'That notification channel does not exist.')
        const [removed] = list.splice(idx, 1)
        audit(params[0], 'notification_channel_deleted', { target: removed.id, detail: { scope: 'workspace', name: removed.name } })
        return { ok: true }
      },
    ],
    [
      'POST',
      /^\/api\/workspaces\/([a-z0-9_]+)\/notifications\/([a-z0-9_]+)\/test$/,
      ({ params }) => {
        inWorkspace(params[0], 'projects')
        const list = state.workspaceNotificationChannels?.[params[0]] || []
        const channel = list.find((item) => item.id === params[1])
        if (!channel) fail(404, 'unknown_channel', 'That notification channel does not exist.')
        channel.lastStatus = 'ok'
        channel.lastError = null
        channel.lastSentAt = iso()
        return { ok: true, error: null, channel }
      },
    ],
    [
      'GET',
      /^\/api\/workspaces\/([a-z0-9_]+)\/projects\/([a-z0-9_]+)\/notifications$/,
      ({ params }) => {
        inWorkspace(params[0], 'projects')
        const wsId = params[0]
        const project = projectIn(wsId, params[1])
        state.workspaceNotificationChannels ||= {}
        if (!state.workspaceNotificationChannels[wsId]) {
          state.workspaceNotificationChannels[wsId] = [
            {
              id: 'nc_000000000000000000000010',
              projectId: null,
              scope: 'workspace',
              name: '#all-boards',
              kind: 'buzz',
              enabled: true,
              events: ['comment.created', 'comment.replied', 'comment.agent_status_changed', 'agent.approval_needed'],
              boards: null,
              config: { hostHint: 'buzz.brackwell.example', hasSigningSecret: true },
              hasSecret: true,
              lastStatus: 'ok',
              lastError: null,
              lastSentAt: iso(-1800_000),
              createdAt: iso(-21 * DAY),
              updatedAt: iso(-1800_000),
            },
          ]
        }
        if (!state.notificationChannels) {
          const primaryId = 'pr_4c756d000000000000000001'
          state.notificationChannels = {
            [primaryId]: [
              {
                id: 'nc_000000000000000000000001',
                projectId: primaryId,
                scope: 'project',
                name: '#design-wall',
                kind: 'slack',
                enabled: true,
                events: ['comment.created', 'comment.replied', 'comment.resolved', 'comment.agent_status_changed', 'agent.approval_needed'],
                boards: null,
                config: { mode: 'bot', channelId: 'C08DESIGN99', supportsDm: true },
                hasSecret: true,
                lastStatus: 'ok',
                lastError: null,
                lastSentAt: iso(-3600_000),
                createdAt: iso(-14 * DAY),
                updatedAt: iso(-3600_000),
              },
              {
                id: 'nc_000000000000000000000002',
                projectId: primaryId,
                scope: 'project',
                name: '#eng-reviews',
                kind: 'discord',
                enabled: true,
                events: ['comment.created', 'comment.agent_status_changed', 'agent.approval_needed'],
                boards: null,
                config: { mode: 'webhook', hostHint: 'discord.com', supportsDm: false },
                hasSecret: true,
                lastStatus: 'ok',
                lastError: null,
                lastSentAt: iso(-7200_000),
                createdAt: iso(-10 * DAY),
                updatedAt: iso(-7200_000),
              },
            ],
          }
        }
        return {
          channels: state.notificationChannels[project.id] || [],
          workspaceChannels: state.workspaceNotificationChannels[wsId] || [],
        }
      },
    ],
    [
      'POST',
      /^\/api\/workspaces\/([a-z0-9_]+)\/projects\/([a-z0-9_]+)\/notifications$/,
      ({ params, body }) => {
        inWorkspace(params[0], 'projects')
        const project = projectIn(params[0], params[1])
        const name = cleanText(body?.name, 80)
        if (!name) fail(400, 'invalid_name', 'Channel name: 1 to 80 characters.')
        const kind = body?.kind || 'webhook'
        const cfg = body?.config && typeof body.config === 'object' ? { ...body.config } : {}
        if ((kind === 'slack' || kind === 'discord') && cfg.mode === 'bot') cfg.supportsDm = true
        if (kind === 'telegram') cfg.supportsDm = true
        if (!cfg.hostHint && body?.secrets?.url) {
          try {
            cfg.hostHint = new URL(body.secrets.url).host
          } catch {
            cfg.hostHint = 'example.com'
          }
        }
        const channel = {
          id: newId('nc'),
          projectId: project.id,
          name,
          kind,
          enabled: body?.enabled !== false,
          events: Array.isArray(body?.events) && body.events.length ? body.events : ['comment.created'],
          boards: Array.isArray(body?.boards) && body.boards.length ? body.boards : null,
          config: cfg,
          hasSecret: true,
          lastStatus: null,
          lastError: null,
          lastSentAt: null,
          createdAt: iso(),
          updatedAt: iso(),
        }
        state.notificationChannels ||= {}
        state.notificationChannels[project.id] ||= []
        state.notificationChannels[project.id].push(channel)
        audit(params[0], 'notification_channel_created', { target: channel.id, detail: { project: project.id, kind, name } })
        return { status: 201, json: { channel } }
      },
    ],
    [
      'PATCH',
      /^\/api\/workspaces\/([a-z0-9_]+)\/projects\/([a-z0-9_]+)\/notifications\/([a-z0-9_]+)$/,
      ({ params, body }) => {
        inWorkspace(params[0], 'projects')
        const project = projectIn(params[0], params[1])
        const list = state.notificationChannels?.[project.id] || []
        const channel = list.find((item) => item.id === params[2])
        if (!channel) fail(404, 'unknown_channel', 'That notification channel does not exist.')
        if (body?.name !== undefined) channel.name = cleanText(body.name, 80) || channel.name
        if (body?.enabled !== undefined) channel.enabled = Boolean(body.enabled)
        if (Array.isArray(body?.events) && body.events.length) channel.events = body.events
        if (body?.boards !== undefined) channel.boards = Array.isArray(body.boards) && body.boards.length ? body.boards : null
        if (body?.config && typeof body.config === 'object') {
          channel.config = { ...channel.config, ...body.config }
          if ((channel.kind === 'slack' || channel.kind === 'discord') && channel.config.mode) {
            channel.config.supportsDm = channel.config.mode === 'bot'
          }
        }
        channel.updatedAt = iso()
        audit(params[0], 'notification_channel_updated', { target: channel.id, detail: { project: project.id, enabled: channel.enabled } })
        return { channel }
      },
    ],
    [
      'DELETE',
      /^\/api\/workspaces\/([a-z0-9_]+)\/projects\/([a-z0-9_]+)\/notifications\/([a-z0-9_]+)$/,
      ({ params }) => {
        inWorkspace(params[0], 'projects')
        const project = projectIn(params[0], params[1])
        const list = state.notificationChannels?.[project.id] || []
        const idx = list.findIndex((item) => item.id === params[2])
        if (idx < 0) fail(404, 'unknown_channel', 'That notification channel does not exist.')
        const [removed] = list.splice(idx, 1)
        audit(params[0], 'notification_channel_deleted', { target: removed.id, detail: { project: project.id, name: removed.name } })
        return { ok: true }
      },
    ],
    [
      'POST',
      /^\/api\/workspaces\/([a-z0-9_]+)\/projects\/([a-z0-9_]+)\/notifications\/([a-z0-9_]+)\/test$/,
      ({ params }) => {
        inWorkspace(params[0], 'projects')
        const project = projectIn(params[0], params[1])
        const list = state.notificationChannels?.[project.id] || []
        const channel = list.find((item) => item.id === params[2])
        if (!channel) fail(404, 'unknown_channel', 'That notification channel does not exist.')
        channel.lastStatus = 'ok'
        channel.lastError = null
        channel.lastSentAt = iso()
        return { ok: true, error: null, channel }
      },
    ],
  ]
}
