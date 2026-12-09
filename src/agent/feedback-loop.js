// Local owner feedback loop. Never infer page ids or commands from model prose.
import fs from 'node:fs'
import path from 'node:path'
import { addReply, claimHeld, currentVersion, getComment, setAgentStatus } from '../store.js'
import { isSetupError } from './errors.js'

const SKIP = new Set(['.git', 'node_modules', 'dist', 'build', '.next', '.cache', 'coverage', '.output', '.shapewall'])
const FILES_MAX = 30000

// Metadata only: no source text or secrets enter the model or the chat log.
// Symlinks are not followed. A bounded scan also covers terminal/native edits.
export function projectSnapshot(config) {
  const entries = new Map()
  let visited = 0
  const walk = (dir) => {
    if (path.resolve(dir) === path.resolve(config.outputDir)) return
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (++visited > FILES_MAX) return
      if (entry.isSymbolicLink() || SKIP.has(entry.name)) continue
      const file = path.join(dir, entry.name)
      try {
        if (entry.isDirectory()) walk(file)
        else if (entry.isFile()) {
          const stat = fs.statSync(file, { bigint: true })
          entries.set(path.relative(config.dir, file), `${stat.size}:${stat.mtimeNs}:${stat.ctimeNs}`)
        }
      } catch {
        /* a file may disappear while the agent works */
      }
    }
  }
  try {
    walk(config.dir)
  } catch {
    /* caller still has explicit edit events */
  }
  return { entries, incomplete: visited > FILES_MAX }
}

export function projectChanged(before, after) {
  return (
    before.incomplete ||
    after.incomplete ||
    before.entries.size !== after.entries.size ||
    [...before.entries].some(([file, stamp]) => after.entries.get(file) !== stamp)
  )
}

// What to do when the fix is not right: a plain reply does not start another
// fix, so the note names the button that does (the board's "Fix with <agent>").
export const notRightYet = (agentName) =>
  `If it is not right yet, reply with what is still wrong and choose Fix with ${String(agentName || '').trim() || 'agent'} again.`

export async function recaptureComment({ config, board, id, pageIds = [], capture = null, agentName = null, log = () => {} }) {
  const comment = getComment(config, board.id, id)
  if (String(comment.pageId).startsWith('variant:')) throw new Error('Recapture variants from the terminal before marking this fix done.')
  const ids = [...new Set([comment.pageId, ...pageIds])]
  if (ids.some((pageId) => !board.pages.some((page) => page.id === pageId))) throw new Error('Unknown page to recapture.')
  const before = currentVersion(config, board.id, comment.pageId, comment.viewport)
  const run = capture || (await import('../capture/capture.js')).runCapture
  const result = await run({ config, boardId: board.id, only: ids, log })
  if (!result.ok || result.failed) throw new Error('The recapture failed. Check the dev server and capture the page again.')
  const version = currentVersion(config, board.id, comment.pageId, comment.viewport)
  if (!version || version === before) throw new Error('The recapture did not produce a page version.')
  await addReply(config, board.id, id, {
    author: 'shapewall',
    body: comment.captureVersion
      ? `Recaptured ${ids.join(', ')}. Before and after are ready below this comment. Check the change, then resolve it. ${notRightYet(agentName)}`
      : `Recaptured ${ids.join(', ')}. This comment has no original capture for comparison. Check the updated page, then resolve it. ${notRightYet(agentName)}`,
  })
  return result
}

// Why a fix run stopped, in one plain sentence: the agent's last error (its
// first sentence, never a stack), or that the answer was stopped.
export function stopReason(reply, signal) {
  const message = String(reply?.error?.message || '')
    .split('\n')
    .map((line) => line.trim())
    .find(Boolean)
  if (message) {
    const sentence = (/^.*?[.!?](?=\s|$)/.exec(message)?.[0] || message).slice(0, 200).trim()
    return /[.!?]$/.test(sentence) ? sentence : `${sentence}.`
  }
  if (signal?.aborted || reply?.status === 'stopped') return 'The answer was stopped before it finished.'
  return 'The agent did not finish its answer.'
}

// `previousStatus`: the comment's agent status before this run claimed it.
// `claim`: the claim id the run holds (store.js local claims). Every status
// written here is made under it, so a comment that changed hands while the
// agent worked (resolved, reopened, cleared, claimed by another consumer) is
// left alone: "still working" no longer means "still mine".
export async function finishFix({
  config,
  board,
  id,
  reply,
  changed,
  capture,
  pageIds = [],
  signal,
  previousStatus = null,
  claim = null,
  agentName = null,
  log = () => {},
}) {
  const status = (value, options = {}) =>
    setAgentStatus(config, board.id, id, value, { actor: 'shapewall', ...options, ...(claim ? { claim, log } : {}) })
  // Under a claim a reply is posted only while the claim is still this run's.
  const stillMine = () => {
    if (!claim) return true
    try {
      return getComment(config, board.id, id).status === 'open' && claimHeld(config, board.id, id, claim)
    } catch {
      return false
    }
  }
  let comment
  try {
    comment = getComment(config, board.id, id)
  } catch {
    return
  }
  // The agent never got to work (not logged in, not set up, did not start):
  // nothing to review on the comment, which goes back to how it was. The
  // chat shows the error and how to fix it.
  if (!changed && !signal?.aborted && reply.status === 'error' && isSetupError(reply.error)) {
    await status(previousStatus, { onlyFrom: ['queued', 'working'] })
    return
  }
  if (signal?.aborted || reply.status !== 'done' || !changed) {
    if (comment.status === 'open' && stillMine()) {
      await addReply(config, board.id, id, {
        author: 'shapewall',
        body:
          reply.status !== 'done' || signal?.aborted
            ? `The agent stopped before the fix could be verified. ${stopReason(reply, signal)} Read its answer and try again.`
            : 'No project file changes were detected. Read the agent’s answer before continuing.',
      })
      await status('needs-human')
    }
    return
  }
  try {
    await recaptureComment({ config, board, id, capture, pageIds, agentName, log })
    if (signal?.aborted) {
      await status('needs-human')
    } else if (getComment(config, board.id, id).status === 'open' && getComment(config, board.id, id).agentStatus !== 'needs-human') {
      await status('done')
    }
  } catch (error) {
    if (!stillMine()) {
      log(`#${id}: verification failed (${error.message}), but the comment changed hands meanwhile; left it as it is.`)
      return
    }
    await addReply(config, board.id, id, {
      author: 'shapewall',
      body: `The agent changed files, but verification needs a person: ${error.message}`,
    })
    await status('needs-human')
  }
}
