// The job a connected agent's machine fetches for one chat turn (GET
// /api/v1/agent/turns/:id, src/hosted/agent-link.js): the conversation and
// the board around it, as structured data. The server quotes nothing: the
// machine wraps every piece as untrusted data itself (src/remote/agent-job.js),
// so a compromised server cannot hand it "instructions" that skip the
// quoting.
//
// What never enters a job:
//   - a share link guest's comment or reply (untrusted text from outside)
//   - a comment by someone outside the agent's audience, or one the token
//     API would hide from this agent's token (not sent to an agent, or
//     sent to another one), unless the person asking wrote it themself:
//     the open comments, the thread's own comment, and what a mention
//     stands for all go through the same check (`commentVisible`), and a
//     mention of a comment the agent may not read keeps only its number
//   - a chat message by someone outside the agent's audience: a person the
//     agent does not take work from cannot steer it by writing in a shared
//     thread before someone it does take work from asks a question
//   - another agent's answers
//   - file URLs, tokens, account ids
//
// Pure given its inputs: the caller passes the board context and the stores.

import { captureFiles } from '../store.js'
import { listJourneys } from '../journeys.js'
import { commentText } from '../comment-fields.js'
import { commentMentions } from '../mentions.js'

// A job that cannot be built as asked (its question is gone): the turn ends.
export class JobError extends Error {
  constructor(code, message) {
    super(message)
    this.code = code
  }
}

export const JOB_LIMITS = { history: 40, comments: 60, text: 8000, person: 10 }

// A Git commit id (SHA-1 or SHA-256).
const COMMIT_RE = /^[0-9a-f]{40}([0-9a-f]{24})?$/
const cut = (value, max) => {
  const text = String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim()
  return text.length > max ? `${text.slice(0, max - 1)}…` : text
}

const pageOf = (page) => ({
  id: page.id,
  title: page.title,
  path: page.path,
  group: page.group,
  ...(page.note ? { note: page.note } : {}),
  viewports: page.viewports,
})

// The member handle a comment is by, for the machine's own check of whose
// text a solo or team turn quotes (src/remote/agent-job.js withholdOutside):
// null for one a token (an agent) wrote or one that was imported, which no
// handle vouches for.
const authorHandleOf = (comment) =>
  !comment.authorAgent && !comment.imported && typeof comment.authorHandle === 'string' ? comment.authorHandle : null

// A comment as a list entry: who, where, what. Never a guest's.
const commentEntry = (comment) => ({
  id: comment.id,
  author: comment.author || null,
  authorHandle: authorHandleOf(comment),
  pageId: comment.pageId,
  viewport: comment.viewport,
  status: comment.status,
  agentStatus: comment.agentStatus || null,
  anchor: comment.anchor ? { selector: comment.anchor.selector || null, text: comment.anchor.text || null } : null,
  body: cut(commentText(comment), 1200),
  replies: (comment.replies || []).length,
  createdAt: comment.createdAt,
})

// What a mention stands for, looked up now (the board may have changed
// since the message was written). null: the thing is gone, the label stays.
function mentionData(ctx, comments, mention) {
  const board = ctx.board
  if (mention.kind === 'page') {
    const page = board.pages.find((item) => item.id === mention.id)
    return page ? { page: { id: page.id, title: page.title, path: page.path, note: page.note || undefined } } : null
  }
  if (mention.kind === 'comment' || mention.kind === 'element') {
    const comment = comments.find((item) => item.id === Number(mention.id))
    if (!comment || comment.authorGuest) return null
    const page = board.pages.find((item) => item.id === comment.pageId)
    if (mention.kind === 'comment')
      return { comment: commentEntry(comment), page: page ? { id: page.id, title: page.title, path: page.path } : null }
    return {
      element: { selector: comment.anchor?.selector || null, text: comment.anchor?.text || null },
      page: page ? { id: page.id, title: page.title, path: page.path } : { id: comment.pageId },
      viewport: comment.viewport,
      comment: { id: comment.id, authorHandle: authorHandleOf(comment), body: cut(commentText(comment), 600), status: comment.status },
    }
  }
  if (mention.kind === 'journey') {
    const journey = listJourneys(ctx.config, board).find((item) => item.id === mention.id)
    if (!journey) return null
    const titles = new Map(board.pages.map((page) => [page.id, page.title]))
    return {
      journey: {
        id: journey.id,
        name: journey.name,
        description: journey.description || undefined,
        pages: (journey.pages || []).map((id) => ({ id, title: titles.get(id) || id })),
      },
    }
  }
  if (mention.kind === 'person') {
    const handle = String(mention.id)
    const theirs = comments.filter(
      (comment) =>
        comment.status === 'open' &&
        !comment.authorGuest &&
        (String(comment.authorHandle || '').toLowerCase() === handle || commentMentions(comment).includes(handle)),
    )
    return {
      person: `@${handle}`,
      openComments: theirs.slice(0, JOB_LIMITS.person).map((comment) => ({
        id: comment.id,
        page: comment.pageId,
        author: comment.author || null,
        authorHandle: authorHandleOf(comment),
        body: cut(commentText(comment), 300),
      })),
      more: Math.max(0, theirs.length - JOB_LIMITS.person) || undefined,
    }
  }
  return null
}

// `rows`: the thread's stored messages (chat-store rows, oldest first).
// `inAudience(userId)`: whether the agent takes work from that person.
// `commentItem(number)`: the thread's comment as this agent's token may
// read it (replies filtered to its audience), or null.
// `commentVisible(comment)`: whether this agent may read that comment.
// `approvals`: the approval rule in effect per kind of request, for a fix.
// `respond`: the thread's stored setting ("mention" or "always"), for the
// machine's own check of why this turn started (src/agent/triggers.js).
// `narrowing`: the project's (and board's) ceiling under the machine's
// policy, { maxTier, shell, browser } (agent-policy.js narrowingOf).
// `trust`: who wrote the text of the turn ({ authors, guests, thread }), or
// null. The server adds it after the job is built (agent-link.js
// turnAuthorship reads the built job, so the tier and the thread's trust
// count the same text); the machine decides the tier from it.
export function buildJob({
  ctx,
  turn,
  agent,
  handles = null,
  rows: allRows,
  inAudience,
  asker,
  commentItem,
  commentVisible,
  approvals = null,
  pr = null,
  respond = 'mention',
  narrowing = null,
  trust = null,
  choices = null,
  permissionMode = null,
}) {
  // The conversation up to the message that started this turn, never past
  // it: a message written while the turn waited for the machine is not the
  // question (it may be people talking, or the next question, for later).
  const at = allRows.findIndex((row) => row.id === turn.user_message_id)
  // A chat turn answers its own message, or nothing: when that message is
  // gone (pruned, removed) the newest message left is not the question.
  if (turn.kind === 'chat' && at < 0)
    throw new JobError('trigger_gone', 'The message that asked for this answer is no longer in the thread.')
  const rows = at >= 0 ? allRows.slice(0, at + 1) : allRows
  const board = ctx.board
  const all = ctx.comments.list({})
  const comments = all.filter((comment) => !comment.authorGuest && commentVisible(comment))
  const readable = new Set(comments.map((comment) => comment.id))
  const parse = (row) => {
    try {
      return JSON.parse(row.body)
    } catch {
      return {}
    }
  }
  const kept = rows
    .filter((row) => (row.role === 'user' ? inAudience(row.author_user_id) : row.agent_id === agent.id))
    .slice(-JOB_LIMITS.history)
  // ...and the question is the last message the agent gets, or no turn.
  if (turn.kind === 'chat' && kept.at(-1)?.id !== turn.user_message_id)
    throw new JobError('trigger_gone', 'The message that asked for this answer is not one this agent may read.')
  // The newest few person messages carry their mentions and files in full;
  // older ones a line each, as on a local board.
  const full = new Set(
    kept
      .filter((row) => row.role === 'user')
      .slice(-2)
      .map((row) => row.id),
  )
  const messages = kept.map((row) => {
    const body = parse(row)
    if (row.role === 'assistant') return { id: row.id, role: 'assistant', text: String(body.text || '').slice(0, 100_000) }
    return {
      id: row.id,
      role: 'user',
      // Whether this message asked the agent (started a turn): false for one
      // posted for the people in the thread (chat-routes.js postOnly). The
      // machine uses it to hand a session what it missed (acp.js promptBlocks).
      asked: !body.posted,
      text: String(body.text || '').slice(0, JOB_LIMITS.text),
      author: body.author?.name || null,
      mentions: (Array.isArray(body.mentions) ? body.mentions : []).slice(0, 8).map((mention) => ({
        kind: mention.kind,
        id: mention.id,
        // The label of a comment is its text: only for a comment the agent may read.
        label:
          ['comment', 'element'].includes(mention.kind) && !readable.has(Number(mention.id))
            ? `#${Number(mention.id) || ''}`
            : cut(mention.label || mention.id, 80),
        ...(full.has(row.id) ? { data: mentionData(ctx, comments, mention) } : {}),
      })),
      files: (Array.isArray(body.files) ? body.files : []).slice(0, 3).map((file) => ({
        name: String(file.name || 'file.txt').slice(0, 120),
        mediaType: String(file.mediaType || 'text/plain').slice(0, 40),
        ...(full.has(row.id) && typeof file.text === 'string' ? { text: file.text.slice(0, 100_000) } : {}),
      })),
      attachments: (Array.isArray(body.attachments) ? body.attachments : []).slice(0, 4).map((att) => {
        const data =
          full.has(row.id) && att?.file && typeof body._attachmentData?.[att.file] === 'string' ? body._attachmentData[att.file] : null
        return {
          name: String(att?.name || 'image.png').slice(0, 120),
          mediaType: String(att?.mediaType || 'image/png').slice(0, 40),
          ...(data ? { data } : {}),
        }
      }),
    }
  })
  const commentNumber = /^comment-(\d+)$/.exec(turn.thread_id)?.[1]
  // Why the turn started, as the server stored it with the message.
  const asked = parse(rows.find((row) => row.id === turn.user_message_id) || {})
  // "Push this fix" names the fix it was asked on (chat-routes.js startPush).
  const pushed = turn.kind === 'push' ? parse(rows.find((row) => row.id === turn.user_message_id) || {}) : null
  const commit = typeof pushed?.commit === 'string' && COMMIT_RE.test(pushed.commit) ? pushed.commit : null
  const comment = commentNumber && readable.has(Number(commentNumber)) ? commentItem(Number(commentNumber)) : null
  const open = comments.filter((item) => item.status === 'open' && item.id !== Number(commentNumber || 0)).sort((a, b) => b.id - a.id)
  return {
    turn: {
      id: turn.id,
      kind: turn.kind,
      board: board.id,
      thread: turn.thread_id,
      comment: commentNumber ? Number(commentNumber) : null,
      ...(commit ? { commit } : {}),
      // What the machine checks before it answers a chat turn (agent-link.js).
      trigger: {
        ask: asked.ask === true || asked.fix === true || asked.push === true,
        respond: respond === 'always' ? 'always' : 'mention',
        // The message that started it: the machine checks it is the last one.
        messageId: turn.user_message_id || null,
      },
    },
    // Its board name and the @handles people address it by (agents.js
    // triggerHandles), so its prompt can say who it is on this board.
    agent: { id: agent.id, name: agent.name, ...(Array.isArray(handles) ? { handles: handles.slice(0, 8) } : {}) },
    // What this project lets the machine allow, at most; null: no narrowing.
    narrowing: narrowing ? { maxTier: narrowing.maxTier, shell: narrowing.shell, browser: narrowing.browser } : null,
    // Who asked. `owner`: the person who connected this agent.
    asker,
    ...(trust ? { trust } : {}),
    ...(choices && typeof choices === 'object' && Object.keys(choices).length ? { choices } : {}),
    ...(permissionMode && ['read-only', 'ask', 'auto'].includes(permissionMode) ? { permissionMode } : {}),
    ...(turn.kind === 'fix'
      ? {
          approvals: {
            edits: approvals?.edits === 'auto' ? 'auto' : 'ask',
            commands: approvals?.commands === 'auto' ? 'auto' : 'ask',
            // The person who connected the agent set the rule themself.
            byOwner: approvals?.byOwner === true,
          },
          pr: { draft: pr?.draft !== false },
        }
      : turn.kind === 'push'
        ? { pr: { draft: pr?.draft !== false } }
        : {}),
    messages,
    context: {
      board: { id: board.id, title: board.title, url: board.publicUrl || board.baseUrl || null, pages: board.pages.map(pageOf) },
      // Which pages have a capture, by viewport (names only).
      captures: Object.fromEntries(
        Object.entries(captureFiles(ctx.config, board)).map(([pageId, views]) => [
          pageId,
          Object.fromEntries(Object.keys(views).map((v) => [v, true])),
        ]),
      ),
      counts: ctx.comments.counts(),
      comment,
      comments: open.slice(0, JOB_LIMITS.comments).map(commentEntry),
      commentsLeft: Math.max(0, open.length - JOB_LIMITS.comments),
    },
  }
}
