// Local owner only. Preview -> one confirmation -> running -> released.
// A second preview replaces the first. Nothing in the project or request
// can add an editor, pass arguments to one, or enable the route.
import { randomUUID } from 'node:crypto'
import { soloOwnerHere } from './owner.js'
import { preparePinFix } from '../../cli/agent-fix.js'

const supported = new Set(['codex', 'claude', 'antigravity', 'goose', 'retry'])
export function pinReviewQueue() {
  let pending = null,
    active = null,
    closed = false
  return {
    busy: () => closed || Boolean(active),
    offer(session, plan) {
      if (closed || active) return null
      const review = randomUUID()
      pending = { session, review, plan, until: Date.now() + 120000 }
      return review
    },
    confirm(session, review) {
      if (closed || active || !pending || pending.session !== session || pending.review !== review || pending.until <= Date.now())
        return null
      const { plan } = pending
      pending = null
      const controller = new AbortController()
      const done = Promise.resolve()
        .then(() => plan.run(controller.signal))
        .finally(() => {
          active = null
        })
      active = { controller, done }
      return done
    },
    async close() {
      closed = true
      pending = null
      active?.controller.abort()
      await active?.done.catch(() => {})
    },
  }
}

export function mountPinEditor(deps, capture) {
  const { solo, boardApi, publicOrigin } = deps
  if (
    !capture ||
    !boardApi ||
    !solo?.pinEditor ||
    solo.signIn !== 'local' ||
    solo.readOnly ||
    !solo.chat ||
    !solo.allowCapture ||
    !deps.localGate
  )
    return null
  const owner = soloOwnerHere(deps)
  const allowed = (req) => req.auth?.session?.via === 'local' && Boolean(req.auth.session.hash) && owner(req)
  const queue = pinReviewQueue()
  boardApi.get('/info', (req, res, next) => {
    if (allowed(req)) {
      const json = res.json.bind(res)
      res.json = (body) => json(res.statusCode === 200 ? { ...body, localPinEditor: true } : body)
    }
    next()
  })
  const fail = (res, status, message) => res.status(status).json({ error: { code: 'pin_editor', message } })
  const guard = (req, res, next) => {
    if (!allowed(req) || req.headers.origin !== publicOrigin || !req.is('application/json'))
      return fail(res, 403, 'Only the owner on this machine can run a local fix.')
    if (queue.busy()) return fail(res, 409, 'A local fix is already running. Wait for it to finish.')
    next()
  }
  boardApi.post('/pin-editor/review', guard, async (req, res) => {
    const { board, id, agent } = req.body || {}
    if (
      !supported.has(agent) ||
      !Number.isSafeInteger(id) ||
      id < 1 ||
      typeof board !== 'string' ||
      !board ||
      !solo.config.boards.some((b) => b.id === board)
    )
      return fail(res, 400, 'Choose a local agent and a page comment.')
    try {
      const plan = await preparePinFix(
        id,
        { config: solo.configPath, board, agent, retry: agent === 'retry' },
        solo.env || process.env,
        (line) => {
          if (/^MCP get_comment (completed|failed)$/.test(line)) deps.log?.(line)
        },
        { dir: solo.config.dir, origin: publicOrigin, recapture: capture.recapture },
      )
      const review = queue.offer(req.auth.session.hash, plan)
      if (!review) return fail(res, 409, 'A local fix is already running.')
      res.json({ review, name: plan.name, dir: plan.dir, task: JSON.parse(plan.task) })
    } catch {
      fail(res, 409, 'Check that you own this open pin and the agent is installed outside the project. You can still use the terminal.')
    }
  })
  boardApi.post('/pin-editor/run', guard, async (req, res) => {
    const done = queue.confirm(req.auth.session.hash, req.body?.review)
    if (!done) return fail(res, 409, 'This review expired. Review the pin again.')
    try {
      await done
      res.json({ ok: true })
    } catch {
      fail(res, 409, 'The fix could not finish. Check the latest pin and your files before retrying.')
    }
  })
  return queue
}
