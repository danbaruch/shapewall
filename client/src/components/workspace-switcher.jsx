// The switcher at the top of the app sidebar (board and console) and in the
// phone's top bar: it says where you are (the workspace, and the project or
// board in it) and opens one menu to go elsewhere: the workspace's projects,
// its home, people and settings, then your other workspaces. Who you are
// (account, appearance, sign out) stays in the profile menu at the bottom.
//
// variant: 'rail' (the expanded sidebar: logo, the names, a chevron),
//          'icon' (the collapsed rail: the logo alone),
//          'bar'  (a phone's top bar: the main name and a chevron).
// workspace: the small line over `title` (null: `title` alone).
// menu: {
//   heading: { name, detail } at the top of the menu,
//   lists: [{ id, label, items, loading, error }] (projects, boards),
//   places: items (workspace home, members, settings, ...),
//   workspaces: { label, items } (shown with two or more, or none current),
//   footer: items (create a workspace),
// }
// An item: { id, label, icon, href | onSelect, current, hint, ...data attributes }.
// onOpenChange(open): load what the menu lists when it first opens.

import { Fragment } from 'react'
import { Check, ChevronsUpDown } from 'lucide-react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Spinner,
  Tooltip,
} from './ui'
import { cn } from '../lib/utils'

function MenuItem({ item }) {
  const { id, label, icon: Icon, href, onSelect, current, hint, ...rest } = item
  const body = (
    <>
      {Icon ? <Icon size={14} aria-hidden="true" /> : null}
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {hint ? <span className="shrink-0 text-xs text-faint">{hint}</span> : null}
      {current ? <Check size={14} className="!text-accent" aria-label="Current" /> : null}
    </>
  )
  const common = { 'data-sw-switcher-item': id, 'aria-current': current ? 'page' : undefined, ...rest }
  return href ? (
    <DropdownMenuItem asChild {...common}>
      <a href={href}>{body}</a>
    </DropdownMenuItem>
  ) : (
    <DropdownMenuItem onSelect={onSelect} {...common}>
      {body}
    </DropdownMenuItem>
  )
}

function Section({ label, items, loading = false, error = null, first, testId }) {
  if (!loading && !error && !items?.length) return null
  return (
    <div data-sw-switcher-section={testId}>
      {first ? null : <DropdownMenuSeparator />}
      {label ? <DropdownMenuLabel>{label}</DropdownMenuLabel> : null}
      {items?.map((item) => (
        <MenuItem key={item.id} item={item} />
      ))}
      {loading && !items?.length ? (
        <p className="flex h-11 items-center gap-2 px-2 text-sm text-muted lg:h-8 lg:text-[13px]" role="status">
          <Spinner size={14} /> Loading
        </p>
      ) : null}
      {error && !items?.length ? <p className="px-2 py-1.5 text-xs text-muted">{error}</p> : null}
    </div>
  )
}

export function WorkspaceSwitcher({
  variant = 'rail',
  workspace = null,
  title,
  logo = null,
  menu,
  onOpenChange,
  className,
  side,
  align = 'start',
}) {
  const label = workspace ? `${workspace} / ${title}` : title
  const trigger =
    variant === 'icon' ? (
      <button
        type="button"
        className={cn(
          'flex h-10 w-10 shrink-0 items-center justify-center rounded-lg outline-none hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-accent data-[state=open]:bg-surface-2',
          className,
        )}
        aria-label={`${label}, switch`}
        data-sw-workspace-switcher="icon"
      >
        {logo}
      </button>
    ) : variant === 'bar' ? (
      <button
        type="button"
        className={cn(
          'inline-flex h-11 min-w-0 shrink items-center gap-1.5 rounded-md px-2 text-[15px] font-semibold text-fg outline-none hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-accent data-[state=open]:bg-surface-2',
          className,
        )}
        aria-label={`${label}, switch`}
        data-sw-workspace-switcher="bar"
      >
        <span className="min-w-0 truncate" data-sw-switcher-title>
          {title}
        </span>
        <ChevronsUpDown size={14} className="shrink-0 text-faint" aria-hidden="true" />
      </button>
    ) : (
      <button
        type="button"
        className={cn(
          'flex h-10 min-w-0 flex-1 items-center gap-2 rounded-lg pr-1.5 pl-0 text-left outline-none hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-accent data-[state=open]:bg-surface-2',
          className,
        )}
        aria-label={`${label}, switch`}
        data-sw-workspace-switcher="rail"
      >
        <span className="flex h-10 w-10 shrink-0 items-center justify-center">{logo}</span>
        <span className="flex min-w-0 flex-1 flex-col leading-tight">
          {workspace ? (
            <span className="truncate text-[11px] font-medium text-faint" data-sw-switcher-workspace>
              {workspace}
            </span>
          ) : null}
          <span className="truncate text-sm font-semibold text-fg" data-sw-switcher-title>
            {title}
          </span>
        </span>
        <ChevronsUpDown size={14} className="shrink-0 text-faint" aria-hidden="true" />
      </button>
    )
  const lists = menu.lists || []
  const showWorkspaces = Boolean(menu.workspaces?.items?.length)
  let first = !menu.heading
  const isFirst = () => {
    const value = first
    first = false
    return value
  }
  return (
    <DropdownMenu onOpenChange={onOpenChange}>
      {variant === 'icon' ? (
        <Tooltip content={label} side="right">
          <DropdownMenuTrigger asChild>{trigger}</DropdownMenuTrigger>
        </Tooltip>
      ) : (
        <DropdownMenuTrigger asChild>{trigger}</DropdownMenuTrigger>
      )}
      <DropdownMenuContent
        className="w-72 max-w-[calc(100vw-16px)]"
        side={side || (variant === 'bar' ? 'bottom' : variant === 'icon' ? 'right' : 'bottom')}
        align={align}
        data-sw-switcher-menu
      >
        {menu.heading ? (
          <DropdownMenuLabel className="normal-case" data-sw-switcher-heading>
            <span className="block truncate text-[13px] font-medium tracking-normal text-fg">{menu.heading.name}</span>
            {menu.heading.detail ? (
              <span className="block truncate text-xs font-normal tracking-normal text-muted">{menu.heading.detail}</span>
            ) : null}
          </DropdownMenuLabel>
        ) : null}
        {lists.map((list) => (
          <Fragment key={list.id}>
            <Section
              testId={list.id}
              label={list.label}
              items={list.items}
              loading={list.loading}
              error={list.error}
              first={list.items?.length || list.loading || list.error ? isFirst() : true}
            />
          </Fragment>
        ))}
        {menu.places?.length ? <Section testId="places" items={menu.places} first={isFirst()} /> : null}
        {showWorkspaces ? (
          <Section testId="workspaces" label={menu.workspaces.label} items={menu.workspaces.items} first={isFirst()} />
        ) : null}
        {menu.footer?.length ? <Section testId="footer" items={menu.footer} first={isFirst()} /> : null}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
