// The solo engine's board /info (G16): the members' /info answers as on a
// team server, plus `solo: true` and `soloFeatures`, the local-only surfaces
// this engine serves (client/src/board/solo.js turns them on for the owner).
// A team server never mounts this, so its /info never carries either field.
//
// `features` is the object mountSolo fills as each surface mounts (for
// example appUpdates from update.js); it is read per request, so a surface
// mounted after this one still shows.
import { invocation } from '../../invocation.js'
import { lookupProgram } from '../../which.js'
export function mountSoloInfo(deps, features) {
  if (!deps.boardApi) return
  // Presence on PATH says nothing about sign-in. Never start a CLI from a web request.
  const clients = Object.entries({ codex: 'codex', claude: 'claude', antigravity: 'agy', goose: 'goose' })
    .filter(([, bin]) => lookupProgram(bin)?.runnable)
    .map(([key]) => key)
  deps.boardApi.get('/info', (req, res, next) => {
    const json = res.json.bind(res)
    res.json = (body) => {
      if (res.statusCode !== 200 || !body || typeof body !== 'object' || Array.isArray(body)) return json(body)
      return json({
        ...body,
        solo: true,
        soloFeatures: { ...features },
        ...(body.role === 'owner' && !body.guest && !body.public
          ? { localClients: clients, localUseNpx: ['local', 'npx'].includes(invocation().how) }
          : {}),
      })
    }
    next()
  })
}
