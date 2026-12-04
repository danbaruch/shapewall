// /w/:ws/...: a workspace with its sections, organized into 4 rail groups
// (Workspace, Automation, Insights & security, General) with hub tabs for
// People (Members / Invites / Access), Agents (Agents / Ratings), and
// Usage & activity (Usage / Activity). Every legacy deep URL stays valid.

import { Suspense, createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'
import { Activity, BarChart3, Bell, Bot, FolderKanban, KeyRound, Lock, ScrollText, Settings, Users } from 'lucide-react'
import { cn } from '../../lib/utils'
import { Card, LoadError, Loading } from '../components'
import { api, wsUrl } from '../lib/api'
import { ROLE_LABEL, roleAtLeast } from '../lib/format'
import { Link } from '../lib/router'
import { useMediaQuery } from '../../lib/hooks'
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
import { AgentsSection } from './local-agents'
import { AgentsOverview, ProjectAgentsPage } from './agents'
import { WorkspaceNotificationsPage } from './notifications'
import { DEMO } from '../../lib/demo'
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
  agents: { title: 'Agents', least: DEMO ? 'viewer' : 'admin', navId: 'agents' },
  feedback: { title: 'Agent ratings', least: 'admin', navId: 'agents' },
  tokens: { title: 'API tokens', least: 'admin', navId: 'tokens' },
  notifications: { title: 'Notifications', least: 'admin', navId: 'notifications' },
  usage: { title: 'Usage', least: 'member', navId: 'usage' },
  activity: { title: 'Activity', least: 'viewer', navId: 'usage' },
  audit: { title: 'Audit log', least: 'admin', navId: 'audit' },
  settings: { title: 'Settings', least: 'viewer', navId: 'settings' },
}

export function WorkspacePage({ workspaceId, section, projectId, subjectId = null, agentId = null }) {
  const detail = useLoad(wsUrl(workspaceId))
  // A desktop has the app sidebar, which lists the sections (shell.jsx).
  const wide = useMediaQuery(DESKTOP_LAYOUT_QUERY)
  const loaded = detail.data
  const projectName = projectId ? loaded?.projects.find((item) => item.id === projectId)?.name || 'Project' : null
  const pageName = projectId
    ? section === 'agents' && !DEMO
      ? `Agents of ${projectName}`
      : projectName
    : ALL_ROUTES[section]?.title || 'Projects'
  const workspaceName = loaded?.workspace.name
  useEffect(() => {
    if (workspaceName) document.title = [pageName, workspaceName, 'Shapewall'].join(' · ')
  }, [pageName, workspaceName])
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
  const memberAgentsOn = data.workspace.settings?.memberAgents !== false
  const hasFeedback = Boolean(data.features?.agentFeedback)

  // Effective minimum role per route (members see Agents when memberAgents is on).
  const routeRule = (id) => {
    if (id === 'feedback' && !hasFeedback) return null
    const base = ALL_ROUTES[id]
    if (!base) return null
    if (id === 'agents' && !DEMO && role === 'member' && memberAgentsOn) {
      return { ...base, title: 'My agents', least: 'member' }
    }
    return base
  }

  // Grouped left-rail navigation (8 top-level items for admins, fewer for members/viewers).
  const navItems = [
    { id: 'projects', label: 'Projects', icon: FolderKanban, group: 'Workspace', to: `/w/${workspaceId}`, show: true },
    { id: 'members', label: 'People', icon: Users, group: 'Workspace', to: `/w/${workspaceId}/members`, show: true },
    {
      id: 'agents',
      label: !DEMO && role === 'member' && memberAgentsOn ? 'My agents' : 'Agents',
      icon: Bot,
      group: 'Automation',
      to: `/w/${workspaceId}/agents`,
      show: DEMO || isAdmin || (role === 'member' && memberAgentsOn),
    },
    { id: 'tokens', label: 'API tokens', icon: KeyRound, group: 'Automation', to: `/w/${workspaceId}/tokens`, show: isAdmin },
    {
      id: 'notifications',
      label: 'Notifications',
      icon: Bell,
      group: 'Automation',
      to: `/w/${workspaceId}/notifications`,
      show: isAdmin,
    },
    {
      id: 'usage',
      label: isMember ? 'Usage & activity' : 'Activity',
      icon: isMember ? BarChart3 : Activity,
      group: 'Insights & security',
      to: isMember ? `/w/${workspaceId}/usage` : `/w/${workspaceId}/activity`,
      show: true,
    },
    { id: 'audit', label: 'Audit log', icon: ScrollText, group: 'Insights & security', to: `/w/${workspaceId}/audit`, show: isAdmin },
    { id: 'settings', label: 'Settings', icon: Settings, group: 'General', to: `/w/${workspaceId}/settings`, show: true },
  ].filter((item) => item.show)

  const requested = routeRule(section)
  const needs = requested && !roleAtLeast(role, requested.least) ? requested : null
  const current = needs ? section : requested ? section : 'projects'
  // A project's Agents page (/w/:ws/agents/:pid) belongs to Agents.
  const projectAgents = Boolean(projectId) && section === 'agents' && !DEMO
  const active = projectAgents ? 'agents' : projectId ? 'projects' : ALL_ROUTES[current]?.navId || 'projects'

  // Hub sub-tabs (shown only when a hub has 2+ tabs visible to the current role).
  let tabs = null
  if (!needs && !projectId) {
    if (['members', 'invites', 'access'].includes(current) && isAdmin) {
      tabs = [
        { id: 'members', label: 'Members', to: `/w/${workspaceId}/members` },
        { id: 'invites', label: 'Invites', to: `/w/${workspaceId}/invites` },
        { id: 'access', label: 'Access', to: `/w/${workspaceId}/access` },
      ]
    } else if (['agents', 'feedback'].includes(current) && isAdmin && hasFeedback) {
      tabs = [
        { id: 'agents', label: 'Connected agents', to: `/w/${workspaceId}/agents` },
        { id: 'feedback', label: 'Agent ratings', to: `/w/${workspaceId}/feedback` },
      ]
    } else if (['usage', 'activity'].includes(current) && isMember) {
      tabs = [
        { id: 'usage', label: 'Usage', to: `/w/${workspaceId}/usage` },
        { id: 'activity', label: 'Activity', to: `/w/${workspaceId}/activity` },
      ]
    }
  }

  let body
  if (needs) body = <NeedsRole section={needs.title} least={needs.least} role={role} workspaceId={workspaceId} />
  else if (projectAgents) body = <ProjectAgentsPage key={projectId} projectId={projectId} agentId={agentId} />
  else if (projectId) body = <ProjectPage projectId={projectId} />
  else if (current === 'members') body = <MembersSection />
  else if (current === 'invites') body = <InvitesSection />
  else if (current === 'access') body = <AccessSection />
  else if (current === 'tokens') body = <TokensSection />
  else if (current === 'notifications') body = <WorkspaceNotificationsPage workspaceId={workspaceId} projects={data.projects} />
  else if (current === 'audit') body = <AuditSection />
  else if (current === 'agents') body = DEMO ? <AgentsSection /> : <AgentsOverview />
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
      <SidebarSections
        sections={navItems.map((item) => ({
          id: `ws-${item.id}`,
          label: item.label,
          icon: item.icon,
          group: item.group,
          to: item.to,
          active: active === item.id,
          'data-sw-nav': item.id,
        }))}
      />
      <div>
        {wide ? null : (
          <nav aria-label="Workspace" className="-mx-3 mb-5">
            <NavPills active={active}>
              {navItems.map((item) => {
                const Icon = item.icon
                return (
                  <li key={item.id} className="shrink-0">
                    <Link
                      to={item.to}
                      aria-current={active === item.id ? 'page' : undefined}
                      className={cn(
                        'flex h-11 items-center gap-2.5 rounded-full border px-3.5 text-sm font-medium whitespace-nowrap outline-none focus-visible:outline-2 focus-visible:outline-accent',
                        active === item.id ? 'border-accent/40 bg-accent/10 text-fg' : 'border-line bg-surface text-muted hover:text-fg',
                      )}
                      data-sw-nav={item.id}
                    >
                      <Icon size={16} aria-hidden="true" className={active === item.id ? 'text-accent' : ''} />
                      {item.label}
                    </Link>
                  </li>
                )
              })}
            </NavPills>
          </nav>
        )}
        {tabs ? <SectionTabs tabs={tabs} active={current} /> : null}
        <div className="min-w-0">{body}</div>
      </div>
    </WorkspaceContext.Provider>
  )
}

function SectionTabs({ tabs, active }) {
  return (
    <nav aria-label="Section tabs" className="mb-5 border-b border-line" data-sw-section-tabs>
      <ul className="-mb-px flex flex-wrap gap-1">
        {tabs.map((tab) => {
          const on = tab.id === active
          return (
            <li key={tab.id}>
              <Link
                to={tab.to}
                aria-current={on ? 'page' : undefined}
                className={cn(
                  'inline-flex h-10 items-center border-b-2 px-3 text-sm font-medium transition-colors outline-none focus-visible:outline-2 focus-visible:outline-accent',
                  on ? 'border-accent text-fg' : 'border-transparent text-muted hover:border-line hover:text-fg',
                )}
                data-sw-section-tab={tab.id}
              >
                {tab.label}
              </Link>
            </li>
          )
        })}
      </ul>
    </nav>
  )
}

// Below the desktop sidebar's width only. The section pills scroll sideways: a fade at the edge with more
// to see says so, and the current one scrolls into view clear of the fades
// (scroll padding as wide as each fade).
function NavPills({ active, children }) {
  const list = useRef(null)
  const [more, setMore] = useState({ left: false, right: false })
  const measure = useCallback(() => {
    const node = list.current
    if (!node) return
    const left = node.scrollLeft > 4
    const right = node.scrollLeft + node.clientWidth < node.scrollWidth - 4
    setMore((current) => (current.left === left && current.right === right ? current : { left, right }))
  }, [])
  useEffect(() => {
    const node = list.current
    node?.querySelector('[aria-current="page"]')?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
    measure()
    window.addEventListener('resize', measure)
    return () => window.removeEventListener('resize', measure)
  }, [active, measure])
  return (
    <div className="relative" data-sw-nav-pills>
      <ul ref={list} onScroll={measure} className="sw-scroll-x flex scroll-pr-10 scroll-pl-8 gap-1 overflow-x-auto px-3">
        {children}
      </ul>
      {more.left ? <span className="pointer-events-none absolute inset-y-0 left-0 w-8 sw-nav-fade-left" aria-hidden="true" /> : null}
      {more.right ? (
        <span className="pointer-events-none absolute inset-y-0 right-0 w-10 sw-nav-fade-right" aria-hidden="true" data-sw-nav-more />
      ) : null}
    </div>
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
