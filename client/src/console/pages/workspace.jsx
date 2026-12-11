// /w/:ws/...: a workspace with its sections, organized into 2 honest rail groups
// (Projects vs. Workspace-wide) with hub tabs for People (Members / Invites /
// Access) and Usage & activity (Usage / Activity / Agent ratings). Per-project
// settings (Boards & sharing, Agents, API tokens, Notifications, Settings) live
// inside each Project. Every legacy deep URL (/agents, /tokens, /feedback) stays valid.

import { Suspense, createContext, useContext, useEffect } from 'react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '../../components/ui'
import {
  Activity,
  BarChart3,
  Bell,
  Bot,
  Check,
  ChevronDown,
  FolderKanban,
  KeyRound,
  Layers,
  Lock,
  MailPlus,
  MessageSquareText,
  ScrollText,
  Settings,
  ShieldCheck,
  Users,
} from 'lucide-react'
import { fade, m } from '../../lib/animate'
import { Card, HubHeaderContext, LoadError, Loading, WorkspaceBadge } from '../components'
import { api, wsUrl } from '../lib/api'
import { ROLE_LABEL, roleAtLeast } from '../lib/format'
import { Link, navigate } from '../lib/router'
import { leavePage, useMediaQuery } from '../../lib/hooks'
import { DESKTOP_LAYOUT_QUERY } from '../../lib/layout'
import { SidebarSections } from '../shell'
import { useLoad } from '../state'
import { ProjectsSection } from './projects'
import { ProjectPage } from './project'
import { MembersSection } from './members'
import { InvitesSection } from './invites'
import { AccessSection } from './access'
import { TokensSection } from './tokens'
import { AuditSection } from './audit'
import { SettingsSection } from './settings'
import { AgentFeedbackView } from './agent-feedback'
import { AgentsOverview } from './agents'
import { WorkspaceNotificationsPage } from './notifications'
import { PanelBoundary, lazyPanel } from '../../components/chunk-boundary'

// Usage and Activity bring the charts and the data grid with them: loaded
// only when one of the two pages opens, so no other page pays for them.
const UsageArea = lazyPanel(() => import('../usage/index.jsx'))

const WorkspaceContext = createContext(null)
export const useWorkspace = () => useContext(WorkspaceContext)

// Every valid workspace route section -> { label, least, navId } so deep links
// (/invites, /access, /feedback, /activity, /notifications) highlight their
// parent rail item and keep role checks exact.
const ALL_ROUTES = {
  projects: { title: 'Projects', least: 'viewer', navId: 'projects' },
  members: { title: 'Members', least: 'viewer', navId: 'members' },
  invites: { title: 'Invites', least: 'admin', navId: 'members' },
  access: { title: 'Access', least: 'admin', navId: 'members' },
  // Every project's agents and API tokens in one list (each project also has its own tabs for them).
  agents: { title: 'Agents', least: 'admin', navId: 'all-agents' },
  feedback: { title: 'Agent ratings', least: 'admin', navId: 'usage' },
  tokens: { title: 'API tokens', least: 'admin', navId: 'all-tokens' },
  notifications: { title: 'Notifications', least: 'admin', navId: 'notifications' },
  usage: { title: 'Usage', least: 'member', navId: 'usage' },
  activity: { title: 'Activity', least: 'viewer', navId: 'usage' },
  // The complete record sits beside Activity (the readable feed of the same events), not in a menu item of its own.
  audit: { title: 'Audit log', least: 'admin', navId: 'usage' },
  settings: { title: 'Settings', least: 'viewer', navId: 'settings' },
}

// The route a section is in this workspace for this person, or null when it is not shown here at all
// (an unknown section, or Agent ratings with the feature off). Members see Agents as "My agents" when the
// workspace lets members connect their own.
function routeFor(data, id) {
  if (!Object.hasOwn(ALL_ROUTES, id)) return null
  if (id === 'feedback' && !data.features?.agentFeedback) return null
  const base = ALL_ROUTES[id]
  if (id === 'agents' && data.role === 'member' && data.workspace.settings?.memberAgents !== false)
    return { ...base, title: 'My agents', least: 'member' }
  return base
}

export function WorkspacePage({ workspaceId, section, projectId, subjectId = null, agentId = null }) {
  const detail = useLoad(wsUrl(workspaceId))
  // A desktop has the app sidebar, which lists the sections (shell.jsx).
  const wide = useMediaQuery(DESKTOP_LAYOUT_QUERY)
  const loaded = detail.data
  const projectName = projectId ? loaded?.projects.find((item) => item.id === projectId)?.name || 'Project' : null
  // The section this URL names, if this workspace shows it to this person at all (null: unknown, or a
  // feature that is off here): the page and its tab title are then the projects page's, at its own URL.
  const shown = loaded ? routeFor(loaded, section) : null
  const unknown = Boolean(loaded) && !projectId && !shown
  const pageName = projectId ? (section === 'agents' ? `Agents of ${projectName}` : projectName) : shown?.title || 'Projects'
  const workspaceName = loaded?.workspace.name
  useEffect(() => {
    // A project page names itself per tab and per agent (project.jsx), after this runs.
    if (workspaceName && !projectId) document.title = [pageName, workspaceName, 'Shapewall'].join(' · ')
  }, [pageName, workspaceName, projectId])
  useEffect(() => {
    if (unknown && section !== 'projects') navigate(`/w/${workspaceId}`, { replace: true })
  }, [unknown, section, workspaceId])
  if (detail.loading && !detail.data) return <Loading />
  if (!detail.data) {
    return detail.error?.status === 404 ? (
      <Card className="p-8 text-center">
        <h1 className="text-lg font-semibold text-fg">Workspace not found</h1>
        <p className="mt-1 text-sm text-muted">It does not exist, or you are not in it.</p>
        <Link
          to="/"
          className="mt-2 inline-flex min-h-11 items-center text-sm font-medium text-accent underline-offset-2 hover:underline lg:mt-4 lg:min-h-0"
        >
          Back to your workspaces
        </Link>
      </Card>
    ) : (
      <LoadError error={detail.error} onRetry={detail.reload} />
    )
  }

  const data = detail.data
  const role = data.role
  const isAdmin = roleAtLeast(role, 'admin')
  const isMember = roleAtLeast(role, 'member')
  const value = {
    workspaceId,
    data,
    reload: detail.reload,
    role,
    isAdmin,
    isOwner: role === 'owner',
  }
  const hasFeedback = Boolean(data.features?.agentFeedback)
  const routeRule = (id) => routeFor(data, id)
  const agentsRule = routeRule('agents')

  // Clean 2-group left-rail navigation: PROJECTS (All projects + direct project links)
  // vs. WORKSPACE (global across all projects). Phone pills stay compact (All projects + workspace).
  const sidebarProjects = (() => {
    const list = data.projects.slice(0, 6)
    if (projectId && !list.some((p) => p.id === projectId)) {
      const currentProj = data.projects.find((p) => p.id === projectId)
      if (currentProj) list.push(currentProj)
    }
    return list
  })()

  // Workspace-wide: what is about the whole workspace, and the lists across its projects (Agents, API
  // tokens), which each project also shows for itself.
  const workspaceItems = [
    { id: 'members', label: 'People', icon: Users, group: 'Workspace-wide', to: `/w/${workspaceId}/members`, show: true },
    {
      id: 'notifications',
      label: 'Notifications',
      icon: Bell,
      group: 'Workspace-wide',
      to: `/w/${workspaceId}/notifications`,
      show: isAdmin,
    },
    {
      id: isMember ? 'usage' : 'activity',
      label: isMember ? 'Usage & activity' : 'Activity',
      icon: isMember ? BarChart3 : Activity,
      group: 'Workspace-wide',
      to: isMember ? `/w/${workspaceId}/usage` : `/w/${workspaceId}/activity`,
      show: true,
    },
    {
      id: 'all-agents',
      label: agentsRule.title,
      icon: Bot,
      group: 'Workspace-wide',
      to: `/w/${workspaceId}/agents`,
      show: roleAtLeast(role, agentsRule.least),
    },
    { id: 'all-tokens', label: 'API tokens', icon: KeyRound, group: 'Workspace-wide', to: `/w/${workspaceId}/tokens`, show: isAdmin },
    { id: 'settings', label: 'Settings', icon: Settings, group: 'Workspace-wide', to: `/w/${workspaceId}/settings`, show: true },
  ].filter((item) => item.show)

  const navItems = [
    { id: 'projects', label: 'Projects', icon: FolderKanban, group: 'Projects', to: `/w/${workspaceId}` },
    ...workspaceItems,
  ]

  const requested = routeRule(section)
  const needs = requested && !roleAtLeast(role, requested.least) ? requested : null
  const current = needs ? section : requested ? section : 'projects'
  // Any project route (including legacy /w/:ws/agents/:pid) highlights that project in Projects.
  const projectAgents = Boolean(projectId) && section === 'agents'
  const currentNavId = current === 'activity' && !isMember ? 'activity' : ALL_ROUTES[current]?.navId || 'projects'
  const active = projectId ? 'projects' : currentNavId

  const sidebarSections = [
    {
      id: 'ws-projects',
      label: 'All projects',
      icon: FolderKanban,
      group: 'Projects',
      to: `/w/${workspaceId}`,
      active: !projectId && active === 'projects',
      'data-sw-nav': 'projects',
    },
    ...sidebarProjects.map((proj) => ({
      id: `ws-project-${proj.id}`,
      label: proj.name,
      icon: Layers,
      group: 'Projects',
      to: `/w/${workspaceId}/projects/${proj.id}`,
      active: projectId === proj.id,
      'data-sw-nav-project': proj.id,
    })),
    ...workspaceItems.map((item) => ({
      id: `ws-${item.id}`,
      label: item.label,
      icon: item.icon,
      group: item.group,
      to: item.to,
      active: active === item.id,
      'data-sw-nav': item.id,
    })),
  ]

  // Hub sub-tabs (shown directly under the hub PageHeader when 2+ tabs are visible).
  let hubHeader = null
  if (!needs && !projectId && !subjectId) {
    if (['members', 'invites', 'access'].includes(current) && isAdmin) {
      hubHeader = {
        title: 'People',
        badge: <WorkspaceBadge />,
        active: current,
        tabs: [
          { id: 'members', label: 'Members', icon: Users, count: data.members.length, to: `/w/${workspaceId}/members` },
          { id: 'invites', label: 'Invites', icon: MailPlus, to: `/w/${workspaceId}/invites` },
          { id: 'access', label: 'Access', icon: ShieldCheck, to: `/w/${workspaceId}/access` },
        ],
      }
    } else if (['usage', 'activity', 'feedback', 'audit'].includes(current) && isMember) {
      hubHeader = {
        title: 'Usage & activity',
        badge: <WorkspaceBadge />,
        active: current,
        tabs: [
          { id: 'usage', label: 'Usage', icon: BarChart3, to: `/w/${workspaceId}/usage` },
          { id: 'activity', label: 'Activity', icon: Activity, to: `/w/${workspaceId}/activity` },
          ...(isAdmin && hasFeedback
            ? [{ id: 'feedback', label: 'Agent ratings', icon: MessageSquareText, to: `/w/${workspaceId}/feedback` }]
            : []),
          ...(isAdmin ? [{ id: 'audit', label: 'Audit log', icon: ScrollText, to: `/w/${workspaceId}/audit` }] : []),
        ],
      }
    }
  }

  let body
  if (needs) body = <NeedsRole section={needs.title} least={needs.least} role={role} workspaceId={workspaceId} />
  else if (projectAgents) body = <ProjectPage projectId={projectId} defaultTab="agents" initialAgentId={agentId} />
  else if (projectId) body = <ProjectPage projectId={projectId} />
  else if (current === 'members') body = <MembersSection />
  else if (current === 'invites') body = <InvitesSection />
  else if (current === 'access') body = <AccessSection />
  else if (current === 'tokens') body = <TokensSection />
  else if (current === 'notifications') body = <WorkspaceNotificationsPage workspaceId={workspaceId} projects={data.projects} />
  else if (current === 'audit') body = <AuditSection />
  else if (current === 'agents') body = <AgentsOverview />
  else if (current === 'usage' || current === 'activity')
    body = (
      <PanelBoundary retry={UsageArea}>
        <Suspense fallback={<Loading label="Loading the page" rows={4} />}>
          <UsageArea section={current} subjectId={subjectId} />
        </Suspense>
      </PanelBoundary>
    )
  else if (current === 'settings') body = <SettingsSection />
  else if (current === 'feedback') body = <AgentFeedbackView baseUrl={wsUrl(workspaceId, '/agent-feedback')} get={api.get} />
  else body = <ProjectsSection />

  return (
    <WorkspaceContext.Provider value={value}>
      {/* The workspace's name is in the switcher at the top of the page (shell.jsx); each section brings its own h1. */}
      <SidebarSections sections={sidebarSections} />
      <div>
        {wide || projectId ? null : (
          <nav aria-label="Workspace" className="mb-4">
            <SectionMenu items={navItems} active={active} />
          </nav>
        )}
        <HubHeaderContext.Provider value={hubHeader}>
          <m.div key={`${current}:${projectId || ''}:${subjectId || ''}`} {...fade} className="min-w-0">
            {body}
          </m.div>
        </HubHeaderContext.Provider>
      </div>
    </WorkspaceContext.Provider>
  )
}

// Below the desktop sidebar's width only: one button that names the page you
// are on and opens every section of the workspace (the sidebar's list), the
// same look as a project's section picker. A sideways row of pills showed
// three of nine and hid the rest.
function SectionMenu({ items, active }) {
  const current = items.find((item) => item.id === active) || items[0]
  const Icon = current.icon
  const groups = [...new Set(items.map((item) => item.group))]
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        className="flex h-11 w-full items-center gap-2 rounded-md border border-accent/40 bg-accent/5 px-3 text-left text-sm font-medium text-fg outline-none focus-visible:outline-2 focus-visible:outline-accent"
        aria-label={`${current.label}, workspace sections`}
        data-sw-section-menu
      >
        <Icon size={16} aria-hidden="true" className="shrink-0 text-accent" />
        <span className="min-w-0 flex-1 truncate">{current.label}</span>
        <ChevronDown size={16} aria-hidden="true" className="shrink-0 text-muted" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-(--radix-dropdown-menu-trigger-width)">
        {groups.map((group, index) => (
          <div key={group}>
            {index ? <DropdownMenuSeparator /> : null}
            <DropdownMenuLabel>{group}</DropdownMenuLabel>
            {items
              .filter((item) => item.group === group)
              .map((item) => {
                const ItemIcon = item.icon
                const here = item.id === active
                return (
                  // The menu's Back entry (Back closes it on a phone) would undo a plain navigation, so an
                  // item goes once that Back has landed (leavePage). A phone menu, so no link to open in a tab.
                  <DropdownMenuItem
                    key={item.id}
                    className="min-h-11"
                    onSelect={() => leavePage(() => navigate(item.to))}
                    aria-current={here ? 'page' : undefined}
                    data-sw-nav={item.id}
                  >
                    <ItemIcon size={16} aria-hidden="true" className={here ? 'text-accent' : ''} />
                    <span className="min-w-0 flex-1 truncate">{item.label}</span>
                    {here ? <Check size={14} aria-hidden="true" className="shrink-0 text-accent" /> : null}
                  </DropdownMenuItem>
                )
              })}
          </div>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function NeedsRole({ section, least, role, workspaceId }) {
  return (
    <Card className="p-8 text-center" data-sw-needs-role={least}>
      <span className="inline-flex h-11 w-11 items-center justify-center rounded-xl bg-surface-2 text-muted">
        <Lock size={20} aria-hidden="true" />
      </span>
      <h1 className="mt-4 text-lg font-semibold text-fg">This page needs the {ROLE_LABEL[least].toLowerCase()} role</h1>
      <p className="mt-1 text-sm text-muted">
        {section} is for {least === 'member' ? 'members, admins and owners' : 'admins and owners'}. You are a{' '}
        {ROLE_LABEL[role].toLowerCase()} here; ask an admin if you need it.
      </p>
      <Link
        to={`/w/${workspaceId}`}
        className="mt-2 inline-flex min-h-11 items-center text-sm font-medium text-accent underline-offset-2 hover:underline lg:mt-4 lg:min-h-0"
      >
        Back to the projects
      </Link>
    </Card>
  )
}
