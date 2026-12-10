import { isValidElement, useEffect, useRef, useState } from 'react'
import { HelpCircle } from 'lucide-react'
import { Popover as PopoverPrimitive, Tooltip as TooltipPrimitive } from 'radix-ui'
import { cn } from '../../lib/utils'

// Track touch input and programmatic overlay auto-focus so hover tooltips never
// pop open unasked on a touch tap or when a Popover/Dialog/Sheet opens or closes
// after a click/tap, while preserving desktop keyboard Tab and direct .focus().
let keyboardModality = false
let lastPointerType = 'mouse'
let suppressFocusUntil = 0
let modalityBound = false

function bindModality() {
  if (modalityBound || typeof document === 'undefined') return
  modalityBound = true
  const onPointer = (event) => {
    keyboardModality = false
    if (event.pointerType) lastPointerType = event.pointerType
  }
  const onTouch = () => {
    keyboardModality = false
    lastPointerType = 'touch'
  }
  const onKey = (event) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return
    keyboardModality = true
    lastPointerType = 'keyboard'
  }
  document.addEventListener('pointerdown', onPointer, true)
  document.addEventListener('touchstart', onTouch, true)
  document.addEventListener('keydown', onKey, true)
}

export function isKeyboardModality() {
  return keyboardModality
}

export function suppressFocusTooltip(ms = 80) {
  suppressFocusUntil = Math.max(suppressFocusUntil, Date.now() + ms)
}

// One provider at the root: tooltips share the open delay and skip it when
// moving between neighbours.
export function TooltipProvider({ delayDuration = 400, ...props }) {
  useEffect(() => {
    bindModality()
  }, [])
  return <TooltipPrimitive.Provider delayDuration={delayDuration} {...props} />
}

export const TooltipRoot = TooltipPrimitive.Root
export const TooltipTrigger = TooltipPrimitive.Trigger

// A tooltip never swallows Esc. Radix hands Esc to the topmost layer only,
// and an open tooltip is a layer: with the keyboard on a button inside a
// thread or a dialog (its tooltip showing), the first Esc closed just the
// tooltip and a second one was needed for the thing itself. Here the tooltip
// still closes, at once (the fade is run out, so its layer is gone by the
// next frame), and the same key is then given to whatever is under it.
function passEscapeOn(tooltip) {
  const from = document.activeElement
  // The fade-out is run out in a millisecond rather than removed. Removing
  // it (`animation: none`) cancels it mid-flight, and the animationcancel
  // that fires carries the old animation's name, which Radix no longer
  // matches against the current one: the tooltip then stays mounted for
  // good, and a layer that never unmounts swallows every Esc under it, so
  // the thread or dialog it sits in stops closing. Finishing it keeps that
  // bookkeeping and clears the layer just as fast.
  if (tooltip) {
    tooltip.style.animationDuration = '1ms'
    for (const animation of tooltip.getAnimations()) {
      try {
        animation.finish()
      } catch {
        // An animation with no end cannot be finished; it is not one of ours.
      }
    }
  }
  let tries = 0
  const pass = () => {
    tries += 1
    if (tooltip?.isConnected && tries < 20) {
      window.requestAnimationFrame(pass)
      return
    }
    const target = from?.isConnected ? from : document.body
    target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true }))
  }
  window.requestAnimationFrame(pass)
}

export function TooltipContent({ className, sideOffset = 6, children, onEscapeKeyDown, ...props }) {
  const node = useRef(null)
  return (
    <TooltipPrimitive.Portal>
      <TooltipPrimitive.Content
        ref={node}
        sideOffset={sideOffset}
        collisionPadding={8}
        onEscapeKeyDown={(event) => {
          onEscapeKeyDown?.(event)
          if (!event.defaultPrevented) passEscapeOn(node.current)
        }}
        className={cn(
          'z-[70] max-w-64 animate-fade-in data-[state=closed]:animate-fade-out rounded-md bg-fg px-2 py-1 text-xs font-medium text-surface shadow-pop select-none',
          className,
        )}
        {...props}
      >
        {children}
      </TooltipPrimitive.Content>
    </TooltipPrimitive.Portal>
  )
}

// <Tooltip content="Close"><Button ... /></Tooltip>. The child must take a
// ref and spread props (every kit control does). No content, no tooltip.
// Disabled buttons set pointer-events-none, so wrapping a disabled child in an
// inline-flex span keeps hover explanations reachable without extra boilerplate.
export function Tooltip({ content, side = 'top', align, children, ...props }) {
  if (!content) return children
  const disabled = Boolean(isValidElement(children) && children.props?.disabled)
  const childClass = typeof children?.props?.className === 'string' ? children.props.className : ''
  const trigger = disabled ? (
    <span className={cn('inline-flex', childClass.includes('w-full') && 'w-full', childClass.includes('flex-1') && 'flex-1')}>
      {children}
    </span>
  ) : (
    children
  )
  return (
    <TooltipRoot {...props}>
      <TooltipTrigger
        asChild
        onFocus={(event) => {
          if (lastPointerType === 'touch' || Date.now() < suppressFocusUntil) event.preventDefault()
        }}
      >
        {trigger}
      </TooltipTrigger>
      <TooltipContent side={side} align={align}>
        {content}
      </TooltipContent>
    </TooltipRoot>
  )
}

const INFOTIP_OPEN_MS = 180
const INFOTIP_CLOSE_MS = 120

// Hover opens after a short wait and closes after a short grace (mouse only);
// a click or tap pins it open until the next tap, Esc or a tap outside.
function useTapTip() {
  const [open, setOpen] = useState(false)
  const pinned = useRef(false)
  const timer = useRef(0)
  useEffect(() => () => window.clearTimeout(timer.current), [])
  const clear = () => {
    window.clearTimeout(timer.current)
    timer.current = 0
  }
  const onHoverStart = (event) => {
    if (event.pointerType !== 'mouse') return
    clear()
    if (!open) {
      timer.current = window.setTimeout(() => {
        pinned.current = false
        setOpen(true)
      }, INFOTIP_OPEN_MS)
    }
  }
  const onHoverEnd = (event) => {
    if (event.pointerType !== 'mouse' || pinned.current) return
    clear()
    timer.current = window.setTimeout(() => setOpen(false), INFOTIP_CLOSE_MS)
  }
  const onOpenChange = (next) => {
    clear()
    if (!next) pinned.current = false
    setOpen(next)
  }
  const onClick = (event) => {
    event.preventDefault()
    event.stopPropagation()
    clear()
    if (open && pinned.current) {
      pinned.current = false
      setOpen(false)
    } else {
      pinned.current = true
      setOpen(true)
    }
  }
  return { open, onOpenChange, onHoverStart, onHoverEnd, onClick }
}

function TipBubble({ tip, side, align, children }) {
  return (
    <PopoverPrimitive.Portal>
      <PopoverPrimitive.Content
        role="tooltip"
        side={side}
        align={align}
        sideOffset={6}
        collisionPadding={8}
        onOpenAutoFocus={(event) => event.preventDefault()}
        onCloseAutoFocus={(event) => event.preventDefault()}
        onPointerEnter={tip.onHoverStart}
        onPointerLeave={tip.onHoverEnd}
        className="z-[70] max-w-64 animate-fade-in data-[state=closed]:animate-fade-out rounded-md bg-fg px-2 py-1 text-xs font-medium text-surface shadow-pop select-none outline-none"
      >
        {children}
      </PopoverPrimitive.Content>
    </PopoverPrimitive.Portal>
  )
}

// A subtle ? help trigger paired with a setting title or technical label.
// Uses PopoverPrimitive so programmatic auto-focus inside newly opened popovers
// or dialogs never auto-opens it, and mobile taps keep the bubble open until
// dismissed. Desktop mouse users still get hover open/close.
export function InfoTip({ content, label = 'More info', side = 'top', align, className }) {
  const tip = useTapTip()
  if (!content) return null
  return (
    <PopoverPrimitive.Root open={tip.open} onOpenChange={tip.onOpenChange} modal={false}>
      <PopoverPrimitive.Trigger asChild>
        <button
          type="button"
          aria-label={label}
          onPointerEnter={tip.onHoverStart}
          onPointerLeave={tip.onHoverEnd}
          onClick={tip.onClick}
          className={cn(
            'inline-flex -mx-2.5 -my-3.5 h-11 w-11 shrink-0 items-center justify-center rounded-full text-faint transition-colors hover:text-muted focus-visible:text-fg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent lg:m-0 lg:h-4 lg:w-4',
            className,
          )}
          data-sw-info-tip="true"
        >
          <HelpCircle size={13} aria-hidden="true" />
        </button>
      </PopoverPrimitive.Trigger>
      <TipBubble tip={tip} side={side} align={align}>
        {content}
      </TipBubble>
    </PopoverPrimitive.Root>
  )
}

// A badge or label whose meaning is in a tip: <TapTip content="..."><Badge>Revoked</Badge></TapTip>.
// A plain Tooltip never opens on touch, so the badge becomes a quiet button
// that opens the same bubble on a tap (and on hover and keyboard, like InfoTip).
// On touch an invisible area stretches the target to 44 px tall without
// moving anything. No content, just the child.
export function TapTip({ content, side = 'top', align, className, children }) {
  const tip = useTapTip()
  if (!content) return children
  return (
    <PopoverPrimitive.Root open={tip.open} onOpenChange={tip.onOpenChange} modal={false}>
      <PopoverPrimitive.Trigger asChild>
        <button
          type="button"
          onPointerEnter={tip.onHoverStart}
          onPointerLeave={tip.onHoverEnd}
          onClick={tip.onClick}
          className={cn(
            'relative inline-flex max-w-full shrink-0 cursor-help items-center rounded-full text-left align-middle focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent',
            '[@media(pointer:coarse)]:before:absolute [@media(pointer:coarse)]:before:top-1/2 [@media(pointer:coarse)]:before:left-1/2 [@media(pointer:coarse)]:before:h-11 [@media(pointer:coarse)]:before:w-full [@media(pointer:coarse)]:before:min-w-11 [@media(pointer:coarse)]:before:-translate-1/2 [@media(pointer:coarse)]:before:content-[""]',
            className,
          )}
          data-sw-tap-tip="true"
        >
          {children}
        </button>
      </PopoverPrimitive.Trigger>
      <TipBubble tip={tip} side={side} align={align}>
        {content}
      </TipBubble>
    </PopoverPrimitive.Root>
  )
}
