import { useRef } from 'react'
import { Popover as PopoverPrimitive } from 'radix-ui'
import { cn } from '../../lib/utils'
import { m, popPanel } from '../../lib/animate'
import { useExitGhost } from '../../lib/exit-ghost'
import { isKeyboardModality, suppressFocusTooltip } from './tooltip'
import { useOverlayOpen } from './use-overlay-open'

// A floating panel next to its trigger (or an Anchor). With `history`, Back
// closes it while open; leave that off for popovers that follow typing (the
// mention list), which must never touch the history.
export function Popover({ open, onOpenChange, defaultOpen, history = true, ...props }) {
  if (!history) return <PopoverPrimitive.Root open={open} onOpenChange={onOpenChange} defaultOpen={defaultOpen} {...props} />
  return <HistoryPopover open={open} onOpenChange={onOpenChange} defaultOpen={defaultOpen} {...props} />
}

function HistoryPopover({ open, onOpenChange, defaultOpen, ...props }) {
  const [isOpen, setOpen] = useOverlayOpen(open, onOpenChange, defaultOpen)
  return <PopoverPrimitive.Root open={isOpen} onOpenChange={setOpen} {...props} />
}

export const PopoverTrigger = PopoverPrimitive.Trigger
export const PopoverAnchor = PopoverPrimitive.Anchor

export function PopoverContent({ className, align = 'start', sideOffset = 4, onOpenAutoFocus, onCloseAutoFocus, children, ...props }) {
  return (
    <PopoverPrimitive.Portal>
      <FloatingPanel
        Content={PopoverPrimitive.Content}
        origin="var(--radix-popover-content-transform-origin)"
        align={align}
        sideOffset={sideOffset}
        collisionPadding={8}
        onOpenAutoFocus={(event) => {
          if (!isKeyboardModality()) suppressFocusTooltip()
          onOpenAutoFocus?.(event)
        }}
        onCloseAutoFocus={(event) => {
          if (!isKeyboardModality()) suppressFocusTooltip()
          onCloseAutoFocus?.(event)
        }}
        className={cn(
          'z-[60] max-w-[calc(100vw-16px)] rounded-lg border border-line bg-surface p-1 text-fg shadow-pop outline-none',
          className,
        )}
        {...props}
      >
        {children}
      </FloatingPanel>
    </PopoverPrimitive.Portal>
  )
}

// A Radix floating content (popover, menu, select list) drawn by a Motion
// element: it pops in from its trigger's side. Its background is opaque from
// the first frame and only its contents fade in (`*:animate-fade-in`), so the
// board's labels never show through the items while it opens. Closing is
// immediate for the app; a picture of it pops out (lib/exit-ghost.js).
export function FloatingPanel({ Content, origin, className, style, children, ...props }) {
  const ref = useRef(null)
  useExitGhost(ref, 'pop')
  return (
    <Content asChild {...props}>
      <m.div ref={ref} className={cn('*:animate-fade-in', className)} style={{ transformOrigin: origin, ...style }} {...popPanel}>
        {children}
      </m.div>
    </Content>
  )
}
