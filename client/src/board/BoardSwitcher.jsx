// The board's workspace switcher (components/workspace-switcher.jsx): at the
// top of the app sidebar on a desktop, the title of the phone's top bar.
// A hosted board (and the demo's): the workspace, its projects, its home,
// people and settings, and your other workspaces, all from the console's own
// API (/auth/me, /api/workspaces/<id>), loaded when the menu first opens. A
// board on this machine (`shapewall serve`): this installation's boards, its
// other local projects, and its console. A guest, a share link or a public
// board has no workspace to switch: none (the caller keeps the plain name).

import { useCallback, useRef, useState } from 'react'
import { Building2, FolderKanban, Layers, LayoutDashboard, Settings, Users } from 'lucide-react'
import { api } from '../lib/api'
import { leavePage } from '../lib/hooks'
import { WorkspaceSwitcher } from '../components/workspace-switcher'

const ROLE = { viewer: 'Viewer', member: 'Member', admin: 'Admin', owner: 'Owner' }

// 'hosted', 'local' or null (no switcher).
export function switcherKind(info, localSettingsAvailable) {
  if (!info || info.guest || info.public || info.share) return null
  if (info.consoleUrl && info.workspace?.id) return 'hosted'
  if (localSettingsAvailable) return 'local'
  return null
}

// "/w/<id>..." from the board's console link, keeping the demo's
// "console.html#" in front.
const consoleRoot = (consoleUrl) => String(consoleUrl).replace(/\/w\/[^/#?]+.*$/, '')

async function getJson(url) {
  const response = await fetch(url, { credentials: 'same-origin', headers: { Accept: 'application/json' }, cache: 'no-store' })
  if (!response.ok) throw new Error(String(response.status))
  return response.json()
}

// What the menu lists, refreshed each time the menu opens, with a sequence
// guard so stale responses after a workspace or board change are ignored.
function useSwitcherLoader(key, fetcher) {
  const [state, setState] = useState({ key, data: null, loading: false, error: null })
  const request = useRef(0)
  const latest = useRef(fetcher)
  latest.current = fetcher
  const load = useCallback(() => {
    const seq = ++request.current
    setState((current) => ({ key, data: current.key === key ? current.data : null, loading: true, error: null }))
    latest.current().then(
      (data) => seq === request.current && setState({ key, data, loading: false, error: null }),
      () =>
        seq === request.current &&
        setState((current) => ({
          key,
          data: current.key === key ? current.data : null,
          loading: false,
          error: 'Could not load the list.',
        })),
    )
  }, [key])
  return [state.key === key ? state : { key, data: null, loading: false, error: null }, load]
}

function hostedMenu(info, loaded) {
  const root = consoleRoot(info.consoleUrl)
  const ws = info.workspace.id
  const current = info.project?.id || null
  const projects = loaded.data?.projects
  const projectItem = (project) => ({
    id: `project-${project.id}`,
    label: project.name,
    icon: Layers,
    href: project.boardUrl || null,
    onSelect: project.boardUrl ? undefined : () => leavePage(`${root}/w/${ws}/projects/${project.id}`),
    current: project.id === current,
    'data-sw-switcher-project': project.id,
  })
  const workspaces = loaded.data?.workspaces || []
  return {
    heading: { name: info.workspace.name || 'Workspace', detail: ROLE[info.role] ? `${ROLE[info.role]} in this workspace` : null },
    lists: [
      {
        id: 'projects',
        label: 'Projects',
        // Until the list is in: this project alone.
        items: projects ? projects.map(projectItem) : info.project ? [projectItem({ id: info.project.id, name: info.project.name })] : [],
        loading: loaded.loading,
        error: loaded.error,
      },
    ],
    places: [
      { id: 'workspace-home', label: 'Workspace home', icon: Building2, href: `${root}/w/${ws}` },
      { id: 'members', label: 'Members', icon: Users, href: `${root}/w/${ws}/members` },
      { id: 'workspace-settings', label: 'Workspace settings', icon: Settings, href: `${root}/w/${ws}/settings` },
    ],
    workspaces:
      workspaces.length > 1
        ? {
            label: 'Switch workspace',
            items: workspaces.map((item) => ({
              id: `workspace-${item.id}`,
              label: item.name,
              hint: ROLE[item.role] || null,
              href: `${root}/w/${item.id}`,
              current: item.id === ws,
              'data-sw-switcher-workspace': item.id,
            })),
          }
        : null,
  }
}

function localMenu({ boards, current, onPickBoard, loaded }) {
  const list = boards || loaded.data?.boards || []
  const projects = (loaded.data?.projects || []).filter((item) => !item.current)
  return {
    heading: { name: 'This computer', detail: 'Local installation' },
    lists: [
      {
        id: 'boards',
        label: 'Boards',
        items: list.map((board) => ({
          id: `board-${board.id}`,
          label: board.title,
          icon: LayoutDashboard,
          ...(onPickBoard ? { onSelect: () => onPickBoard(board.id) } : { href: `?board=${encodeURIComponent(board.id)}` }),
          current: board.id === (current || list[0]?.id),
          'data-sw-switcher-board': board.id,
        })),
        loading: loaded.loading,
        error: loaded.error,
      },
      {
        id: 'local-projects',
        label: 'Local projects',
        items: projects.map((item) => ({
          id: `local-${item.id}`,
          label: item.title,
          icon: FolderKanban,
          hint: item.running ? null : 'Not running',
          disabled: !item.running,
          onSelect: () => item.url && leavePage(item.url),
          'data-sw-switcher-local-project': item.id,
        })),
      },
    ],
    places: [
      { id: 'workspace-home', label: 'Workspace home', icon: Building2, href: '/console' },
      { id: 'workspace-settings', label: 'Workspace settings', icon: Settings, href: '/console?section=settings' },
    ],
  }
}

// variant: 'rail' | 'icon' | 'bar' (see WorkspaceSwitcher). `fallback`:
// what shows where there is no switcher (a guest's board name).
// boards / boardId / onPickBoard: this project's boards, when the caller has
// them (the phone bar): more than one, and they are listed too.
export function BoardSwitcher({
  variant,
  info,
  localSettingsAvailable,
  title,
  logo,
  boards = null,
  boardId = null,
  onPickBoard = null,
  fallback = null,
  className,
}) {
  const kind = switcherKind(info, localSettingsAvailable)
  const loaderKey = `${kind || 'none'}:${info?.workspace?.id || ''}`
  const [loaded, load] = useSwitcherLoader(loaderKey, async () => {
    if (kind === 'hosted') {
      const [me, detail] = await Promise.all([
        getJson('/auth/me').catch(() => null),
        getJson(`/api/workspaces/${encodeURIComponent(info.workspace.id)}`),
      ])
      return { workspaces: me?.workspaces || [], projects: detail?.projects || [] }
    }
    const [list, projects] = await Promise.all([
      boards ? null : api.get('/api/boards'),
      info?.localProjectsEnabled ? api.get('/api/local-projects').catch(() => null) : null,
    ])
    return { boards: list?.boards || null, projects: projects?.projects || [] }
  })
  if (!kind) return fallback
  const fromUrl = typeof window === 'undefined' ? null : new URLSearchParams(window.location.search).get('board')
  let menu
  if (kind === 'hosted') {
    menu = hostedMenu(info, loaded)
    // The phone bar: this project's boards, when it has more than one.
    if (boards?.length > 1 && onPickBoard)
      menu.lists.push({
        id: 'boards',
        label: 'Boards in this project',
        items: boards.map((board) => ({
          id: `board-${board.id}`,
          label: board.title,
          icon: LayoutDashboard,
          onSelect: () => onPickBoard(board.id),
          current: board.id === boardId,
          'data-sw-switcher-board': board.id,
        })),
      })
  } else {
    menu = localMenu({ boards, current: boardId || fromUrl, onPickBoard, loaded })
  }
  const workspace = kind === 'hosted' ? info.workspace.name || null : 'Local'
  return (
    <WorkspaceSwitcher
      variant={variant}
      workspace={workspace}
      title={title || info?.project?.name || info?.title || 'Shapewall'}
      logo={logo}
      menu={menu}
      onOpenChange={(open) => open && load()}
      className={className}
    />
  )
}
