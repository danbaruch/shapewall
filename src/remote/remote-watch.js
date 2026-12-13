// `shapewall watch --remote`: the watch loop against a hosted board. Same
// contract as the local watch (src/watch.js): each new open comment is
// claimed once (working for --exec, queued for stdout, compare-and-set on the
// server), then printed as one JSON line or handed to --exec on stdin, in
// the same { trust, note, board, comment } shape; working while it runs,
// done on exit 0 with a reply from the agent (the same rule as locally),
// needs-human otherwise, unless the agent set a status itself.
//
// Differences: it polls the token API instead of watching a file, and the
// screenshot and live HTML of each comment are downloaded next to its JSON
// (<outputDir>/remote/<project>/<board>/agent/, .shapewall by default), so SHAPEWALL_SCREENSHOT is a
// local path like it is locally. Several watchers on different machines are
// safe; the server's compare-and-set decides who gets a comment.
//
// The --exec command does not get SHAPEWALL_TOKEN (the agent it runs reads
// untrusted comment text) unless `passToken` (--pass-token) says so. Ids from
// the server are checked before they become file names.

import { NO_ENGINE_VAR } from '../engine-target.js'
import { isAgentAuthored } from '../agent/triggers.js'
import { commentMentions } from '../mentions.js'
import { watchCapabilities, writeCapabilitiesFile } from '../agent/watch-capabilities.js'
import fs from 'node:fs'
import path from 'node:path'
import { runWatchCommand } from '../watch-command.js'
import { ID_RE } from '../config.js'
import { ID_PATTERNS } from './ids.js'
import { findProgram, splitCommand } from '../watch.js'
import { RemoteError } from './remote.js'
import { remoteBoardRef, untrustedJson } from '../feedback.js'

const validCommentId = (id) => Number.isSafeInteger(id) && id > 0

// A hosted claim ends when its token has not called for 10 minutes
// (src/hosted/claim-sweep.js). An agent command can run for an hour without
// calling, so the watcher reads the comment this often while it runs: any
// call of the token moves the claim's heartbeat on.
export const REMOTE_HEARTBEAT_MS = 2 * 60_000

// Files under <outputDir>/remote/ are written without following a symlink, so
// a project that plants agent/comment-1.png -> ~/.bashrc cannot have server
// bytes (a pushed live HTML, a comment) written there.
const WRITE_FLAGS = fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_TRUNC | (fs.constants.O_NOFOLLOW || 0)

export async function watchRemote({
  remote,
  boardId,
  projectId,
  exec = null,
  concurrency = 1,
  newOnly = false,
  once = false,
  mention = null,
  // false (default): only comments that mention @agent (or one of `handles`)
  // or were explicitly sent to an agent on the board. true (--all): every open
  // dispatchable comment, tagged or not.
  all = false,
  handles = null,
  pollMs = 3000,
  timeoutMs = 60 * 60 * 1000,
  signal = null,
  cwd = process.cwd(),
  out = (line) => process.stdout.write(`${line}\n`),
  log = (line) => process.stderr.write(`${line}\n`),
  env = process.env,
  passToken = false,
  soloEngine = false,
  // Guest comments (from share links) are untrusted and never start the
  // command unless asked for (--include-guests).
  includeGuests = false,
  heartbeatMs = REMOTE_HEARTBEAT_MS,
  // The local project's output folder (its config's outputDir), else .shapewall here.
  outputDir = null,
  // false (`watch --no-claim`, on this project's solo engine): only looks, as the local watch does. Every open
  // comment agents may get (dispatchable: what a claiming watch would take) is printed or run once per process
  // (again when reopened), and no agent status or reply is written.
  claim = true,
}) {
  if (!ID_PATTERNS.project.test(String(projectId || ''))) throw new Error('the server sent an invalid project id')
  if (!ID_RE.test(String(boardId || ''))) throw new Error('the server sent an invalid board id')
  if (signal?.aborted) return
  const childEnv = { ...env, SHAPEWALL_WATCH_CHILD: '1' }
  delete childEnv.SHAPEWALL_WATCH_ENGINE
  // An explicit remote overrides local engine discovery. A trusted solo wrapper
  // should discover this project's board, never an ambient hosted credential.
  if (soloEngine) {
    if (passToken && claim) childEnv.SHAPEWALL_WATCH_ENGINE = '1'
    delete childEnv.SHAPEWALL_REMOTE
    delete childEnv.SHAPEWALL_TOKEN
  }
  if (!passToken) {
    delete childEnv.SHAPEWALL_TOKEN
    // Nor the solo engine's own tokens, through a `shapewall` command in the project folder (engine-mode.js).
    childEnv[NO_ENGINE_VAR] = '1'
  }
  if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 4) throw new Error('--concurrency must be 1 to 4')
  let argv = null
  if (exec) {
    argv = splitCommand(exec)
    const program = findProgram(argv[0], env)
    if (!program) throw new Error(`--exec: "${argv[0]}" is not an executable on PATH`)
    argv[0] = program
  }
  const agentDir = path.join(outputDir || path.join(cwd, '.shapewall'), 'remote', projectId, boardId, 'agent')
  fs.mkdirSync(agentDir, { recursive: true })
  // The board as the server names it ({ id, title, baseUrl }), from the
  // last list; every comment handed out carries it.
  let board = { id: boardId, title: null, baseUrl: null }
  const watchHandles = mention
    ? null
    : all
      ? null
      : Array.from(
          new Set([
            'agent',
            ...(Array.isArray(handles) ? handles : [])
              .map((h) =>
                String(h || '')
                  .replace(/^@/, '')
                  .toLowerCase(),
              )
              .filter(Boolean),
          ]),
        )
  const addressedToWatcher = (item) => {
    if (!watchHandles) return true
    if (item.sentToAgent === true) return true
    const found = commentMentions(
      {
        body: item.authorGuest ? '' : item.body,
        replies: (item.replies || []).filter((reply) => !reply.guest && !reply.authorGuest),
      },
      { people: true },
    )
    return watchHandles.some((handle) => found.includes(handle))
  }
  const list = async () => {
    const report = await remote.comments(boardId, { status: 'open', mention, guests: includeGuests, signal })
    board = remoteBoardRef(boardId, report)
    // Never an agent's own comment (src/agent/triggers.js), --guests or not.
    return report.comments.filter((item) => (includeGuests || !item.authorGuest) && !isAgentAuthored(item) && addressedToWatcher(item))
  }
  const handOut = (item) => untrustedJson({ board, comment: item })
  let baseline = 0
  if (newOnly) {
    try {
      const { comments } = await remote.comments(boardId, { status: 'all', guests: true, signal })
      baseline = Math.max(0, ...comments.map((item) => item.id))
    } catch (error) {
      if (signal?.aborted) return
      throw error
    }
  }
  // SIGINT can arrive while the initial baseline request is in flight,
  // before the loop's abort listener is installed.
  if (signal?.aborted) return
  const running = new Map()
  const lifetime = new AbortController()
  // Allow a final status update after cancellation, even if the command took
  // the full TERM grace to stop. An unreachable server cannot hold up exit.
  const reporting = new AbortController()
  const reportOptions = { guests: includeGuests, signal: reporting.signal }
  let reportTimer
  let stopped = false

  const save = async (url, file) => {
    lifetime.signal.throwIfAborted()
    if (!url) return ''
    try {
      const bytes = await remote.download(url, { signal: lifetime.signal })
      lifetime.signal.throwIfAborted()
      fs.writeFileSync(file, bytes, { mode: 0o600, flag: WRITE_FLAGS })
      return file
    } catch (error) {
      lifetime.signal.throwIfAborted()
      log(`could not download ${url}: ${error.message}`)
      return ''
    }
  }

  // A hosted comment's authors are the server's word: never the owner's own here.
  const capabilitiesFile = (item) => {
    try {
      return writeCapabilitiesFile(agentDir, item.id, watchCapabilities({ config: null, env, owner: false, machine: null }))
    } catch (error) {
      log('#' + item.id + ': capabilities file not written (' + error.message + ')')
      return ''
    }
  }
  const revision = (item) => ({
    at: item.agentStatusAt ?? null,
    request: { body: item.body, editedAt: item.editedAt ?? null, reopenCount: item.reopenCount || 0 },
  })
  const runCommand = async (item, entry) => {
    if (!validCommentId(item.id)) throw new Error('the server sent an invalid comment id')
    const commentFile = path.join(agentDir, `comment-${item.id}.json`)
    const logFile = path.join(agentDir, `comment-${item.id}.log`)
    const screenshot = await save(item.files.screenshot, path.join(agentDir, `comment-${item.id}.png`))
    const liveHtml = await save(item.files.liveHtml, path.join(agentDir, `comment-${item.id}.html`))
    // The pin may have been cleared and reassigned while downloading files.
    if (claim) {
      lifetime.signal.throwIfAborted()
      const { comment } = await remote.comment(boardId, item.id, reportOptions)
      if (
        !comment ||
        comment.status !== 'open' ||
        comment.agentStatus !== 'working' ||
        (comment.agentStatusAt ?? null) !== entry.expected.at
      )
        return
    }
    const guarded = claim ? { ...reportOptions, expected: entry.expected } : reportOptions
    const localStop = new AbortController()
    const commandSignal = AbortSignal.any([lifetime.signal, localStop.signal])
    const local = { ...item, files: { ...item.files, screenshotFile: screenshot || null, liveHtmlFile: liveHtml || null } }
    const json = JSON.stringify(handOut(local), null, 2)
    fs.writeFileSync(commentFile, `${json}\n`, { mode: 0o600, flag: WRITE_FLAGS })
    const began = Date.now()
    const repliesBefore = Array.isArray(item.replies) ? item.replies.length : 0
    const logFd = fs.openSync(logFile, WRITE_FLAGS, 0o600)
    let result
    // Keeps the claim alive while the command runs (every mode: --once too). --no-claim holds no claim.
    const heartbeat = claim
      ? setInterval(() => {
          remote
            .comment(boardId, item.id, reportOptions)
            .then(({ comment }) => {
              if (
                !comment ||
                comment.status !== 'open' ||
                comment.agentStatus !== 'working' ||
                (comment.agentStatusAt ?? null) !== entry.expected.at
              )
                localStop.abort()
            })
            .catch((error) => {
              if ([401, 403, 404].includes(error.status)) localStop.abort()
              log(`#${item.id}: heartbeat failed (${error.message})`)
            })
        }, heartbeatMs)
      : null
    heartbeat?.unref?.()
    try {
      commandSignal.throwIfAborted()
      log(`#${item.id} working: ${path.basename(argv[0])} (log ${path.relative(cwd, logFile) || logFile})`)
      result = await runWatchCommand(argv, {
        cwd,
        env: {
          ...childEnv,
          SHAPEWALL_COMMENT_ID: String(item.id),
          // An agent's process (src/agent-run.js).
          SHAPEWALL_AGENT_RUN: '1',
          SHAPEWALL_BOARD: boardId,
          SHAPEWALL_PAGE_ID: item.page?.id || item.variant?.pageId || '',
          SHAPEWALL_VARIANT_ID: item.variant?.id || '',
          SHAPEWALL_PAGE_URL: item.page?.url || '',
          SHAPEWALL_VIEWPORT: item.viewport.name,
          SHAPEWALL_SCREENSHOT: screenshot,
          SHAPEWALL_LIVE_HTML: liveHtml,
          SHAPEWALL_COMMENT_FILE: commentFile,
          ...(soloEngine && passToken ? {} : { SHAPEWALL_REMOTE: remote.origin }),
          // What this machine's rules allow for it (watch-capabilities.js; not enforced by Shapewall).
          SHAPEWALL_CAPABILITIES_FILE: capabilitiesFile(item),
        },
        logFd,
        input: json,
        timeoutMs,
        signal: commandSignal,
      })
    } finally {
      clearInterval(heartbeat)
      fs.closeSync(logFd)
    }
    const seconds = Math.round((Date.now() - began) / 1000)
    if (!claim) {
      const how = result.code === 0 ? 'exit 0' : result.error ? 'could not start' : `exit ${result.code ?? result.signal}`
      log(`#${item.id} finished (${how}, ${seconds}s); --no-claim leaves its agent status alone`)
      return
    }
    let comment = null
    try {
      comment = (await remote.comment(boardId, item.id, reportOptions)).comment
    } catch (error) {
      // Only disappearance is final. Other failures go through the guarded
      // needs-human fallback instead of leaving a working claim behind.
      if (error?.status !== 404) throw error
    }
    const succeeded = !stopped && !result.timedOut && result.code === 0
    if (comment?.agentStatus === 'working' && (comment.agentStatusAt ?? null) !== entry.expected.at) return
    if (comment?.status === 'open' && comment.agentStatus === 'needs-human' && succeeded) {
      // Handed to a person while the command ran (the server's claim sweep,
      // or the agent asked): the status is a person's now and is left as it
      // is, but the thread says the run did finish, so it does not read as a
      // failure.
      await remote
        .reply(boardId, item.id, {
          body: `The agent command finished (exit 0, ${seconds}s) after this comment was handed to a person. Check what it changed on the machine that ran it, then resolve the comment or send it to an agent again.`,
          ...reportOptions,
          expected: { ...entry.expected, at: comment.agentStatusAt ?? null },
        })
        .catch((error) => log(`#${item.id}: could not reply (${error.message})`))
    }
    if (!comment || comment.agentStatus !== 'working' || comment.status !== 'open') {
      log(
        `#${item.id} finished in ${seconds}s, agent status ${comment?.agentStatus || 'cleared'}${comment?.status === 'resolved' ? ', resolved' : ''}`,
      )
      return
    }
    // Exit 0 is "done" only with a reply from the agent, as locally
    // (watch.js): a silent exit 0 is for a person to look at. An agent
    // without the token (no --pass-token) cannot reply, so it needs one.
    const replied = (comment.replies || []).slice(repliesBefore).some(isAgentAuthored)
    if (succeeded && replied) {
      await remote.setAgentStatus(boardId, item.id, 'done', { ...guarded, onlyFrom: ['working'] })
      log(`#${item.id} done (exit 0, ${seconds}s)`)
      return
    }
    const why = stopped
      ? 'shapewall watch stopped while the agent command was running'
      : result.timedOut
        ? `the agent command ran past the ${Math.round(timeoutMs / 60000)} minute timeout and was stopped`
        : result.error
          ? `the agent command could not start (${result.error.code || result.error.message})`
          : result.code === 0
            ? 'the command exited successfully but this run did not confirm completion. Check the thread and your files before retrying'
            : `the agent command exited with ${result.code === null ? `signal ${result.signal}` : `code ${result.code}`}`
    await remote.reply(boardId, item.id, { body: `Needs a person: ${why}. The log is on the machine that ran it.`, ...guarded })
    await remote.setAgentStatus(boardId, item.id, 'needs-human', { ...guarded, onlyFrom: ['working'] })
    log(`#${item.id} needs-human: ${why}`)
  }

  const scan = async () => {
    const candidates = (await list())
      .filter((item) => validCommentId(item.id) && item.agentStatus === null && item.id > baseline && !running.has(item.id))
      .sort((a, b) => a.id - b.id)
    for (const candidate of candidates) {
      if (stopped || (argv && running.size >= concurrency)) break
      // A connected agent recovers queued work. Take an executable job
      // straight to working in one compare-and-set so it cannot be run twice.
      const { comment: claimed, changed } = await remote.setAgentStatus(boardId, candidate.id, argv ? 'working' : 'queued', {
        onlyFrom: [null],
        expected: revision(candidate),
        ...reportOptions,
      })
      if (!changed) continue
      if (!argv) {
        out(JSON.stringify(handOut(claimed)))
        continue
      }
      const entry = { done: null, expected: revision(claimed) }
      running.set(claimed.id, entry)
      entry.done = runCommand(claimed, entry)
        .catch(async (error) => {
          log(`#${claimed.id} error: ${error.message}`)
          // Not left queued or working for good: a person looks at it (unless the agent set a status itself).

          for (let attempt = 0; ; attempt++) {
            try {
              await remote.setAgentStatus(boardId, claimed.id, 'needs-human', {
                ...reportOptions,
                onlyFrom: ['queued', 'working'],
                expected: { at: entry.expected.at },
              })
              break
            } catch (failure) {
              if (stopped || failure?.status === 409 || failure?.status === 404 || fatalWatchError(failure)) break
              if (once && attempt >= 2) {
                terminalError = failure
                break
              }
              await pause(Math.min(30000, 500 * 2 ** Math.min(attempt, 6)))
            }
          }
        })
        .finally(() => running.delete(claimed.id))
    }
  }

  // --no-claim: every open comment agents may get, once per process (again when reopened), as id:reopenCount,
  // claiming nothing. Only a dispatchable one, as a claiming watch: never a 1.x comment that waits for the owner's
  // OK (B-20), a guest's or a member's that nobody sent, or one the owner has not approved to run. One that becomes
  // dispatchable later (the owner sent it) is handed out then.
  const handed = new Set()
  const handedKey = (item) => `${item.id}:${item.reopenCount || 0}`
  const look = async () => {
    const candidates = (await list())
      .filter((item) => item.dispatchable === true)
      .filter((item) => validCommentId(item.id) && item.id > baseline && !running.has(item.id) && !handed.has(handedKey(item)))
      .sort((a, b) => a.id - b.id)
    for (const item of candidates) {
      if (stopped || (argv && running.size >= concurrency)) break
      handed.add(handedKey(item))
      if (!argv) {
        out(JSON.stringify(handOut(item)))
        continue
      }
      const entry = { done: null }
      running.set(item.id, entry)
      entry.done = runCommand(item)
        .catch((error) => log(`#${item.id} error: ${error.message}`))
        .finally(() => running.delete(item.id))
    }
  }

  const onAbort = () => {
    if (stopped) return
    stopped = true
    lifetime.abort()
    reportTimer = setTimeout(() => reporting.abort(), 5000)
  }
  signal?.addEventListener('abort', onAbort, { once: true })
  // The wait between polls is what keeps the process alive between them
  // (nothing else is pending), so it is a normal, ref'd timer, cleared on
  // Ctrl+C.
  const pause = (ms) =>
    new Promise((resolve) => {
      const timer = setTimeout(done, ms)
      function done() {
        clearTimeout(timer)
        signal?.removeEventListener('abort', done)
        resolve()
      }
      signal?.addEventListener('abort', done, { once: true })
    })
  let failures = 0
  // The last scan's error: --once reports it instead of exiting as if nothing were open.
  let terminalError = null
  let scanError = null
  try {
    if (!once)
      log(
        `Watching hosted board "${boardId}" for ${
          mention
            ? `@${mention} comments`
            : all
              ? 'all open comments'
              : `${watchHandles.map((handle) => `@${handle}`).join(' / ')} and sent comments`
        } (every ${Math.round(pollMs / 1000)}s). Ctrl+C stops.`,
      )
    for (;;) {
      try {
        await (claim ? scan() : look())
        failures = 0
        scanError = null
      } catch (error) {
        // A refused token, a missing scope or a board that is gone will not
        // fix itself: stop with an error (non-zero exit). Anything else (the
        // network, a restart) is retried on the next poll.
        if (stopped) break
        if (fatalWatchError(error)) throw error
        failures += 1
        scanError = error
        log(`watch: ${error.message}${failures > 1 ? ` (${failures} times in a row, still trying)` : ''}`)
      }
      if (once) {
        if (scanError || terminalError) throw scanError || terminalError
        if (!running.size || stopped) break
        await Promise.race([...running.values()].map((entry) => entry.done))
        continue
      }
      if (stopped) break
      const began = Date.now()
      const changed = remote.waitForChange
        ? await remote.waitForChange({ signal, timeoutMs: Math.max(pollMs, 60000), connectTimeoutMs: pollMs })
        : false
      if (!changed && !stopped) await pause(Math.max(0, pollMs - (Date.now() - began)))
      if (stopped) break
    }
  } finally {
    onAbort()
    signal?.removeEventListener('abort', onAbort)
    try {
      await Promise.all([...running.values()].map((entry) => entry.done))
    } finally {
      clearTimeout(reportTimer)
    }
  }
}

// Errors from the server that polling again cannot fix.
export function fatalWatchError(error) {
  if (!(error instanceof RemoteError)) return false
  if (error.status === 401) return true
  if (error.status === 403 && ['missing_scope', 'forbidden'].includes(error.code)) return true
  return error.status === 404 && ['unknown_board', 'unknown_project'].includes(error.code)
}
