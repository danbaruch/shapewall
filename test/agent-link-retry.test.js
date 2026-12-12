import { test } from 'node:test'
import assert from 'node:assert/strict'
import { runAgentLink } from '../src/remote/agent-link.js'

test('a queued comment retries transient turn and scan failures without another link event', async () => {
  const controller = new AbortController()
  let opens = 0,
    scans = 0,
    links = 0
  const timer = setTimeout(() => controller.abort(), 3000)
  try {
    await runAgentLink({
      origin: 'https://wall.example.com',
      token: 'fixture',
      hello: { kind: 'claude', version: '1.4.0', machine: 'fixture', maxTurns: 1 },
      backend: { close() {}, stop() {} },
      signal: controller.signal,
      limits: { commentRetryMs: 15 },
      remote: {
        project: async () => {
          if (++scans === 2) throw new Error('offline')
          if (scans === 3) throw Object.assign(new Error('rate limited'), { status: 429, retryAfterMs: 30 })
          return { boards: [{ id: 'demo' }] }
        },
        comments: async () => ({ comments: [{ id: 1, agentId: 'agent', agentStatus: 'queued', dispatchable: true }] }),
        setAgentStatus: async () => {
          controller.abort()
        },
      },
      fetchImpl: async (url, options) => {
        if (url.endsWith('/hello')) return Response.json({ agent: { id: 'agent' } })
        if (url.endsWith('/link')) {
          links++
          return new Response(
            new ReadableStream({
              start(stream) {
                options.signal.addEventListener('abort', () => stream.close(), { once: true })
              },
            }),
            { headers: { 'content-type': 'text/event-stream' } },
          )
        }
        if (url.endsWith('/work')) return Response.json({ turns: [] })
        if (url.endsWith('/turns')) return ++opens === 1 ? Response.json({}, { status: 503 }) : Response.json({})
        throw new Error('unexpected call')
      },
    })
    assert.equal(links, 1)
    assert.equal(scans, 4)
    assert.equal(opens, 2)
  } finally {
    clearTimeout(timer)
    controller.abort()
  }
})
