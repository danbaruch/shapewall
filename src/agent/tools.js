// Board tools for function-calling models. Reads are always available;
// writes require the per-turn owner capability. Page ids never become paths
// or commands. Tool results remain quoted untrusted data (context.js).

import { createJourney, deleteJourney, updateJourney } from '../journeys.js'
import { checksView, summarizeChecksView } from '../checks/store.js'
import { readCommentImage } from '../comment-media.js'
import { feedbackContext, feedbackItem } from '../feedback.js'
import { addReply, captureFiles, commentCounts, getComment, listComments, setAgentStatus, updateComment } from '../store.js'
import { quoteData } from './context.js'
import { commentText } from '../comment-fields.js'
import { ownersComment } from './watch-capabilities.js'

const LIST_MAX = 100
// The mark a tool's result carries when it holds someone else's text (never
// sent to the model: a symbol key is not serialized).
const OUTSIDE = Symbol('outside')

// What a board write gives back: the comment's id and state, never its text.
const writeResult = (comment) => ({ id: comment.id, status: comment.status, agentStatus: comment.agentStatus || null })

// Whether a tool's result still carries someone else's text, read from the
// result itself and the store, whatever the tool meant to return (Q7 R3): any
// comment in it (an object with a comment's id and its body or replies) that
// is not every word the owner's. run.js taints the thread for it, and on a
// turn above "open" turns the commands and the browser off for the rest of it.
export function carriesOthers(config, board, result) {
  const seen = new Set()
  const walk = (value, depth) => {
    if (!value || typeof value !== 'object' || depth > 6) return false
    if (Array.isArray(value)) return value.some((item) => walk(item, depth + 1))
    if (Number.isSafeInteger(value.id) && (typeof value.body === 'string' || Array.isArray(value.replies))) {
      if (seen.has(value.id)) return false
      seen.add(value.id)
      let stored = null
      try {
        stored = getComment(config, board.id, value.id)
      } catch {
        return true
      }
      // The stored comment answers for its replies too: they are not walked.
      return !ownersComment(stored)
    }
    return Object.values(value).some((item) => walk(item, depth + 1))
  }
  return walk(result, 0)
}

// A comment's images, as the model sees them: no local file paths.
const imagesForModel = (images) =>
  (images || []).map(({ name, mediaType, bytes, width, height }) => ({ name, mediaType, bytes, width, height }))

// A comment for the model: no local file paths.
export function commentForModel(config, board, comment) {
  const item = feedbackItem(feedbackContext(config, board), comment)
  const { images = [], markup = null } = item.files || {}
  delete item.files
  if (images.length) item.images = imagesForModel(images)
  if (markup) item.drawingImage = 'attached as an image'
  item.replies = item.replies.map((reply) => {
    // No local paths for the model: the reply's files become what it has.
    const { files = {}, ...out } = reply
    if (files.images?.length) out.images = imagesForModel(files.images)
    if (files.markup) out.drawingImage = 'attached as an image'
    return out
  })
  return item
}

// The images of a comment's thread, for the model: the comment's drawing
// rendered on its screenshot, its images, then the newest replies' ones,
// at most `max` in all. Each comes after a quoted note (untrusted data).
export const COMMENT_MEDIA_MAX = 4
export function commentMediaParts(config, board, comment, max = COMMENT_MEDIA_MAX) {
  const item = feedbackItem(feedbackContext(config, board), comment)
  const found = []
  if (item.files.markup) found.push({ path: item.files.markup, mediaType: 'image/png', kind: 'the commenter drawing on the screenshot' })
  for (const image of item.files.images) found.push({ ...image, kind: 'an image the commenter attached' })
  for (const reply of [...item.replies].reverse()) {
    if (reply.files.markup) found.push({ path: reply.files.markup, mediaType: 'image/png', reply: reply.id, kind: 'a drawing in a reply' })
    for (const image of reply.files.images) found.push({ ...image, reply: reply.id, kind: 'an image attached to a reply' })
  }
  const parts = []
  for (const media of found.slice(0, max)) {
    const data = readCommentImage(media.path)
    if (!data) continue
    parts.push({
      type: 'text',
      text: quoteData(
        'comment-image',
        { board: board.id, comment: comment.id, reply: media.reply ?? null },
        { kind: media.kind, name: media.name || undefined, mediaType: media.mediaType },
      ),
    })
    parts.push({ type: 'image', mediaType: media.mediaType, data: data.toString('base64') })
  }
  return parts
}

export const BOARD_TOOLS = [
  {
    name: 'get_checks',
    label: 'Read saved page checks',
    description:
      'Read the latest saved diagnostic check results (Performance, Accessibility, Reliability, SEO) for this board without running a browser.',
    parameters: {
      type: 'object',
      properties: {
        pageId: { type: 'string', maxLength: 64 },
        viewport: { type: 'string', maxLength: 32 },
        environment: { type: 'string', maxLength: 64 },
        onlyIssues: { type: 'boolean' },
      },
      additionalProperties: false,
    },
    run({ config, board }, args) {
      const view = checksView(config, board.id, args?.environment || null)
      return summarizeChecksView(view, {
        pageId: args?.pageId || null,
        viewport: args?.viewport || null,
        onlyIssues: Boolean(args?.onlyIssues),
      })
    },
  },
  {
    name: 'list_pages',
    label: 'Read the pages',
    description: 'List the pages on this board: id, title, path, group, note, and which viewports were captured.',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
    run({ config, board }) {
      const captures = captureFiles(config, board)
      return {
        pages: board.pages.map((page) => ({
          id: page.id,
          title: page.title,
          path: page.path,
          group: page.group,
          note: page.note || undefined,
          captured: Object.keys(captures[page.id] || {}),
        })),
      }
    },
  },
  {
    name: 'list_comments',
    label: 'Read the comments',
    description:
      'List comments on this board (newest last, at most 100): id, page, viewport, status, body, author, agent status and reply count.',
    parameters: {
      type: 'object',
      properties: {
        status: { type: 'string', enum: ['open', 'resolved', 'all'], description: 'Which comments (default open).' },
        pageId: { type: 'string', description: 'Only comments on this page id.' },
      },
      additionalProperties: false,
    },
    run({ config, board, quoteOthers = true }, args) {
      const status = ['open', 'resolved'].includes(args?.status) ? args.status : args?.status === 'all' ? null : 'open'
      const matching = listComments(config, board.id, { status }).filter((comment) => !args?.pageId || comment.pageId === args.pageId)
      // Above "open": the owner's own comments only, the rest counted (Q7 N1).
      const withheld = quoteOthers ? 0 : matching.filter((comment) => !ownersComment(comment)).length
      const comments = (quoteOthers ? matching : matching.filter(ownersComment)).sort((a, b) => a.id - b.id).slice(-LIST_MAX)
      return {
        // Whether this result carries someone else's text (run.js: it taints the thread).
        [OUTSIDE]: comments.some((comment) => !ownersComment(comment)),
        ...(withheld ? { notShown: `${withheld} comment${withheld === 1 ? '' : 's'} by other people, not shown on this turn` } : {}),
        counts: commentCounts(config, board.id),
        comments: comments.map((comment) => ({
          id: comment.id,
          pageId: comment.pageId,
          viewport: comment.viewport,
          status: comment.status,
          body: commentText(comment),
          author: comment.author || null,
          element: comment.anchor?.text || null,
          agentStatus: comment.agentStatus || null,
          replies: (comment.replies || []).length,
        })),
      }
    },
  },
  {
    name: 'get_comment',
    label: 'Read a comment',
    description: 'One comment in full: body, replies, the page and element it is pinned to, its position and status.',
    parameters: {
      type: 'object',
      properties: { id: { type: 'integer', description: 'The comment number.' } },
      required: ['id'],
      additionalProperties: false,
    },
    run({ config, board, quoteOthers = true }, args) {
      const comment = getComment(config, board.id, args?.id)
      if (ownersComment(comment)) return commentForModel(config, board, comment)
      // Above "open": someone else's comment (or one with their reply) is not shown (Q7 N1).
      if (!quoteOthers) return { id: comment.id, withheld: 'by someone other than the owner, not shown on this turn' }
      return { [OUTSIDE]: true, ...commentForModel(config, board, comment) }
    },
  },
]

export const OWNER_TOOLS = [
  {
    name: 'reply_to_comment',
    label: 'Reply to the comment',
    description: 'Reply to a board comment as the agent.',
    parameters: {
      type: 'object',
      properties: { id: { type: 'integer' }, body: { type: 'string', maxLength: 2000 } },
      required: ['id', 'body'],
      additionalProperties: false,
    },
    // Signed with the name the owner gave the agent, and marked as an agent's.
    // What it gives back is about the write, never the comment's text: on a
    // solo turn that text may be someone else's (Q7 R1, as the MCP tools do).
    async run({ config, board, agentName }, args) {
      const { comment, reply } = await addReply(config, board.id, args.id, {
        body: args.body,
        author: agentName || 'agent',
        agent: true,
      })
      return { ...writeResult(comment), replyId: reply.id, replyCount: (comment.replies || []).length }
    },
  },
  {
    name: 'set_comment_status',
    label: 'Update agent status',
    description: 'Set queued, working, done, needs-human or clear. A person checks and resolves.',
    parameters: {
      type: 'object',
      properties: { id: { type: 'integer' }, agentStatus: { type: 'string', enum: ['queued', 'working', 'done', 'needs-human', 'clear'] } },
      required: ['id', 'agentStatus'],
      additionalProperties: false,
    },
    async run({ config, board }, args) {
      const result = await setAgentStatus(config, board.id, args.id, args.agentStatus === 'clear' ? null : args.agentStatus, {
        actor: 'agent',
      })
      return { ...writeResult(result.comment), ...(result.changed === undefined ? {} : { changed: result.changed }) }
    },
  },
  {
    name: 'resolve_comment',
    label: 'Resolve the comment',
    description: 'Resolve a comment only when the owner asked you to resolve it, with a note explaining the fix.',
    parameters: {
      type: 'object',
      properties: { id: { type: 'integer' }, note: { type: 'string', maxLength: 2000 } },
      required: ['id', 'note'],
      additionalProperties: false,
    },
    async run({ config, board }, args) {
      if (!args.note?.trim()) throw new Error('A resolution note is required.')
      return writeResult(
        await updateComment(
          config,
          board.id,
          args.id,
          { status: 'resolved', resolution: args.note, agentStatus: 'done' },
          { actor: 'agent', by: 'agent' },
        ),
      )
    },
  },
  {
    name: 'reopen_comment',
    label: 'Reopen the comment',
    description: 'Reopen a resolved comment so it returns to the open list.',
    parameters: {
      type: 'object',
      properties: { id: { type: 'integer' } },
      required: ['id'],
      additionalProperties: false,
    },
    async run({ config, board }, args) {
      return writeResult(await updateComment(config, board.id, args.id, { status: 'open' }, { actor: 'agent', by: 'agent' }))
    },
  },
  {
    name: 'save_journey',
    label: 'Save journey',
    description: 'Create a new board journey (omit id) or update an existing board journey (pass id) with ordered page ids or forks.',
    parameters: {
      type: 'object',
      properties: {
        id: { type: 'string', maxLength: 64 },
        name: { type: 'string', minLength: 1, maxLength: 80 },
        description: { type: 'string', maxLength: 300 },
        steps: { type: 'array', minItems: 2, maxLength: 50 },
      },
      required: ['name', 'steps'],
      additionalProperties: false,
    },
    async run({ config, board }, args) {
      const payload = { name: args.name, steps: args.steps, ...(args.description !== undefined ? { description: args.description } : {}) }
      const journey = args.id ? await updateJourney(config, board, args.id, payload) : await createJourney(config, board, payload)
      return { created: !args.id, journey }
    },
  },
  {
    name: 'delete_journey',
    label: 'Delete journey',
    description: 'Delete a board-created journey by id.',
    parameters: {
      type: 'object',
      properties: { id: { type: 'string', minLength: 1, maxLength: 64 } },
      required: ['id'],
      additionalProperties: false,
    },
    async run({ config, board }, args) {
      await deleteJourney(config, board, args.id)
      return { deleted: args.id, ok: true }
    },
  },
  {
    name: 'recapture_pages',
    label: 'Recapture pages',
    description:
      'Recapture configured page ids after edits. Pass includeChecks: true (and optionally seo: true) only when checks are also requested.',
    parameters: {
      type: 'object',
      properties: {
        pageIds: { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: 100 },
        includeChecks: { type: 'boolean' },
        seo: { type: 'boolean' },
      },
      required: ['pageIds'],
      additionalProperties: false,
    },
    async run({ config, board, capture, requestedPages }, args) {
      if (
        !Array.isArray(args.pageIds) ||
        !args.pageIds.length ||
        args.pageIds.length > 100 ||
        args.pageIds.some((id) => !board.pages.some((page) => page.id === id))
      )
        throw new Error('Choose configured page ids.')
      const ids = [...new Set(args.pageIds)]
      for (const id of ids) requestedPages?.add(id)
      const run = capture || (await import('../capture/capture.js')).runCapture
      const captured = await run({ config, boardId: board.id, only: ids, log: () => {} })
      if (!args.includeChecks) return captured
      const { runChecks } = await import('../checks/runner.js')
      const checked = await runChecks({
        config,
        boardId: board.id,
        only: ids,
        seo: Boolean(args.seo),
        limit: Math.max(20, ids.length * 4),
        log: () => {},
      })
      return { ...captured, checks: { ok: checked.ok, total: checked.total, failed: checked.failed, seo: Boolean(args.seo) } }
    },
  },
  {
    name: 'run_checks',
    label: 'Run page checks',
    description: 'Run Performance, Accessibility, Reliability (and optionally SEO) checks on configured pages.',
    parameters: {
      type: 'object',
      properties: {
        pageIds: { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: 100 },
        seo: { type: 'boolean' },
        limit: { type: 'integer', minimum: 1, maximum: 200 },
      },
      additionalProperties: false,
    },
    async run({ config, board }, args) {
      const ids = Array.isArray(args.pageIds) && args.pageIds.length ? [...new Set(args.pageIds)] : null
      if (ids && ids.some((id) => !board.pages.some((page) => page.id === id))) throw new Error('Choose configured page ids.')
      const { runChecks } = await import('../checks/runner.js')
      const ran = await runChecks({
        config,
        boardId: board.id,
        only: ids,
        seo: args.seo !== false,
        limit: args.limit || 100,
        log: () => {},
      })
      return { ok: ran.ok, total: ran.total, failed: ran.failed, seo: args.seo !== false }
    },
  },
]

export const toolSpecs = ({ ownerWrites = false, allowCapture = true } = {}) =>
  [
    ...BOARD_TOOLS,
    ...(ownerWrites ? OWNER_TOOLS.filter((tool) => allowCapture || !['recapture_pages', 'run_checks'].includes(tool.name)) : []),
  ].map(({ name, description, parameters }) => ({ name, description, parameters }))

// Runs a tool call. Returns { ok, label, text (quoted, for the model), detail (short, for the card) }.
export async function runTool(context, call) {
  const available = [
    ...BOARD_TOOLS,
    ...(context.ownerWrites
      ? OWNER_TOOLS.filter((tool) => context.allowCapture !== false || !['recapture_pages', 'run_checks'].includes(tool.name))
      : []),
  ]
  const tool = available.find((item) => item.name === call.name)
  if (!tool) {
    return {
      ok: false,
      label: call.name || 'Unknown tool',
      text: `There is no tool "${String(call.name).slice(0, 60)}".`,
      detail: 'Unknown tool',
    }
  }
  try {
    const result = await tool.run(context, call.args || {})
    const detail =
      result.comments !== undefined
        ? `${result.comments.length} comment${result.comments.length === 1 ? '' : 's'}`
        : result.pages
          ? `${result.pages.length} page${result.pages.length === 1 ? '' : 's'}`
          : result.id
            ? `Comment #${result.id}`
            : null
    return {
      ok: true,
      label: tool.label,
      text: quoteData(`tool:${tool.name}`, { board: context.board.id }, result),
      detail,
      // Someone else's text came back (Q7 N1): the caller taints the thread.
      // Read from the result too, so a tool that leaks is caught (Q7 R3).
      outside: result?.[OUTSIDE] === true || carriesOthers(context.config, context.board, result),
    }
  } catch (error) {
    const message = error.statusCode ? error.message : 'The tool failed.'
    return { ok: false, label: tool.label, text: message, detail: message }
  }
}
