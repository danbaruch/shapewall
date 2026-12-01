import { isValidElement, useRef, useState } from 'react'
import { HelpCircle } from 'lucide-react'
import { Tooltip as TooltipPrimitive } from 'radix-ui'
import { cn } from '../../lib/utils'

// One provider at the root: tooltips share the open delay and skip it when
// moving between neighbours.
export function TooltipProvider({ delayDuration = 400, ...props }) {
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
      <TooltipTrigger asChild>{trigger}</TooltipTrigger>
      <TooltipContent side={side} align={align}>
        {content}
      </TooltipContent>
    </TooltipRoot>
  )
}

// A subtle ? help trigger paired with a setting title or technical label.
// Hovering opens it on desktop; clicking toggles it cleanly on touch without
// tripping an enclosing <label> or submitting a form.
export function InfoTip({ content, label = 'More info', side = 'top', align, className }) {
  const [open, setOpen] = useState(false)
  if (!content) return null
  return (
    <TooltipRoot open={open} onOpenChange={setOpen}>
      <TooltipTrigger asChild>
        <button
          type="button"
          aria-label={label}
          onClick={(event) => {
            event.preventDefault()
            event.stopPropagation()
            setOpen((value) => !value)
          }}
          className={cn(
            'inline-flex -mx-2.5 -my-3.5 h-11 w-11 shrink-0 items-center justify-center rounded-full text-faint transition-colors hover:text-muted focus-visible:text-fg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent lg:m-0 lg:h-4 lg:w-4',
            className,
          )}
          data-sw-info-tip="true"
        >
          <HelpCircle size={13} aria-hidden="true" />
        </button>
      </TooltipTrigger>
      <TooltipContent side={side} align={align}>
        {content}
      </TooltipContent>
    </TooltipRoot>
  )
}
