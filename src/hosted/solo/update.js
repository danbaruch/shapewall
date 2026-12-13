// Update status on the solo engine: the board's About and updates dialog
// (client/src/components/app-update-dialog.jsx) asks `api/app-update`, which
// on a solo board is /w/:ws/p/:pid/api/app-update. It answers with the same
// router as local `shapewall serve` (src/update/routes.js), restricted to the
// engine's signed-in owner on this machine.
import { localRequest } from '../../agent/settings-routes.js'
import { appUpdateRouter } from '../../update/routes.js'
import { readSoloBinding } from './binding.js'

// The installation's owner, or false. Fails closed: no binding (or one that
// does not read), a request about another workspace or project, or a bound
// workspace with no owner or more than one (which one installed it?).
export function soloOwner(db, req) {
  if (!req.user?.id || req.guest || req.role !== 'owner') return false
  let binding
  try {
    binding = readSoloBinding(db)
  } catch {
    return false
  }
  if (!binding || req.t?.workspaceId !== binding.workspaceId || req.project?.id !== binding.projectId) return false
  const owners = db.prepare("SELECT user_id FROM memberships WHERE workspace_id = ? AND role = 'owner'").all(binding.workspaceId)
  return owners.length === 1 && owners[0].user_id === req.user.id
}

export function mountSoloUpdate(app, deps) {
  if (!deps.boardApi) return null
  const solo = deps.solo || {}
  const updates = appUpdateRouter({
    env: solo.env || process.env,
    readOnly: solo.readOnly === true,
    owner: (req) =>
      soloOwner(deps.db, req) && localRequest(req, { ownHost: deps.localGate?.host }) && (!deps.localGate || deps.localGate.admits(req)),
    install: 'hosted',
    releaseCheck: deps.releaseCheck || null,
  })
  deps.boardApi.use('/app-update', updates)
  return updates
}
