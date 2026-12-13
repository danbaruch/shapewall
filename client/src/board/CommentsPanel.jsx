// The comments list beside the canvas (a sheet on phones). It mirrors the
// pins: picking a thread flies to its pin and opens it there, hovering one
// lights up its pin (and a hovered pin lights up its row), and threads with
// news since you last opened them carry a dot.
import { Fragment, useEffect, useRef, useState } from 'react'
import { AnimatePresence, LayoutMotion, listItem, m, usePresenceProps } from '../lib/animate'
import { useBoardView, useBoardViewStore } from './boardView'
import { viewportIcon, viewportLabel } from './viewports'
import {
  Brush,
  Check,
  CheckCheck,
  Image as ImageIcon,
  Info,
  Link2,
  ListChecks,
  Loader2,
  MessageSquare,
  MoreHorizontal,
  RotateCcw,
  Route,
  Search,
  Send,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react'
import {
  Badge,
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  EmptyState,
  IconButton,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
  Toggle,
  ToggleGroup,
  Tooltip,
} from '../components/ui'
import { PanelHeader } from '../components/panel-header'
import { cn, formatRelative } from '../lib/utils'
import { MentionText } from './Mentions'
import { COMMENT_STATES } from './flow'
import { AgentStatusChip, AuthorAvatar, ReopenedChip, commentAuthor } from './commentParts'
import { useCommentAgentFocus } from '../chat/agentFocus'
import { BatchProgress, SelectBox, batchRunning, batchable } from './BatchFixes'
import { commentText, shownThreadState } from '../../../src/comment-fields.js'
import { commentMentionsPerson } from '../../../src/mentions.js'

// "No filter" in the state and mention selects (Radix items cannot be "").
const ANY = '__any'

export const FILTERS = [
  { id: 'open', label: 'Open' },
  { id: 'resolved', label: 'Resolved' },
  { id: 'all', label: 'All' },
]

function reactionSummary(comment) {
  const all = [...(comment.reactions || []), ...(comment.replies || []).flatMap((reply) => reply.reactions || [])]
  const counts = new Map()
  for (const entry of all) counts.set(entry.emoji, (counts.get(entry.emoji) || 0) + entry.count)
  return [...counts.entries()].slice(0, 3)
}

// The state chip at the right of a row's first line: the agent at work
// right now (the live chat turn), then the stored agent status, reopened,
// resolved.
function RowState({ comment }) {
  const focus = useCommentAgentFocus(comment.id)
  if (comment.status === 'resolved')
    return (
      <Badge tone="ok" data-sw-comment-state="resolved">
        <Check size={10} aria-hidden="true" /> Resolved
      </Badge>
    )
  if (focus?.state === 'working' || focus?.state === 'waiting')
    return (
      <Badge tone={focus.state === 'waiting' ? 'warn' : 'accent'} data-sw-agent-live={focus.state}>
        <Loader2 size={10} className="motion-safe:animate-spin" aria-hidden="true" />
        {focus.state === 'waiting' ? 'Needs your OK' : 'Agent working'}
      </Badge>
    )
  const shown = shownThreadState(comment)
  if (shown.agentStatus) return <AgentStatusChip status={shown.agentStatus} at={comment.agentStatusAt} />
  return <ReopenedChip comment={comment} />
}

// `pick`: Select mode for batch/bulk actions ({ checked, onChange, disabled }), or null.
function Row({
  comment,
  title,
  selected,
  unread,
  mentionsMe = false,
  touch,
  onFocus,
  onHover,
  pick = null,
  rowActions = null,
  order = '',
}) {
  // Its own answer from the view store: hovering a pin re-renders one row.
  const hovered = useBoardView((state) => state.hoveredId === comment.id)
  const [menuOpen, setMenuOpen] = useState(false)
  const author = commentAuthor(comment)
  const replies = comment.replies?.length || 0
  const reactions = reactionSummary(comment)
  const thread = [comment, ...(comment.replies || [])]
  const imageCount = thread.reduce((sum, item) => sum + (item.images?.length || 0), 0)
  const drawn = thread.some((item) => item.drawing?.shapes?.length)
  const ViewportIcon = viewportIcon(comment.viewport)
  const { style: exitStyle, ...presence } = usePresenceProps({ 'data-sw-batch-row': pick ? comment.id : undefined })
  const canDelete = Boolean(rowActions?.canDelete?.(comment))
  const hasMenu = Boolean(rowActions && (rowActions.canResolve || rowActions.onSendToChat || rowActions.onCopyLink || canDelete))
  return (
    // In and out with a fade (a row leaving folds its height, so the rest
    // close up), and a move to its new place when the order changes. Only
    // the order is a reason to measure (layoutDependency): hovering a pin
    // re-renders a row and must not measure the whole list.
    <m.li
      layout="position"
      layoutDependency={order}
      {...listItem}
      exit={{ ...listItem.exit, height: 0, overflow: 'hidden' }}
      style={exitStyle}
      onContextMenu={
        hasMenu
          ? (event) => {
              event.preventDefault()
              setMenuOpen(true)
            }
          : undefined
      }
      className={cn(
        'group/row relative',
        selected
          ? 'bg-accent/10 shadow-[inset_3px_0_0_var(--accent)]'
          : hovered
            ? 'bg-surface-2'
            : mentionsMe && unread
              ? 'bg-accent/[0.04]'
              : '',
        comment.status === 'resolved' && !selected && 'opacity-80',
        pick && 'flex items-start',
      )}
      {...presence}
    >
      {pick ? (
        <span className={cn('flex shrink-0 items-center', touch ? 'pt-1.5 pl-1' : 'pt-3 pl-1.5')}>
          <SelectBox
            checked={pick.checked}
            onChange={pick.onChange}
            disabled={pick.disabled}
            touch={touch}
            label={`Select comment #${comment.id}`}
            data-sw-batch-select={comment.id}
          />
        </span>
      ) : null}
      <button
        type="button"
        onClick={() => onFocus(comment)}
        onMouseEnter={onHover ? () => onHover(comment.id) : undefined}
        onMouseLeave={onHover ? () => onHover(null) : undefined}
        onFocus={onHover ? () => onHover(comment.id) : undefined}
        onBlur={onHover ? () => onHover(null) : undefined}
        aria-current={selected ? 'true' : undefined}
        className={cn(
          'sw-gutter-pad flex w-full gap-2.5 px-3 py-3 text-left transition-colors hover:bg-surface-2 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent',
          touch && 'min-h-11',
          pick && 'min-w-0 flex-1 pl-1.5',
        )}
        data-sw-comment={comment.id}
        data-sw-comment-unread={unread ? 'true' : undefined}
        data-sw-comment-mentions-me={mentionsMe ? 'true' : undefined}
        data-sw-comment-selected={selected ? 'true' : undefined}
      >
        <AuthorAvatar {...author} size={touch ? 'lg' : 'md'} className="mt-0.5" />
        <span className="min-w-0 flex-1">
          <span className="flex min-w-0 items-center gap-1.5 text-ui">
            <span className={cn('min-w-0 truncate text-fg', unread ? 'font-bold' : 'font-semibold')}>{author.name}</span>
            <span className="shrink-0 text-xs text-faint">{formatRelative(comment.createdAt)}</span>
            <span className="ml-auto flex shrink-0 items-center gap-1.5">
              {mentionsMe && unread ? (
                <Badge tone="ok" className="bg-ok/15 text-ok" data-sw-mention-me-badge="true">
                  @me
                </Badge>
              ) : null}
              <RowState comment={comment} />
              {unread ? (
                <span className="h-2 w-2 shrink-0 rounded-full bg-accent" aria-label="Unread" role="img" data-sw-unread-dot="true" />
              ) : null}
            </span>
          </span>
          <MentionText
            text={commentText(comment)}
            plain={Boolean(comment.authorGuest)}
            className="mt-0.5 line-clamp-2 block text-ui break-words text-fg"
          />
          <span className="mt-1.5 flex min-w-0 items-center gap-2 text-xs text-muted">
            <span
              className={cn(
                'inline-flex h-5 min-w-0 items-center gap-1 rounded bg-surface-2 px-1.5 text-[11px] max-lg:text-xs text-muted min-[1920px]:text-xs',
                touch && 'text-xs',
              )}
              data-sw-comment-page="true"
            >
              <span className="shrink-0 font-semibold text-fg/70 tabular">#{comment.id}</span>
              <span className="min-w-0 truncate">{title}</span>
              <ViewportIcon
                size={11}
                className="shrink-0 text-faint"
                role="img"
                aria-label={comment.viewport ? viewportLabel(comment.viewport) : undefined}
              >
                {comment.viewport ? <title>{viewportLabel(comment.viewport)}</title> : null}
              </ViewportIcon>
            </span>
            {replies ? (
              <span
                className="inline-flex shrink-0 items-center gap-0.5 tabular"
                aria-label={`${replies} ${replies === 1 ? 'reply' : 'replies'}`}
              >
                <MessageSquare size={11} aria-hidden="true" />
                <span aria-hidden="true">{replies}</span>
              </span>
            ) : null}
            {imageCount ? (
              <span
                className="inline-flex shrink-0 items-center gap-0.5 tabular"
                aria-label={`${imageCount} ${imageCount === 1 ? 'image' : 'images'}`}
                data-sw-comment-images={imageCount}
              >
                <ImageIcon size={11} aria-hidden="true" />
                <span aria-hidden="true">{imageCount}</span>
              </span>
            ) : null}
            {drawn ? (
              <span className="inline-flex shrink-0 items-center" aria-label="Has a drawing" role="img" data-sw-comment-drawn="true">
                <Brush size={11} aria-hidden="true" />
              </span>
            ) : null}
            {reactions.map(([emoji, count]) => (
              <span key={emoji} className="shrink-0" aria-label={`${count} ${emoji}`}>
                {emoji}
                {count > 1 ? <span className="ml-0.5 tabular">{count}</span> : null}
              </span>
            ))}
            {shownThreadState(comment).reopened === 'past' ? <ReopenedChip comment={comment} /> : null}
          </span>
          {comment.orphanReason ? <span className="mt-1 block text-xs text-muted">{comment.orphanReason}</span> : null}
          {comment.imported && comment.agentStatus ? <span className="mt-1 block text-xs text-faint">Imported history</span> : null}
        </span>
      </button>
      {hasMenu && !pick ? (
        <div
          className={cn(
            'absolute right-2 bottom-2 z-10 transition-opacity',
            touch || menuOpen ? 'opacity-100' : 'opacity-0 group-hover/row:opacity-100 group-focus-within/row:opacity-100',
          )}
        >
          <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                aria-label={`Actions for comment #${comment.id}`}
                data-sw-comment-menu={comment.id}
                onClick={(event) => event.stopPropagation()}
                className={cn(
                  'inline-flex items-center justify-center rounded-md border border-line bg-surface/95 text-muted shadow-xs transition-colors hover:bg-surface-2 hover:text-fg focus-visible:outline-2 focus-visible:outline-accent',
                  touch ? 'h-9 w-9' : 'h-6 w-6',
                )}
              >
                <MoreHorizontal size={14} aria-hidden="true" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-48" data-sw-comment-menu-content={comment.id}>
              {rowActions.canResolve ? (
                <DropdownMenuItem
                  onSelect={() => rowActions.onSetStatus(comment, comment.status === 'resolved' ? 'reopen' : 'resolve')}
                  data-sw-comment-menu-status={comment.status === 'resolved' ? 'reopen' : 'resolve'}
                >
                  {comment.status === 'resolved' ? (
                    <>
                      <RotateCcw size={14} aria-hidden="true" /> Reopen
                    </>
                  ) : (
                    <>
                      <Check size={14} aria-hidden="true" /> Resolve
                    </>
                  )}
                </DropdownMenuItem>
              ) : null}
              {rowActions.onSendToChat ? (
                <DropdownMenuItem onSelect={() => rowActions.onSendToChat([comment])} data-sw-comment-menu-chat="true">
                  <Send size={14} aria-hidden="true" /> Send to chat
                </DropdownMenuItem>
              ) : null}
              {rowActions.onCopyLink ? (
                <DropdownMenuItem onSelect={() => rowActions.onCopyLink(comment)} data-sw-comment-menu-copy="true">
                  <Link2 size={14} aria-hidden="true" /> Copy link
                </DropdownMenuItem>
              ) : null}
              {canDelete ? (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem tone="danger" onSelect={() => rowActions.onDelete(comment)} data-sw-comment-menu-delete="true">
                    <Trash2 size={14} aria-hidden="true" /> Delete
                  </DropdownMenuItem>
                </>
              ) : null}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      ) : null}
    </m.li>
  )
}

export default function CommentsPanel({
  comments,
  commentsLoaded,
  loadError,
  onRetry,
  filter,
  counts,
  onFilter,
  selectedId = null,
  onFocus,
  returningToList = null,
  onHover = null,
  unread = new Set(),
  onMarkAllRead = null,
  canAct,
  targetTitle,
  touch,
  journeyFilter = null,
  heading = true,
  onClose = null,
  onResetBrowserComments = null,
  people = [],
  myHandle = null,
  myMentionCount = 0,
  unreadMentionCount = 0,
  narrow = null,
  // Batch fixes (BatchFixes.jsx useBatchFixes, plus agentName, onConfirm,
  // onOpenThread), or null: nothing of it renders when they are off.
  batch = null,
  // Quick per-row actions (context menu + `...`) and bulk actions:
  // { canResolve, onSetStatus, onSendToChat, onCopyLink, canDelete, onDelete }.
  rowActions = null,
}) {
  // A thread picked from a pin or a link scrolls into view in the list.
  const listRef = useRef(null)
  useEffect(() => {
    if (selectedId === null) return
    const item = listRef.current?.querySelector(`[data-sw-comment="${selectedId}"]`)
    item?.scrollIntoView?.({ block: 'nearest' })
  }, [selectedId, comments.length])
  // A hovered pin's row scrolls into view too (desktop list only).
  const view = useBoardViewStore()
  useEffect(() => {
    if (touch) return undefined
    let last = view.get().hoveredId
    return view.subscribe(() => {
      const { hoveredId } = view.get()
      if (hoveredId === last) return
      last = hoveredId
      if (hoveredId !== null) listRef.current?.querySelector(`[data-sw-comment="${hoveredId}"]`)?.scrollIntoView?.({ block: 'nearest' })
    })
  }, [touch, view])
  const narrowing = Boolean(narrow && (narrow.query || narrow.state || narrow.mention))
  const filteringMe = Boolean(myHandle && narrow?.mention === myHandle)
  // On a phone the state and mention filters fold under a Filters button
  // beside the search: three rows of controls above the list left it a
  // third of the sheet (and none of it on a phone held sideways). They open
  // by themselves when the sheet opens with one set, and the button says how
  // many are while they are folded.
  const filtersSet = narrow ? Number(Boolean(narrow.state)) + Number(Boolean(narrow.mention && !filteringMe)) : 0
  const [filtersOpen, setFiltersOpen] = useState(() => filtersSet > 0)
  const filtersShown = !touch || filtersOpen
  const otherPeople = myHandle ? people.filter((person) => person.handle !== myHandle) : people
  const unreadShown = comments.filter((comment) => unread.has(comment.id)).length
  const unreadMentionsShown = myHandle
    ? comments.filter((comment) => unread.has(comment.id) && commentMentionsPerson(comment, myHandle, people)).length
    : 0
  const batchOn = Boolean(batch?.offered)
  const selecting = batchOn && batch.selecting
  const candidates = selecting ? comments.filter(batchable) : []
  const chosen = selecting ? batch.selected.filter((id) => candidates.some((comment) => comment.id === id)) : []
  const [bulkMode, setBulkMode] = useState(false)
  const [bulkIds, setBulkIds] = useState([])
  const [bulkBusy, setBulkBusy] = useState(false)
  const [bulkConfirmDelete, setBulkConfirmDelete] = useState(false)
  const canBulk = Boolean(
    canAct && !selecting && rowActions && (rowActions.canResolve || rowActions.onSendToChat || rowActions.onDelete) && comments.length > 0,
  )
  const bulkSelecting = canBulk && bulkMode
  const bulkSelected = bulkSelecting ? comments.filter((comment) => bulkIds.includes(comment.id)) : []
  const bulkOpen = bulkSelected.filter((comment) => comment.status === 'open')
  const bulkResolved = bulkSelected.filter((comment) => comment.status === 'resolved')
  const bulkDeletable = bulkSelected.filter((comment) => rowActions?.canDelete?.(comment))
  useEffect(() => {
    if (selecting || !canAct) {
      setBulkMode(false)
      setBulkIds([])
      setBulkConfirmDelete(false)
    }
  }, [selecting, canAct])
  const toggleBulkId = (id) => {
    setBulkConfirmDelete(false)
    setBulkIds((current) => (current.includes(id) ? current.filter((item) => item !== id) : [...current, id]))
  }
  const exitBulk = () => {
    setBulkMode(false)
    setBulkIds([])
    setBulkConfirmDelete(false)
  }
  const runBulkStatus = async (items, action) => {
    if (!items.length || !rowActions?.onSetStatus || bulkBusy) return
    setBulkBusy(true)
    try {
      for (const comment of items) await rowActions.onSetStatus(comment, action)
      exitBulk()
    } finally {
      setBulkBusy(false)
    }
  }
  const runBulkDelete = async () => {
    if (!bulkDeletable.length || !rowActions?.onDelete || bulkBusy) return
    if (!bulkConfirmDelete) {
      setBulkConfirmDelete(true)
      return
    }
    setBulkBusy(true)
    try {
      for (const comment of bulkDeletable) await rowActions.onDelete(comment)
      exitBulk()
    } finally {
      setBulkBusy(false)
    }
  }
  const size = touch ? 'touch' : 'xs'
  const listKey = [filter, narrow?.query || '', narrow?.state || '', narrow?.mention || '', journeyFilter?.on ? 'journey' : ''].join('|')
  useEffect(() => {
    const origin = returningToList?.current
    if (selectedId != null || !origin || !commentsLoaded) return undefined
    const frame = requestAnimationFrame(() => {
      returningToList.current = null
      if (origin.key !== listKey || !listRef.current) return
      const list = listRef.current
      list.querySelector(`[data-sw-comment="${origin.id}"]`)?.focus({ preventScroll: true })
      list.scrollTop = origin.top
      const body = list.closest('[data-sw-dialog-body]')
      if (body) body.scrollTop = origin.sheetTop
    })
    return () => cancelAnimationFrame(frame)
  }, [commentsLoaded, listKey, returningToList, selectedId])
  const openRow = (comment) => {
    const list = listRef.current
    onFocus(comment, { id: comment.id, key: listKey, top: list.scrollTop, sheetTop: list.closest('[data-sw-dialog-body]')?.scrollTop || 0 })
  }
  const order = comments.map((comment) => comment.id).join(',')
  return (
    <>
      <div className="shrink-0 border-b border-line">
        {heading ? (
          <PanelHeader
            icon={MessageSquare}
            title="Comments"
            onClose={onClose}
            closeLabel="Close comments"
            closeProps={{ 'data-sw-comments-close': 'true' }}
          />
        ) : null}
        <div className={cn('px-3 pb-2.5', heading ? '' : 'pt-2.5')}>
          <ToggleGroup
            label="Show comments"
            value={filter}
            onChange={onFilter}
            large={touch}
            className="w-full"
            options={FILTERS.map((item) => ({
              ...item,
              count: commentsLoaded ? (item.id === 'all' ? counts.open + counts.resolved : counts[item.id]) : undefined,
            }))}
          />
        </div>
      </div>
      {narrow ? (
        <div className="space-y-1.5 border-b border-line px-3 py-2" data-sw-comment-narrow="true">
          <div className="flex items-center gap-1.5">
            <div className="min-w-0 flex-1">
              <Input
                type="search"
                icon={Search}
                size={touch ? 'touch' : 'xs'}
                value={narrow.query}
                onChange={(event) => narrow.onQuery(event.target.value.slice(0, 120))}
                placeholder={touch ? 'Search comments' : 'Search text, people, pages, #id'}
                aria-label="Search comments"
                data-sw-comment-search="true"
              />
            </div>
            {myHandle ? (
              <Tooltip
                content={
                  filteringMe
                    ? `Showing comments mentioning you (@${myHandle}). Click to show all.`
                    : `Show only comments mentioning you (@${myHandle})${unreadMentionCount ? ` (${unreadMentionCount} unread)` : ''}`
                }
              >
                <Toggle
                  variant="outline"
                  size={touch ? 'touch' : 'xs'}
                  pressed={filteringMe}
                  onPressedChange={(on) => narrow.onMention(on ? myHandle : null)}
                  className={cn(
                    'gap-1 px-2 aria-pressed:border-accent aria-pressed:bg-accent/10 aria-pressed:text-fg',
                    !filteringMe && unreadMentionCount > 0 && 'border-accent/50 text-fg',
                  )}
                  aria-label={`Mentioning me (@${myHandle})${myMentionCount ? `, ${myMentionCount}` : ''}${unreadMentionCount ? `, ${unreadMentionCount} unread` : ''}`}
                  data-sw-comment-mention-me="true"
                  data-sw-unread-mentions={unreadMentionCount || undefined}
                >
                  <span>@me</span>
                  {myMentionCount > 0 ? (
                    <span
                      className={cn(
                        'tabular rounded-full px-1.5 text-[11px] max-lg:text-xs leading-4 font-semibold',
                        unreadMentionCount > 0 || filteringMe ? 'bg-accent text-accent-fg' : 'bg-fg/[0.07] text-fg',
                      )}
                      aria-hidden="true"
                    >
                      {myMentionCount}
                    </span>
                  ) : null}
                </Toggle>
              </Tooltip>
            ) : null}
            {touch ? (
              <IconButton
                size="icon"
                variant="ghost"
                className={cn('relative', filtersOpen && 'bg-surface-2 text-fg')}
                aria-expanded={filtersShown}
                aria-controls="sw-comment-filters"
                onClick={() => setFiltersOpen((open) => !open)}
                label={filtersSet ? `Filters, ${filtersSet} on` : 'Filters'}
                data-sw-comment-filters-toggle={filtersShown ? 'open' : 'closed'}
              >
                <SlidersHorizontal size={16} aria-hidden="true" />
                {filtersSet ? (
                  <span
                    className="tabular absolute top-1.5 right-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-accent px-1 text-[11px] leading-none font-semibold text-accent-fg"
                    aria-hidden="true"
                  >
                    {filtersSet}
                  </span>
                ) : null}
              </IconButton>
            ) : null}
          </div>
          <div className={cn('flex items-center gap-1.5', !filtersShown && 'hidden')} id="sw-comment-filters">
            <Select value={narrow.state || ANY} onValueChange={(value) => narrow.onState(value === ANY ? null : value)}>
              <SelectTrigger size={touch ? 'touch' : 'xs'} className="flex-1" aria-label="Comment state" data-sw-comment-state="true">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ANY}>Any state</SelectItem>
                {COMMENT_STATES.map((item, index) => (
                  <Fragment key={item.id}>
                    {item.group !== COMMENT_STATES[index - 1]?.group ? <SelectSeparator /> : null}
                    <SelectItem value={item.id}>{item.label}</SelectItem>
                  </Fragment>
                ))}
              </SelectContent>
            </Select>
            <Select value={narrow.mention || ANY} onValueChange={(value) => narrow.onMention(value === ANY ? null : value)}>
              <SelectTrigger size={touch ? 'touch' : 'xs'} className="flex-1" aria-label="Mentioning" data-sw-comment-mention="true">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ANY}>Anyone mentioned</SelectItem>
                {myHandle ? (
                  <>
                    <SelectSeparator />
                    <SelectItem value={myHandle} data-sw-mention-me-option="true">
                      @me (@{myHandle})
                    </SelectItem>
                  </>
                ) : null}
                {otherPeople.length ? <SelectSeparator /> : null}
                {otherPeople.map((person) => (
                  <SelectItem key={person.handle} value={person.handle}>
                    @{person.handle}
                    {person.role ? ' (' + person.role + ')' : ''}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {narrowing ? (
              <IconButton
                size={touch ? 'icon' : 'icon-xs'}
                onClick={narrow.onClear}
                label="Clear search and filters"
                data-sw-comment-narrow-clear="true"
              >
                <X size={14} aria-hidden="true" />
              </IconButton>
            ) : null}
          </div>
        </div>
      ) : null}
      {onResetBrowserComments ? (
        <div
          className="flex items-center gap-2 border-b border-line bg-surface-2/60 px-3 py-2 text-xs text-muted"
          data-sw-browser-comments="true"
        >
          <Info size={13} className="shrink-0" aria-hidden="true" />
          <span className="min-w-0 flex-1">Demo: comments you add stay in this browser.</span>
          <Button
            variant="ghost"
            size={touch ? 'touch' : 'xs'}
            className="text-fg"
            onClick={onResetBrowserComments}
            data-sw-browser-comments-reset="true"
          >
            Reset
          </Button>
        </div>
      ) : null}
      {journeyFilter ? (
        <div className="border-b border-line px-3 py-2">
          <Tooltip
            content={
              journeyFilter.on
                ? `Showing only comments on pages in ${journeyFilter.name}. Click to show all.`
                : `Limit the list to comments on pages in ${journeyFilter.name}.`
            }
          >
            <Toggle
              variant="pill"
              size={touch ? 'touch' : 'xs'}
              pressed={journeyFilter.on}
              onPressedChange={journeyFilter.onToggle}
              data-sw-journey-filter={journeyFilter.on ? 'on' : 'off'}
            >
              <Route size={12} className="shrink-0 text-warn" aria-hidden="true" />
              <span className="truncate">Only {journeyFilter.name}</span>
            </Toggle>
          </Tooltip>
        </div>
      ) : null}
      {batchOn && filter !== 'resolved' ? (
        <div
          className={cn(
            'flex flex-wrap items-center gap-1.5 border-b border-line px-3 py-1.5 text-xs text-muted',
            selecting && 'bg-accent/5',
          )}
          data-sw-batch-bar={selecting ? 'selecting' : 'off'}
        >
          {selecting ? (
            <>
              <span className="min-w-0 flex-1 whitespace-nowrap tabular-nums" role="status" data-sw-batch-count={chosen.length}>
                {chosen.length} selected
              </span>
              <Button
                variant="ghost"
                size={size}
                className="text-fg"
                disabled={!candidates.length}
                onClick={() => batch.setSelected(candidates.slice(0, batch.max).map((comment) => comment.id))}
                data-sw-batch-select-all="true"
              >
                Select all{candidates.length > batch.max ? ` (first ${batch.max})` : ''}
              </Button>
              <Button
                variant="secondary"
                size={size}
                className="text-fg"
                onClick={() => batch.setSelecting(false)}
                data-sw-batch-select-done="true"
              >
                Cancel
              </Button>
              {chosen.length > batch.max ? (
                <p className="basis-full text-xs text-fg" data-sw-batch-over="true">
                  Only the first {batch.max} will run (the limit on the Agents page).
                </p>
              ) : null}
              <Tooltip
                content={
                  batchRunning(batch.batch)
                    ? 'Wait for the current batch to finish first.'
                    : !chosen.length
                      ? 'Tick at least one open comment above first.'
                      : `Run ${batch.agentName} on the ${chosen.length} selected ${chosen.length === 1 ? 'comment' : 'comments'}.`
                }
              >
                <Button
                  variant="default"
                  size={size}
                  className="w-full"
                  disabled={!chosen.length || batchRunning(batch.batch)}
                  onClick={() => batch.onConfirm(chosen)}
                  data-sw-batch-fix={chosen.length}
                >
                  <Sparkles size={13} aria-hidden="true" /> Fix {chosen.length || ''} with {batch.agentName}
                </Button>
              </Tooltip>
            </>
          ) : (
            <>
              <span className="min-w-0 flex-1">Fix several open comments in one go.</span>
              <Tooltip
                content={
                  batchRunning(batch.batch) ? 'A batch is already running.' : 'Pick multiple open comments to fix together in one batch.'
                }
              >
                <Button
                  variant="ghost"
                  size={size}
                  className="text-fg"
                  disabled={batchRunning(batch.batch)}
                  onClick={() => batch.setSelecting(true)}
                  data-sw-batch-select-mode="true"
                >
                  <ListChecks size={13} aria-hidden="true" /> Select
                </Button>
              </Tooltip>
            </>
          )}
        </div>
      ) : null}
      {batchOn && batch.batch ? (
        <div className="sticky top-0 z-10 border-b border-line bg-surface px-3 py-2" data-sw-batch-strip="true">
          <BatchProgress
            batch={batch.batch}
            boardId={batch.boardId}
            comments={comments}
            compact
            touch={touch}
            onOpenThread={batch.onOpenThread}
            onCancel={batch.cancel}
            onDismiss={batch.dismiss}
          />
        </div>
      ) : null}
      {bulkSelecting ? (
        <div
          className="flex flex-wrap items-center gap-1.5 border-b border-line bg-accent/5 px-3 py-2 text-xs text-muted"
          data-sw-bulk-bar="true"
        >
          <span
            className="min-w-0 flex-1 whitespace-nowrap font-medium text-fg tabular-nums"
            role="status"
            data-sw-bulk-count={bulkSelected.length}
          >
            {bulkSelected.length} selected
          </span>
          <Button
            variant="ghost"
            size={size}
            className="text-fg"
            onClick={() => {
              setBulkConfirmDelete(false)
              setBulkIds(bulkSelected.length === comments.length ? [] : comments.map((comment) => comment.id))
            }}
            data-sw-bulk-select-all="true"
          >
            {bulkSelected.length === comments.length ? 'Clear' : 'Select all'}
          </Button>
          <Button variant="secondary" size={size} className="text-fg" onClick={exitBulk} data-sw-bulk-done="true">
            Done
          </Button>
          <div className="flex w-full flex-wrap items-center gap-1.5 pt-0.5">
            {rowActions?.canResolve && bulkOpen.length > 0 ? (
              <Button
                variant="secondary"
                size={size}
                disabled={bulkBusy}
                onClick={() => runBulkStatus(bulkOpen, 'resolve')}
                data-sw-bulk-resolve={bulkOpen.length}
              >
                <Check size={13} aria-hidden="true" /> Resolve {bulkOpen.length}
              </Button>
            ) : null}
            {rowActions?.canResolve && bulkResolved.length > 0 ? (
              <Button
                variant="secondary"
                size={size}
                disabled={bulkBusy}
                onClick={() => runBulkStatus(bulkResolved, 'reopen')}
                data-sw-bulk-reopen={bulkResolved.length}
              >
                <RotateCcw size={13} aria-hidden="true" /> Reopen {bulkResolved.length}
              </Button>
            ) : null}
            {rowActions?.onSendToChat ? (
              <Button
                variant="default"
                size={size}
                disabled={!bulkSelected.length || bulkBusy}
                onClick={() => {
                  rowActions.onSendToChat(bulkSelected)
                  exitBulk()
                }}
                data-sw-bulk-chat={bulkSelected.length}
              >
                <Send size={13} aria-hidden="true" /> Send {bulkSelected.length || ''} to chat
              </Button>
            ) : null}
            {bulkDeletable.length > 0 ? (
              <Button
                variant="ghost"
                size={size}
                className="ml-auto text-bad hover:bg-bad/10 hover:text-bad"
                disabled={bulkBusy}
                onClick={runBulkDelete}
                data-sw-bulk-delete={bulkDeletable.length}
              >
                <Trash2 size={13} aria-hidden="true" />{' '}
                {bulkConfirmDelete ? `Confirm delete ${bulkDeletable.length}` : `Delete ${bulkDeletable.length}`}
              </Button>
            ) : null}
          </div>
        </div>
      ) : (unreadShown && onMarkAllRead) || canBulk ? (
        <div className="flex items-center gap-2 border-b border-line px-3 py-1.5 text-xs text-muted" data-sw-unread-bar="true">
          {unreadShown ? (
            <>
              <span className="h-2 w-2 shrink-0 rounded-full bg-accent" aria-hidden="true" />
              <span className="min-w-0 flex-1">
                {unreadShown} with new activity
                {unreadMentionsShown > 0 && !filteringMe && narrow ? (
                  <button
                    type="button"
                    onClick={() => narrow.onMention(myHandle)}
                    className="relative ml-1.5 inline-flex items-center rounded-full bg-accent/10 px-1.5 py-0.5 text-[11px] max-lg:text-xs font-semibold text-accent transition-colors hover:bg-accent/15 hover:text-fg focus-visible:outline-2 focus-visible:outline-accent [@media(pointer:coarse)]:text-xs [@media(pointer:coarse)]:before:absolute [@media(pointer:coarse)]:before:-inset-x-1 [@media(pointer:coarse)]:before:-inset-y-3 [@media(pointer:coarse)]:before:content-['']"
                    data-sw-unread-mentions-jump="true"
                  >
                    {unreadMentionsShown} @me
                  </button>
                ) : null}
              </span>
            </>
          ) : (
            <span className="min-w-0 flex-1" />
          )}
          {unreadShown && onMarkAllRead ? (
            <Tooltip content="Clear the unread indicator on every comment shown here.">
              <Button
                variant="ghost"
                size={touch ? 'touch' : 'xs'}
                className="text-fg"
                onClick={onMarkAllRead}
                data-sw-mark-all-read="true"
              >
                <CheckCheck size={13} aria-hidden="true" /> Mark all read
              </Button>
            </Tooltip>
          ) : null}
          {canBulk ? (
            <Tooltip content="Select multiple comments to resolve, reopen, delete, or send to chat.">
              <Button
                variant="ghost"
                size={touch ? 'touch' : 'xs'}
                className="text-fg"
                onClick={() => setBulkMode(true)}
                data-sw-bulk-select-toggle="true"
              >
                <ListChecks size={13} aria-hidden="true" /> Select
              </Button>
            </Tooltip>
          ) : null}
        </div>
      ) : null}
      <LayoutMotion>
        <m.ul
          ref={listRef}
          layoutScroll
          className={cn(
            'min-h-0 flex-1 divide-y divide-line overflow-y-auto',
            // The phone's sheet on a short screen scrolls as one (BoardPanels.jsx).
            touch && '[@media(max-height:500px)]:flex-none [@media(max-height:500px)]:overflow-visible',
          )}
          data-sw-comment-list="true"
        >
          {/* A new filter or search is a new list: it shows at once, with no
            rows animating in or out (keyed). Within one list, comments come,
            go and reorder with motion. */}
          <AnimatePresence key={listKey} initial={false}>
            {comments.map((comment) => (
              <Row
                key={comment.id}
                order={order}
                comment={comment}
                title={targetTitle(comment.pageId)}
                selected={selectedId === comment.id}
                unread={unread.has(comment.id)}
                mentionsMe={Boolean(myHandle) && commentMentionsPerson(comment, myHandle, people)}
                touch={touch}
                onFocus={bulkSelecting ? (item) => toggleBulkId(item.id) : openRow}
                onHover={onHover}
                rowActions={bulkSelecting || selecting ? null : rowActions}
                pick={
                  selecting && comment.status === 'open'
                    ? {
                        checked: chosen.includes(comment.id),
                        disabled: !batchable(comment),
                        onChange: () => batch.toggle(comment.id),
                      }
                    : bulkSelecting
                      ? {
                          checked: bulkIds.includes(comment.id),
                          disabled: false,
                          onChange: () => toggleBulkId(comment.id),
                        }
                      : null
                }
              />
            ))}
          </AnimatePresence>
          {loadError ? (
            <li role="alert" className="space-y-1 px-3 py-3 text-sm">
              <p>{commentsLoaded ? 'Could not refresh comments. Showing the last loaded comments.' : 'Could not load comments.'}</p>
              <Button size={size} variant="link" onClick={onRetry}>
                Retry
              </Button>
            </li>
          ) : null}
          {!commentsLoaded && !loadError ? (
            <li role="status" className="px-3 py-3 text-sm text-muted">
              Loading comments…
            </li>
          ) : null}
          {comments.length || !commentsLoaded || loadError ? null : (
            <li>
              {narrowing ? (
                <EmptyState icon={Search} title="No comments match">
                  <Button variant="link" size={touch ? 'touch' : 'xs'} className="shadow-none" onClick={narrow.onClear}>
                    Clear the search and filters
                  </Button>
                </EmptyState>
              ) : (
                <EmptyState
                  icon={MessageSquare}
                  title={filter === 'resolved' ? 'Nothing resolved yet' : filter === 'open' ? 'No open comments' : 'No comments yet'}
                >
                  {!canAct
                    ? 'This board is read-only.'
                    : touch
                      ? 'Tap a page and then Comment, or the Comment tool at the bottom of the board, then tap the page to pin a note.'
                      : 'Click a page and press Comment, or pick the Comment tool at the bottom of the board (C), then click the page to pin a note.'}
                </EmptyState>
              )}
            </li>
          )}
        </m.ul>
      </LayoutMotion>
    </>
  )
}
