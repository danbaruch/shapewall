// A comment thread, design-tool style: the first message and its replies with
// avatars, times, an "edited" marker and emoji reactions, a header with the
// resolve check, previous / next thread and a menu, and an inline reply box.
// The same view is the desktop popover at the pin and the phone sheet. The
// composer for a new comment is CommentComposer.jsx.
import { useEffect, useId, useRef, useState } from 'react'
import {
  ArrowUp,
  Bot,
  Brush,
  Check,
  ChevronLeft,
  ChevronRight,
  CircleDot,
  Crosshair,
  ExternalLink,
  History,
  Info,
  Layers,
  Link2,
  MoreHorizontal,
  Pencil,
  Trash2,
  X,
} from 'lucide-react'
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  IconButton,
  Input,
  Tooltip,
} from '../components/ui'
import { cn, formatRelative, saveAuthor, savedAuthor } from '../lib/utils'
import BeforeAfter from './BeforeAfter'
import { AttachButton, ComposerImages, DrawSheet, DrawTools, MessageImages, imageDropProps } from './CommentMedia'
import { imagesPayload, useImageDraft } from './commentImages'
import { drawing, drawingPayload, useDrawing } from './drawing'
import { replyDraftKey, replyDrafts } from './replyDrafts'
import { hasCommentMedia, shownThreadState } from '../../../src/comment-fields.js'
import { COMMENT_MAX, sendsOnEnter } from './commentInput'
import { Reactions } from './Reactions'
import { DictationButton, DictationStatus, dictationPlaceholder } from './DictationButton'
import { ComposerBox, composerFieldClass } from './ComposerBox'
import { useCommentDictation } from './hooks/useCommentDictation'
import { viewportIcon } from './viewports'
import { frameKey } from './commentSide'
import { useResolvedAnchorName } from './anchorNames'
import SendToAgent from './SendToAgent'
import FixWithAgent, { useAgentWork } from './FixWithAgent'
import LocalFix from './LocalFix'
import HostedFix from './HostedFix'
import { isInteractiveAgent } from './hostedAgents'
import { deliveryAgents, mentionDelivery, tokenAuthorHandles } from '../chat/delivery'
import { MentionDelivery } from '../chat/MentionDelivery'
import { MentionText, MentionTextarea } from './Mentions'
import {
  AgentStatusChip,
  AuthorAvatar,
  AuthorLabel,
  FixRef,
  GithubLinks,
  ReopenedChip,
  anchorLabel,
  commentAuthor,
  exactTime,
  replyAuthor,
  safeHttpUrl,
} from './commentParts'

// Reply and edit fields grow with their text, wrapped lines too, then scroll
// (lib/useAutoGrow.js): a reply starts at one line, an edit at two.
const REPLY_GROW = { min: 1, max: 6 }
const EDIT_GROW = { min: 2, max: 8 }

const withNote = (text, note) => (note ? `${text}, ${note}` : text)

// Why there is no reply box, by the viewer's role on the board.
export function replyDenial(role) {
  if (role === 'viewer') return "Viewers can't reply -- ask an admin for access."
  if (role === 'guest') return "This share link can't reply -- ask the board owner."
  return 'Replies are off on this board.'
}

function When({ at, editedAt }) {
  return (
    <span className="inline-flex shrink-0 items-baseline gap-1 text-xs text-faint">
      <Tooltip content={exactTime(at)}>
        <time dateTime={at}>{formatRelative(at)}</time>
      </Tooltip>
      {editedAt ? (
        <Tooltip content={`Edited ${exactTime(editedAt)}`}>
          <span data-sw-edited="true">(edited)</span>
        </Tooltip>
      ) : null}
    </span>
  )
}

// One message: avatar, name, time, text, reactions.
function Message({ author, at, editedAt, children, reactions, canReact, me, onReact, touch, ...props }) {
  return (
    <li className="group/message flex gap-2.5 py-2" {...props}>
      <AuthorAvatar {...author} size={touch ? 'lg' : 'md'} className="mt-0.5" />
      <div className="min-w-0 flex-1">
        <p className="flex min-w-0 flex-wrap items-baseline gap-x-1.5 text-ui">
          <AuthorLabel {...author} />
          <When at={at} editedAt={editedAt} />
        </p>
        {children}
        <Reactions reactions={reactions} canReact={canReact} me={me} onToggle={onReact} touch={touch} />
      </div>
    </li>
  )
}

function EditBox({ comment, busy, onSave, onCancel, touch, people }) {
  const [body, setBody] = useState(comment.body)
  const input = useRef(null)
  const dictation = useCommentDictation({ value: body, setValue: setBody, inputRef: input, max: COMMENT_MAX })
  // A comment with an image or a drawing may lose all its text.
  const wordless = hasCommentMedia(comment)
  const submit = async (event) => {
    event?.preventDefault()
    dictation.cancel()
    const text = body.trim()
    if ((!text && !wordless) || text === comment.body) return onCancel()
    if (await onSave(comment, text)) onCancel()
  }
  return (
    <form className="mt-1 space-y-1.5" onSubmit={submit} data-sw-edit-form={comment.id}>
      <ComposerBox
        touch={touch}
        listening={dictation.active}
        actions={
          <>
            <DictationButton dictation={dictation} touch={touch} disabled={busy} />
            <Button size={touch ? 'touch' : 'sm'} variant="secondary" onClick={onCancel} disabled={busy} data-sw-edit-cancel={comment.id}>
              Cancel
            </Button>
            <Button
              size={touch ? 'touch' : 'sm'}
              variant="default"
              type="submit"
              disabled={busy || (!body.trim() && !wordless)}
              data-sw-edit-save={comment.id}
            >
              Save
            </Button>
          </>
        }
      >
        <label className="block">
          <span className="sr-only">Edit comment {comment.id}</span>
          <MentionTextarea
            grow={EDIT_GROW}
            size={touch ? 'touch' : 'sm'}
            value={body}
            className={composerFieldClass(touch)}
            placeholder={dictation.active ? dictationPlaceholder(dictation) : undefined}
            maxLength={COMMENT_MAX}
            onChange={(value) => {
              dictation.onInput(value)
              setBody(value)
            }}
            people={people}
            onKeyDown={(event) => {
              if (sendsOnEnter(event, touch)) {
                event.preventDefault()
                submit()
              }
            }}
            inputRef={input}
            {...dictation.fieldProps}
            aria-describedby={dictation.describedBy}
            autoFocus
          />
        </label>
        <DictationStatus dictation={dictation} id={dictation.noteId} />
      </ComposerBox>
    </form>
  )
}

// Which environment the comment was left on (commentSide.js sideLabel):
// always while comparing, where the two sides of a card look alike, and
// outside compare mode only for one left on another environment than the
// board shows, whose pin then sits on a capture it was not left on.
function SideChip({ label }) {
  if (!label) return null
  // One of the message's chips (MetaChips), with its note beside it.
  return (
    <span className="inline-flex max-w-full min-w-0 flex-wrap items-center gap-1.5" data-sw-thread-side={label.env}>
      <span className={META_CHIP}>
        <Layers size={11} className="shrink-0" aria-hidden="true" />
        <span className="shrink-0">Left on</span>
        <span className="truncate font-medium text-fg">{label.title}</span>
      </span>
      {label.drawnOn ? <span className="text-[11px] max-lg:text-xs text-faint">Pinned here on the {label.drawnOn} capture</span> : null}
    </span>
  )
}

// The reply box at the bottom of a thread. `askName`: a local board with no
// name saved in this browser asks once (the composer's saved name), so the
// reply is not signed "anonymous". What is written and not sent (text,
// drawing, images) is kept while the page is open (replyDrafts.js), so
// closing the thread does not lose it.
function ReplyBox({ comment, busy, onReply, touch, people, autoFocus, askName = false, onSaveName = null, media = null }) {
  const draftKey = replyDraftKey(media?.boardId, comment.id)
  const [body, setBodyState] = useState(() => replyDrafts.get(draftKey).body)
  const setBody = (value) => {
    setBodyState(value)
    replyDrafts.save(draftKey, { body: value })
  }
  const [asking, setAsking] = useState(() => askName && !savedAuthor())
  const [name, setName] = useState('')
  const nameId = useId()
  const [sheet, setSheet] = useState(false)
  const canAttach = Boolean(media?.attach)
  const canDraw = Boolean(media?.draw)
  const images = useImageDraft({ enabled: canAttach, initial: replyDrafts.get(draftKey).images })
  const kept = images.images
  useEffect(() => {
    replyDrafts.save(draftKey, { images: kept.filter((image) => image.state === 'ready') })
  }, [draftKey, kept])
  const owner = `reply-${comment.id}`
  // In compare mode the drawing goes on the side the comment is on.
  const side = media?.side || null
  const drawKey = frameKey(comment.pageId, comment.viewport, side)
  const shapes = useDrawing((value) => (value?.owner === owner ? value.shapes.length : 0))
  // The reply's drawing is on the page as long as its box is open; its
  // shapes are kept with the draft and picked up again with it.
  useEffect(() => {
    if (!canDraw) return undefined
    const keep = () => {
      const session = drawing.get()
      if (session?.owner === owner && session.key === drawKey) replyDrafts.save(draftKey, { shapes: session.shapes, drawKey })
    }
    const saved = replyDrafts.get(draftKey)
    drawing.start(drawKey, owner, saved.drawKey === drawKey ? saved.shapes : [])
    keep()
    const stop = drawing.subscribe(keep)
    return () => {
      stop()
      drawing.end(owner)
    }
  }, [canDraw, drawKey, owner, draftKey])
  const page = canDraw && touch ? media.pageImage?.(comment.pageId, comment.viewport, side) : null
  const input = useRef(null)
  const dictation = useCommentDictation({ value: body, setValue: setBody, inputRef: input, max: COMMENT_MAX })
  const submit = async (event) => {
    event?.preventDefault()
    dictation.cancel()
    const text = body.trim()
    const session = drawing.get()
    const drawn = session?.owner === owner ? session.shapes : []
    const attached = imagesPayload(images.images)
    // A drawing or an image can be the whole reply.
    if ((!text && !drawn.length && !attached.length) || busy || images.reading) return
    const signed = asking ? name.trim() : ''
    if (signed) {
      saveAuthor(signed)
      onSaveName?.(signed)
    }
    const extra = {
      ...(attached.length ? { images: attached } : {}),
      ...(drawn.length ? { drawing: drawingPayload(drawn) } : {}),
      onImageError: images.setError,
    }
    const submitted = replyDrafts.get(draftKey)
    if (await onReply(comment, text, extra)) {
      // The person can already be writing the next reply or drawing on a different thread.
      const current = replyDrafts.get(draftKey)
      if (current === submitted) {
        setBodyState('')
        images.clear()
        if (drawing.get()?.owner === owner) drawing.set({ shapes: [], tool: null })
        replyDrafts.clear(draftKey)
      } else if (current.shapes === submitted.shapes && current.images === submitted.images) {
        // Text changed during the request. Retire only the media already sent.
        images.clear()
        if (drawing.get()?.owner === owner) drawing.set({ shapes: [], tool: null })
        replyDrafts.save(draftKey, { images: [], shapes: [] })
      }
      if (signed) setAsking(false)
    }
  }
  const errorId = `sw-reply-image-error-${comment.id}`
  const describedBy = [images.error ? errorId : null, dictation.describedBy].filter(Boolean)
  return (
    <form
      className={cn('flex flex-col gap-2 border-t border-line', touch ? 'px-2 py-1.5' : 'px-3 py-2')}
      onSubmit={submit}
      {...imageDropProps(images, canAttach)}
      data-sw-reply-form={comment.id}
    >
      {asking ? (
        <div className="flex w-full items-center gap-2 text-xs text-muted">
          <label className="shrink-0" htmlFor={nameId}>
            Your name
          </label>
          <Input
            id={nameId}
            size={touch ? 'touch' : 'xs'}
            value={name}
            onChange={(event) => setName(event.target.value.slice(0, 60))}
            placeholder="shown on your reply"
            className="flex-1"
            data-sw-reply-author={comment.id}
          />
        </div>
      ) : null}
      <ComposerBox
        touch={touch}
        listening={dictation.active}
        className="w-full"
        toolsProps={{ 'data-sw-reply-media': comment.id }}
        tools={
          <>
            {canDraw && !touch ? (
              <DrawTools
                owner={owner}
                touch={false}
                compact
                className="flex-1"
                leading={canAttach ? <AttachButton draft={images} touch={false} disabled={busy} /> : null}
              />
            ) : canAttach ? (
              <AttachButton draft={images} touch={touch} disabled={busy} />
            ) : null}
            {canDraw && touch && page ? (
              // One icon in the reply's row; the count of shapes drawn rides on it.
              <IconButton
                size="icon"
                variant="ghost"
                className="relative"
                onClick={() => setSheet(true)}
                label={shapes ? `Drawing (${shapes}): edit it` : 'Draw on the page'}
                data-sw-draw-open="true"
              >
                <Brush size={16} className="shrink-0" aria-hidden="true" />
                {shapes ? (
                  <span
                    className="tabular absolute top-1.5 right-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-accent px-1 text-[11px] leading-none font-semibold text-accent-fg"
                    aria-hidden="true"
                  >
                    {shapes}
                  </span>
                ) : null}
              </IconButton>
            ) : null}
          </>
        }
        actions={
          <>
            <DictationButton dictation={dictation} touch={touch} disabled={busy} />
            <IconButton
              type="submit"
              variant="default"
              size={touch ? 'icon' : 'icon-sm'}
              className="rounded-full"
              disabled={busy || images.reading || (!body.trim() && !shapes && !images.images.length)}
              label={busy && images.images.length ? 'Uploading the reply' : 'Send reply'}
              data-sw-reply-send={comment.id}
            >
              <ArrowUp size={16} aria-hidden="true" />
            </IconButton>
          </>
        }
      >
        <label className="block">
          <span className="sr-only">Reply to comment {comment.id}</span>
          <MentionTextarea
            grow={REPLY_GROW}
            size={touch ? 'touch' : 'sm'}
            value={body}
            maxLength={COMMENT_MAX}
            onChange={(value) => {
              dictation.onInput(value)
              setBody(value)
            }}
            people={people}
            className={composerFieldClass(touch)}
            placeholder={dictationPlaceholder(dictation, touch ? 'Reply' : 'Reply, @ to mention')}
            onKeyDown={(event) => {
              if (sendsOnEnter(event, touch)) {
                event.preventDefault()
                submit()
              }
            }}
            inputRef={input}
            {...dictation.fieldProps}
            autoFocus={autoFocus}
            aria-describedby={describedBy.length ? describedBy.join(' ') : undefined}
            data-sw-reply-input={comment.id}
          />
        </label>
        <DictationStatus dictation={dictation} id={dictation.noteId} />
        {canAttach ? (
          <div className="px-2.5 empty:hidden">
            <ComposerImages draft={images} touch={touch} id={errorId} />
          </div>
        ) : null}
      </ComposerBox>
      {media?.attachNote ? (
        <p className="w-full px-1 text-caption text-faint" data-sw-attach-note="true">
          {media.attachNote}
          {canDraw && (!touch || page) && media.drawNote ? ` ` : ''}
        </p>
      ) : null}
      {canDraw && touch && page ? (
        <DrawSheet open={sheet} onClose={() => setSheet(false)} owner={owner} src={page.src} native={page.native} title={media.pageTitle} />
      ) : null}
    </form>
  )
}

// The small grey chips under a comment (its drawing, the element it is
// pinned to, the capture it was left on) share one wrapping line, so they
// read as one strip of facts rather than a stack of loose lines.
const META_CHIP =
  'inline-flex max-w-full min-w-0 items-center gap-1 rounded-full bg-surface-2 px-2 py-0.5 text-[11px] max-lg:text-xs text-muted'

// A note under a message that has a drawing: where it shows. On the current
// capture it is one of the message's chips; on an earlier one it is a line
// of its own with the way to see it.
function DrawingNote({ item, currentVersion, onShow }) {
  if (!item?.drawing?.shapes?.length) return null
  const previous = Boolean(item.drawing.captureVersion && currentVersion && item.drawing.captureVersion !== currentVersion)
  const count = item.drawing.shapes.length
  if (!previous)
    return (
      <span className={META_CHIP} data-sw-message-drawing="current">
        <Brush size={11} className="shrink-0" aria-hidden="true" />
        <span className="truncate">{count === 1 ? 'Drawing on the page' : `${count} drawings on the page`}</span>
      </span>
    )
  return (
    <p className="basis-full text-xs text-muted" data-sw-message-drawing="previous">
      <Brush size={11} className="mr-1 inline-block align-[-1px]" aria-hidden="true" />
      <span>Drawn on the previous capture ({count === 1 ? 'one shape' : `${count} shapes`}).</span>{' '}
      {onShow ? (
        <button
          type="button"
          className="rounded text-accent underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-accent [@media(pointer:coarse)]:py-2.5"
          onClick={onShow}
          data-sw-show-drawing="true"
        >
          View it on Before
        </button>
      ) : null}
    </p>
  )
}

// The chips line under a message: nothing when it has none.
function MetaChips({ children }) {
  return <div className="mt-1.5 flex min-w-0 flex-wrap items-center gap-1.5 empty:hidden">{children}</div>
}

// The whole thread. `can` says what this person may do with this comment
// ({ reply, resolve, react, edit, delete }); `nav` steps through the threads
// in the list (`prevNote` / `nextNote`, e.g. "switches to Phone", say when a
// step changes the viewport); `onClose` is null in the phone sheet (it has
// its own close). When replying is off, `denial` (or one made from `role`)
// says why. `hosted: false` marks a local board, where the reply box asks
// for a name once; `onSaveName` hears it.
export function ThreadView({
  comment,
  page,
  title,
  people,
  touch,
  me,
  can,
  busy,
  actions,
  nav,
  beforeAfter,
  onClose = null,
  editingRef = null,
  denial = null,
  role = null,
  hosted = null,
  localClients = null,
  localPinEditor = false,
  localUseNpx = false,
  // Hosted: the project's agents as this person may use them (null: not
  // known yet), for "Send to <agent>" (SendToAgent.jsx).
  agents = null,
  onSaveName = null,
  media = null,
  // A note about what a jump to this comment changed, with its way back
  // (CanvasNotes.jsx RevealNotice). The phone's thread sheet puts it here
  // because the sheet is a modal: a note left on the canvas under it could
  // not be tapped. On a desktop it stays on the canvas and this is null.
  notice = null,
}) {
  const agentRoleFor = (agentId) => {
    if (!agentId || !Array.isArray(agents?.agents)) return null
    const match = agents.agents.find((item) => item.id === agentId)
    if (!match) return null
    return isInteractiveAgent(match) ? 'chat' : 'watcher'
  }
  // Under the comment and each reply that names an agent handle: whether it
  // reaches that agent, and the handle or button that would (B-04). Hosted
  // boards know their agents; a local board only flags a login token's name.
  const deliveryOf = (text, where, author) => {
    const known = Array.isArray(agents?.agents)
    const list = known ? deliveryAgents(agents) : []
    const chatty = known ? agents.agents.find((item) => isInteractiveAgent(item) && (item.handles || []).length) : null
    return mentionDelivery({
      text,
      author,
      where,
      agents: list,
      people,
      // This thread's own token-written names (the board-wide set is in the @ list's people).
      tokenHandles: tokenAuthorHandles([comment]),
      suggest: chatty ? chatty.handles[0] : null,
      agentsKnown: known,
    })
  }
  const [editing, setEditing] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const pinnedTo = useResolvedAnchorName(media?.boardId, comment) || anchorLabel(comment.anchor)
  const scroller = useRef(null)
  useEffect(() => {
    setEditing(false)
    setConfirming(false)
  }, [comment.id])
  // Escape inside the edit box cancels the edit, not the thread.
  if (editingRef) editingRef.current = editing ? () => setEditing(false) : null
  // New replies scroll into view. A comment with no replies yet stays at its
  // top, so a short sheet (a phone on its side) starts on its author line.
  const replyCount = comment.replies?.length || 0
  useEffect(() => {
    const element = scroller.current
    if (element) element.scrollTop = replyCount ? element.scrollHeight : 0
  }, [comment.id, replyCount])
  const resolved = comment.status === 'resolved'
  // A resolved thread has no agent at work: only "Agent done" still shows,
  // and a fix still waiting on its branch (apply or discard it from the chat;
  // src/comment-fields.js keeps it through a resolve).
  // An open thread shows the status that is current against its reopen.
  const agentStatus = resolved
    ? ['done', 'branch-ready'].includes(comment.agentStatus)
      ? comment.agentStatus
      : null
    : shownThreadState(comment).agentStatus
  const size = touch ? 'icon' : 'icon-sm'
  const ViewportIcon = viewportIcon(comment.viewport, null)
  const fixable = Boolean(actions.onFixAgent) && comment.status === 'open'
  const chips = (comment.reopenCount > 0 && !resolved) || Boolean(agentStatus)
  // The phone's thread sheet (no close of its own: the sheet has it). Its
  // header row already holds previous / next, resolve and more, so Fix with
  // <agent> joins that row instead of taking a band of its own, and the
  // states (Reopened, Agent done, an agent at work) sit above the comment
  // as small chips. The comment is what the sheet shows first.
  const sheet = touch && !onClose
  const agentWork = useAgentWork(comment)
  const fixInRow = sheet && fixable && !agentWork
  const issueUrl = comment.github?.issue ? safeHttpUrl(comment.github.issue.url) : null
  const pageUrl = safeHttpUrl(page?.url)
  const currentVersion = media?.currentVersion?.(comment) || null
  const beforeAfterPair = beforeAfter ? beforeAfter.pairFor(comment) : null
  const beforeAfterNative = beforeAfter ? beforeAfter.nativeFor(comment) : null
  const hasBeforeAfter = Boolean(beforeAfterPair && beforeAfterNative && (beforeAfterPair.before || beforeAfterPair.after))
  const showBefore = () => {
    const element = scroller.current?.querySelector('[data-sw-before-after]')
    element?.scrollIntoView?.({ block: 'nearest' })
    element?.querySelector('[data-sw-compare-handle], [role="tab"]')?.focus?.()
  }
  const localPin =
    localClients &&
    comment.status === 'open' &&
    !comment.authorGuest &&
    !comment.authorAgent &&
    !comment.waitsForOk &&
    comment.body?.trim() &&
    (!comment.environment || comment.environment === 'default') &&
    !comment.imported
  const hostedAgentBlocks = (
    <>
      {actions.onHostedFix ? (
        <HostedFix
          comment={comment}
          list={agents}
          busy={busy}
          touch={touch}
          onFix={actions.onHostedFix}
          onOpenChat={actions.onAskAgent || null}
        />
      ) : null}
      {actions.onSendToAgent && comment.status === 'open' && !(localPin && comment.agentStatus === 'done') ? (
        <SendToAgent
          comment={comment}
          list={agents}
          role={role}
          busy={busy}
          touch={touch}
          onSend={actions.onSendToAgent}
          onRelease={actions.onReleaseAgent || null}
        />
      ) : null}
      {actions.onHostedFix || actions.onClearAgent ? (
        <HostedFix
          slot="status"
          hideReason={Boolean(localPin)}
          comment={comment}
          list={agents}
          busy={busy}
          touch={touch}
          onFix={actions.onHostedFix}
          onOpenChat={actions.onAskAgent || null}
          onClear={actions.onClearAgent || null}
        />
      ) : null}
    </>
  )
  const menu = [
    actions.onCopyLink
      ? { id: 'link', label: 'Copy link', icon: Link2, run: () => actions.onCopyLink(comment), hook: 'data-sw-copy-link' }
      : null,
    can.edit ? { id: 'edit', label: 'Edit', icon: Pencil, run: () => setEditing(true), hook: 'data-sw-edit' } : null,
    actions.onAskAgent
      ? { id: 'agent', label: 'Send to agent', icon: Bot, run: () => actions.onAskAgent(comment), hook: 'data-sw-ask-agent' }
      : null,
    issueUrl
      ? {
          id: 'issue',
          label: `Open issue #${comment.github.issue.number} on GitHub`,
          icon: CircleDot,
          href: issueUrl,
          hook: 'data-sw-github-open',
        }
      : actions.onGithubIssue && can.resolve
        ? {
            id: 'issue',
            label: 'Create a GitHub issue',
            icon: CircleDot,
            run: () => actions.onGithubIssue(comment),
            hook: 'data-sw-github-issue',
          }
        : null,
    actions.onHistory && page
      ? { id: 'history', label: 'Page history', icon: History, run: () => actions.onHistory(comment), hook: 'data-sw-comment-history' }
      : null,
    pageUrl ? { id: 'page', label: 'Open the page', icon: ExternalLink, href: pageUrl, hook: 'data-sw-open-page' } : null,
  ].filter(Boolean)

  return (
    <div className="flex max-h-[inherit] min-h-0 flex-col" data-sw-selected-comment={comment.id} data-sw-thread={comment.id}>
      {/* On desktop the header is also the card's handle (ThreadPopover.jsx): drag it to see what the card
          covers. Its buttons keep their clicks. */}
      <div
        className={cn(
          'flex shrink-0 items-center gap-0.5 border-b border-line',
          touch ? 'px-2 py-1' : 'cursor-grab touch-none py-1 pr-1 pl-3 select-none',
        )}
        data-sw-card-drag-handle={touch ? undefined : 'true'}
      >
        <p className="flex min-w-0 flex-1 items-center gap-1.5 text-xs text-muted" data-sw-thread-title="true">
          {onClose ? (
            <>
              <span className="shrink-0 font-semibold text-fg tabular">#{comment.id}</span>
              <span className="min-w-0 truncate text-fg/80">{title}</span>
              {ViewportIcon ? (
                <Tooltip content={`${comment.viewport[0].toUpperCase()}${comment.viewport.slice(1)} capture`}>
                  <span className="inline-flex shrink-0 text-faint" aria-label={`${comment.viewport} capture`} role="img">
                    <ViewportIcon size={12} aria-hidden="true" />
                  </span>
                </Tooltip>
              ) : (
                <span className="shrink-0 text-faint">· {comment.viewport}</span>
              )}
            </>
          ) : null}
        </p>
        {nav?.total > 1 ? (
          // The two steps read as one control, with where you are between
          // them. On a phone this is how you walk the list: the sheet is a
          // modal, so the list behind it is not there to be tapped, and a
          // chevron on its own did not say what it stepped through. They lead
          // the row there, since the sheet's own title row names the comment
          // and this one would otherwise hang off an empty title.
          <div className={cn('flex shrink-0 items-center gap-0.5', onClose ? null : 'order-first')} data-sw-thread-steps="true">
            <IconButton
              size={size}
              onClick={nav.onPrev}
              label={withNote('Previous thread', nav.prevNote)}
              tooltip={withNote('Previous thread (Left arrow)', nav.prevNote)}
              data-sw-thread-prev="true"
              data-sw-thread-note={nav.prevNote || undefined}
            >
              <ChevronLeft size={16} aria-hidden="true" />
            </IconButton>
            {/* Where you are in the list, on desktop as on a phone (B-20). */}
            <span className="tabular px-0.5 text-xs whitespace-nowrap text-muted" data-sw-thread-step-of="true">
              {nav.index + 1} of {nav.total}
            </span>
            <IconButton
              size={size}
              onClick={nav.onNext}
              label={withNote('Next thread', nav.nextNote)}
              tooltip={withNote('Next thread (Right arrow)', nav.nextNote)}
              data-sw-thread-next="true"
              data-sw-thread-note={nav.nextNote || undefined}
            >
              <ChevronRight size={16} aria-hidden="true" />
            </IconButton>
          </div>
        ) : null}
        {fixInRow ? (
          <FixWithAgent
            comment={comment}
            onFix={actions.onFixAgent}
            onOpenChat={actions.onAskAgent}
            busy={busy}
            touch={touch}
            compact
            className="mr-1"
          />
        ) : null}
        {can.resolve ? (
          <IconButton
            size={size}
            variant={resolved ? 'default' : 'ghost'}
            className={cn('rounded-full', resolved && 'bg-ok text-ok-fg hover:bg-ok/90')}
            disabled={busy}
            aria-pressed={resolved}
            onClick={() => actions.onStatus(comment, resolved ? 'reopen' : 'resolve')}
            label={resolved ? 'Reopen the thread' : 'Resolve the thread'}
            tooltip={resolved ? 'Resolved: reopen' : 'Resolve'}
            {...(resolved ? { 'data-sw-reopen': comment.id } : { 'data-sw-resolve': comment.id })}
          >
            <Check size={16} strokeWidth={2.5} aria-hidden="true" />
          </IconButton>
        ) : resolved ? (
          <span className="mx-1 inline-flex items-center gap-1 rounded-full bg-ok/15 px-2 text-xs leading-6 font-medium text-fg">
            <Check size={12} aria-hidden="true" /> Resolved
          </span>
        ) : null}
        {menu.length || can.delete ? (
          <DropdownMenu>
            <Tooltip content="More">
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size={size} aria-label={`More for comment ${comment.id}`} data-sw-thread-menu={comment.id}>
                  <MoreHorizontal size={16} aria-hidden="true" />
                </Button>
              </DropdownMenuTrigger>
            </Tooltip>
            <DropdownMenuContent align="end">
              {menu.map((item) =>
                item.href ? (
                  <DropdownMenuItem key={item.id} asChild {...{ [item.hook]: comment.id }}>
                    <a href={item.href} target="_blank" rel="noreferrer noopener">
                      <item.icon size={14} aria-hidden="true" /> {item.label}
                    </a>
                  </DropdownMenuItem>
                ) : (
                  <DropdownMenuItem key={item.id} onSelect={item.run} {...{ [item.hook]: comment.id }}>
                    <item.icon size={14} aria-hidden="true" /> {item.label}
                  </DropdownMenuItem>
                ),
              )}
              {can.delete ? (
                <>
                  {menu.length ? <DropdownMenuSeparator /> : null}
                  <DropdownMenuItem tone="danger" onSelect={() => setConfirming(true)} data-sw-delete={comment.id}>
                    <Trash2 size={14} aria-hidden="true" /> Delete thread
                  </DropdownMenuItem>
                </>
              ) : null}
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
        {onClose ? (
          <IconButton size={size} onClick={onClose} label="Close the thread" tooltip="Close (Esc)" data-sw-thread-close="true">
            <X size={16} aria-hidden="true" />
          </IconButton>
        ) : null}
      </div>

      {/* What a jump changed to show this comment, and the way back: a strip
          of its own under the header, so it covers none of the thread's
          controls and adds nothing to the sheet's height (BoardPanels.jsx). */}
      {notice ? <div className="shrink-0">{notice}</div> : null}

      {!sheet && (fixable || chips) ? (
        <div className="flex min-h-10 shrink-0 flex-wrap items-center gap-1.5 border-b border-line px-3 py-1.5" data-sw-thread-agent="true">
          <ReopenedChip comment={comment} />
          {/* While the agent works, Fix with agent says so itself. */}
          {fixable && ['queued', 'working'].includes(agentStatus) ? null : (
            <AgentStatusChip status={agentStatus} at={comment.agentStatusAt} branch={comment.agentBranch || null} />
          )}
          <span className="min-w-0 flex-1" />
          {fixable ? (
            <FixWithAgent comment={comment} onFix={actions.onFixAgent} onOpenChat={actions.onAskAgent} busy={busy} touch={touch} />
          ) : null}
        </div>
      ) : null}
      <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto px-3">
        {/* The phone sheet: the states above the comment, in its scrolling
            box, and an agent at work with its way into the chat. */}
        {sheet && ((fixable && !fixInRow) || chips) ? (
          <div className="flex min-w-0 flex-wrap items-center gap-1.5 pt-2" data-sw-thread-agent="true">
            <ReopenedChip comment={comment} />
            {fixable && ['queued', 'working'].includes(agentStatus) ? null : (
              <AgentStatusChip status={agentStatus} at={comment.agentStatusAt} branch={comment.agentBranch || null} />
            )}
            {fixable && !fixInRow ? (
              <FixWithAgent comment={comment} onFix={actions.onFixAgent} onOpenChat={actions.onAskAgent} busy={busy} touch={touch} />
            ) : null}
          </div>
        ) : null}
        {comment.orphanReason ? <p className="pt-2 text-xs text-muted">{comment.orphanReason}</p> : null}
        {comment.imported && comment.agentStatus ? <p className="pt-2 text-xs text-muted">Imported agent status (history)</p> : null}
        {/* Hosted: "Fix with <agent>" (a fix on a branch, each edit allowed on a card), then "Send to agent".
            Above the comment on a desktop; under it in the phone's sheet,
            where the comment is what the sheet shows first. */}
        {sheet ? null : hostedAgentBlocks}
        <ol className="divide-y divide-line/60" aria-label={`Comment ${comment.id} and replies`}>
          <Message
            author={commentAuthor(comment)}
            at={comment.createdAt}
            editedAt={comment.editedAt}
            reactions={comment.reactions}
            canReact={can.react}
            me={me}
            onReact={(emoji) => actions.onReact(comment, emoji, null)}
            touch={touch}
            data-sw-message="comment"
          >
            {editing ? (
              <EditBox
                comment={comment}
                busy={busy}
                onSave={actions.onEdit}
                onCancel={() => setEditing(false)}
                touch={touch}
                people={people}
              />
            ) : comment.body ? (
              <MentionText
                text={comment.body}
                plain={Boolean(comment.authorGuest)}
                links
                className="block text-ui break-words whitespace-pre-wrap text-fg"
              />
            ) : null}
            {!editing && comment.body && !comment.authorGuest ? (
              <MentionDelivery line={deliveryOf(comment.body, 'comment', comment)} className="mt-1" />
            ) : null}
            <MessageImages boardId={media?.boardId} images={comment.images} touch={touch} label={`Comment ${comment.id}`} />
            <MetaChips>
              <DrawingNote item={comment} currentVersion={currentVersion} onShow={showBefore} />
              {comment.anchor ? (
                <Tooltip content={<span className="font-mono text-[11px] max-lg:text-xs break-all">{comment.anchor.selector}</span>}>
                  <span className={META_CHIP} data-sw-thread-anchor="true" tabIndex={0}>
                    <Crosshair size={11} className="shrink-0" aria-hidden="true" />
                    <span className="shrink-0">Pinned to</span>
                    <span className="truncate text-fg">{pinnedPhrase(pinnedTo)}</span>
                  </span>
                </Tooltip>
              ) : null}
              <SideChip label={media?.sideLabel || null} />
              {page?.note ? (
                <span className="inline-flex min-w-0 items-center gap-1 text-xs text-faint" data-sw-page-note="true">
                  <Info size={11} className="shrink-0" aria-hidden="true" /> {page.note}
                </span>
              ) : null}
            </MetaChips>
            {comment.resolution ? <p className="mt-1.5 rounded bg-ok/10 px-2 py-1 text-xs text-fg">Fix: {comment.resolution}</p> : null}
            <FixRef value={comment.fixRef} touch={touch} />
            <GithubLinks github={comment.github} touch={touch} />
          </Message>
          <li className="empty:hidden">
            {' '}
            {localPin && !agentWork && !['done', 'branch-ready'].includes(comment.agentStatus) ? (
              <LocalFix
                direct={localPinEditor}
                useNpx={localUseNpx}
                key={comment.id}
                clients={localClients}
                id={comment.id}
                board={media?.boardId}
                retry={comment.agentStatus === 'needs-human'}
              />
            ) : null}
          </li>
          {sheet && (localPin || actions.onHostedFix || actions.onSendToAgent || actions.onClearAgent) ? (
            <li className="empty:hidden" data-sw-thread-agent-actions="true">
              {hostedAgentBlocks}
            </li>
          ) : null}
          {(comment.replies || []).length ? (
            <li data-sw-replies="true">
              <ol className="divide-y divide-line/60" aria-label="Replies">
                {comment.replies.map((reply) => (
                  <Message
                    key={reply.id}
                    author={{ ...replyAuthor(reply), agentRole: agentRoleFor(reply.agentId) }}
                    at={reply.createdAt}
                    reactions={reply.reactions}
                    canReact={can.react}
                    me={me}
                    onReact={(emoji) => actions.onReact(comment, emoji, reply.id)}
                    touch={touch}
                    data-sw-reply={reply.id}
                  >
                    {reply.body ? (
                      <MentionText
                        text={reply.body}
                        plain={Boolean(reply.guest)}
                        links
                        className="block text-ui break-words whitespace-pre-wrap text-fg"
                      />
                    ) : null}
                    {reply.body && !reply.guest ? <MentionDelivery line={deliveryOf(reply.body, 'reply', reply)} className="mt-1" /> : null}
                    <MessageImages boardId={media?.boardId} images={reply.images} touch={touch} label={`Reply ${reply.id}`} />
                    <MetaChips>
                      <DrawingNote item={reply} currentVersion={currentVersion} onShow={showBefore} />
                    </MetaChips>
                  </Message>
                ))}
              </ol>
            </li>
          ) : null}
          {hasBeforeAfter ? (
            <li className="py-2" data-sw-before-after-item="true">
              <BeforeAfter
                comment={comment}
                pair={beforeAfterPair}
                native={beforeAfterNative}
                urlFor={beforeAfter.urlFor}
                onImageError={beforeAfter.onImageError}
                touch={touch}
              />
            </li>
          ) : null}
        </ol>
      </div>

      {confirming ? (
        <div className="flex shrink-0 items-center gap-2 border-t border-line bg-bad/10 px-3 py-2 text-xs text-fg" role="alert">
          <span className="min-w-0 flex-1">Delete this thread and its replies for good?</span>
          <Button size={touch ? 'touch' : 'xs'} variant="secondary" onClick={() => setConfirming(false)} disabled={busy}>
            Cancel
          </Button>
          <Button
            size={touch ? 'touch' : 'xs'}
            variant="secondary"
            className="text-bad"
            onClick={() => actions.onDelete(comment)}
            disabled={busy}
            data-sw-delete-confirm={comment.id}
          >
            <Trash2 size={13} aria-hidden="true" /> Delete
          </Button>
        </div>
      ) : null}
      {can.reply ? (
        <ReplyBox
          key={comment.id}
          comment={comment}
          busy={busy}
          onReply={actions.onReply}
          touch={touch}
          people={people}
          askName={hosted === false}
          onSaveName={onSaveName}
          media={media}
        />
      ) : (
        <p className="shrink-0 border-t border-line px-3 py-2 text-xs text-muted" data-sw-reply-denied={role || 'true'}>
          {denial || replyDenial(role)}
        </p>
      )}
    </div>
  )
}

// "Pinned to a group" for an element known only by its kind ("Group"),
// "Pinned to Button · Save" for a named one (B-24).
export function pinnedPhrase(name) {
  const text = String(name || '')
  if (!text || text.includes(' · ')) return text
  const kind = text.toLowerCase()
  return `${/^[aeiou]/.test(kind) ? 'an' : 'a'} ${kind}`
}
