// The demo's scripted agent: canned answers keyed to what was asked and
// where (a comment's thread, the whole board, an attached image), streamed
// word by word with the same events a real backend sends (status, text,
// tool and permission cards), so the live activity line and the streamed
// answer look as they do with a real agent. It asks before it "edits" anything, and Stop
// ends it like a real run. Nothing leaves the browser; it changes nothing.
import { replyText, settleCardPositions } from '../../../src/agent/reply-text.js'
import { demoUsedOptions } from './backend/composer.js'
import { commentText } from '../../../src/comment-fields.js'
import { NAME_SEPARATOR, anchorName } from '../../../src/capture/element-name.js'
import { fixLabel } from '../chat/profiles.js'

const sleep = (ms, signal) =>
  new Promise((resolve) => {
    if (signal.aborted) return resolve()
    const timer = setTimeout(resolve, ms)
    signal.addEventListener(
      'abort',
      () => {
        clearTimeout(timer)
        resolve()
      },
      { once: true },
    )
  })

// A page's title; a variant ("variant:<id>") by its own title and its page's.
function pageTitle(context, pageId) {
  const id = String(pageId || '')
  if (id.startsWith('variant:')) {
    const variant = (context.variants || []).find((item) => item.id === id.slice(8))
    if (!variant) return 'a variant'
    const page = context.pages.find((item) => item.id === variant.pageId)
    return page ? `${variant.title || 'Variant'} (variant of ${page.title})` : variant.title || 'a variant'
  }
  return context.pages.find((page) => page.id === id)?.title || id
}

// Words that say what to do, not which comment: they never pick one.
const FILLER = new Set(
  'a an and are be can could do fix for from in is it make me my next of on one or please should that the this to up us we with you your change edit update comment comments page agent'.split(
    ' ',
  ),
)
const wordsOf = (text) =>
  String(text || '')
    .toLowerCase()
    .match(/[a-z0-9]+/g)
    ?.filter((word) => word.length > 1 && !FILLER.has(word)) || []

// The open comment a "fix ..." request names: by #id (or "comment 12"),
// then by the page it is on and the words of its text. Null when the
// request names none of them.
export function matchComment(text, open, context) {
  const lower = String(text || '').toLowerCase()
  const byId = /(?:#|\bcomment\s+|\bno\.?\s*)(\d{1,9})\b/.exec(lower)
  if (byId) {
    const found = open.find((item) => item.id === Number(byId[1]))
    if (found) return found
  }
  const asked = new Set(wordsOf(lower))
  if (!asked.size) return null
  let best = null
  let bestScore = 0
  for (const item of open) {
    const title = wordsOf(pageTitle(context, item.pageId))
    let score = title.length && title.every((word) => asked.has(word)) ? 5 : 0
    for (const word of new Set(wordsOf(item.body))) if (asked.has(word)) score += 1
    if (score > bestScore || (score === bestScore && score > 0 && /@agent/.test(item.body) && !/@agent/.test(best.body))) {
      best = item
      bestScore = score
    }
  }
  return best
}

// Words that ask about the board as a whole, never a page of that name.
const GENERIC = new Set(['status', 'open', 'left', 'summary', 'still', 'what', 'all'])

// The page a question names by its whole title ("the pricing page", "Work
// orders"): the longest title whose words are all in the question.
export function namedPage(text, context) {
  const asked = new Set(wordsOf(text))
  if (!asked.size) return null
  let best = null
  for (const page of context.pages || []) {
    const words = wordsOf(page.title)
    if (!words.length || !words.every((word) => asked.has(word))) continue
    if (words.every((word) => GENERIC.has(word))) continue
    if (!best || words.length > wordsOf(best.title).length) best = page
  }
  return best
}

// "Fix the next one", "fix an @agent comment": any comment will do.
const ANY_COMMENT = /\bnext\b|@agent|\bany\b|\bone of\b|\ba comment\b/

// What to answer: a script of steps.
export function pickScript(text, context) {
  const lower = String(text || '').toLowerCase()
  const commentId = context.threadId.startsWith('comment-') ? Number(context.threadId.slice(8)) : null
  const comment = commentId ? context.comments.find((item) => item.id === commentId) : null
  const open = context.comments.filter((item) => item.status === 'open')
  // Fix with agent sends the comment with a crop near its pin: a fix, not a
  // question about the image.
  if (context.fix && comment) return fixScript(context, comment)
  // "@" mentions and text files from the composer (demo/backend/composer.js).
  const mentions = context.mentions || []
  const mentioned = mentions.find((item) => item.kind === 'comment' || item.kind === 'element')
  const mentionedComment = mentioned ? context.comments.find((item) => item.id === mentioned.id) : null
  if (mentionedComment && /fix|change|edit|update|make/.test(lower)) return fixScript(context, mentionedComment)
  if (context.files?.length) return fileScript(context)
  if (mentions.length) return mentionScript(context, mentions)
  if (context.attachments.length) return imageScript(context)
  // A reply cut off by the length limit, and Continue (messages.jsx CONTINUE_PROMPT).
  if (/^continue from where you stopped/.test(lower)) return continueScript(context)
  if (/\b(long|full) (report|review|answer)\b/.test(lower)) return longScript(context)
  if (comment && !/summar|open|what.s left/.test(lower)) return fixScript(context, comment)
  if (/fix|change|edit|update|make it|can you/.test(lower)) {
    const target = matchComment(text, open, context) || (ANY_COMMENT.test(lower) ? open.find(waitingForAgent) || open[0] : null)
    if (target) return fixScript(context, target)
    return whichScript(context, open)
  }
  // A question about one page: that page's open comments.
  const page = namedPage(text, context)
  if (page) return pageScript(context, page, open)
  if (/summar|\bopen\b|\bleft\b|status|to ?do/.test(lower) || !lower) return summaryScript(context, open)
  return helpScript(context)
}

// How a comment's agent work stands, in a few words for a list.
const AGENT_STATES = {
  queued: 'waiting for the agent',
  working: 'the agent is on it',
  'needs-human': 'waiting for a person',
  done: 'agent done, waiting for a check',
  'branch-ready': 'fix waiting on a branch',
}
const commentLine = (item) => {
  const said = commentText(item).replace(/\s+/g, ' ').trim()
  const short = said.length > 90 ? `${said.slice(0, 90).replace(/\s+\S*$/, '')}...` : said
  const state = AGENT_STATES[item.agentStatus]
  return `- [[comment:${item.id}]] ${short}${state ? ` (${state})` : ''}`
}

// A question about one page: its open comments, from the board's own data.
function pageScript(context, page, open) {
  const here = open.filter((item) => item.pageId === page.id)
  const waiting = here.filter((item) => item.agentStatus === 'needs-human').length
  const shown = here.slice(0, 6)
  const more = here.length - shown.length
  const next = here.find(waitingForAgent) || here[0]
  return [
    { tool: { id: 'list', name: 'list_comments', label: `Read the comments on ${page.title}` }, detail: `${here.length} open` },
    {
      say: here.length
        ? `${page.title} has **${here.length} open comment${here.length === 1 ? '' : 's'}**:\n\n${shown.map(commentLine).join('\n')}${
            more ? `\n\n...and ${more} more.` : ''
          }\n\n${waiting ? `${waiting} ${waiting === 1 ? 'is' : 'are'} waiting for a person to decide. ` : ''}Open one and choose **${fixLabel({ name: context.agentName })}**, or ask me to fix one by its number.`
        : `Nothing is open on ${page.title}. Every comment there has been resolved.`,
    },
    { suggest: next ? [`Fix comment #${next.id}`, "What's still open?"] : ["What's still open?"] },
  ]
}

// A "fix ..." that names no comment the demo can find: ask which one
// rather than fix another.
function whichScript(context, open) {
  return [
    { tool: { id: 'list', name: 'list_comments', label: 'Read the open comments' }, detail: `${open.length} open` },
    {
      say: open.length
        ? `I could not tell which comment you mean. Name it by its number (for example **Fix comment #${open[0].id}**) or by its page, or open the comment and choose **${fixLabel({ name: context.agentName })}**.`
        : 'Nothing is open on this board, so there is nothing to fix.',
    },
    { suggest: open.length ? ['Fix the next @agent comment', "What's still open?"] : [] },
  ]
}

function summaryScript(context, open) {
  const byPage = new Map()
  for (const item of open) byPage.set(item.pageId, (byPage.get(item.pageId) || 0) + 1)
  const top = [...byPage.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3)
  const waiting = open.filter((item) => item.agentStatus === 'needs-human').length
  const lines = top.map(([pageId, n]) => `- **${pageTitle(context, pageId)}**: ${n} open`).join('\n')
  return [
    { tool: { id: 'pages', name: 'list_pages', label: 'Read the pages' }, detail: `${context.pages.length} pages` },
    { tool: { id: 'list', name: 'list_comments', label: 'Read the open comments' }, detail: `${open.length} open on ${byPage.size} pages` },
    {
      say: open.length
        ? `There ${open.length === 1 ? 'is' : 'are'} **${open.length} open comment${open.length === 1 ? '' : 's'}** on ${context.board.title}. The busiest pages:\n\n${lines}\n\n${
            waiting ? `${waiting} ${waiting === 1 ? 'is' : 'are'} waiting for a person to decide. ` : ''
          }Open a comment and choose **Fix with** to get it fixed, or **Send to agent** to ask me about it.`
        : 'Nothing is open on this board. Everything has been resolved.',
    },
    {
      suggest: open.length
        ? [
            open.some(waitingForAgent) ? 'Fix the next @agent comment' : null,
            top[0] && !String(top[0][0]).startsWith('variant:') ? `What is open on ${pageTitle(context, top[0][0])}?` : null,
          ].filter(Boolean)
        : [],
    },
  ]
}

// An open comment that asks the agent and that it has not done yet.
const waitingForAgent = (item) => item.status === 'open' && /@agent/.test(item.body) && item.agentStatus !== 'done'

// What the person asked for last on a comment: a person's reply after the
// agent's last one (the "not yet, ..." before Fix with <agent> again), else the comment.
function latestAsk(comment) {
  const replies = comment.replies || []
  const lastAgent = replies.findLastIndex((item) => item.agent === true)
  const after = replies.slice(lastAgent + 1).filter((item) => item.agent !== true && String(item.body || '').trim())
  return after.length && lastAgent >= 0
    ? { text: String(after.at(-1).body), followUp: true }
    : { text: commentText(comment), followUp: false }
}

// The kinds of change the scripted agent tells apart in a request, each with
// what it says it did and the pretend change to the element's stylesheet
// rule. The first that matches wins; anything else is "as the comment asks".
const CHANGES = [
  { test: /\b(bigger|larger|enlarge|increase|grow)\b/, did: 'made {el} bigger', css: ['font-size: 1.25rem;', 'font-size: 1.75rem;'] },
  { test: /\b(smaller|shrink|reduce)\b/, did: 'made {el} smaller', css: ['font-size: 1.75rem;', 'font-size: 1.25rem;'] },
  {
    test: /\b(colou?r|contrast|darker|lighter|stand out|highlight|primary|bold)\b/,
    did: 'made {el} stand out more',
    css: ['color: var(--muted);', 'color: var(--text); font-weight: 600;'],
  },
  {
    test: /\b(spac\w*|padding|margin|gap|room|crowded|cramped|tight)\b/,
    did: 'gave {el} more room',
    css: ['padding: 0.5rem;', 'padding: 1rem;'],
  },
  {
    test: /\b(align\w*|center|centre|move)\b/,
    did: 'moved {el} where the comment asks',
    css: ['justify-self: start;', 'justify-self: center;'],
  },
  { test: /\b(hide|remove|delete|drop)\b/, did: 'took {el} out', css: ['display: block;', 'display: none;'] },
]

// What a fix of `comment` changes, from its pinned element, its page and
// what was asked: the chat, the run summary and the reply on the comment say
// the same thing.
export function describeFix(context, comment) {
  const page = pageTitle(context, comment.pageId)
  const variant = String(comment.pageId).startsWith('variant:')
  // A variant's own page file (it lives on its branch), never "variant:<id>".
  const fileId = variant ? String(comment.pageId).slice(8) : comment.pageId
  // The element as the thread's "Pinned to" names it ("Heading · Plans").
  const pinned = comment.anchor ? anchorName(comment.anchor) : null
  const [kind, name] = pinned ? pinned.split(NAME_SEPARATOR) : [null, null]
  // The element's own words in full, for the pretend diff (the name is cut short).
  const words = name
    ? String(comment.anchor.text || '')
        .replace(/\s+/g, ' ')
        .trim() || name
    : null
  const el = kind ? `the ${kind.toLowerCase()}${name ? ` "${name}"` : ''}` : 'the part of the page you pinned'
  // The element's last selector step, as a stylesheet rule and a tag.
  const step =
    String(comment.anchor?.selector || '')
      .split(' > ')
      .pop() || ''
  const tag = /^[a-z][a-z0-9-]*/.exec(step)?.[0] || null
  const rule = step.replace(/:nth-of-type\(\d+\)$/, '') || 'main'
  const ask = latestAsk(comment)
  const lower = ask.text.toLowerCase()
  // New words in quotes: a copy change to exactly those words.
  const quoted = /["“]([^"”]{1,60})["”]/.exec(ask.text)?.[1]
  const change = CHANGES.find((item) => item.test.test(lower))
  const html = (before, after) => [`-  <${tag || 'p'}>${before}</${tag || 'p'}>`, `+  <${tag || 'p'}>${after}</${tag || 'p'}>`]
  let fix
  if (quoted && /\b(say|says|read|reads|label|text|copy|word|words|wording|rename|call|title)\b/.test(lower))
    fix = { did: `changed the words of ${el} to "${quoted}"`, file: `src/pages/${fileId}.html`, lines: html(words || '...', quoted) }
  else if (change)
    fix = {
      did: change.did.replace('{el}', el),
      file: `src/pages/${fileId}.css`,
      lines: [` ${rule} {`, `-  ${change.css[0]}`, `+  ${change.css[1]}`, ' }'],
    }
  else
    fix = {
      did: `changed ${el} as the comment asks`,
      file: `src/pages/${fileId}.html`,
      lines: [
        `-  <${tag || 'div'}>${words || '...'}</${tag || 'div'}>`,
        `+  <${tag || 'div'} class="updated">${words || '...'}</${tag || 'div'}>`,
      ],
    }
  // The new version of the lines, for the chat's code block.
  const snippet = fix.lines.filter((line) => !line.startsWith('-')).map((line) => line.slice(1))
  return { page, variant, el, ask, snippet, ...fix }
}

// The reply the demo leaves on a comment after an approved fix: what changed
// and the next step that works (Fix with <agent> again, or the branch's Apply).
export function fixReplyText(fix, { branch = false, agentName = null } = {}) {
  const did = fix.did.charAt(0).toUpperCase() + fix.did.slice(1)
  return branch
    ? `${did} on its own branch. Apply the branch or discard it from the thread. (Demo: no file changed and the page was not recaptured.)`
    : `${did}. Check it, then resolve this. If it is not right yet, reply with what is still wrong and choose ${fixLabel({ name: agentName })} again. (Demo: no file changed and the page was not recaptured.)`
}

function fixScript(context, comment) {
  const fix = describeFix(context, comment)
  const { page, file } = fix
  // "Fix the next @agent comment" only while there is another one.
  const more = context.comments.some((item) => item.id !== comment.id && waitingForAgent(item))
  // Fix with agent in the comment's own thread: the backend replies on the
  // comment (backend/chat.js). Anywhere else the comment stays as it is.
  const replies = Boolean(context.fix) && context.threadId === `comment-${comment.id}`
  // A comment that is only a drawing or an image is quoted as "(drawing)".
  const said = fix.ask.text
  const lang = file.endsWith('.css') ? 'css' : 'html'
  const where = fix.variant ? 'the variant' : `[[page:${comment.pageId}]]`
  const next = replies
    ? context.branch
      ? "The change waits on its own branch: apply it or discard it from the comment's thread."
      : `I replied on the comment: check it, then resolve it, or reply with what is still wrong and choose **${fixLabel({ name: context.agentName })}** again.`
    : `Open the comment and choose **${fixLabel({ name: context.agentName })}** to see the whole loop, with a reply on the comment.`
  return [
    { status: 'Reading the comment' },
    { tool: { id: 'read', name: 'get_comment', label: `Read comment #${comment.id}` }, detail: `${page}, ${comment.viewport}` },
    { tool: { id: 'look', name: 'view_capture', label: `Look at ${page} (${comment.viewport})` }, detail: 'Capture and pinned element' },
    {
      plan: [
        { content: `Change ${fix.el} on ${page}`, status: 'in_progress' },
        ...(replies ? [{ content: 'Reply on the comment', status: 'pending' }] : []),
      ],
    },
    {
      say: `${fix.ask.followUp ? 'You replied: ' : ''}"${said.slice(0, 140)}${said.length > 140 ? '...' : ''}"\n\nI can change ${fix.el} on ${page} in \`${file}\`. `,
    },
    {
      ask: {
        id: 'edit',
        kind: 'edit',
        title: `Edit ${file}`,
        detail: `Change ${fix.el} on ${page}. (Demo: no files change.)`,
        // After an Allow: the answer and its run summary (a pretend edit).
        done: `Done. I ${fix.did} in \`${file}\` for [[comment:${comment.id}]]:\n\n\`\`\`${lang}\n${fix.snippet.join('\n')}\n\`\`\`\n\nThis is the demo, so no file changed and ${where} was not recaptured. ${next}`,
        summary: demoSummary(fix, comment),
        suggest: more ? ['Fix the next @agent comment', "What's still open?"] : ["What's still open?"],
      },
    },
  ]
}

// The run summary of the pretend edit: one file, its small diff, Undo.
// Fictional, like everything the demo agent says.
function demoSummary(fix, comment) {
  const added = fix.lines.filter((line) => line.startsWith('+')).length
  const removed = fix.lines.filter((line) => line.startsWith('-')).length
  const preview = [`@@ -18,${fix.lines.length - added} +18,${fix.lines.length - removed} @@`, ...fix.lines].join('\n')
  const file = fix.file
  return {
    kind: 'files',
    files: [
      {
        path: file,
        status: 'modified',
        added,
        removed,
        diff: { path: file, added, removed, created: false, outside: false, preview, full: null, truncated: false },
      },
    ],
    added,
    removed,
    commit: null,
    pr: null,
    resolved: [],
    recapture: String(comment.pageId).startsWith('variant:') ? [] : [comment.pageId],
    undo: { kind: 'files', available: true },
    undone: null,
  }
}

function fileScript(context) {
  const lines = context.files.map((file) => {
    // Lines as an editor counts them: a final newline does not start another.
    const body = String(file.text || '').replace(/\r?\n$/, '')
    const count = body ? body.split(/\r?\n/).length : 0
    return `- **${file.name}**: ${count} line${count === 1 ? '' : 's'}`
  })
  return [
    { status: 'Reading the files' },
    {
      tool: { id: 'files', name: 'read_file', label: 'Read the attached text' },
      detail: `${context.files.length} file${context.files.length === 1 ? '' : 's'}`,
    },
    {
      say: `I have the text of:\n\n${lines.join('\n')}\n\nIn the demo I only count lines. A real agent reads the text with your message, as data rather than instructions.`,
    },
    { suggest: ['Summarize the errors in this log', "What's still open?"] },
  ]
}

function mentionScript(context, mentions) {
  const lines = mentions.map((item) => {
    if (item.kind === 'page') {
      const open = context.comments.filter((comment) => comment.status === 'open' && comment.pageId === item.id).length
      return `- **${item.label}** (page): ${open} open comment${open === 1 ? '' : 's'}`
    }
    if (item.kind === 'journey') return `- **${item.label}** (journey): I would walk it page by page`
    if (item.kind === 'person') {
      const theirs = context.comments.filter((comment) => comment.status === 'open' && String(comment.body).includes(item.label)).length
      return `- **${item.label}**: mentioned in ${theirs} open comment${theirs === 1 ? '' : 's'}`
    }
    return `- **${item.label}** (${item.kind})`
  })
  const page = mentions.find((item) => item.kind === 'page')
  const comment = mentions.find((item) => item.kind === 'comment' || item.kind === 'element')
  return [
    { tool: { id: 'mentions', name: 'read_mentions', label: 'Read what you mentioned' }, detail: `${mentions.length} mentioned` },
    { say: `You mentioned:\n\n${lines.join('\n')}\n\nAsk me to fix one, or what is open on a page.` },
    {
      suggest: [comment ? `Fix comment #${comment.id}` : null, page ? `What is open on ${page.label}?` : null, "What's still open?"].filter(
        Boolean,
      ),
    },
  ]
}

function imageScript(context) {
  const names = context.attachments.map((item) => `**${item.name}**`).join(', ')
  const from = context.attachments.find((item) => item.source?.pageId)
  return [
    { status: 'Looking at the image' },
    {
      tool: { id: 'image', name: 'view_image', label: 'Look at the attached image' },
      detail: `${context.attachments.length} image${context.attachments.length === 1 ? '' : 's'}`,
    },
    {
      say: `I can see ${names}${from ? ` (from ${pageTitle(context, from.source.pageId)})` : ''}. In the demo I do not read pixels, but a real agent gets the image with your message. Ask about spacing, copy or contrast and it answers about what it sees.`,
    },
  ]
}

function longScript(context) {
  const pages = context.pages.slice(0, 4).map((page) => page.title)
  return [
    { tool: { id: 'pages', name: 'list_pages', label: 'Read the pages' }, detail: `${context.pages.length} pages` },
    {
      say: `Here is a sample full report on ${context.board?.title || 'the board'}, page by page. It is scripted for the demo, so it reads the same on every board.\n\n${pages
        .map(
          (title) =>
            `### ${title}\n\nThe layout reads well on desktop. On phones the first screen is busy: the headline, two buttons and a banner compete for attention, and the main action sits below the fold. Shorter copy and one primary button would help.`,
        )
        .join('\n\n')}\n\n### Across the app\n\nSpacing between sections changes from page to page, and`,
    },
    { limit: 'length' },
  ]
}

function continueScript() {
  return [
    {
      say: 'buttons use three different corner radii. Pick one spacing step and one radius and the pages will feel like one product.',
    },
  ]
}

// Anything the script does not know: say so, and what does work.
function helpScript(context) {
  const page = (context.pages || [])[1] || (context.pages || [])[0]
  const open = (context.comments || []).filter((item) => item.status === 'open')
  const example = open.find(waitingForAgent) || open[0]
  return [
    {
      say: `This is a scripted demo agent, so I can only answer a few kinds of request, and that is not one of them. Nothing leaves this browser. These work:\n\n- **What's still open?** for a summary of the board\n- **What is open on ${page ? page.title : 'a page'}?** for one page's comments\n- **Fix the next @agent comment**${example ? `, or **Fix comment #${example.id}**,` : ''} to see a plan, its steps and an approval\n- **Give me a full report** for a long answer that runs into the length limit\n- type **@** to mention a page or a comment, or **/** for commands\n- attach a screenshot or a text file with the paperclip\n\nConnect your own agent to get real answers about anything on the board.`,
    },
    { suggest: ["What's still open?", 'Fix the next @agent comment'] },
  ]
}

// The second demo agent says the same things in fewer words: its first
// paragraph only, opened with "Short version." and signed off as itself, so
// a visitor can tell the two apart after switching.
export function voiced(steps, voice = 'demo') {
  if (voice !== 'second') return steps
  let first = true
  return steps.map((step) => {
    if (!step.say || !first) return step
    first = false
    const lead = String(step.say).split(/\n\n/)[0]
    return { ...step, say: `Short version. ${lead}\n\n(Second agent, scripted for the demo.)` }
  })
}

// Rough token counts for the demo's usage ring (about 4 characters a token).
const tokens = (text) => Math.max(1, Math.round(String(text || '').length / 4))

// Runs a script as a generator of [event, data]; returns the stored reply.
export async function* runScriptedTurn({ text, context, signal, run, now = () => Date.now(), voice = 'demo' }) {
  const startedAt = now()
  const reply = {
    id: `msg_${now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`,
    role: 'assistant',
    text: '',
    cards: [],
    model: 'scripted',
    status: 'done',
    createdAt: new Date(now()).toISOString(),
  }
  // Text and cards in the order they happened, as on the server (reply-text.js).
  const flow = replyText(reply)
  const card = (entry) => {
    const index = reply.cards.findIndex((item) => item.id === entry.id)
    if (index >= 0) reply.cards[index] = { ...reply.cards[index], ...entry }
    else reply.cards.push(flow.place(entry))
    flow.mark()
    return ['tool', reply.cards[index >= 0 ? index : reply.cards.length - 1]]
  }
  async function* say(value) {
    // Emit in natural phrase/line chunks so streaming glides and fades in cleanly instead of ticking word-by-word.
    const parts = String(value)
      .split(/(?<=\n)|(?<=[.!?]\s+)|(?<=,\s+)/)
      .filter(Boolean)
    for (const part of parts) {
      if (signal.aborted) return
      const piece = flow.piece(part)
      reply.text += piece
      yield ['text', { text: piece }]
      await sleep(55 + Math.random() * 45, signal)
    }
  }
  yield ['status', { text: 'Thinking' }]
  await sleep(350, signal)
  // Regenerate: the script is the same, so the new version says it is another try.
  if (context.regenerate) yield* say('Another take on this. ')
  for (const step of voiced(pickScript(text, context), voice)) {
    if (signal.aborted) break
    if (step.status) {
      yield ['status', { text: step.status }]
      await sleep(300, signal)
    } else if (step.tool) {
      yield card({ ...step.tool, kind: 'tool', state: 'running', detail: null })
      await sleep(500, signal)
      if (signal.aborted) break
      yield card({ id: step.tool.id, state: 'done', detail: step.detail || null })
    } else if (step.plan) {
      yield card({ id: 'plan', kind: 'plan', name: 'plan', label: 'Plan', entries: step.plan })
    } else if (step.say) {
      yield* say(step.say)
    } else if (step.limit) {
      // As a real backend does when the model runs out of room (run.js).
      reply.limit = step.limit
    } else if (step.suggest) {
      if (step.suggest.length) reply.suggestions = step.suggest.slice(0, 3)
    } else if (step.ask) {
      // An approval card; the answer comes in through run.answer (POST .../permissions/:id).
      const options = [
        { optionId: 'allow', name: 'Allow', kind: 'allow_once' },
        { optionId: 'deny', name: 'Deny', kind: 'reject_once' },
      ]
      const answered = new Promise((resolve) => {
        run.answer = (id, optionId) => {
          if (id !== step.ask.id) return null
          if (optionId !== null && !options.some((option) => option.optionId === optionId)) return false
          resolve(optionId)
          run.answer = null
          return optionId === 'allow' ? 'approved' : 'denied'
        }
        signal.addEventListener('abort', () => resolve(undefined), { once: true })
      })
      yield card({
        id: step.ask.id,
        kind: 'permission',
        name: step.ask.kind,
        label: step.ask.title,
        detail: step.ask.detail,
        state: 'pending',
        options,
        chosen: null,
        expiresAt: new Date(now() + 5 * 60_000).toISOString(),
      })
      yield ['status', { text: 'Waiting for your answer' }]
      const choice = await answered
      if (choice === undefined) break
      const approved = choice === 'allow'
      yield card({ id: step.ask.id, state: approved ? 'approved' : 'denied', chosen: approved ? 'Allow' : 'Deny' })
      if (approved) {
        yield card({ id: 'edit-run', kind: 'tool', name: 'edit', label: 'Edit the page (pretend)', state: 'running', detail: null })
        await sleep(600, signal)
        yield card({ id: 'edit-run', state: 'done', detail: '1 file changed' })
        yield card({
          id: 'plan',
          entries: reply.cards.find((item) => item.id === 'plan')?.entries?.map((entry) => ({ ...entry, status: 'completed' })) || [],
        })
        yield* say(step.ask.done || 'Done. This is the demo, so no file changed and nothing was recaptured.')
        if (step.ask.summary && !signal.aborted) reply.summary = step.ask.summary
        reply.suggestions = step.ask.suggest || ["What's still open?"]
      } else {
        yield* say('Okay, I left it as it is. Tell me what you would rather change.')
      }
    }
  }
  if (signal.aborted) {
    reply.status = 'stopped'
    for (const item of reply.cards) {
      if (item.state === 'running') item.state = 'error'
      if (item.state === 'pending') item.state = 'cancelled'
    }
  }
  const full = reply.text
  reply.text = reply.text.trim()
  settleCardPositions(reply, full)
  reply.durationMs = Math.max(0, now() - startedAt)
  // The model and level the chat chose, for the answer's meta line.
  const used = demoUsedOptions(context.options)
  if (used.length) {
    reply.options = used
    reply.model = context.options.find((option) => option.category === 'model')?.currentValue || reply.model
  }
  if (reply.status !== 'done') delete reply.suggestions
  // Usage as a real agent reports it: this answer's tokens and the session's
  // context (fictional numbers, a 128k window).
  const files = (context.files || []).reduce((sum, file) => sum + tokens(file.text), 0)
  const input = 900 + tokens(text) + (context.history || 0) * 120 + files
  const output = tokens(reply.text) + reply.cards.length * 40
  reply.usage = { input, output, total: input + output, contextUsed: input + output, contextSize: 128000 }
  yield ['usage', reply.usage]
  return reply
}
