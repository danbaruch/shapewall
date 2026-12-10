import { useViewport } from '@xyflow/react'
import { MousePointer2, Users, X } from 'lucide-react'
import { memo } from 'react'
import { createPortal } from 'react-dom'
import { Avatar, Button, IconButton, Popover, PopoverContent, PopoverTrigger, Tooltip } from '../../components/ui'
import { cn } from '../../lib/utils'
import { usePresence } from './usePresence'

// Owns the presence connection, so peer updates re-render only this layer,
// not the whole board.
export function PresenceLayer({ touch, belowNote = false, slot = null, ...options }) {
  const presence = usePresence(options)
  return (
    <>
      <PresenceCursors presence={presence} />
      <PresenceBar presence={presence} touch={touch} belowNote={belowNote} slot={slot} />
    </>
  )
}

// The bar shows who is here, not where their cursors are: a peer's cursor
// moves many times a second and must not render it again.
const barPeer = (peer) => `${peer.id}|${peer.name}|${peer.color}|${peer.person}|${peer.viewport ? 1 : 0}`
function sameBar(before, after) {
  const a = before.presence
  const b = after.presence
  return (
    before.touch === after.touch &&
    before.belowNote === after.belowNote &&
    before.slot === after.slot &&
    a.status === b.status &&
    a.viewing === b.viewing &&
    a.myOtherTabs === b.myOtherTabs &&
    a.following === b.following &&
    a.others.length === b.others.length &&
    a.others.every((peer, index) => barPeer(peer) === barPeer(b.others[index]))
  )
}

// Who is viewing, in a list: you (and your other tabs), then each person,
// with Follow for whoever has a view to follow.
function ViewerList({ presence, touch }) {
  return (
    <div className="w-64 max-w-full" data-sw-presence-list="true">
      <p className="px-2 pt-1 pb-1.5 text-xs font-medium text-muted">{presence.viewing} viewing</p>
      <ul className="space-y-0.5">
        <li className="flex min-h-9 items-center gap-2 px-2 text-sm" data-sw-presence-me="true">
          <Avatar person name="You" size="sm" />
          <span className="min-w-0 flex-1 truncate">
            You
            {presence.myOtherTabs ? <span className="text-muted"> · {presence.myOtherTabs + 1} tabs</span> : null}
          </span>
        </li>
        {presence.others.map((peer) => {
          const followed = presence.following === peer.id
          return (
            <li key={peer.id} className="flex min-h-9 items-center gap-2 px-2 text-sm" data-sw-presence-person={peer.id}>
              <Avatar person name={peer.name} color={peer.color} size="sm" />
              <span className="min-w-0 flex-1 truncate">{peer.name}</span>
              {peer.viewport ? (
                <Button
                  size={touch ? 'touch' : 'xs'}
                  variant={followed ? 'default' : 'ghost'}
                  aria-pressed={followed}
                  onClick={() => presence.follow(followed ? null : peer.id)}
                >
                  {followed ? 'Following' : 'Follow'}
                </Button>
              ) : (
                <span className="text-xs text-faint">Not on the canvas yet</span>
              )}
            </li>
          )
        })}
      </ul>
    </div>
  )
}

// `slot`: on a phone the presence chip goes into the one row of canvas
// chips at the top (Board.jsx), as a compact button with the list behind it.
export const PresenceBar = memo(function PresenceBar({ presence, touch, belowNote = false, slot = null }) {
  // slot false: the phone's chip row is not mounted yet.
  if (presence.status !== 'online' || slot === false) return null
  const followed = presence.others.find((peer) => peer.id === presence.following)
  const countButton = (compact) => (
    <PopoverTrigger asChild>
      <Button
        size={touch ? 'touch' : 'xs'}
        variant="ghost"
        className={cn('gap-1 px-1.5 text-muted', compact && 'px-2')}
        aria-label={`${presence.viewing} viewing: who is here`}
        data-sw-presence-count={presence.viewing}
      >
        {compact && presence.others.length ? (
          <span className="flex -space-x-1.5" aria-hidden="true">
            {presence.others.slice(0, 3).map((peer) => (
              <Avatar key={peer.id} person name={peer.name} color={peer.color} size="xs" className="ring-2 ring-surface" />
            ))}
          </span>
        ) : (
          <Users size={13} aria-hidden="true" />
        )}
        <span className="tabular">{compact ? presence.viewing : `${presence.viewing} viewing`}</span>
      </Button>
    </PopoverTrigger>
  )
  const list = (
    <PopoverContent align="end" className="p-1.5">
      <ViewerList presence={presence} touch={touch} />
    </PopoverContent>
  )
  if (slot)
    return createPortal(
      <div className="order-2 flex items-center gap-0.5" aria-label="Who is viewing" data-sw-presence="compact">
        <Popover>
          {countButton(true)}
          {list}
        </Popover>
        {followed ? (
          <IconButton
            size="icon"
            variant="ghost"
            label={`Stop following ${followed.name}`}
            onClick={presence.stopFollowing}
            data-sw-stop-follow="true"
          >
            <X size={15} aria-hidden="true" />
          </IconButton>
        ) : null}
      </div>,
      slot,
    )
  return (
    <div
      className={cn(
        'absolute right-2 z-30 flex max-w-[calc(100%-1rem)] flex-wrap items-center justify-end gap-1 rounded-xl border border-line bg-surface/95 p-1 shadow-pop transition-[top] duration-150',
        belowNote ? 'top-14' : 'top-3',
      )}
      aria-label="Who is viewing"
      data-sw-presence="true"
    >
      <Popover>
        {countButton(false)}
        {list}
      </Popover>
      {presence.others.slice(0, 5).map((peer) => (
        <Tooltip key={peer.id} content={peer.viewport ? `${peer.name}: follow their view` : `${peer.name} (not viewing the canvas yet)`}>
          <Button
            size={touch ? 'icon' : 'icon-sm'}
            variant={presence.following === peer.id ? 'default' : 'ghost'}
            aria-label={`Follow ${peer.name}`}
            aria-pressed={presence.following === peer.id}
            disabled={!peer.viewport}
            data-sw-presence-peer={peer.id}
            onClick={() => presence.follow(presence.following === peer.id ? null : peer.id)}
          >
            <Avatar person name={peer.name} color={peer.color} size="sm" />
          </Button>
        </Tooltip>
      ))}
      {presence.others.length > 5 ? (
        <Tooltip
          content={`Also viewing: ${presence.others
            .slice(5)
            .map((peer) => peer.name)
            .join(', ')}`}
        >
          <span tabIndex={0} className="px-1 text-xs text-muted">
            +{presence.others.length - 5}
          </span>
        </Tooltip>
      ) : null}
      {followed ? (
        <Button size={touch ? 'touch' : 'xs'} variant="secondary" onClick={presence.stopFollowing} data-sw-stop-follow="true">
          Stop following {followed.name}
        </Button>
      ) : null}
    </div>
  )
}, sameBar)

export function PresenceCursors({ presence }) {
  const cursors = presence.peers.filter((peer) => peer.cursor && Number.isFinite(peer.cursor.x) && Number.isFinite(peer.cursor.y))
  return (
    <div className="pointer-events-none absolute inset-0 z-20 overflow-hidden" aria-hidden="true" data-sw-presence-cursors="true">
      {cursors.length ? <Cursors peers={cursors} /> : null}
    </div>
  )
}

// Only mounted while a peer cursor is visible, so the viewport subscription
// (one render per pan/zoom frame) costs nothing on a solo board.
function Cursors({ peers }) {
  const { x, y, zoom } = useViewport()
  return peers.map((peer) => (
    <div
      key={peer.id}
      className="absolute top-0 left-0"
      style={{ transform: `translate(${peer.cursor.x * zoom + x}px, ${peer.cursor.y * zoom + y}px)`, color: peer.color }}
      data-sw-presence-cursor={peer.id}
      data-sw-cursor-x={peer.cursor.x}
      data-sw-cursor-y={peer.cursor.y}
    >
      <MousePointer2 size={18} fill="currentColor" stroke="white" strokeWidth={1.5} />
      <span
        className="ml-3 block max-w-36 truncate rounded px-1.5 py-0.5 text-[10px] text-white shadow-sm"
        style={{ background: peer.color }}
      >
        {peer.name}
      </span>
    </div>
  ))
}
