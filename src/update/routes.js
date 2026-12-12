// Installation updates are an explicit operator capability. Shapewall never
// downloads or executes an updater unless its installer provides a helper.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawn } from 'node:child_process'
import express from 'express'
import { sameOriginWrite, settingsRefusal, settingsTokenOk } from '../agent/settings-routes.js'
import { createRateLimiter } from '../shared/ratelimit.js'
import { tokenEquals } from '../tokens.js'
import { createReleaseCheck } from './release-check.js'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const PACKAGE = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'))
const MAX_OUTPUT = 65536
const VERSION = /^[0-9A-Za-z][0-9A-Za-z.+-]{0,79}$/
const REVISION = /^[a-f0-9]{7,40}$/i
const MANUAL = 'Updates are managed by the person who installed Shapewall.'
const UPDATE_TOKEN_MIN = 32
const UPDATE_TOKEN_FAILS = { limit: 10, windowMs: 15 * 60_000 }

function revision(value) {
  return typeof value === 'string' && REVISION.test(value) ? value.toLowerCase() : null
}

export function runningVersion(env = process.env) {
  let metadata
  for (const file of ['dist/client/build-info.json', 'build-info.json']) {
    try {
      metadata = JSON.parse(fs.readFileSync(path.join(ROOT, file), 'utf8'))
      if (revision(metadata?.revision)) break
    } catch {
      metadata = null
    }
  }
  return { version: PACKAGE.version, revision: revision(env.SHAPEWALL_BUILD_REVISION) || revision(metadata?.revision) }
}

// How this copy was installed, for the update steps the dialog shows:
// 'npm' (a project's node_modules, or npx), 'git' (a clone), else 'npm'.
// The solo engine says 'hosted' itself.
export function installType(root = ROOT) {
  if (root.split(path.sep).includes('node_modules')) return 'npm'
  return fs.existsSync(path.join(root, '.git')) ? 'git' : 'npm'
}

const ANSWER_PREFIX = 'shapewall-update-'
const STALE_ANSWER_MS = 24 * 3_600_000

// Answer folders an earlier process left behind (it stopped or crashed
// before removing its own): this user's, more than a day old (no apply runs
// that long), plain folders only. Never follows a link. Best effort.
export function removeStaleAnswerFolders({ tmp = os.tmpdir(), now = Date.now(), uid = process.getuid?.() } = {}) {
  let names = []
  try {
    names = fs.readdirSync(tmp)
  } catch {
    return 0
  }
  let removed = 0
  for (const name of names) {
    if (!name.startsWith(ANSWER_PREFIX)) continue
    const dir = path.join(tmp, name)
    try {
      const stat = fs.lstatSync(dir)
      if (!stat.isDirectory() || (Number.isInteger(uid) && stat.uid !== uid) || now - stat.mtimeMs < STALE_ANSWER_MS) continue
      fs.rmSync(dir, { recursive: true, force: true })
      removed += 1
    } catch {
      /* gone, or not ours */
    }
  }
  return removed
}

// A private file for an apply helper's answer (0600, in a 0700 folder):
// fd for the child, release() closes this process's write copy, read(max)
// returns the text or null when it is longer than max bytes, remove()
// deletes it. The answer is read through a descriptor opened on the file
// this process made, never by its name again: whatever stands at that path
// later (replaced, a link) is never read.
function answerFile() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), ANSWER_PREFIX))
  const file = path.join(dir, 'answer')
  let fd = fs.openSync(file, 'wx', 0o600)
  let readFd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0))
  if (!fs.fstatSync(readFd).isFile() || fs.fstatSync(readFd).ino !== fs.fstatSync(fd).ino) {
    fs.closeSync(readFd)
    fs.closeSync(fd)
    fs.rmSync(dir, { recursive: true, force: true })
    throw new Error('The update answer file could not be made safely.')
  }
  return {
    fd,
    release() {
      if (fd === null) return
      fs.closeSync(fd)
      fd = null
    },
    read(max) {
      if (readFd === null || !fs.fstatSync(readFd).isFile()) return null
      const buffer = Buffer.alloc(max + 1)
      const length = fs.readSync(readFd, buffer, 0, max + 1, 0)
      return length > max ? null : buffer.toString('utf8', 0, length)
    },
    remove() {
      this.release()
      if (readFd !== null) {
        fs.closeSync(readFd)
        readFd = null
      }
      fs.rmSync(dir, { recursive: true, force: true })
    },
  }
}

function tokenOk(req, token) {
  return tokenEquals(req.headers['x-shapewall-update-token'], token)
}

function executable(value) {
  if (typeof value !== 'string' || !path.isAbsolute(value)) return null
  try {
    if (!fs.statSync(value).isFile()) return null
    fs.accessSync(value, fs.constants.X_OK)
    return value
  } catch {
    return null
  }
}

function result(value) {
  const latest = value?.latest
  if (!latest || typeof latest.version !== 'string' || !VERSION.test(latest.version) || typeof value.updateAvailable !== 'boolean')
    throw new Error('Invalid updater response.')
  if (latest.revision !== undefined && latest.revision !== null && !revision(latest.revision)) throw new Error('Invalid updater response.')
  return {
    latest: { version: latest.version, revision: revision(latest.revision) },
    updateAvailable: value.updateAvailable,
    restartRequired: value.restartRequired === true,
  }
}

// One child per server. The installer must additionally serialize across
// processes and preserve rollback when replacing a running installation.
//
// The helper is tracked here, not with the server's capture children: an
// `apply` is replacing the installation, so nothing in Shapewall interrupts
// it. It runs in its own process group (a Ctrl-C at the terminal does not
// reach it), server shutdown waits for it (router.lifecycle), and its time
// limit reports it as stuck instead of killing it. A `check` is harmless to
// stop and is stopped on shutdown or when it runs too long.
// `owner` (optional): who is the installation owner, for a server whose
// owner proves it another way than the local settings token (the solo engine,
// src/hosted/solo/update.js: its signed-in owner on this machine). Without it,
// the owner is the local settings token holder on this machine, as before.
// The fixed update token passes either way.

// What a managed installer's service manager restarts (SHAPEWALL_UPDATE_RESTART=1): the exit code after an apply that needs a restart.
export const UPDATE_RESTART_EXIT = 75

export function appUpdateRouter({
  env = process.env,
  settingsToken = null,
  shared = false,
  readOnly = false,
  appUpdate = {},
  owner = null,
  // The solo engine only: (req) => null, or the refusal { status, code, message, extra } an owner's
  // session gets before an apply runs (the fixed core's typed confirmation; PR #53 F4).
  confirmApply = null,
  // How this copy was installed ('npm', 'git', 'hosted'); detected when unset.
  install = null,
  // The background version check (src/update/release-check.js); a test seam.
  releaseCheck = null,
} = {}) {
  // The proxy capability can replace app code: a guessable one is refused at startup.
  const updateToken = env.SHAPEWALL_UPDATE_TOKEN || null
  if (updateToken !== null && updateToken.length < UPDATE_TOKEN_MIN) {
    throw new Error(
      `SHAPEWALL_UPDATE_TOKEN must be at least ${UPDATE_TOKEN_MIN} characters (it has ${updateToken.length}). Generate one with "openssl rand -base64 32".`,
    )
  }
  // Answer folders a stopped or crashed earlier server left in the temp folder.
  removeStaleAnswerFolders()
  const router = express.Router()
  // Wrong update tokens are counted per address; past the limit, requests
  // carrying a wrong one are refused before any check (GET status says too,
  // through canUpdate). The right token always passes: behind the update
  // proxy every caller shares one address, so wrong guesses must not lock
  // out the token's holder.
  const limiter = createRateLimiter()
  const failKey = (req) => req.socket?.remoteAddress || 'unknown'
  const presented = (req) => req.headers['x-shapewall-update-token'] !== undefined
  const tokenLimited = (req, res) => {
    if (!presented(req) || tokenOk(req, updateToken)) return false
    const { ok, retryAfter } = limiter.peek('updateTokenFail', failKey(req), UPDATE_TOKEN_FAILS)
    if (ok) return false
    res.setHeader('Retry-After', String(retryAfter))
    fail(res, 429, 'update_rate_limited', 'Too many wrong update tokens. Try again later.')
    return true
  }
  const countFailure = (req) => {
    if (presented(req) && !tokenOk(req, updateToken)) limiter.hit('updateTokenFail', failKey(req), UPDATE_TOKEN_FAILS)
  }
  const current = runningVersion(env)
  const helper = executable(appUpdate.helper ?? env.SHAPEWALL_UPDATE_HELPER)
  const releases = releaseCheck || createReleaseCheck({ env, current: current.version })
  const installedAs = ['npm', 'git', 'hosted'].includes(install) ? install : installType()
  let latest = null
  let updateAvailable = false
  let checkedAt = null
  let job = null
  let restartPending = false
  // The running helper: { action, child, closed } (closed: a promise).
  let helperRun = null
  const isOwner =
    typeof owner === 'function'
      ? (req) => owner(req) === true
      : (req) => settingsTokenOk(req, settingsToken) && !settingsRefusal(req, { shared })
  const authorized = (req) => tokenOk(req, updateToken) || isOwner(req)
  const status = (req) => ({
    current,
    latest,
    updateAvailable,
    supported: Boolean(helper),
    canUpdate: Boolean(helper) && !readOnly && authorized(req),
    reason: !helper
      ? MANUAL
      : readOnly
        ? 'This board is read-only.'
        : !authorized(req)
          ? 'Open the owner link on this machine to manage updates.'
          : null,
    checkedAt,
    job,
    // The background check's answer: the installation owner's only (a
    // read-only board shows it to nobody). null for everyone else.
    release: !readOnly && authorized(req) ? { ...releases.view(), install: installedAs } : null,
  })
  const fail = (res, code, name, message, extra = {}) => res.status(code).json({ error: { ...extra, code: name, message } })

  function run(action) {
    if (action === 'check') {
      checkedAt = null
      updateAvailable = false
    }
    const active = { action, state: 'running', startedAt: new Date().toISOString(), finishedAt: null, error: null }
    job = active
    let child
    let answer = null
    let timer
    let output = ''
    let bytes = 0
    let settled = false
    let aborted = null
    let markClosed
    const entry = { action, child: null, closed: new Promise((resolve) => (markClosed = resolve)) }
    helperRun = entry
    const closed = () => {
      if (helperRun === entry) helperRun = null
      markClosed()
    }
    // An apply is never killed: past its limit (or its output cap) it is
    // reported, and stays tracked until it really exits.
    const giveUp = (message) => {
      aborted = message
      if (action === 'apply') finish(message)
      else child.kill('SIGKILL')
    }
    const finish = (error = null, value = null) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      active.finishedAt = new Date().toISOString()
      active.state = error ? 'failed' : 'succeeded'
      active.error = error
      if (value) {
        latest = value.latest
        updateAvailable = value.updateAvailable
        if (action === 'check') checkedAt = active.finishedAt
        if (action === 'apply' && value.restartRequired && typeof appUpdate.onRestart === 'function') {
          restartPending = true
          const delay = appUpdate.restartDelayMs
          const restartTimer = setTimeout(
            () => {
              try {
                appUpdate.onRestart()
              } catch {
                restartPending = false
                active.state = 'failed'
                active.error = 'Shapewall could not restart. Contact the installer.'
              }
            },
            Number.isFinite(delay) && delay >= 0 ? Math.min(delay, 1500) : 1500,
          )
          restartTimer.unref?.()
        }
      }
    }
    try {
      // No shell or request-derived arguments/environment. The helper needs
      // the actual running artifact, since a previous attempt may already
      // have switched its pointer without completing the process restart.
      // An apply writes its answer to a private file, not a pipe: if this
      // server goes away mid-apply (stopped, crashed), the helper's own
      // output must never kill it (EPIPE on a closed pipe) and leave the
      // installation half replaced. A check stays on a pipe (it is stopped
      // with the server, and its output is capped as it arrives).
      if (action === 'apply') answer = answerFile()
      child = spawn(helper, [action], {
        shell: false,
        stdio: ['ignore', answer ? answer.fd : 'pipe', 'ignore'],
        env: { ...env, SHAPEWALL_RUNNING_REVISION: current.revision || '' },
        // Its own process group: a terminal's Ctrl-C (sent to the whole
        // foreground group) must not interrupt an installation mid-replace.
        detached: action === 'apply' && process.platform !== 'win32',
      })
      entry.child = child
      if (answer) answer.release()
      const timeout = action === 'check' ? 30000 : 900000
      const configured = appUpdate[`${action}TimeoutMs`]
      timer = setTimeout(
        () =>
          giveUp(
            action === 'apply'
              ? 'The update helper is taking too long. It was not stopped: check the installation before trying again.'
              : 'The update helper timed out. Check the installation before trying again.',
          ),
        Number.isFinite(configured) && configured > 0 ? Math.min(configured, timeout) : timeout,
      )
      timer.unref?.()
      child.stdout?.on('data', (chunk) => {
        if (aborted) return
        bytes += chunk.length
        if (bytes > MAX_OUTPUT) giveUp('The update helper returned too much output.')
        else output += chunk.toString('utf8')
      })
      child.once('error', () => {
        closed()
        answer?.remove()
        finish('The update helper could not start. Contact the installer.')
      })
      child.once('close', (code) => {
        closed()
        if (answer) {
          let read = ''
          try {
            read = answer.read(MAX_OUTPUT)
          } catch {
            aborted ||= 'The update helper returned an invalid response.'
          }
          answer.remove()
          if (read === null) aborted ||= 'The update helper returned too much output.'
          else output = read
        }
        if (settled) return
        if (aborted) return finish(aborted)
        if (code !== 0) return finish('The update helper failed. Check the installation before trying again.')
        try {
          finish(null, result(JSON.parse(output)))
        } catch {
          finish('The update helper returned an invalid response.')
        }
      })
    } catch {
      answer?.release()
      answer?.remove()
      closed()
      finish('The update helper could not start. Contact the installer.')
    }
  }

  router.use((req, res, next) => {
    res.setHeader('Cache-Control', 'no-store')
    next()
  })
  router.get('/', (req, res) => {
    if (tokenLimited(req, res)) return
    countFailure(req)
    // An owner reading the status starts the day's check when one is due; the
    // answer never waits for it (the next read has the result).
    if (!readOnly && authorized(req)) releases.refresh()
    res.json(status(req))
  })
  for (const action of ['check', 'apply']) {
    router.post(`/${action}`, (req, res) => {
      if (tokenLimited(req, res)) return
      if (!authorized(req)) {
        countFailure(req)
        return fail(res, 403, 'update_forbidden', 'Only the installation owner can manage updates.')
      }
      if (!sameOriginWrite(req)) return fail(res, 403, 'update_origin', 'Manage updates from this board.')
      if (readOnly) return fail(res, 403, 'read_only', 'This board is read-only.')
      if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body) || Object.keys(req.body).length)
        return fail(res, 400, 'invalid_update_request', 'Send an empty JSON object.')
      if (!helper) return fail(res, 503, 'update_unsupported', MANUAL)
      // A helper that is still alive (an apply past its limit) keeps it busy too.
      if (job?.state === 'running' || restartPending || helperRun)
        return fail(res, 409, 'update_busy', 'An update operation is already running.')
      if (action === 'apply' && (!checkedAt || !updateAvailable))
        return fail(res, 409, 'update_not_available', 'Check for an available update first.')
      if (stopping) return fail(res, 503, 'update_stopping', 'Shapewall is stopping.')
      // Last, so the person confirms only an apply that will run. The fixed update token is the installer's own.
      const refusal = action === 'apply' && confirmApply && !tokenOk(req, updateToken) ? confirmApply(req) : null
      if (refusal) return fail(res, refusal.status, refusal.code, refusal.message, refusal.extra || {})
      run(action)
      res.status(202).json(status(req))
    })
  }
  let stopping = false
  // Server shutdown (src/server/app.js shutdownApp): stops a running check,
  // and reports an apply, which shutdown waits for.
  router.lifecycle = {
    applying: () => helperRun?.action === 'apply',
    // An apply finished that needs a restart, and the installer opted in (onRestart).
    restartPending: () => restartPending,
    stop() {
      stopping = true
      if (helperRun?.action === 'check') {
        try {
          helperRun.child?.kill('SIGTERM')
        } catch {
          /* gone */
        }
      }
    },
    // Resolves when no helper is running.
    settled: () => (helperRun ? helperRun.closed : Promise.resolve()),
  }
  return router
}
