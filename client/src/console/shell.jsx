// The signed-in frame: the app sidebar on a desktop (the workspace switcher
// at its top, the account menu at its bottom), a top bar on a phone (the
// same switcher and menu), and a banner after a recovery-code sign-in.

import { createContext, useContext, useEffect, useRef, useState } from 'react'
import { ConsoleFooter } from './legal-links'
import { Building2, Layers, LayoutDashboard, LogOut, Plus, Settings, UserRound, Users } from 'lucide-react'
import { AppRail, lastBoard, useSidebarExpanded } from '../components/app-rail'
import { cn } from '../lib/utils'
import { useMediaQuery } from '../lib/hooks'
import { DESKTOP_LAYOUT_QUERY } from '../lib/layout'
import { ProfileMenu } from '../components/profile-menu'
import { WorkspaceSwitcher } from '../components/workspace-switcher'
import { DemoBanner } from '../components/demo-banner'
import { useDemo } from '../lib/demo'
import { Button } from '../components/ui'
import { Logo, Notice } from './components'
import { api, wsUrl } from './lib/api'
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
              onClick={() => navigate('/account#account-passkeys')}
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

// One page column for every console page, tables and settings alike, so
// moving between pages never changes the width or where the header's
// controls sit. It starts beside the sidebar; a wide screen leaves the
// room on the right.
export const pageColumn = () => 'mr-auto max-w-[100rem]'

export function AppShell({ children }) {
  const { me, refresh } = useSession()
  const demo = useDemo()
  const path = usePath()
  const current = /^\/w\/(ws_[a-f0-9]{24})/.exec(path)?.[1] || null
  const workspace = me.workspaces.find((item) => item.id === current)

  const wide = useMediaQuery(DESKTOP_LAYOUT_QUERY)
  const column = pageColumn(path)
  const [expanded, toggle] = useSidebarExpanded(wide)
  const [pageSections, setPageSections] = useState(null)
  const [activeBoard, setActiveBoard] = useState(null)
  const board = activeBoard?.href || lastBoard() || (demo ? 'index.html' : null)
  const boardLabel = activeBoard?.label ? `Board · ${activeBoard.label}` : 'Board'
  const signOut = useSignOut()
  // The switcher's project list: the workspace's, loaded each time its menu opens.
  const [switcherData, setSwitcherData] = useState({ id: null, projects: [], loading: false, error: null })
  const switchRequest = useRef(0)
  const loadSwitcher = (id) => {
    const request = ++switchRequest.current
    setSwitcherData((value) => ({ id, projects: value.id === id ? value.projects : [], loading: true, error: null }))
    api.get(wsUrl(id)).then(
      (detail) =>
        request === switchRequest.current && setSwitcherData({ id, projects: detail.projects || [], loading: false, error: null }),
      () =>
        request === switchRequest.current &&
        setSwitcherData((value) => ({
          id,
          projects: value.id === id ? value.projects : [],
          loading: false,
          error: 'Could not load the projects.',
        })),
    )
  }

  // Who you are: your account, appearance, sign out. Where you work is the switcher's.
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
        { id: 'account', label: 'Account and security', icon: UserRound, onSelect: () => navigateSoon('/account') },
        ...(demo ? [demo.resetItem] : []),
        { id: 'sign-out', label: 'Sign out', icon: LogOut, onSelect: signOut, 'data-sw-sign-out': true },
      ]}
      viewAs={demo?.viewAs || null}
      // Update available: a workspace's owners and admins (the server checks again; src/hosted/app-update.js).
      updates={!demo && me.workspaces.some((item) => item.role === 'owner' || item.role === 'admin')}
      updatesTransport={api}
    />
  )
  // Where you are: the workspace (and the project, on a project's page), and
  // its menu: the workspace's projects, its home, people and settings, then
  // your other workspaces and a new one (components/workspace-switcher.jsx).
  const switcherForWs = workspace && switcherData.id === workspace.id ? switcherData : null
  const projects = switcherForWs ? switcherForWs.projects : []
  const switcherMenu = {
    heading: workspace ? { name: workspace.name, detail: `${ROLE_LABEL[workspace.role]} in this workspace` } : null,
    lists: workspace
      ? [
          {
            id: 'projects',
            label: 'Projects',
            items: projects.map((project) => ({
              id: `project-${project.id}`,
              label: project.name,
              icon: Layers,
              onSelect: () => navigateSoon(`/w/${workspace.id}/projects/${project.id}`),
              current: path.startsWith(`/w/${workspace.id}/projects/${project.id}`),
              'data-sw-switcher-project': project.id,
            })),
            loading: Boolean(switcherForWs?.loading),
            error: switcherForWs?.error || null,
          },
        ]
      : [],
    places: [
      ...(workspace
        ? [
            { id: 'workspace-home', label: 'Workspace home', icon: Building2, onSelect: () => navigateSoon(`/w/${workspace.id}`) },
            { id: 'members', label: 'Members', icon: Users, onSelect: () => navigateSoon(`/w/${workspace.id}/members`) },
            {
              id: 'workspace-settings',
              label: 'Workspace settings',
              icon: Settings,
              onSelect: () => navigateSoon(`/w/${workspace.id}/settings`),
            },
          ]
        : []),
      // The demo: back to its board.
      ...(demo ? demo.consoleItems(current) : []),
    ],
    workspaces:
      me.workspaces.length > 1 || !workspace
        ? {
            label: workspace ? 'Switch workspace' : 'Your workspaces',
            items: me.workspaces.map((item) => ({
              id: `workspace-${item.id}`,
              label: item.name,
              hint: ROLE_LABEL[item.role],
              onSelect: () => navigateSoon(`/w/${item.id}`),
              current: item.id === current,
              'data-sw-workspace': item.id,
            })),
          }
        : null,
    footer: [
      ...(path !== '/' ? [{ id: 'all-workspaces', label: 'All workspaces', icon: Building2, onSelect: () => navigateSoon('/') }] : []),
      { id: 'new-workspace', label: 'Create workspace', icon: Plus, onSelect: () => navigateSoon('/#new') },
    ],
  }
  const switcher = (variant) => (
    <WorkspaceSwitcher
      variant={variant}
      workspace={workspace && activeBoard?.label ? workspace.name : null}
      title={workspace ? activeBoard?.label || workspace.name : 'Workspaces'}
      logo={<Logo />}
      menu={switcherMenu}
      onOpenChange={(open) => open && workspace && loadSwitcher(workspace.id)}
    />
  )
  // Desktop: the app rail, the same as on the board (components/app-rail.jsx).
  // The switcher holds the workspace, the profile menu your account: the
  // rail's one row is the way back to the board.
  const railItems = board ? [{ id: 'board', label: boardLabel, icon: LayoutDashboard, href: board }] : []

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
              switcher={(open) => switcher(open ? 'rail' : 'icon')}
              items={railItems}
              sections={pageSections?.sections || []}
              sectionsLabel={pageSections?.label}
              profile={(named) => profile(true, named)}
              className="sticky top-0 h-dvh"
            />
          ) : null}
          <div className="flex min-h-dvh min-w-0 flex-1 flex-col">
            {/* A phone on its side (a short window): the bar scrolls away with the page instead of keeping a sixth of the screen. */}
            {!wide || demo ? (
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
                  {/* A desktop has it at the top of the sidebar. */}
                  {wide ? null : switcher('bar')}
                  <div className="flex-1" />
                  <DemoBanner variant="chip" />
                  {wide ? null : profile(false, true)}
                </div>
              </header>
            ) : null}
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
