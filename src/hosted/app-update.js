// "Update available" on a team server (`shapewall hosted`) and in the solo
// engine's Console: a read-only status (a hosted server is updated by its
// operator: back up, install, restart; docs/updates.md).
//
// GET /api/app-update (the Console, a signed-in session) and, on a team
// server, GET /w/:ws/p/:pid/api/app-update (a board) answer the same shape
// as a local board's status (src/update/routes.js), with `release` for a
// workspace's owners and admins only.
import { roleAtLeast } from '../shared/permissions.js'
import { workspacesForUser } from './tenancy.js'
import { runningVersion } from '../update/routes.js'

const MANUAL = 'Updates are installed by the person who runs this server.'

export function mountHostedUpdateStatus({ consoleApi = null, boardApi = null, db, env = process.env, releaseCheck }) {
  const current = runningVersion(env)
  const adminAnywhere = (userId) => workspacesForUser(db, userId).some((item) => roleAtLeast(item.role, 'admin'))
  const status = (admin) => {
    if (admin) releaseCheck.refresh()
    return {
      current,
      reason: MANUAL,
      release: admin ? { ...releaseCheck.view(), install: 'hosted' } : null,
    }
  }
  consoleApi?.get('/app-update', (req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    res.json(status(Boolean(req.user?.id) && adminAnywhere(req.user.id)))
  })
  boardApi?.get('/app-update', (req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    res.json(status(Boolean(req.user?.id) && !req.guest && roleAtLeast(req.role, 'admin')))
  })
}
