import { useEffect, useMemo, useRef, useState } from 'react'
import { Check, Download, FileImage, Layers, Loader2, Shapes, Sparkles } from 'lucide-react'
import { fileUrl } from '../lib/api'
import { cn } from '../lib/utils'
import { Button, Dialog, Select, SelectContent, SelectItem, SelectTrigger, SelectValue, ToggleGroup } from '../components/ui'
import { buildExcalidraw, buildTldraw, buildZip, imageDimensions, planWhiteboard, safeSlug } from '../../../src/shared/whiteboard.js'

const ALL_PAGES = '__all'
const LARGE_EMBED_THRESHOLD = 40

const FORMATS = [
  {
    id: 'excalidraw',
    title: 'Excalidraw',
    ext: '.excalidraw',
    icon: Shapes,
    summary: 'Screens, group frames, and bound flow arrows. Drop into excalidraw.com or Obsidian.',
  },
  {
    id: 'tldraw',
    title: 'tldraw',
    ext: '.tldr',
    icon: Layers,
    summary: 'Screens, group frames, and flow arrows. Drop straight into tldraw.com.',
  },
  {
    id: 'images',
    title: 'Images (.zip)',
    ext: '.zip',
    icon: FileImage,
    summary: 'Grouped screenshots + manifest.json. Drag into FigJam, Miro, Lucidchart, or Slides.',
  },
]

function bytesToDataUrl(bytes, mimeType) {
  let binary = ''
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk))
  }
  return `data:${mimeType};base64,${btoa(binary)}`
}

function triggerDownload(blob, filename) {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function extForMime(mimeType, fallbackFile) {
  if (mimeType === 'image/webp') return '.webp'
  if (mimeType === 'image/jpeg') return '.jpg'
  if (mimeType === 'image/png') return '.png'
  const match = String(fallbackFile || '').match(/\.(png|webp|jpe?g)$/i)
  return match ? match[0].toLowerCase() : '.png'
}

export default function WhiteboardExportDialog({
  open,
  onClose,
  boardId,
  data,
  journeys = [],
  activeJourney = null,
  currentMode = 'desktop',
  touch = false,
}) {
  const [format, setFormat] = useState('excalidraw')
  const [scope, setScope] = useState(ALL_PAGES)
  const [viewport, setViewport] = useState('desktop')
  const [includeArrows, setIncludeArrows] = useState(true)
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState(null)
  const [error, setError] = useState(null)
  const abortRef = useRef(null)

  const viewportNames = useMemo(() => Object.keys(data?.viewports || { desktop: {}, phone: {} }), [data?.viewports])
  const viewportOptions = useMemo(() => {
    const labelOf = (id) => (id === 'desktop' ? 'Desktop' : id === 'phone' ? 'Phone' : id[0].toUpperCase() + id.slice(1))
    const list = viewportNames.map((id) => ({ id, label: labelOf(id) }))
    if (viewportNames.length > 1) list.push({ id: 'all', label: 'Both' })
    return list
  }, [viewportNames])

  // Sync defaults each time the dialog opens and clear stale errors.
  useEffect(() => {
    if (!open) return
    setScope(activeJourney?.id || ALL_PAGES)
    setViewport(currentMode === 'all' || viewportNames.includes(currentMode) ? currentMode : viewportNames[0] || 'desktop')
    setError(null)
    setProgress(null)
    setBusy(false)
  }, [open, activeJourney?.id, currentMode, viewportNames])

  // Abort any in-flight export if unmounted or closed.
  useEffect(() => {
    return () => {
      abortRef.current?.abort()
    }
  }, [])

  const selectedJourney = useMemo(
    () => (scope === ALL_PAGES ? null : journeys.find((item) => item.id === scope) || null),
    [scope, journeys],
  )

  const availableByKey = useMemo(() => {
    const set = new Set()
    const captures = data?.captures || {}
    for (const [pageId, caps] of Object.entries(captures)) {
      for (const [vp, entry] of Object.entries(caps || {})) {
        if (entry?.file) set.add(`${pageId}:${vp}`)
      }
    }
    return set
  }, [data?.captures])

  const previewPlan = useMemo(() => {
    if (!data?.board) return null
    return planWhiteboard({
      title: data.board.title || boardId,
      boardId,
      pages: data.board.pages || [],
      groups: data.board.groups || [],
      viewports: data.viewports || {},
      links: data.links || {},
      journey: selectedJourney,
      viewport,
      includeArrows,
      availableByKey,
    })
  }, [data, boardId, selectedJourney, viewport, includeArrows, availableByKey])

  const handleClose = () => {
    abortRef.current?.abort()
    setBusy(false)
    setProgress(null)
    onClose()
  }

  const runExport = async () => {
    if (!previewPlan || !previewPlan.screens.length || busy) return
    const controller = new AbortController()
    abortRef.current = controller
    setBusy(true)
    setError(null)
    setProgress({ done: 0, total: previewPlan.screens.length })

    try {
      const version = data?.manifest?.capturedAt || '0'
      const rawByKey = new Map()
      const dimensionsByKey = new Map()
      const seenKeys = []
      for (const screen of previewPlan.screens) {
        const key = `${screen.pageId}:${screen.viewport}`
        if (!rawByKey.has(key)) {
          rawByKey.set(key, null)
          seenKeys.push({ key, pageId: screen.pageId, viewport: screen.viewport })
        }
      }

      // Fetch screenshots with bounded concurrency (4) so large boards stay responsive.
      let completed = 0
      let cursor = 0
      const workers = Array.from({ length: Math.min(4, seenKeys.length) }, async () => {
        while (cursor < seenKeys.length) {
          const item = seenKeys[cursor++]
          if (controller.signal.aborted) return
          const entry = data?.captures?.[item.pageId]?.[item.viewport]
          if (!entry?.file) continue
          const url = fileUrl(boardId, 'captures', entry.file, version)
          const res = await fetch(url, { signal: controller.signal })
          if (!res.ok) throw new Error(`Could not load screenshot for ${item.pageId} (${item.viewport}).`)
          const buf = new Uint8Array(await res.arrayBuffer())
          const contentType = (res.headers.get('content-type') || '').split(';')[0].trim()
          const mimeType =
            contentType && contentType.startsWith('image/') ? contentType : entry.file.endsWith('.webp') ? 'image/webp' : 'image/png'
          const dims = imageDimensions(buf)
          if (dims) dimensionsByKey.set(item.key, dims)
          rawByKey.set(item.key, { bytes: buf, mimeType, originalFile: entry.file })
          completed += 1
          if (!controller.signal.aborted) setProgress({ done: completed, total: seenKeys.length })
        }
      })
      await Promise.all(workers)
      if (controller.signal.aborted) return

      // Re-plan with real pixel aspect ratios from the fetched images.
      const finalPlan = planWhiteboard({
        title: data.board.title || boardId,
        boardId,
        pages: data.board.pages || [],
        groups: data.board.groups || [],
        viewports: data.viewports || {},
        links: data.links || {},
        journey: selectedJourney,
        viewport,
        includeArrows,
        dimensionsByKey,
        availableByKey,
      })

      const baseName = selectedJourney
        ? `${safeSlug(boardId, 'board')}-${safeSlug(selectedJourney.id, 'journey')}`
        : safeSlug(boardId, 'board')

      if (format === 'excalidraw' || format === 'tldraw') {
        const assets = new Map()
        for (const screen of finalPlan.screens) {
          const raw = rawByKey.get(`${screen.pageId}:${screen.viewport}`)
          if (!raw) continue
          assets.set(screen.id, {
            mimeType: raw.mimeType,
            dataURL: bytesToDataUrl(raw.bytes, raw.mimeType),
          })
        }
        const doc = format === 'excalidraw' ? buildExcalidraw(finalPlan, assets) : buildTldraw(finalPlan, assets)
        const blob = new Blob([JSON.stringify(doc, null, 2)], { type: 'application/json' })
        triggerDownload(blob, `${baseName}.${format === 'excalidraw' ? 'excalidraw' : 'tldr'}`)
      } else {
        const entries = []
        const updatedScreens = []
        for (let i = 0; i < finalPlan.screens.length; i += 1) {
          const screen = finalPlan.screens[i]
          const raw = rawByKey.get(`${screen.pageId}:${screen.viewport}`)
          if (!raw) continue
          const ext = extForMime(raw.mimeType, raw.originalFile)
          const name = screen.fileName.replace(/\.png$/i, ext)
          entries.push({ name, bytes: raw.bytes })
          updatedScreens.push({ ...finalPlan.manifest.screens[i], file: name })
        }
        entries.push({
          name: 'manifest.json',
          bytes: JSON.stringify({ ...finalPlan.manifest, screens: updatedScreens }, null, 2),
        })
        const zipBytes = buildZip(entries)
        triggerDownload(new Blob([zipBytes], { type: 'application/zip' }), `${baseName}-screens.zip`)
      }

      setBusy(false)
      setProgress(null)
    } catch (err) {
      if (err?.name === 'AbortError' || controller.signal.aborted) return
      setError(err?.message || 'Could not build whiteboard export.')
      setBusy(false)
      setProgress(null)
    }
  }

  const screenCount = previewPlan?.screens?.length || 0
  const groupCount = previewPlan?.frames?.length || 0
  const arrowCount = previewPlan?.arrows?.length || 0
  const showLargeWarning = (format === 'excalidraw' || format === 'tldraw') && screenCount > LARGE_EMBED_THRESHOLD
  const activeFormat = FORMATS.find((item) => item.id === format) || FORMATS[0]

  return (
    <Dialog
      open={open}
      onClose={handleClose}
      title="Export for whiteboard"
      description="Take your captured screens and flow arrows into Excalidraw, tldraw, FigJam, Miro, or Lucidchart."
      wrapDescription
      className="sm:max-w-lg"
      footer={
        <>
          <Button size={touch ? 'touch' : 'md'} onClick={handleClose}>
            {busy ? 'Cancel' : 'Close'}
          </Button>
          <Button
            size={touch ? 'touch' : 'md'}
            variant="default"
            disabled={busy || screenCount === 0}
            onClick={runExport}
            data-sw-whiteboard-download="true"
          >
            {busy ? <Loader2 size={15} className="animate-spin" aria-hidden="true" /> : <Download size={15} aria-hidden="true" />}
            {busy && progress ? `Preparing ${progress.done} / ${progress.total}...` : `Download ${activeFormat.ext}`}
          </Button>
        </>
      }
    >
      <div className="space-y-4 p-5" data-sw-whiteboard-dialog="true">
        <div>
          <p className="mb-2 text-xs font-medium tracking-wide text-muted uppercase">Format</p>
          <div className="grid gap-2" role="radiogroup" aria-label="Export format">
            {FORMATS.map((item) => {
              const Icon = item.icon
              const selected = format === item.id
              return (
                <button
                  key={item.id}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  disabled={busy}
                  onClick={() => setFormat(item.id)}
                  data-sw-whiteboard-format={item.id}
                  className={cn(
                    'flex min-h-11 items-start gap-3 rounded-lg border p-3 text-left transition-colors outline-none focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-50',
                    selected ? 'border-accent bg-accent/5' : 'border-line bg-surface hover:bg-surface-2',
                  )}
                >
                  <span
                    className={cn(
                      'mt-0.5 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md',
                      selected ? 'bg-accent text-accent-fg' : 'bg-surface-2 text-muted',
                    )}
                    aria-hidden="true"
                  >
                    <Icon size={15} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-2 text-sm font-medium text-fg">
                      {item.title}
                      <span className="font-mono text-[11px] font-normal text-muted">{item.ext}</span>
                    </span>
                    <span className="mt-0.5 block text-xs text-muted">{item.summary}</span>
                  </span>
                </button>
              )
            })}
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor="sw-wb-scope" className="mb-1.5 block text-xs font-medium tracking-wide text-muted uppercase">
              Screens to include
            </label>
            <Select value={scope} onValueChange={setScope} disabled={busy}>
              <SelectTrigger id="sw-wb-scope" size={touch ? 'touch' : 'sm'} className="w-full" data-sw-whiteboard-scope="true">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL_PAGES}>Whole board ({data?.board?.pages?.length || 0} pages)</SelectItem>
                {journeys.map((item) => (
                  <SelectItem key={item.id} value={item.id}>
                    Journey: {item.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div>
            <p className="mb-1.5 text-xs font-medium tracking-wide text-muted uppercase">Screen size</p>
            <ToggleGroup label="Screen size" options={viewportOptions} value={viewport} onChange={setViewport} large={touch} />
          </div>
        </div>

        <button
          type="button"
          role="checkbox"
          aria-checked={includeArrows}
          disabled={busy}
          onClick={() => setIncludeArrows((v) => !v)}
          data-sw-whiteboard-arrows="true"
          className="flex min-h-11 w-full items-center gap-3 rounded-lg border border-line px-3 py-2 text-left text-sm text-fg outline-none hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-50"
        >
          <span
            className={cn(
              'inline-flex h-5 w-5 shrink-0 items-center justify-center rounded border',
              includeArrows ? 'border-accent bg-accent text-accent-fg' : 'border-line bg-surface',
            )}
            aria-hidden="true"
          >
            {includeArrows ? <Check size={14} /> : null}
          </span>
          <span className="min-w-0">
            <span className="block font-medium">Include flow arrows</span>
            <span className="block text-xs text-muted">
              {selectedJourney ? 'Connects each step of the journey in order.' : 'Connects pages using links discovered during capture.'}
            </span>
          </span>
        </button>

        <div className="rounded-lg border border-line bg-surface-2/60 px-3 py-2.5 text-xs text-muted" data-sw-whiteboard-summary="true">
          {screenCount > 0 ? (
            <p className="font-medium text-fg">
              {screenCount} {screenCount === 1 ? 'screen' : 'screens'} · {groupCount} {groupCount === 1 ? 'group' : 'groups'}
              {includeArrows ? ` · ${arrowCount} ${arrowCount === 1 ? 'arrow' : 'arrows'}` : ''}
            </p>
          ) : (
            <p className="font-medium text-bad">No captured screenshots match this selection yet.</p>
          )}
          {showLargeWarning ? (
            <p className="mt-1 text-muted">
              This board has {screenCount} screens -- picking a single journey or Images (.zip) creates a much lighter file.
            </p>
          ) : null}
        </div>

        <p className="flex items-start gap-2 rounded-lg border border-line/70 bg-surface px-3 py-2.5 text-xs text-muted">
          <Sparkles size={14} className="mt-0.5 shrink-0 text-accent" aria-hidden="true" />
          <span>
            Using <strong className="font-medium text-fg">FigJam</strong> or <strong className="font-medium text-fg">Miro</strong> with
            Claude Code or Codex? Ask your agent to call Shapewall&apos;s <code className="font-mono text-fg">whiteboard_manifest</code>{' '}
            tool and upload straight through the Figma or Miro MCP.
          </span>
        </p>

        {error ? (
          <p role="alert" className="rounded-lg border border-bad/40 bg-bad/10 px-3 py-2 text-xs text-bad">
            {error}
          </p>
        ) : null}
      </div>
    </Dialog>
  )
}
