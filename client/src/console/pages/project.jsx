// /w/:ws/projects/:pid (admins): a project's boards (and removing one),
// share links and API tokens, and deleting it.

import { lazy, Suspense, useEffect, useState } from 'react'
import { useMediaQuery } from '../../lib/hooks'
import { DEMO } from '../../lib/demo'
import { DESKTOP_LAYOUT_QUERY } from '../../lib/layout'
import {
  ArrowUpRight,
  Bell,
  Bot,
  Check,
  Download,
  Pencil,
  ChevronLeft,
  ChevronRight,
  ChevronsUpDown,
  FolderKanban,
  Globe,
  KeyRound,
  LayoutDashboard,
  Link2,
  Plus,
  Settings,
  Trash2,
  Upload,
} from 'lucide-react'
const ExportBundleDialog = lazy(() => import('../../components/ExportBundleDialog'))
const ImportBundleDialog = lazy(() => import('../../components/ImportBundleDialog'))
import {
  Badge,
  Button,
  Dialog,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
  EmptyState,
  Input,
  Spinner,
} from '../../components/ui'
import { fade, m } from '../../lib/animate'
import {
  Card,
  CardHeader,
  ConfirmDialog,
  CopyField,
  DangerButton,
  DangerCard,
  Field,
  FormError,
  IconTabBar,
  LoadError,
  Loading,
  Notice,
  PageHeader,
  SectionMenu,
  Switch,
  Time,
} from '../components'
import { api, serverOrigin, wsUrl } from '../lib/api'
import { formatDate } from '../lib/format'
import { Link, currentHash, leaveTo, navigate, navigateSoon, useSearch, withParam } from '../lib/router'
import { ActiveBoard } from '../shell'
import { useAction, useLoad, useToast } from '../state'
import { CreateShare, ShareList } from './shares'
import { CreateToken, TokenList } from './tokens'
import { useWorkspace } from './workspace'
import { AgentPolicySection } from './agent'
import { ProjectAgentsPage } from './agents'
import { ProjectNotificationsCard } from './notifications'
import { GettingStarted } from './getting-started'

// P-21: each tab names itself in the window title.
const TAB_TITLE = {
  boards: 'Boards & sharing',
  agents: 'Agents',
  tokens: 'API tokens',
  notifications: 'Notifications',
  settings: 'Settings',
}

const PROJECT_TABS = [
  { id: 'boards', label: 'Boards & sharing', icon: LayoutDashboard },
  { id: 'agents', label: 'Agents', icon: Bot },
  { id: 'tokens', label: 'API tokens', icon: KeyRound },
  { id: 'notifications', label: 'Notifications', icon: Bell },
  { id: 'settings', label: 'Settings', icon: Settings },
]

export function ProjectPage({ projectId, defaultTab = 'boards', initialAgentId = null }) {
  const { workspaceId, data, role, isAdmin, isOwner, reload } = useWorkspace()
  const memberAgentsOn = data.workspace.settings?.memberAgents !== false
  const canManageOwnAgents = !isAdmin && role === 'member' && memberAgentsOn
  const visibleTabs = isAdmin
    ? PROJECT_TABS
    : canManageOwnAgents
      ? [
          { id: 'boards', label: 'Boards', icon: LayoutDashboard },
          { id: 'agents', label: 'My agents', icon: Bot },
        ]
      : []
  const search = useSearch()
  const searchParams = new URLSearchParams(search)
  const rawTab = searchParams.get('tab')
  const selectedAgentId = searchParams.get('agent') || initialAgentId || null
  const fallbackTab =
    isAdmin && currentHash() === '#agent-policy' ? 'agents' : visibleTabs.some((t) => t.id === defaultTab) ? defaultTab : 'boards'
  const activeTab = visibleTabs.some((t) => t.id === rawTab) ? rawTab : fallbackTab
  // P-09: each tab (and each agent's Manage page) is its own history entry, so Back goes where you were.
  const tabPath = (id) => `/w/${workspaceId}/projects/${projectId}${id === 'boards' ? '' : `?tab=${encodeURIComponent(id)}`}`
  // P-22: one address for a project's agents. The older /w/:ws/agents/:pid[/:agent] (the board's links
  // before 1.3.5) lands here, on ?tab=agents&agent=, without a history entry of its own.
  const legacyAgents = defaultTab === 'agents'
  useEffect(() => {
    if (!legacyAgents) return
    const params = new URLSearchParams(search)
    params.set('tab', 'agents')
    if (initialAgentId && !params.get('agent')) params.set('agent', initialAgentId)
    navigate(`/w/${workspaceId}/projects/${projectId}?${params.toString()}${currentHash()}`, { replace: true })
  }, [legacyAgents, workspaceId, projectId, initialAgentId]) // eslint-disable-line react-hooks/exhaustive-deps
  const publicAction = useAction()
  const [importBundleOpen, setImportBundleOpen] = useState(false)
  const [exportBundleIds, setExportBundleIds] = useState(null)
  const wide = useMediaQuery(DESKTOP_LAYOUT_QUERY)
  const project = data.projects.find((item) => item.id === projectId)
  const shares = useLoad(isAdmin && project ? wsUrl(workspaceId, `/projects/${projectId}/shares`) : null)
  const tokens = useLoad(isAdmin && project ? wsUrl(workspaceId, `/projects/${projectId}/tokens`) : null)
  const agents = useLoad((isAdmin || canManageOwnAgents) && project ? wsUrl(workspaceId, `/projects/${projectId}/agents`) : null)
  const [sharing, setSharing] = useState(false)
  const [tokenOpen, setTokenOpen] = useState(false)
  const [tokenDefaultScopes, setTokenDefaultScopes] = useState(undefined)
  const [deleting, setDeleting] = useState(false)
  const [makingPublic, setMakingPublic] = useState(false)
  const [makingPrivate, setMakingPrivate] = useState(false)
  // P-15: the name being typed in the Rename dialog (null: closed).
  const [renaming, setRenaming] = useState(null)
  const renameAction = useAction()
  const reloadAgentsAndTokens = () => {
    agents.reload()
    if (isAdmin) tokens.reload()
  }
  const openNewToken = (scopes = undefined) => {
    setTokenDefaultScopes(scopes)
    setTokenOpen(true)
  }
  // The board (its id) the "Remove board" dialog is asking about.
  const [removingBoard, setRemovingBoard] = useState(null)
  const removeBoard = useAction()
  const remove = useAction()
  const toast = useToast()
  // P-21: "Agents · Site · Dan's workspace · Shapewall", "Manage Harry · Site · ...".
  const selectedAgentName =
    activeTab === 'agents' && selectedAgentId ? agents.data?.agents?.find((item) => item.id === selectedAgentId)?.name || 'agent' : null
  const tabTitle = selectedAgentName
    ? `Manage ${selectedAgentName}`
    : activeTab === 'agents' && !isAdmin
      ? 'My agents'
      : TAB_TITLE[activeTab] || null
  const workspaceName = data.workspace.name
  const projectName = project?.name || 'Project'
  useEffect(() => {
    document.title = [tabTitle, projectName, workspaceName, 'Shapewall'].filter(Boolean).join(' · ')
  }, [tabTitle, projectName, workspaceName])

  if (!project) {
    return (
      <Card className="p-8 text-center">
        <h1 className="text-lg font-semibold text-fg">Project not found</h1>
        <Link
          to={`/w/${workspaceId}`}
          className="mt-3 inline-flex min-h-11 items-center text-sm font-medium text-accent underline-offset-2 hover:underline"
        >
          Back to projects
        </Link>
      </Card>
    )
  }
  const shareOn = data.workspace.settings.shareLinks
  // The same people who may delete the project (the server checks again).
  const canRemoveBoards = isAdmin
  const setPublic = (next) =>
    publicAction.run(async () => {
      await api.put(wsUrl(workspaceId, `/projects/${projectId}/public`), { public: next })
      await reload()
      setMakingPublic(false)
      setMakingPrivate(false)
      toast(next ? 'This project is public' : 'This project is private again. The public URL stopped working.')
    })
  const renamedTo = (renaming || '').replace(/\s+/g, ' ').trim()
  const renameProblem = renamedTo ? (renamedTo.length > 80 ? 'At most 80 characters.' : null) : 'Give it a name.'
  const saveRename = () =>
    renameAction.run(async () => {
      await api.patch(wsUrl(workspaceId, `/projects/${projectId}`), { name: renamedTo })
      await reload()
      setRenaming(null)
      toast(`Renamed the project to ${renamedTo}`)
    })
  const activeAgentCount = agents.data && !agents.error ? agents.data.agents.filter((item) => item.state !== 'revoked').length : 0
  const activeTokenCount = tokens.data && !tokens.error ? tokens.data.tokens.filter((item) => item.status === 'active').length : 0
  const projectTabs = visibleTabs.map((tab) => {
    if (tab.id === 'boards' && project.boards.length) return { ...tab, count: project.boards.length }
    if (tab.id === 'agents' && activeAgentCount) return { ...tab, count: activeAgentCount }
    if (tab.id === 'tokens' && activeTokenCount) return { ...tab, count: activeTokenCount }
    return tab
  })
  const switchProject = (nextId) => {
    const suffix = activeTab === 'boards' ? '' : `?tab=${encodeURIComponent(activeTab)}`
    navigateSoon(`/w/${workspaceId}/projects/${nextId}${suffix}`)
  }
  // The project switcher: in the breadcrumb on a desktop, the page title on a phone.
  const switcher = (className, iconSize) => (
    <DropdownMenu>
      <DropdownMenuTrigger className={className} aria-label={`${project.name}, switch project`} data-sw-project-switcher>
        <span className="truncate">{project.name}</span>
        <ChevronsUpDown size={iconSize} aria-hidden="true" className="shrink-0 text-muted" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-56">
        <DropdownMenuLabel>Switch project</DropdownMenuLabel>
        {data.projects.map((item) => (
          <DropdownMenuItem key={item.id} onSelect={() => switchProject(item.id)} data-sw-project-switch-item={item.id}>
            <span className="min-w-0 flex-1 truncate">{item.name}</span>
            {item.id === project.id ? <Check size={14} aria-hidden="true" className="shrink-0 text-accent" /> : null}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
  const detailRow = 'grid min-w-0 gap-1.5 px-4 py-3 sm:grid-cols-[10rem_minmax(0,1fr)] sm:items-center sm:gap-x-3 sm:px-5'
  return (
    <>
      <ActiveBoard href={project.boardUrl} label={project.name} />
      <nav aria-label="Breadcrumb" className="mb-1 flex min-w-0 items-center gap-1.5 text-sm text-muted lg:mb-3">
        <Link
          to={`/w/${workspaceId}`}
          className={
            wide
              ? 'inline-flex min-h-11 min-w-0 items-center gap-1.5 rounded-md outline-none hover:text-fg focus-visible:outline-2 focus-visible:outline-accent lg:min-h-7'
              : // A phone shows no trail after it, so it reads as the way back.
                '-ml-1.5 inline-flex min-h-11 min-w-0 items-center gap-0.5 rounded-md pr-2 font-medium text-fg outline-none hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-accent'
          }
          data-sw-project-back={wide ? undefined : 'true'}
        >
          {wide ? null : <ChevronLeft size={18} aria-hidden="true" />}
          {wide ? 'Projects' : 'All projects'}
        </Link>
        {wide ? (
          <>
            <ChevronRight size={14} aria-hidden="true" className="text-faint" />
            {data.projects.length > 1 ? (
              switcher(
                'inline-flex h-7 min-w-0 max-w-full items-center gap-1 rounded-md px-1.5 font-medium text-fg outline-none hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-accent',
                13,
              )
            ) : (
              <span className="truncate font-medium text-fg">{project.name}</span>
            )}
          </>
        ) : null}
      </nav>
      <PageHeader
        title={
          !wide && data.projects.length > 1
            ? switcher(
                'inline-flex min-h-11 max-w-full min-w-0 items-center gap-1.5 rounded-md text-left outline-none focus-visible:outline-2 focus-visible:outline-accent',
                18,
              )
            : project.name
        }
        compact={!wide}
        badge={
          wide ? (
            <Badge tone="accent">
              <FolderKanban size={11} aria-hidden="true" /> Project
            </Badge>
          ) : null
        }
        description={`${project.boards.length} ${project.boards.length === 1 ? 'board' : 'boards'}${
          // On a phone the date waits in Settings: the line stays one line.
          wide ? ` · Created ${formatDate(project.createdAt)}` : ''
        }`}
        actions={
          <Button asChild size="touch" variant="secondary" className="lg:h-9">
            <a href={project.boardUrl}>
              Open board <ArrowUpRight size={15} aria-hidden="true" />
            </a>
          </Button>
        }
      />
      {projectTabs.length > 1 &&
        (wide ? (
          <IconTabBar
            tabs={projectTabs}
            active={activeTab}
            label="Project sections"
            onSelect={(id) => navigate(tabPath(id))}
            testAttr="data-sw-project-tab"
          />
        ) : (
          <SectionMenu
            items={projectTabs}
            active={activeTab}
            label="Project section"
            onPick={(item) => navigate(tabPath(item.id))}
            itemAttr="data-sw-project-tab"
            current="page"
            className="mb-4"
            data-sw-project-section
          />
        ))}
      <m.div key={`${activeTab}:${selectedAgentId || ''}`} {...fade} className="grid gap-5">
        {activeTab === 'boards' ? (
          <>
            {isAdmin && !project.boards.length ? (
              <GettingStarted
                connected={!agents.error && agents.data?.agents?.some((item) => item.link?.connected)}
                workspaceId={workspaceId}
                data={data}
                project={project}
                tokens={tokens.data?.tokens || null}
                onNewToken={() => openNewToken(['push', 'read'])}
              />
            ) : null}
            <Card>
              <CardHeader
                icon={LayoutDashboard}
                title="Boards"
                description="Usually one board per app: a visual wall of its screens. Add another board only if you want to split surfaces (like web app vs. marketing site)."
                actions={
                  !DEMO ? (
                    <div className="flex flex-wrap items-center gap-2">
                      {role !== 'viewer' && project.boards.length ? (
                        <Button
                          size="touch"
                          variant="secondary"
                          onClick={() => setExportBundleIds(project.boards.map((b) => b.id))}
                          className="lg:h-9"
                          data-sw-project-export-bundle
                        >
                          <Download size={15} aria-hidden="true" /> Export
                        </Button>
                      ) : null}
                      {isAdmin ? (
                        <Button
                          size="touch"
                          variant="secondary"
                          onClick={() => setImportBundleOpen(true)}
                          className="lg:h-9"
                          data-sw-project-import-bundle
                        >
                          <Upload size={15} aria-hidden="true" /> Import board
                        </Button>
                      ) : null}
                    </div>
                  ) : null
                }
              />
              {project.boards.length ? (
                <ul className="divide-y divide-line">
                  {project.boards.map((board) => (
                    <li key={board.id} className="flex items-center gap-3 px-4 py-3 text-sm sm:px-5" data-sw-project-board={board.id}>
                      {/* The id and its pushes wrap together; Open stays at the right. */}
                      <span className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-3 gap-y-0.5">
                        <code className="font-mono text-[13px] break-all text-fg">{board.id}</code>
                        <span className="text-xs text-muted">
                          {board.pushes} {board.pushes === 1 ? 'push' : 'pushes'} · last push <Time value={board.pushedAt} />
                        </span>
                      </span>
                      {!DEMO && role !== 'viewer' ? (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => setExportBundleIds([board.id])}
                          data-sw-export-board-row={board.id}
                        >
                          <Download size={14} aria-hidden="true" /> Export
                        </Button>
                      ) : null}
                      <a
                        href={withParam(project.boardUrl, 'board', board.id)}
                        className="inline-flex h-11 shrink-0 items-center gap-1 text-sm font-medium text-accent underline-offset-2 hover:underline lg:h-auto"
                      >
                        Open <ArrowUpRight size={14} aria-hidden="true" />
                      </a>
                    </li>
                  ))}
                </ul>
              ) : (
                <EmptyState icon={LayoutDashboard} title="Nothing pushed yet">
                  {isAdmin
                    ? `Make a token with the push scope in API tokens, then run shapewall push --remote ${serverOrigin()}`
                    : 'An admin pushes captures to this project to create its board.'}
                </EmptyState>
              )}
              {canRemoveBoards && project.boards.length ? (
                <p className="border-t border-line px-4 py-3 text-xs text-muted sm:px-5" data-sw-remove-board-hint>
                  Remove a board in{' '}
                  <Link
                    to={`/w/${workspaceId}/projects/${projectId}?tab=settings`}
                    className="font-medium text-accent underline-offset-2 hover:underline"
                  >
                    Settings
                  </Link>
                  .
                </p>
              ) : null}
            </Card>

            {isAdmin ? (
              <Card data-sw-project-shares>
                <CardHeader
                  icon={Link2}
                  title="Share links"
                  description="For people outside the workspace: this project only, until the link expires or you revoke it."
                  actions={
                    shareOn ? (
                      <Button size="touch" variant="default" onClick={() => setSharing(true)} className="lg:h-9" data-sw-new-share>
                        <Plus size={16} aria-hidden="true" /> New share link
                      </Button>
                    ) : null
                  }
                />
                {!shareOn ? (
                  <div className="p-4 sm:p-5">
                    <Notice tone="info" data-sw-project-shares-off>
                      Share links are off in this workspace. Turn them on in{' '}
                      <Link to={`/w/${workspaceId}/settings`} className="font-medium text-accent underline-offset-2 hover:underline">
                        Workspace settings
                      </Link>
                      , then share this project with people outside the workspace.
                    </Notice>
                  </div>
                ) : null}
                {shares.loading ? <Loading /> : null}
                {shares.error ? (
                  <div className="p-4">
                    <LoadError error={shares.error} onRetry={shares.reload} />
                  </div>
                ) : null}
                {shares.data && (shareOn || shares.data.shares.length) ? (
                  <ShareList shares={shares.data.shares} onChanged={shares.reload} projectId={projectId} />
                ) : null}
              </Card>
            ) : null}

            {isAdmin && data.features?.publicProjects ? (
              <Card data-sw-project-public>
                <CardHeader
                  icon={Globe}
                  title="Public"
                  info="Public URLs are read-only and never expire while public. Turning public off invalidates the URL immediately; turning it back on generates a new one."
                  description="Anyone with the URL can view this project's boards and comments. They cannot comment or change anything."
                  actions={
                    (isOwner && data.workspace.settings.publicProjects) || project.public ? (
                      <Switch
                        checked={Boolean(project.public)}
                        label="Public"
                        disabled={publicAction.busy || (!project.public && !isOwner)}
                        onChange={(next) => {
                          publicAction.setError(null)
                          if (next) setMakingPublic(true)
                          else setMakingPrivate(true)
                        }}
                      />
                    ) : null
                  }
                />
                <div className="space-y-3 px-4 py-4 text-sm text-muted sm:px-5">
                  {project.public ? (
                    <>
                      <CopyField value={`${window.location.origin}${project.public.url}`} testId="public" />
                      <p>
                        Public since <Time value={project.public.since} />. Making it private stops this URL at once; making it public again
                        gives a new one.
                      </p>
                    </>
                  ) : !data.workspace.settings.publicProjects ? (
                    <Notice tone="info" data-sw-project-public-off>
                      Public projects are off in this workspace. {isOwner ? 'Turn them on in' : 'Only an owner can turn them on, in'}{' '}
                      <Link to={`/w/${workspaceId}/settings`} className="font-medium text-accent underline-offset-2 hover:underline">
                        Workspace settings
                      </Link>
                      .
                    </Notice>
                  ) : isOwner ? (
                    <p>Private.</p>
                  ) : (
                    <p>Private. Only an owner can make a project public.</p>
                  )}
                  {makingPublic || makingPrivate ? null : <FormError error={publicAction.error} />}
                </div>
              </Card>
            ) : null}
          </>
        ) : null}

        {(isAdmin || canManageOwnAgents) && activeTab === 'agents' ? (
          <>
            <ProjectAgentsPage key={projectId} projectId={projectId} agentId={selectedAgentId} embedded onChanged={reloadAgentsAndTokens} />
            {isAdmin && !selectedAgentId ? (
              <AgentPolicySection workspaceId={workspaceId} projectId={projectId} boards={project.boards} />
            ) : null}
          </>
        ) : null}

        {isAdmin && activeTab === 'tokens' ? (
          <Card>
            <CardHeader
              icon={KeyRound}
              title="API tokens"
              description="Credentials for CI, pushes from the command line, and scripts in this project. A connected agent's token is managed with the agent, in the Agents tab."
              actions={
                <Button size="touch" variant="default" onClick={() => openNewToken()} className="lg:h-9" data-sw-project-new-token>
                  <Plus size={16} aria-hidden="true" /> New token
                </Button>
              }
            />
            {tokens.loading ? <Loading /> : null}
            {tokens.error ? (
              <div className="p-4">
                <LoadError error={tokens.error} onRetry={tokens.reload} />
              </div>
            ) : null}
            {tokens.data && !tokens.error ? (
              tokens.data.tokens.length ? (
                <TokenList tokens={tokens.data.tokens} onChanged={reloadAgentsAndTokens} />
              ) : (
                <EmptyState icon={KeyRound} title="No tokens yet" />
              )
            ) : null}
          </Card>
        ) : null}

        {isAdmin && activeTab === 'notifications' ? (
          <ProjectNotificationsCard workspaceId={workspaceId} projectId={projectId} boards={project.boards} />
        ) : null}

        {isAdmin && activeTab === 'settings' ? (
          <>
            <Card data-sw-project-details>
              <CardHeader
                icon={FolderKanban}
                title="Project details"
                description="Identifiers used by the CLI, CI scripts, and remote API."
              />
              <dl className="divide-y divide-line text-sm">
                <div className={detailRow}>
                  <dt className="text-muted">Project name</dt>
                  <dd className="flex flex-wrap items-center gap-2">
                    <span className="min-w-0 break-words font-medium text-fg" data-sw-project-name>
                      {project.name}
                    </span>
                    <Button
                      size="touch"
                      className="lg:h-8"
                      onClick={() => {
                        renameAction.setError(null)
                        setRenaming(project.name)
                      }}
                      data-sw-rename-project
                    >
                      <Pencil size={13} aria-hidden="true" /> Rename
                    </Button>
                  </dd>
                </div>
                {project.slug ? (
                  <div className={detailRow}>
                    <dt className="text-muted">Slug</dt>
                    <dd>
                      <code className="break-all font-mono text-[13px] text-fg">{project.slug}</code>
                    </dd>
                  </div>
                ) : null}
                <div className={detailRow}>
                  <dt className="text-muted">Project ID</dt>
                  <dd className="min-w-0">
                    <CopyField value={project.id} testId="project-id" className="w-fit max-w-full" quiet />
                  </dd>
                </div>
                <div className={detailRow}>
                  <dt className="text-muted">Created</dt>
                  <dd className="text-fg">{formatDate(project.createdAt)}</dd>
                </div>
              </dl>
            </Card>
            <DangerCard>
              <CardHeader icon={Trash2} title="Permanent actions" />
              <ul className="divide-y divide-line text-sm">
                {canRemoveBoards
                  ? project.boards.map((board) => (
                      <li
                        key={board.id}
                        className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-4 sm:px-5"
                        data-sw-remove-boards
                      >
                        <div className="min-w-0 flex-[1_1_15rem]">
                          <p className="font-semibold text-fg">
                            Board <code className="break-all font-mono">{board.id}</code>
                          </p>
                          <p className="mt-1 text-muted">Removes this board’s captures, page history and comments.</p>
                        </div>
                        <DangerButton
                          onClick={() => {
                            removeBoard.setError(null)
                            setRemovingBoard(board.id)
                          }}
                          aria-label={`Remove board ${board.id}`}
                          data-sw-remove-board={board.id}
                        >
                          Remove board
                        </DangerButton>
                      </li>
                    ))
                  : null}
                <li className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-4 sm:px-5">
                  <div className="min-w-0 flex-[1_1_15rem]">
                    <p className="break-words font-semibold text-fg">Project {project.name}</p>
                    <p className="mt-1 text-muted">Deletes this project and all its boards, captures, comments, tokens and share links.</p>
                  </div>
                  <DangerButton
                    onClick={() => {
                      remove.setError(null)
                      setDeleting(true)
                    }}
                    aria-label={`Delete project ${project.name}`}
                    data-sw-delete-project
                  >
                    Delete project
                  </DangerButton>
                </li>
              </ul>
            </DangerCard>
          </>
        ) : null}
      </m.div>
      {isAdmin ? (
        <>
          <CreateShare open={sharing} onClose={() => setSharing(false)} project={project} onCreated={shares.reload} />
          <CreateToken
            open={tokenOpen}
            onClose={() => setTokenOpen(false)}
            projects={data.projects}
            projectId={projectId}
            defaultScopes={tokenDefaultScopes}
            onCreated={reloadAgentsAndTokens}
          />
          <ConfirmDialog
            open={deleting}
            onClose={() => setDeleting(false)}
            title={`Delete ${project.name}?`}
            confirmLabel="Delete project"
            tone="danger"
            confirmText={project.name}
            busy={remove.busy}
            error={remove.error}
            onConfirm={() =>
              remove.run(async () => {
                await api.delete(wsUrl(workspaceId, `/projects/${projectId}`))
                toast(`Deleted ${project.name}`)
                leaveTo(`/w/${workspaceId}`)
              })
            }
          >
            <p>This deletes every board, capture, comment, token and share link of the project. It cannot be undone.</p>
          </ConfirmDialog>
          {/* useAction asks for the passkey first when the server says this workspace wants one, then removes; any other
              refusal shows in the dialog. */}
          <ConfirmDialog
            open={Boolean(removingBoard)}
            onClose={() => setRemovingBoard(null)}
            title={`Remove the board ${removingBoard || ''}?`}
            confirmLabel="Remove board"
            tone="danger"
            confirmText={removingBoard || ''}
            busy={removeBoard.busy}
            error={removeBoard.error}
            onConfirm={() =>
              removeBoard.run(async () => {
                await api.delete(wsUrl(workspaceId, `/projects/${projectId}/boards/${removingBoard}`))
                await reload()
                toast(`Removed the board ${removingBoard}`)
                setRemovingBoard(null)
              })
            }
          >
            <p data-sw-remove-board-note>
              This deletes the captures, the page history and every comment of <code className="font-mono text-fg">{removingBoard}</code> on
              this server. It cannot be undone. Pushing a board with the same id later brings its captures back, but not the comments.
            </p>
            <p className="mt-2">The project, its other boards, its tokens and its share links stay.</p>
          </ConfirmDialog>
          <Dialog
            open={renaming !== null}
            onClose={() => (renameAction.busy ? null : setRenaming(null))}
            title="Rename project"
            description="Its id, its board's address and its tokens stay the same."
            wrapDescription
            size="md"
            footer={
              <>
                <Button size="touch" className="lg:h-9" onClick={() => setRenaming(null)} disabled={renameAction.busy}>
                  Cancel
                </Button>
                <Button
                  size="touch"
                  variant="default"
                  className="lg:h-9"
                  onClick={saveRename}
                  disabled={renameAction.busy || Boolean(renameProblem) || renamedTo === project.name}
                  data-sw-rename-project-save
                >
                  {renameAction.busy ? <Spinner /> : null} Save
                </Button>
              </>
            }
          >
            <form
              className="space-y-3 p-5"
              onSubmit={(event) => {
                event.preventDefault()
                if (!renameAction.busy && !renameProblem && renamedTo !== project.name) saveRename()
              }}
            >
              <Field label="Project name" error={renaming !== null && renameProblem ? renameProblem : null}>
                {(field) => (
                  <Input
                    {...field}
                    size="touch"
                    className="lg:h-9"
                    value={renaming || ''}
                    maxLength={80}
                    autoComplete="off"
                    onChange={(event) => setRenaming(event.target.value)}
                    data-sw-rename-project-input
                  />
                )}
              </Field>
              <FormError error={renameAction.error} />
            </form>
          </Dialog>
          <ConfirmDialog
            open={makingPublic}
            onClose={() => setMakingPublic(false)}
            title={`Make ${project.name} public?`}
            confirmLabel="Make public"
            busy={publicAction.busy}
            error={publicAction.error}
            onConfirm={() => setPublic(true)}
          >
            <p data-sw-make-public-note>
              Anyone with the public URL will be able to view every board, every comment, and commenters’ display names in{' '}
              <strong className="font-medium text-fg">{project.name}</strong> without signing in.
            </p>
            <p className="mt-2">
              Visitors are read-only and cannot post or edit anything. You can turn this off at any time to invalidate the URL immediately.
            </p>
          </ConfirmDialog>
          <ConfirmDialog
            open={makingPrivate}
            onClose={() => setMakingPrivate(false)}
            title={`Make ${project.name} private?`}
            confirmLabel="Make private"
            tone="danger"
            busy={publicAction.busy}
            error={publicAction.error}
            onConfirm={() => setPublic(false)}
          >
            <p>
              The public URL stops working at once, for everyone you sent it to. Making the project public again gives it a new URL: the old
              one never comes back.
            </p>
          </ConfirmDialog>
          {importBundleOpen ? (
            <Suspense fallback={null}>
              <ImportBundleDialog
                open={importBundleOpen}
                onClose={() => setImportBundleOpen(false)}
                importUrl={`/api/workspaces/${encodeURIComponent(workspaceId)}/projects/${encodeURIComponent(project.id)}/import-bundle`}
                existingBoards={project.boards}
                touch={!wide}
                onImported={async (res) => {
                  await reload()
                  const count = res?.boards?.length || 1
                  toast(`Imported ${count} ${count === 1 ? 'board' : 'boards'}`)
                }}
              />
            </Suspense>
          ) : null}
        </>
      ) : null}
      {exportBundleIds ? (
        <Suspense fallback={null}>
          <ExportBundleDialog
            open={Boolean(exportBundleIds)}
            onClose={() => setExportBundleIds(null)}
            title={exportBundleIds.length === 1 ? `${project.name} · ${exportBundleIds[0]}` : project.name}
            infoUrl={`/api/workspaces/${encodeURIComponent(workspaceId)}/projects/${encodeURIComponent(project.id)}/bundle/info`}
            downloadUrl={`/api/workspaces/${encodeURIComponent(workspaceId)}/projects/${encodeURIComponent(project.id)}/bundle`}
            boards={project.boards.map((b) => ({ id: b.id, title: b.id }))}
            initialSelectedIds={exportBundleIds}
            touch={!wide}
            onExported={(name) => toast(`Exported ${name}`)}
          />
        </Suspense>
      ) : null}
    </>
  )
}
