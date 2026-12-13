// A board's journeys (src/hosted/board-routes.js), for every board router
// (members, share link guests, public projects). Members may create, update
// and delete board-authored journeys (stored in the board's journeys.json,
// carried across subsequent pushes by push.js); config journeys stay read-only.
// Share link guests, public visitors and workspace viewers stay read-only.
import { createJourney, deleteJourney, listJourneys, updateJourney } from '../journeys.js'
import { HttpError, fail } from './http.js'
import { roleAtLeast } from './tenancy.js'

const journeyInput = (body) => {
  const { name, steps, description } = body || {}
  return { name, steps, description }
}

export function mountJourneyRoutes(router, { withBoard, writable = false, auditOf = null, now = () => new Date() }) {
  router.get(
    '/boards/:bid/journeys',
    withBoard((req, res, ctx) => res.json({ journeys: listJourneys(ctx.config, ctx.board) })),
  )
  if (!writable) {
    router.all('/boards/:bid/journeys{/*rest}', (req, res) =>
      fail(res, 403, 'hosted_journeys', 'Only workspace members can edit journeys on this board.'),
    )
    return
  }
  const member = (req) => {
    if (!roleAtLeast(req.role, 'member'))
      throw new HttpError(403, 'forbidden', 'Viewers cannot edit journeys. Ask a member of the workspace.')
  }
  router.post(
    '/boards/:bid/journeys',
    withBoard(async (req, res, ctx) => {
      member(req)
      const journey = await createJourney(ctx.config, ctx.board, journeyInput(req.body), { now: now() })
      auditOf?.(req, 'journey_created', `${req.project.id}/${ctx.board.id}/${journey.id}`, { name: journey.name })
      res.status(201).json({ journey })
    }),
  )
  router.patch(
    '/boards/:bid/journeys/:jid',
    withBoard(async (req, res, ctx) => {
      member(req)
      const journey = await updateJourney(ctx.config, ctx.board, req.params.jid, journeyInput(req.body), { now: now() })
      auditOf?.(req, 'journey_updated', `${req.project.id}/${ctx.board.id}/${journey.id}`, { name: journey.name })
      res.json({ journey })
    }),
  )
  router.delete(
    '/boards/:bid/journeys/:jid',
    withBoard(async (req, res, ctx) => {
      member(req)
      await deleteJourney(ctx.config, ctx.board, req.params.jid)
      auditOf?.(req, 'journey_deleted', `${req.project.id}/${ctx.board.id}/${req.params.jid}`, {})
      res.json({ ok: true })
    }),
  )
}
