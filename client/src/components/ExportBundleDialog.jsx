import { useEffect, useMemo, useRef, useState } from 'react'
import { Check, Download, FileArchive, Loader2, Lock } from 'lucide-react'
import { Button, Dialog, Spinner } from './ui'
import { formatBytes } from '../lib/bundlePreview'
import { cn } from '../lib/utils'

function triggerDownload(blob, filename) {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 1500)
}

function filenameFromDisposition(header, fallback) {
  const match = /filename="([^"]+)"/i.exec(String(header || ''))
  return match ? match[1] : fallback
}

function safeSlug(raw, fallback = 'shapewall-board') {
  const slug = String(raw || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64)
  return slug || fallback
}

// Reusable portable board bundle (.shapewall.zip) export dialog.
// Works for a single board (from the board Views/More menu or board card)
// and for multi-board selection (from Console Project -> Boards & sharing).
export default function ExportBundleDialog({
  open,
  onClose,
  title = 'Board',
  // Base URLs:
  // - Single board: infoUrl = `<apiBase>/boards/:bid/bundle/info`, downloadUrl = `<apiBase>/boards/:bid/bundle`
  // - Multi-board project: infoUrl = `/api/workspaces/:ws/projects/:pid/bundle/info`, downloadUrl = `/api/workspaces/:ws/projects/:pid/bundle`
  infoUrl,
  downloadUrl,
  // Optional list of selectable boards ({ id, title }[]) for multi-board export.
  boards = null,
  initialSelectedIds = null,
  touch = false,
  onExported = null,
}) {
  const multi = Array.isArray(boards) && boards.length > 1
  const [selectedIds, setSelectedIds] = useState([])
  const [info, setInfo] = useState(null)
  const [loadingInfo, setLoadingInfo] = useState(false)
  const [includeHtml, setIncludeHtml] = useState(true)
  const [includeComments, setIncludeComments] = useState(false)
  const [busy, setBusy] = useState(false)
  const [downloadedBytes, setDownloadedBytes] = useState(0)
  const [doneName, setDoneName] = useState(null)
  const [error, setError] = useState(null)
  const abortRef = useRef(null)

  useEffect(() => {
    if (!open) return
    const defaults = multi
      ? initialSelectedIds?.length
        ? initialSelectedIds
        : boards.map((b) => b.id)
      : boards?.length === 1
        ? [boards[0].id]
        : []
    setSelectedIds(defaults)
    setIncludeHtml(true)
    setIncludeComments(false)
    setBusy(false)
    setDownloadedBytes(0)
    setDoneName(null)
    setError(null)
  }, [open]) // eslint-disable-line react-hooks/exhaustive-deps

  const queryBoards = multi ? selectedIds.join(',') : ''

  useEffect(() => {
    if (!open || !infoUrl) return undefined
    if (multi && !selectedIds.length) {
      setInfo(null)
      return undefined
    }
    const controller = new AbortController()
    setLoadingInfo(true)
    setError(null)
    const url = queryBoards ? `${infoUrl}?boards=${encodeURIComponent(queryBoards)}` : infoUrl
    fetch(url, { credentials: 'same-origin', headers: { Accept: 'application/json' }, cache: 'no-store', signal: controller.signal })
      .then(async (res) => {
        const body = await res.json().catch(() => ({}))
        if (!res.ok) throw new Error(body?.error?.message || `Could not inspect board (${res.status}).`)
        setInfo(body)
      })
      .catch((err) => {
        if (err?.name === 'AbortError') return
        setError(err?.message || 'Could not inspect board.')
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoadingInfo(false)
      })
    return () => controller.abort()
  }, [open, infoUrl, multi, queryBoards, selectedIds.length])

  useEffect(
    () => () => {
      abortRef.current?.abort()
    },
    [],
  )

  const estimatedTotal = useMemo(() => {
    if (!info?.estimatedBytes) return 0
    return (
      (info.estimatedBytes.base || 0) +
      (includeHtml ? info.estimatedBytes.html || 0 : 0) +
      (includeComments ? info.estimatedBytes.comments || 0 : 0)
    )
  }, [info, includeHtml, includeComments])

  const commentCount = info?.totals?.comments || 0
  const htmlCount = info?.totals?.htmlSnapshots || 0

  const toggleBoard = (id) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]))
  }

  const startExport = async () => {
    if (busy || !downloadUrl || (multi && !selectedIds.length)) return
    const controller = new AbortController()
    abortRef.current = controller
    setBusy(true)
    setError(null)
    setDoneName(null)
    setDownloadedBytes(0)
    try {
      const params = new URLSearchParams()
      if (queryBoards) params.set('boards', queryBoards)
      params.set('html', includeHtml ? '1' : '0')
      params.set('comments', includeComments ? '1' : '0')
      const res = await fetch(`${downloadUrl}?${params.toString()}`, {
        credentials: 'same-origin',
        cache: 'no-store',
        signal: controller.signal,
      })
      if (!res.ok) {
        const body = await res.json().catch(() => ({}))
        throw new Error(body?.error?.message || `Export failed (${res.status}).`)
      }
      const fallback = `${safeSlug(title)}-${new Date().toISOString().slice(0, 10)}.shapewall.zip`
      const filename = filenameFromDisposition(res.headers.get('Content-Disposition'), fallback)
      const chunks = []
      let received = 0
      if (res.body && typeof res.body.getReader === 'function') {
        const reader = res.body.getReader()
        for (;;) {
          const { done, value } = await reader.read()
          if (done) break
          if (value) {
            chunks.push(value)
            received += value.byteLength
            setDownloadedBytes(received)
          }
        }
      } else {
        const buf = new Uint8Array(await res.arrayBuffer())
        chunks.push(buf)
        received = buf.byteLength
        setDownloadedBytes(received)
      }
      const blob = new Blob(chunks, { type: 'application/zip' })
      triggerDownload(blob, filename)
      setDoneName(filename)
      onExported?.(filename)
    } catch (err) {
      if (err?.name !== 'AbortError') setError(err?.message || 'Export failed.')
    } finally {
      abortRef.current = null
      setBusy(false)
    }
  }

  const handleClose = () => {
    if (busy) {
      abortRef.current?.abort()
      return
    }
    onClose()
  }

  return (
    <Dialog
      open={open}
      onClose={handleClose}
      title={multi ? 'Export boards' : 'Export board'}
      description="Download a portable .shapewall.zip bundle anyone can import into their own Shapewall."
      wrapDescription
      size="md"
      footer={
        <>
          <Button size={touch ? 'touch' : 'md'} variant="secondary" onClick={handleClose}>
            {busy ? 'Cancel' : doneName ? 'Close' : 'Cancel'}
          </Button>
          <Button
            size={touch ? 'touch' : 'md'}
            variant="default"
            disabled={busy || loadingInfo || (multi && !selectedIds.length) || !info}
            onClick={startExport}
            data-sw-bundle-export-submit="true"
          >
            {busy ? <Loader2 size={15} className="animate-spin" aria-hidden="true" /> : <Download size={15} aria-hidden="true" />}
            {busy ? 'Packaging...' : 'Download .shapewall.zip'}
          </Button>
        </>
      }
    >
      <div className="space-y-4 px-5 py-4" data-sw-bundle-export-dialog="true">
        {multi ? (
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <p className="text-xs font-medium tracking-wide text-faint uppercase">
                Boards ({selectedIds.length} of {boards.length})
              </p>
              <button
                type="button"
                className="text-xs font-medium text-accent hover:underline"
                disabled={busy}
                onClick={() => setSelectedIds(selectedIds.length === boards.length ? [] : boards.map((b) => b.id))}
              >
                {selectedIds.length === boards.length ? 'Clear all' : 'Select all'}
              </button>
            </div>
            <div className="max-h-40 space-y-1.5 overflow-y-auto rounded-lg border border-border bg-surface-2/40 p-2">
              {boards.map((board) => {
                const checked = selectedIds.includes(board.id)
                return (
                  <label
                    key={board.id}
                    className={cn(
                      'flex cursor-pointer items-center gap-2.5 rounded-md px-2 py-1.5 text-sm transition-colors',
                      checked ? 'bg-surface text-fg' : 'text-muted hover:bg-surface/60',
                    )}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={busy}
                      onChange={() => toggleBoard(board.id)}
                      className="h-4 w-4 rounded border-border accent-accent"
                      data-sw-bundle-export-board={board.id}
                    />
                    <span className="truncate font-medium">{board.title || board.id}</span>
                  </label>
                )
              })}
            </div>
          </div>
        ) : null}

        <div className="flex items-center gap-3 rounded-lg border border-border bg-surface-2/50 px-3.5 py-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-accent/12 text-accent">
            <FileArchive size={18} aria-hidden="true" />
          </div>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium text-fg">
              {multi ? `${selectedIds.length} ${selectedIds.length === 1 ? 'board' : 'boards'} selected` : title}
            </p>
            {loadingInfo ? (
              <p className="mt-0.5 flex items-center gap-1.5 text-xs text-muted">
                <Spinner className="h-3 w-3" /> Counting pages and captures...
              </p>
            ) : info ? (
              <p className="mt-0.5 text-xs text-muted tabular-nums" data-sw-bundle-export-summary="true">
                {info.totals.pages} {info.totals.pages === 1 ? 'page' : 'pages'} · {info.totals.shots}{' '}
                {info.totals.shots === 1 ? 'shot' : 'shots'}
                {info.totals.journeys ? ` · ${info.totals.journeys} ${info.totals.journeys === 1 ? 'journey' : 'journeys'}` : ''}
                {estimatedTotal > 0 ? ` · ~${formatBytes(estimatedTotal)}` : ''}
              </p>
            ) : (
              <p className="mt-0.5 text-xs text-muted">{multi ? 'Select at least one board to export.' : 'Ready to package.'}</p>
            )}
          </div>
        </div>

        <div className="space-y-2">
          <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-border px-3.5 py-2.5 transition-colors hover:bg-surface-2/40">
            <input
              type="checkbox"
              checked={includeHtml}
              disabled={busy}
              onChange={(event) => setIncludeHtml(event.target.checked)}
              className="mt-0.5 h-4 w-4 rounded border-border accent-accent"
              data-sw-bundle-include-html="true"
            />
            <span className="min-w-0 flex-1">
              <span className="flex items-center justify-between gap-2 text-sm font-medium text-fg">
                <span>Include live HTML &amp; element maps</span>
                {info?.estimatedBytes?.html ? (
                  <span className="text-xs font-normal text-muted tabular-nums">+{formatBytes(info.estimatedBytes.html)}</span>
                ) : null}
              </span>
              <span className="mt-0.5 block text-xs text-muted">
                {htmlCount
                  ? `Lets recipients inspect text up close and pin comments to elements (${htmlCount} snapshots).`
                  : 'Keeps close-up inspection and element pinning when available.'}
              </span>
            </span>
          </label>

          <label
            className={cn(
              'flex items-start gap-3 rounded-lg border border-border px-3.5 py-2.5 transition-colors',
              commentCount === 0 && info ? 'cursor-not-allowed opacity-60' : 'cursor-pointer hover:bg-surface-2/40',
            )}
          >
            <input
              type="checkbox"
              checked={includeComments}
              disabled={busy || (Boolean(info) && commentCount === 0)}
              onChange={(event) => setIncludeComments(event.target.checked)}
              className="mt-0.5 h-4 w-4 rounded border-border accent-accent"
              data-sw-bundle-include-comments="true"
            />
            <span className="min-w-0 flex-1">
              <span className="flex items-center justify-between gap-2 text-sm font-medium text-fg">
                <span>Include comments &amp; drawings</span>
                <span className="text-xs font-normal text-muted tabular-nums">
                  {info ? (commentCount ? `${commentCount} ${commentCount === 1 ? 'comment' : 'comments'}` : 'None') : 'Off by default'}
                </span>
              </span>
              <span className="mt-0.5 block text-xs text-muted">
                Off by default so internal review threads stay private unless you opt in.
              </span>
            </span>
          </label>
        </div>

        <p className="flex items-start gap-2 rounded-lg bg-surface-2/50 px-3 py-2 text-xs text-muted">
          <Lock size={13} className="mt-0.5 shrink-0 text-faint" aria-hidden="true" />
          <span>Sign-in sessions, tokens, local paths, and agent chats are never included.</span>
        </p>

        {busy ? (
          <div className="space-y-1.5 rounded-lg border border-border bg-surface-2/40 px-3.5 py-2.5" role="status">
            <div className="flex items-center justify-between text-xs text-fg">
              <span className="flex items-center gap-1.5 font-medium">
                <Loader2 size={13} className="animate-spin text-accent" aria-hidden="true" />
                Packaging board bundle...
              </span>
              {downloadedBytes > 0 ? <span className="tabular-nums text-muted">{formatBytes(downloadedBytes)}</span> : null}
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-3">
              <div
                className={cn('h-full rounded-full bg-accent transition-all duration-150', !estimatedTotal && 'w-1/2 animate-pulse')}
                style={
                  estimatedTotal
                    ? { width: `${Math.min(98, Math.max(8, Math.round((downloadedBytes / estimatedTotal) * 100)))}%` }
                    : undefined
                }
              />
            </div>
          </div>
        ) : null}

        {doneName && !busy ? (
          <div
            className="flex items-center gap-2 rounded-lg border border-ok/30 bg-ok/10 px-3.5 py-2.5 text-xs text-fg"
            role="status"
            data-sw-bundle-export-done="true"
          >
            <Check size={14} className="shrink-0 text-ok" aria-hidden="true" />
            <span className="min-w-0 truncate">
              Downloaded <span className="font-mono">{doneName}</span>
            </span>
          </div>
        ) : null}

        {error ? (
          <p className="rounded-lg border border-bad/30 bg-bad/10 px-3.5 py-2 text-xs text-bad" role="alert">
            {error}
          </p>
        ) : null}
      </div>
    </Dialog>
  )
}
