// "Update available" on a team server (`shapewall hosted`) and in the solo
// engine's Console: a read-only status, never an apply (a hosted server is
// updated by its operator: back up, install, restart; docs/updates.md).
//
// GET /api/app-update (the Console, a signed-in session) and, on a team
// server, GET /w/:ws/p/:pid/api/app-update (a board) answer the same shape
// as a local board's status (src/update/routes.js), with `release` (the
// background check, src/update/release-check.js) for a workspace's owners
// and admins only:
//   - Console: an account that is owner or admin of at least one workspace.
//   - Board: the owner or an admin of that board's workspace, signed in
//     (never a share-link guest or a public visitor; those use other routers).
// Everyone else gets `release: null`. API tokens never reach either route:
// the token API (/api/v1, /mcp) never falls through to the session routes,
// and a session route reads only the session cookie.
//
// The check itself is the server's one shared instance (createHostedApp
// makes it, and the solo engine's own update router reuses it), so the
// registry is asked at most once a day per server, whatever asks.
import { roleAtLeast } from '../shared/permissions.js'
import { workspacesForUser } from './tenancy.js'
import { runningVersion } from '../update/routes.js'

const MANUAL = 'Updates are installed by the person who runs this server.'

export function mountHostedUpdateStatus({ consoleApi = null, boardApi = null, db, env = process.env, releaseCheck }) {
  const current = runningVersion(env)
  const adminAnywhere = (userId) => workspacesForUser(db, userId).some((item) => roleAtLeast(item.role, 'admin'))
  const status = (admin) => {
    // An admin's read starts the day's check when one is due; never waits for it.
    if (admin) releaseCheck.refresh()
    return {
      current,
      latest: null,
      updateAvailable: false,
      supported: false,
      canUpdate: false,
      reason: MANUAL,
      checkedAt: null,
      job: null,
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
