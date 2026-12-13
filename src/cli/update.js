// `shapewall update`: check npm for a newer Shapewall release and upgrade
// global or project npm installations directly, or print exact steps for
// git checkouts, npx, and containers.
import { spawnSync } from 'node:child_process'
import { VERSION } from './help.js'
import { detectInstallKind, planUpdate } from '../update/install-kind.js'
import { fetchLatestVersion } from '../update/release-check.js'
import { compareVersions, RELEASES_URL } from '../update/signal.js'
import { updateCachePath, writeUpdateCache } from '../update/cli-check.js'

export async function updateCommand(
  flags,
  out,
  err,
  {
    env = process.env,
    fetchImpl = globalThis.fetch,
    root = undefined,
    container = undefined,
    platform = process.platform,
    spawnImpl = spawnSync,
    cacheFile = null,
    current = VERSION,
  } = {},
) {
  let latest
  try {
    latest = await fetchLatestVersion({ env, current, fetchImpl })
  } catch (error) {
    throw new Error(`Could not check for updates: ${error.message}`, { cause: error })
  }
  writeUpdateCache(cacheFile || updateCachePath(env, platform), { latest, checkedAt: Date.now(), failedAt: null })
  const updateAvailable = compareVersions(latest, current) === 1
  const info = detectInstallKind(root, container === undefined ? undefined : { container })
  const plan = planUpdate(info, latest, { platform })

  const emitJson = (applied) =>
    out(
      JSON.stringify(
        {
          current,
          latest,
          updateAvailable,
          install: info.kind,
          npmKind: info.npmKind,
          container: info.container,
          runnable: plan.runnable,
          command: plan.command,
          note: plan.note,
          releasesUrl: RELEASES_URL,
          applied,
        },
        null,
        2,
      ),
    )

  if (!updateAvailable) {
    if (flags.json) emitJson(false)
    else out(`Shapewall ${current} is up to date.`)
    return 0
  }

  if (flags.check || flags['dry-run'] || !plan.runnable) {
    if (flags.json) {
      emitJson(false)
      return 0
    }
    out(`Update available: ${current} -> ${latest}`)
    out(`Release notes: ${RELEASES_URL}`)
    if (plan.note) out(plan.note)
    if (plan.command) out(`  ${plan.command}`)
    return 0
  }

  if (!flags.json) out(`Updating Shapewall ${current} -> ${latest} (${plan.command})...`)
  const result = spawnImpl(plan.argv[0], plan.argv.slice(1), {
    cwd: plan.cwd || undefined,
    env,
    stdio: flags.json ? 'pipe' : 'inherit',
  })
  if (result.error) throw new Error(`Could not run ${plan.argv[0]}: ${result.error.message}`)
  if (result.status !== 0) {
    if (flags.json && result.stderr) err(String(result.stderr).trim())
    throw new Error(`${plan.command} exited with status ${result.status ?? 'unknown'}`)
  }
  if (flags.json) {
    emitJson(true)
  } else {
    out(`Updated to Shapewall ${latest}. Restart any running shapewall serve, watch, agent connect, or hosted processes.`)
  }
  return 0
}
