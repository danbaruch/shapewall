// Console building blocks on top of the board's kit (components/ui):
// cards, headers, notices, copy fields, confirm dialogs, role badges.

import { createContext, useContext, useEffect, useId, useRef, useState } from 'react'
import { useEdgeFade } from '../lib/edgeFade'
import { AlertTriangle, Check, ChevronDown, CircleAlert, Copy, Globe, Info, KeyRound, RefreshCw } from 'lucide-react'
import { leavePage } from '../lib/hooks'
import {
  Badge,
  Button,
  Dialog,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  InfoTip,
  Input,
  Skeleton,
  Spinner,
  TapTip,
  Tooltip,
} from '../components/ui'
import { LayoutMotion, SPRING, m } from '../lib/animate'
import { cn } from '../lib/utils'
import { DEMO } from '../lib/demo'
import { ROLE_LABEL, formatDateTime, formatRelative } from './lib/format'
import { Link } from './lib/router'
import { useReauth } from './state'

// Provided by workspace hub pages (People, Agents, Usage & activity) so
// PageHeader renders the stable hub title + icon tab bar right underneath,
// keeping Title -> Description -> Tabs -> Cards identical across every page.
export const HubHeaderContext = createContext(null)

// Scope pill shown beside Workspace-level page headings so users can tell at a
// glance they are editing workspace-wide settings vs. a single Project.
export function WorkspaceBadge() {
  return (
    <Badge tone="neutral">
      <Globe size={11} aria-hidden="true" /> Workspace
    </Badge>
  )
}

// Strips that scroll sideways: the shared helper (one look with the board and the chat).
export { scrollCurrentIntoView } from '../lib/edgeFade'

// P-27: a tab with a count reads "Agents, 2", not "Agents2".
const hasCount = (tab) => tab.count !== undefined && tab.count !== null
const countLabel = (tab) => (hasCount(tab) ? `${tab.label}, ${tab.count}` : undefined)

export function IconTabBar({ tabs, active, label = 'Section tabs', onSelect = null, testAttr = 'data-sw-section-tab', className }) {
  const indicatorId = useId()
  // P-25: on a narrow screen the tabs scroll sideways. The current one comes
  // into view without pushing the first off the edge, and a fade at an edge
  // with more to see says so. Counts arrive after the first paint and widen the tabs.
  const shape = tabs.map((tab) => `${tab.id}:${tab.count ?? ''}`).join(',')
  const strip = useEdgeFade(`${active}|${shape}`, { current: true })
  return (
    <LayoutMotion>
      <nav aria-label={label} className={cn('mb-5 border-b border-line', className)} data-sw-section-tabs>
        <ul
          ref={strip.ref}
          onScroll={strip.onScroll}
          style={strip.style}
          data-sw-tabs-more={strip.edges.end ? 'right' : strip.edges.start ? 'left' : undefined}
          className="sw-scroll-x -mb-px flex scroll-pr-10 scroll-pl-8 flex-nowrap gap-1 overflow-x-auto"
        >
          {tabs.map((tab) => {
            const on = tab.id === active
            const Icon = tab.icon
            const itemClass = cn(
              'relative inline-flex h-11 shrink-0 items-center gap-2 px-3 text-sm font-medium whitespace-nowrap transition-colors duration-(--motion-fast) ease-standard outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent lg:h-10',
              on ? 'text-fg' : 'text-muted hover:text-fg',
            )
            const content = (
              <>
                {Icon ? <Icon size={15} aria-hidden="true" className={cn('shrink-0', on ? 'text-accent' : 'text-muted')} /> : null}
                <span>{tab.label}</span>
                {hasCount(tab) ? (
                  <span
                    className="rounded-full bg-surface-2 px-1.5 py-0.5 text-[11px] max-lg:text-xs font-medium text-muted tabular"
                    aria-hidden="true"
                  >
                    {tab.count}
                  </span>
                ) : null}
                {on ? (
                  <m.span
                    layoutId={`tab-line-${indicatorId}`}
                    transition={SPRING}
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-x-0 bottom-0 h-0.5 rounded-full bg-accent"
                  />
                ) : null}
              </>
            )
            return (
              <li key={tab.id} className="shrink-0">
                {tab.to ? (
                  <Link
                    to={tab.to}
                    aria-current={on ? 'page' : undefined}
                    aria-label={countLabel(tab)}
                    className={itemClass}
                    {...{ [testAttr]: tab.id }}
                  >
                    {content}
                  </Link>
                ) : (
                  <button
                    type="button"
                    aria-current={on ? 'page' : undefined}
                    aria-label={countLabel(tab)}
                    onClick={() => onSelect?.(tab.id)}
                    className={itemClass}
                    {...{ [testAttr]: tab.id }}
                  >
                    {content}
                  </button>
                )}
              </li>
            )
          })}
        </ul>
      </nav>
    </LayoutMotion>
  )
}

export function Logo({ className }) {
  return (
    <svg viewBox="0 0 32 32" className={cn('h-7 w-7 shrink-0', className)} aria-hidden="true">
      <rect width="32" height="32" rx="8" fill="#0f766e" />
      <rect x="6" y="6" width="9" height="12" rx="2" fill="#ffffff" />
      <rect x="6" y="20" width="9" height="6" rx="2" fill="#ffffff" fillOpacity="0.72" />
      <rect x="17" y="6" width="9" height="6" rx="2" fill="#f59e0b" />
      <rect x="17" y="14" width="9" height="12" rx="2" fill="#ffffff" />
    </svg>
  )
}

export function Card({ className, children, ...props }) {
  return (
    <section className={cn('rounded-xl border border-line bg-surface shadow-card', className)} {...props}>
      {children}
    </section>
  )
}

export function CardHeader({ title, description, info, actions, icon: Icon, className }) {
  return (
    <div className={cn('flex flex-wrap items-start gap-3 border-b border-line px-4 py-3.5 sm:px-5', className)}>
      {Icon ? (
        <span className="mt-0.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-surface-2 text-muted">
          <Icon size={16} aria-hidden="true" />
        </span>
      ) : null}
      <div className="min-w-0 flex-[1_1_12rem]">
        <div className="flex items-center gap-1.5">
          <h2 className="text-title font-semibold text-fg">{title}</h2>
          {info ? <InfoTip content={info} /> : null}
        </div>
        {description ? <p className="mt-0.5 text-ui text-muted">{description}</p> : null}
      </div>
      {actions ? <div className="sw-head-actions flex flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
  )
}

// The actions sit level with the title, so they stay put whether the
// description takes one line or two; the description uses the free width.
// `compact`: a short title and one small action stay on one row (a phone's project page), instead of the
// action dropping under the text.
export function PageHeader({ title, description, actions, badge, compact = false }) {
  const hub = useContext(HubHeaderContext)
  const shownTitle = hub?.title || title
  const shownBadge = badge || hub?.badge || null
  return (
    <>
      <div className={cn('flex items-start gap-3', compact ? 'flex-nowrap' : 'flex-wrap', hub?.tabs ? 'mb-3' : compact ? 'mb-3' : 'mb-5')}>
        <div className={cn('min-w-0', compact ? 'flex-1' : 'flex-[1_1_16rem]')}>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-heading font-semibold text-fg sm:text-display">{shownTitle}</h1>
            {shownBadge}
          </div>
          {description ? <p className={cn('text-sm text-muted', compact ? 'mt-0.5' : 'mt-1')}>{description}</p> : null}
        </div>
        {actions ? (
          <div className={cn('flex flex-wrap items-center gap-2', compact ? 'shrink-0' : 'sw-head-actions')}>{actions}</div>
        ) : null}
      </div>
      {hub?.tabs ? <IconTabBar tabs={hub.tabs} active={hub.active} onSelect={hub.onSelect} /> : null}
    </>
  )
}

const NOTICE = {
  info: ['border-line bg-surface-2 text-fg', Info],
  ok: ['border-ok/40 bg-ok/10 text-fg', Check],
  warn: ['border-warn/50 bg-warn/10 text-fg', AlertTriangle],
  bad: ['border-bad/40 bg-bad/10 text-fg', CircleAlert],
}

export function Notice({ tone = 'info', title, children, action, className, ...rest }) {
  const [classes, Icon] = NOTICE[tone]
  return (
    <div
      className={cn('flex flex-wrap gap-x-3 gap-y-2.5 rounded-lg border px-3.5 py-3 text-sm sm:flex-nowrap', classes, className)}
      role={tone === 'bad' ? 'alert' : undefined}
      {...rest}
    >
      <Icon
        size={16}
        className={cn('mt-0.5 shrink-0', tone === 'bad' ? 'text-bad' : tone === 'warn' ? 'text-warn' : 'text-muted')}
        aria-hidden="true"
      />
      <div className="min-w-0 flex-[1_1_0]">
        {title ? <p className="font-medium">{title}</p> : null}
        {children ? <div className={cn('text-muted', title && 'mt-0.5')}>{children}</div> : null}
      </div>
      {/* On a phone the action goes under the text, full width, in line with it. */}
      {action ? <div className="sw-head-actions shrink-0 self-center max-sm:pl-7">{action}</div> : null}
    </div>
  )
}

// Beside a secret shown only once (a new token, invite link or share link): one notice, one tone, the same words,
// wherever it is made.
export function ShownOnceNotice({ title = 'Copy it now: it is shown once', children, ...rest }) {
  return (
    <Notice tone="warn" title={title} data-sw-shown-once {...rest}>
      {children}
    </Notice>
  )
}

// A card for something that cannot be taken back (deleting a project, a workspace or an account, leaving a
// workspace): a red edge, and its one action as a DangerButton. Every such card in the console looks the same.
export function DangerCard({ className, ...props }) {
  return <Card className={cn('border-bad/30', className)} data-sw-danger-card {...props} />
}
export function DangerButton({ className, ...props }) {
  return <Button size="touch" variant="danger" className={cn('border border-bad/40 lg:h-9', className)} data-sw-danger-action {...props} />
}

export function FormError({ error }) {
  if (!error) return null
  return (
    <p className="text-sm text-bad" role="alert" data-sw-error>
      {typeof error === 'string' ? error : typeof error.message === 'string' ? error.message : 'Something went wrong.'}
    </p>
  )
}

// A label, the control, a hint and an error, wired with ids: the control is
// described by both, and marked invalid while there is an error.
export function Field({ label, info, hint, error, children, className }) {
  const id = useId()
  const described = [hint ? `${id}-hint` : null, error ? `${id}-error` : null].filter(Boolean).join(' ')
  const control =
    typeof children === 'function'
      ? children({ id, 'aria-describedby': described || undefined, ...(error ? { 'aria-invalid': true } : {}) })
      : children
  return (
    <div className={cn('space-y-1.5', className)}>
      <div className="flex items-center gap-1.5">
        <label htmlFor={id} className="block text-ui font-medium text-fg">
          {label}
        </label>
        {info ? <InfoTip content={info} /> : null}
      </div>
      {control}
      {hint ? (
        <p id={`${id}-hint`} className="text-xs text-muted">
          {hint}
        </p>
      ) : null}
      {error ? (
        <p id={`${id}-error`} className="text-xs text-bad" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  )
}

export { Avatar } from '../components/ui/avatar'

const ROLE_TONE = { owner: 'solid', admin: 'accent', member: 'neutral', viewer: 'neutral', guest: 'warn' }
const ROLE_TIP = {
  owner: 'Full workspace access, including managing admins, owners, and deleting the workspace.',
  admin: 'Manages projects, API tokens, invites, share links, and non-admin members.',
  member: 'Can view boards, add comments, reply, and resolve threads.',
  viewer: 'Read-only access to all projects, boards, and comments in this workspace.',
  guest: 'Temporary share-link visitor limited to one project with no account.',
}
export function RoleBadge({ role, showTooltip = true }) {
  const badge = (
    <Badge tone={ROLE_TONE[role] || 'neutral'} className="px-2 py-0.5 text-caption" data-sw-role-badge={role}>
      {ROLE_LABEL[role] || role}
    </Badge>
  )
  // A tap opens the meaning on a phone too (a plain tooltip never shows on touch).
  return showTooltip && ROLE_TIP[role] ? <TapTip content={ROLE_TIP[role]}>{badge}</TapTip> : badge
}

// A time as "3 days ago", with the exact time as a tooltip. Not a tab stop:
// a list of these would put two or three stops on every row, and a screen
// reader has the exact time from dateTime.
export function Time({ value, empty = 'Never', prefix = '' }) {
  if (!value) return <span className="text-faint">{empty}</span>
  return (
    <Tooltip content={formatDateTime(value)}>
      <time dateTime={value}>
        {prefix}
        {formatRelative(value)}
      </time>
    </Tooltip>
  )
}

// A secret shown once (an invite or share link, a token) with a copy button.
// `command`: a command to run, which wraps at its spaces (a secret wraps anywhere).
export function CopyField({ value, label = 'Copy', className, testId, command = false, quiet = false }) {
  const [copied, setCopied] = useState(false)
  // The browser refused the clipboard: the text is selected instead.
  const [selected, setSelected] = useState(false)
  const text = useRef(null)
  useEffect(() => {
    if (!copied) return undefined
    const timer = window.setTimeout(() => setCopied(false), 2000)
    return () => window.clearTimeout(timer)
  }, [copied])
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value)
      setSelected(false)
      setCopied(true)
    } catch {
      // No clipboard permission: select the text so a long-press or Ctrl+C copies it.
      if (text.current) {
        const range = document.createRange()
        range.selectNodeContents(text.current)
        const selection = window.getSelection()
        selection.removeAllRanges()
        selection.addRange(range)
      }
      setSelected(true)
    }
  }
  return (
    <div className={className}>
      <div className="flex items-stretch gap-2">
        <code
          ref={text}
          className={cn(
            'min-w-0 flex-1 rounded-md border border-line bg-surface-2 px-3 py-2.5 font-mono text-[12.5px] leading-5 text-fg select-all',
            command ? 'overflow-x-auto break-normal whitespace-normal' : 'sw-secret',
          )}
          data-sw-copy-value={testId}
          data-sw-secret
        >
          {command ? <CommandWords text={value} /> : value}
        </code>
        <Button size="touch" variant={copied || quiet ? 'secondary' : 'default'} onClick={copy} className="lg:h-auto" data-sw-copy={testId}>
          {copied ? <Check size={16} aria-hidden="true" /> : <Copy size={16} aria-hidden="true" />}
          {copied ? 'Copied' : label}
        </Button>
      </div>
      <CopyFallback shown={selected} />
    </div>
  )
}

// Said when the browser would not copy: the text is selected, the person copies it.
export function CopyFallback({ shown }) {
  if (!shown) return null
  return (
    <p className="mt-1.5 text-xs text-muted" role="status" data-sw-copy-fallback>
      This browser did not allow copying. The text is selected: press Ctrl+C (or long-press) to copy it.
    </p>
  )
}

// The public demo answers from the browser, so a few things that need a
// server (passkeys, exports, deleting an account) are switched off there,
// with this note beside them instead of an error after the click.
export const DEMO_NOTE = 'Not in the demo: this needs a real Shapewall server.'
export const demoNote = (text) => (DEMO ? [text, DEMO_NOTE].filter(Boolean).join(' ') : text)

// A dialog with a form that makes something shown only once (a token, a
// share or invite link). While the result shows, only Done closes it: a
// stray click outside or Escape would lose the secret for good.
export function SecretResultDialog({ open, onClose, busy, result, title, resultTitle, renderResult, resultProps, doneProps, children }) {
  return (
    <Dialog open={open} onClose={() => (busy ? null : onClose())} title={result ? resultTitle : title} size="md" sticky={Boolean(result)}>
      {result ? (
        <div className="space-y-4 px-5 py-4" {...resultProps}>
          {renderResult(result)}
          <div className="flex justify-end">
            <Button size="touch" variant="default" onClick={onClose} className="lg:h-10" {...doneProps}>
              Done
            </Button>
          </div>
        </div>
      ) : (
        children
      )}
    </Dialog>
  )
}

// The state behind SecretResultDialog: `reset` runs each time the dialog
// opens (not when something else re-renders it), and the secret is dropped
// when it closes.
export function useSecretResult(open, reset) {
  const [result, setResult] = useState(null)
  const wasOpen = useRef(false)
  const latest = useRef(reset)
  useEffect(() => {
    latest.current = reset
  })
  useEffect(() => {
    if (open && !wasOpen.current) latest.current()
    if (!open) setResult(null)
    wasOpen.current = open
  }, [open])
  return [result, setResult]
}

// Placeholder rows shaped like the list that is coming; the label is for
// screen readers. `rows` sets how many.
export function Loading({ label = 'Loading', rows = 3 }) {
  return (
    <div className="space-y-4 px-4 py-5 sm:px-5" role="status" data-sw-loading>
      <span className="sr-only">{label}</span>
      {Array.from({ length: rows }, (_, index) => (
        <div key={index} className="flex items-center gap-3" aria-hidden="true">
          <Skeleton className="h-8 w-8 shrink-0 rounded-lg" />
          <div className="min-w-0 flex-1 space-y-2">
            <Skeleton className={index % 2 ? 'h-3 w-1/3' : 'h-3 w-2/5'} />
            <Skeleton className={index % 2 ? 'h-3 w-3/5' : 'h-3 w-1/2'} />
          </div>
        </div>
      ))}
    </div>
  )
}

export function LoadError({ error, onRetry }) {
  // Outside the signed-in console there is no re-auth dialog.
  const withReauth = useReauth()
  // The server asked for a passkey check before this page (a workspace's
  // admin idle rule): confirm, then load again.
  if (error?.code === 'reauth_required' && onRetry && withReauth) {
    const confirm = () => {
      let first = true
      withReauth(async () => {
        if (first) {
          first = false
          throw error
        }
        return onRetry()
      }).catch(() => null)
    }
    return (
      <Notice
        tone="warn"
        title="Confirm it's you"
        data-sw-load-reauth
        action={
          <Button size="touch" variant="default" onClick={confirm} className="lg:h-8">
            <KeyRound size={14} aria-hidden="true" /> Confirm
          </Button>
        }
      >
        {error.message}
      </Notice>
    )
  }
  return (
    <Notice
      tone="bad"
      title="This did not load"
      action={
        onRetry ? (
          <Button size="touch" variant="secondary" onClick={onRetry} className="lg:h-8">
            <RefreshCw size={14} aria-hidden="true" /> Retry
          </Button>
        ) : null
      }
    >
      {error?.message || 'Something went wrong.'}
    </Notice>
  )
}

// A dialog that asks before doing something. `confirmText` makes the person
// type a word (the workspace name) first.
export function ConfirmDialog({
  open,
  onClose,
  title,
  children,
  confirmLabel = 'Confirm',
  tone = 'default',
  onConfirm,
  busy = false,
  error = null,
  confirmText = null,
  disabled = false,
}) {
  const [typed, setTyped] = useState('')
  useEffect(() => {
    if (open) setTyped('')
  }, [open])
  const blocked = confirmText !== null && typed.trim() !== confirmText
  return (
    <Dialog
      open={open}
      onClose={() => (busy ? null : onClose())}
      title={title}
      footer={
        <>
          <Button size="touch" variant="secondary" onClick={onClose} disabled={busy} className="lg:h-10">
            Cancel
          </Button>
          <Button
            size="touch"
            variant={tone === 'danger' ? 'secondary' : 'default'}
            className={cn('lg:h-10', tone === 'danger' && 'border-bad/50 bg-bad text-white hover:bg-bad/90')}
            onClick={onConfirm}
            disabled={busy || blocked || disabled}
            data-sw-confirm
          >
            {busy ? <Spinner /> : null}
            {confirmLabel}
          </Button>
        </>
      }
    >
      <form
        onSubmit={(event) => {
          event.preventDefault()
          if (!busy && !blocked && !disabled) onConfirm?.()
        }}
        className="space-y-3 px-5 py-4 text-sm text-muted"
      >
        {children}
        {confirmText !== null ? (
          <Field label={`Type "${confirmText}" to confirm`}>
            {(props) => (
              <Input
                {...props}
                size="touch"
                value={typed}
                onChange={(event) => setTyped(event.target.value)}
                autoComplete="off"
                spellCheck={false}
                data-sw-confirm-input
              />
            )}
          </Field>
        ) : null}
        <FormError error={error} />
      </form>
    </Dialog>
  )
}

// An on/off switch: a button with role="switch" (the kit has no Switch).
export function Switch({ checked, onChange, disabled, label, id }) {
  return (
    <button
      type="button"
      id={id}
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className="group inline-flex h-11 w-12 shrink-0 items-center outline-none disabled:opacity-50 lg:h-7"
      data-sw-switch={checked ? 'on' : 'off'}
    >
      <span
        className={cn(
          'relative inline-flex h-7 w-12 items-center rounded-full border transition-colors group-focus-visible:outline-2 group-focus-visible:outline-offset-2 group-focus-visible:outline-accent',
          checked ? 'border-accent bg-accent' : 'border-line bg-surface-2',
        )}
      >
        <span
          className={cn(
            'inline-block h-5 w-5 rounded-full bg-surface shadow-card transition-transform',
            checked ? 'translate-x-[22px]' : 'translate-x-[3px]',
          )}
        />
      </span>
    </button>
  )
}

// P-20: a command that wraps only between its words, never inside one (`--auto` stays whole).
export function CommandWords({ text }) {
  return String(text)
    .split(' ')
    .map((word, index) => (
      <span key={index}>
        {index ? ' ' : ''}
        <span className="whitespace-nowrap">{word}</span>
      </span>
    ))
}

// P-28: a disabled Save that looks disabled in both schemes (the accent fill at half opacity reads as live in dark).
export const SAVE_DISABLED =
  'disabled:bg-surface-2 disabled:text-muted disabled:opacity-100 disabled:shadow-none disabled:ring-1 disabled:ring-line disabled:ring-inset'

// An info tip a pointer can hit: 24 px on a desktop (44 px on touch, the kit's own).
export const INFO_TIP_TARGET = 'lg:-m-1 lg:h-6 lg:w-6'

// A two-state "I did this" check, used where a checkbox would go.
// `info`: a tip right after the label. `after`: controls beside the label
// (a badge, a Reset link), never inside the checkbox. `note`: a line under
// it. With any of these the row is a box holding the checkbox and them as
// siblings, so each keeps its own name and its own target.
export function CheckToggle({ checked, onChange, children, id, info = null, after = null, note = null, ...props }) {
  const box = (
    <span
      className={cn(
        'inline-flex h-5 w-5 shrink-0 items-center justify-center rounded border',
        checked ? 'border-accent bg-accent text-accent-fg' : 'border-line bg-surface',
      )}
      aria-hidden="true"
    >
      {checked ? <Check size={14} /> : null}
    </span>
  )
  if (!info && !after && !note) {
    return (
      <button
        type="button"
        id={id}
        role="checkbox"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className="flex min-h-11 w-full items-center gap-3 rounded-lg border border-line px-3 text-left text-sm text-fg outline-none hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-transparent"
        {...props}
      >
        {box}
        {children}
      </button>
    )
  }
  return (
    <div className="rounded-lg border border-line px-3" data-sw-check-row>
      <div className="flex min-h-11 flex-wrap items-center gap-x-2 gap-y-1">
        <button
          type="button"
          id={id}
          role="checkbox"
          aria-checked={checked}
          onClick={() => onChange(!checked)}
          className="-mx-1 flex min-h-11 min-w-0 items-center gap-3 rounded-md px-1 text-left text-sm text-fg outline-none focus-visible:outline-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-50"
          {...props}
        >
          {box}
          {children}
        </button>
        {info ? <InfoTip content={info} className={INFO_TIP_TARGET} /> : null}
      </div>
      {/* Where the value comes from and what it does: one line under the label (it
          wraps on a phone), so a row keeps its height when the value turns Custom. */}
      {after || note ? (
        <p className="-mt-1.5 pb-2.5 pl-8 text-xs text-muted" data-sw-check-meta>
          {after}
          {after && note ? <span aria-hidden="true"> · </span> : null}
          {note}
        </p>
      ) : null}
    </div>
  )
}

// A phone's section picker (below the desktop sidebar's width): one button
// that names where you are and opens every section, grouped like the sidebar.
// Workspace pages and the account page share it; a sideways row of pills
// showed three sections and hid the rest. items: { id, label, icon, group? }.
// onPick(item) runs once the menu's Back entry (Back closes it on a phone)
// has landed, so the history step it takes is not undone (leavePage).
export function SectionMenu({
  items,
  active,
  label,
  onPick,
  itemAttr = 'data-sw-section-item',
  current: kind = 'location',
  className,
  ...props
}) {
  const current = items.find((item) => item.id === active) || items[0]
  if (!current) return null
  const Icon = current.icon
  const groups = [...new Set(items.map((item) => item.group || ''))]
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        className={cn(
          'flex h-11 w-full items-center gap-2 rounded-md border border-accent/40 bg-accent/5 px-3 text-left text-sm font-medium text-fg outline-none focus-visible:outline-2 focus-visible:outline-accent',
          className,
        )}
        aria-label={`${current.label}, ${label}`}
        {...props}
      >
        <Icon size={16} aria-hidden="true" className="shrink-0 text-accent" />
        <span className="min-w-0 flex-1 truncate">{current.label}</span>
        {current.count !== undefined ? <span className="text-xs text-muted tabular-nums">{current.count}</span> : null}
        <ChevronDown size={16} aria-hidden="true" className="shrink-0 text-muted" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-(--radix-dropdown-menu-trigger-width)">
        {groups.map((group, index) => (
          <div key={group || 'all'}>
            {index ? <DropdownMenuSeparator /> : null}
            {group ? <DropdownMenuLabel>{group}</DropdownMenuLabel> : null}
            {items
              .filter((item) => (item.group || '') === group)
              .map((item) => {
                const ItemIcon = item.icon
                const here = item.id === current.id
                return (
                  <DropdownMenuItem
                    key={item.id}
                    className="min-h-11"
                    onSelect={() => leavePage(() => onPick(item))}
                    aria-current={here ? kind : undefined}
                    {...{ [itemAttr]: item.id }}
                  >
                    <ItemIcon size={16} aria-hidden="true" className={here ? 'text-accent' : ''} />
                    <span className="min-w-0 flex-1 truncate">{item.label}</span>
                    {item.count !== undefined ? <span className="text-xs text-muted tabular-nums">{item.count}</span> : null}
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
