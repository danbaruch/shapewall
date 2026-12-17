import { useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, ArrowUpRight, CheckCircle2, FileArchive, Layers, Loader2, Upload, X } from 'lucide-react'
import { Badge, Button, Dialog, Input, Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './ui'
import { BUNDLE_MAX_ARCHIVE_BYTES, formatBytes, previewBundleFile } from '../lib/bundlePreview'
import { cn } from '../lib/utils'

function uploadZipWithProgress(url, file, { onProgress, signal }) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('POST', url, true)
    xhr.withCredentials = true
    xhr.setRequestHeader('Content-Type', 'application/zip')
    xhr.setRequestHeader('Accept', 'application/json')
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress?.(event.loaded, event.total)
    }
    xhr.onload = () => {
      let body
      try {
        body = JSON.parse(xhr.responseText || '{}')
      } catch {
        body = null
      }
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve(body)
      } else {
        reject(new Error(body?.error?.message || `Import failed (${xhr.status}).`))
      }
    }
    xhr.onerror = () => reject(new Error('Network error while uploading the bundle.'))
    xhr.onabort = () => reject(Object.assign(new Error('Cancelled'), { name: 'AbortError' }))
    if (signal) {
      if (signal.aborted) {
        xhr.abort()
        return
      }
      signal.addEventListener('abort', () => xhr.abort(), { once: true })
    }
    xhr.send(file)
  })
}

// Polished 3-step board bundle importer (.shapewall.zip):
//   1) Drop or browse a .shapewall.zip file (instant client-side preview)
//   2) Inspect boards/pages/shots/journeys & choose target (new project, existing project, or replace)
//   3) Upload with real byte progress -> server validation -> Open board
export default function ImportBundleDialog({
  open,
  onClose,
  // Fixed target endpoint (when importing into a known project or local board):
  // e.g. `/w/:ws/p/:pid/api/import-bundle` or `/api/workspaces/:ws/projects/:pid/import-bundle`
  importUrl = null,
  // Optional workspace-level mode (Projects page): allows creating a new project OR picking an existing one.
  workspaceId = null,
  projects = null,
  existingBoards = [],
  touch = false,
  onImported = null,
  onOpenBoard = null,
}) {
  const workspaceMode = Boolean(workspaceId && !importUrl)
  const [step, setStep] = useState('pick') // 'pick' | 'preview' | 'uploading' | 'done'
  const [dragging, setDragging] = useState(false)
  const [file, setFile] = useState(null)
  const [preview, setPreview] = useState(null)
  const [parseBusy, setParseBusy] = useState(false)
  const [error, setError] = useState(null)

  // Step 2 config
  const [projectTarget, setProjectTarget] = useState('new') // 'new' | project.id
  const [newProjectName, setNewProjectName] = useState('')
  const [customTitle, setCustomTitle] = useState('')
  const [collisionMode, setCollisionMode] = useState('create') // 'create' | 'replace'
  const [includeComments, setIncludeComments] = useState(true)

  // Step 3 progress & result
  const [uploadLoaded, setUploadLoaded] = useState(0)
  const [uploadTotal, setUploadTotal] = useState(0)
  const [result, setResult] = useState(null)
  const fileInputRef = useRef(null)
  const abortRef = useRef(null)

  useEffect(() => {
    if (!open) return
    setStep('pick')
    setDragging(false)
    setFile(null)
    setPreview(null)
    setParseBusy(false)
    setError(null)
    setProjectTarget('new')
    setNewProjectName('')
    setCustomTitle('')
    setCollisionMode('create')
    setIncludeComments(true)
    setUploadLoaded(0)
    setUploadTotal(0)
    setResult(null)
  }, [open])

  useEffect(
    () => () => {
      abortRef.current?.abort()
    },
    [],
  )

  const targetExistingBoardIds = useMemo(() => {
    if (workspaceMode) {
      if (projectTarget === 'new') return new Set()
      const project = (projects || []).find((item) => item.id === projectTarget)
      return new Set((project?.boards || []).map((b) => b.id))
    }
    return new Set((existingBoards || []).map((b) => (typeof b === 'string' ? b : b.id)))
  }, [workspaceMode, projectTarget, projects, existingBoards])

  const collidingBoards = useMemo(() => {
    if (!preview) return []
    return preview.boards.filter((b) => targetExistingBoardIds.has(b.id))
  }, [preview, targetExistingBoardIds])

  const inspectFile = async (picked) => {
    if (!picked) return
    setError(null)
    setParseBusy(true)
    try {
      const info = await previewBundleFile(picked)
      setFile(picked)
      setPreview(info)
      setNewProjectName(info.title || info.boards[0]?.title || 'Imported board')
      setCustomTitle(info.boards.length === 1 ? info.boards[0].title : '')
      setIncludeComments(info.totals.comments > 0)
      setCollisionMode('create')
      setStep('preview')
    } catch (err) {
      setFile(null)
      setPreview(null)
      setError(err?.message || 'Could not read that bundle.')
    } finally {
      setParseBusy(false)
    }
  }

  const handleFileChange = (event) => {
    const picked = event.target.files?.[0]
    event.target.value = ''
    if (picked) void inspectFile(picked)
  }

  const handleDrop = (event) => {
    event.preventDefault()
    setDragging(false)
    const picked = event.dataTransfer?.files?.[0]
    if (picked) void inspectFile(picked)
  }

  const startImport = async () => {
    if (!file || !preview || step === 'uploading') return
    if (workspaceMode && projectTarget === 'new' && !newProjectName.trim()) {
      setError('Enter a name for the new project.')
      return
    }
    const controller = new AbortController()
    abortRef.current = controller
    setStep('uploading')
    setError(null)
    setUploadLoaded(0)
    setUploadTotal(file.size)

    try {
      const params = new URLSearchParams()
      params.set('mode', collidingBoards.length ? collisionMode : 'create')
      params.set('comments', includeComments ? '1' : '0')
      if (preview.boards.length === 1 && customTitle.trim() && customTitle.trim() !== preview.boards[0].title) {
        params.set('title', customTitle.trim())
      }
      let url = importUrl
      if (workspaceMode) {
        if (projectTarget === 'new') {
          params.set('projectName', newProjectName.trim())
          url = `/api/workspaces/${encodeURIComponent(workspaceId)}/projects/import-bundle`
        } else {
          url = `/api/workspaces/${encodeURIComponent(workspaceId)}/projects/${encodeURIComponent(projectTarget)}/import-bundle`
        }
      }
      const data = await uploadZipWithProgress(`${url}?${params.toString()}`, file, {
        signal: controller.signal,
        onProgress: (loaded, total) => {
          setUploadLoaded(loaded)
          setUploadTotal(total)
        },
      })
      setResult(data)
      setStep('done')
      await onImported?.(data)
    } catch (err) {
      if (err?.name === 'AbortError') {
        setStep('preview')
        return
      }
      setError(err?.message || 'Import failed.')
      setStep('preview')
    } finally {
      abortRef.current = null
    }
  }

  const handleClose = () => {
    if (step === 'uploading') {
      abortRef.current?.abort()
      return
    }
    onClose()
  }

  const uploadPct = uploadTotal > 0 ? Math.min(100, Math.round((uploadLoaded / uploadTotal) * 100)) : 0
  const validatingServer = step === 'uploading' && uploadTotal > 0 && uploadLoaded >= uploadTotal
  const primaryBoardUrl = result?.boards?.[0]?.boardUrl || result?.project?.boardUrl || null

  return (
    <Dialog
      open={open}
      onClose={handleClose}
      title={step === 'done' ? ((result?.boards?.length || 1) === 1 ? 'Board imported' : 'Boards imported') : 'Import board bundle'}
      description={
        step === 'pick'
          ? 'Drop a .shapewall.zip bundle shared from another Shapewall board.'
          : step === 'preview'
            ? 'Review the contents before importing.'
            : step === 'uploading'
              ? 'Uploading and verifying screenshots and snapshots.'
              : 'Ready to view and review on your wall.'
      }
      wrapDescription
      size="md"
      footer={
        step === 'done' ? (
          <>
            <Button size={touch ? 'touch' : 'md'} variant="secondary" onClick={onClose}>
              Done
            </Button>
            {primaryBoardUrl ? (
              onOpenBoard ? (
                <Button
                  size={touch ? 'touch' : 'md'}
                  variant="default"
                  onClick={() => {
                    onClose()
                    onOpenBoard(result.boards[0], primaryBoardUrl)
                  }}
                  data-sw-bundle-open-board="true"
                >
                  Open board <ArrowUpRight size={15} aria-hidden="true" />
                </Button>
              ) : (
                <Button asChild size={touch ? 'touch' : 'md'} variant="default">
                  <a href={primaryBoardUrl} data-sw-bundle-open-board="true">
                    Open board <ArrowUpRight size={15} aria-hidden="true" />
                  </a>
                </Button>
              )
            ) : null}
          </>
        ) : (
          <>
            <Button size={touch ? 'touch' : 'md'} variant="secondary" onClick={handleClose}>
              Cancel
            </Button>
            {step === 'preview' ? (
              <Button
                size={touch ? 'touch' : 'md'}
                variant="default"
                onClick={startImport}
                disabled={workspaceMode && projectTarget === 'new' && !newProjectName.trim()}
                data-sw-bundle-import-submit="true"
              >
                <Upload size={15} aria-hidden="true" />
                {collidingBoards.length && collisionMode === 'replace'
                  ? 'Replace board'
                  : preview.boards.length > 1
                    ? `Import ${preview.boards.length} boards`
                    : 'Import board'}
              </Button>
            ) : null}
          </>
        )
      }
    >
      <div className="space-y-4 px-5 py-4" data-sw-bundle-import-dialog="true">
        {step === 'pick' ? (
          <>
            <input
              ref={fileInputRef}
              type="file"
              accept=".zip,.shapewall.zip,application/zip"
              onChange={handleFileChange}
              className="hidden"
              data-sw-bundle-file-input="true"
            />
            <div
              role="button"
              tabIndex={0}
              onClick={() => !parseBusy && fileInputRef.current?.click()}
              onKeyDown={(event) => {
                if ((event.key === 'Enter' || event.key === ' ') && !parseBusy) {
                  event.preventDefault()
                  fileInputRef.current?.click()
                }
              }}
              onDragOver={(event) => {
                event.preventDefault()
                setDragging(true)
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={handleDrop}
              className={cn(
                'flex cursor-pointer flex-col items-center justify-center gap-2.5 rounded-xl border-2 border-dashed px-6 py-10 text-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent',
                dragging ? 'border-accent bg-accent/10' : 'border-border bg-surface-2/30 hover:border-accent/60 hover:bg-surface-2/60',
              )}
              data-sw-bundle-dropzone="true"
            >
              <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-accent/12 text-accent">
                {parseBusy ? <Loader2 size={22} className="animate-spin" aria-hidden="true" /> : <Upload size={22} aria-hidden="true" />}
              </div>
              <div className="space-y-1">
                <p className="text-sm font-medium text-fg">
                  {parseBusy ? 'Reading bundle manifest...' : 'Drop a .shapewall.zip file here, or click to browse'}
                </p>
                <p className="text-xs text-muted">
                  Up to {Math.round(BUNDLE_MAX_ARCHIVE_BYTES / 1048576)} MB · Screenshots, journeys, and optional live HTML
                </p>
              </div>
            </div>
          </>
        ) : null}

        {step === 'preview' && preview ? (
          <>
            <div className="rounded-xl border border-border bg-surface-2/40 p-3.5">
              <div className="flex items-start justify-between gap-2">
                <div className="flex min-w-0 items-start gap-2.5">
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-accent/12 text-accent">
                    <FileArchive size={18} aria-hidden="true" />
                  </div>
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-fg" data-sw-bundle-preview-title="true">
                      {preview.title}
                    </p>
                    <p className="mt-0.5 text-xs text-muted tabular-nums">
                      {preview.totals.boards} {preview.totals.boards === 1 ? 'board' : 'boards'} · {preview.totals.pages}{' '}
                      {preview.totals.pages === 1 ? 'page' : 'pages'} · {preview.totals.shots}{' '}
                      {preview.totals.shots === 1 ? 'shot' : 'shots'}
                      {preview.totals.journeys
                        ? ` · ${preview.totals.journeys} ${preview.totals.journeys === 1 ? 'journey' : 'journeys'}`
                        : ''}{' '}
                      · {formatBytes(preview.fileSize)}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setStep('pick')
                    setFile(null)
                    setPreview(null)
                    setError(null)
                  }}
                  className="rounded-md p-1 text-muted hover:bg-surface-3 hover:text-fg"
                  aria-label="Choose a different file"
                >
                  <X size={15} aria-hidden="true" />
                </button>
              </div>

              <div className="mt-3 space-y-2">
                {preview.boards.map((board) => (
                  <div key={board.id} className="rounded-lg border border-border/80 bg-surface px-3 py-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="flex min-w-0 items-center gap-1.5 text-xs font-medium text-fg">
                        <Layers size={13} className="shrink-0 text-muted" aria-hidden="true" />
                        <span className="truncate">{board.title}</span>
                      </span>
                      <span className="shrink-0 text-[11px] text-muted tabular-nums">
                        {board.pages} pages · {board.shots} shots
                        {board.htmlSnapshots ? ' · Live HTML' : ''}
                      </span>
                    </div>
                    {board.groups.length ? (
                      <div className="mt-1.5 flex flex-wrap gap-1">
                        {board.groups.slice(0, 6).map((group) => (
                          <Badge key={group.name} variant="secondary" className="text-[11px]">
                            {group.name} ({group.count})
                          </Badge>
                        ))}
                        {board.groups.length > 6 ? (
                          <Badge variant="secondary" className="text-[11px]">
                            +{board.groups.length - 6} more
                          </Badge>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                ))}
              </div>
            </div>

            {workspaceMode ? (
              <div className="space-y-3">
                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-muted">Destination</label>
                  <Select value={projectTarget} onValueChange={setProjectTarget}>
                    <SelectTrigger data-sw-bundle-target-project="true">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="new">Create a new project</SelectItem>
                      {(projects || []).map((project) => (
                        <SelectItem key={project.id} value={project.id}>
                          Add to {project.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                {projectTarget === 'new' ? (
                  <div className="space-y-1.5">
                    <label className="block text-xs font-medium text-muted" htmlFor="sw-bundle-project-name">
                      Project name
                    </label>
                    <Input
                      id="sw-bundle-project-name"
                      size={touch ? 'touch' : 'md'}
                      value={newProjectName}
                      onChange={(event) => setNewProjectName(event.target.value)}
                      maxLength={80}
                      placeholder="Imported app"
                      data-sw-bundle-project-name="true"
                    />
                  </div>
                ) : null}
              </div>
            ) : null}

            {preview.boards.length === 1 && (!workspaceMode || projectTarget !== 'new') ? (
              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-muted" htmlFor="sw-bundle-board-title">
                  Board title
                </label>
                <Input
                  id="sw-bundle-board-title"
                  size={touch ? 'touch' : 'md'}
                  value={customTitle}
                  onChange={(event) => setCustomTitle(event.target.value)}
                  maxLength={120}
                  placeholder={preview.boards[0].title}
                  data-sw-bundle-board-title="true"
                />
              </div>
            ) : null}

            {collidingBoards.length > 0 ? (
              <div className="space-y-2 rounded-lg border border-warn/40 bg-warn/10 p-3">
                <p className="flex items-center gap-1.5 text-xs font-medium text-fg">
                  <AlertTriangle size={14} className="shrink-0 text-warn" aria-hidden="true" />
                  {collidingBoards.length === 1
                    ? `A board named "${collidingBoards[0].id}" already exists here.`
                    : `${collidingBoards.length} boards already exist in this project.`}
                </p>
                <div className="space-y-1.5 text-xs">
                  <label className="flex cursor-pointer items-center gap-2 text-fg">
                    <input
                      type="radio"
                      name="sw-bundle-collision"
                      checked={collisionMode === 'create'}
                      onChange={() => setCollisionMode('create')}
                      className="accent-accent"
                      data-sw-bundle-mode-create="true"
                    />
                    <span>Keep both (import as a new copy)</span>
                  </label>
                  <label className="flex cursor-pointer items-center gap-2 text-fg">
                    <input
                      type="radio"
                      name="sw-bundle-collision"
                      checked={collisionMode === 'replace'}
                      onChange={() => setCollisionMode('replace')}
                      className="accent-accent"
                      data-sw-bundle-mode-replace="true"
                    />
                    <span>Replace existing (archives prior shots in history)</span>
                  </label>
                </div>
              </div>
            ) : null}

            {preview.totals.comments > 0 ? (
              <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-border px-3 py-2.5 text-xs">
                <input
                  type="checkbox"
                  checked={includeComments}
                  onChange={(event) => setIncludeComments(event.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-border accent-accent"
                  data-sw-bundle-import-comments="true"
                />
                <span className="text-fg">
                  Import {preview.totals.comments} {preview.totals.comments === 1 ? 'comment' : 'comments'}{' '}
                  <span className="text-muted">(authors are marked as imported)</span>
                </span>
              </label>
            ) : null}
          </>
        ) : null}

        {step === 'uploading' ? (
          <div className="space-y-3 py-4" role="status" data-sw-bundle-import-progress="true">
            <div className="flex items-center justify-between text-sm">
              <span className="flex items-center gap-2 font-medium text-fg">
                <Loader2 size={16} className="animate-spin text-accent" aria-hidden="true" />
                {validatingServer ? 'Validating captures & saving board...' : 'Uploading bundle...'}
              </span>
              <span className="text-xs text-muted tabular-nums">
                {validatingServer ? 'Almost done' : `${formatBytes(uploadLoaded)} / ${formatBytes(uploadTotal)} · ${uploadPct}%`}
              </span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-surface-3">
              <div
                className={cn('h-full rounded-full bg-accent transition-all duration-150', validatingServer && 'animate-pulse')}
                style={{ width: `${validatingServer ? 100 : Math.max(4, uploadPct)}%` }}
              />
            </div>
            <p className="text-xs text-muted">
              {validatingServer
                ? 'Checking PNG headers, sanitizing live HTML snapshots, and committing atomically.'
                : 'You can cancel anytime before validation completes.'}
            </p>
          </div>
        ) : null}

        {step === 'done' && result ? (
          <div className="space-y-3" data-sw-bundle-import-done="true">
            <div className="flex items-start gap-3 rounded-xl border border-ok/30 bg-ok/10 p-3.5">
              <CheckCircle2 size={20} className="mt-0.5 shrink-0 text-ok" aria-hidden="true" />
              <div className="min-w-0">
                <p className="text-sm font-semibold text-fg">
                  Imported {result.boards.length} {result.boards.length === 1 ? 'board' : 'boards'}
                  {result.project ? ` into ${result.project.name}` : ''}
                </p>
                <p className="mt-0.5 text-xs text-muted tabular-nums">
                  {result.boards.reduce((n, b) => n + b.pages, 0)} pages · {result.boards.reduce((n, b) => n + b.shots, 0)} shots
                  {result.boards.reduce((n, b) => n + b.comments, 0) > 0
                    ? ` · ${result.boards.reduce((n, b) => n + b.comments, 0)} comments`
                    : ''}
                </p>
              </div>
            </div>
            <div className="space-y-1.5">
              {result.boards.map((board) => (
                <div
                  key={board.id}
                  className="flex items-center justify-between gap-2 rounded-lg border border-border bg-surface-2/40 px-3 py-2 text-xs"
                >
                  <span className="truncate font-medium text-fg">
                    {board.title}
                    {board.replaced ? <span className="ml-1.5 text-muted">(updated)</span> : null}
                  </span>
                  <span className="shrink-0 text-muted tabular-nums">{board.shots} shots</span>
                </div>
              ))}
            </div>
          </div>
        ) : null}

        {error ? (
          <p
            className="rounded-lg border border-bad/30 bg-bad/10 px-3.5 py-2 text-xs text-bad"
            role="alert"
            data-sw-bundle-import-error="true"
          >
            {error}
          </p>
        ) : null}
      </div>
    </Dialog>
  )
}
