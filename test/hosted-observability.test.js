import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createLogger, formatLogLine, parseLogFormat } from '../src/hosted/observability.js'
import { startHosted } from '../src/hosted/server.js'
import { parseArgs } from '../src/cli/args.js'

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix))
}

test('parseLogFormat and formatLogLine support text and json with inferred levels', () => {
  assert.equal(parseLogFormat(undefined), 'text')
  assert.equal(parseLogFormat('text'), 'text')
  assert.equal(parseLogFormat('JSON'), 'json')
  assert.throws(() => parseLogFormat('yaml'), /--log-format must be text or json/)

  const fixed = () => new Date('2026-12-13T12:00:00.000Z')
  assert.equal(formatLogLine('hello world', 'text', { now: fixed }), 'hello world')

  const info = JSON.parse(formatLogLine('Shapewall hosted is listening', 'json', { now: fixed }))
  assert.deepEqual(info, { ts: '2026-12-13T12:00:00.000Z', level: 'info', msg: 'Shapewall hosted is listening' })

  const warn = JSON.parse(formatLogLine('Warning: Turnstile stays off', 'json', { now: fixed }))
  assert.equal(warn.level, 'warn')

  const err = JSON.parse(formatLogLine('error: TypeError (request failed)', 'json', { now: fixed }))
  assert.equal(err.level, 'error')

  const lines = []
  const log = createLogger((line) => lines.push(line), 'json', { now: fixed })
  log('started')
  assert.equal(lines.length, 1)
  assert.equal(JSON.parse(lines[0]).msg, 'started')
})

test('CLI arg parser accepts --log-format and --metrics on shapewall hosted', () => {
  const parsed = parseArgs(['hosted', '--data', '/tmp/sw', '--log-format', 'json', '--metrics'], { strict: true })
  assert.equal(parsed.command, 'hosted')
  assert.equal(parsed.flags['log-format'], 'json')
  assert.equal(parsed.flags.metrics, true)
})

test('hosted /metrics returns 404 when disabled and logs JSON when --log-format json is set', async () => {
  const dir = makeTempDir('sw-obs-off-')
  const logs = []
  const srv = await startHosted({
    dataDir: dir,
    port: 0,
    host: '127.0.0.1',
    logFormat: 'json',
    metrics: false,
    out: (line) => logs.push(line),
    exitOnStop: false,
    handleSignals: false,
    retentionHours: 0,
  })
  try {
    assert.ok(logs.length > 0)
    for (const line of logs) {
      const parsed = JSON.parse(line)
      assert.ok(parsed.ts)
      assert.ok(['info', 'warn', 'error'].includes(parsed.level))
      assert.equal(typeof parsed.msg, 'string')
    }
    const res = await fetch(`${srv.origin}/metrics`)
    assert.equal(res.status, 404)
  } finally {
    await srv.stop(0, { exit: false })
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('hosted /metrics allows direct loopback without token and blocks proxied requests without token', async () => {
  const dir = makeTempDir('sw-obs-loop-')
  const logs = []
  const srv = await startHosted({
    dataDir: dir,
    port: 0,
    host: '127.0.0.1',
    metrics: true,
    out: (line) => logs.push(line),
    exitOnStop: false,
    handleSignals: false,
    retentionHours: 0,
  })
  try {
    // Hit /api/health first so HTTP request counter records a 2xx
    const health = await fetch(`${srv.origin}/api/health`)
    assert.equal(health.status, 200)

    // Direct loopback allowed
    const ok = await fetch(`${srv.origin}/metrics`)
    assert.equal(ok.status, 200)
    assert.match(ok.headers.get('content-type') || '', /^text\/plain; version=0\.0\.4/i)
    assert.equal(ok.headers.get('cache-control'), 'no-store')
    const body = await ok.text()
    assert.match(body, /^shapewall_up 1$/m)
    assert.match(body, /^shapewall_http_requests_total\{status_class="2xx"\} [1-9]\d*$/m)
    assert.match(body, /^shapewall_http_5xx_total 0$/m)
    assert.match(body, /^shapewall_agents_connected 0$/m)
    assert.match(body, /^shapewall_turns_active 0$/m)
    assert.match(body, /^shapewall_db_bytes [1-9]\d*$/m)
    assert.match(body, /^shapewall_storage_bytes \d+$/m)

    // Forwarded request rejected with 403 when no token is configured
    const proxied = await fetch(`${srv.origin}/metrics`, { headers: { 'X-Forwarded-For': '203.0.113.10' } })
    assert.equal(proxied.status, 403)
  } finally {
    await srv.stop(0, { exit: false })
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('hosted /metrics requires valid Bearer token when SHAPEWALL_METRICS_TOKEN is set and never logs the token', async () => {
  const dir = makeTempDir('sw-obs-tok-')
  const secret = 'metrics-secret-token-value-123456'
  const logs = []
  const srv = await startHosted({
    dataDir: dir,
    port: 0,
    host: '127.0.0.1',
    metrics: true,
    metricsToken: secret,
    out: (line) => logs.push(line),
    exitOnStop: false,
    handleSignals: false,
    retentionHours: 0,
  })
  try {
    assert.ok(!logs.some((line) => line.includes(secret)), 'metrics token must never appear in logs')
    assert.ok(logs.some((line) => line.includes('Bearer token required')))

    const noAuth = await fetch(`${srv.origin}/metrics`)
    assert.equal(noAuth.status, 401)
    assert.match(noAuth.headers.get('www-authenticate') || '', /Bearer/)

    const wrongAuth = await fetch(`${srv.origin}/metrics`, { headers: { Authorization: 'Bearer wrong-token' } })
    assert.equal(wrongAuth.status, 401)

    const goodAuth = await fetch(`${srv.origin}/metrics`, {
      headers: { Authorization: `Bearer ${secret}`, 'X-Forwarded-For': '100.64.0.9' },
    })
    assert.equal(goodAuth.status, 200)
    const body = await goodAuth.text()
    assert.match(body, /^shapewall_up 1$/m)
    assert.match(body, /^shapewall_workspaces_total 0$/m)
    assert.match(body, /^shapewall_projects_total 0$/m)
  } finally {
    await srv.stop(0, { exit: false })
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
