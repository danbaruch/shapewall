// The board's one Recapture control (hooks/useRecapture.js holds its state):
//   RecaptureMenu      the toolbar button and its menu (desktop): All pages,
//                      This group, Selected pages, Pages with open comments,
//                      each with its page count; Run checks after (local)
//   RecaptureStatus    beside it: selection mode's action, or the running
//                      job ("Recapturing 3 of 12" and Cancel), or the pages
//                      that failed
//   RecaptureSection   the same in the phone's More menu, with an inline
//                      page list for Selected pages
//   RecaptureCommand   no agent connected: the command that does it from
//                      the project folder, with Copy
//   RecapturePageMark  a page's state in the sidebar, RecaptureBadge on its card
// On a local board this machine captures; on a hosted board a connected
// machine takes the job. Without one, a choice shows the command instead.

import { useContext, useState } from 'react'
import { Camera, Check, Copy, ListChecks, TriangleAlert, X } from 'lucide-react'
import { cn } from '../lib/utils'
import {
  Button,
  Dialog,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  IconButton,
  Spinner,
  Tooltip,
} from '../components/ui'
import { jobActive, jobStatus, pageCount, recaptureCommand, recaptureLabel } from '../lib/recapture'
import { CardTip } from './CardTip'
import { RecaptureContext } from './recaptureContext'

// What a choice does: a job or a capture, the command when nobody can take
// one, or selection mode for an empty "Selected pages".
export function chooseScope(recapture, scope, { checks = false, seo = true, enterSelection = null } = {}) {
  if (scope.id === 'selected' && !scope.pages.length) return enterSelection?.(checks, seo)
  if (!scope.pages.length) return null
  if (recapture.mode === 'hosted' && !recapture.agents.length) return recapture.showCommand(scope)
  return recapture.start(scope.pages, { checks, seo, all: scope.id === 'all' })
}

// The one line under the menu's title: why the choices are what they are.
function menuNote(recapture, blocked) {
  if (recapture.mode !== 'hosted') return blocked || 'Captures desktop & phone screenshots, live HTML and link checks on this machine.'
  if (recapture.job && jobActive(recapture.job)) return jobStatus(recapture.job)
  if (recapture.otherBoard) return `A recapture is running on board "${recapture.otherBoard.board}".`
  if (recapture.unavailable) return 'Could not check for connected agents.'
  if (!recapture.loaded) return 'Checking for connected agents…'
  if (!recapture.agents.length) return 'No capture runner is connected. Pick pages to get the CLI command.'
  const names = recapture.agents.map((agent) => `"${agent.name}"`).join(', ')
  return `Connected: ${names}. Captures screenshots (and checks if enabled) and pushes here.`
}

function menuDisabled(recapture, blocked) {
  const running = recapture.mode === 'hosted' && (jobActive(recapture.job) || Boolean(recapture.otherBoard))
  return !recapture.loaded || Boolean(blocked) || recapture.starting || (running && recapture.job?.state !== 'queued')
}

export function RecaptureMenu({ recapture, scopes, blocked = null, boxed = '', enterSelection }) {
  const [checks, setChecks] = useState(false)
  const [seo, setSeo] = useState(true)
  const off = menuDisabled(recapture, blocked)
  const note = menuNote(recapture, blocked)
  return (
    <DropdownMenu>
      {/* Disabled while this machine's capture or a board job runs (the tooltip says which). */}
      <Tooltip content={blocked || 'Recapture pages'} side="bottom">
        <DropdownMenuTrigger asChild disabled={Boolean(blocked)}>
          <Button
            variant="ghost"
            size="icon-sm"
            className={cn('shrink-0', boxed)}
            aria-label="Recapture"
            data-sw-capture="true"
            data-sw-recapture-menu="true"
          >
            <Camera size={16} aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
      </Tooltip>
      <DropdownMenuContent
        align="start"
        className="w-72"
        onCloseAutoFocus={(event) => {
          event.preventDefault()
          document.querySelector('[data-sw-canvas]')?.focus({ preventScroll: true })
        }}
        data-sw-recapture-content="true"
      >
        <DropdownMenuLabel>Recapture</DropdownMenuLabel>
        {note ? (
          <p className="px-2 pb-1.5 text-xs text-muted" data-sw-recapture-note="true">
            {note}
          </p>
        ) : null}
        {recapture.unavailable ? (
          <DropdownMenuItem
            data-sw-recapture-retry
            onSelect={(e) => {
              e.preventDefault()
              recapture.retry()
            }}
          >
            Try again
          </DropdownMenuItem>
        ) : null}
        {scopes.map((scope) => {
          const empty = scope.id !== 'selected' && !scope.pages.length
          return (
            <DropdownMenuItem
              key={scope.id}
              disabled={off || empty}
              onSelect={() => chooseScope(recapture, scope, { checks, seo, enterSelection })}
              data-sw-recapture-scope={scope.id}
              data-sw-recapture-count={scope.pages.length}
            >
              {scope.id === 'selected' && !scope.pages.length ? <ListChecks size={15} aria-hidden="true" /> : null}
              <span className="min-w-0 flex-1 truncate">
                {scope.id === 'selected' && !scope.pages.length ? 'Select pages...' : scope.label}
              </span>
              <span className="tabular shrink-0 text-xs text-muted">{scope.pages.length || (scope.id === 'selected' ? '' : 0)}</span>
            </DropdownMenuItem>
          )
        })}
        {recapture.canRecheck ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              onSelect={(event) => {
                event.preventDefault()
                setChecks((value) => !value)
              }}
              role="menuitemcheckbox"
              aria-checked={checks}
              data-sw-recapture-checks={checks ? 'on' : 'off'}
            >
              <Tick on={checks} className="[&_svg]:!text-accent-fg" />
              Run checks after
            </DropdownMenuItem>
            {checks ? (
              <DropdownMenuItem
                onSelect={(event) => {
                  event.preventDefault()
                  setSeo((value) => !value)
                }}
                role="menuitemcheckbox"
                aria-checked={seo}
                className="pl-7 text-xs text-muted"
                data-sw-recapture-seo={seo ? 'on' : 'off'}
              >
                <Tick on={seo} className="[&_svg]:!text-accent-fg" />
                Include SEO checks
              </DropdownMenuItem>
            ) : null}
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

// Failed pages, by title, for a tooltip.
const failedLines = (job, titleOf) =>
  Object.entries(job?.pages || {})
    .filter(([, page]) => page.state === 'failed')
    .slice(0, 8)
    .map(([id, page]) => `${titleOf(id)}: ${page.error || 'Not captured'}`)

export function RecaptureStatus({ recapture, titleOf = (id) => id, touch = false }) {
  const size = touch ? 'touch' : 'xs'
  if (recapture.selecting) {
    const count = recapture.selected.size
    return (
      <span className="flex shrink-0 items-center gap-1.5 text-xs whitespace-nowrap text-muted" data-sw-recapture-selecting={count}>
        <span className="tabular">{count ? `${pageCount(count)} selected` : 'Tick pages in the sidebar'}</span>
        <Button
          size={size}
          variant="default"
          disabled={!count || recapture.starting}
          onClick={() => recapture.choose([...recapture.selected])}
          data-sw-recapture-selected="true"
        >
          {recaptureLabel(count)}
        </Button>
        <Button size={size} variant="ghost" onClick={() => recapture.setSelecting(false)} data-sw-recapture-select-cancel="true">
          Cancel
        </Button>
      </span>
    )
  }
  const job = recapture.job
  if (recapture.mode !== 'hosted' || !job) return null
  const active = jobActive(job)
  const failed = !active && (job.failed > 0 || job.state === 'expired')
  const text = jobStatus(job)
  return (
    <span
      className={cn('flex shrink-0 items-center gap-1 text-xs whitespace-nowrap', failed ? 'text-bad' : 'text-muted')}
      role="status"
      data-sw-recapture-status={job.state}
      data-sw-recapture-done={job.done}
      data-sw-recapture-total={job.total}
    >
      {active ? (
        <Spinner size={12} />
      ) : failed ? (
        <TriangleAlert size={13} aria-hidden="true" />
      ) : (
        <Check size={13} className="text-ok" aria-hidden="true" />
      )}
      {failed && job.failed ? (
        <Tooltip content={failedLines(job, titleOf).join('\n') || text} side="bottom">
          <span tabIndex={0} className="tabular font-medium outline-none focus-visible:outline-2 focus-visible:outline-accent">
            {text}
          </span>
        </Tooltip>
      ) : (
        <span className="tabular">{text}</span>
      )}
      {active ? (
        <Button
          size={size}
          variant="ghost"
          className="px-1.5"
          disabled={recapture.cancelling}
          onClick={recapture.cancel}
          data-sw-recapture-cancel="true"
        >
          Cancel
        </Button>
      ) : (
        <IconButton
          size={touch ? 'icon' : 'icon-xs'}
          variant="ghost"
          label="Dismiss"
          onClick={recapture.dismiss}
          data-sw-recapture-dismiss="true"
        >
          <X size={13} aria-hidden="true" />
        </IconButton>
      )}
    </span>
  )
}

// The phone's More menu: the same choices as buttons, the status, and an
// inline list of pages for "Selected pages".
export function RecaptureSection({ recapture, scopes, groups = [], blocked = null, onDone = () => {} }) {
  const [picking, setPicking] = useState(false)
  const [checks, setChecks] = useState(false)
  const off = menuDisabled(recapture, blocked)
  const note = menuNote(recapture, blocked)
  const pick = async (scope) => {
    if (scope.id === 'selected' && !scope.pages.length) return setPicking(true)
    // The menu closes first: what comes next (the status, or the command's dialog) shows on the board.
    onDone()
    await chooseScope(recapture, scope, { checks })
  }
  if (picking) {
    const count = recapture.selected.size
    return (
      <div className="space-y-2" data-sw-recapture-picker="true">
        <p className="text-xs text-muted">Tick the pages to recapture.</p>
        <ul className="max-h-72 space-y-0.5 overflow-y-auto">
          {groups.flatMap((group) =>
            group.pages.map((page) => {
              const on = recapture.selected.has(page.id)
              return (
                <li key={page.id}>
                  <button
                    type="button"
                    role="checkbox"
                    aria-checked={on}
                    className="flex h-11 w-full items-center gap-3 rounded-md px-2 text-left text-sm text-fg hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-accent"
                    onClick={() => recapture.toggle(page.id)}
                    data-sw-recapture-pick={page.id}
                  >
                    <Tick on={on} />
                    <span className="min-w-0 flex-1 truncate">{page.title}</span>
                    <span className="shrink-0 text-xs text-faint">{group.group}</span>
                  </button>
                </li>
              )
            }),
          )}
        </ul>
        <div className="flex gap-2">
          <Button
            size="touch"
            variant="ghost"
            className="flex-1"
            onClick={() => {
              setPicking(false)
              recapture.setSelecting(false)
            }}
          >
            Back
          </Button>
          <Button
            size="touch"
            variant="default"
            className="flex-1"
            disabled={!count || off}
            onClick={async () => {
              const pages = [...recapture.selected]
              setPicking(false)
              await pick({ id: 'selected', label: 'Selected pages', pages })
            }}
            data-sw-recapture-selected="true"
          >
            {recaptureLabel(count)}
          </Button>
        </div>
      </div>
    )
  }
  return (
    <div className="space-y-2" data-sw-recapture-section="true">
      {note ? (
        <p className="text-xs text-muted" data-sw-recapture-note="true">
          {note}
        </p>
      ) : null}
      {recapture.unavailable ? (
        <Button size="touch" onClick={() => recapture.retry()}>
          Try again
        </Button>
      ) : null}
      {recapture.job ? <RecaptureStatus recapture={recapture} touch /> : null}
      <div className="grid grid-cols-1 gap-1.5">
        {scopes.map((scope) => {
          const pickList = scope.id === 'selected' && !scope.pages.length
          return (
            <Button
              key={scope.id}
              size="touch"
              variant="secondary"
              className="w-full justify-between"
              disabled={off || (!pickList && !scope.pages.length)}
              onClick={() => (pickList ? setPicking(true) : pick(scope))}
              data-sw-recapture-scope={scope.id}
              data-sw-recapture-count={scope.pages.length}
            >
              <span className="inline-flex min-w-0 items-center gap-2">
                <Camera size={15} aria-hidden="true" className="shrink-0" />
                <span className="truncate">{pickList ? 'Select pages...' : scope.label}</span>
              </span>
              <span className="tabular shrink-0 text-xs text-muted">{pickList ? '' : scope.pages.length}</span>
            </Button>
          )
        })}
      </div>
      {recapture.canRecheck ? (
        <button
          type="button"
          role="checkbox"
          aria-checked={checks}
          className="flex h-11 w-full items-center gap-3 rounded-md px-2 text-left text-sm text-fg hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-accent"
          onClick={() => setChecks((value) => !value)}
          data-sw-recapture-checks={checks ? 'on' : 'off'}
        >
          <Tick on={checks} />
          Run checks after
        </button>
      ) : null}
    </div>
  )
}

function Tick({ on, className }) {
  return (
    <span
      className={cn(
        'inline-flex h-4 w-4 shrink-0 items-center justify-center rounded border',
        on ? 'border-accent bg-accent text-accent-fg' : 'border-line-strong bg-surface',
        className,
      )}
      aria-hidden="true"
    >
      {on ? <Check size={12} /> : null}
    </span>
  )
}

// No agent connected: the command for the chosen pages, ready to copy.
export function RecaptureCommand({ recapture, boardId, origin, wide }) {
  const [copied, setCopied] = useState(false)
  const shown = recapture.command
  const command = shown ? recaptureCommand({ origin, board: boardId, pages: shown.pages }) : ''
  return (
    <Dialog
      open={Boolean(shown)}
      onClose={() => {
        setCopied(false)
        recapture.showCommand(null)
      }}
      title={shown ? recaptureLabel(shown.pages.length) : 'Recapture'}
      footer={
        <Button size={wide ? 'md' : 'touch'} onClick={() => recapture.showCommand(null)}>
          Close
        </Button>
      }
    >
      <div className="space-y-3 p-5 text-sm" data-sw-recapture-command-dialog="true">
        <p className="text-muted">No capture runner is connected. Run this in the project folder to capture these pages and push them:</p>
        <div className="flex items-start gap-2 rounded-md border border-line bg-surface-2 p-2">
          <code className="min-w-0 flex-1 font-mono text-xs break-all text-fg" data-sw-recapture-command="true">
            {command}
          </code>
          <Button
            size={wide ? 'xs' : 'touch'}
            variant="ghost"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(command)
                setCopied(true)
              } catch {
                setCopied(false)
              }
            }}
            aria-label="Copy the command"
            data-sw-recapture-copy="true"
          >
            {copied ? <Check size={12} className="text-ok" aria-hidden="true" /> : <Copy size={12} aria-hidden="true" />}
            {copied ? 'Copied' : 'Copy'}
          </Button>
        </div>
        <p className="text-xs text-muted">
          Or keep <code className="font-mono">shapewall watch --remote</code> running there with a token that may push, and the board
          recaptures by itself.
        </p>
      </div>
    </Dialog>
  )
}

const pageStateLabel = (entry) =>
  entry.state === 'failed'
    ? `Recapture failed: ${entry.error || 'Not captured'}`
    : entry.state === 'capturing'
      ? 'Capturing'
      : 'Waiting to capture'

// A page's recapture state in the sidebar row.
export function RecapturePageMark({ pageId }) {
  const recapture = useContext(RecaptureContext)
  const entry = recapture?.pageStates?.get(pageId)
  if (!entry) return null
  const failed = entry.state === 'failed'
  return (
    <span
      className={cn('inline-flex shrink-0', failed ? 'text-bad' : 'text-accent')}
      title={failed ? entry.error || 'Not captured' : undefined}
      data-sw-recapture-page={pageId}
      data-sw-recapture-page-state={entry.state}
    >
      {failed ? <TriangleAlert size={13} aria-hidden="true" /> : <Spinner size={11} />}
      <span className="sr-only">{pageStateLabel(entry)}</span>
    </span>
  )
}

// The same on a page's card header.
export function RecaptureBadge({ state }) {
  if (!state) return null
  const failed = state.state === 'failed'
  return (
    <CardTip content={pageStateLabel(state)}>
      <span
        tabIndex={-1}
        className={cn(
          'pointer-events-auto inline-flex h-5 shrink-0 items-center gap-1 rounded-full px-1.5 text-[10px] leading-4 font-semibold',
          failed ? 'bg-bad/10 text-bad' : 'bg-accent/10 text-accent',
        )}
        data-sw-recapture-badge={state.state}
      >
        {failed ? <TriangleAlert size={10} aria-hidden="true" /> : <Spinner size={9} />}
        <span className="sr-only @min-[220px]:not-sr-only">
          {failed ? 'Failed' : state.state === 'capturing' ? 'Capturing' : 'Waiting'}
        </span>
      </span>
    </CardTip>
  )
}

// The sidebar's tick box in selection mode.
export { Tick as RecaptureTick }
