// The signed-in frame: a top bar with the workspace switcher and the account
// menu, and a banner after a recovery-code sign-in.

import { createContext, useContext, useEffect, useState } from 'react'
import { ConsoleFooter } from './legal-links'
import { Building2, Check, ChevronsUpDown, LayoutDashboard, LogOut, Plus, UserRound } from 'lucide-react'
import { AppRail, lastBoard, useSidebarExpanded } from '../components/app-rail'
import { cn } from '../lib/utils'
import { useMediaQuery } from '../lib/hooks'
import { DESKTOP_LAYOUT_QUERY } from '../lib/layout'
import { ProfileMenu } from '../components/profile-menu'
import { DemoBanner } from '../components/demo-banner'
import { useDemo } from '../lib/demo'
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '../components/ui'
import { Logo, Notice } from './components'
import { api } from './lib/api'
import { Link, navigate, navigateSoon, usePath } from './lib/router'
import { ROLE_LABEL, formatDateTime } from './lib/format'
import { useAction, useSession, useSignOut, useToast } from './state'

// Told once on the next passkey sign-in: a recovery code was used on this
// account (by you, hopefully). Dismissing it marks it seen on the server.
function SecurityNotice({ notice, onSeen }) {
  const column = pageColumn(usePath())
  const { run, busy, error } = useAction()
  const toast = useToast()
  useEffect(() => {
    if (error) toast(error, 'bad')
  }, [error, toast])
  const dismiss = () =>
    run(async () => {
      await api.post('/auth/security-notice/seen', {})
      await onSeen()
    })
  return (
    <div className={cn('px-3 pt-4 sm:px-6', column)} data-sw-security-notice>
      <Notice
        tone="warn"
        title="Someone signed in to your account with a recovery code"
        action={
          <div className="flex flex-wrap gap-2">
            <Button size="touch" variant="secondary" onClick={() => navigate('/account#activity')} className="lg:h-8">
              Review activity
            </Button>
            <Button size="touch" variant="ghost" onClick={dismiss} disabled={busy} className="lg:h-8" data-sw-security-notice-dismiss>
              That was me
            </Button>
          </div>
        }
      >
        {formatDateTime(notice.at)}
        {notice.ip ? ` from ${notice.ip}` : ''}. If that was not you, make new recovery codes and check your passkeys and devices.
      </Notice>
    </div>
  )
}

// On every page while it lasts: a passkey added by a tailnet session (the
// account's first) or by a recovery-code session is on a 24-hour hold.
function HeldPasskeyNotice({ passkey, onRemoved }) {
  const column = pageColumn(usePath())
  const { run, busy, error } = useAction()
  const toast = useToast()
  useEffect(() => {
    if (error) toast(error, 'bad')
  }, [error, toast])
  const remove = () =>
    run(async () => {
      await api.delete(`/auth/passkeys/${encodeURIComponent(passkey.id)}`)
      await onRemoved()
      toast('Passkey removed. Other devices were signed out.')
    })
  const byRecovery = passkey.source === 'recovery'
  return (
    <div className={cn('px-3 pt-4 sm:px-6', column)} data-sw-held-passkey={passkey.id}>
      <Notice
        tone="warn"
        title={byRecovery ? 'A passkey was added with a recovery code' : `A passkey was added from ${passkey.device || 'a tailnet device'}`}
        action={
          passkey.canRemove ? (
            <Button size="touch" variant="secondary" onClick={remove} disabled={busy} className="lg:h-8" data-sw-held-passkey-remove>
              Not you? Remove it
            </Button>
          ) : byRecovery ? (
            <Button
              size="touch"
              variant="secondary"
              onClick={() => navigate('/account#passkeys')}
              className="lg:h-8"
              data-sw-held-passkey-review
            >
              Review passkeys
            </Button>
          ) : null
        }
      >
        {formatDateTime(passkey.addedAt)}
        {passkey.nickname ? `, named “${passkey.nickname}”` : ''}.{' '}
        {byRecovery
          ? `It is on hold and confirms nothing sensitive until ${formatDateTime(passkey.onHoldUntil)}. If that was not you, remove it in Account and security and make new recovery codes.`
          : `It is your account’s first passkey, added while your tailnet signed you in, so it confirms nothing sensitive until ${formatDateTime(passkey.onHoldUntil)}. ${
              passkey.canRemove
                ? 'If you did not add it, remove it now: something on one of your tailnet devices did.'
                : 'If you did not add it, open this server from one of your tailnet devices and remove it there.'
            }`}
      </Notice>
    </div>
  )
}

// The page's own sections for the sidebar (a workspace's members, settings,
// ...; the account's profile, passkeys, ...): the page publishes them with
// <SidebarSections>, the shell shows them under the places.
const SectionsContext = createContext(() => {})
const ActiveBoardContext = createContext(() => {})

export function SidebarSections({ label, sections }) {
  const set = useContext(SectionsContext)
  const key = sections.map((item) => `${item.id}:${item.active ? 1 : 0}`).join(',')
  useEffect(() => {
    set({ label, sections })
    return () => set(null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [set, label, key])
  return null
}

// When viewing a specific project in the console, point the rail's "Board" link
// at that project's board instead of whichever board was last visited.
export function ActiveBoard({ href, label = null }) {
  const set = useContext(ActiveBoardContext)
  useEffect(() => {
    set(href ? { href, label } : null)
    return () => set(null)
  }, [set, href, label])
  return null
}

// The page column. Forms and settings read best around 72rem; the pages built
// on grids and tables (Projects, Usage and activity, People, Audit log) use up
// to 100rem so a big screen shows more of them. Both start at the same left
// edge (beside the sidebar), so moving between pages never shifts the page
// sideways; a wide screen leaves the room on the right.
const DATA_PAGE = /^\/w\/[^/]+(?:\/(?:usage|audit|members))?\/?$/
export const pageColumn = (path) => cn('mr-auto', DATA_PAGE.test(path) ? 'max-w-[100rem]' : 'max-w-6xl')

export function AppShell({ children }) {
  const { me, refresh } = useSession()
  const demo = useDemo()
  const path = usePath()
  const current = /^\/w\/(ws_[a-f0-9]{24})/.exec(path)?.[1] || null
  const workspace = me.workspaces.find((item) => item.id === current)
  const home = workspace || (me.workspaces.length === 1 ? me.workspaces[0] : null)

  const wide = useMediaQuery(DESKTOP_LAYOUT_QUERY)
  const column = pageColumn(path)
  const [expanded, toggle] = useSidebarExpanded(wide)
  const [pageSections, setPageSections] = useState(null)
  const [activeBoard, setActiveBoard] = useState(null)
  const board = activeBoard?.href || lastBoard() || (demo ? 'index.html' : null)
  const boardLabel = activeBoard?.label ? `Board · ${activeBoard.label}` : 'Board'
  const signOut = useSignOut()

  const profile = (inRail, named) => (
    <ProfileMenu
      name={me.user.displayName}
      avatarUrl={me.user.avatarUrl}
      detail={`@${me.user.handle}${workspace ? ` · ${ROLE_LABEL[workspace.role]} in ${workspace.name}` : ''}`}
      showName={named}
      side={inRail ? 'right' : undefined}
      triggerClassName={inRail ? (named ? 'w-full justify-start' : 'w-10 min-w-10 px-0') : undefined}
      label="Account menu"
      data-sw-account-menu
      items={[
        ...(demo ? demo.consoleItems(current) : []),
        { id: 'account', label: 'Account and security', icon: UserRound, onSelect: () => navigateSoon('/account') },
        ...(demo ? [demo.resetItem] : []),
        { id: 'sign-out', label: 'Sign out', icon: LogOut, onSelect: signOut, 'data-sw-sign-out': true },
      ]}
      workspaces={{
        list: me.workspaces.map((item) => ({ ...item, roleLabel: ROLE_LABEL[item.role] })),
        current,
        onPick: (id) => navigateSoon(`/w/${id}`),
      }}
      viewAs={demo?.viewAs || null}
    />
  )
  // Desktop: the app rail, the same as on the board (components/app-rail.jsx).
  const railItems = [
    ...(board ? [{ id: 'board', label: boardLabel, icon: LayoutDashboard, href: board }] : []),
    {
      id: 'workspace',
      // (Its name is in the switcher at the top of the page, once.) One label wherever you are: in one
      // workspace it is "Workspace" on every page, Account included; only with several, outside one, "Workspaces".
      label: home ? 'Workspace' : 'Workspaces',
      icon: Building2,
      to: home ? `/w/${home.id}` : '/',
      active: path !== '/account' && path !== '/device',
    },
    { id: 'account', label: 'Account and security', icon: UserRound, to: '/account', active: path === '/account' },
  ]

  return (
    <SectionsContext.Provider value={setPageSections}>
      <ActiveBoardContext.Provider value={setActiveBoard}>
        <div className="flex min-h-dvh">
          {/* The first stop for the keyboard: past the sidebar and the header to the page. */}
          <a
            href="#main"
            onClick={(event) => {
              event.preventDefault()
              const target = document.getElementById('main')
              target?.focus()
            }}
            className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-md focus:bg-surface focus:p-3 focus:text-fg focus:shadow-card focus:outline-2 focus:outline-accent"
            data-sw-skip-link
          >
            Skip to content
          </a>
          {wide ? (
            <AppRail
              expanded={expanded}
              onToggle={toggle}
              homeTo="/"
              homeLabel="Shapewall, your workspaces"
              title="Shapewall"
              link={Link}
              logo={<Logo />}
              items={railItems}
              sections={pageSections?.sections || []}
              sectionsLabel={pageSections?.label}
              profile={(named) => profile(true, named)}
              className="sticky top-0 h-dvh"
            />
          ) : null}
          <div className="flex min-h-dvh min-w-0 flex-1 flex-col">
            {/* A phone on its side (a short window): the bar scrolls away with the page instead of keeping a sixth of the screen. */}
            <header className="sticky top-0 z-40 border-b border-line bg-surface/95 backdrop-blur [@media(max-height:500px)]:static">
              <div className={cn('flex h-14 items-center gap-2 px-3 sm:px-6', column)}>
                {wide ? null : (
                  <>
                    {/* A finger's size (44 px) around the logo, which stays its own size. */}
                    <Link
                      to="/"
                      className="-ml-1 flex min-h-11 min-w-11 shrink-0 items-center justify-center gap-2 rounded-md px-1 outline-none focus-visible:outline-2 focus-visible:outline-accent"
                      aria-label="Shapewall, your workspaces"
                      data-sw-header-home
                    >
                      <Logo />
                      <span className="hidden text-[15px] font-semibold text-fg sm:inline">Shapewall</span>
                    </Link>
                    <span className="hidden text-line sm:inline" aria-hidden="true">
                      /
                    </span>
                  </>
                )}
                {/* Beside the sidebar, the switcher's name lines up with the page heading below. */}
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button
                      variant="ghost"
                      size="touch"
                      className={cn('min-w-0 shrink gap-2 px-2 text-fg lg:h-9', wide && '-ml-2')}
                      data-sw-workspace-switcher
                    >
                      <span className="truncate font-semibold">{workspace ? workspace.name : 'Workspaces'}</span>
                      <ChevronsUpDown size={14} className="shrink-0 text-faint" aria-hidden="true" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="start" className="w-72">
                    <DropdownMenuLabel>Your workspaces</DropdownMenuLabel>
                    {me.workspaces.map((item) => (
                      <DropdownMenuItem key={item.id} onSelect={() => navigateSoon(`/w/${item.id}`)} data-sw-workspace={item.id}>
                        <span className="min-w-0 flex-1 truncate">{item.name}</span>
                        <span className="text-xs text-faint">{ROLE_LABEL[item.role]}</span>
                        {item.id === current ? <Check size={14} className="text-accent" aria-hidden="true" /> : null}
                      </DropdownMenuItem>
                    ))}
                    <DropdownMenuSeparator />
                    <DropdownMenuItem onSelect={() => navigateSoon('/#new')}>
                      <Plus size={14} aria-hidden="true" /> New workspace
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
                <div className="flex-1" />
                <DemoBanner variant="chip" />
                {wide ? null : profile(false, true)}
              </div>
            </header>
            {me.viaRecovery
              ? (() => {
                  const recoveryPasskey = (me.heldPasskeys || []).find((key) => key.source === 'recovery')
                  return (
                    <div className={cn('px-3 pt-4 sm:px-6', column)} data-sw-recovery-banner>
                      <Notice
                        tone="warn"
                        title={
                          recoveryPasskey
                            ? 'You signed in with a recovery code. Your new passkey is added.'
                            : 'You signed in with a recovery code'
                        }
                        action={
                          recoveryPasskey || path === '/account' ? null : (
                            <Button size="touch" variant="secondary" onClick={() => navigate('/account#add-passkey')} className="lg:h-8">
                              Add a passkey
                            </Button>
                          )
                        }
                      >
                        {recoveryPasskey
                          ? `The new passkey is on hold until ${formatDateTime(recoveryPasskey.onHoldUntil)}. Until then, this session can read boards and settings, and cannot make workspace or security changes.`
                          : 'Add a new passkey now. For the next 30 minutes this session can add one, and cannot make workspace or security changes.'}
                      </Notice>
                    </div>
                  )
                })()
              : null}
            {me.securityNotice ? <SecurityNotice notice={me.securityNotice} onSeen={refresh} /> : null}
            {(me.heldPasskeys || [])
              .filter((passkey) => !(me.viaRecovery && passkey.source === 'recovery'))
              .map((passkey) => (
                <HeldPasskeyNotice key={passkey.id} passkey={passkey} onRemoved={refresh} />
              ))}
            {demo?.storageFull ? (
              <div className={cn('px-3 pt-4 sm:px-6', column)} data-sw-demo-storage-full>
                <Notice
                  tone="warn"
                  title="The demo ran out of browser storage"
                  action={
                    <Button size="touch" variant="secondary" onClick={demo.reset} className="lg:h-8">
                      Reset the demo
                    </Button>
                  }
                >
                  New changes last only until you leave this page. Resetting the demo frees the space.
                </Notice>
              </div>
            ) : null}
            <main
              className={cn('w-full flex-1 animate-fade-in px-3 pt-5 pb-10 outline-none sm:px-6 sm:pt-8', column)}
              id="main"
              tabIndex={-1}
            >
              {children}
            </main>
            <ConsoleFooter transport={api} className={column} />
          </div>
        </div>
      </ActiveBoardContext.Provider>
    </SectionsContext.Provider>
  )
}

// The frame for sign-in, sign-up, invites and share links: one centered card.
export function AuthLayout({ children, wide = false }) {
  return (
    <div className="flex min-h-dvh flex-col items-center px-4 pt-10 sm:pt-20">
      <Link
        to="/"
        className="mb-4 flex min-h-11 items-center gap-2 rounded-md outline-none focus-visible:outline-2 focus-visible:outline-accent"
      >
        <Logo className="h-8 w-8" />
        <span className="text-lg font-semibold text-fg">Shapewall</span>
      </Link>
      <main className={wide ? 'w-full max-w-lg flex-1 animate-fade-in' : 'w-full max-w-md flex-1 animate-fade-in'} id="main">
        {children}
      </main>
      <ConsoleFooter transport={api} className="px-0 sm:px-0" />
    </div>
  )
}
