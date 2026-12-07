// /w/:ws/projects/:pid (admins): a project's boards (and removing one),
// share links and API tokens, and deleting it.

import { useState } from 'react'
import {
  ArrowUpRight,
  Bell,
  Bot,
  Check,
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
} from 'lucide-react'
import {
  Badge,
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
  EmptyState,
  Tooltip,
} from '../../components/ui'
import { fade, m } from '../../lib/animate'
import {
  Card,
  CardHeader,
  ConfirmDialog,
  CopyField,
  DangerButton,
  DangerCard,
  FormError,
  IconTabBar,
  LoadError,
  Loading,
  Notice,
  PageHeader,
  Switch,
  Time,
} from '../components'
import { api, serverOrigin, wsUrl } from '../lib/api'
import { formatDate } from '../lib/format'
import { Link, currentHash, leaveTo, navigateSoon, setSearch, useSearch, withParam } from '../lib/router'
import { ActiveBoard } from '../shell'
import { useAction, useLoad, useToast } from '../state'
import { CreateShare, ShareList, SharesOff } from './shares'
import { CreateToken, TokenList } from './tokens'
import { useWorkspace } from './workspace'
import { AgentPolicySection } from './agent'
import { ProjectAgentsPage } from './agents'
import { ProjectNotificationsCard } from './notifications'
import { GettingStarted } from './getting-started'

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
  const selectTab = (id) => {
    if (defaultTab !== 'boards' || initialAgentId) {
      navigateSoon(`/w/${workspaceId}/projects/${projectId}${id === 'boards' ? '' : `?tab=${encodeURIComponent(id)}`}`)
      return
    }
    const params = new URLSearchParams(search)
    params.delete('agent')
    if (id === 'boards') params.delete('tab')
    else params.set('tab', id)
    setSearch(params.toString())
  }
  const publicAction = useAction()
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

  if (!project) {
    return (
      <Card className="p-8 text-center">
        <h1 className="text-lg font-semibold text-fg">Project not found</h1>
        <Link to={`/w/${workspaceId}`} className="mt-3 inline-block text-sm font-medium text-accent underline-offset-2 hover:underline">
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
  return (
    <>
      <ActiveBoard href={project.boardUrl} label={project.name} />
      <nav aria-label="Breadcrumb" className="mb-3 flex items-center gap-1.5 text-sm text-muted">
        <Link
          to={`/w/${workspaceId}`}
          className="inline-flex h-11 items-center rounded-md outline-none hover:text-fg focus-visible:outline-2 focus-visible:outline-accent lg:h-7"
        >
          Projects
        </Link>
        <ChevronRight size={14} aria-hidden="true" className="text-faint" />
        {data.projects.length > 1 ? (
          <DropdownMenu>
            <DropdownMenuTrigger
              className="inline-flex h-11 min-w-0 max-w-full items-center gap-1 rounded-md px-1.5 font-medium text-fg outline-none hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-accent lg:h-7"
              data-sw-project-switcher
            >
              <span className="truncate">{project.name}</span>
              <ChevronsUpDown size={13} aria-hidden="true" className="shrink-0 text-muted" />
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
        ) : (
          <span className="truncate font-medium text-fg">{project.name}</span>
        )}
      </nav>
      <PageHeader
        title={project.name}
        badge={
          <Badge tone="accent">
            <FolderKanban size={11} aria-hidden="true" /> Project
          </Badge>
        }
        description={`Project scope · ${project.boards.length} ${project.boards.length === 1 ? 'board' : 'boards'} · Created ${formatDate(project.createdAt)}`}
        actions={
          <Button asChild size="touch" variant="default" className="lg:h-9">
            <a href={project.boardUrl}>
              Open board <ArrowUpRight size={15} aria-hidden="true" />
            </a>
          </Button>
        }
      />
      {projectTabs.length > 1 ? (
        <IconTabBar tabs={projectTabs} active={activeTab} label="Project sections" onSelect={selectTab} testAttr="data-sw-project-tab" />
      ) : null}
      <m.div key={`${activeTab}:${selectedAgentId || ''}`} {...fade} className="grid gap-5">
        {activeTab === 'boards' ? (
          <>
            {isAdmin && !project.boards.length ? (
              <GettingStarted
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
              />
              {project.boards.length ? (
                <ul className="divide-y divide-line">
                  {project.boards.map((board) => (
                    <li
                      key={board.id}
                      className="flex flex-wrap items-center gap-3 px-4 py-3 text-sm sm:px-5"
                      data-sw-project-board={board.id}
                    >
                      <code className="font-mono text-[13px] text-fg">{board.id}</code>
                      <span className="text-xs text-muted">
                        {board.pushes} {board.pushes === 1 ? 'push' : 'pushes'} · last <Time value={board.pushedAt} />
                      </span>
                      <span className="flex-1" />
                      <a
                        href={withParam(project.boardUrl, 'board', board.id)}
                        className="inline-flex h-11 items-center gap-1 text-sm font-medium text-accent underline-offset-2 hover:underline lg:h-auto"
                      >
                        Open <ArrowUpRight size={14} aria-hidden="true" />
                      </a>
                      {canRemoveBoards ? (
                        <Tooltip content="Deletes this board's captures, history and comments on this server.">
                          <Button
                            size="touch"
                            variant="danger"
                            className="lg:h-8"
                            onClick={() => {
                              removeBoard.setError(null)
                              setRemovingBoard(board.id)
                            }}
                            aria-label={`Remove board ${board.id}`}
                            data-sw-remove-board={board.id}
                          >
                            <Trash2 size={15} aria-hidden="true" /> Remove board
                          </Button>
                        </Tooltip>
                      ) : null}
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
                    <SharesOff isAdmin={isAdmin} />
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
                    <Notice tone="info">
                      Public projects are off in this workspace. An owner can turn them on in{' '}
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
              description="Credentials for CI, CLI pushes (shapewall push), and custom scripts in this project. Connected coding agents live in the Agents tab."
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
                <div className="grid gap-1 px-4 py-3 sm:grid-cols-[10rem_1fr] sm:items-center sm:px-5">
                  <dt className="text-muted">Project name</dt>
                  <dd className="font-medium text-fg">{project.name}</dd>
                </div>
                {project.slug ? (
                  <div className="grid gap-1 px-4 py-3 sm:grid-cols-[10rem_1fr] sm:items-center sm:px-5">
                    <dt className="text-muted">Slug</dt>
                    <dd>
                      <code className="font-mono text-[13px] text-fg">{project.slug}</code>
                    </dd>
                  </div>
                ) : null}
                <div className="grid gap-1.5 px-4 py-3 sm:grid-cols-[10rem_1fr] sm:items-center sm:px-5">
                  <dt className="text-muted">Project ID</dt>
                  <dd className="min-w-0">
                    <CopyField value={project.id} testId="project-id" />
                  </dd>
                </div>
                <div className="grid gap-1 px-4 py-3 sm:grid-cols-[10rem_1fr] sm:items-center sm:px-5">
                  <dt className="text-muted">Created</dt>
                  <dd className="text-fg">{formatDate(project.createdAt)}</dd>
                </div>
              </dl>
            </Card>
            <DangerCard>
              <CardHeader
                icon={Trash2}
                title="Delete project"
                description="Its boards, captures, comments, tokens and share links go with it."
                actions={
                  <DangerButton
                    onClick={() => {
                      remove.setError(null)
                      setDeleting(true)
                    }}
                    data-sw-delete-project
                  >
                    Delete project
                  </DangerButton>
                }
              />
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
        </>
      ) : null}
    </>
  )
}
