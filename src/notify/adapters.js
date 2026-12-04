// Shared notification formatters, SSRF URL guards, and delivery adapters for
// Slack (webhook + bot channel + bot DM), Discord (webhook + bot channel + bot DM),
// Buzz (channel + DM), Telegram (channel + DM), Email (Resend + BYO SMTP),
// and HMAC-signed generic webhooks.

import { randomUUID } from 'node:crypto'
import { splitMentions } from '../mentions.js'
import { signPayload, RESEND_URL, TELEGRAM_API_URL, telegramDetail } from './index.js'
import { publicLink } from './messages.js'
import { sendSmtpMail } from './smtp.js'

export const SLACK_API_URL = 'https://slack.com/api'
export const DISCORD_API_URL = 'https://discord.com/api/v10'

const USER_AGENT = 'Shapewall-Notifications'
const QUOTE_MAX = 500
const DEFAULT_TIMEOUT_MS = 10_000

const SLACK_WEBHOOK_HOSTS = new Set(['hooks.slack.com', 'hooks.slack-gov.com'])
const DISCORD_WEBHOOK_HOSTS = new Set(['discord.com', 'discordapp.com', 'ptb.discord.com', 'canary.discord.com'])
const METADATA_HOSTS = new Set(['metadata.google.internal', 'metadata.goog', 'metadata'])

export const HOSTED_EVENTS = [
  'comment.created',
  'comment.replied',
  'comment.mentioned',
  'comment.resolved',
  'comment.reopened',
  'comment.agent_status_changed',
  'agent.approval_needed',
  'push.committed',
]

export const DEFAULT_HOSTED_EVENTS = {
  slack: ['comment.created', 'comment.replied', 'comment.resolved', 'comment.agent_status_changed', 'agent.approval_needed'],
  discord: ['comment.created', 'comment.replied', 'comment.resolved', 'comment.agent_status_changed', 'agent.approval_needed'],
  buzz: ['comment.created', 'comment.replied', 'comment.resolved', 'comment.agent_status_changed', 'agent.approval_needed'],
  telegram: ['comment.created', 'comment.replied', 'comment.resolved', 'comment.agent_status_changed', 'agent.approval_needed'],
  webhook: [...HOSTED_EVENTS],
  email: ['comment.mentioned', 'agent.approval_needed'],
}

export const SLACK_USER_RE = /^[UW][A-Z0-9]{2,20}$/
export const SLACK_CHANNEL_RE = /^[CGD][A-Z0-9]{2,20}$/
export const DISCORD_ID_RE = /^[0-9]{5,25}$/
export const TELEGRAM_CHAT_RE = /^(-?[0-9]{1,20}|@[A-Za-z][A-Za-z0-9_]{4,31})$/
export const TELEGRAM_USER_RE = /^[0-9]{1,20}$/
export const TELEGRAM_TOKEN_RE = /^[0-9]{1,20}:[A-Za-z0-9_-]{20,100}$/
export const BUZZ_HANDLE_RE = /^[a-zA-Z0-9._-]{1,64}$/

function isLoopbackHost(host) {
  const clean = String(host || '')
    .toLowerCase()
    .replace(/^\[|\]$/g, '')
  return clean === 'localhost' || clean === '::1' || /^127\.\d+\.\d+\.\d+$/.test(clean)
}

function isMetadataOrUnspecified(host) {
  const clean = String(host || '')
    .toLowerCase()
    .replace(/^\[|\]$/g, '')
  if (!clean || METADATA_HOSTS.has(clean)) return true
  if (clean === '0.0.0.0' || clean === '::' || clean.startsWith('0.')) return true
  if (clean.startsWith('169.254.') || clean.startsWith('fe80:') || clean === 'fd00:ec2::254') return true
  if (clean.includes('169.254.169.254')) return true
  return false
}

// Validate a user-entered webhook / endpoint URL against SSRF and host rules.
// Returns { ok, url, hostHint } or { ok: false, error }.
export function validateNotificationUrl(raw, { kind = 'webhook', allowLoopback = false } = {}) {
  const value = typeof raw === 'string' ? raw.trim() : ''
  if (!value || value.length > 2000) return { ok: false, error: 'Enter a valid https:// URL.' }
  let parsed
  try {
    parsed = new URL(value)
  } catch {
    return { ok: false, error: 'Enter a valid https:// URL.' }
  }
  if (parsed.username || parsed.password) return { ok: false, error: 'URLs with embedded username or password are not allowed.' }
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '')
  if (isMetadataOrUnspecified(host)) return { ok: false, error: 'That host address is not allowed.' }
  const loopback = isLoopbackHost(host)
  if (loopback && !allowLoopback) return { ok: false, error: 'Loopback addresses are not allowed.' }
  if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && loopback && allowLoopback)) {
    return { ok: false, error: 'URL must start with https://.' }
  }
  if (kind === 'slack' && !loopback && !SLACK_WEBHOOK_HOSTS.has(host)) {
    return { ok: false, error: 'Slack webhook URLs must point to hooks.slack.com.' }
  }
  if (kind === 'discord' && !loopback && !DISCORD_WEBHOOK_HOSTS.has(host)) {
    return { ok: false, error: 'Discord webhook URLs must point to discord.com.' }
  }
  return { ok: true, url: parsed.toString(), hostHint: parsed.host }
}

const clip = (value, max = QUOTE_MAX) => {
  const s = String(value || '').trim()
  return s.length > max ? `${s.slice(0, max - 3).trimEnd()}...` : s
}

const htmlEscape = (value) =>
  String(value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char])
const slackEscape = (value) => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const discordEscape = (value) => String(value).replace(/([\\*_~`|<>[\]])/g, '\\$1')
const telegramEscape = (value) => htmlEscape(value).replace(/@/g, '@\u200b')

// Build normalized { title, quote, link } from a hosted notification event.
export function summarizeHostedEvent(event) {
  const project = clip(event.projectName || event.projectId || 'Project', 60)
  const board = clip(event.boardTitle || event.boardId || 'board', 60)
  const page = clip(event.pageTitle || event.pageId || 'a page', 80)
  const where = event.pageId ? `${page}${event.viewport ? ` (${event.viewport})` : ''}` : board
  const who = clip(event.actorName || 'Someone', 60)
  const num = event.commentId ? `#${event.commentId}` : ''
  let title
  let quote = clip(event.quote || '')

  switch (event.type) {
    case 'comment.created':
      title = `${who} commented on ${where} (${project})`
      break
    case 'comment.replied':
      title = `${who} replied on ${num} (${where}, ${project})`
      break
    case 'comment.mentioned':
      title = `@${event.mentionedHandle || 'you'}, ${who} mentioned you on ${num} (${where}, ${project})`
      break
    case 'comment.resolved':
      title = `${who} resolved ${num} on ${where} (${project})`
      break
    case 'comment.reopened':
      title = `${who} reopened ${num} on ${where} (${project})`
      break
    case 'comment.agent_status_changed': {
      const agent = clip(event.agentName || 'Agent', 60)
      if (event.agentStatus === 'needs-human') title = `${agent} needs a person on ${num} (${where}, ${project})`
      else if (event.agentStatus === 'done') title = `${agent} finished ${num} on ${where} (${project})`
      else if (event.agentStatus === 'branch-ready') title = `${agent} has a fix ready on ${num} (${where}, ${project})`
      else title = `${agent} updated ${num} (${where}, ${project}): ${event.agentStatus || 'cleared'}`
      break
    }
    case 'agent.approval_needed': {
      const agent = clip(event.agentName || 'Agent', 60)
      title = `${agent} needs your approval${num ? ` on ${num}` : ''} (${project})`
      if (!quote && event.command) quote = clip(event.command, 280)
      break
    }
    case 'push.committed':
      title = `New capture pushed to ${board} (${project})`
      break
    case 'notify.test':
      title = `Shapewall test notification (${project})`
      quote = event.quote || 'Notifications are connected and working.'
      break
    default:
      title = `Board update on ${project}`
  }

  return {
    title,
    quote,
    link: event.link || '',
    project: { id: event.projectId || null, name: event.projectName || null },
    board: { id: event.boardId || null, title: event.boardTitle || null },
    page,
  }
}

function slackText(value, people) {
  return splitMentions(value)
    .map((part) => (part.handle && people[part.handle]?.slack ? `<@${people[part.handle].slack}>` : slackEscape(part.text)))
    .join('')
}

export function formatSlackPayload(event, people = {}, { pingHandle = null } = {}) {
  const s = summarizeHostedEvent(event)
  const pingId = pingHandle && people[pingHandle]?.slack
  const ping = pingId ? `<@${pingId}> ` : ''
  const quote = s.quote ? `\n${slackText(s.quote, people).replace(/^/gm, '>')}` : ''
  const link = s.link ? `\n<${s.link}|Open on the board>` : ''
  return { text: `${ping}*${slackEscape(s.title)}*${quote}${link}`, unfurl_links: false, unfurl_media: false }
}

export function formatDiscordPayload(event, people = {}, { pingHandle = null } = {}) {
  const s = summarizeHostedEvent(event)
  const users = new Set()
  const textOf = (value) =>
    splitMentions(value)
      .map((part) => {
        const id = part.handle && people[part.handle]?.discord
        if (!id) return discordEscape(part.text).replace(/@/g, '@\u200b')
        users.add(id)
        return `<@${id}>`
      })
      .join('')
  let ping = ''
  if (pingHandle && people[pingHandle]?.discord) {
    users.add(people[pingHandle].discord)
    ping = `<@${people[pingHandle].discord}> `
  }
  const quote = s.quote ? `\n${textOf(s.quote).replace(/^/gm, '> ')}` : ''
  const link = s.link ? `\n[Open on the board](${s.link})` : ''
  const content = `${ping}**${discordEscape(s.title).replace(/@/g, '@\u200b')}**${quote}${link}`
  return { content: content.slice(0, 2000), allowed_mentions: { parse: [], users: [...users].slice(0, 100) } }
}

export function formatTelegramPayload(event, chatId, people = {}, { pingHandle = null } = {}) {
  const s = summarizeHostedEvent(event)
  const mention = (id, label) => `<a href="tg://user?id=${id}">${htmlEscape(label)}</a>`
  const textOf = (value) =>
    splitMentions(value)
      .map((part) => {
        const id = part.handle && people[part.handle]?.telegram
        return id ? mention(id, part.text) : telegramEscape(part.text)
      })
      .join('')
  const pingId = pingHandle && people[pingHandle]?.telegram
  const ping = pingId ? `${mention(pingId, `@${pingHandle}`)} ` : ''
  const title = telegramEscape(clip(s.title, 1000))
  const quote = s.quote ? `\n<blockquote>${textOf(s.quote)}</blockquote>` : ''
  const link = s.link
    ? publicLink(s.link)
      ? `\n<a href="${htmlEscape(s.link)}">Open on the board</a>`
      : `\nOpen on the board: ${htmlEscape(s.link)}`
    : ''
  return { chat_id: chatId, text: `${ping}<b>${title}</b>${quote}${link}`, parse_mode: 'HTML', link_preview_options: { is_disabled: true } }
}

export function formatEmailPayload(event, { from, to }) {
  const s = summarizeHostedEvent(event)
  const subject = `[Shapewall] ${s.title}`.replace(/[\r\n]+/g, ' ').slice(0, 200)
  const text = `${s.title}\n\n${s.quote ? `${s.quote}\n\n` : ''}${s.link ? `Open on the board: ${s.link}\n` : ''}`
  const html = [
    `<p><strong>${htmlEscape(s.title)}</strong></p>`,
    s.quote
      ? `<blockquote style="margin:0 0 16px;padding-left:12px;border-left:3px solid #ccc">${htmlEscape(s.quote).replace(/\n/g, '<br>')}</blockquote>`
      : '',
    s.link ? `<p><a href="${htmlEscape(s.link)}">Open on the board</a></p>` : '',
  ].join('')
  return { from, to: Array.isArray(to) ? to : [to], subject, text, html }
}

export function formatWebhookPayload(event, { deliveryKind = 'project', recipient = null } = {}) {
  const s = summarizeHostedEvent(event)
  return {
    version: 1,
    id: event.id || randomUUID(),
    type: event.type,
    at: event.at || new Date().toISOString(),
    delivery: deliveryKind,
    title: s.title,
    quote: s.quote || null,
    link: s.link || null,
    project: s.project,
    board: s.board,
    page: event.pageId ? { id: event.pageId, title: s.page, viewport: event.viewport || null } : null,
    commentId: event.commentId || null,
    actor: event.actorName ? { name: event.actorName, handle: event.actorHandle || null } : null,
    agent: event.agentName ? { name: event.agentName, status: event.agentStatus || null } : null,
    mentions: Array.isArray(event.mentions) ? event.mentions : [],
    ...(recipient ? { recipient } : {}),
  }
}

export function formatBuzzPayload(event, people = {}, { deliveryKind = 'project', recipient = null } = {}) {
  const base = formatWebhookPayload(event, { deliveryKind, recipient })
  const mentionTags = (base.mentions || []).map((handle) => people[handle]?.buzz || handle)
  const lines = [base.title]
  if (base.quote) lines.push(`> ${base.quote}`)
  if (base.link) lines.push(base.link)
  return {
    ...base,
    text: lines.join('\n'),
    buzzMentions: mentionTags,
  }
}

// Safe error message (never includes URLs, tokens, or credentials).
function safeFetchError(error) {
  if (error?.name === 'TimeoutError' || error?.name === 'AbortError') return 'request timed out'
  const code = error?.cause?.code || error?.code
  return code ? `network error (${code})` : 'network error'
}

async function postJson(url, body, { headers = {}, fetch = globalThis.fetch, timeoutMs = DEFAULT_TIMEOUT_MS, signal = null } = {}) {
  const combined = signal ? AbortSignal.any([AbortSignal.timeout(timeoutMs), signal]) : AbortSignal.timeout(timeoutMs)
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'User-Agent': USER_AGENT, ...headers },
      body: typeof body === 'string' ? body : JSON.stringify(body),
      signal: combined,
      redirect: 'error',
    })
    const text = await response.text().catch(() => '')
    let json = null
    try {
      json = text ? JSON.parse(text) : null
    } catch {
      json = null
    }
    return { ok: response.ok, status: response.status, json }
  } catch (error) {
    return { ok: false, status: 0, error: safeFetchError(error) }
  }
}

export async function deliverSlackWebhook({ url, payload, fetch, timeoutMs, signal }) {
  const res = await postJson(url, payload, { fetch, timeoutMs, signal })
  if (res.ok) return { ok: true, status: res.status }
  return { ok: false, status: res.status, error: res.error || `Slack answered HTTP ${res.status}` }
}

export async function deliverSlackBotChannel({ botToken, channelId, payload, apiBase = SLACK_API_URL, fetch, timeoutMs, signal }) {
  const base = apiBase.replace(/\/+$/, '')
  const res = await postJson(
    `${base}/chat.postMessage`,
    { channel: channelId, text: payload.text, unfurl_links: false, unfurl_media: false },
    { headers: { Authorization: `Bearer ${botToken}` }, fetch, timeoutMs, signal },
  )
  if (res.ok && res.json?.ok !== false) return { ok: true, status: res.status }
  const code = typeof res.json?.error === 'string' ? res.json.error.slice(0, 80) : ''
  return { ok: false, status: res.status, error: res.error || (code ? `Slack API: ${code}` : `Slack answered HTTP ${res.status}`) }
}

export async function deliverSlackBotDm({ botToken, userId, payload, apiBase = SLACK_API_URL, fetch, timeoutMs, signal }) {
  const base = apiBase.replace(/\/+$/, '')
  const open = await postJson(
    `${base}/conversations.open`,
    { users: userId },
    { headers: { Authorization: `Bearer ${botToken}` }, fetch, timeoutMs, signal },
  )
  if (!open.ok || open.json?.ok === false || !open.json?.channel?.id) {
    const code = typeof open.json?.error === 'string' ? open.json.error.slice(0, 80) : ''
    return {
      ok: false,
      status: open.status,
      error: open.error || (code ? `Slack DM open failed: ${code}` : `Slack DM open HTTP ${open.status}`),
    }
  }
  return deliverSlackBotChannel({ botToken, channelId: open.json.channel.id, payload, apiBase, fetch, timeoutMs, signal })
}

export async function deliverDiscordWebhook({ url, payload, fetch, timeoutMs, signal }) {
  const res = await postJson(url, payload, { fetch, timeoutMs, signal })
  if (res.ok) return { ok: true, status: res.status }
  return { ok: false, status: res.status, error: res.error || `Discord answered HTTP ${res.status}` }
}

export async function deliverDiscordBotChannel({ botToken, channelId, payload, apiBase = DISCORD_API_URL, fetch, timeoutMs, signal }) {
  const base = apiBase.replace(/\/+$/, '')
  const res = await postJson(`${base}/channels/${encodeURIComponent(channelId)}/messages`, payload, {
    headers: { Authorization: `Bot ${botToken}` },
    fetch,
    timeoutMs,
    signal,
  })
  if (res.ok) return { ok: true, status: res.status }
  return { ok: false, status: res.status, error: res.error || `Discord answered HTTP ${res.status}` }
}

export async function deliverDiscordBotDm({ botToken, userId, payload, apiBase = DISCORD_API_URL, fetch, timeoutMs, signal }) {
  const base = apiBase.replace(/\/+$/, '')
  const dm = await postJson(
    `${base}/users/@me/channels`,
    { recipient_id: userId },
    { headers: { Authorization: `Bot ${botToken}` }, fetch, timeoutMs, signal },
  )
  if (!dm.ok || !dm.json?.id) {
    return { ok: false, status: dm.status, error: dm.error || `Discord DM open HTTP ${dm.status}` }
  }
  return deliverDiscordBotChannel({ botToken, channelId: dm.json.id, payload, apiBase, fetch, timeoutMs, signal })
}

export async function deliverTelegram({ botToken, payload, apiBase = TELEGRAM_API_URL, fetch, timeoutMs, signal }) {
  const base = apiBase.replace(/\/+$/, '')
  const res = await postJson(`${base}/bot${botToken}/sendMessage`, payload, { fetch, timeoutMs, signal })
  if (res.ok && res.json?.ok !== false) return { ok: true, status: res.status }
  const detail = telegramDetail(res.json, botToken)
  return { ok: false, status: res.status, error: res.error || (detail ? `Telegram: ${detail}` : `Telegram answered HTTP ${res.status}`) }
}

export async function deliverSignedWebhook({ url, secret = '', eventType, deliveryId = randomUUID(), payload, fetch, timeoutMs, signal }) {
  const body = JSON.stringify(payload)
  const timestamp = String(Math.floor(Date.now() / 1000))
  const headers = {
    'X-Shapewall-Event': String(eventType || payload.type || 'notification'),
    'X-Shapewall-Delivery': deliveryId,
    'X-Shapewall-Timestamp': timestamp,
  }
  if (secret) headers['X-Shapewall-Signature-256'] = signPayload(secret, timestamp, body)
  const res = await postJson(url, body, { headers, fetch, timeoutMs, signal })
  if (res.ok) return { ok: true, status: res.status }
  return { ok: false, status: res.status, error: res.error || `Webhook answered HTTP ${res.status}` }
}

export async function deliverBuzz({ url, secret = '', eventType, deliveryId = randomUUID(), payload, fetch, timeoutMs, signal }) {
  const body = JSON.stringify(payload)
  const timestamp = String(Math.floor(Date.now() / 1000))
  const headers = {
    'X-Shapewall-Event': String(eventType || payload.type || 'notification'),
    'X-Shapewall-Delivery': deliveryId,
    'X-Shapewall-Timestamp': timestamp,
  }
  if (secret) {
    headers.Authorization = `Bearer ${secret}`
    headers['X-Shapewall-Signature-256'] = signPayload(secret, timestamp, body)
  }
  const res = await postJson(url, body, { headers, fetch, timeoutMs, signal })
  if (res.ok) return { ok: true, status: res.status }
  return { ok: false, status: res.status, error: res.error || `Buzz answered HTTP ${res.status}` }
}

export async function deliverEmail({
  provider = 'resend',
  resendApiKey = '',
  resendUrl = RESEND_URL,
  smtp = null,
  from,
  to,
  subject,
  text,
  html,
  fetch,
  timeoutMs,
  signal,
}) {
  if (provider === 'smtp') {
    try {
      await sendSmtpMail({
        host: smtp?.host,
        port: smtp?.port ?? 587,
        secure: Boolean(smtp?.secure),
        user: smtp?.user || '',
        pass: smtp?.pass || '',
        from,
        to,
        subject,
        text,
        html,
        timeoutMs,
        signal,
      })
      return { ok: true, status: 250 }
    } catch (error) {
      return { ok: false, status: 0, error: String(error?.message || 'SMTP delivery failed').slice(0, 160) }
    }
  }
  const res = await postJson(
    resendUrl,
    { from, to: Array.isArray(to) ? to : [to], subject, text, html },
    { headers: { Authorization: `Bearer ${resendApiKey}` }, fetch, timeoutMs, signal },
  )
  if (res.ok) return { ok: true, status: res.status }
  return { ok: false, status: res.status, error: res.error || `Email service answered HTTP ${res.status}` }
}
