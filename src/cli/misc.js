// `shapewall github` and `shapewall doctor`.

import path from 'node:path'
import { getBoard, loadConfig } from '../config.js'
import { assertNotEngineBoard, boardHome } from './board-home.js'
import { ENGINE_TOKEN } from '../engine-target.js'

// --agent-acp "CMD": the agent command, or null. A bare --agent-acp (no
// command) is a mistake worth saying, not an empty command.
export function acpFlag(flags) {
  const value = flags['agent-acp']
  if (value === undefined) return null
  if (typeof value !== 'string' || !value.trim()) throw new Error('--agent-acp needs the agent command, e.g. --agent-acp "codex-acp"')
  return value
}

export async function github(positional, flags, out) {
  const action = positional[0]
  if (action === 'app-setup') {
    const { APP_ID_VAR, APP_PRIVATE_KEY_FILE_VAR, runGithubAppSetup, shellQuote } = await import('../github-app.js')
    const port = flags.port === undefined ? 0 : Number(flags.port)
    if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('--port must be a port number')
    let boardUrl = null
    const envApiUrl = String(process.env.SHAPEWALL_GITHUB_API_URL || '')
      .trim()
      .replace(/\/+$/, '')
    let apiUrl = envApiUrl || 'https://api.github.com'
    try {
      const cfg = loadConfig(flags.config)
      boardUrl = cfg.boardUrl || null
      if (!envApiUrl && cfg.github?.apiUrl) {
        const cfgApi = String(cfg.github.apiUrl).trim().replace(/\/+$/, '')
        if (cfgApi !== 'https://api.github.com') {
          throw new Error(
            `The config sets github.apiUrl to ${cfgApi}. Confirm it by setting SHAPEWALL_GITHUB_API_URL=${cfgApi} in your environment before running app-setup.`,
          )
        }
      }
    } catch (error) {
      if (error?.message?.includes('SHAPEWALL_GITHUB_API_URL')) throw error
      /* app-setup works without a local shapewall.config.json */
    }
    const result = await runGithubAppSetup({
      org: flags.org || null,
      name: flags.name || 'Shapewall Bot',
      port,
      apiUrl,
      boardUrl,
      out,
    })
    if (flags.json) {
      out(JSON.stringify(result, null, 2))
      return
    }
    out(`\nCreated GitHub App "${result.slug}[bot]" (id ${result.id}).`)
    out(`Private key saved (0600): ${result.keyFile}`)
    out(`\n1. Install the app on your repository:\n   ${result.installUrl}`)
    out(`\n2. Export these environment variables where your agent runs:`)
    out(`   export ${APP_ID_VAR}=${result.id}`)
    out(`   export ${APP_PRIVATE_KEY_FILE_VAR}=${shellQuote(result.keyFile)}`)
    return
  }
  const config = loadConfig(flags.config)
  const { createIssue, engineGithubStore, linkPull, localGithubStore, syncGithub } = await import('../github.js')
  // Once the solo engine holds the project, the links are its comments' (2.0.0, R5d): main() points flags at the
  // engine (src/cli/engine-mode.js, started for this command when it does not run). This command still asks GitHub
  // itself, with this machine's token; the engine only keeps what it found. Its sync state is in the engine's folder.
  let store
  if (typeof flags[ENGINE_TOKEN] === 'string') {
    const { createRemote, remoteSettings } = await import('../remote/remote.js')
    const home = (await boardHome(config)).config
    store = engineGithubStore(createRemote(remoteSettings(flags)), config, { syncFile: path.join(home.outputDir, 'github-sync.json') })
  } else {
    // An engine board reached some other way (an explicit --remote): never the 1.x files, which are not the board.
    await assertNotEngineBoard(config, 'shapewall github', 'Run it without --remote: it goes to the solo engine of this folder.')
    store = localGithubStore(config)
  }
  const print = (value, line) => out(flags.json ? JSON.stringify(value, null, 2) : line)
  if (action === 'issue') {
    const id = positional[1]
    if (!id) throw new Error('usage: shapewall github issue COMMENT_ID')
    const board = getBoard(config, flags.board)
    const result = await createIssue(config, { boardId: board.id, commentId: id, store })
    print(
      result,
      `${result.created ? 'Opened' : 'Already has'} issue #${result.issue.number} for comment #${result.comment.id}: ${result.issue.url}`,
    )
    return
  }
  if (action === 'link') {
    const [, id, pr] = positional
    if (!id || !pr) throw new Error('usage: shapewall github link COMMENT_ID PR (12, #12 or the pull request URL)')
    const board = getBoard(config, flags.board)
    const result = await linkPull(config, { boardId: board.id, commentId: id, pr, store })
    const merged = result.merged ? '; it has merged, so the comment is resolved' : ''
    print(result, `Linked pull request #${result.pull.number} [${result.pull.state}] to comment #${result.comment.id}${merged}`)
    return
  }
  if (action === 'sync') {
    const result = await syncGithub(config, { log: out, store })
    const lines = [`Read ${result.scanned} pull request${result.scanned === 1 ? '' : 's'} of ${result.repo}`]
    for (const item of result.linked) lines.push(`  linked #${item.pull} [${item.state}] to comment ${item.board}/${item.comment}`)
    for (const item of result.merged) lines.push(`  resolved comment ${item.board}/${item.comment} (pull request #${item.pull} merged)`)
    for (const item of result.skipped) lines.push(`  skipped comment ${item.board}/${item.comment} named by #${item.pull}: ${item.reason}`)
    if (!result.linked.length && !result.skipped.length) lines.push('  nothing new')
    print(result, lines.join('\n'))
    return
  }
  throw new Error('usage: shapewall github issue|link|sync|app-setup')
}

export async function doctor(flags, out) {
  const { chromiumInstalled, formatDoctor, installBrowser, installBrowserNote, runDoctor } = await import('../doctor.js')
  if (flags['install-browser']) {
    out(installBrowserNote(await chromiumInstalled()))
    const code = await installBrowser()
    if (code !== 0) throw new Error('the browser download failed (see above)')
  }
  // No --port: the port serve would use (the one this project last served on, else the default).
  const port = flags.port === undefined ? null : Number(flags.port)
  if (port !== null && (!Number.isInteger(port) || port < 1 || port > 65535)) throw new Error('--port must be a port number')
  // --install-browser works anywhere (the demo runs it in the Shapewall clone): no config is a skip there.
  const report = await runDoctor({
    configFile: flags.config,
    port,
    launch: !flags['no-launch'],
    acp: acpFlag(flags),
    configOptional: Boolean(flags['install-browser']),
  })
  out(flags.json ? JSON.stringify(report, null, 2) : formatDoctor(report))
  return report.ok ? 0 : 1
}
