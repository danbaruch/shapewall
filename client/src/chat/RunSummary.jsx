// The run summary after an agent turn that changed something: the files
// (+/- counts, each opening its diff), the commit or pull request, the
// comments it resolved, "Recapture to verify", and Undo where the server
// can undo it safely (src/agent/turn-changes.js). Undo is for the owner,
// asks first, and the server checks again.

import { useState } from 'react'
import {
  CheckCircle2,
  ChevronRight,
  CloudUpload,
  Copy,
  ExternalLink,
  FileMinus,
  FilePen,
  FilePlus,
  FolderOpen,
  GitBranch,
  GitCommitHorizontal,
  GitMerge,
  GitPullRequest,
  HardDrive,
  RefreshCw,
  Trash2,
  Undo2,
} from 'lucide-react'
import { useHostedPush } from './hostedPermissions.js'
import { Badge, Button, Dialog, Tooltip } from '../components/ui'
import { cn, safeHttpUrl } from '../lib/utils'
import { DiffView } from './DiffCards'
import { RefChip, useRefs } from './RefChip'
import { resolveToken } from './refs'

const STATUS = {
  added: { icon: FilePlus, text: 'Added', tone: 'text-ok' },
  deleted: { icon: FileMinus, text: 'Deleted', tone: 'text-bad' },
  modified: { icon: FilePen, text: 'Changed', tone: 'text-muted' },
}
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`

// After Undo or Discard of a branch: deleted, or kept and why (src/agent/branch-mode.js keptText).
function keptBranchText(undone) {
  const kept = undone.kept
  if (!kept) return `Deleted the branch ${undone.branch}.`
  if (kept.reason === 'in_use') return `Kept branch ${undone.branch}: it is checked out in ${kept.dir}.`
  if (kept.reason === 'moved') return `Kept branch ${undone.branch}: it moved on from the agent's commit.`
  return `Kept branch ${undone.branch}: could not check whether it is in use.`
}

function FileRow({ file, touch }) {
  const [open, setOpen] = useState(false)
  const status = STATUS[file.status] || STATUS.modified
  const Icon = status.icon
  const canOpen = Boolean(file.diff)
  const counts =
    file.added !== null && file.added !== undefined ? (
      <span className="shrink-0 font-mono text-caption tabular-nums">
        <span className="text-ok">+{file.added}</span> <span className="text-bad">-{file.removed}</span>
      </span>
    ) : (
      <span className="shrink-0 text-caption text-faint">{file.hidden ? 'diff hidden' : file.binary ? 'binary' : ''}</span>
    )
  const row = (
    <>
      {canOpen ? (
        <ChevronRight
          size={12}
          className={cn('shrink-0 text-faint transition-transform duration-(--motion-fast)', open && 'rotate-90')}
          aria-hidden="true"
        />
      ) : (
        <span className="w-3 shrink-0" aria-hidden="true" />
      )}
      <Icon size={12} className={cn('shrink-0', status.tone)} aria-label={status.text} />
      <span className="min-w-0 flex-1 truncate text-left font-mono text-caption text-fg">{file.path}</span>
      {counts}
    </>
  )
  return (
    <li data-sw-chat-summary-file={file.path} data-status={file.status}>
      {canOpen ? (
        <button
          type="button"
          className={cn(
            'flex w-full items-center gap-1.5 rounded px-1 text-left hover:bg-surface-2 focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none',
            touch ? 'min-h-11' : 'min-h-7',
          )}
          aria-expanded={open}
          aria-label={`${status.text} ${file.path}${file.added !== null ? `, ${file.added} added, ${file.removed} removed` : ''}. ${open ? 'Hide' : 'Show'} the diff`}
          onClick={() => setOpen((value) => !value)}
          data-sw-chat-summary-toggle={file.path}
        >
          {row}
        </button>
      ) : (
        <div className={cn('flex items-center gap-1.5 px-1', touch ? 'min-h-11' : 'min-h-7')}>{row}</div>
      )}
      {open ? (
        // The row above already names the file and its counts: the diff's own header line steps aside.
        <div className="pb-1 pl-5 [&_[data-sw-chat-diff]>p:first-child]:hidden">
          <DiffView diff={file.diff} />
        </div>
      ) : null}
    </li>
  )
}

// Agent branch mode: the turn's fix waits on a branch of its own. The owner
// brings it into the checkout (Apply), opens its folder, copies its name or
// discards it. Apply stops with an explanation on a conflict and changes nothing.
function BranchActions({ message, summary, owner, touch, onBranch }) {
  const branch = summary.branch
  const [busy, setBusy] = useState(null)
  const [error, setError] = useState(null)
  const [note, setNote] = useState(null)
  const [confirming, setConfirming] = useState(false)
  const size = touch ? 'touch' : 'sm'
  const run = async (action) => {
    setBusy(action)
    setError(null)
    setNote(null)
    try {
      const result = await onBranch(message.id, branch.id, action)
      if (action === 'open') setNote(result?.opened ? 'Opened the folder.' : `The folder: ${result?.folder || 'unknown'}`)
      if (action === 'discard') setConfirming(false)
    } catch (failure) {
      setError(failure.message || 'That did not work.')
    } finally {
      setBusy(null)
    }
  }
  const copy = async () => {
    setError(null)
    try {
      await navigator.clipboard.writeText(branch.name)
      setNote('Copied the branch name.')
    } catch {
      setNote(`The branch: ${branch.name}`)
    }
  }
  const ready = branch.state === 'ready' && !summary.undone
  return (
    <div className="space-y-1 border-t border-line px-2.5 py-1.5 text-caption text-muted" data-sw-chat-branch={branch.state}>
      <p className="flex min-w-0 items-center gap-1.5">
        <GitBranch size={12} className="shrink-0" aria-hidden="true" />
        <span className="min-w-0 truncate">
          {branch.state === 'applied' ? 'Applied from ' : branch.state === 'ready' ? 'Fix ready on branch ' : 'Branch '}
          <span className="font-mono text-fg" data-sw-chat-branch-name={branch.name}>
            {branch.name}
          </span>
          {branch.commit ? (
            <>
              , commit <span className="font-mono text-fg">{branch.commit.slice(0, 7)}</span>
            </>
          ) : null}
        </span>
      </p>
      {ready ? <p>Your checkout is untouched until you apply it. Uncommitted changes in your checkout were not carried over.</p> : null}
      {branch.state === 'applied' && branch.applied ? (
        <p data-sw-chat-branch-applied={branch.applied.mode}>
          {branch.applied.mode === 'fast-forward' ? 'Fast-forwarded your checkout.' : 'Merged into your checkout.'}{' '}
          {branch.applied.kept
            ? `${keptBranchText({ branch: branch.name, kept: branch.applied.kept })} Its folder is gone.`
            : 'The branch and its folder are gone.'}
        </p>
      ) : null}
      {ready ? (
        <div className={cn('gap-1.5 pt-0.5', touch ? 'grid grid-cols-2' : 'flex flex-wrap')}>
          {owner && onBranch ? (
            <Tooltip content="Merges this agent branch into your current working folder and stops safely if there is a conflict.">
              <Button
                size={size}
                variant="default"
                disabled={Boolean(busy)}
                onClick={() => run('apply')}
                data-sw-chat-branch-apply={branch.id}
              >
                <GitMerge size={13} aria-hidden="true" /> {busy === 'apply' ? 'Applying…' : 'Apply to my checkout'}
              </Button>
            </Tooltip>
          ) : null}
          {owner && onBranch ? (
            <Tooltip content="Opens the agent's isolated branch worktree folder on your computer.">
              <Button
                size={size}
                variant="secondary"
                disabled={Boolean(busy)}
                onClick={() => run('open')}
                data-sw-chat-branch-open={branch.id}
              >
                <FolderOpen size={13} aria-hidden="true" /> Open folder
              </Button>
            </Tooltip>
          ) : null}
          <Button size={size} variant="secondary" onClick={copy} data-sw-chat-branch-copy={branch.name}>
            <Copy size={13} aria-hidden="true" /> Copy branch name
          </Button>
          {owner && onBranch ? (
            <Tooltip content="Deletes this agent branch and its worktree without touching your working folder.">
              <Button
                size={size}
                variant="ghost"
                className="text-muted"
                disabled={Boolean(busy)}
                onClick={() => {
                  setError(null)
                  setConfirming(true)
                }}
                data-sw-chat-branch-discard={branch.id}
              >
                <Trash2 size={13} aria-hidden="true" /> Discard
              </Button>
            </Tooltip>
          ) : null}
        </div>
      ) : null}
      <p className="sr-only" aria-live="polite">
        {note || ''}
      </p>
      {note ? <p data-sw-chat-branch-note="true">{note}</p> : null}
      {error && !confirming ? (
        <p role="alert" className="text-bad" data-sw-chat-branch-error="true">
          {error}
        </p>
      ) : null}
      {ready ? (
        <Dialog
          open={confirming}
          onClose={busy ? () => {} : () => setConfirming(false)}
          title="Discard the agent’s branch?"
          description={`This deletes the branch ${branch.name}, its commit and its folder. Your own checkout is not touched.`}
          wrapDescription
          footer={
            <>
              <Button size={touch ? 'touch' : 'md'} variant="secondary" onClick={() => setConfirming(false)} disabled={Boolean(busy)}>
                Cancel
              </Button>
              <Button
                size={touch ? 'touch' : 'md'}
                variant="danger"
                onClick={() => run('discard')}
                disabled={Boolean(busy)}
                data-sw-chat-branch-discard-confirm="true"
              >
                <Trash2 size={14} aria-hidden="true" /> {busy === 'discard' ? 'Discarding…' : 'Discard branch'}
              </Button>
            </>
          }
        >
          {error ? (
            <p role="alert" className="px-4 pb-1 text-ui text-bad">
              {error}
            </p>
          ) : null}
        </Dialog>
      ) : null}
    </div>
  )
}

// A hosted board: the fix was made on the agent's machine, on a branch of
// its own (src/remote/agent-fix.js). Nothing here applies or undoes it: the
// board says where it is, whether it was pushed, and links the pull request.
function RemoteBranch({ summary, touch }) {
  const branch = summary.branch
  const [note, setNote] = useState(null)
  // Held: an edit in it went without asking, so it is pushed only once
  // someone has looked at its whole diff ("Push this fix").
  const push = useHostedPush()
  const [asking, setAsking] = useState(false)
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(branch.name)
      setNote('Copied the branch name.')
    } catch {
      setNote(`The branch: ${branch.name}`)
    }
  }
  return (
    <div className="space-y-1.5 border-t border-line px-2.5 py-2 text-caption text-muted" data-sw-chat-remote-branch={branch.name}>
      {/* The name gets the full width (a branch name is long); its Copy button sits under it. */}
      <div className="flex min-w-0 flex-col gap-1.5">
        <p className="flex min-w-0 items-start gap-1.5">
          <GitBranch size={12} className="mt-0.5 shrink-0" aria-hidden="true" />
          <span className="min-w-0 break-words">
            Fix ready on branch{' '}
            <span className="font-mono break-all text-fg" data-sw-chat-branch-name={branch.name}>
              {branch.name}
            </span>
            {branch.commit ? (
              <>
                , commit <span className="font-mono text-fg">{branch.commit.slice(0, 7)}</span>
              </>
            ) : null}
          </span>
        </p>
        <Button
          size={touch ? 'touch' : 'sm'}
          variant="secondary"
          className={cn('shrink-0', !touch && 'self-start')}
          onClick={copy}
          data-sw-chat-branch-copy={branch.name}
        >
          <Copy size={13} aria-hidden="true" /> Copy branch name
        </Button>
      </div>
      <p className="flex items-start gap-1.5" data-sw-chat-branch-pushed={branch.pushed ? 'true' : 'false'}>
        {branch.pushed ? (
          <CloudUpload size={12} className="mt-0.5 shrink-0" aria-hidden="true" />
        ) : (
          <HardDrive size={12} className="mt-0.5 shrink-0" aria-hidden="true" />
        )}
        <span className="min-w-0">
          {branch.pushed
            ? `Pushed to ${branch.remote || 'the remote'}`
            : branch.held
              ? "On the agent's machine, not pushed: its edits went without asking, so someone has to look at the whole diff first"
              : "On the agent's machine, not pushed"}
          {branch.baseName ? `. Made from ${branch.baseName}.` : '.'}
        </span>
      </p>
      {branch.held && push ? (
        <Tooltip content="Pushes the reviewed branch from the agent's computer to your git remote.">
          <Button
            size={touch ? 'touch' : 'sm'}
            variant="secondary"
            className={cn('shrink-0', !touch && 'self-start')}
            disabled={asking}
            onClick={async () => {
              setAsking(true)
              try {
                await push(branch.commit)
              } finally {
                setAsking(false)
              }
            }}
            data-sw-chat-branch-push={branch.name}
          >
            <CloudUpload size={13} aria-hidden="true" /> Push this fix
          </Button>
        </Tooltip>
      ) : null}
      {summary.pr?.url && (summary.pr.link === false || !safeHttpUrl(summary.pr.url)) ? (
        <p className="flex items-start gap-1.5" data-sw-chat-summary-pr-text="true">
          <GitPullRequest size={12} className="mt-0.5 shrink-0" aria-hidden="true" />
          <span className="min-w-0 break-all">Pull request: {summary.pr.url}</span>
        </p>
      ) : summary.pr?.url ? (
        <p className="flex items-center gap-1.5">
          <GitPullRequest size={12} className="shrink-0" aria-hidden="true" />
          <a
            href={safeHttpUrl(summary.pr.url)}
            target="_blank"
            rel="noreferrer noopener"
            className={cn('inline-flex min-w-0 items-center gap-1 text-accent underline underline-offset-2', touch && 'min-h-11')}
            data-sw-chat-summary-pr="true"
          >
            <span className="truncate">Pull request {summary.pr.number ? `#${summary.pr.number}` : summary.pr.url.split('/').pop()}</span>
            <ExternalLink size={11} className="shrink-0" aria-hidden="true" />
          </a>
        </p>
      ) : null}
      <p className="sr-only" aria-live="polite">
        {note || ''}
      </p>
      {note ? <p data-sw-chat-branch-note="true">{note}</p> : null}
    </div>
  )
}

function UndoDialog({ open, summary, busy, error, onCancel, onConfirm, touch }) {
  const branch = summary.undo?.kind === 'branch'
  // Agent branch mode, after Apply: Undo reverts what Apply brought in.
  const revert = summary.undo?.kind === 'agent-branch'
  // Only the files the agent edited itself; others that changed meanwhile stay (turn-changes.js).
  const undoable = (summary.files || []).filter((file) => !file.outside)
  const count = summary.undo?.files ?? undoable.length
  const others = summary.undo?.others || 0
  const kept = others
    ? ` ${plural(others, 'other changed file')} ${others === 1 ? 'was' : 'were'} not edited by the agent itself and ${others === 1 ? 'stays' : 'stay'} as ${others === 1 ? 'it is' : 'they are'}.`
    : ''
  return (
    <Dialog
      open={open}
      onClose={busy ? () => {} : onCancel}
      title={branch ? 'Delete the agent’s branch?' : revert ? 'Revert the applied branch?' : 'Undo the agent’s change?'}
      description={
        revert
          ? `This adds a commit that reverts ${summary.branch?.name || 'the branch'} in your checkout. Nothing changes if your checkout moved on or has uncommitted changes.`
          : branch
            ? `This deletes the branch ${summary.undo.branch} and the agent's commit on it. Your own checkout is not touched.`
            : count === 1
              ? `This puts 1 file back the way it was before this answer. Nothing is undone if it changed since.${kept}`
              : `This puts ${plural(count, 'file')} back the way they were before this answer. Nothing is undone if any of them changed since.${kept}`
      }
      wrapDescription
      footer={
        <>
          <Button size={touch ? 'touch' : 'md'} variant="secondary" onClick={onCancel} disabled={busy}>
            Cancel
          </Button>
          <Button size={touch ? 'touch' : 'md'} variant="danger" onClick={onConfirm} disabled={busy} data-sw-chat-undo-confirm="true">
            <Undo2 size={14} aria-hidden="true" /> {busy ? 'Undoing…' : branch ? 'Delete branch' : revert ? 'Revert' : 'Undo change'}
          </Button>
        </>
      }
    >
      <div className="space-y-2 px-4 pb-1">
        {!branch && !revert && undoable.length ? (
          <ul className="max-h-48 space-y-0.5 overflow-y-auto font-mono text-caption text-muted">
            {undoable.map((file) => (
              <li key={file.path} className="truncate">
                {file.status === 'added' ? 'remove ' : file.status === 'deleted' ? 'restore ' : 'revert '}
                {file.path}
              </li>
            ))}
          </ul>
        ) : null}
        {error ? (
          <p role="alert" className="text-ui text-bad" data-sw-chat-undo-error="true">
            {error}
          </p>
        ) : null}
      </div>
    </Dialog>
  )
}

export default function RunSummary({ message, owner = false, touch = false, onUndo = null, onBranch = null, onRecapture = null }) {
  const summary = message.summary
  const refs = useRefs()
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [recaptured, setRecaptured] = useState(false)
  if (!summary) return null
  const files = summary.files || []
  const undone = summary.undone
  // A hosted board's fix: on a branch on the agent's machine. Nothing in
  // the board's own captures changed, and nothing is applied or undone here.
  const remote = summary.kind === 'remote-branch' && Boolean(summary.branch?.name)
  if (remote) onRecapture = null
  const waiting = summary.branch?.state === 'ready'
  const canUndo = Boolean(owner && onUndo && summary.undo?.available && !undone && !waiting)
  // Files changed during the turn but not by the agent's own edits: Undo leaves them as they are (turn-changes.js).
  const outside = summary.undo?.kind === 'files' ? files.filter((file) => file.outside).length : 0
  const outsideLine =
    outside && undone?.kind === 'files'
      ? `Not undone: ${plural(outside, 'file')} changed outside the agent.`
      : outside && canUndo
        ? `Undo leaves ${plural(outside, 'file')} changed outside the agent as ${outside === 1 ? 'it is' : 'they are'}.`
        : null
  const resolved = (summary.resolved || []).map((id) => resolveToken(refs?.index, 'comment', id) || { id, plain: true })
  const commit = summary.branch?.name ? null : summary.commit
  const short = commit?.sha ? commit.sha.slice(0, 7) : null
  const head =
    files.length || summary.more
      ? `Changed ${plural(files.length + (summary.more || 0), 'file')}`
      : commit
        ? 'Made a commit'
        : resolved.length
          ? `Resolved ${plural(resolved.length, 'comment')}`
          : 'Done'
  const confirm = async () => {
    setBusy(true)
    setError(null)
    try {
      await onUndo(message.id)
      setConfirming(false)
    } catch (failure) {
      setError(failure.message || 'The change was not undone.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <section
      className={cn('overflow-hidden rounded-lg border bg-surface text-ui', undone ? 'border-line opacity-90' : 'border-line shadow-card')}
      aria-label="What this answer changed"
      data-sw-chat-summary={summary.kind || 'files'}
      data-undone={undone ? 'true' : undefined}
    >
      <header className="flex items-center gap-2 border-b border-line bg-surface-2/60 px-2.5 py-1.5">
        <CheckCircle2 size={13} className={cn('shrink-0', undone ? 'text-faint' : 'text-ok')} aria-hidden="true" />
        <span className="min-w-0 flex-1 truncate font-medium text-fg">{head}</span>
        {summary.added || summary.removed ? (
          <span
            className="shrink-0 font-mono text-caption tabular-nums"
            aria-label={`${summary.added} lines added, ${summary.removed} removed`}
          >
            <span className="text-ok">+{summary.added}</span> <span className="text-bad">-{summary.removed}</span>
          </span>
        ) : null}
        {undone ? (
          <Badge tone="neutral" data-sw-chat-summary-undone="true">
            Undone
          </Badge>
        ) : null}
      </header>
      {files.length ? (
        <ul className="px-1.5 py-1" aria-label="Changed files">
          {files.map((file) => (
            <FileRow key={file.path} file={file} touch={touch} />
          ))}
          {summary.more ? <li className="px-1 py-1 text-caption text-muted">and {plural(summary.more, 'more file')}</li> : null}
        </ul>
      ) : null}
      {remote ? <RemoteBranch summary={summary} touch={touch} /> : null}
      {!remote && (commit || summary.pr || resolved.length) ? (
        <div className="space-y-1 border-t border-line px-2.5 py-1.5 text-caption text-muted">
          {commit ? (
            <p className="flex min-w-0 items-center gap-1.5" data-sw-chat-summary-commit={short}>
              {commit.branch ? (
                <GitBranch size={12} className="shrink-0" aria-hidden="true" />
              ) : (
                <GitCommitHorizontal size={12} className="shrink-0" aria-hidden="true" />
              )}
              <span className="min-w-0 truncate">
                {commit.branch ? (
                  <>
                    Branch <span className="font-mono text-fg">{commit.branch}</span>,{' '}
                  </>
                ) : null}
                commit <span className="font-mono text-fg">{short}</span>
                {commit.commits?.[0]?.subject ? <> · {commit.commits[0].subject}</> : null}
              </span>
            </p>
          ) : null}
          {summary.pr?.url && (summary.pr.link === false || !safeHttpUrl(summary.pr.url)) ? (
            <p className="flex items-start gap-1.5" data-sw-chat-summary-pr-text="true">
              <GitPullRequest size={12} className="mt-0.5 shrink-0" aria-hidden="true" />
              <span className="min-w-0 break-all">Pull request: {summary.pr.url}</span>
            </p>
          ) : summary.pr?.url ? (
            <p className="flex items-center gap-1.5">
              <GitPullRequest size={12} className="shrink-0" aria-hidden="true" />
              <a
                href={safeHttpUrl(summary.pr.url)}
                target="_blank"
                rel="noreferrer noopener"
                className="inline-flex min-w-0 items-center gap-1 text-accent underline underline-offset-2"
                data-sw-chat-summary-pr="true"
              >
                <span className="truncate">Pull request {summary.pr.url.split('/').pop()}</span>
                <ExternalLink size={11} className="shrink-0" aria-hidden="true" />
              </a>
            </p>
          ) : null}
          {resolved.length ? (
            <p className="flex flex-wrap items-center gap-1" data-sw-chat-summary-resolved={resolved.length}>
              <span>Resolved</span>
              {resolved.map((ref) => (ref.plain ? <span key={ref.id}>#{ref.id}</span> : <RefChip key={ref.id} item={ref} />))}
            </p>
          ) : null}
        </div>
      ) : null}
      {summary.branch?.id && summary.branch?.name ? (
        <BranchActions message={message} summary={summary} owner={owner} touch={touch} onBranch={onBranch} />
      ) : null}
      {(onRecapture && files.length && !undone && !waiting) ||
      canUndo ||
      (owner && summary.undo && !summary.undo.available && !undone) ||
      undone ? (
        <footer className="space-y-1 border-t border-line px-2.5 py-1.5">
          {(onRecapture && files.length && !undone && !waiting) || canUndo ? (
            <div className={cn('gap-1.5', touch ? 'grid grid-cols-2' : 'flex flex-wrap')}>
              {onRecapture && files.length && !undone && !waiting ? (
                <Tooltip content="Takes fresh screenshots of the affected pages so you can visually verify the fix.">
                  <Button
                    size={touch ? 'touch' : 'sm'}
                    variant="secondary"
                    className={cn(touch && !canUndo && 'col-span-2')}
                    onClick={() => {
                      onRecapture(summary.recapture?.length ? summary.recapture : null)
                      setRecaptured(true)
                    }}
                    data-sw-chat-summary-recapture={summary.recapture?.join(',') || 'board'}
                  >
                    <RefreshCw size={13} aria-hidden="true" /> {recaptured ? 'Recapture again' : 'Recapture to verify'}
                  </Button>
                </Tooltip>
              ) : null}
              {canUndo ? (
                <Tooltip content="Reverts the files or branch from this answer; asks for confirmation first.">
                  <Button
                    size={touch ? 'touch' : 'sm'}
                    variant="ghost"
                    className={cn('text-muted', touch && !(onRecapture && files.length) && 'col-span-2')}
                    onClick={() => {
                      setError(null)
                      setConfirming(true)
                    }}
                    data-sw-chat-undo={message.id}
                  >
                    <Undo2 size={13} aria-hidden="true" /> Undo
                  </Button>
                </Tooltip>
              ) : null}
            </div>
          ) : null}
          {owner && summary.undo && !summary.undo.available && !undone && summary.undo.reason ? (
            <p className="text-caption text-muted" data-sw-chat-undo-unavailable="true">
              No Undo here: {summary.undo.reason}.
            </p>
          ) : null}
          {undone ? (
            <p className="text-caption text-muted">
              {undone.kind === 'branch'
                ? keptBranchText(undone)
                : undone.kind === 'revert'
                  ? `Reverted ${undone.branch} in your checkout.`
                  : `Put ${plural(undone.files || files.length, 'file')} back.`}
            </p>
          ) : null}
          {outsideLine ? (
            <p className="text-caption text-muted" data-sw-chat-summary-outside={outside}>
              {outsideLine}
            </p>
          ) : null}
        </footer>
      ) : null}
      {canUndo || confirming ? (
        <UndoDialog
          open={confirming}
          summary={summary}
          busy={busy}
          error={error}
          touch={touch}
          onCancel={() => setConfirming(false)}
          onConfirm={confirm}
        />
      ) : null}
    </section>
  )
}
