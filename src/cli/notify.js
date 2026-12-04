// Notifications: `shapewall notify`, and sending comment events while a command runs.

import fs from 'node:fs'
import { getBoard, loadConfig } from '../config.js'
import { MENTION_HANDLE_RE } from '../mentions.js'

// --mention NAME (with or without the @): a handle, or an error.
export function mentionFlag(value) {
  if (value === undefined) return null
  const handle = String(value).replace(/^@/, '').toLowerCase()
  if (!MENTION_HANDLE_RE.test(handle)) throw new Error('--mention needs a name like robin or agent')
  return handle
}

// Starts sending comment events to the configured channels; null when there
// are none. `serve: true` makes this the notifier for every process while it
// runs; otherwise only this process's own changes that no running server
// sends (src/notify/run.js). Log lines go to `log` (stderr for commands
// whose stdout is data).
export async function startNotifier(config, log, options = {}) {
  if (!config.notifications?.channels.length) return null
  const { startNotifications } = await import('../notify/run.js')
  return startNotifications(config, { log, ...options })
}

// Runs `work` with notifications on, then waits (up to 15 s) for its
// messages to go out before the command exits.
export async function withNotifications(config, log, work) {
  const notifier = await startNotifier(config, log)
  try {
    return await work()
  } finally {
    if (notifier) {
      if (!(await notifier.flush(15000))) log('notify: some messages were not sent before exit')
      notifier.stop()
    }
  }
}

function readEnvSecret(envName, flagLabel) {
  if (!envName) return ''
  const key = String(envName).trim()
  if (!/^[A-Z0-9_]+$/i.test(key))
    throw new Error(`${flagLabel} takes an environment variable name (e.g. SLACK_WEBHOOK_URL), not a secret value.`)
  const val = process.env[key]
  if (!val || !String(val).trim()) throw new Error(`Environment variable ${key} is not set (required by ${flagLabel}).`)
  return String(val).trim()
}

async function notifyRemote(positional, flags, out) {
  const { createRemote, remoteSettings } = await import('../remote/remote.js')
  const remote = createRemote(remoteSettings(flags))
  const action = positional[0] || 'list'

  if (action === 'list') {
    const data = await remote.listNotifications()
    if (flags.json) {
      out(JSON.stringify(data, null, 2))
      return 0
    }
    const projectChannels = data.channels || []
    const wsChannels = data.workspaceChannels || []
    if (!projectChannels.length && !wsChannels.length) {
      out('No hosted notification channels configured for this project or workspace.')
      return 0
    }
    const printChannel = (ch, prefix = '') => {
      const status = ch.enabled ? (ch.lastStatus ? `last: ${ch.lastStatus}` : 'enabled') : 'paused'
      const dm = ch.config?.supportsDm ? ' · DMs on' : ''
      out(`${prefix}${ch.id}  ${ch.name} (${ch.kind}${dm})  [${status}]`)
      if (ch.events?.length) out(`${prefix}  events: ${ch.events.join(', ')}`)
    }
    if (wsChannels.length) {
      out('Workspace-global channels (inherited across all projects):')
      for (const ch of wsChannels) printChannel(ch, '  ')
    }
    if (projectChannels.length) {
      out('Project channels:')
      for (const ch of projectChannels) printChannel(ch, '  ')
    }
    return 0
  }

  if (action === 'add') {
    const kind = String(positional[1] || '').toLowerCase()
    if (!['slack', 'discord', 'buzz', 'telegram', 'email', 'webhook'].includes(kind)) {
      throw new Error('usage: shapewall notify add <slack|discord|buzz|telegram|email|webhook> --name NAME --remote URL ...')
    }
    const name = typeof flags.name === 'string' ? flags.name.trim() : ''
    if (!name) throw new Error('Pass --name (e.g. --name "#design-wall").')
    const events =
      typeof flags.events === 'string' && flags.events.trim()
        ? flags.events
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean)
        : undefined
    const payload = {
      kind,
      name,
      ...(events ? { events } : {}),
      ...(typeof flags.board === 'string' && flags.board.trim() ? { boards: [flags.board.trim()] } : {}),
      config: {},
      secrets: {},
    }

    if (kind === 'slack' || kind === 'discord') {
      const mode = flags.mode === 'bot' ? 'bot' : 'webhook'
      payload.config.mode = mode
      if (mode === 'bot') {
        if (!flags['channel-id']) throw new Error(`Pass --channel-id for ${kind} bot mode.`)
        payload.config.channelId = String(flags['channel-id']).trim()
        payload.secrets.botToken = readEnvSecret(flags['token-env'], '--token-env')
        if (!payload.secrets.botToken) throw new Error('Pass --token-env ENV_VAR pointing to your bot token.')
      } else {
        payload.secrets.url = readEnvSecret(flags['url-env'], '--url-env')
        if (!payload.secrets.url) throw new Error('Pass --url-env ENV_VAR pointing to your webhook URL.')
      }
    } else if (kind === 'telegram') {
      if (!flags['chat-id']) throw new Error('Pass --chat-id for Telegram.')
      payload.config.chatId = String(flags['chat-id']).trim()
      payload.secrets.botToken = readEnvSecret(flags['token-env'], '--token-env')
      if (!payload.secrets.botToken) throw new Error('Pass --token-env ENV_VAR pointing to your Telegram bot token.')
    } else if (kind === 'buzz' || kind === 'webhook') {
      payload.secrets.url = readEnvSecret(flags['url-env'], '--url-env')
      if (!payload.secrets.url) throw new Error('Pass --url-env ENV_VAR pointing to your HTTPS endpoint URL.')
      if (flags['secret-env']) payload.secrets.signingSecret = readEnvSecret(flags['secret-env'], '--secret-env')
    } else if (kind === 'email') {
      const provider = flags['email-provider'] === 'resend' ? 'resend' : 'smtp'
      payload.config.provider = provider
      if (!flags.from) throw new Error('Pass --from EMAIL for email channels.')
      payload.config.from = String(flags.from).trim()
      if (typeof flags.to === 'string' && flags.to.trim()) payload.config.to = flags.to.trim()
      if (provider === 'smtp') {
        if (!flags['smtp-host']) throw new Error('Pass --smtp-host for BYO SMTP.')
        payload.config.smtpHost = String(flags['smtp-host']).trim()
        payload.config.smtpPort = Number(flags['smtp-port'] || (flags['smtp-secure'] ? 465 : 587))
        payload.config.smtpSecure = Boolean(flags['smtp-secure'])
        if (typeof flags['smtp-user'] === 'string') payload.config.smtpUser = flags['smtp-user'].trim()
        if (flags['smtp-pass-env']) payload.secrets.smtpPass = readEnvSecret(flags['smtp-pass-env'], '--smtp-pass-env')
      } else {
        payload.secrets.apiKey = readEnvSecret(flags['resend-key-env'], '--resend-key-env')
        if (!payload.secrets.apiKey) throw new Error('Pass --resend-key-env ENV_VAR pointing to your Resend API key.')
      }
    }

    const res = await remote.createNotification(payload)
    if (flags.json) {
      out(JSON.stringify(res, null, 2))
      return 0
    }
    out(
      `Added ${res.channel.kind} channel "${res.channel.name}" (${res.channel.id}). Run: shapewall notify test ${res.channel.id} --remote ...`,
    )
    return 0
  }

  if (action === 'remove') {
    const id = positional[1]
    if (!id) throw new Error('usage: shapewall notify remove CHANNEL_ID --remote URL')
    const res = await remote.deleteNotification(id)
    if (flags.json) out(JSON.stringify(res, null, 2))
    else out(`Removed notification channel ${id}.`)
    return 0
  }

  if (action === 'test') {
    const id = positional[1]
    if (!id) throw new Error('usage: shapewall notify test CHANNEL_ID --remote URL')
    const res = await remote.testNotification(id)
    if (flags.json) {
      out(JSON.stringify(res, null, 2))
      return res.ok ? 0 : 1
    }
    if (res.ok) {
      out(`Test notification sent to ${res.channel?.name || id}.`)
      return 0
    }
    out(`Could not send test to ${res.channel?.name || id}: ${res.error || 'Delivery failed'}`)
    return 1
  }

  throw new Error(`unknown notify action "${action}" (list, add, remove, test)`)
}

export async function notify(positional, flags, out) {
  if (flags.remote !== undefined || Boolean(process.env.SHAPEWALL_REMOTE)) {
    return notifyRemote(positional, flags, out)
  }
  const config = loadConfig(flags.config)
  const { createNotifier, describeChannels, testEvent } = await import('../notify/index.js')
  const action = positional[0] || 'list'
  const people = Object.keys(config.notifications.people)
  if (action === 'list') {
    const list = describeChannels(config)
    if (flags.json) {
      out(JSON.stringify({ channels: list, people }, null, 2))
      return 0
    }
    if (!list.length) {
      out(
        'No notification channels. Add notifications.channels to the config, or set SHAPEWALL_SLACK_WEBHOOK_URL (https://shapewall.com/docs/notifications).',
      )
      return 0
    }
    for (const item of list) {
      const email =
        item.type === 'email'
          ? `, ${item.mode === 'off' ? 'off' : `via ${item.mode}`}, ${item.to} fixed recipient${item.to === 1 ? '' : 's'}`
          : ''
      const boards = item.boards ? `  boards: ${item.boards.join(', ')}` : ''
      out(`${item.id}  ${item.type}${item.fromEnv ? ' (from the environment)' : ''}${email}`)
      out(`  events: ${item.events.map((name) => name.replace(/^comment\./, '')).join(', ')}${boards}`)
      out(`  ${item.ready ? 'ready' : `not ready: set ${item.missing.join(' and ')}`}`)
      for (const warning of item.warnings || []) out(`  warning: ${warning}`)
    }
    if (people.length) out(`People mapped for mentions: ${people.map((handle) => `@${handle}`).join(', ')}`)
    return 0
  }
  if (action === 'add') {
    const { CHANNEL_TYPES, DEFAULT_ENV, ENV_NAME_RE } = await import('../notify/config.js')
    const kind = String(positional[1] || '').toLowerCase()
    if (!CHANNEL_TYPES.includes(kind)) {
      throw new Error(`usage: shapewall notify add <${CHANNEL_TYPES.join('|')}> [--name ID] [--url-env VAR] ...`)
    }
    const configPath = config.file
    if (!configPath || !fs.existsSync(configPath)) {
      throw new Error('No shapewall.config.json found. Run "shapewall init" first, or pass --remote URL for a hosted project.')
    }
    const raw = JSON.parse(fs.readFileSync(configPath, 'utf8'))
    raw.notifications ||= {}
    raw.notifications.channels ||= []
    const slug = (typeof flags.name === 'string' && flags.name.trim() ? flags.name.trim() : kind)
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 64)
    if (!slug) throw new Error('Pass a valid --name (letters, digits, dashes).')
    if (raw.notifications.channels.some((c) => c.id === slug)) {
      throw new Error(`Channel "${slug}" already exists in ${configPath}. Pick another --name or remove it first.`)
    }
    const envVar = (val, fallback, label) => {
      const name = typeof val === 'string' && val.trim() ? val.trim() : fallback
      if (name && !ENV_NAME_RE.test(name))
        throw new Error(`${label} must be an environment variable name (e.g. SHAPEWALL_SLACK_WEBHOOK_URL).`)
      return name
    }
    const entry = { id: slug, type: kind }
    const defaults = DEFAULT_ENV[kind] || {}
    if (kind === 'slack' || kind === 'discord' || kind === 'webhook') {
      entry.urlEnv = envVar(flags['url-env'], defaults.urlEnv, '--url-env')
      if (kind === 'webhook' && (flags['secret-env'] || defaults.secretEnv)) {
        entry.secretEnv = envVar(flags['secret-env'], defaults.secretEnv, '--secret-env')
      }
    } else if (kind === 'telegram') {
      entry.tokenEnv = envVar(flags['token-env'], defaults.tokenEnv, '--token-env')
      entry.chatIdEnv = envVar(flags['chat-id-env'], defaults.chatIdEnv, '--chat-id-env')
    } else if (kind === 'email') {
      entry.apiKeyEnv = envVar(flags['resend-key-env'], defaults.apiKeyEnv, '--resend-key-env')
      if (typeof flags.from === 'string' && flags.from.trim()) entry.from = flags.from.trim()
      if (typeof flags.to === 'string' && flags.to.trim()) {
        entry.to = flags.to
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
      }
    }
    if (typeof flags.events === 'string' && flags.events.trim()) {
      entry.events = flags.events
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
    }
    if (typeof flags.board === 'string' && flags.board.trim()) entry.boards = [flags.board.trim()]
    raw.notifications.channels.push(entry)
    fs.writeFileSync(configPath, `${JSON.stringify(raw, null, 2)}\n`)
    // Validate the updated file immediately; roll back if invalid.
    try {
      loadConfig(configPath)
    } catch (err) {
      raw.notifications.channels.pop()
      fs.writeFileSync(configPath, `${JSON.stringify(raw, null, 2)}\n`)
      throw err
    }
    if (flags.json) {
      out(JSON.stringify({ ok: true, channel: entry, configPath }, null, 2))
      return 0
    }
    out(`Added local ${kind} channel "${slug}" to ${configPath}. Set its env var(s) and run: shapewall notify test ${slug}`)
    return 0
  }
  if (action === 'remove') {
    const id = positional[1]
    if (!id) throw new Error('usage: shapewall notify remove CHANNEL')
    const configPath = config.file
    if (!configPath || !fs.existsSync(configPath)) throw new Error('No shapewall.config.json found.')
    const raw = JSON.parse(fs.readFileSync(configPath, 'utf8'))
    const list = Array.isArray(raw.notifications?.channels) ? raw.notifications.channels : []
    const idx = list.findIndex((c) => c.id === id)
    if (idx < 0) throw new Error(`No local channel "${id}" in ${configPath}.`)
    list.splice(idx, 1)
    fs.writeFileSync(configPath, `${JSON.stringify(raw, null, 2)}\n`)
    if (flags.json) out(JSON.stringify({ ok: true, id, configPath }, null, 2))
    else out(`Removed local channel "${id}" from ${configPath}.`)
    return 0
  }
  if (action === 'test') {
    const channel = config.notifications.channels.find((item) => item.id === positional[1])
    if (!channel) {
      const have = config.notifications.channels.map((item) => item.id)
      throw new Error(`usage: shapewall notify test CHANNEL (${have.length ? `have: ${have.join(', ')}` : 'no channels configured'})`)
    }
    const to = typeof flags.to === 'string' ? [flags.to] : undefined
    if (channel.type === 'email' && !to && !channel.to.length) throw new Error('this email channel has no "to" addresses; pass --to EMAIL')
    const notifier = createNotifier(config)
    const result = await notifier.deliver(channel, testEvent(config, getBoard(config, flags.board).id), { to })
    notifier.stop()
    if (result.ok) {
      out(result.file ? `Wrote a test message to ${result.file}` : `Sent a test message to ${channel.id} (HTTP ${result.status})`)
      return 0
    }
    const attempts = result.attempts > 1 ? ` (after ${result.attempts} attempts)` : ''
    out(`Could not send to ${channel.id}: ${result.error}${attempts}`)
    return 1
  }
  throw new Error(`unknown notify action "${action}" (list, add, remove, test)`)
}
