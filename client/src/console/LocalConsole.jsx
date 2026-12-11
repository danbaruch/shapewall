import { Suspense, useEffect, useRef } from 'react'
import {
  ArrowUpRight,
  BarChart3,
  Bot,
  Building2,
  FolderKanban,
  LayoutDashboard,
  LogOut,
  MessageSquareText,
  Settings,
  UserRound,
} from 'lucide-react'
import { AppRail, useSidebarExpanded } from '../components/app-rail'
import { WorkspaceSwitcher } from '../components/workspace-switcher'
import { api } from '../lib/api'
import { setAgentEventsOwner, useAgentsChanged } from '../lib/agentEvents'
import { setSettingsCommand } from '../settings/SettingsHint'
import { leavePage, useMediaQuery, useParams, useResource } from '../lib/hooks'
import { DESKTOP_LAYOUT_QUERY } from '../lib/layout'
import { cn } from '../lib/utils'
import { Badge, Button, EmptyState, Spinner, TooltipProvider } from '../components/ui'
import { ProfileMenu } from '../components/profile-menu'
import { ConsoleFooter } from './legal-links'
import { PairingScreen } from '../pairing/Pairing'
import { GeneralSettings } from '../settings/LocalSettings'
import { Card, HubHeaderContext, LoadError, Loading, Logo, PageHeader } from './components'
import { AgentFeedbackView } from './pages/agent-feedback'
import { AGENTS_DESCRIPTION, AgentsPage } from './pages/local-agents'
import { PanelBoundary, lazyPanel } from '../components/chunk-boundary'

// The Usage view brings the charts with it: loaded when it opens.
const LocalUsage = lazyPanel(() => import('./usage/LocalUsage.jsx'))

const SECTIONS = [
  ['projects', 'Boards', LayoutDashboard],
  ['agents', 'Agents', Bot],
  ['usage', 'Usage', BarChart3],
  ['settings', 'Settings', Settings],
]
const VALID_SECTIONS = ['projects', 'agents', 'usage', 'feedback', 'settings']

// Local installations use their own board APIs and capabilities. They do not
// sign in to the hosted console or manufacture hosted workspaces/accounts.
export default function LocalConsole({ account = null, onSignOut = null }) {
  const info = useResource('/api/info')
  // The Agents page reads the agent from info: follow changes made elsewhere.
  useAgentsChanged(info.refetch, Boolean(info.data?.agent))
  // The owner-only events stream opens once the server says this page is the owner's.
  const eventsOwner = info.data?.agent?.ownerWrites === true
  useEffect(() => setAgentEventsOwner(eventsOwner), [eventsOwner])
  // A locked tab's settings hint names the exact command for this board.
  const settingsCommand = info.data?.agent?.settingsCommand || null
  useEffect(() => setSettingsCommand(settingsCommand), [settingsCommand])
  const list = useResource('/api/boards')
  const [params, updateParams] = useParams()
  // The Agents card used to head Settings: an old `?section=settings#agents` link opens Agents.
  const asked = params.get('section') === 'settings' && window.location.hash === '#agents' ? 'agents' : params.get('section')
  const section = VALID_SECTIONS.includes(asked) ? asked : 'projects'
  const navActive = section === 'feedback' ? 'agents' : section
  const wide = useMediaQuery(DESKTOP_LAYOUT_QUERY)
  const [expanded, toggle] = useSidebarExpanded(wide)
  const updates = useRef(null)
  const boards = Array.isArray(list.data?.boards) ? list.data.boards : []
  const name = info.data?.title || 'Shapewall'
  const navigate = (value) => updateParams({ section: value === 'projects' ? null : value })
  const retry = () => {
    void info.refetch()
    void list.refetch()
  }
  useEffect(() => {
    const title = section === 'feedback' ? 'Agent ratings' : SECTIONS.find(([id]) => id === section)?.[1] || 'Boards'
    document.title = `${title} · Shapewall`
  }, [section])
  // Phones: the section pills scroll sideways; keep the current one in view.
  useEffect(() => {
    document.querySelector('[data-sw-local-nav-pills] [aria-current="page"]')?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
  }, [section])
  // Rewrite that old link to the Agents page's own address, so Settings opens Settings again.
  useEffect(() => {
    if (asked === 'agents' && params.get('section') === 'settings') {
      window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search)
      updateParams({ section: 'agents' })
    }
  }, [asked, params, updateParams])

  if (info.error?.code === 'pairing_required' || list.error?.code === 'pairing_required') return <PairingScreen />

  const error = info.error || list.error
  const showFeedback = Boolean(info.data?.agent?.ownerWrites) || section === 'feedback'
  const profile = (inRail, named) => (
    <ProfileMenu
      name={account?.user?.displayName || info.data?.user?.name || info.data?.localUser?.name || null}
      avatarUrl={account?.user?.avatarUrl || info.data?.user?.avatarUrl}
      detail={account?.user ? `@${account.user.handle}` : 'Local installation'}
      updates
      side={inRail ? 'right' : undefined}
      showName={named}
      triggerClassName={inRail ? (named ? 'w-full justify-start' : 'w-10 min-w-10 px-0') : undefined}
      items={[
        { id: 'account', label: 'Account and security', icon: UserRound, onSelect: () => leavePage('/account') },
        ...(onSignOut ? [{ id: 'sign-out', label: 'Sign out', icon: LogOut, onSelect: onSignOut }] : []),
      ]}
    />
  )
  // Desktop: the app rail, the same as on the board (components/app-rail.jsx).
  // The switcher at its top holds this installation (its boards, home and
  // settings), the profile menu your account: the one row is the board.
  const railItems = [{ id: 'board', label: 'Board', icon: LayoutDashboard, href: '/' }]
  const switcher = (variant) => (
    <WorkspaceSwitcher
      variant={variant}
      workspace="Local"
      title={name}
      logo={<Logo />}
      menu={{
        heading: { name: 'This computer', detail: 'Local installation' },
        lists: [
          {
            id: 'boards',
            label: 'Boards',
            items: boards.map((board) => ({
              id: `board-${board.id}`,
              label: board.title,
              icon: LayoutDashboard,
              href: `/?board=${encodeURIComponent(board.id)}`,
              'data-sw-switcher-board': board.id,
            })),
          },
        ],
        places: [
          {
            id: 'workspace-home',
            label: 'Workspace home',
            icon: Building2,
            onSelect: () => navigate('projects'),
            current: section === 'projects',
          },
          {
            id: 'workspace-settings',
            label: 'Workspace settings',
            icon: Settings,
            onSelect: () => navigate('settings'),
            current: section === 'settings',
          },
        ],
      }}
    />
  )
  const go = (id) => (event) => {
    if (event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
      event.preventDefault()
      navigate(id)
    }
  }
  // Agent ratings: where the board has chat, for the owner (the server checks too).
  // Usage, like the ratings, is the owner's: who used which agent on this computer.
  const showUsage = Boolean(info.data?.agent?.ownerWrites) || section === 'usage'
  const sections = SECTIONS.filter(([id]) => id !== 'usage' || showUsage)
  const railSections = sections.map(([id, label, Icon]) => ({
    id: `local-${id}`,
    label,
    icon: Icon,
    href: id === 'projects' ? '/console' : `/console?section=${id}`,
    onClick: go(id),
    active: navActive === id,
    'data-sw-nav': id,
  }))
  const agentHubHeader =
    showFeedback && (section === 'agents' || section === 'feedback')
      ? {
          title: 'Agents',
          active: section,
          tabs: [
            { id: 'agents', label: 'Connected agents', icon: Bot },
            { id: 'feedback', label: 'Agent ratings', icon: MessageSquareText },
          ],
          onSelect: navigate,
        }
      : null
  return (
    <TooltipProvider>
      <div className="flex min-h-dvh">
        {wide ? (
          <AppRail
            expanded={expanded}
            onToggle={toggle}
            home="/console"
            homeLabel="Shapewall console"
            title={name}
            switcher={(open) => switcher(open ? 'rail' : 'icon')}
            logo={<Logo />}
            items={railItems}
            sections={railSections}
            sectionsLabel="Local installation"
            profile={(named) => profile(true, named)}
            className="sticky top-0 h-dvh"
          />
        ) : null}
        <div className="flex min-h-dvh min-w-0 flex-1 flex-col" data-sw-local-console>
          <a
            href="#main"
            className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-md focus:bg-surface focus:p-3 focus:text-fg"
          >
            Skip to content
          </a>
          <header className="sticky top-0 z-40 border-b border-line bg-surface/95 backdrop-blur [@media(max-height:500px)]:static">
            <div className="mx-auto flex h-14 max-w-6xl items-center gap-2 px-3 sm:px-6">
              {wide ? null : (
                <>
                  <a
                    href="/console"
                    className="flex shrink-0 items-center gap-2 rounded-md px-1 py-1 outline-none focus-visible:outline-2 focus-visible:outline-accent"
                    aria-label="Shapewall console"
                  >
                    <Logo />
                    <span className="hidden text-[15px] font-semibold text-fg sm:inline">Shapewall</span>
                  </a>
                  <span className="hidden text-line sm:inline" aria-hidden="true">
                    /
                  </span>
                </>
              )}
              {/* A desktop has the switcher at the top of the sidebar. */}
              {wide ? (
                <span className="min-w-0 flex-1" />
              ) : (
                <div className="flex min-w-0 flex-1" data-sw-local-console-title>
                  {switcher('bar')}
                </div>
              )}
              <Badge className="hidden sm:inline-flex">Local</Badge>
              {wide ? null : profile(false, false)}
            </div>
          </header>
          <main id="main" className="mx-auto w-full max-w-6xl flex-1 px-3 pt-5 pb-10 sm:px-6 sm:pt-8">
            <div className="mb-4 flex min-w-0 items-center gap-2 lg:hidden">
              <h1 className="truncate text-lg font-semibold text-fg">{name}</h1>
              <Badge>Local</Badge>
            </div>
            <div>
              {/* On a desktop the app sidebar lists the sections. */}
              {wide ? null : (
                <nav aria-label="Console" className="mb-5">
                  <div className="hidden px-2 pb-3 lg:block">
                    <p className="truncate text-sm font-semibold text-fg">{name}</p>
                    <Badge className="mt-1">Local installation</Badge>
                  </div>
                  <ul className="sw-scroll-x -mx-3 flex gap-1 overflow-x-auto px-3 sm:-mx-6 sm:px-6" data-sw-local-nav-pills>
                    {sections.map(([id, label, Icon]) => (
                      <li key={id}>
                        <Button
                          asChild
                          size="touch"
                          variant="ghost"
                          className={cn(
                            'gap-2.5 rounded-full border px-3.5 text-sm lg:h-9 lg:w-full lg:justify-start lg:rounded-md lg:border-transparent lg:px-2.5',
                            navActive === id
                              ? 'border-accent/40 bg-accent/10 text-fg'
                              : 'border-line bg-surface text-muted lg:bg-transparent',
                          )}
                        >
                          <a
                            href={id === 'projects' ? '/console' : `/console?section=${id}`}
                            onClick={(event) => {
                              if (event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
                                event.preventDefault()
                                navigate(id)
                              }
                            }}
                            aria-current={navActive === id ? 'page' : undefined}
                            data-sw-nav={id}
                          >
                            <Icon size={16} aria-hidden="true" className={navActive === id ? 'text-accent' : ''} />
                            {label}
                          </a>
                        </Button>
                      </li>
                    ))}
                  </ul>
                </nav>
              )}
              <HubHeaderContext.Provider value={agentHubHeader}>
                <div className="min-w-0">
                  {info.loading || list.loading ? (
                    <Card>
                      <Loading label="Loading your installation" />
                    </Card>
                  ) : error ? (
                    <Card className="p-4">
                      <LoadError error={error} onRetry={retry} />
                    </Card>
                  ) : section === 'feedback' ? (
                    <AgentFeedbackView baseUrl="/api/agent/ratings" get={api.get} touch={!wide} />
                  ) : section === 'usage' ? (
                    <PanelBoundary retry={LocalUsage}>
                      <Suspense fallback={<Loading label="Loading usage" rows={4} />}>
                        <LocalUsage />
                      </Suspense>
                    </PanelBoundary>
                  ) : section === 'agents' ? (
                    <>
                      <PageHeader title="Agents" description={AGENTS_DESCRIPTION} />
                      <AgentsPage info={info.data} touch={!wide} onChanged={info.refetch} />
                    </>
                  ) : section === 'settings' ? (
                    <>
                      <PageHeader title="Settings" description="Preferences for this browser, and this installation." />
                      <Card className="p-5" data-sw-local-console-settings>
                        <GeneralSettings
                          info={info.data}
                          boardCount={boards.length}
                          touch={!wide}
                          onOpenUpdates={() => updates.current?.open()}
                        />
                      </Card>
                    </>
                  ) : (
                    <>
                      <PageHeader
                        title="Boards"
                        description="Each board is a visual wall of one app's screens and comments."
                        badge={
                          <Badge>
                            {boards.length} {boards.length === 1 ? 'board' : 'boards'}
                          </Badge>
                        }
                      />
                      {boards.length ? (
                        <div className="grid gap-3 md:grid-cols-2" data-sw-local-projects>
                          {boards.map((board) => (
                            <Card key={board.id} className="flex min-w-0 flex-col p-4" data-sw-local-project={board.id}>
                              <div className="flex items-start gap-3">
                                <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-accent/10 text-accent">
                                  <FolderKanban size={18} aria-hidden="true" />
                                </span>
                                <div className="min-w-0 flex-1">
                                  <h2 className="truncate font-semibold text-fg">{board.title}</h2>
                                  <p className="mt-0.5 text-xs text-muted">
                                    1 board · {board.pageCount} {board.pageCount === 1 ? 'page' : 'pages'}
                                  </p>
                                </div>
                              </div>
                              <div className="mt-4">
                                <Button asChild size="touch" variant="default" className="lg:h-9">
                                  <a href={`/?board=${encodeURIComponent(board.id)}`} data-sw-local-open-board={board.id}>
                                    Open board
                                    <ArrowUpRight size={15} aria-hidden="true" />
                                  </a>
                                </Button>
                              </div>
                            </Card>
                          ))}
                        </div>
                      ) : (
                        <Card>
                          <EmptyState icon={LayoutDashboard} title="No boards yet">
                            Add pages to this installation's configuration, then capture them to see every screen on the wall.
                          </EmptyState>
                        </Card>
                      )}
                    </>
                  )}
                </div>
              </HubHeaderContext.Provider>
            </div>
          </main>
          <ConsoleFooter legal={false} updatesRef={updates} transport={api} />
        </div>
      </div>
    </TooltipProvider>
  )
}
