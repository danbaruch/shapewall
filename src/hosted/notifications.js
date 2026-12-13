// Unified hosted notifications: project-level shared channels (Slack webhook/bot,
// Discord webhook/bot, Buzz, Telegram, Email via Resend/BYO SMTP, signed webhook)
// and per-user personal routing (DM via bot tokens, personal webhook/Buzz DM,
// and email) driven from board events.
//
// Security invariants:
// - Channel secrets (webhook URLs, bot tokens, signing secrets, API keys, SMTP
//   passwords) are AES-256-GCM encrypted at rest in SQLite, never returned on
//   GET responses, and never logged.
// - Every tenant query goes through tenant(db, workspaceId) and every account
//   query goes through accounts(db); personal routing strictly verifies
//   workspace membership before delivering anything.
// - Every outbound URL/SMTP host is validated at save time and DNS-checked at
//   delivery time against metadata/loopback/private IP ranges.
// - Every outbound target uses bounded async queues with exponential backoff
//   and clean AbortController shutdown, never blocking the HTTP request path.

import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'
import { ID_RE } from '../config.js'
import { decryptSecret, encryptSecret, newId } from './crypto.js'
import { HttpError } from './http.js'
import { cleanEmail } from './mail.js'
import { accounts, tenant } from './tenancy.js'
import { RESEND_URL, TELEGRAM_API_URL } from '../notify/index.js'
import {
  BUZZ_HANDLE_RE,
  DEFAULT_HOSTED_EVENTS,
  DISCORD_API_URL,
  DISCORD_ID_RE,
  HOSTED_EVENTS,
  SLACK_API_URL,
  SLACK_CHANNEL_RE,
  SLACK_USER_RE,
  TELEGRAM_CHAT_RE,
  TELEGRAM_TOKEN_RE,
  TELEGRAM_USER_RE,
  deliverBuzz,
  deliverDiscordBotChannel,
  deliverDiscordBotDm,
  deliverDiscordWebhook,
  deliverEmail,
  deliverSignedWebhook,
  deliverSlackBotChannel,
  deliverSlackBotDm,
  deliverSlackWebhook,
  deliverTelegram,
  formatBuzzPayload,
  formatDiscordPayload,
  formatEmailPayload,
  formatSlackPayload,
  formatTelegramPayload,
  formatWebhookPayload,
  validateHostLiteral,
  validateNotificationUrl,
} from '../notify/adapters.js'

export const PROJECT_CHANNEL_KINDS = ['slack', 'discord', 'buzz', 'telegram', 'email', 'webhook']
export const PERSONAL_ENDPOINT_KINDS = ['buzz', 'slack', 'discord', 'webhook']
const CHANNELS_PER_PROJECT_MAX = 20
const PERSONAL_ENDPOINTS_MAX = 10
const QUEUE_MAX = 200
const RETRIES_MAX = 3
const DEFAULT_TRIGGERS = { mentions: true, replies: true, agentNeedsOk: true, agentDone: true }

const fail400 = (code, message) => new HttpError(400, code, message)
const fail404 = (code, message) => new HttpError(404, code, message)

function cleanChannelName(value) {
  const name = typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : ''
  if (!name || name.length > 80) throw fail400('invalid_name', 'Channel name: 1 to 80 characters.')
  return name
}

function cleanEvents(raw, kind) {
  if (raw === undefined) return [...(DEFAULT_HOSTED_EVENTS[kind] || HOSTED_EVENTS)]
  if (!Array.isArray(raw) || !raw.length) throw fail400('invalid_events', 'Select at least one event.')
  const out = []
  for (const item of raw) {
    if (typeof item !== 'string' || !HOSTED_EVENTS.includes(item)) {
      throw fail400('invalid_events', `Unknown notification event: ${String(item)}.`)
    }
    if (!out.includes(item)) out.push(item)
  }
  return out
}

function cleanBoards(raw) {
  if (raw === undefined || raw === null) return null
  if (!Array.isArray(raw)) throw fail400('invalid_boards', 'Boards must be a list of board ids or null.')
  if (!raw.length) return null
  const out = []
  for (const item of raw) {
    if (typeof item !== 'string' || !ID_RE.test(item)) throw fail400('invalid_boards', `Invalid board id: ${String(item)}.`)
    if (!out.includes(item)) out.push(item)
  }
  return out.slice(0, 50)
}

function cleanEmailList(raw) {
  if (raw === undefined || raw === null || raw === '') return []
  const items = Array.isArray(raw)
    ? raw
    : String(raw)
        .split(/[,\n]+/)
        .map((s) => s.trim())
        .filter(Boolean)
  if (items.length > 25) throw fail400('invalid_email', 'At most 25 recipient email addresses.')
  const out = []
  for (const item of items) {
    const email = cleanEmail(item)
    if (!email) throw fail400('invalid_email', `Invalid email address: ${String(item).slice(0, 60)}.`)
    if (!out.includes(email)) out.push(email)
  }
  return out
}

function cleanSmtpHost(value, { allowLoopback = false, allowPrivate = false } = {}) {
  const check = validateHostLiteral(value, { allowLoopback, allowPrivate })
  if (!check.ok) throw fail400('invalid_smtp', check.error)
  return check.host
}

function parseChannelConfig(kind, input, existing = null, { allowLoopback = false, allowPrivate = false } = {}) {
  const prevPublic = existing ? JSON.parse(existing.config_public || '{}') : {}
  const prevSecrets = existing?.secrets || {}
  const cfg = input.config && typeof input.config === 'object' ? input.config : {}
  const sec = input.secrets && typeof input.secrets === 'object' ? input.secrets : {}

  if (kind === 'slack') {
    const mode = cfg.mode === 'bot' ? 'bot' : cfg.mode === 'webhook' ? 'webhook' : prevPublic.mode || 'webhook'
    if (mode === 'bot') {
      const channelId = typeof cfg.channelId === 'string' ? cfg.channelId.trim() : prevPublic.channelId || ''
      if (!SLACK_CHANNEL_RE.test(channelId)) {
        throw fail400('invalid_channel', 'Slack channel ID must look like C0123456789.')
      }
      const tokenInput = typeof sec.botToken === 'string' ? sec.botToken.trim() : ''
      const botToken = tokenInput || prevSecrets.botToken || ''
      if (!botToken || botToken.length < 10 || botToken.length > 300 || /\s/.test(botToken)) {
        throw fail400('invalid_secret', 'Enter a valid Slack bot token (xoxb-...).')
      }
      return {
        configPublic: { mode: 'bot', channelId, supportsDm: true },
        secrets: { botToken },
      }
    }
    const urlInput = typeof sec.url === 'string' ? sec.url.trim() : ''
    const rawUrl = urlInput || prevSecrets.url || ''
    const check = validateNotificationUrl(rawUrl, { kind: 'slack', allowLoopback, allowPrivate })
    if (!check.ok) throw fail400('invalid_url', check.error)
    return {
      configPublic: { mode: 'webhook', hostHint: check.hostHint, supportsDm: false },
      secrets: { url: check.url },
    }
  }

  if (kind === 'discord') {
    const mode = cfg.mode === 'bot' ? 'bot' : cfg.mode === 'webhook' ? 'webhook' : prevPublic.mode || 'webhook'
    if (mode === 'bot') {
      const channelId = typeof cfg.channelId === 'string' ? cfg.channelId.trim() : prevPublic.channelId || ''
      if (!DISCORD_ID_RE.test(channelId)) {
        throw fail400('invalid_channel', 'Discord channel ID must be a numeric snowflake.')
      }
      const tokenInput = typeof sec.botToken === 'string' ? sec.botToken.trim() : ''
      const botToken = tokenInput || prevSecrets.botToken || ''
      if (!botToken || botToken.length < 15 || botToken.length > 300 || /\s/.test(botToken)) {
        throw fail400('invalid_secret', 'Enter a valid Discord bot token.')
      }
      return {
        configPublic: { mode: 'bot', channelId, supportsDm: true },
        secrets: { botToken },
      }
    }
    const urlInput = typeof sec.url === 'string' ? sec.url.trim() : ''
    const rawUrl = urlInput || prevSecrets.url || ''
    const check = validateNotificationUrl(rawUrl, { kind: 'discord', allowLoopback, allowPrivate })
    if (!check.ok) throw fail400('invalid_url', check.error)
    return {
      configPublic: { mode: 'webhook', hostHint: check.hostHint, supportsDm: false },
      secrets: { url: check.url },
    }
  }

  if (kind === 'telegram') {
    const chatId = typeof cfg.chatId === 'string' ? cfg.chatId.trim() : prevPublic.chatId || ''
    if (!TELEGRAM_CHAT_RE.test(chatId)) {
      throw fail400('invalid_channel', 'Telegram chat ID must be numeric (e.g. -1001234567890) or @channelname.')
    }
    const tokenInput = typeof sec.botToken === 'string' ? sec.botToken.trim() : ''
    const botToken = tokenInput || prevSecrets.botToken || ''
    if (!TELEGRAM_TOKEN_RE.test(botToken)) {
      throw fail400('invalid_secret', 'Enter a valid Telegram bot token from @BotFather.')
    }
    return {
      configPublic: { chatId, supportsDm: true },
      secrets: { botToken },
    }
  }

  if (kind === 'buzz' || kind === 'webhook') {
    const urlInput = typeof sec.url === 'string' ? sec.url.trim() : ''
    const rawUrl = urlInput || prevSecrets.url || ''
    const check = validateNotificationUrl(rawUrl, { kind, allowLoopback, allowPrivate })
    if (!check.ok) throw fail400('invalid_url', check.error)
    const signingSecret =
      sec.signingSecret !== undefined
        ? String(sec.signingSecret || '')
            .trim()
            .slice(0, 300)
        : prevSecrets.signingSecret || ''
    return {
      configPublic: { hostHint: check.hostHint, hasSigningSecret: Boolean(signingSecret), supportsDm: false },
      secrets: { url: check.url, ...(signingSecret ? { signingSecret } : {}) },
    }
  }

  if (kind === 'email') {
    const provider = cfg.provider === 'smtp' ? 'smtp' : cfg.provider === 'resend' ? 'resend' : prevPublic.provider || 'smtp'
    const fromRaw = cfg.from !== undefined ? cfg.from : prevPublic.from
    const from = cleanEmail(fromRaw)
    if (!from) throw fail400('invalid_email', 'Enter a valid From email address.')
    const to = cfg.to !== undefined ? cleanEmailList(cfg.to) : prevPublic.to || []
    if (provider === 'smtp') {
      const smtpHost = cleanSmtpHost(cfg.smtpHost !== undefined ? cfg.smtpHost : prevPublic.smtpHost, { allowLoopback, allowPrivate })
      const portRaw = cfg.smtpPort !== undefined ? Number(cfg.smtpPort) : Number(prevPublic.smtpPort || 587)
      if (!Number.isInteger(portRaw) || portRaw < 1 || portRaw > 65535) throw fail400('invalid_smtp', 'SMTP port must be 1 to 65535.')
      const smtpSecure = cfg.smtpSecure !== undefined ? Boolean(cfg.smtpSecure) : Boolean(prevPublic.smtpSecure)
      const smtpUser =
        cfg.smtpUser !== undefined
          ? String(cfg.smtpUser || '')
              .trim()
              .slice(0, 200)
          : prevPublic.smtpUser || ''
      const smtpPass = input.clearSmtpPass
        ? ''
        : sec.smtpPass !== undefined && sec.smtpPass !== ''
          ? String(sec.smtpPass).slice(0, 300)
          : prevSecrets.smtpPass || ''
      return {
        configPublic: {
          provider: 'smtp',
          from,
          to,
          smtpHost,
          smtpPort: portRaw,
          smtpSecure,
          smtpUser,
          hasPassword: Boolean(smtpPass),
          supportsDm: false,
        },
        secrets: { ...(smtpPass ? { smtpPass } : {}) },
      }
    }
    const keyInput = typeof sec.apiKey === 'string' ? sec.apiKey.trim() : ''
    const apiKey = keyInput || prevSecrets.apiKey || ''
    if (!apiKey || apiKey.length < 8 || apiKey.length > 300 || /\s/.test(apiKey)) {
      throw fail400('invalid_secret', 'Enter a valid Resend API key.')
    }
    return {
      configPublic: { provider: 'resend', from, to, supportsDm: false },
      secrets: { apiKey },
    }
  }

  throw fail400('invalid_kind', `Channel kind must be one of: ${PROJECT_CHANNEL_KINDS.join(', ')}.`)
}

function publicChannel(row) {
  return {
    id: row.id,
    projectId: row.project_id || null,
    scope: row.project_id ? 'project' : 'workspace',
    name: row.name,
    kind: row.kind,
    enabled: Boolean(row.enabled),
    events: JSON.parse(row.events || '[]'),
    boards: row.boards ? JSON.parse(row.boards) : null,
    config: JSON.parse(row.config_public || '{}'),
    hasSecret: Boolean(row.secrets_enc),
    lastStatus: row.last_status || null,
    lastError: row.last_error || null,
    lastSentAt: row.last_sent_at || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

function cleanUserHandles(raw, existing = {}) {
  const input = raw && typeof raw === 'object' ? raw : {}
  const next = { ...existing }
  const setOrClear = (key, re, message) => {
    if (input[key] === undefined) return
    const v = String(input[key] || '').trim()
    if (!v) {
      delete next[key]
      return
    }
    if (!re.test(v)) throw fail400(`invalid_${key}_handle`, message)
    next[key] = v
  }
  setOrClear('slack', SLACK_USER_RE, 'Slack user ID must look like U0123456789.')
  setOrClear('discord', DISCORD_ID_RE, 'Discord user ID must be a numeric snowflake.')
  setOrClear('telegram', TELEGRAM_USER_RE, 'Telegram user ID must be numeric.')
  setOrClear('buzz', BUZZ_HANDLE_RE, 'Buzz handle: letters, numbers, dots, dashes, underscores.')
  return next
}

function cleanTriggers(raw, existing = DEFAULT_TRIGGERS) {
  const input = raw && typeof raw === 'object' ? raw : {}
  return {
    mentions: input.mentions !== undefined ? Boolean(input.mentions) : Boolean(existing.mentions),
    replies: input.replies !== undefined ? Boolean(input.replies) : Boolean(existing.replies),
    agentNeedsOk: input.agentNeedsOk !== undefined ? Boolean(input.agentNeedsOk) : Boolean(existing.agentNeedsOk),
    agentDone: input.agentDone !== undefined ? Boolean(input.agentDone) : Boolean(existing.agentDone),
  }
}

const retryableStatus = (status) => status === 0 || status === 408 || status === 429 || status >= 500

export function createHostedNotifier({
  db,
  secret,
  publicOrigin,
  env = process.env,
  fetch = globalThis.fetch,
  now = () => new Date(),
  log = () => {},
  backoffMs = 1000,
  timeoutMs = 10_000,
  allowLoopback = false,
  allowPrivate = env.SHAPEWALL_NOTIFY_ALLOW_PRIVATE === '1' || env.SHAPEWALL_NOTIFY_ALLOW_PRIVATE === 'true',
  allowServerEmail = true,
  apiBases = {},
} = {}) {
  const acct = accounts(db)
  const stopper = new AbortController()
  const queues = new Map()
  let activeDrains = 0
  let idleWaiters = []
  const slackApiBase = apiBases.slack || env.SHAPEWALL_SLACK_API_URL || SLACK_API_URL
  const discordApiBase = apiBases.discord || env.SHAPEWALL_DISCORD_API_URL || DISCORD_API_URL
  const telegramApiBase = apiBases.telegram || env.SHAPEWALL_TELEGRAM_API_URL || TELEGRAM_API_URL
  const resendApiUrl = apiBases.resend || env.SHAPEWALL_RESEND_URL || RESEND_URL

  const serverEmailTransport = () => {
    if (!allowServerEmail) return null
    const from = cleanEmail(env.SHAPEWALL_EMAIL_FROM)
    if (!from) return null
    if (env.SHAPEWALL_SMTP_HOST) {
      return {
        provider: 'smtp',
        from,
        smtp: {
          host: env.SHAPEWALL_SMTP_HOST,
          port: Number(env.SHAPEWALL_SMTP_PORT || 587),
          secure: env.SHAPEWALL_SMTP_SECURE === '1' || env.SHAPEWALL_SMTP_SECURE === 'true',
          user: env.SHAPEWALL_SMTP_USER || '',
          pass: env.SHAPEWALL_SMTP_PASS || '',
        },
      }
    }
    if (env.RESEND_API_KEY) {
      return { provider: 'resend', from, resendApiKey: env.RESEND_API_KEY, resendUrl: resendApiUrl }
    }
    return null
  }

  const busy = () => activeDrains > 0 || [...queues.values()].some((q) => q.running || q.items.length > 0)
  const settleIdle = () => {
    if (busy()) return
    const waiters = idleWaiters
    idleWaiters = []
    for (const resolve of waiters) resolve()
  }

  function enqueue(queueKey, task) {
    if (stopper.signal.aborted) return
    let queue = queues.get(queueKey)
    if (!queue) {
      queue = { items: [], running: false }
      queues.set(queueKey, queue)
    }
    if (queue.items.length >= QUEUE_MAX) {
      queue.items.shift()
      log(`notifications: queue full for ${queueKey}; dropped oldest item`)
    }
    queue.items.push(task)
    if (!queue.running) {
      drain(queueKey, queue).catch((error) => {
        log(`notifications: unexpected queue error (${error?.message || 'error'})`)
      })
    }
  }

  async function drain(queueKey, queue) {
    queue.running = true
    activeDrains += 1
    try {
      while (queue.items.length && !stopper.signal.aborted) {
        const task = queue.items.shift()
        let attempt = 0
        let lastResult = { ok: false, status: 0, error: 'not attempted' }
        while (attempt <= RETRIES_MAX && !stopper.signal.aborted) {
          try {
            lastResult = await task.run()
          } catch {
            lastResult = { ok: false, status: 0, error: 'delivery error' }
          }
          if (stopper.signal.aborted) break
          if (lastResult.ok || !retryableStatus(lastResult.status) || attempt >= RETRIES_MAX) break
          attempt += 1
          const wait = backoffMs * 2 ** (attempt - 1)
          if (wait > 0) await sleep(wait, null, { signal: stopper.signal }).catch(() => null)
        }
        // On clean server shutdown, never overwrite a healthy channel's status with an abort error.
        if (stopper.signal.aborted) break
        if (task.onDone) task.onDone(lastResult)
        if (!lastResult.ok) log(`notifications: ${task.label} failed (${lastResult.error || `HTTP ${lastResult.status}`})`)
      }
    } finally {
      queue.running = false
      activeDrains -= 1
      if (!queue.items.length) queues.delete(queueKey)
      settleIdle()
    }
  }

  const decryptRowSecrets = (enc) => {
    if (!enc) return {}
    try {
      return JSON.parse(decryptSecret(secret, enc) || '{}')
    } catch {
      return {}
    }
  }

  // ---- Project & Workspace-Global Channel Store (tenant-scoped) -------------

  function listChannels(t, projectId) {
    if (projectId === null) {
      return t
        .all(
          `SELECT * FROM project_notification_channels
           WHERE workspace_id = :ws AND project_id IS NULL
           ORDER BY created_at ASC`,
        )
        .map(publicChannel)
    }
    return t
      .all(
        `SELECT * FROM project_notification_channels
         WHERE workspace_id = :ws AND project_id = :project
         ORDER BY created_at ASC`,
        { project: projectId },
      )
      .map(publicChannel)
  }

  function listWorkspaceChannels(t) {
    return listChannels(t, null)
  }

  function getChannelRow(t, projectId, channelId) {
    const row =
      projectId === null
        ? t.get(
            `SELECT * FROM project_notification_channels
             WHERE workspace_id = :ws AND project_id IS NULL AND id = :id`,
            { id: channelId },
          )
        : t.get(
            `SELECT * FROM project_notification_channels
             WHERE workspace_id = :ws AND project_id = :project AND id = :id`,
            { project: projectId, id: channelId },
          )
    if (!row) throw fail404('unknown_channel', 'That notification channel does not exist.')
    return row
  }

  function createChannel(t, projectId, input, { userId = null } = {}) {
    const isWorkspace = projectId === null
    const count = isWorkspace
      ? t.get('SELECT COUNT(*) AS n FROM project_notification_channels WHERE workspace_id = :ws AND project_id IS NULL').n
      : t.get('SELECT COUNT(*) AS n FROM project_notification_channels WHERE workspace_id = :ws AND project_id = :project', {
          project: projectId,
        }).n
    if (count >= CHANNELS_PER_PROJECT_MAX) {
      throw fail400(
        'channel_limit',
        `At most ${CHANNELS_PER_PROJECT_MAX} notification channels per ${isWorkspace ? 'workspace' : 'project'}.`,
      )
    }
    const kind = String(input?.kind || '').trim()
    if (!PROJECT_CHANNEL_KINDS.includes(kind)) {
      throw fail400('invalid_kind', `Channel kind must be one of: ${PROJECT_CHANNEL_KINDS.join(', ')}.`)
    }
    const name = cleanChannelName(input?.name)
    const enabled = input?.enabled !== undefined ? (input.enabled ? 1 : 0) : 1
    const events = cleanEvents(input?.events, kind)
    const boards = isWorkspace ? null : cleanBoards(input?.boards)
    const { configPublic, secrets } = parseChannelConfig(kind, input || {}, null, { allowLoopback, allowPrivate })
    const at = now().toISOString()
    const id = newId('nc')
    const secretsEnc = Object.keys(secrets).length ? encryptSecret(secret, JSON.stringify(secrets)) : ''
    t.run(
      `INSERT INTO project_notification_channels
       (workspace_id, id, project_id, name, kind, enabled, events, boards, config_public, secrets_enc, created_by, created_at, updated_at)
       VALUES (:ws, :id, :project, :name, :kind, :enabled, :events, :boards, :config, :secrets, :by, :at, :at)`,
      {
        id,
        project: isWorkspace ? null : projectId,
        name,
        kind,
        enabled,
        events: JSON.stringify(events),
        boards: boards ? JSON.stringify(boards) : null,
        config: JSON.stringify(configPublic),
        secrets: secretsEnc,
        by: userId,
        at,
      },
    )
    return publicChannel(getChannelRow(t, projectId, id))
  }

  function updateChannel(t, projectId, channelId, input) {
    const isWorkspace = projectId === null
    const existing = getChannelRow(t, projectId, channelId)
    const existingSecrets = decryptRowSecrets(existing.secrets_enc)
    const name = input?.name !== undefined ? cleanChannelName(input.name) : existing.name
    const enabled = input?.enabled !== undefined ? (input.enabled ? 1 : 0) : existing.enabled
    const events = input?.events !== undefined ? cleanEvents(input.events, existing.kind) : JSON.parse(existing.events || '[]')
    const boards = isWorkspace
      ? null
      : input?.boards !== undefined
        ? cleanBoards(input.boards)
        : existing.boards
          ? JSON.parse(existing.boards)
          : null
    const { configPublic, secrets } = parseChannelConfig(
      existing.kind,
      input || {},
      { ...existing, secrets: existingSecrets },
      { allowLoopback, allowPrivate },
    )
    const secretsEnc = Object.keys(secrets).length ? encryptSecret(secret, JSON.stringify(secrets)) : ''
    const at = now().toISOString()
    if (isWorkspace) {
      t.run(
        `UPDATE project_notification_channels
         SET name = :name, enabled = :enabled, events = :events, boards = NULL,
             config_public = :config, secrets_enc = :secrets, updated_at = :at
         WHERE workspace_id = :ws AND project_id IS NULL AND id = :id`,
        {
          id: channelId,
          name,
          enabled,
          events: JSON.stringify(events),
          config: JSON.stringify(configPublic),
          secrets: secretsEnc,
          at,
        },
      )
    } else {
      t.run(
        `UPDATE project_notification_channels
         SET name = :name, enabled = :enabled, events = :events, boards = :boards,
             config_public = :config, secrets_enc = :secrets, updated_at = :at
         WHERE workspace_id = :ws AND project_id = :project AND id = :id`,
        {
          id: channelId,
          project: projectId,
          name,
          enabled,
          events: JSON.stringify(events),
          boards: boards ? JSON.stringify(boards) : null,
          config: JSON.stringify(configPublic),
          secrets: secretsEnc,
          at,
        },
      )
    }
    return publicChannel(getChannelRow(t, projectId, channelId))
  }

  function deleteChannel(t, projectId, channelId) {
    const existing = getChannelRow(t, projectId, channelId)
    if (projectId === null) {
      t.run('DELETE FROM project_notification_channels WHERE workspace_id = :ws AND project_id IS NULL AND id = :id', {
        id: channelId,
      })
    } else {
      t.run('DELETE FROM project_notification_channels WHERE workspace_id = :ws AND project_id = :project AND id = :id', {
        project: projectId,
        id: channelId,
      })
    }
    return publicChannel(existing)
  }

  function recordDelivery(workspaceId, channelId, result) {
    try {
      const t = tenant(db, workspaceId)
      t.run(
        `UPDATE project_notification_channels
         SET last_status = :status, last_error = :error, last_sent_at = :at
         WHERE workspace_id = :ws AND id = :id`,
        {
          id: channelId,
          status: result.ok ? 'ok' : 'error',
          error: result.ok ? null : String(result.error || 'Delivery failed').slice(0, 200),
          at: now().toISOString(),
        },
      )
    } catch {
      // Channel or workspace may have been deleted while in-flight; ignore.
    }
  }

  // ---- User Personal Notification Prefs (account-scoped) --------------------

  function parseStoredPersonalEndpoints(pubJson, encStr) {
    if (!pubJson) return { list: [], secretsById: {} }
    const parsedPub = JSON.parse(pubJson)
    const parsedSec = encStr ? decryptRowSecrets(encStr) : {}
    // Multi-endpoint envelope `{ endpoints: [...] }` (object satisfies SQLite CHECK json_type='object').
    if (parsedPub && typeof parsedPub === 'object' && Array.isArray(parsedPub.endpoints)) {
      return { list: parsedPub.endpoints, secretsById: parsedSec && typeof parsedSec === 'object' ? parsedSec : {} }
    }
    // Backwards compatibility with single-object rows saved before multi-endpoint support.
    if (parsedPub && typeof parsedPub === 'object' && parsedPub.kind) {
      const legacyId = 'pe_legacy'
      return {
        list: [{ id: legacyId, label: '', ...parsedPub }],
        secretsById: parsedSec?.url ? { [legacyId]: parsedSec } : {},
      }
    }
    return { list: [], secretsById: {} }
  }

  function cleanPersonalKind(raw) {
    const k = String(raw || '').toLowerCase()
    if (!PERSONAL_ENDPOINT_KINDS.includes(k)) {
      throw fail400('invalid_kind', `Destination type must be one of: ${PERSONAL_ENDPOINT_KINDS.join(', ')}.`)
    }
    return k
  }

  function deliverPersonalEndpoint(ep, sec, event, people, recipientInfo, opts) {
    if (!sec?.url) return Promise.resolve({ ok: false, status: 400, error: 'Missing endpoint URL.' })
    if (ep.kind === 'buzz') {
      const payload = formatBuzzPayload(event, people, { deliveryKind: 'dm', recipient: recipientInfo })
      return deliverBuzz({ url: sec.url, secret: sec.signingSecret || '', eventType: event.type, payload, ...opts })
    }
    if (ep.kind === 'slack') {
      const payload = formatSlackPayload(event, people)
      return deliverSlackWebhook({ url: sec.url, payload, ...opts })
    }
    if (ep.kind === 'discord') {
      const payload = formatDiscordPayload(event, people)
      return deliverDiscordWebhook({ url: sec.url, payload, ...opts })
    }
    const payload = formatWebhookPayload(event, { deliveryKind: 'dm', recipient: recipientInfo })
    return deliverSignedWebhook({ url: sec.url, secret: sec.signingSecret || '', eventType: event.type, payload, ...opts })
  }

  function getUserPrefs(userId) {
    const row = acct.get('SELECT * FROM user_notification_prefs WHERE user_id = :uid', { uid: userId })
    const triggers = row ? { ...DEFAULT_TRIGGERS, ...JSON.parse(row.triggers || '{}') } : { ...DEFAULT_TRIGGERS }
    const handles = row ? JSON.parse(row.handles || '{}') : {}
    const { list: personalEndpoints } = parseStoredPersonalEndpoints(row?.personal_webhook_public, null)
    return {
      email: row?.email || '',
      emailEnabled: Boolean(row?.email_enabled),
      dmEnabled: row ? Boolean(row.dm_enabled) : true,
      triggers,
      handles,
      personalEndpoints,
      personalWebhook: personalEndpoints[0] || null,
      serverEmailConfigured: Boolean(serverEmailTransport()),
      updatedAt: row?.updated_at || null,
    }
  }

  function saveUserPrefs(userId, input = {}) {
    const existing = acct.get('SELECT * FROM user_notification_prefs WHERE user_id = :uid', { uid: userId })
    const existingTriggers = existing ? { ...DEFAULT_TRIGGERS, ...JSON.parse(existing.triggers || '{}') } : { ...DEFAULT_TRIGGERS }
    const existingHandles = existing ? JSON.parse(existing.handles || '{}') : {}
    const stored = parseStoredPersonalEndpoints(existing?.personal_webhook_public, existing?.personal_webhook_enc)
    let endpointsList = [...stored.list]
    const endpointsSecrets = { ...stored.secretsById }

    let email = existing?.email || null
    if (input.email !== undefined) {
      const trimmed = String(input.email || '').trim()
      if (!trimmed) email = null
      else {
        const clean = cleanEmail(trimmed)
        if (!clean) throw fail400('invalid_email', 'Enter a valid email address.')
        email = clean
      }
    }
    const emailEnabled = input.emailEnabled !== undefined ? (input.emailEnabled ? 1 : 0) : existing ? existing.email_enabled : 0
    const dmEnabled = input.dmEnabled !== undefined ? (input.dmEnabled ? 1 : 0) : existing ? existing.dm_enabled : 1
    const triggers = cleanTriggers(input.triggers, existingTriggers)
    const handles = cleanUserHandles(input.handles, existingHandles)

    if (input.clearPersonalWebhook) {
      endpointsList = []
      for (const key of Object.keys(endpointsSecrets)) delete endpointsSecrets[key]
    }
    if (typeof input.removePersonalEndpointId === 'string' && input.removePersonalEndpointId) {
      const targetId = input.removePersonalEndpointId
      endpointsList = endpointsList.filter((ep) => ep.id !== targetId)
      delete endpointsSecrets[targetId]
    }
    if (input.addPersonalEndpoint && typeof input.addPersonalEndpoint === 'object') {
      if (endpointsList.length >= PERSONAL_ENDPOINTS_MAX) {
        throw fail400('endpoint_limit', `At most ${PERSONAL_ENDPOINTS_MAX} personal destinations per account.`)
      }
      const kind = cleanPersonalKind(input.addPersonalEndpoint.kind)
      const label =
        typeof input.addPersonalEndpoint.label === 'string' ? input.addPersonalEndpoint.label.replace(/\s+/g, ' ').trim().slice(0, 60) : ''
      const rawUrl = String(input.addPersonalEndpoint.url || '').trim()
      const check = validateNotificationUrl(rawUrl, { kind, allowLoopback, allowPrivate })
      if (!check.ok) throw fail400('invalid_url', check.error)
      const signingSecret =
        kind === 'buzz' || kind === 'webhook'
          ? String(input.addPersonalEndpoint.signingSecret || '')
              .trim()
              .slice(0, 300)
          : ''
      const id = newId('pe')
      endpointsList.push({ id, kind, label, hostHint: check.hostHint, hasSigningSecret: Boolean(signingSecret) })
      endpointsSecrets[id] = { url: check.url, ...(signingSecret ? { signingSecret } : {}) }
    } else if (input.personalWebhook && typeof input.personalWebhook === 'object') {
      // Legacy single-endpoint update path (updates first endpoint or appends one).
      const kind = cleanPersonalKind(input.personalWebhook.kind || 'webhook')
      const prevFirst = endpointsList[0]
      const prevSec = prevFirst ? endpointsSecrets[prevFirst.id] : null
      const rawUrl = String(input.personalWebhook.url || '').trim() || prevSec?.url || ''
      const check = validateNotificationUrl(rawUrl, { kind, allowLoopback, allowPrivate })
      if (!check.ok) throw fail400('invalid_url', check.error)
      const signingSecret =
        input.personalWebhook.signingSecret !== undefined
          ? String(input.personalWebhook.signingSecret || '')
              .trim()
              .slice(0, 300)
          : prevSec?.signingSecret || ''
      const id = prevFirst?.id || newId('pe')
      const entry = { id, kind, label: prevFirst?.label || '', hostHint: check.hostHint, hasSigningSecret: Boolean(signingSecret) }
      if (prevFirst) endpointsList[0] = entry
      else endpointsList.push(entry)
      endpointsSecrets[id] = { url: check.url, ...(signingSecret ? { signingSecret } : {}) }
    }

    const whPub = endpointsList.length ? JSON.stringify({ endpoints: endpointsList }) : null
    const whEnc = endpointsList.length ? encryptSecret(secret, JSON.stringify(endpointsSecrets)) : null

    const at = now().toISOString()
    acct.run(
      `INSERT INTO user_notification_prefs
       (user_id, email, email_enabled, dm_enabled, triggers, handles, personal_webhook_public, personal_webhook_enc, updated_at)
       VALUES (:uid, :email, :emailOn, :dmOn, :triggers, :handles, :whPub, :whEnc, :at)
       ON CONFLICT(user_id) DO UPDATE SET
         email = excluded.email,
         email_enabled = excluded.email_enabled,
         dm_enabled = excluded.dm_enabled,
         triggers = excluded.triggers,
         handles = excluded.handles,
         personal_webhook_public = excluded.personal_webhook_public,
         personal_webhook_enc = excluded.personal_webhook_enc,
         updated_at = excluded.updated_at`,
      {
        uid: userId,
        email,
        emailOn: emailEnabled,
        dmOn: dmEnabled,
        triggers: JSON.stringify(triggers),
        handles: JSON.stringify(handles),
        whPub,
        whEnc,
        at,
      },
    )
    return getUserPrefs(userId)
  }

  // ---- Delivery Execution ---------------------------------------------------

  async function sendToProjectChannel(row, event, people) {
    const cfg = JSON.parse(row.config_public || '{}')
    const sec = decryptRowSecrets(row.secrets_enc)
    const opts = { fetch, timeoutMs, signal: stopper.signal, allowLoopback, allowPrivate }

    if (row.kind === 'slack') {
      const payload = formatSlackPayload(event, people, { pingHandle: event.mentionedHandle || null })
      if (cfg.mode === 'bot') {
        return deliverSlackBotChannel({ botToken: sec.botToken, channelId: cfg.channelId, payload, apiBase: slackApiBase, ...opts })
      }
      return deliverSlackWebhook({ url: sec.url, payload, ...opts })
    }
    if (row.kind === 'discord') {
      const payload = formatDiscordPayload(event, people, { pingHandle: event.mentionedHandle || null })
      if (cfg.mode === 'bot') {
        return deliverDiscordBotChannel({ botToken: sec.botToken, channelId: cfg.channelId, payload, apiBase: discordApiBase, ...opts })
      }
      return deliverDiscordWebhook({ url: sec.url, payload, ...opts })
    }
    if (row.kind === 'telegram') {
      const payload = formatTelegramPayload(event, cfg.chatId, people, { pingHandle: event.mentionedHandle || null })
      return deliverTelegram({ botToken: sec.botToken, payload, apiBase: telegramApiBase, ...opts })
    }
    if (row.kind === 'buzz') {
      const payload = formatBuzzPayload(event, people, { deliveryKind: 'project' })
      return deliverBuzz({ url: sec.url, secret: sec.signingSecret || '', eventType: event.type, payload, ...opts })
    }
    if (row.kind === 'webhook') {
      const payload = formatWebhookPayload(event, { deliveryKind: 'project' })
      return deliverSignedWebhook({ url: sec.url, secret: sec.signingSecret || '', eventType: event.type, payload, ...opts })
    }
    if (row.kind === 'email') {
      const to = cfg.to || []
      if (!to.length) return { ok: true, status: 204, skipped: true }
      const mail = formatEmailPayload(event, { from: cfg.from, to })
      return deliverEmail({
        provider: cfg.provider || 'smtp',
        resendApiKey: sec.apiKey || '',
        resendUrl: resendApiUrl,
        smtp:
          cfg.provider === 'smtp'
            ? { host: cfg.smtpHost, port: cfg.smtpPort, secure: cfg.smtpSecure, user: cfg.smtpUser, pass: sec.smtpPass || '' }
            : null,
        ...mail,
        ...opts,
      })
    }
    return { ok: false, status: 400, error: `Unknown channel kind ${row.kind}` }
  }

  function findProjectEmailTransport(channels) {
    const row = channels.find((c) => c.kind === 'email' && c.enabled)
    if (row) {
      const cfg = JSON.parse(row.config_public || '{}')
      const sec = decryptRowSecrets(row.secrets_enc)
      if (cfg.from) {
        if (cfg.provider === 'smtp' && cfg.smtpHost) {
          return {
            provider: 'smtp',
            from: cfg.from,
            smtp: { host: cfg.smtpHost, port: cfg.smtpPort, secure: cfg.smtpSecure, user: cfg.smtpUser, pass: sec.smtpPass || '' },
          }
        }
        if (cfg.provider === 'resend' && sec.apiKey) {
          return { provider: 'resend', from: cfg.from, resendApiKey: sec.apiKey, resendUrl: resendApiUrl }
        }
      }
    }
    return serverEmailTransport()
  }

  function boardUrlFor(workspaceId, projectId, boardId, commentId) {
    const base = String(publicOrigin || '').replace(/\/+$/, '')
    if (!base) return ''
    const url = new URL(`${base}/w/${encodeURIComponent(workspaceId)}/p/${encodeURIComponent(projectId)}/`)
    if (boardId) url.searchParams.set('board', boardId)
    if (commentId) {
      url.searchParams.set('c', String(commentId))
      url.searchParams.set('filter', 'all')
    }
    return url.toString()
  }

  // ---- Unified Event Hub ----------------------------------------------------

  function notify(rawEvent) {
    if (stopper.signal.aborted || !rawEvent?.workspaceId || !rawEvent?.projectId) return
    try {
      dispatchEvent(rawEvent)
    } catch (error) {
      log(`notifications: dispatch failed (${error?.message || 'error'})`)
    }
  }

  function dispatchEvent(rawEvent) {
    const t = tenant(db, rawEvent.workspaceId)
    const project = t.get('SELECT id, name FROM projects WHERE workspace_id = :ws AND id = :project', { project: rawEvent.projectId })
    if (!project) return

    const event = {
      id: rawEvent.id || randomUUID(),
      at: rawEvent.at || now().toISOString(),
      ...rawEvent,
      projectName: rawEvent.projectName || project.name,
      link: rawEvent.link || boardUrlFor(rawEvent.workspaceId, rawEvent.projectId, rawEvent.boardId, rawEvent.commentId),
    }

    // Load workspace members + notification prefs (tenant-scoped via memberships).
    const memberRows = t.all(
      `SELECT m.user_id, m.role, u.handle, u.display_name,
              p.email AS pref_email, p.email_enabled, p.dm_enabled, p.triggers, p.handles,
              p.personal_webhook_public, p.personal_webhook_enc
       FROM memberships m
       JOIN users u ON u.id = m.user_id
       LEFT JOIN user_notification_prefs p ON p.user_id = m.user_id
       WHERE m.workspace_id = :ws`,
    )

    const people = {}
    const membersById = new Map()
    const membersByHandle = new Map()
    for (const m of memberRows) {
      const handles = m.handles ? JSON.parse(m.handles) : {}
      const triggers = m.triggers ? { ...DEFAULT_TRIGGERS, ...JSON.parse(m.triggers) } : { ...DEFAULT_TRIGGERS }
      const parsedPersonal = parseStoredPersonalEndpoints(m.personal_webhook_public, m.personal_webhook_enc)
      const member = {
        userId: m.user_id,
        role: m.role,
        handle: String(m.handle || '').toLowerCase(),
        displayName: m.display_name || m.handle,
        email: m.pref_email || null,
        emailEnabled: Boolean(m.email_enabled),
        dmEnabled: m.dm_enabled === null || m.dm_enabled === undefined ? true : Boolean(m.dm_enabled),
        triggers,
        handles,
        personalEndpoints: parsedPersonal.list,
        personalEndpointSecrets: parsedPersonal.secretsById,
      }
      membersById.set(member.userId, member)
      if (member.handle) {
        membersByHandle.set(member.handle, member)
        people[member.handle] = { ...handles, ...(member.email ? { email: member.email } : {}) }
      }
    }

    // 1. Project-level AND workspace-global shared channels (two tenant-scoped queries without OR;
    // project channels come first so project bots/email take priority over workspace defaults for DMs).
    const projectChannels = t.all(
      `SELECT * FROM project_notification_channels
       WHERE workspace_id = :ws AND project_id = :project AND enabled = 1
       ORDER BY created_at ASC`,
      { project: event.projectId },
    )
    const workspaceChannels = t.all(
      `SELECT * FROM project_notification_channels
       WHERE workspace_id = :ws AND project_id IS NULL AND enabled = 1
       ORDER BY created_at ASC`,
    )
    const channels = [...projectChannels, ...workspaceChannels]

    const hasHumanMentions =
      !event.authorGuest &&
      Array.isArray(event.mentions) &&
      event.mentions.length > 0 &&
      ['comment.created', 'comment.replied'].includes(event.type)

    for (const row of channels) {
      const eventsList = JSON.parse(row.events || '[]')
      const boards = row.boards ? JSON.parse(row.boards) : null
      if (boards && event.boardId && !boards.includes(event.boardId)) continue

      const directMatch = eventsList.includes(event.type)
      const mentionMatch = !directMatch && hasHumanMentions && eventsList.includes('comment.mentioned')
      if (!directMatch && !mentionMatch) continue

      // Avoid sending empty project email when no project `to` list is set (personal emails run below).
      if (row.kind === 'email') {
        const cfg = JSON.parse(row.config_public || '{}')
        if (!cfg.to?.length) continue
      }

      const channelEvent = mentionMatch ? { ...event, type: 'comment.mentioned', mentionedHandle: event.mentions[0] } : event

      enqueue(`channel:${row.id}`, {
        label: `project channel ${row.kind}/${row.id}`,
        run: () => sendToProjectChannel(row, channelEvent, people),
        onDone: (res) => {
          if (!res.skipped) recordDelivery(event.workspaceId, row.id, res)
        },
      })
    }

    // 2. Personal routing (DMs, personal webhooks/Buzz, personal email)
    // Map userId -> { member, reason, event } (deduplicated per user per event).
    const recipients = new Map()
    const addRecipient = (member, reason, personalEvent = event) => {
      if (!member) return
      if (event.actorUserId && member.userId === event.actorUserId) return
      if (!member.triggers[reason]) return
      if (!recipients.has(member.userId)) recipients.set(member.userId, { member, reason, event: personalEvent })
    }

    // 2a. @mentions (human-authored non-guest comments/replies)
    if (
      !event.authorGuest &&
      Array.isArray(event.mentions) &&
      ['comment.created', 'comment.replied', 'comment.mentioned'].includes(event.type)
    ) {
      for (const handle of event.mentions) {
        const member = membersByHandle.get(String(handle || '').toLowerCase())
        if (member) {
          addRecipient(member, 'mentions', { ...event, type: 'comment.mentioned', mentionedHandle: member.handle })
        }
      }
    }

    // 2b. Thread replies (non-guest replies only: share-link guests never trigger personal DMs/emails)
    if (event.type === 'comment.replied' && !event.authorGuest) {
      const participantIds = new Set([
        ...(event.participantUserIds || []),
        ...(event.commentAuthorUserId ? [event.commentAuthorUserId] : []),
      ])
      for (const uid of participantIds) {
        addRecipient(membersById.get(uid), 'replies', event)
      }
    }

    // 2c. Agent needs approval / needs-human
    if (event.type === 'agent.approval_needed' || (event.type === 'comment.agent_status_changed' && event.agentStatus === 'needs-human')) {
      const targetIds = new Set()
      if (event.agentOwnerUserId) targetIds.add(event.agentOwnerUserId)
      if (event.commentAuthorUserId) targetIds.add(event.commentAuthorUserId)
      if (!targetIds.size) {
        for (const m of membersById.values()) {
          if (m.role === 'owner' || m.role === 'admin') targetIds.add(m.userId)
        }
      }
      for (const uid of targetIds) addRecipient(membersById.get(uid), 'agentNeedsOk', event)
    }

    // 2d. Agent finished (done / branch-ready)
    if (event.type === 'comment.agent_status_changed' && (event.agentStatus === 'done' || event.agentStatus === 'branch-ready')) {
      if (event.commentAuthorUserId) addRecipient(membersById.get(event.commentAuthorUserId), 'agentDone', event)
      if (event.agentOwnerUserId) addRecipient(membersById.get(event.agentOwnerUserId), 'agentDone', event)
    }

    if (!recipients.size) return

    const slackBot = channels.find((c) => c.kind === 'slack' && JSON.parse(c.config_public || '{}').mode === 'bot')
    const discordBot = channels.find((c) => c.kind === 'discord' && JSON.parse(c.config_public || '{}').mode === 'bot')
    const telegramBot = channels.find((c) => c.kind === 'telegram')
    const emailTransport = findProjectEmailTransport(channels)
    const opts = { fetch, timeoutMs, signal: stopper.signal, allowLoopback, allowPrivate }

    for (const { member, event: personalEvent } of recipients.values()) {
      // Personal email
      if (member.emailEnabled && member.email && emailTransport) {
        const mail = formatEmailPayload(personalEvent, { from: emailTransport.from, to: [member.email] })
        enqueue(`user:${member.userId}:email`, {
          label: `personal email to ${member.handle}`,
          run: () => deliverEmail({ ...emailTransport, ...mail, ...opts }),
        })
      }

      if (!member.dmEnabled) continue

      // True Slack Bot DM
      if (slackBot && member.handles.slack) {
        const sec = decryptRowSecrets(slackBot.secrets_enc)
        const payload = formatSlackPayload(personalEvent, people)
        enqueue(`user:${member.userId}:slack`, {
          label: `Slack DM to ${member.handle}`,
          run: () => deliverSlackBotDm({ botToken: sec.botToken, userId: member.handles.slack, payload, apiBase: slackApiBase, ...opts }),
        })
      }

      // True Discord Bot DM
      if (discordBot && member.handles.discord) {
        const sec = decryptRowSecrets(discordBot.secrets_enc)
        const payload = formatDiscordPayload(personalEvent, people)
        enqueue(`user:${member.userId}:discord`, {
          label: `Discord DM to ${member.handle}`,
          run: () =>
            deliverDiscordBotDm({ botToken: sec.botToken, userId: member.handles.discord, payload, apiBase: discordApiBase, ...opts }),
        })
      }

      // Telegram direct DM
      if (telegramBot && member.handles.telegram) {
        const sec = decryptRowSecrets(telegramBot.secrets_enc)
        const payload = formatTelegramPayload(personalEvent, member.handles.telegram, people)
        enqueue(`user:${member.userId}:telegram`, {
          label: `Telegram DM to ${member.handle}`,
          run: () => deliverTelegram({ botToken: sec.botToken, payload, apiBase: telegramApiBase, ...opts }),
        })
      }

      // Personal DM destinations (Buzz DM, Slack webhook, Discord webhook, Signed webhook -- all fire in parallel)
      if (member.personalEndpoints?.length) {
        const recipientInfo = {
          handle: member.handle,
          name: member.displayName,
          ...(member.handles.buzz ? { buzz: member.handles.buzz } : {}),
        }
        for (const ep of member.personalEndpoints) {
          const sec = member.personalEndpointSecrets?.[ep.id]
          if (!sec?.url) continue
          enqueue(`user:${member.userId}:ep:${ep.id}`, {
            label: `personal ${ep.kind} to ${member.handle}`,
            run: () => deliverPersonalEndpoint(ep, sec, personalEvent, people, recipientInfo, opts),
          })
        }
      }
    }
  }

  // ---- Synchronous Test Helpers ---------------------------------------------

  async function testProjectChannel(t, project, channelId) {
    const isWorkspace = !project
    const projectId = isWorkspace ? null : project.id
    const row = getChannelRow(t, projectId, channelId)
    const workspaceRow = isWorkspace ? t.get('SELECT name FROM workspaces WHERE workspace_id = :ws') : null
    const testEvent = {
      id: randomUUID(),
      type: 'notify.test',
      at: now().toISOString(),
      workspaceId: t.workspaceId,
      projectId,
      projectName: isWorkspace ? workspaceRow?.name || 'Workspace' : project.name,
      link: isWorkspace ? String(publicOrigin || '') : boardUrlFor(t.workspaceId, project.id, null, null),
      quote: isWorkspace ? 'Test notification from Shapewall workspace settings.' : 'Test notification from Shapewall project settings.',
    }
    const result = await sendToProjectChannel(row, testEvent, {})
    if (!result.skipped) recordDelivery(t.workspaceId, row.id, result)
    return {
      ok: Boolean(result.ok),
      skipped: Boolean(result.skipped),
      error: result.ok ? null : result.error || 'Delivery failed.',
      channel: publicChannel(getChannelRow(t, projectId, channelId)),
    }
  }

  async function testUserNotifications(userId) {
    const prefs = getUserPrefs(userId)
    const row = acct.get('SELECT personal_webhook_public, personal_webhook_enc FROM user_notification_prefs WHERE user_id = :uid', {
      uid: userId,
    })
    const user = acct.get('SELECT handle, display_name FROM users WHERE id = :uid', { uid: userId })
    const testEvent = {
      id: randomUUID(),
      type: 'notify.test',
      at: now().toISOString(),
      projectName: 'Shapewall',
      link: String(publicOrigin || ''),
      quote: 'Personal test notification from your Shapewall account settings.',
    }
    const opts = { fetch, timeoutMs, signal: stopper.signal, allowLoopback, allowPrivate }
    const results = []

    const { list: personalEndpoints, secretsById } = parseStoredPersonalEndpoints(row?.personal_webhook_public, row?.personal_webhook_enc)
    const recipientInfo = { handle: user?.handle || null, name: user?.display_name || null }
    const KIND_LABELS = { buzz: 'Buzz DM', slack: 'Slack webhook', discord: 'Discord webhook', webhook: 'Signed webhook' }
    for (const ep of personalEndpoints) {
      const sec = secretsById[ep.id]
      if (!sec?.url) continue
      const res = await deliverPersonalEndpoint(ep, sec, testEvent, {}, recipientInfo, opts)
      const label = ep.label || KIND_LABELS[ep.kind] || ep.kind
      results.push({ target: label, ok: res.ok, error: res.ok ? null : res.error })
    }

    const emailTo = prefs.email || null
    const serverMail = serverEmailTransport()
    if (prefs.emailEnabled && emailTo && serverMail) {
      const mail = formatEmailPayload(testEvent, { from: serverMail.from, to: [emailTo] })
      const res = await deliverEmail({ ...serverMail, ...mail, ...opts })
      results.push({ target: `Email (${emailTo})`, ok: res.ok, error: res.ok ? null : res.error })
    }

    if (!results.length) {
      return {
        ok: false,
        error: 'Add a personal webhook / Buzz endpoint (or enable email with a configured mail server) to send a direct test.',
        results: [],
      }
    }
    return {
      ok: results.every((r) => r.ok),
      error: results.every((r) => r.ok) ? null : results.find((r) => !r.ok)?.error || 'Some destinations failed.',
      results,
    }
  }

  return {
    listChannels,
    listWorkspaceChannels,
    createChannel,
    updateChannel,
    deleteChannel,
    getUserPrefs,
    saveUserPrefs,
    notify,
    testProjectChannel,
    testWorkspaceChannel: (t, channelId) => testProjectChannel(t, null, channelId),
    testUserNotifications,
    async flush() {
      if (!busy()) return
      await new Promise((resolve) => idleWaiters.push(resolve))
    },
    stop() {
      stopper.abort()
      for (const q of queues.values()) q.items.length = 0
      settleIdle()
    },
  }
}
