// `shapewall watch`: hand each new open comment to an agent.

import fs from 'node:fs'
import { agentHandles } from '../agent/triggers.js'
import { findConfigFile, loadConfig } from '../config.js'
import { ENGINE_TARGET } from '../engine-target.js'
import { assertNotEngineBoard } from './board-home.js'
import { mentionFlag, startNotifier } from './notify.js'
import { durationFlag } from './duration.js'

export async function watch(flags, out, err) {
  const isRemote = flags.remote !== undefined || Boolean(process.env.SHAPEWALL_REMOTE)
  const config = isRemote ? null : loadConfig(flags.config)
  // A local watch writes the local store: not on an engine project.
  if (config) {
    await assertNotEngineBoard(config, 'shapewall watch', 'Run it without SHAPEWALL_NO_ENGINE, or start shapewall serve.')
  }
  const { watchComments } = await import('../watch.js')
  const number = (name, fallback) => {
    if (flags[name] === undefined) return fallback
    const value = Number(flags[name])
    if (!Number.isFinite(value) || value <= 0) throw new Error(`--${name} must be a positive number`)
    return value
  }
  // --timeout: 60 minutes unless given; a bare number is minutes, as in 0.x.
  const timeoutMs =
    flags.timeout === undefined ? 60 * 60000 : durationFlag(flags.timeout, { flag: 'timeout', unit: 'm', min: 1000, max: 7 * 24 * 3600000 })
  if (flags.all && flags.mention) throw new Error('--all and --mention cannot be used together')
  const mention = mentionFlag(flags.mention)
  const all = Boolean(flags.all)
  const controller = new AbortController()
  const stop = () => controller.abort()
  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)
  const notifier = config ? await startNotifier(config, err) : null
  // The board's recapture worker (watch --remote): stopped in the finally, whatever ends the watch.
  let recapture = null
  try {
    if (isRemote) {
      if (flags.recapture) throw new Error('--recapture works with local --exec only')
      // This project's solo engine (engine-mode.js set the remote): --no-claim looks there as on a 1.x board.
      const engine = Boolean(flags[ENGINE_TARGET])
      if (flags['no-claim'] && !engine)
        throw new Error("--no-claim works on this project's board only (its solo engine or a 1.x board), not with --remote")
      const { createRemote, remoteSettings } = await import('../remote/remote.js')
      const { remoteBoard } = await import('../remote/cli.js')
      const { watchRemote } = await import('../remote/remote-watch.js')
      const settings = remoteSettings(flags)
      const remote = createRemote({ ...settings, watcher: true })
      const { project, boardId } = await remoteBoard(remote, flags.board)
      // A local config here (or --config) decides where the agent's files go (its outputDir).
      const local = fs.existsSync(findConfigFile(flags.config)) ? loadConfig(flags.config) : null
      // Recaptures asked for on the board (src/remote/recapture-worker.js): taken here when this folder has the
      // project and the token may push, beside the comments, unless --no-board-recapture (or --once).
      recapture =
        local && !flags['no-board-recapture'] && !flags['no-claim'] && !flags.once && project.token?.scopes?.includes('push')
          ? await startBoardRecapture(remote, local, controller.signal, err)
          : null
      if (local && !recapture && !flags['no-board-recapture'] && !flags['no-claim'] && !flags.once)
        err('Recaptures from the board are off here: this token has no "push" scope.')
      await watchRemote({
        remote,
        outputDir: local?.outputDir || null,
        boardId,
        soloEngine: engine,
        env: {
          ...process.env,
          ...(local?.file ? { SHAPEWALL_CONFIG: local.file } : {}),
          SHAPEWALL_TOKEN: !engine && flags['pass-token'] ? settings.token : '',
        },
        passToken: Boolean(flags['pass-token']),
        includeGuests: Boolean(flags['include-guests']),
        projectId: project.project.id,
        exec: typeof flags.exec === 'string' ? flags.exec : null,
        concurrency: number('concurrency', 1),
        newOnly: Boolean(flags['new-only']),
        once: Boolean(flags.once),
        mention,
        all,
        handles: agentHandles(project.agent || { name: project.token?.name }),
        claim: !(engine && flags['no-claim']),
        timeoutMs,
        signal: controller.signal,
        out,
        log: err,
      })
      return
    }
    await watchComments({
      config,
      boardId: flags.board,
      exec: typeof flags.exec === 'string' ? flags.exec : null,
      concurrency: number('concurrency', 1),
      newOnly: Boolean(flags['new-only']),
      once: Boolean(flags.once),
      mention,
      all,
      claim: !flags['no-claim'],
      recapture: Boolean(flags.recapture),
      timeoutMs,
      signal: controller.signal,
      out,
      log: err,
    })
  } finally {
    // Before anything else: no claim, report or push after the watch ended (an error, Ctrl+C or --timeout).
    await recapture?.stop()
    process.removeListener('SIGINT', stop)
    process.removeListener('SIGTERM', stop)
    if (notifier) {
      await notifier.flush(5000)
      notifier.stop()
    }
  }
}

// The recapture worker of `watch --remote`, on its own loop beside the comments. -> { stop }.
async function startBoardRecapture(remote, local, signal, err) {
  const { boardHome } = await import('./board-home.js')
  const { createRecaptureWorker, runRecaptureWorker } = await import('../remote/recapture-worker.js')
  // Once the solo engine holds the project, captures go to its folders (board-home.js), as push reads them.
  const { config } = await boardHome(local)
  const worker = createRecaptureWorker({ remote, config, log: err })
  const controller = new AbortController()
  const abort = () => controller.abort()
  signal.addEventListener('abort', abort, { once: true })
  // On by default, so it says plainly what it allows and how to turn it off.
  err(
    `Board recapture is on: members of this project can ask this machine to recapture pages of ${config.boards.map((board) => `"${board.id}"`).join(', ')} from its shapewall.config.json and push them. Turn it off with --no-board-recapture.`,
  )
  const done = runRecaptureWorker(worker, { signal: controller.signal }).catch((error) => err(`recapture: ${error.message}`))
  return {
    stop: async () => {
      signal.removeEventListener('abort', abort)
      controller.abort()
      await done
    },
  }
}
