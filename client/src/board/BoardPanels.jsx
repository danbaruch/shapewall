import { Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ChatSkeleton } from '../components/app-states'
import { PanelBoundary, lazyPanel } from '../components/chunk-boundary'
import { Dialog } from '../components/ui'
import { cn } from '../lib/utils'
import CommentsPanel from './CommentsPanel'
import { RevealNotice } from './CanvasNotes'
import { HostedAgentPanel } from './HostedAgentPanel'
import { railWidthSaved, rememberRailWidth } from './prefs'
import { publishSidePanelWidth } from './sidePanelWidth'
import { SIDE_PANEL } from './toolbarFit'
import { CommentComposer } from './CommentComposer'
import { ThreadView } from './Thread'
import { useOverlayEntry } from '../lib/hooks'
import { viewportIcon, viewportLabel } from './viewports'
// Each loads on its own; one that fails shows a retry in its place (PanelBoundary).
const ChecksPanel = lazyPanel(() => import('./ChecksPanel'))
const BoardChat = lazyPanel(() => import('../chat/BoardChat'))

// Beside the canvas on desktop: checks, the agent chat or the comments.
// `hostedAgent`: a hosted board's Agent panel (who is listening, what runs,
// what waits), where a local board has its chat.
export function SidePanel({
  wide,
  checksOpen,
  checksProps,
  chatThread,
  chatProps,
  panelHidden,
  panelProps,
  updateParams,
  hostedAgent = null,
}) {
  return wide && checksOpen ? (
    <Rail key="checks" panel="checks" aria-label="Checks">
      <PanelBoundary retry={ChecksPanel}>
        <Suspense fallback={<p className="p-4 text-sm text-muted">Loading checks…</p>}>
          <ChecksPanel {...checksProps} />
        </Suspense>
      </PanelBoundary>
    </Rail>
  ) : wide && chatThread ? (
    <Rail key="agent" panel="agent" aria-label="Agent">
      <PanelBoundary retry={BoardChat}>
        <Suspense fallback={<ChatSkeleton />}>
          <BoardChat {...chatProps} onClose={() => updateParams({ chat: null })} />
        </Suspense>
      </PanelBoundary>
    </Rail>
  ) : wide && hostedAgent ? (
    <Rail key="hosted-agent" panel="agent" aria-label="Agent">
      <HostedAgentPanel {...hostedAgent} onClose={() => updateParams({ ha: null })} />
    </Rail>
  ) : wide && !panelHidden ? (
    <Rail key="comments" panel="comments" id="sw-comments" tabIndex={-1} className="outline-none" aria-label="Comments">
      <CommentsPanel {...panelProps} onClose={() => updateParams({ panel: 'off' })} />
    </Rail>
  ) : null
}

// Never narrower than the toolbar's panel toggles need (they span the panel,
// BoardToolbar.jsx), never wider than `max`, nor than `share` of the window:
// the panel is a list beside the canvas, and the canvas (with the comment's
// popover at its pin) keeps most of the room.
const { width: RAIL_DEFAULT, min: RAIL_MIN, max: RAIL_MAX, share: RAIL_MAX_SHARE } = SIDE_PANEL
const RAIL_STEP = 16
// One width for the side panel whichever tab is open (checks, agent,
// comments), so switching between them never jumps.
const RAIL_WIDTH_KEY = 'side'

const railMax = () => Math.max(RAIL_MIN, Math.min(RAIL_MAX, Math.floor(window.innerWidth * RAIL_MAX_SHARE)))

// The width a panel opens at when nobody resized it: 384 px up to a 1920 px
// window, then a fifth of every pixel past that, up to 512 (2560 px wide), so
// on an ultrawide the list is not a strip at the edge.
export function railDefault(windowWidth = window.innerWidth) {
  return Math.round(Math.min(RAIL_WIDE_MAX, RAIL_DEFAULT + Math.max(0, windowWidth - 1920) * 0.2))
}
const RAIL_WIDE_MAX = 512

// Also on load: a wider width remembered by an earlier version comes back
// inside the limit.
function clampRail(width) {
  return Math.min(railMax(), Math.max(RAIL_MIN, Math.round(width)))
}

// A side panel with a drag handle on its left edge. Drag (or arrow keys on
// the focused handle) to resize, double-click to go back to the default.
// The width is shared by every panel and remembered in this browser.
function Rail({ panel, defaultWidth: fixedDefault = null, className, children, ...props }) {
  const defaultWidth = fixedDefault ?? railDefault()
  const [width, setWidth] = useState(() => clampRail(railWidthSaved(RAIL_WIDTH_KEY) ?? defaultWidth))
  const [dragging, setDragging] = useState(false)
  const drag = useRef(null)

  // The toolbar's panel toggles are as wide as the panel: it reads the width
  // before paint, on every step of a drag, and null once no panel is open.
  useLayoutEffect(() => publishSidePanelWidth(width), [width])
  useLayoutEffect(() => () => publishSidePanelWidth(null), [])

  useEffect(() => {
    // Not resized by hand: the panel follows the window's default width.
    const fit = () => setWidth((current) => clampRail(railWidthSaved(RAIL_WIDTH_KEY) === null ? (fixedDefault ?? railDefault()) : current))
    window.addEventListener('resize', fit)
    return () => window.removeEventListener('resize', fit)
  }, [fixedDefault])

  const commit = (next) => {
    const clamped = clampRail(next)
    setWidth(clamped)
    rememberRailWidth(RAIL_WIDTH_KEY, clamped === defaultWidth ? null : clamped)
  }

  const onPointerDown = (event) => {
    if (event.button !== 0) return
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    drag.current = { x: event.clientX, width }
    setDragging(true)
  }
  const onPointerMove = (event) => {
    if (!drag.current) return
    setWidth(clampRail(drag.current.width + drag.current.x - event.clientX))
  }
  const onPointerUp = (event) => {
    if (!drag.current) return
    commit(drag.current.width + drag.current.x - event.clientX)
    drag.current = null
    setDragging(false)
  }
  const onKeyDown = (event) => {
    const step = event.shiftKey ? RAIL_STEP * 4 : RAIL_STEP
    if (event.key === 'ArrowLeft') commit(width + step)
    else if (event.key === 'ArrowRight') commit(width - step)
    else if (event.key === 'Home') commit(defaultWidth)
    else return
    event.preventDefault()
  }

  return (
    <aside
      className={cn('relative flex shrink-0 flex-col border-l border-line bg-surface', className)}
      style={{ width }}
      data-sw-rail={panel}
      {...props}
    >
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize panel"
        aria-valuenow={width}
        aria-valuemin={RAIL_MIN}
        aria-valuemax={railMax()}
        aria-description="Drag or use the arrow keys to resize. Double-click or press Home to reset."
        tabIndex={0}
        className="group absolute inset-y-0 -left-1.5 z-20 w-3 cursor-col-resize touch-none outline-none"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onDoubleClick={() => commit(defaultWidth)}
        onKeyDown={onKeyDown}
        data-sw-rail-handle="true"
      >
        <span
          aria-hidden="true"
          className={cn(
            'absolute inset-y-0 left-1/2 w-0.5 -translate-x-1/2 bg-accent opacity-0 transition-opacity group-hover:opacity-60 group-focus-visible:opacity-100',
            dragging && 'opacity-100',
          )}
        />
      </div>
      {dragging ? <div className="fixed inset-0 z-50 cursor-col-resize" aria-hidden="true" /> : null}
      {children}
    </aside>
  )
}

// The thread sheet's title on one line: the comment, its page and an icon
// for the capture it is on (the words are there for screen readers). A
// second line under it only pushed the comment further down the sheet.
function ThreadSheetTitle({ comment, title }) {
  const Icon = viewportIcon(comment.viewport, null)
  return (
    <span className="flex min-w-0 items-center gap-1.5" data-sw-thread-sheet-title="true">
      <span className="min-w-0 truncate">
        #{comment.id} · {title}
      </span>
      {Icon ? (
        <>
          <Icon size={14} className="shrink-0 text-faint" aria-hidden="true" />
          <span className="sr-only">, {comment.viewport} capture</span>
        </>
      ) : (
        <span className="shrink-0 text-xs font-normal text-faint">{comment.viewport}</span>
      )}
    </span>
  )
}

function PhoneChecks({ close, checks }) {
  const [preview, setPreview] = useState(null)
  const opener = useRef(null)
  const content = useRef(null)
  const resultsScroll = useRef(0)
  const back = () => setPreview(null)
  useOverlayEntry(Boolean(preview), back)
  useLayoutEffect(() => {
    if (preview) content.current?.closest('[role="dialog"]')?.querySelector('[data-sw-dialog-back]')?.focus({ preventScroll: true })
    else if (opener.current) {
      const body = content.current?.closest('[data-sw-dialog-body]')
      if (body) body.scrollTop = resultsScroll.current
      opener.current.focus({ preventScroll: true })
    }
  }, [preview])
  const view = (pageId, viewport) => {
    opener.current = document.activeElement
    resultsScroll.current = content.current?.closest('[data-sw-dialog-body]')?.scrollTop || 0
    setPreview({ title: checks.pages.find((page) => page.id === pageId)?.title || pageId, viewport })
    checks.onView(pageId, viewport)
  }
  return (
    <Dialog
      open
      onClose={preview ? back : close}
      title={preview?.title || 'Checks'}
      description={preview && viewportLabel(preview.viewport)}
      back={preview && 'Checks'}
      size="md"
      overlayClassName={preview && 'bg-transparent'}
      className={preview && 'sm:inset-x-0 sm:top-auto sm:bottom-0 sm:left-0 sm:max-w-none sm:translate-x-0 sm:translate-y-0'}
    >
      <div ref={content} hidden={Boolean(preview)}>
        <div className="flex min-h-[74dvh] flex-col">
          <PanelBoundary retry={ChecksPanel}>
            <Suspense fallback={<p>Loading checks…</p>}>
              <ChecksPanel {...checks} onView={view} />
            </Suspense>
          </PanelBoundary>
        </div>
      </div>
    </Dialog>
  )
}

// The same on a phone, as sheets: checks, the agent chat, the comments, the
// open thread and the comment being written.
export function PhoneSheets({
  // A hosted board's Agent panel (HostedAgentPanel's props), or null.
  hostedAgent = null,
  checksOpen,
  closeChecks,
  checksProps,
  chatAvailable,
  chatThread,
  chatProps,
  updateParams,
  sheetOpen,
  setSheetOpen,
  panelProps,
  threadSheet,
  threadProps,
  closeThread,
  selectedComment,
  targetTitle,
  draft,
  busy,
  setDraft,
  draftDescription,
  composerProps,
  // What a jump changed to show this comment, and the way back. It rides in
  // the sheet rather than on the canvas, because the sheet is a modal: a note
  // left under it could not be tapped and was hidden from assistive tech.
  viewNotice = null,
  undoViewNotice = null,
  modeLabel = (id) => id,
  // The Draw tool picked this page: the composer opens on its drawing sheet.
  startDraw = false,
  // The thread sheet came from the comments list, so it says what it goes
  // back to.
  threadFromList = false,
  // How tall the thread's box inside the sheet may be, so the sheet leaves a
  // strip of board above itself for the pin (sheetFit.js). Null: unmeasured,
  // and the stylesheet's own share stands.
  sheetContentMax = null,
  sheetPanelMax = null,
  // The on-screen keyboard is up: the thread gives its share cap up and
  // takes what the sheet has above the keyboard (lib/keyboard.js).
  keyboardUp = false,
}) {
  // A phone keyboard's suggestion strip can cover the last part of the
  // reported viewport. Keep both composer rows clear without moving the sheet.
  const composerClearance = keyboardUp ? { paddingBottom: 'max(28px, env(safe-area-inset-bottom, 0px))' } : undefined
  return (
    <>
      {checksOpen && <PhoneChecks close={closeChecks} checks={checksProps} />}
      {chatAvailable ? (
        // The chat's own header is the sheet's title row (the agent, Chat
        // settings and the close), so the sheet keeps only its handle: one
        // row less before the conversation. A set height, so on a short
        // screen (a phone on its side) the conversation and the composer
        // share what there is instead of the composer falling off the end.
        <Dialog
          open={Boolean(chatThread)}
          onClose={() => updateParams({ chat: null })}
          title="Agent"
          size="md"
          headerless
          fixedBody
          className="h-[88dvh] sm:h-[min(calc(100dvh-3rem),52rem)]"
        >
          <div className="flex h-full min-h-0 flex-col" style={composerClearance} data-sw-agent-sheet="true">
            <PanelBoundary retry={BoardChat}>
              <Suspense fallback={<ChatSkeleton heading={false} />}>
                <BoardChat {...chatProps} heading={false} onClose={() => updateParams({ chat: null })} />
              </Suspense>
            </PanelBoundary>
          </div>
        </Dialog>
      ) : null}
      {hostedAgent ? (
        <Dialog open onClose={() => updateParams({ ha: null })} title="Agents" size="md">
          {/* Read first: focus goes to the sheet, not to its first link. */}
          <div className="flex max-h-[78dvh] min-h-0 flex-col outline-none" tabIndex={-1} data-autofocus data-sw-hosted-agent-sheet="true">
            <HostedAgentPanel {...hostedAgent} heading={false} />
          </div>
        </Dialog>
      ) : null}
      <Dialog open={sheetOpen && !checksOpen} onClose={() => setSheetOpen(false)} title="Comments" size="md">
        {/* A phone on its side: the filters scroll away with the list, one scroll for the whole sheet, or they leave the list no room at all. */}
        <div className="flex max-h-[70dvh] flex-col [@media(max-height:500px)]:max-h-none">
          <CommentsPanel {...panelProps} heading={false} />
        </div>
      </Dialog>
      <Dialog
        open={threadSheet && Boolean(threadProps) && !checksOpen}
        onClose={closeThread}
        title={selectedComment ? <ThreadSheetTitle comment={selectedComment} title={targetTitle(selectedComment.pageId)} /> : 'Comment'}
        size="md"
        back={threadFromList ? 'Comments' : null}
        maxHeight={sheetPanelMax}
      >
        {threadProps ? (
          // The thread keeps a strip of board above it. A long thread, or one
          // carrying an image, used to grow until the sheet took four fifths
          // of the screen, and the pin the board had just flown to had
          // nowhere left to land (commentFocus.js: phoneFloor). The thread
          // scrolls inside the sheet instead. How much it may take is measured
          // against the canvas, not the window, so a bar over the canvas
          // (compare mode's is 145 px at 390) comes off the sheet rather than
          // off the strip of board the pin lands on (sheetFit.js).
          <div
            className="relative flex max-h-[62dvh] flex-col outline-none sm:[@media(max-height:500px)]:max-h-[calc(100dvh-4.5rem)]"
            style={keyboardUp ? { maxHeight: 'none', ...composerClearance } : sheetContentMax ? { maxHeight: sheetContentMax } : undefined}
            tabIndex={-1}
            data-autofocus
            data-sw-thread-sheet={selectedComment.id}
          >
            {/* The note rides inside the thread, under its own header
                (Thread.jsx `notice`): the sheet's height is what leaves a
                strip of board for the pin (commentFocus.js: phoneFloor), so
                the note must not add to it, and 0.7.3's answer -- an overlay
                over the top of the thread -- covered the thread's own
                previous, next, resolve and more buttons for the six seconds
                it was up. The thread's scrolling box gives up the room
                instead. */}
            <ThreadView
              {...threadProps}
              notice={
                viewNotice && viewNotice.id === selectedComment.id ? (
                  <RevealNotice notice={viewNotice} onUndo={undoViewNotice} modeLabel={modeLabel} compact inSheet />
                ) : null
              }
            />
          </div>
        ) : null}
      </Dialog>
      <Dialog
        open={Boolean(draft) && !checksOpen}
        onClose={() => (busy ? null : setDraft(null))}
        title="New comment"
        description={draftDescription}
      >
        <div className="p-4">
          <CommentComposer {...composerProps} touch startDraw={startDraw} />
        </div>
      </Dialog>
    </>
  )
}
