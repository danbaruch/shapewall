import { useEffect, useRef } from 'react'
import { Dialog as DialogPrimitive } from 'radix-ui'
import { cva } from 'class-variance-authority'
import { ChevronLeft, X } from 'lucide-react'
import { cn } from '../../lib/utils'
import { useOverlayEntry } from '../../lib/hooks'
import { LayoutMotion, fade, m, pop, sheet, useDragControls, useSheetLayout } from '../../lib/animate'
import { useExitGhost } from '../../lib/exit-ghost'
import { revealFocused, sheetOverKeyboard, useKeyboard } from '../../lib/keyboard'
import { isKeyboardModality, suppressFocusTooltip } from './tooltip'

const panelVariants = cva(
  // A bottom sheet on phones, standing on the on-screen keyboard when one is
  // laid over the page (lib/keyboard.js), centered from the sm breakpoint up.
  'fixed inset-x-0 bottom-[var(--sw-keyboard-inset,0px)] z-50 flex max-h-[88dvh] w-full flex-col overflow-hidden rounded-t-2xl border border-line bg-surface text-fg shadow-pop outline-none sm:inset-auto sm:top-1/2 sm:left-1/2 sm:max-h-[calc(100dvh-3rem)] sm:[@media(max-height:500px)]:max-h-[calc(100dvh-1rem)] sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-xl',
  {
    variants: {
      size: {
        sm: 'sm:max-w-md',
        md: 'sm:max-w-xl',
        lg: 'sm:max-w-5xl',
      },
    },
    defaultVariants: { size: 'sm' },
  },
)

// The dimmed page behind a dialog: one look for every modal surface (the
// command palette builds its own panel on it).
export function DialogOverlay({ className, ...props }) {
  return <DialogPrimitive.Overlay className={cn('fixed inset-0 z-50 animate-fade-in bg-black/40', className)} {...props} />
}

// The same scrim, faded in by Motion and out by its ghost (lib/exit-ghost.js).
export function MotionOverlay({ className, ...props }) {
  const ref = useRef(null)
  useExitGhost(ref, 'fade')
  return (
    <DialogPrimitive.Overlay asChild {...props}>
      <m.div ref={ref} className={cn('fixed inset-0 z-50 bg-black/40', className)} {...fade} />
    </DialogPrimitive.Overlay>
  )
}

// The first field or action gets focus on open, not the close button or a help
// icon; an element marked data-autofocus (a sheet that is read first) wins.
function focusFirst(event) {
  event.preventDefault()
  if (!isKeyboardModality()) suppressFocusTooltip()
  const panel = event.currentTarget
  const target =
    panel.querySelector('[data-autofocus]') ||
    panel.querySelector('textarea, input, button:not([data-dialog-close]):not([data-sw-info-tip]), [href]')
  ;(target || panel).focus()
}

// A modal dialog. Back (its own history entry) and Escape close it, as does a
// press outside. `onClose` may refuse (a save in flight) by doing nothing.
// `description` is one line; `wrapDescription` lets a full sentence wrap.
// Escape in a field marked data-sw-own-escape="true" is that field's, not the dialog's.
//
// Motion: centred, it pops in; on a phone it is a sheet that springs up from
// the bottom and can be pulled down by its header to close. Closing is
// immediate for the app (focus, Escape, the rest of the page); a picture of
// the panel plays the exit (lib/exit-ghost.js).
export function Dialog({
  open,
  onClose,
  title,
  description,
  wrapDescription = false,
  children,
  footer,
  size = 'sm',
  className,
  onCloseAutoFocus,
  overlayClassName,
  // A dialog showing something that cannot be shown again (a new token, a
  // share link) closes only from its own buttons, never a stray click or Escape.
  sticky = false,
  // A sheet that came from a list: the name of what it goes back to
  // ("Comments"). Closing it already returns there, but an X does not say so,
  // so the way out leads the title row as a named back control instead.
  back = null,
  // A ceiling in screen pixels for the whole panel, over its own max-height.
  // The phone thread sheet sets one so it always leaves a strip of board
  // above itself (sheetFit.js).
  maxHeight = null,
  // The content brings its own title row and close (the Agent sheet's chat
  // header): the panel keeps only the sheet's drag handle, and the title is
  // named for assistive tech only.
  headerless = false,
  // The content scrolls itself (the Agent sheet: its message list scrolls
  // and its composer stays at the foot), so the body never scrolls: a drag,
  // or the browser bringing the text box into view over the keyboard, could
  // otherwise carry the header and composer away and leave a gap below.
  fixedBody = false,
}) {
  // Sticky dialogs (shown-once secrets) must never be dismissed by browser Back.
  useOverlayEntry(open && !sticky, onClose)
  // What had focus when the dialog opened (the button that opened it), read
  // during the render that opens it, before the dialog moves focus. Without a
  // Radix trigger nothing else knows it, and Escape left focus on the page body.
  const opener = useRef(null)
  const wasOpen = useRef(false)
  if (open && !wasOpen.current && typeof document !== 'undefined') opener.current = document.activeElement
  wasOpen.current = open
  const restoreFocus = (event) => {
    const target = opener.current
    opener.current = null
    if (target && target !== document.body && target.isConnected) {
      event.preventDefault()
      target.focus({ preventScroll: true })
    }
  }
  const phone = useSheetLayout()
  const panel = (
    <DialogPanel
      phone={phone}
      size={size}
      className={className}
      maxHeight={maxHeight}
      headerless={headerless}
      fixedBody={fixedBody}
      sticky={sticky}
      back={back}
      title={title}
      description={description}
      wrapDescription={wrapDescription}
      footer={footer}
      onClose={onClose}
      onCloseAutoFocus={onCloseAutoFocus || restoreFocus}
    >
      {children}
    </DialogPanel>
  )
  return (
    <DialogPrimitive.Root open={open} onOpenChange={(next) => (next ? null : onClose())}>
      <DialogPrimitive.Portal>
        <MotionOverlay className={overlayClassName} />
        {/* A phone sheet can be pulled down to close: drag is in the larger
            animation chunk (lib/animate.jsx). Always wrapped, so the tree
            never changes shape: a form turning dirty (sticky) or a resize
            past the phone width must not remount the panel and lose input. */}
        <LayoutMotion>{panel}</LayoutMotion>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  )
}

// A sheet pulled down this far, or flicked down this fast, closes.
const DISMISS_DISTANCE = 96
const DISMISS_VELOCITY = 600
const NOT_A_HANDLE = 'button, a, input, textarea, select, [role="button"], [role="menuitem"]'

function DialogPanel({
  phone,
  size,
  className,
  maxHeight,
  headerless,
  fixedBody,
  sticky,
  back,
  title,
  description,
  wrapDescription,
  footer,
  onClose,
  onCloseAutoFocus,
  children,
}) {
  const ref = useRef(null)
  useExitGhost(ref, phone ? 'sheet' : 'pop')
  const drag = useDragControls()
  const draggable = phone && !sticky
  // Keyboard up on a phone: the sheet fits what is left above it and its body
  // shares that out, so a composer at its foot keeps its whole button row in
  // view, and the field being typed in is scrolled into view with its own
  // buttons once the keyboard has taken its room (lib/keyboard.js).
  const keyboard = useKeyboard(phone)
  const overKeyboard = sheetOverKeyboard(keyboard, maxHeight)
  const body = useRef(null)
  useEffect(() => {
    if (!keyboard) return undefined
    const frame = requestAnimationFrame(() => revealFocused(body.current))
    return () => cancelAnimationFrame(frame)
  }, [keyboard])
  return (
    <DialogPrimitive.Content
      asChild
      onOpenAutoFocus={focusFirst}
      onCloseAutoFocus={(event) => {
        if (!isKeyboardModality()) suppressFocusTooltip()
        onCloseAutoFocus?.(event)
      }}
      // A field that uses Escape itself (editing a message: Escape cancels
      // the edit) marks itself data-sw-own-escape: the dialog stays open.
      onEscapeKeyDown={(event) => {
        if (sticky || event.target?.closest?.('[data-sw-own-escape="true"]')) event.preventDefault()
      }}
      onInteractOutside={(event) => {
        if (sticky) event.preventDefault()
      }}
      {...(description ? {} : { 'aria-describedby': undefined })}
    >
      <m.div
        ref={ref}
        className={cn(panelVariants({ size }), className)}
        style={{
          paddingBottom: phone ? 'max(8px, env(safe-area-inset-bottom, 0px))' : 'env(safe-area-inset-bottom, 0px)',
          ...(maxHeight ? { maxHeight } : null),
          ...overKeyboard,
        }}
        {...(phone ? sheet : pop)}
        {...(draggable
          ? {
              drag: 'y',
              dragListener: false,
              dragControls: drag,
              dragConstraints: { top: 0, bottom: 0 },
              dragElastic: { top: 0, bottom: 1 },
              dragMomentum: false,
              onDragEnd: (event, info) => {
                if (info.offset.y > DISMISS_DISTANCE || info.velocity.y > DISMISS_VELOCITY) onClose()
              },
            }
          : null)}
        data-sw-sheet={phone ? 'true' : undefined}
      >
        {/* The title (and its one-line description) centered on the 44px
            close; a description that wraps keeps the title at the top. On a
            phone the header is also the sheet's handle: pull it down to close. */}
        <div
          className={cn(
            headerless
              ? cn('relative shrink-0', draggable ? 'h-5' : 'h-0')
              : cn(
                  // A phone on its side (under 500 px tall): a slimmer header, more room for the body.
                  'relative flex gap-3 border-b border-line py-3.5 pr-5 [@media(max-height:500px)]:py-2',
                  back ? 'pl-2' : 'pl-5',
                  wrapDescription ? 'items-start' : 'items-center',
                ),
            draggable && 'touch-none select-none',
          )}
          data-sw-dialog-header="true"
          onPointerDown={
            draggable
              ? (event) => {
                  if (event.button !== 0 || event.target.closest?.(NOT_A_HANDLE)) return
                  drag.start(event)
                }
              : undefined
          }
        >
          {draggable ? (
            <span
              aria-hidden="true"
              className="absolute top-1.5 left-1/2 h-1 w-9 -translate-x-1/2 rounded-full bg-line"
              data-sw-sheet-handle="true"
            />
          ) : null}
          {headerless ? <DialogPrimitive.Title className="sr-only">{title}</DialogPrimitive.Title> : null}
          {!headerless && back ? (
            <DialogPrimitive.Close
              data-dialog-close
              data-sw-dialog-back="true"
              className="-my-1.5 inline-flex h-11 shrink-0 items-center gap-0.5 rounded-md pr-2 pl-1 text-sm font-medium text-muted hover:bg-surface-2 hover:text-fg focus-visible:outline-2 focus-visible:outline-accent"
              aria-label={`Back to ${back}`}
            >
              <ChevronLeft size={18} aria-hidden="true" />
              {back}
            </DialogPrimitive.Close>
          ) : null}
          {headerless ? null : (
            <div className="min-w-0 flex-1">
              <DialogPrimitive.Title className="text-[15px] font-semibold text-fg">{title}</DialogPrimitive.Title>
              {description ? (
                <DialogPrimitive.Description className={cn('mt-0.5 text-xs text-muted', wrapDescription ? 'text-pretty' : 'truncate')}>
                  {description}
                </DialogPrimitive.Description>
              ) : null}
            </div>
          )}
          {/* The way out is named once: a sheet that came from a list says
              where it goes back to, and nothing else needs an X beside it. */}
          {back || headerless ? null : (
            <DialogPrimitive.Close
              data-dialog-close
              className="-mr-2 inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-muted hover:bg-surface-2 hover:text-fg focus-visible:outline-2 focus-visible:outline-accent"
              aria-label="Close"
            >
              <X size={18} aria-hidden="true" />
            </DialogPrimitive.Close>
          )}
        </div>
        {/* Keyboard up: the body's content is squeezed to fit (its own
            scrolling box gives way) rather than scrolled past the keyboard. */}
        <div
          ref={body}
          data-sw-dialog-body="true"
          className={cn(
            'min-h-0 flex-1',
            // overflow: clip where supported (it cannot be scrolled even by
            // script); hidden elsewhere, with onScroll putting it back.
            fixedBody ? 'flex flex-col overflow-hidden [overflow:clip] [&>*]:min-h-0' : 'overflow-y-auto',
            overKeyboard && 'flex flex-col [&>*]:min-h-0',
          )}
          onScroll={
            fixedBody
              ? (event) => {
                  if (event.currentTarget.scrollTop) event.currentTarget.scrollTop = 0
                }
              : undefined
          }
          data-sw-keyboard={overKeyboard ? 'true' : undefined}
          onFocus={keyboard ? () => requestAnimationFrame(() => revealFocused(body.current)) : undefined}
          // A headerless sheet's own title row (marked data-sw-sheet-drag)
          // pulls the sheet down too, as a header would.
          onPointerDown={
            draggable && headerless
              ? (event) => {
                  if (event.button !== 0 || event.target.closest?.(NOT_A_HANDLE) || !event.target.closest?.('[data-sw-sheet-drag]')) return
                  drag.start(event)
                }
              : undefined
          }
        >
          {children}
        </div>
        {footer ? <div className="flex justify-end gap-2 border-t border-line px-5 py-3">{footer}</div> : null}
      </m.div>
    </DialogPrimitive.Content>
  )
}
