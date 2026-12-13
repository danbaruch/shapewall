// Self-hosted observability: optional NDJSON logging (--log-format json) and
// zero-dependency opt-in Prometheus /metrics exposition (--metrics).

import fs from 'node:fs'
import path from 'node:path'
import { createHash, timingSafeEqual } from 'node:crypto'
import { serverMetrics } from './tenancy.js'

export const LOG_FORMATS = ['text', 'json']

export function parseLogFormat(value, { fallback = 'text' } = {}) {
  const raw = value === undefined || value === null || value === '' ? fallback : String(value).trim().toLowerCase()
  if (!LOG_FORMATS.includes(raw)) throw new Error('--log-format must be text or json')
  return raw
}

function logLevel(text) {
  if (/^(error:|shutdown cleanup failed:)/i.test(text)) return 'error'
  if (/^warning:/i.test(text)) return 'warn'
  return 'info'
}

export function formatLogLine(line, format = 'text', { now = () => new Date() } = {}) {
  const text = String(line ?? '').replace(/\r?\n$/, '')
  if (format !== 'json') return text
  return JSON.stringify({ ts: now().toISOString(), level: logLevel(text), msg: text })
}

export function createLogger(out = console.log, format = 'text', options = {}) {
  const kind = parseLogFormat(format)
  if (kind === 'text') return out
  return (line) => out(formatLogLine(line, 'json', options))
}

const digest = (value) => createHash('sha256').update(String(value)).digest()

function tokenMatches(provided, expected) {
  if (!provided || !expected) return false
  return timingSafeEqual(digest(provided), digest(expected))
}

function isLoopbackAddress(address) {
  const raw = String(address || '')
    .trim()
    .toLowerCase()
  return raw === '127.0.0.1' || raw === '::1' || raw === '::ffff:127.0.0.1'
}

const escapeLabel = (value) =>
  String(value ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/\n/g, '\\n')
    .replace(/"/g, '\\"')

function dbFileBytes(dataDir) {
  if (!dataDir) return 0
  let total = 0
  for (const name of ['shapewall.db', 'shapewall.db-wal', 'shapewall.db-shm']) {
    try {
      total += fs.statSync(path.join(dataDir, name)).size
    } catch {
      /* missing wal/shm or db not on disk */
    }
  }
  return total
}

function statusClass(code) {
  if (code >= 200 && code < 300) return '2xx'
  if (code >= 300 && code < 400) return '3xx'
  if (code >= 400 && code < 500) return '4xx'
  if (code >= 500 && code < 600) return '5xx'
  return 'other'
}

export function createMetrics({ db, dataDir, links, turnHub, now = () => new Date(), token = null }) {
  const startedAt = now().getTime()
  const expectedToken = typeof token === 'string' && token.trim() ? token.trim() : null
  const requests = { '2xx': 0, '3xx': 0, '4xx': 0, '5xx': 0 }
  let http5xx = 0
  let durationSumSeconds = 0
  let durationCount = 0

  function middleware(req, res, next) {
    if (req.path === '/metrics') return next()
    const startNs = process.hrtime.bigint()
    res.on('finish', () => {
      const cls = statusClass(res.statusCode)
      if (Object.hasOwn(requests, cls)) requests[cls] += 1
      if (cls === '5xx') http5xx += 1
      const elapsedSec = Number(process.hrtime.bigint() - startNs) / 1e9
      if (Number.isFinite(elapsedSec) && elapsedSec >= 0) {
        durationSumSeconds += elapsedSec
        durationCount += 1
      }
    })
    next()
  }

  function authorize(req) {
    if (expectedToken) {
      const header = String(req.headers?.authorization || '')
      const match = /^Bearer\s+(.+)$/i.exec(header.trim())
      if (!match || !tokenMatches(match[1].trim(), expectedToken)) return { ok: false, status: 401 }
      return { ok: true }
    }
    const forwarded = req.headers?.['x-forwarded-for'] || req.headers?.forwarded
    if (!forwarded && isLoopbackAddress(req.socket?.remoteAddress)) return { ok: true }
    return { ok: false, status: 403 }
  }

  function render() {
    const uptimeSeconds = Math.max(0, (now().getTime() - startedAt) / 1000)
    const connectedAgents = links?.count?.() ?? 0
    const activeTurns = turnHub?.list?.().length ?? 0
    const snapshot = db
      ? serverMetrics(db)
      : { workspaces: 0, projects: 0, storageBytes: 0, turns: [], turnDuration: { count: 0, seconds: 0 } }
    const dbBytes = dbFileBytes(dataDir)
    let failedTurns = 0
    for (const row of snapshot.turns) {
      if (row.state === 'error' || row.state === 'interrupted') failedTurns += Number(row.n) || 0
    }

    const lines = [
      '# HELP shapewall_up Whether the Shapewall hosted server is up (1 = up).',
      '# TYPE shapewall_up gauge',
      'shapewall_up 1',
      '# HELP shapewall_process_uptime_seconds Seconds since the Shapewall hosted server started.',
      '# TYPE shapewall_process_uptime_seconds gauge',
      `shapewall_process_uptime_seconds ${uptimeSeconds.toFixed(3)}`,
      '# HELP shapewall_http_requests_total Total HTTP responses served by status class (excluding /metrics).',
      '# TYPE shapewall_http_requests_total counter',
      `shapewall_http_requests_total{status_class="2xx"} ${requests['2xx']}`,
      `shapewall_http_requests_total{status_class="3xx"} ${requests['3xx']}`,
      `shapewall_http_requests_total{status_class="4xx"} ${requests['4xx']}`,
      `shapewall_http_requests_total{status_class="5xx"} ${requests['5xx']}`,
      '# HELP shapewall_http_5xx_total Total HTTP 5xx responses served.',
      '# TYPE shapewall_http_5xx_total counter',
      `shapewall_http_5xx_total ${http5xx}`,
      '# HELP shapewall_http_request_duration_seconds_sum Total HTTP request duration in seconds.',
      '# TYPE shapewall_http_request_duration_seconds_sum counter',
      `shapewall_http_request_duration_seconds_sum ${durationSumSeconds.toFixed(6)}`,
      '# HELP shapewall_http_request_duration_seconds_count Total timed HTTP requests.',
      '# TYPE shapewall_http_request_duration_seconds_count counter',
      `shapewall_http_request_duration_seconds_count ${durationCount}`,
      '# HELP shapewall_agents_connected Connected agent links currently open.',
      '# TYPE shapewall_agents_connected gauge',
      `shapewall_agents_connected ${connectedAgents}`,
      '# HELP shapewall_turns_active Active agent chat/fix turns currently in flight.',
      '# TYPE shapewall_turns_active gauge',
      `shapewall_turns_active ${activeTurns}`,
      '# HELP shapewall_turns_total Stored agent turns by kind and state.',
      '# TYPE shapewall_turns_total gauge',
      ...snapshot.turns.map(
        (row) => `shapewall_turns_total{kind="${escapeLabel(row.kind)}",state="${escapeLabel(row.state)}"} ${Number(row.n) || 0}`,
      ),
      '# HELP shapewall_turns_failed_total Stored agent turns in error or interrupted state.',
      '# TYPE shapewall_turns_failed_total gauge',
      `shapewall_turns_failed_total ${failedTurns}`,
      '# HELP shapewall_turn_duration_seconds_sum Total duration in seconds of completed agent turns.',
      '# TYPE shapewall_turn_duration_seconds_sum gauge',
      `shapewall_turn_duration_seconds_sum ${Number(snapshot.turnDuration.seconds || 0).toFixed(3)}`,
      '# HELP shapewall_turn_duration_seconds_count Number of completed agent turns with recorded duration.',
      '# TYPE shapewall_turn_duration_seconds_count gauge',
      `shapewall_turn_duration_seconds_count ${Number(snapshot.turnDuration.count || 0)}`,
      '# HELP shapewall_workspaces_total Total workspaces on this server.',
      '# TYPE shapewall_workspaces_total gauge',
      `shapewall_workspaces_total ${snapshot.workspaces}`,
      '# HELP shapewall_projects_total Total projects on this server.',
      '# TYPE shapewall_projects_total gauge',
      `shapewall_projects_total ${snapshot.projects}`,
      '# HELP shapewall_db_bytes On-disk size of the SQLite database files in bytes.',
      '# TYPE shapewall_db_bytes gauge',
      `shapewall_db_bytes ${dbBytes}`,
      '# HELP shapewall_storage_bytes Total stored capture, attachment, and chat bytes across workspaces.',
      '# TYPE shapewall_storage_bytes gauge',
      `shapewall_storage_bytes ${snapshot.storageBytes}`,
    ]
    return `${lines.join('\n')}\n`
  }

  function handler(req, res) {
    res.setHeader('Cache-Control', 'no-store')
    const auth = authorize(req)
    if (!auth.ok) {
      if (auth.status === 401) {
        res.setHeader('WWW-Authenticate', 'Bearer realm="metrics"')
        return res.status(401).type('text/plain; charset=utf-8').send('Unauthorized\n')
      }
      return res.status(403).type('text/plain; charset=utf-8').send('Metrics require loopback access or SHAPEWALL_METRICS_TOKEN.\n')
    }
    res.setHeader('Content-Type', 'text/plain; version=0.0.4; charset=utf-8')
    res.status(200).send(render())
  }

  return { middleware, handler, render, authorize, hasToken: Boolean(expectedToken) }
}
