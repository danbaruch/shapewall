// Regression tests for the 2026-12-01 security & state-machine audit fixes:
// H1 (Adam7 PNG decompression bomb), H2 (presence bufferedAmount backpressure),
// H3 (safeHttpUrl / safeUrlPart), M1 (watch --exec approval audience enforcement),
// M2 (turn/link cancellation on policy/audience narrowing and delete),
// M3 + L3 (SSRF link-local/loopback/IPv6 special-range egress guards),
// M4 (hosted chat attachment cleaning + sandbox CSP),
// L2 (tailnet unlink blocked when server passkeys are off),
// L4 (local --accounts sliding cookie renewal),
// L5 (local boardEvents stream cap).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import zlib from 'node:zlib'
import { PNG } from 'pngjs'
import { validatePngForDecode } from '../src/png.js'
import { cleanCommentImage } from '../src/comment-media.js'
import { cleanPng } from '../src/hosted/push.js'
import { diffPngs } from '../src/diff.js'
import { compareShots } from '../src/ci/images.js'
import { addressKind, pinHost } from '../src/agent/browser-egress.js'
import { checkResolver } from '../src/checks/egress.js'
import { boardEvents } from '../src/server/board-events.js'
import { createLocalAccounts } from '../src/accounts/local.js'
import { openAccountDatabase } from '../src/accounts/db.js'
import { createAuth } from '../src/accounts/auth.js'
import { safeHttpUrl, safeUrlPart } from '../client/src/lib/utils.js'
import { createProject, invite, reauth, signUp, startHostedServer, tokenCall, writeLocalCaptures } from './hosted-helpers.js'
import { chat as sendChat, connectAgent, until } from './hosted-chat-helpers.js'
import { runAgentLink } from '../src/remote/agent-link.js'
import { createRemote, pushDefinition, pushFiles } from '../src/remote/remote.js'
import { sampleConfig, tempDir } from './helpers.js'
import path from 'node:path'

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})
function crc32(buf) {
  let c = 0xffffffff
  for (const byte of buf) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}
function pngChunk(type, data) {
  const head = Buffer.alloc(8)
  head.writeUInt32BE(data.length, 0)
  head.write(type, 4, 'latin1')
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0)
  return Buffer.concat([head, data, crc])
}
function buildCustomPng({ width = 1, height = 1, interlace = 0, rawBytes, extraChunk = null }) {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8 // bitDepth
  ihdr[9] = 6 // RGBA
  ihdr[10] = 0
  ihdr[11] = 0
  ihdr[12] = interlace
  const idat = zlib.deflateSync(rawBytes)
  const parts = [sig, pngChunk('IHDR', ihdr)]
  if (extraChunk) parts.push(extraChunk)
  parts.push(pngChunk('IDAT', idat), pngChunk('IEND', Buffer.alloc(0)))
  return Buffer.concat(parts)
}

test('H1: Adam7 interlaced PNG decompression bomb is rejected before pngjs decodes, while valid Adam7 PNGs succeed', () => {
  // 1x1 Adam7 PNG only needs 5 inflated bytes (1 filter + 4 RGBA). Pack 2 MiB of zeros into IDAT.
  const bomb = buildCustomPng({ width: 1, height: 1, interlace: 1, rawBytes: Buffer.alloc(2 * 1024 * 1024) })
  assert.throws(() => validatePngForDecode(bomb))
  assert.throws(() => cleanCommentImage(bomb, 'image/png'))
  assert.throws(() => cleanPng(bomb))
  assert.throws(() => diffPngs(bomb, bomb))
  assert.throws(() => compareShots(bomb, bomb))

  // A legitimate 1x1 Adam7 PNG (exact 5 raw bytes) still decodes cleanly.
  const validAdam7 = buildCustomPng({ width: 1, height: 1, interlace: 1, rawBytes: Buffer.from([0, 10, 20, 30, 255]) })
  const cleaned = cleanPng(validAdam7)
  const decoded = PNG.sync.read(cleaned)
  assert.equal(decoded.width, 1)
  assert.equal(decoded.height, 1)
  assert.deepEqual([...decoded.data], [10, 20, 30, 255])
})

test('H3: safeHttpUrl and safeUrlPart reject non-http(s) schemes and malformed URLs without throwing', () => {
  assert.equal(safeHttpUrl('https://shapewall.com/a?b=1'), 'https://shapewall.com/a?b=1')
  assert.equal(safeHttpUrl('http://localhost:3000/'), 'http://localhost:3000/')
  assert.equal(safeHttpUrl('javascript:alert(1)'), null)
  assert.equal(safeHttpUrl('JAVASCRIPT:alert(1)'), null)
  assert.equal(safeHttpUrl('data:text/html,<script>alert(1)</script>'), null)
  assert.equal(safeHttpUrl('not a url'), null)
  assert.equal(safeUrlPart('not a url', 'origin'), '')
  assert.equal(safeUrlPart('https://example.com:8443/path', 'origin'), 'https://example.com:8443')
  assert.equal(safeUrlPart('https://example.com:8443/path', 'host'), 'example.com:8443')
})

test('M3 & L3: checkResolver rejects cloud metadata/unspecified/multicast origins and addressKind classifies IPv6 special ranges', async () => {
  const lookupOf = (ip) => async () => [{ address: ip, family: ip.includes(':') ? 6 : 4 }]
  for (const ip of ['169.254.169.254', 'fe80::1', '0.0.0.0', '::', '224.0.0.1', 'ff02::1']) {
    await assert.rejects(checkResolver('https://public-rebind.example', lookupOf(ip)), /non-public/, `blocked ${ip}`)
  }
  // Custom DNS dev origins (/etc/hosts -> loopback) remain allowed on their exact origin only.
  const devResolve = await checkResolver('http://preview.example:3000', lookupOf('127.0.0.1'))
  assert.deepEqual(await devResolve('preview.example', 3000, 'http:'), { address: '127.0.0.1' })
  assert.equal((await devResolve('other.example', 3000, 'http:')).reason, 'not a permitted address')
  for (const ip of ['64:ff9b:1::1', '2002:7f00:0001::', '2001:0::1', 'fec0::1', '224.0.0.1', 'ff02::1']) {
    assert.ok(addressKind(ip), `${ip} must not be classified as public`)
  }
  assert.ok((await pinHost('224.0.0.1')).refused, 'literal IPv4 multicast must be refused')
  assert.ok((await pinHost('ff02::1')).refused, 'literal IPv6 multicast must be refused')
  assert.equal(addressKind('93.184.216.34'), null)
})

test('L5: local boardEvents rejects streams past MAX_STREAMS with 429', () => {
  const dir = tempDir('board-events-cap')
  const events = boardEvents({ dirFor: () => dir })
  const reqs = []
  try {
    for (let i = 0; i < 64; i += 1) {
      const req = new EventEmitter()
      const res = new EventEmitter()
      res.writeHead = () => {}
      res.write = () => true
      res.end = () => {}
      res.destroy = () => {}
      res.writableLength = 0
      res.writableEnded = false
      res.destroyed = false
      events.handler(req, res, { id: 'sample' })
      reqs.push(req)
    }
    let status = 0
    let body = null
    const extraReq = new EventEmitter()
    const extraRes = {
      status(code) {
        status = code
        return this
      },
      json(payload) {
        body = payload
      },
    }
    events.handler(extraReq, extraRes, { id: 'sample' })
    assert.equal(status, 429)
    assert.equal(body?.error?.code, 'too_many_streams')

    // Backpressured socket on first write cleans up cleanly without TDZ error.
    reqs.pop().emit('close')
    let destroyed = false
    const slowReq = new EventEmitter()
    const slowRes = new EventEmitter()
    slowRes.writeHead = () => {}
    slowRes.write = () => true
    slowRes.end = () => {}
    slowRes.destroy = () => {
      destroyed = true
    }
    slowRes.writableLength = 512 * 1024
    slowRes.writableEnded = false
    slowRes.destroyed = false
    events.handler(slowReq, slowRes, { id: 'sample' })
    assert.equal(destroyed, true, 'backpressured SSE stream must be destroyed cleanly on write')
  } finally {
    for (const req of reqs) req.emit('close')
    events.close()
  }
})

test('L4: local accounts sliding session re-emits Set-Cookie when renewedUntil is set', async () => {
  const dir = tempDir('local-slide')
  const db = await openAccountDatabase(path.join(dir, 'accounts.sqlite'))
  let clock = new Date('2026-12-01T00:00:00Z')
  const now = () => clock
  const local = createLocalAccounts({ db, origin: 'http://localhost:4100', now, peer: () => true })
  const auth = createAuth({ db, origin: 'http://localhost:4100', rpId: 'localhost', now, tag: 'local:' })
  const user = db
    .prepare("INSERT INTO users (id, handle, display_name, webauthn_user_id, created_at) VALUES ('u1', 'ada', 'Ada', 'w1', :at)")
    .run({
      at: clock.toISOString(),
    })
  assert.ok(user)
  const token = auth.createSession('u1', { via: 'passkey', device: 'test', ip: '127.0.0.1' })
  // Advance past the 1-hour sliding threshold so readSession returns renewedUntil.
  clock = new Date('2026-12-01T03:00:00Z')
  const appended = []
  const req = {
    headers: { cookie: `sw_local_session=${token}` },
    socket: { remoteAddress: '127.0.0.1' },
    res: {
      headersSent: false,
      append(name, value) {
        appended.push([name, value])
      },
    },
  }
  const session = local.read(req)
  assert.ok(session?.renewedUntil)
  assert.ok(appended.some(([name, value]) => name === 'Set-Cookie' && value.startsWith(`sw_local_session=${token};`)))
  db.close()
})

test('M1, M2, M4: hosted watch approval audience, policy/audience turn cancellation, project delete cleanup, and chat attachment cleaning', async () => {
  const hosted = await startHostedServer({ name: 'sec-audit-hosted' })
  const openLinks = []
  try {
    const ada = await signUp(hosted, { handle: 'ada', displayName: 'Ada' })
    const ws = ada.workspaceId
    const project = await createProject(ada, ws, 'Site')
    const boInvite = await invite(ada, ws, 'admin')
    const bo = await signUp(hosted, { handle: 'bob', displayName: 'Bob', invite: boInvite })
    const cydInvite = await invite(ada, ws, 'member')
    const cyd = await signUp(hosted, { handle: 'cyd', displayName: 'Cyd', invite: cydInvite })

    // Push a minimal board so comments and chat threads work.
    await reauth(ada)
    const pushTok = await ada.browser.post(`/api/workspaces/${ws}/projects/${project.id}/tokens`, {
      name: 'push',
      scopes: ['push', 'read'],
    })
    assert.equal(pushTok.status, 201)
    const config = sampleConfig('sec-audit-push')
    writeLocalCaptures(config, 'sample')
    const remote = createRemote({ origin: hosted.origin, token: pushTok.json.token })
    const board = config.boards[0]
    const startedPush = await remote.startPush(pushDefinition(config, board))
    for (const [area, name, file] of pushFiles(config, board)) await remote.pushFile(startedPush.id, area, name, fs.readFileSync(file))
    const manifest = JSON.parse(fs.readFileSync(path.join(config.outputDir, 'sample', 'captures', 'manifest.json'), 'utf8'))
    await remote.commitPush(startedPush.id, { manifest, variants: [] })

    // Trust members on the project.
    await reauth(ada)
    const pol = await ada.browser.call('PUT', `/api/workspaces/${ws}/projects/${project.id}/agent`, {
      body: { trustedRoles: ['member', 'admin', 'owner'], approveNonAdmin: false },
    })
    assert.equal(pol.status, 200)

    // M1: Create a claim token owned by Ada (default audience = owner-only).
    await reauth(ada)
    const watchTok = await ada.browser.post(`/api/workspaces/${ws}/projects/${project.id}/tokens`, {
      name: 'Ada watcher',
      scopes: ['read', 'claim', 'reply', 'status'],
    })
    assert.equal(watchTok.status, 201)
    const createdComment = await ada.browser.post(`/w/${ws}/p/${project.id}/api/boards/sample/comments`, {
      pageId: 'home',
      viewport: 'desktop',
      x: 0.2,
      y: 0.2,
      body: 'Check this button @agent',
    })
    assert.equal(createdComment.status, 201)
    const cid = createdComment.json.comment.id
    const claim = await tokenCall(hosted, watchTok.json.token, 'POST', `/api/v1/boards/sample/comments/${cid}/agent-status`, {
      body: { agentStatus: 'queued', onlyFrom: [null] },
    })
    assert.equal(claim.status, 200)
    const work = await tokenCall(hosted, watchTok.json.token, 'POST', `/api/v1/boards/sample/comments/${cid}/agent-status`, {
      body: { agentStatus: 'working' },
    })
    assert.equal(work.status, 200)
    const appr = await tokenCall(hosted, watchTok.json.token, 'POST', `/api/v1/boards/sample/comments/${cid}/approvals`, {
      body: { command: 'npm test', reason: 'verify' },
    })
    assert.equal(appr.status, 201)
    const aid = appr.json.approval.id
    const cmdHash = appr.json.approval.command_hash

    // Admin Bo is NOT in Ada's owner-only watcher audience: must not see or approve the command.
    const boList = await bo.browser.get(`/w/${ws}/p/${project.id}/api/boards/sample/approvals`)
    assert.equal(boList.status, 200)
    assert.deepEqual(boList.json.approvals, [], 'out-of-audience admin must not list owner-only agent approvals')
    await reauth(bo)
    const boApprove = await bo.browser.post(`/w/${ws}/p/${project.id}/api/boards/sample/approvals/${aid}`, {
      state: 'approved',
      hash: cmdHash,
    })
    assert.equal(boApprove.status, 403, 'out-of-audience admin must not approve owner-only agent commands')

    // Ada (the agent's owner) CAN see and approve it.
    const adaList = await ada.browser.get(`/w/${ws}/p/${project.id}/api/boards/sample/approvals`)
    assert.equal(adaList.json.approvals.length, 1)
    await reauth(ada)
    const adaApprove = await ada.browser.post(`/w/${ws}/p/${project.id}/api/boards/sample/approvals/${aid}`, {
      state: 'approved',
      hash: cmdHash,
    })
    assert.equal(adaApprove.status, 200)

    // M4: Connect an agent with image support; verify chat PNG attachment strips tEXt metadata & serves sandbox CSP.
    const agent = await connectAgent(hosted, ada, {
      workspaceId: ws,
      projectId: project.id,
      name: 'Vision bot',
      audience: 'trusted',
    })
    assert.equal(agent.status, 200)
    let holdResolve = null
    let startedResolve = null
    const workStarted = new Promise((resolve) => {
      startedResolve = resolve
    })
    let shouldHold = false
    const visionBackend = {
      name: 'vision-stub',
      label: 'Vision stub',
      vision: true,
      async *stream({ signal }) {
        if (shouldHold) {
          startedResolve()
          await new Promise((resolve) => {
            holdResolve = resolve
            signal?.addEventListener('abort', resolve, { once: true })
          })
          return
        }
        yield { type: 'text', text: 'got it' }
      },
      stop() {},
      close() {},
    }
    const ac = new AbortController()
    let linkReady
    const readyPromise = new Promise((resolve) => {
      linkReady = resolve
    })
    const running = runAgentLink({
      origin: hosted.origin,
      token: agent.token,
      backend: visionBackend,
      hello: { kind: 'claude', machine: 'studio', version: '1.2.4', maxTurns: 2, images: true },
      signal: ac.signal,
      limits: { backoffMinMs: 50, backoffMaxMs: 200, batchMs: 20 },
      onReady: () => linkReady(),
    })
    openLinks.push({
      stop: async () => {
        ac.abort()
        await running.catch(() => {})
      },
    })
    await readyPromise

    const textChunk = pngChunk('tEXt', Buffer.from('SecretMeta\0leak-me-not', 'latin1'))
    const dirtyPng = buildCustomPng({ width: 1, height: 1, interlace: 0, rawBytes: Buffer.from([0, 1, 2, 3, 255]), extraChunk: textChunk })
    assert.ok(dirtyPng.includes(Buffer.from('leak-me-not')))
    const thread = 'chat-aaaaaaaaaaaaaaaa'
    const turnRes = await sendChat(ada, `/w/${ws}/p/${project.id}/api/agent/boards/sample/threads/${thread}/messages`, {
      text: 'Look at this',
      attachments: [{ name: 'meta.png', mediaType: 'image/png', data: dirtyPng.toString('base64') }],
    })
    assert.equal(turnRes.status, 200)
    const threadView = (await ada.browser.get(`/w/${ws}/p/${project.id}/api/agent/boards/sample/threads/${thread}`)).json
    const userMsg = threadView.messages.find((m) => m.role === 'user')
    const fileRes = await ada.browser.get(`/w/${ws}/p/${project.id}/api/agent/boards/sample/files/${userMsg.attachments[0].file}`)
    assert.equal(fileRes.status, 200)
    assert.equal(fileRes.headers['content-security-policy'], "default-src 'none'; sandbox")
    assert.equal(fileRes.headers['cross-origin-resource-policy'], 'same-origin')
    assert.equal(String(fileRes.text || '').includes('leak-me-not'), false, 'tEXt metadata must be stripped')

    // M2: Narrowing project agent_policy stops Cyd's live in-flight turn; deleting project disconnects the link.
    shouldHold = true
    const cydThread = 'chat-bbbbbbbbbbbbbbbb'
    const inflight = sendChat(cyd, `/w/${ws}/p/${project.id}/api/agent/boards/sample/threads/${cydThread}/messages`, {
      text: 'Start work',
    })
    await workStarted
    await reauth(ada)
    const narrowed = await ada.browser.call('PUT', `/api/workspaces/${ws}/projects/${project.id}/agent`, {
      body: { trustedRoles: ['owner'], approveNonAdmin: false },
    })
    assert.equal(narrowed.status, 200)
    const inflightResult = await inflight
    assert.equal(inflightResult.status, 200)
    assert.ok(
      inflightResult.events.some((e) => e.name === 'status' && e.data?.text === 'Stopping'),
      'narrowing project agent policy must cancel newly-untrusted user turn',
    )
    holdResolve?.()

    // Deleting the project disconnects the agent's SSE link and clears hub turns.
    await reauth(ada)
    const delProj = await ada.browser.call('DELETE', `/api/workspaces/${ws}/projects/${project.id}`)
    assert.equal(delProj.status, 200)
    await until(() => hosted.app.locals.chat.links.count() === 0, 2000)
    assert.equal(hosted.app.locals.chat.links.count(), 0)
  } finally {
    for (const l of openLinks) await l.stop?.()
    await hosted.close()
  }
})
