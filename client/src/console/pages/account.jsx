// /account: profile, notifications, passkeys, sign-in, recovery codes,
// signed-in devices, account activity and deleting the account. Sensitive
// changes ask for a passkey check first (the server decides; see ReauthProvider).
//
// The section nav (the rail's Account group on a desktop, pills that stay at
// the top on a phone) lists every section shown, marks the one in view, and
// a jump puts the section in the URL (#activity) so it can be shared.

import { useEffect, useRef, useState } from 'react'
import { Bell, History, KeyRound, LifeBuoy, MonitorSmartphone, Network, Trash2, UserRound } from 'lucide-react'
import { Badge } from '../../components/ui'
import { useMediaQuery } from '../../lib/hooks'
import { DESKTOP_LAYOUT_QUERY } from '../../lib/layout'
import { cn } from '../../lib/utils'
import { useEdgeFade } from '../../lib/edgeFade'
import { Notice, PageHeader } from '../components'
import { currentHash, replaceHash, useHash } from '../lib/router'
import { useSession } from '../state'
import { SidebarSections } from '../shell'
import { Profile } from './account/profile'
import { AccountNotifications } from './account/notifications'
import { Passkeys } from './account/passkeys'
import { Recovery } from './account/recovery'
import { Sessions } from './account/sessions'
import { SecurityLog } from './account/activity'
import { DeleteAccount } from './account/delete'
import { TailnetAccount } from './tailnet'

// The section in view: the last one whose top has passed the line under the sticky header.
function useSectionInView(ids) {
  const [active, setActive] = useState(ids[0] || null)
  const key = ids.join(',')
  useEffect(() => {
    const list = key ? key.split(',') : []
    let frame = 0
    const update = () => {
      frame = 0
      // Below the sticky header and pills, and past the cards' scroll margin (scroll-mt-36), so a jumped-to card counts.
      const line = 160
      let current = list[0] || null
      for (const id of list) {
        const node = document.getElementById(id)
        if (node && node.getBoundingClientRect().top <= line) current = id
      }
      // At the very bottom the last sections can never reach the line: the last one is where you are.
      if (window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4) current = list[list.length - 1] || current
      setActive(current)
    }
    const schedule = () => {
      if (!frame) frame = window.requestAnimationFrame(update)
    }
    update()
    window.addEventListener('scroll', schedule, { passive: true })
    window.addEventListener('resize', schedule)
    return () => {
      window.removeEventListener('scroll', schedule)
      window.removeEventListener('resize', schedule)
      if (frame) window.cancelAnimationFrame(frame)
    }
  }, [key])
  return active
}

export function AccountPage() {
  const { me } = useSession()
  const wide = useMediaQuery(DESKTOP_LAYOUT_QUERY)
  const hash = useHash()
  const jump = (id) => {
    document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    followed.current = id
    replaceHash(id)
  }
  // The hash this page wrote while you scrolled: following it would pull the page back to that section's top.
  const followed = useRef('')
  useEffect(() => {
    const raw = (hash || currentHash()).replace(/^#/, '')
    if (!raw || raw === 'add-passkey' || raw === followed.current) return
    const timer = window.setTimeout(() => {
      document.getElementById(raw)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }, 60)
    return () => window.clearTimeout(timer)
  }, [hash])
  const visibleSections = ACCOUNT_SECTIONS.filter(([id]) => {
    if (me?.passkeysOff && ['account-passkeys', 'account-recovery'].includes(id)) return false
    if (id === 'account-tailnet') return Boolean(me?.tailnet)
    if (id === 'account-delete') return !me?.local
    return true
  })
  const inView = useSectionInView(visibleSections.map(([id]) => id))
  // The address follows the section you are reading (A-06), so a copied link or a reload lands there.
  // replaceState fires no hashchange, so this never scrolls the page itself; the top of the page keeps a clean address.
  useEffect(() => {
    if (!inView || window.scrollY < 8) return
    if (currentHash().replace(/^#/, '') === inView) return
    followed.current = inView
    replaceHash(inView)
  }, [inView])
  // On a phone the pill of the section in view scrolls into the strip, which fades at an edge with more (lib/edgeFade.js).
  const strip = useEdgeFade(wide ? null : inView)
  const pills = strip.ref
  useEffect(() => {
    if (wide || !inView) return
    const pill = pills.current?.querySelector(`[data-sw-account-pill="${inView}"]`)
    const box = pills.current
    if (pill && box) box.scrollTo({ left: pill.offsetLeft - box.clientWidth / 2 + pill.clientWidth / 2, behavior: 'smooth' })
  }, [inView, wide, pills])
  return (
    <div>
      {/* On a desktop the app sidebar lists the sections (shell.jsx). */}
      <SidebarSections
        sections={visibleSections.map(([id, label, Icon]) => ({
          id: `account-nav-${id}`,
          label,
          icon: Icon,
          group: 'Account',
          active: id === inView,
          onSelect: () => jump(id),
          'data-sw-account-nav': id,
        }))}
      />
      {wide ? null : (
        <nav
          aria-label="Account sections"
          className="sticky top-14 z-30 [@media(max-height:500px)]:top-0 -mx-3 mb-5 border-b border-line bg-surface/95 py-2 backdrop-blur"
        >
          <ul
            ref={pills}
            onScroll={strip.onScroll}
            style={strip.style}
            className="sw-scroll-x flex gap-1 overflow-x-auto px-3"
            data-sw-account-pills
          >
            {visibleSections.map(([id, label, Icon]) => (
              <li key={id} className="shrink-0">
                <button
                  type="button"
                  onClick={() => jump(id)}
                  aria-current={id === inView ? 'location' : undefined}
                  className={cn(
                    'flex h-11 items-center gap-2 rounded-full border px-3.5 text-sm font-medium whitespace-nowrap outline-none focus-visible:outline-2 focus-visible:outline-accent',
                    id === inView ? 'border-accent/50 bg-accent/10 text-fg' : 'border-line bg-surface text-muted hover:text-fg',
                  )}
                  data-sw-account-pill={id}
                >
                  <Icon size={15} aria-hidden="true" />
                  {label}
                </button>
              </li>
            ))}
          </ul>
        </nav>
      )}
      <div className="min-w-0">
        <PageHeader
          title="Account and security"
          badge={
            <Badge tone="neutral">
              <UserRound size={11} aria-hidden="true" /> Personal
            </Badge>
          }
          description={
            me?.passkeysOff
              ? 'Your profile, personal notifications, how you sign in, and your signed-in devices.'
              : 'Your profile, personal notifications, passkeys, recovery codes, and signed-in devices.'
          }
        />
        <div className="grid gap-5">
          {me?.local ? (
            <Notice title="Security on this installation">
              Signing out ends your Shapewall session. Private-network access and device pairing are managed separately.
            </Notice>
          ) : null}
          <Profile />
          <AccountNotifications />
          {me?.passkeysOff ? null : <Passkeys />}
          <TailnetAccount />
          {me?.passkeysOff ? null : <Recovery />}
          <Sessions />
          <SecurityLog />
          <DeleteAccount />
        </div>
      </div>
    </div>
  )
}

const ACCOUNT_SECTIONS = [
  ['account-profile', 'Profile', UserRound],
  ['account-notifications', 'Notifications', Bell],
  ['account-passkeys', 'Passkeys', KeyRound],
  ['account-tailnet', 'Sign-in', Network],
  ['account-recovery', 'Recovery codes', LifeBuoy],
  ['account-devices', 'Signed-in devices', MonitorSmartphone],
  ['activity', 'Account activity', History],
  ['account-delete', 'Delete account', Trash2],
]
