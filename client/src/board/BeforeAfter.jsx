import { useEffect, useRef, useState } from 'react'
import { Columns2, Maximize2, SplitSquareHorizontal } from 'lucide-react'
import { Button, Dialog, Tabs, TabsContent, TabsList, TabsTrigger, ToggleGroup, Tooltip } from '../components/ui'
import { cn } from '../lib/utils'
import { cropAround } from './flow'
import { DrawingSvg } from './CommentMedia'
import { drawingBounds } from '../../../src/comment-drawing.js'

// Two captures of the same frame, one over the other: drag the divider (or
// use the arrow keys on it) to wipe between before (left) and after (right).
// `before` and `after` render the same box; `children` lies on top of both.
export function CompareSlider({
  before,
  after,
  label = 'Before and after',
  beforeLabel = 'Before',
  afterLabel = 'After',
  start = 50,
  scrollable = false,
  className,
  children,
  ...props
}) {
  const [at, setAt] = useState(start)
  const box = useRef(null)
  const dragging = useRef(false)
  const moveTo = (clientX) => {
    const rect = box.current?.getBoundingClientRect()
    if (!rect?.width) return
    setAt(Math.min(100, Math.max(0, ((clientX - rect.left) / rect.width) * 100)))
  }
  return (
    <div
      ref={box}
      className={cn('relative touch-pan-y select-none', scrollable ? 'overflow-x-clip' : 'overflow-hidden', className)}
      onPointerDown={(event) => {
        if (event.button !== 0) return
        dragging.current = true
        event.currentTarget.setPointerCapture?.(event.pointerId)
        moveTo(event.clientX)
      }}
      onPointerMove={(event) => dragging.current && moveTo(event.clientX)}
      onPointerUp={() => {
        dragging.current = false
      }}
      onPointerCancel={() => {
        dragging.current = false
      }}
      data-sw-compare-slider={Math.round(at)}
      {...props}
    >
      {/* Before first in the document (it reads first), drawn over after. */}
      <div className="absolute inset-0 z-[1]" style={{ clipPath: `inset(0 ${100 - at}% 0 0)` }}>
        {before}
      </div>
      {after}
      <div className="pointer-events-none absolute inset-0 z-[2]">{children}</div>
      {scrollable ? (
        <div className="pointer-events-none absolute inset-0 z-[3]">
          <div className="sticky top-1.5 flex items-center justify-between px-1.5">
            <span className="rounded bg-black/60 px-1.5 text-[10px] leading-4 font-medium text-white">{beforeLabel}</span>
            <span className="rounded bg-black/60 px-1.5 text-[10px] leading-4 font-medium text-white">{afterLabel}</span>
          </div>
        </div>
      ) : (
        <>
          <span className="pointer-events-none absolute top-1.5 left-1.5 z-[3] rounded bg-black/60 px-1.5 text-[10px] leading-4 font-medium text-white">
            {beforeLabel}
          </span>
          <span className="pointer-events-none absolute top-1.5 right-1.5 z-[3] rounded bg-black/60 px-1.5 text-[10px] leading-4 font-medium text-white">
            {afterLabel}
          </span>
        </>
      )}
      <div
        role="slider"
        tabIndex={0}
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(at)}
        aria-valuetext={`${Math.round(at)}% ${beforeLabel.toLowerCase()}`}
        onKeyDown={(event) => {
          const step = event.shiftKey ? 20 : 5
          if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') setAt((value) => Math.max(0, value - step))
          else if (event.key === 'ArrowRight' || event.key === 'ArrowUp') setAt((value) => Math.min(100, value + step))
          else if (event.key === 'Home') setAt(0)
          else if (event.key === 'End') setAt(100)
          else return
          event.preventDefault()
          event.stopPropagation()
        }}
        className={cn('group absolute inset-y-0 z-[3] w-8 cursor-ew-resize outline-none', !scrollable && '-translate-x-1/2')}
        style={{ left: scrollable ? `calc(${at}% - 1rem)` : `${at}%` }}
        data-sw-compare-handle="true"
      >
        <span className="absolute inset-y-0 left-1/2 w-0.5 -translate-x-1/2 bg-white shadow-[0_0_0_1px_rgb(0_0_0/0.25)]" />
        {scrollable ? (
          <span
            className="sticky top-[calc(50%-0.875rem)] mx-auto flex h-7 w-7 items-center justify-center rounded-full border border-line bg-surface text-muted shadow-pop group-focus-visible:ring-2 group-focus-visible:ring-accent"
            data-sw-compare-knob="true"
          >
            <SplitSquareHorizontal size={13} aria-hidden="true" />
          </span>
        ) : (
          <span
            className="absolute top-1/2 left-1/2 flex h-7 w-7 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-line bg-surface text-muted shadow-pop group-focus-visible:ring-2 group-focus-visible:ring-accent"
            data-sw-compare-knob="true"
          >
            <SplitSquareHorizontal size={13} aria-hidden="true" />
          </span>
        )}
      </div>
    </div>
  )
}

// The image of one side, cropped around the pin (or the whole frame), with
// the ink drawn on that capture (`shapes`) over it.
function Frame({ url, native, crop, label, comment, onImageError, shapes = null }) {
  const box = crop || { left: 0, top: 0, width: native.width, height: native.height }
  if (!url) return <div className="h-full w-full bg-surface-2" />
  const ink = shapes?.length ? (
    <DrawingSvg shapes={shapes} width={native.width} height={native.height} crop={crop} className="z-[1]" data-sw-before-drawing="true" />
  ) : null
  if (ink && !crop) {
    return (
      <div className="relative w-full">
        <Frame url={url} native={native} crop={null} label={label} comment={comment} onImageError={onImageError} />
        {ink}
      </div>
    )
  }
  const image = (
    <img
      src={url}
      alt={`${label}: ${comment.viewport} capture`}
      draggable={false}
      onError={onImageError}
      className={cn('block max-w-none select-none', crop ? 'absolute' : 'w-full')}
      style={
        crop
          ? {
              width: `${(native.width / box.width) * 100}%`,
              left: `${(-box.left / box.width) * 100}%`,
              top: `${(-box.top / box.height) * 100}%`,
            }
          : undefined
      }
    />
  )
  return ink ? (
    <>
      {image}
      {ink}
    </>
  ) : (
    image
  )
}

// A ring around where the comment was: wide and hollow, so the change it
// points at shows inside it rather than under its line (B-10).
function Ring({ native, crop, comment }) {
  if (!crop) return null
  const ringX = ((native.width * comment.x) / 100 - crop.left) / crop.width
  const ringY = ((native.height * comment.y) / 100 - crop.top) / crop.height
  if (ringX < 0 || ringX > 1 || ringY < 0 || ringY > 1) return null
  return (
    <span
      className="pointer-events-none absolute h-12 w-12 -translate-x-1/2 -translate-y-1/2 rounded-full border-[1.5px] border-dashed border-accent"
      data-sw-before-after-ring="true"
      style={{ left: `${ringX * 100}%`, top: `${ringY * 100}%` }}
      aria-hidden="true"
    />
  )
}

// One side on its own, with its caption.
function Shot({ url, native, crop, comment, label, onImageError, shapes = null, maxHeightClass = 'max-h-[68dvh]' }) {
  const box = crop || { left: 0, top: 0, width: native.width, height: native.height }
  return (
    <figure className="min-w-0 flex-1">
      <figcaption className="mb-1 text-[11px] max-lg:text-xs font-medium tracking-wide text-faint uppercase">{label}</figcaption>
      <div
        className={cn(
          'relative w-full overflow-hidden rounded-md border border-line bg-surface-2',
          !crop && `${maxHeightClass} overflow-y-auto`,
        )}
        style={crop ? { aspectRatio: `${box.width} / ${box.height}` } : undefined}
      >
        <Frame url={url} native={native} crop={crop} label={label} comment={comment} onImageError={onImageError} shapes={shapes} />
        <Ring native={native} crop={crop} comment={comment} />
      </div>
    </figure>
  )
}

const VIEWS = [
  { id: 'near', label: 'Near the pin' },
  { id: 'whole', label: 'Whole frame' },
]
const DRAWN_VIEWS = [
  { id: 'near', label: 'Near the drawing' },
  { id: 'whole', label: 'Whole frame' },
]
const LAYOUTS = [
  {
    id: 'split',
    label: (
      <span className="inline-flex items-center gap-1.5">
        <Columns2 size={13} aria-hidden="true" />
        <span>Side by side</span>
      </span>
    ),
  },
  {
    id: 'slider',
    label: (
      <span className="inline-flex items-center gap-1.5">
        <SplitSquareHorizontal size={13} aria-hidden="true" />
        <span>Slider</span>
      </span>
    ),
  },
]
const SIDES = [
  { id: 'before', label: 'Before' },
  { id: 'after', label: 'After' },
]

// Before and after of a resolved comment:
// - Inline in the narrow thread popover: one crisp Before / After flip preview
//   cropped near the pin, plus an Expand button (or click the preview) so the
//   popover stays readable and doesn't slice rows down the middle.
// - Expanded in a large lightbox dialog: full-size Side by side (default on
//   desktop) or wipe Slider, with Near the pin / Whole frame toggle.
export default function BeforeAfter({ comment, pair, native, urlFor, touch, onImageError }) {
  const drawn = pair?.drawn || null
  // A drawing made on the old capture shows on "before": open on that side.
  const [side, setSide] = useState(drawn ? 'before' : 'after')
  const [expanded, setExpanded] = useState(false)
  const [view, setView] = useState('near')
  const [layout, setLayout] = useState('split')
  const swipe = useRef(null)
  const hasDrawn = Boolean(drawn)

  // Stepping to another comment in the same thread resets the lightbox and side.
  useEffect(() => {
    setExpanded(false)
    setSide(hasDrawn ? 'before' : 'after')
    setView('near')
  }, [comment.id, hasDrawn])

  // Escape closes the lightbox, never the thread under it (same guard as
  // MessageImages in CommentMedia.jsx).
  useEffect(() => {
    if (!expanded) return undefined
    const onKey = (event) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopImmediatePropagation()
      setExpanded(false)
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [expanded])

  if (!pair || !native) return null
  if (!pair.before && !pair.after) return null
  if (!pair.after || !pair.before) {
    // Only show "Not recaptured" once a comment is resolved or has a fix, so
    // brand-new open threads aren't cluttered with a premature recapture banner.
    if (
      pair.reason === 'not-recaptured' &&
      comment.status !== 'resolved' &&
      comment.agentStatus !== 'branch-ready' &&
      !comment.fixRef &&
      !comment.resolution
    )
      return null
    return (
      <p className="rounded-md bg-surface-2 px-2 py-1.5 text-xs text-muted" data-sw-before-after={pair.reason}>
        {pair.reason === 'not-recaptured'
          ? 'Not recaptured since this comment. Recapture the page to see before and after.'
          : 'The capture this comment was made on is no longer kept, so there is no before to show.'}
      </p>
    )
  }

  // Near the drawing, when there is one on "before" (it may be far from the pin).
  const bounds = drawn ? drawingBounds({ shapes: drawn }) : null
  const center = bounds ? [(bounds.x + bounds.width / 2) * 100, (bounds.y + bounds.height / 2) * 100] : [comment.x, comment.y]
  // A wider crop than the default, so a heading over the pin is not cut at both edges (B-10).
  const nearCrop = cropAround(native, center[0], center[1], { share: 0.6 })
  const dialogCrop = view === 'near' ? nearCrop : null
  const dialogBox = dialogCrop || { left: 0, top: 0, width: native.width, height: native.height }
  const inlineShared = { native, crop: nearCrop, comment, onImageError }
  const dialogShared = { native, crop: dialogCrop, comment, onImageError }

  const note = drawn ? (
    <p className="text-xs text-muted" data-sw-drawn-previous="true">
      The drawing shows on Before, over the page as it was.
    </p>
  ) : null

  const renderInlineFrame = (which) => {
    const isBefore = which === 'before'
    return (
      <button
        type="button"
        onClick={() => setExpanded(true)}
        className="group relative block w-full overflow-hidden rounded-md border border-line bg-surface-2 text-left outline-none hover:border-line-strong focus-visible:ring-2 focus-visible:ring-accent"
        style={{ aspectRatio: `${nearCrop.width} / ${nearCrop.height}` }}
        aria-label={`Open full-size before and after compare (showing ${isBefore ? 'Before' : 'After'})`}
        data-sw-before-after-preview={which}
      >
        <Frame
          url={urlFor(isBefore ? pair.before : pair.after)}
          label={isBefore ? 'Before' : 'After'}
          shapes={isBefore ? drawn : null}
          {...inlineShared}
        />
        <Ring native={native} crop={nearCrop} comment={comment} />
        <span className="pointer-events-none absolute right-2 bottom-2 z-[3] inline-flex items-center gap-1 rounded-md bg-black/65 px-2 py-0.5 text-[11px] max-lg:text-xs font-medium text-white opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100">
          <Maximize2 size={11} aria-hidden="true" /> Compare full size
        </span>
      </button>
    )
  }

  const zoom = (
    <ToggleGroup
      label="Zoom"
      options={bounds ? DRAWN_VIEWS : VIEWS}
      value={view}
      onChange={setView}
      large={touch}
      className={touch ? 'flex-1' : ''}
    />
  )

  return (
    <>
      <Tabs value={side} onValueChange={setSide} className="space-y-2" data-sw-before-after="ready">
        {note}
        <div className="flex items-center gap-2">
          <TabsList aria-label="Before and after" className={touch ? 'flex-1' : ''}>
            {SIDES.map((item) => (
              <TabsTrigger key={item.id} value={item.id} large={touch}>
                {item.label}
              </TabsTrigger>
            ))}
          </TabsList>
          <span className="flex-1" />
          <Tooltip content="Open full-size side-by-side or slider compare">
            <Button size={touch ? 'touch' : 'xs'} variant="secondary" onClick={() => setExpanded(true)} data-sw-before-after-expand="true">
              <Maximize2 size={12} aria-hidden="true" /> Review
            </Button>
          </Tooltip>
        </div>
        <div
          onTouchStart={(event) => {
            const point = event.touches[0]
            swipe.current = point ? { x: point.clientX, y: point.clientY } : null
          }}
          onTouchEnd={(event) => {
            const start = swipe.current
            const end = event.changedTouches[0]
            swipe.current = null
            if (!start || !end) return
            const dx = end.clientX - start.x
            const dy = end.clientY - start.y
            if (Math.abs(dx) < 40 || Math.abs(dx) <= Math.abs(dy) * 1.5) return
            setSide(dx < 0 ? 'after' : 'before')
          }}
          data-sw-before-after-side={side}
        >
          <TabsContent value="before">{renderInlineFrame('before')}</TabsContent>
          <TabsContent value="after">{renderInlineFrame('after')}</TabsContent>
        </div>
      </Tabs>

      <Dialog
        open={expanded}
        onClose={() => setExpanded(false)}
        title={`Before & after · #${comment.id}`}
        description={comment.resolution ? `Fix: ${comment.resolution}` : 'Compare the page before and after this fix.'}
        size="lg"
      >
        <div className="space-y-3 p-4" data-sw-before-after-dialog="true">
          {note}
          {!touch ? (
            <>
              <div className="flex flex-wrap items-center gap-2">
                {zoom}
                <span className="flex-1" />
                <ToggleGroup label="Layout" options={LAYOUTS} value={layout} onChange={setLayout} />
              </div>
              {layout === 'slider' ? (
                <div className={cn('rounded-md border border-line bg-surface-2', !dialogCrop && 'max-h-[68dvh] overflow-y-auto')}>
                  <CompareSlider
                    key={drawn ? 'drawn' : 'plain'}
                    start={drawn ? 85 : 50}
                    scrollable={!dialogCrop}
                    className="w-full"
                    style={dialogCrop ? { aspectRatio: `${dialogBox.width} / ${dialogBox.height}` } : undefined}
                    label={`Before and after comment ${comment.id}`}
                    before={
                      <div className="relative h-full w-full bg-surface-2">
                        <Frame url={urlFor(pair.before)} label="Before" {...dialogShared} shapes={drawn} />
                      </div>
                    }
                    after={
                      <div className={cn('relative w-full bg-surface-2', dialogCrop && 'h-full')}>
                        <Frame url={urlFor(pair.after)} label="After" {...dialogShared} />
                      </div>
                    }
                  >
                    <Ring native={native} crop={dialogCrop} comment={comment} />
                  </CompareSlider>
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-3">
                  <Shot url={urlFor(pair.before)} label="Before" {...dialogShared} shapes={drawn} />
                  <Shot url={urlFor(pair.after)} label="After" {...dialogShared} />
                </div>
              )}
            </>
          ) : (
            <Tabs value={side} onValueChange={setSide} className="space-y-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <TabsList aria-label="Show" className="flex-1">
                  {SIDES.map((item) => (
                    <TabsTrigger key={item.id} value={item.id} large>
                      {item.label}
                    </TabsTrigger>
                  ))}
                </TabsList>
                {zoom}
              </div>
              <TabsContent value="before">
                <Shot url={urlFor(pair.before)} label="Before" {...dialogShared} shapes={drawn} />
              </TabsContent>
              <TabsContent value="after">
                <Shot url={urlFor(pair.after)} label="After" {...dialogShared} />
              </TabsContent>
            </Tabs>
          )}
        </div>
      </Dialog>
    </>
  )
}
