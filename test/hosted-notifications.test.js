// Unified hosted notifications: encrypted secrets at rest, SSRF URL validation,
// admin/member RBAC, tenant isolation, zero-dep SMTP client, Slack/Discord
// webhook & bot channel + bot DM, Telegram channel & DM, Buzz channel & DM,
// signed webhooks, and end-to-end board comment/mention/reply/agent fan-out.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import net from 'node:net'
import path from 'node:path'
import { createHmac } from 'node:crypto'
import { openDatabase } from '../src/hosted/db.js'
import { createHostedApp } from '../src/hosted/app.js'
import { createAuth } from '../src/hosted/auth.js'
import { encryptSecret, decryptSecret } from '../src/hosted/crypto.js'
import { sendSmtpMail } from '../src/notify/smtp.js'
import { validateNotificationUrl } from '../src/notify/adapters.js'
import { tenant } from '../src/hosted/tenancy.js'
import { createProjectStore } from '../src/hosted/projects.js'
import { createCommentStore } from '../src/hosted/comments.js'
import { ROLLBACK_27 } from './fixtures/hosted-rollbacks.js'
import { tempDir } from './helpers.js'

// Tiny local HTTP sink that records every POST (path, headers, JSON body)
// and returns Slack/Discord/Telegram/Resend-shaped responses.
async function startMockSink() {
  const received = []
  const server = http.createServer(async (req, res) => {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    const raw = Buffer.concat(chunks).toString('utf8')
    let json = null
    try {
      json = raw ? JSON.parse(raw) : null
    } catch {
      json = null
    }
    received.push({ method: req.method, url: req.url, headers: req.headers, raw, json })
    res.setHeader('Content-Type', 'application/json')
    if (req.url === '/slack/conversations.open') {
      return res.end(JSON.stringify({ ok: true, channel: { id: 'D_SLACK_DM_1' } }))
    }
    if (req.url === '/slack/chat.postMessage') {
      return res.end(JSON.stringify({ ok: true, ts: '1.0' }))
    }
    if (req.url === '/discord/users/@me/channels') {
      return res.end(JSON.stringify({ id: '999000111' }))
    }
    if (req.url.startsWith('/discord/channels/')) {
      return res.end(JSON.stringify({ id: 'msg_1' }))
    }
    if (req.url.includes('/sendMessage')) {
      return res.end(JSON.stringify({ ok: true, result: { message_id: 1 } }))
    }
    return res.end(JSON.stringify({ ok: true, id: 'email_1' }))
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address()
  return {
    origin: `http://127.0.0.1:${port}`,
    received,
    close: () => new Promise((resolve) => server.close(resolve)),
  }
}

// Minimal local plain SMTP mock server (EHLO, AUTH PLAIN, MAIL FROM, RCPT TO, DATA, QUIT).
async function startMockSmtp() {
  const messages = []
  const server = net.createServer((socket) => {
    let buf = ''
    let inData = false
    let cur = { auth: null, from: null, to: [], data: '' }
    const send = (line) => socket.write(`${line}\r\n`)
    send('220 mock.smtp.local ESMTP')
    socket.on('data', (chunk) => {
      buf += chunk.toString('utf8')
      let idx
      while ((idx = buf.indexOf('\r\n')) !== -1) {
        const line = buf.slice(0, idx)
        buf = buf.slice(idx + 2)
        if (inData) {
          if (line === '.') {
            inData = false
            messages.push({ ...cur })
            cur = { auth: cur.auth, from: null, to: [], data: '' }
            send('250 OK queued')
          } else {
            cur.data += `${line.startsWith('..') ? line.slice(1) : line}\n`
          }
          continue
        }
        const upper = line.toUpperCase()
        if (upper.startsWith('EHLO')) {
          send('250-mock.smtp.local')
          send('250 AUTH PLAIN LOGIN')
        } else if (upper.startsWith('AUTH PLAIN ')) {
          cur.auth = Buffer.from(line.slice(11).trim(), 'base64').toString('utf8')
          send('235 Authentication succeeded')
        } else if (upper.startsWith('MAIL FROM:')) {
          cur.from = line.slice(10).trim()
          send('250 OK')
        } else if (upper.startsWith('RCPT TO:')) {
          cur.to.push(line.slice(8).trim())
          send('250 OK')
        } else if (upper === 'DATA') {
          inData = true
          send('354 Start mail input')
        } else if (upper === 'QUIT') {
          send('221 Bye')
          socket.end()
        } else {
          send('250 OK')
        }
      }
    })
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address()
  return {
    port,
    messages,
    close: () => new Promise((resolve) => server.close(resolve)),
  }
}

async function httpJson(origin, method, urlPath, { cookie = '', body = undefined } = {}) {
  const headers = { Origin: origin, ...(cookie ? { Cookie: cookie } : {}) }
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  const res = await fetch(`${origin}${urlPath}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
  const json = await res.json().catch(() => null)
  return { status: res.status, json }
}

test('secret encryption round-trips cleanly (including empty string) and tampers fail authentication', () => {
  const secret = 's'.repeat(64)
  assert.equal(decryptSecret(secret, encryptSecret(secret, '')), '')
  const sealed = encryptSecret(secret, '{"botToken":"xoxb-secret-token"}')
  assert.ok(!sealed.includes('xoxb-secret-token'))
  assert.equal(decryptSecret(secret, sealed), '{"botToken":"xoxb-secret-token"}')
  const parsed = JSON.parse(sealed)
  parsed.ct = parsed.ct.slice(0, -2) + (parsed.ct.endsWith('AA') ? 'BB' : 'AA')
  assert.throws(() => decryptSecret(secret, JSON.stringify(parsed)))
})

test('validateNotificationUrl blocks SSRF metadata, IPv4-mapped IPv6, private IPs, credentials, and mismatched Slack/Discord hosts', () => {
  assert.equal(validateNotificationUrl('http://169.254.169.254/latest/meta-data/', { allowLoopback: true }).ok, false)
  assert.equal(validateNotificationUrl('https://[::ffff:169.254.169.254]/hook', { allowLoopback: true, allowPrivate: true }).ok, false)
  assert.equal(validateNotificationUrl('https://[::ffff:127.0.0.1]/hook', { allowLoopback: false, allowPrivate: true }).ok, false)
  assert.equal(validateNotificationUrl('https://10.0.0.5/hook', { allowPrivate: false }).ok, false)
  assert.equal(validateNotificationUrl('https://10.0.0.5/hook', { allowPrivate: true }).ok, true)
  assert.equal(validateNotificationUrl('https://100.64.1.2/hook', { allowPrivate: false }).ok, false)
  assert.equal(validateNotificationUrl('https://127.1/hook', { allowLoopback: false }).ok, false)
  assert.equal(validateNotificationUrl('https://metadata.google.internal/computeMetadata/v1/').ok, false)
  assert.equal(validateNotificationUrl('https://user:pass@example.com/hook').ok, false)
  assert.equal(validateNotificationUrl('http://hooks.slack.com/services/T/B/X', { kind: 'slack' }).ok, false)
  assert.equal(validateNotificationUrl('https://evil.example.com/services/T/B/X', { kind: 'slack' }).ok, false)
  assert.equal(validateNotificationUrl('https://hooks.slack.com/services/T00/B00/XXX', { kind: 'slack' }).ok, true)
  assert.equal(validateNotificationUrl('https://evil.example.com/api/webhooks/1/2', { kind: 'discord' }).ok, false)
  assert.equal(validateNotificationUrl('https://discord.com/api/webhooks/123/abc', { kind: 'discord' }).ok, true)
  assert.equal(validateNotificationUrl('https://board.example.ts.net/api/buzz/notify', { kind: 'buzz' }).ok, true)
  assert.equal(validateNotificationUrl('http://127.0.0.1:9999/hook', { allowLoopback: false }).ok, false)
  assert.equal(validateNotificationUrl('http://127.0.0.1:9999/hook', { allowLoopback: true }).ok, true)
})

test('zero-dependency SMTP client sends multipart mail with AUTH PLAIN, neutralizes bare-CR dot smuggling, and blocks header injection', async () => {
  const smtp = await startMockSmtp()
  try {
    await sendSmtpMail({
      host: '127.0.0.1',
      port: smtp.port,
      secure: false,
      user: 'noreply@example.com',
      pass: 'super-secret',
      from: 'noreply@example.com',
      to: ['jo@example.com'],
      subject: '[Shapewall] Test',
      text: 'Hello from Shapewall.\n.dot line\r.bare-cr-dot',
      html: '<p>Hello from Shapewall.</p>',
      allowPlaintextLoopback: true,
    })
    assert.equal(smtp.messages.length, 1)
    assert.equal(smtp.messages[0].auth, '\0noreply@example.com\0super-secret')
    assert.equal(smtp.messages[0].from, '<noreply@example.com>')
    assert.deepEqual(smtp.messages[0].to, ['<jo@example.com>'])
    assert.match(smtp.messages[0].data, /Subject: \[Shapewall\] Test/)
    assert.match(smtp.messages[0].data, /\n\.dot line/)
    assert.match(smtp.messages[0].data, /\n\.bare-cr-dot/)

    await assert.rejects(
      sendSmtpMail({
        host: '127.0.0.1',
        port: smtp.port,
        from: 'a@example.com\r\nBcc: evil@example.com',
        to: ['jo@example.com'],
        subject: 'Hi',
        text: 'Hi',
        html: '<p>Hi</p>',
      }),
      /Invalid from email/,
    )
  } finally {
    await smtp.close()
  }
})

test('migration 27 rollback removes notification tables cleanly and re-applies idempotently', async () => {
  const file = path.join(tempDir('migration-27'), 'shapewall.db')
  let db = await openDatabase(file)
  assert.equal(db.prepare('PRAGMA user_version').get().user_version, 30)
  db.exec(ROLLBACK_27)
  assert.equal(db.prepare('PRAGMA user_version').get().user_version, 26)
  const gone = db
    .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('project_notification_channels','user_notification_prefs')")
    .all()
  assert.equal(gone.length, 0)
  db.close()

  db = await openDatabase(file)
  assert.equal(db.prepare('PRAGMA user_version').get().user_version, 30)
  const back = db
    .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('project_notification_channels','user_notification_prefs')")
    .all()
  assert.equal(back.length, 2)
  db.close()
})

test('unified hosted notifications: project channels, personal DMs (Slack/Discord/Telegram/Buzz/SMTP), RBAC, and tenant isolation', async () => {
  const sink = await startMockSink()
  const smtp = await startMockSmtp()
  const dir = tempDir('hosted-notifications')
  const db = await openDatabase(path.join(dir, 'shapewall.db'))
  const secret = 'k'.repeat(64)

  const now = new Date('2026-12-04T16:00:00.000Z')
  let app
  const server = http.createServer((req, res) => app(req, res))
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const origin = `http://127.0.0.1:${server.address().port}`
  app = createHostedApp({
    db,
    dataDir: dir,
    origin,
    secret,
    now: () => now,
    background: false,
    notifications: {
      allowLoopback: true,
      backoffMs: 1,
      apiBases: {
        slack: `${sink.origin}/slack`,
        discord: `${sink.origin}/discord`,
        telegram: `${sink.origin}/telegram`,
        resend: `${sink.origin}/resend`,
      },
    },
  })

  try {
    const auth = createAuth({ db, rpId: '127.0.0.1', origin })
    const at = now.toISOString()

    // Seed workspace A with owner (Dan), member (Jo), and a separate workspace B with outsider (Sam).
    const mkUser = (id, handle, name) => {
      db.prepare('INSERT INTO users (id, handle, display_name, webauthn_user_id, created_at) VALUES (?, ?, ?, ?, ?)').run(
        id,
        handle,
        name,
        `wa_${id}`,
        at,
      )
      const token = auth.createSession(id, { now, via: 'passkey', device: 'test', ip: '127.0.0.1' })
      return `sw_session=${token}`
    }
    const danCookie = mkUser('us_dan', 'dan', 'Dan Baruch')
    const joCookie = mkUser('us_jo', 'jo', 'Jo Park')
    const samCookie = mkUser('us_sam', 'sam', 'Sam Outsider')

    const wsA = 'ws_aaaaaaaaaaaaaaaaaaaaaaaa'
    const wsB = 'ws_bbbbbbbbbbbbbbbbbbbbbbbb'
    db.prepare('INSERT INTO workspaces (id, workspace_id, name, created_by, created_at) VALUES (?, ?, ?, ?, ?)').run(
      wsA,
      wsA,
      'Alpha',
      'us_dan',
      at,
    )
    db.prepare('INSERT INTO workspaces (id, workspace_id, name, created_by, created_at) VALUES (?, ?, ?, ?, ?)').run(
      wsB,
      wsB,
      'Beta',
      'us_sam',
      at,
    )
    db.prepare('INSERT INTO memberships (workspace_id, user_id, role, created_at) VALUES (?, ?, ?, ?)').run(wsA, 'us_dan', 'owner', at)
    db.prepare('INSERT INTO memberships (workspace_id, user_id, role, created_at) VALUES (?, ?, ?, ?)').run(wsA, 'us_jo', 'member', at)
    db.prepare('INSERT INTO memberships (workspace_id, user_id, role, created_at) VALUES (?, ?, ?, ?)').run(wsB, 'us_sam', 'owner', at)

    const projectsA = createProjectStore(tenant(db, wsA), { db, dataDir: dir })
    const proj = projectsA.create({ name: 'Web App', createdBy: 'us_dan', now })
    const base = `/api/workspaces/${wsA}/projects/${proj.id}/notifications`

    // RBAC: regular member Jo cannot read or create project channels; outsider Sam gets 404.
    assert.equal((await httpJson(origin, 'GET', base, { cookie: joCookie })).status, 403)
    assert.equal((await httpJson(origin, 'GET', base, { cookie: samCookie })).status, 404)

    // Owner Dan adds Slack bot channel, Discord bot channel, Telegram bot channel, Buzz channel, BYO SMTP email, and signed Webhook.
    const slackBot = await httpJson(origin, 'POST', base, {
      cookie: danCookie,
      body: {
        name: '#design-wall',
        kind: 'slack',
        config: { mode: 'bot', channelId: 'C0123456789' },
        secrets: { botToken: 'xoxb-1234567890-abcdef' },
        events: ['comment.created', 'comment.replied', 'comment.agent_status_changed', 'agent.approval_needed'],
      },
    })
    assert.equal(slackBot.status, 201)
    assert.equal(slackBot.json.channel.config.supportsDm, true)
    assert.ok(!JSON.stringify(slackBot.json).includes('xoxb-1234567890-abcdef'), 'bot token never returned in API response')

    const discordBot = await httpJson(origin, 'POST', base, {
      cookie: danCookie,
      body: {
        name: '#eng-wall',
        kind: 'discord',
        config: { mode: 'bot', channelId: '123456789012345678' },
        secrets: { botToken: 'discord-bot-secret-token-12345' },
        events: ['comment.created'],
      },
    })
    assert.equal(discordBot.status, 201)

    const telegram = await httpJson(origin, 'POST', base, {
      cookie: danCookie,
      body: {
        name: 'Team Telegram',
        kind: 'telegram',
        config: { chatId: '-1001234567890' },
        secrets: { botToken: '123456789:ABCDEFGHIJKLMNOPQRSTUVWXYZ12345' },
        events: ['comment.created'],
      },
    })
    assert.equal(telegram.status, 201)

    const buzz = await httpJson(origin, 'POST', base, {
      cookie: danCookie,
      body: {
        name: 'Buzz #product',
        kind: 'buzz',
        secrets: { url: `${sink.origin}/buzz-channel`, signingSecret: 'buzz-secret-1' },
        events: ['comment.created', 'comment.agent_status_changed'],
      },
    })
    assert.equal(buzz.status, 201)

    const smtpEmail = await httpJson(origin, 'POST', base, {
      cookie: danCookie,
      body: {
        name: 'Team SMTP',
        kind: 'email',
        config: {
          provider: 'smtp',
          from: 'wall@example.com',
          to: ['team@example.com'],
          smtpHost: '127.0.0.1',
          smtpPort: smtp.port,
          smtpSecure: false,
          smtpUser: 'wall@example.com',
        },
        secrets: { smtpPass: 'smtp-pass-123' },
        events: ['comment.created'],
      },
    })
    assert.equal(smtpEmail.status, 201)
    assert.ok(!JSON.stringify(smtpEmail.json).includes('smtp-pass-123'))

    const webhook = await httpJson(origin, 'POST', base, {
      cookie: danCookie,
      body: {
        name: 'Custom Hook',
        kind: 'webhook',
        secrets: { url: `${sink.origin}/custom-hook`, signingSecret: 'whsec_test_123' },
        events: ['comment.created'],
      },
    })
    assert.equal(webhook.status, 201)

    // Test button works synchronously and updates lastStatus = 'ok'.
    const tested = await httpJson(origin, 'POST', `${base}/${buzz.json.channel.id}/test`, { cookie: danCookie, body: {} })
    assert.equal(tested.status, 200)
    assert.equal(tested.json.ok, true)
    assert.equal(tested.json.channel.lastStatus, 'ok')

    // Jo configures her personal notification prefs: Slack ID, Discord ID, Telegram ID, Buzz DM webhook, and personal email.
    const joPrefs = await httpJson(origin, 'PATCH', '/api/account/notifications', {
      cookie: joCookie,
      body: {
        email: 'jo@example.com',
        emailEnabled: true,
        dmEnabled: true,
        triggers: { mentions: true, replies: true, agentNeedsOk: true, agentDone: true },
        handles: { slack: 'UJO12345', discord: '777888999000', telegram: '555666777', buzz: 'jo' },
        personalWebhook: { kind: 'buzz', url: `${sink.origin}/jo-buzz-dm`, signingSecret: 'jo-dm-secret' },
      },
    })
    assert.equal(joPrefs.status, 200)
    assert.equal(joPrefs.json.notifications.email, 'jo@example.com')
    assert.equal(joPrefs.json.notifications.handles.slack, 'UJO12345')
    assert.ok(!JSON.stringify(joPrefs.json).includes('jo-dm-secret'))

    // Outsider Sam also configures prefs -- must NEVER receive notifications from Workspace A even if @sam is written!
    await httpJson(origin, 'PATCH', '/api/account/notifications', {
      cookie: samCookie,
      body: {
        email: 'sam@example.com',
        emailEnabled: true,
        dmEnabled: true,
        handles: { slack: 'USAM9999' },
        personalWebhook: { kind: 'webhook', url: `${sink.origin}/sam-dm` },
      },
    })

    // Clear test request logs and trigger a real unified notification event: Dan comments mentioning @jo and @sam!
    sink.received.length = 0
    smtp.messages.length = 0
    app.locals.notifications.notify({
      type: 'comment.created',
      workspaceId: wsA,
      projectId: proj.id,
      projectName: 'Web App',
      boardId: 'main',
      boardTitle: 'Main',
      pageId: 'pricing',
      pageTitle: 'Pricing',
      viewport: 'desktop',
      commentId: 7,
      actorUserId: 'us_dan',
      actorName: 'Dan Baruch',
      actorHandle: 'dan',
      quote: '@jo and @sam please check the pricing table',
      mentions: ['jo', 'sam'],
    })
    await app.locals.notifications.flush()

    // 1. Shared project channels all received the comment (with Jo's Slack/Discord pings mapped automatically!).
    const slackChannelMsg = sink.received.find((r) => r.url === '/slack/chat.postMessage' && r.json.channel === 'C0123456789')
    assert.ok(slackChannelMsg, 'Slack bot posted to project channel')
    assert.match(slackChannelMsg.json.text, /<@UJO12345>/, 'Jo Slack handle pinged automatically')

    const discordChannelMsg = sink.received.find((r) => r.url === '/discord/channels/123456789012345678/messages')
    assert.ok(discordChannelMsg, 'Discord bot posted to project channel')
    assert.deepEqual(discordChannelMsg.json.allowed_mentions.users, ['777888999000'])

    const telegramChannelMsg = sink.received.find((r) => r.url.includes('/sendMessage') && r.json.chat_id === '-1001234567890')
    assert.ok(telegramChannelMsg, 'Telegram bot posted to project channel')

    const buzzChannelMsg = sink.received.find((r) => r.url === '/buzz-channel')
    assert.ok(buzzChannelMsg, 'Buzz project channel received notification')
    assert.equal(buzzChannelMsg.headers.authorization, 'Bearer buzz-secret-1')
    assert.equal(buzzChannelMsg.json.delivery, 'project')

    const customHook = sink.received.find((r) => r.url === '/custom-hook')
    assert.ok(customHook, 'Generic webhook received notification')
    const ts = customHook.headers['x-shapewall-timestamp']
    const expectedSig = `sha256=${createHmac('sha256', 'whsec_test_123').update(`${ts}.${customHook.raw}`).digest('hex')}`
    assert.equal(customHook.headers['x-shapewall-signature-256'], expectedSig)

    // 2. Jo received true DMs on Slack, Discord, Telegram, Buzz DM, AND personal email via project BYO SMTP!
    assert.ok(
      sink.received.some((r) => r.url === '/slack/conversations.open' && r.json.users === 'UJO12345'),
      'Slack DM opened for Jo',
    )
    assert.ok(
      sink.received.some((r) => r.url === '/slack/chat.postMessage' && r.json.channel === 'D_SLACK_DM_1'),
      'Slack DM delivered to Jo',
    )
    assert.ok(
      sink.received.some((r) => r.url === '/discord/users/@me/channels' && r.json.recipient_id === '777888999000'),
      'Discord DM opened for Jo',
    )
    assert.ok(
      sink.received.some((r) => r.url === '/discord/channels/999000111/messages'),
      'Discord DM delivered to Jo',
    )
    assert.ok(
      sink.received.some((r) => r.url.includes('/sendMessage') && r.json.chat_id === '555666777'),
      'Telegram DM delivered to Jo',
    )
    const joBuzzDm = sink.received.find((r) => r.url === '/jo-buzz-dm')
    assert.ok(joBuzzDm, 'Buzz personal DM delivered to Jo')
    assert.equal(joBuzzDm.json.delivery, 'dm')
    assert.equal(joBuzzDm.json.type, 'comment.mentioned')

    // SMTP received both team@example.com AND Jo's personal email jo@example.com!
    const allEmailRcpts = smtp.messages.flatMap((m) => m.to)
    assert.ok(allEmailRcpts.includes('<team@example.com>'), 'Project email delivered via BYO SMTP')
    assert.ok(allEmailRcpts.includes('<jo@example.com>'), 'Personal email delivered to Jo via project BYO SMTP')

    // 3. Tenant isolation: outsider Sam received ZERO DMs and ZERO emails!
    assert.ok(!sink.received.some((r) => r.url === '/sam-dm'), 'Outsider Sam never receives cross-workspace DM')
    assert.ok(!allEmailRcpts.includes('<sam@example.com>'), 'Outsider Sam never receives cross-workspace email')

    // 4. Agent approval needed + agent finished route directly to the agent owner / comment author!
    sink.received.length = 0
    app.locals.notifications.notify({
      type: 'agent.approval_needed',
      workspaceId: wsA,
      projectId: proj.id,
      projectName: 'Web App',
      boardId: 'main',
      commentId: 7,
      agentName: 'Jo Claude',
      agentOwnerUserId: 'us_jo',
      command: 'npm test',
      quote: 'Run unit tests before pushing',
    })
    await app.locals.notifications.flush()
    assert.ok(
      sink.received.some((r) => r.url === '/jo-buzz-dm' && r.json.type === 'agent.approval_needed'),
      'Agent owner Jo gets approval DM',
    )
    assert.ok(
      sink.received.some((r) => r.url === '/slack/chat.postMessage' && r.json.channel === 'D_SLACK_DM_1'),
      'Agent owner Jo gets Slack DM',
    )

    // 5. Updating a channel without re-entering its secret preserves the encrypted secret cleanly.
    const updated = await httpJson(origin, 'PATCH', `${base}/${slackBot.json.channel.id}`, {
      cookie: danCookie,
      body: { name: '#design-wall-renamed', enabled: true },
    })
    assert.equal(updated.status, 200)
    assert.equal(updated.json.channel.name, '#design-wall-renamed')
    const retest = await httpJson(origin, 'POST', `${base}/${slackBot.json.channel.id}/test`, { cookie: danCookie, body: {} })
    assert.equal(retest.json.ok, true, 'Secret preserved across PATCH')

    // 6. Account test button works for Jo's personal Buzz DM.
    const joTest = await httpJson(origin, 'POST', '/api/account/notifications/test', { cookie: joCookie, body: {} })
    assert.equal(joTest.status, 200)
    assert.equal(joTest.json.ok, true)

    // 7. Guest reply must NEVER expand @jo into a live Slack ping or trigger personal DMs/emails.
    sink.received.length = 0
    smtp.messages.length = 0
    app.locals.notifications.notify({
      type: 'comment.replied',
      workspaceId: wsA,
      projectId: proj.id,
      projectName: 'Web App',
      boardId: 'main',
      commentId: 7,
      actorName: 'Guest (guest)',
      authorGuest: true,
      quote: '@jo look here',
      mentions: [],
      commentAuthorUserId: 'us_jo',
      participantUserIds: ['us_jo'],
    })
    await app.locals.notifications.flush()
    const guestSlack = sink.received.find((r) => r.url === '/slack/chat.postMessage' && r.json.channel === 'C0123456789')
    assert.ok(guestSlack, 'Guest reply still posts to project channel')
    assert.ok(!guestSlack.json.text.includes('<@UJO12345>'), 'Guest reply does NOT expand @jo into live Slack ping')
    assert.ok(!sink.received.some((r) => r.url === '/jo-buzz-dm'), 'Guest reply never triggers personal DM')
    assert.equal(smtp.messages.length, 0, 'Guest reply never triggers personal email')

    // 8. Email defaults to OFF; users can configure multiple personal destinations (Buzz + Slack + Discord) in parallel.
    const danDefaults = await httpJson(origin, 'GET', '/api/account/notifications', { cookie: danCookie })
    assert.equal(danDefaults.status, 200)
    assert.equal(danDefaults.json.notifications.emailEnabled, false, 'Email notifications default to OFF')

    const addSlackEp = await httpJson(origin, 'PATCH', '/api/account/notifications', {
      cookie: joCookie,
      body: {
        addPersonalEndpoint: {
          kind: 'slack',
          label: 'Jo Personal Slack',
          url: `${sink.origin}/jo-personal-slack`,
        },
      },
    })
    assert.equal(addSlackEp.status, 200)
    assert.equal(addSlackEp.json.notifications.personalEndpoints.length, 2)

    const addDiscordEp = await httpJson(origin, 'PATCH', '/api/account/notifications', {
      cookie: joCookie,
      body: {
        addPersonalEndpoint: {
          kind: 'discord',
          label: 'Jo Personal Discord',
          url: `${sink.origin}/jo-personal-discord`,
        },
      },
    })
    assert.equal(addDiscordEp.status, 200)
    assert.equal(addDiscordEp.json.notifications.personalEndpoints.length, 3)

    sink.received.length = 0
    const multiTest = await httpJson(origin, 'POST', '/api/account/notifications/test', { cookie: joCookie, body: {} })
    assert.equal(multiTest.status, 200)
    assert.equal(multiTest.json.ok, true)
    assert.ok(
      sink.received.some((r) => r.url === '/jo-buzz-dm'),
      'Buzz DM fired in multi-platform test',
    )
    assert.ok(
      sink.received.some((r) => r.url === '/jo-personal-slack'),
      'Personal Slack webhook fired in multi-platform test',
    )
    assert.ok(
      sink.received.some((r) => r.url === '/jo-personal-discord'),
      'Personal Discord webhook fired in multi-platform test',
    )

    const discordEpId = addDiscordEp.json.notifications.personalEndpoints.find((ep) => ep.kind === 'discord').id
    const removedDiscord = await httpJson(origin, 'PATCH', '/api/account/notifications', {
      cookie: joCookie,
      body: { removePersonalEndpointId: discordEpId },
    })
    assert.equal(removedDiscord.status, 200)
    assert.equal(removedDiscord.json.notifications.personalEndpoints.length, 2)

    // 9. Workspace-global channels: apply to ALL projects in workspace and power workspace-wide bot DMs.
    const wsBase = `/api/workspaces/${wsA}/notifications`
    assert.equal((await httpJson(origin, 'GET', wsBase, { cookie: joCookie })).status, 403)
    assert.equal((await httpJson(origin, 'GET', wsBase, { cookie: samCookie })).status, 404)

    const wsBuzz = await httpJson(origin, 'POST', wsBase, {
      cookie: danCookie,
      body: {
        name: '#ws-all-boards',
        kind: 'buzz',
        secrets: { url: `${sink.origin}/ws-buzz`, signingSecret: 'ws-buzz-sec' },
        events: ['comment.created'],
      },
    })
    assert.equal(wsBuzz.status, 201)
    assert.equal(wsBuzz.json.channel.scope, 'workspace')
    assert.equal(wsBuzz.json.channel.projectId, null)

    // Synchronous test delivery on a workspace-global channel must succeed (regression: tenancy query on workspaces).
    sink.received.length = 0
    const wsBuzzTest = await httpJson(origin, 'POST', `${wsBase}/${wsBuzz.json.channel.id}/test`, {
      cookie: danCookie,
      body: {},
    })
    assert.equal(wsBuzzTest.status, 200)
    assert.equal(wsBuzzTest.json.ok, true)
    assert.ok(
      sink.received.some((r) => r.url === '/ws-buzz' && r.json.type === 'notify.test'),
      'Workspace-global Buzz test delivery reached sink',
    )

    const wsSlackBot = await httpJson(origin, 'POST', wsBase, {
      cookie: danCookie,
      body: {
        name: '#ws-slack',
        kind: 'slack',
        config: { mode: 'bot', channelId: 'C09WSGLOBAL' },
        secrets: { botToken: 'xoxb-ws-global-token-123456' },
        events: ['comment.created'],
      },
    })
    assert.equal(wsSlackBot.status, 201)

    // Create a second project with ZERO project-specific channels: inherits both workspace channels & Slack bot DMs!
    const proj2 = projectsA.create({ name: 'Mobile App', createdBy: 'us_dan', now })
    const proj2List = await httpJson(origin, 'GET', `/api/workspaces/${wsA}/projects/${proj2.id}/notifications`, { cookie: danCookie })
    assert.equal(proj2List.status, 200)
    assert.equal(proj2List.json.channels.length, 0)
    assert.equal(proj2List.json.workspaceChannels.length, 2)

    sink.received.length = 0
    app.locals.notifications.notify({
      type: 'comment.created',
      workspaceId: wsA,
      projectId: proj2.id,
      projectName: 'Mobile App',
      boardId: 'ios',
      commentId: 1,
      actorUserId: 'us_dan',
      actorName: 'Dan Baruch',
      quote: '@jo check the iOS nav bar',
      mentions: ['jo'],
    })
    await app.locals.notifications.flush()
    assert.ok(
      sink.received.some((r) => r.url === '/ws-buzz' && (r.json.project === 'Mobile App' || r.json.text?.includes('Mobile App'))),
      'Workspace-global Buzz channel received Mobile App event',
    )
    assert.ok(
      sink.received.some((r) => r.url === '/slack/chat.postMessage' && r.json.channel === 'C09WSGLOBAL'),
      'Workspace-global Slack bot channel received Mobile App event',
    )
    assert.ok(
      sink.received.some((r) => r.url === '/slack/chat.postMessage' && r.json.channel === 'D_SLACK_DM_1'),
      'Workspace-global Slack bot delivered direct DM to @jo on Mobile App',
    )

    // 10. Opt-in `notify` token scope + MCP setup tools (strictly hidden on standard agent tokens, synced 1:1 with Console UI).
    const regularTokenRes = await httpJson(origin, 'POST', `/api/workspaces/${wsA}/projects/${proj2.id}/tokens`, {
      cookie: danCookie,
      body: { name: 'Coding agent', scopes: ['read', 'reply', 'status'] },
    })
    assert.equal(regularTokenRes.status, 201)
    const regularTok = regularTokenRes.json.token

    const notifyTokenRes = await httpJson(origin, 'POST', `/api/workspaces/${wsA}/projects/${proj2.id}/tokens`, {
      cookie: danCookie,
      body: { name: 'Setup agent', scopes: ['read', 'notify'] },
    })
    assert.equal(notifyTokenRes.status, 201)
    const notifyTok = notifyTokenRes.json.token

    const callMcp = async (token, method, params = {}) => {
      const res = await fetch(`${origin}/mcp`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      })
      return { status: res.status, json: await res.json() }
    }

    // Standard coding-agent token CANNOT access /api/v1/notifications or see notification MCP tools.
    const deniedV1 = await fetch(`${origin}/api/v1/notifications`, { headers: { Authorization: `Bearer ${regularTok}` } })
    assert.equal(deniedV1.status, 403)
    const regularTools = await callMcp(regularTok, 'tools/list')
    assert.equal(regularTools.status, 200)
    const regularToolNames = regularTools.json.result.tools.map((t) => t.name)
    assert.ok(!regularToolNames.includes('configure_notification_channel'), 'Standard token never sees notification setup tools')

    // Opt-in `notify` token sees all 4 setup tools and writes straight into the Console UI store.
    const notifyTools = await callMcp(notifyTok, 'tools/list')
    assert.equal(notifyTools.status, 200)
    const notifyToolNames = notifyTools.json.result.tools.map((t) => t.name)
    for (const toolName of [
      'list_notification_channels',
      'configure_notification_channel',
      'remove_notification_channel',
      'test_notification_channel',
    ]) {
      assert.ok(notifyToolNames.includes(toolName), `notify-scoped MCP exposes ${toolName}`)
    }

    const mcpCreated = await callMcp(notifyTok, 'tools/call', {
      name: 'configure_notification_channel',
      arguments: {
        kind: 'webhook',
        name: 'MCP Added Hook',
        secrets: { url: `${sink.origin}/mcp-hook` },
        events: ['comment.created'],
      },
    })
    assert.equal(mcpCreated.status, 200)
    assert.ok(!mcpCreated.json.result.isError)
    const createdCh = JSON.parse(mcpCreated.json.result.content[0].text).channel
    assert.equal(createdCh.name, 'MCP Added Hook')

    // Console UI sees it immediately!
    const syncedProj2 = await httpJson(origin, 'GET', `/api/workspaces/${wsA}/projects/${proj2.id}/notifications`, { cookie: danCookie })
    assert.ok(
      syncedProj2.json.channels.some((c) => c.id === createdCh.id && c.name === 'MCP Added Hook'),
      'Channel created via MCP immediately appears in Console UI API',
    )

    // MCP live test tool works and delivers to /mcp-hook!
    sink.received.length = 0
    const mcpTested = await callMcp(notifyTok, 'tools/call', {
      name: 'test_notification_channel',
      arguments: { channelId: createdCh.id },
    })
    assert.equal(mcpTested.status, 200)
    assert.equal(JSON.parse(mcpTested.json.result.content[0].text).ok, true)
    assert.ok(
      sink.received.some((r) => r.url === '/mcp-hook'),
      'MCP test_notification_channel delivered live ping',
    )

    // MCP remove tool deletes it and Console UI reflects removal immediately.
    const mcpRemoved = await callMcp(notifyTok, 'tools/call', {
      name: 'remove_notification_channel',
      arguments: { channelId: createdCh.id },
    })
    assert.equal(mcpRemoved.status, 200)
    const afterRemove = await httpJson(origin, 'GET', `/api/workspaces/${wsA}/projects/${proj2.id}/notifications`, { cookie: danCookie })
    assert.equal(afterRemove.json.channels.length, 0)

    // Keep createCommentStore referenced check clean
    assert.equal(typeof createCommentStore, 'function')
  } finally {
    await app.locals.close()
    await new Promise((resolve) => server.close(resolve))
    await sink.close()
    await smtp.close()
    db.close()
  }
})
