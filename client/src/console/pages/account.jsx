// /account: profile, passkeys (add, rename, remove), recovery codes, and
// sessions (sign out one device or all others). Sensitive changes ask for
// a passkey check first (the server decides; see ReauthProvider).

import { useEffect } from 'react'
import { Bell, History, KeyRound, LifeBuoy, MonitorSmartphone, UserRound } from 'lucide-react'
import { Badge } from '../../components/ui'
import { useMediaQuery } from '../../lib/hooks'
import { DESKTOP_LAYOUT_QUERY } from '../../lib/layout'
import { Notice, PageHeader } from '../components'
import { currentHash, useHash } from '../lib/router'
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

export function AccountPage() {
  const { me } = useSession()
  const wide = useMediaQuery(DESKTOP_LAYOUT_QUERY)
  const hash = useHash()
  const jump = (id) => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  useEffect(() => {
    const raw = (hash || currentHash()).replace(/^#/, '')
    if (!raw || raw === 'add-passkey') return
    const timer = window.setTimeout(() => {
      document.getElementById(raw)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }, 60)
    return () => window.clearTimeout(timer)
  }, [hash])
  const visibleSections = ACCOUNT_SECTIONS.filter(([id]) => !me?.passkeysOff || !['account-passkeys', 'account-recovery'].includes(id))
  return (
    <div>
      {/* On a desktop the app sidebar lists the sections (shell.jsx). */}
      <SidebarSections
        sections={visibleSections.map(([id, label, Icon]) => ({
          id: `account-nav-${id}`,
          label,
          icon: Icon,
          group: 'Account',
          onSelect: () => jump(id),
          'data-sw-account-nav': id,
        }))}
      />
      {wide ? null : (
        <nav aria-label="Account sections" className="-mx-3 mb-5">
          <ul className="sw-scroll-x flex gap-1 overflow-x-auto px-3" data-sw-account-pills>
            {visibleSections.map(([id, label, Icon]) => (
              <li key={id} className="shrink-0">
                <button
                  type="button"
                  onClick={() => jump(id)}
                  className="flex h-11 items-center gap-2 rounded-full border border-line bg-surface px-3.5 text-sm font-medium whitespace-nowrap text-muted outline-none hover:text-fg focus-visible:outline-2 focus-visible:outline-accent"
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
  ['account-recovery', 'Recovery codes', LifeBuoy],
  ['account-devices', 'Signed-in devices', MonitorSmartphone],
  ['activity', 'Activity', History],
]
