import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { RECAPTURE } from '../../../../src/shared/recapture-job.js'
import { STATIC, api } from '../../lib/api'
import { useResource } from '../../lib/hooks'
import { jobActive, jobPageStates, pageCount } from '../../lib/recapture'

// A local capture request waits this long for its capture to show up.
const PENDING_MS = 120_000

// The Recapture menu's state (RecaptureMenu.jsx) for the board:
//   mode      'local'  this machine captures (a local board: useCapture's
//                      startCapture), and may run Checks on those pages after
//             'hosted' a member of a hosted board (or the public demo, whose
//                      in-browser backend plays the server): a recapture job
//                      a connected machine takes (src/hosted/board-recapture.js)
//             null     nothing to offer (a viewer, a guest, a static export)
//   job       the hosted board's job: running, or ended a moment ago
//   agents    the machines ready to take one ([] : show the command instead)
//   selecting selection mode: the sidebar's pages get checkboxes
//   pageStates Map(pageId -> { state, error }) for the cards and the sidebar
export function useRecapture({
  boardId,
  info,
  canCapture,
  capture,
  startCapture,
  setNotice,
  refetchView,
  refetchChecks = null,
  canRecheck = false,
}) {
  const mode = canCapture ? 'local' : info?.hosted && info?.permissions?.recapture === true && !STATIC ? 'hosted' : null
  const url = mode === 'hosted' ? `/api/boards/${encodeURIComponent(boardId)}/recapture` : null
  const [fast, setFast] = useState(false)
  const query = useResource(url, { pollMs: fast ? 1500 : 15000 })
  const { refetch } = query
  const job = query.data?.job || null
  const active = jobActive(job)
  useEffect(() => setFast(active), [active])

  // A page that landed shows its new capture: the board refetches when the
  // job's done count moves on or the job ends.
  const landed = job ? `${job.id}:${job.done}:${job.state}` : ''
  const lastLanded = useRef(landed)
  useEffect(() => {
    if (landed === lastLanded.current) return
    lastLanded.current = landed
    if (job?.done || job?.failed) {
      refetchView?.()
      if (job?.mode === 'checks' || job?.mode === 'capture-and-checks') refetchChecks?.()
    }
  }, [landed, job?.done, job?.failed, job?.mode, refetchView, refetchChecks])

  // An ended job's line stays a few seconds, or until dismissed when pages failed.
  const [dismissed, setDismissed] = useState(null)
  const [settled, setSettled] = useState(null)
  useEffect(() => {
    if (!job || active || job.failed || job.state === 'expired') return undefined
    const timer = window.setTimeout(() => setSettled(job.id), 6000)
    return () => window.clearTimeout(timer)
  }, [job, active])
  const shownJob = job && dismissed !== job.id && settled !== job.id ? job : null

  // Selection mode.
  const [selecting, setSelectingState] = useState(false)
  const [selected, setSelected] = useState(() => new Set())
  const [selectionChecks, setSelectionChecks] = useState(false)
  const [selectionSeo, setSelectionSeo] = useState(true)
  const setSelecting = useCallback((on, checks = false, seo = true) => {
    setSelectionChecks(Boolean(on && checks))
    setSelectionSeo(Boolean(seo))
    setSelectingState(Boolean(on))
    if (!on) setSelected(new Set())
  }, [])
  const toggle = useCallback(
    (id) =>
      setSelected((current) => {
        const next = new Set(current)
        if (next.has(id)) next.delete(id)
        else next.add(id)
        return next
      }),
    [],
  )
  // A local capture: the pages it covers capture until it ends; then Checks
  // on those pages when asked for. The request is matched to the first
  // capture that started after it on the same board (a startedAt newer than
  // the one the board showed when we asked; no clocks compared), so a capture
  // that started and ended between two polls still counts, and switching
  // boards never fires Checks on the wrong board.
  const pending = useRef(null)
  const [localPages, setLocalPages] = useState(null)
  useEffect(() => {
    setSelecting(false)
    pending.current = null
    setLocalPages(null)
  }, [boardId, setSelecting])
  const running = Boolean(capture?.running)
  const startedAt = Date.parse(capture?.startedAt || '') || 0
  const ended = Boolean(capture?.finishedAt) && !running
  const lastStarted = useRef(startedAt)
  lastStarted.current = startedAt
  useEffect(() => {
    const ours = pending.current
    if (!ours || ours.boardId !== boardId) return
    if (Date.now() - ours.at > PENDING_MS && !localPages) {
      pending.current = null
      return
    }
    const matched = startedAt > ours.after
    if (!matched) return
    if (running) {
      if (!localPages) setLocalPages(new Set(ours.pages))
      return
    }
    if (!ended) return
    const done = ours
    pending.current = null
    setLocalPages(null)
    if (done.checks && capture?.state !== 'failed') {
      api
        .post(`/api/boards/${encodeURIComponent(done.boardId)}/checks/run`, { seo: done.seo !== false, pages: done.pages })
        .then(() => setNotice?.({ tone: 'info', text: `Checks running on ${pageCount(done.pages.length)}.` }))
        .catch((error) => setNotice?.({ tone: 'bad', text: error.message || 'Checks did not start.' }))
    }
  }, [running, ended, startedAt, localPages, capture?.state, boardId, setNotice])

  const [starting, setStarting] = useState(false)
  const start = useCallback(
    async (pages, { checks = false, seo = true, mode: requestedMode = null, all = false } = {}) => {
      if (!pages?.length || starting) return false
      if (mode === 'hosted' && pages.length > RECAPTURE.pagesMax) {
        setNotice?.({ tone: 'bad', text: `Select up to ${RECAPTURE.pagesMax} pages at a time.` })
        return false
      }
      if (mode === 'local') {
        pending.current = {
          boardId,
          pages,
          checks: Boolean(checks && canRecheck),
          seo: Boolean(seo),
          at: Date.now(),
          after: lastStarted.current,
        }
        const ok = await startCapture(null, all ? null : pages)
        if (ok === false) pending.current = null
        else setSelecting(false)
        return ok !== false
      }
      if (mode !== 'hosted') return false
      const jobMode = requestedMode || (checks ? 'capture-and-checks' : 'capture')
      setStarting(true)
      try {
        const result = await api.post(url, {
          pages,
          ...(jobMode !== 'capture' ? { mode: jobMode, seo: Boolean(seo) } : {}),
        })
        setSelecting(false)
        if (result?.merged)
          setNotice?.({
            tone: 'info',
            text: `Added to the ${jobMode === 'checks' ? 'checks run' : 'recapture'} waiting for an agent (${pageCount(result.job.total)}).`,
          })
        setDismissed(null)
        await refetch()
        return true
      } catch (error) {
        setNotice?.({
          tone: 'bad',
          text: error.message || (jobMode === 'checks' ? 'Checks did not start.' : 'The recapture did not start.'),
        })
        refetch()
        return false
      } finally {
        setStarting(false)
      }
    },
    [boardId, mode, starting, startCapture, canRecheck, url, refetch, setNotice, setSelecting],
  )
  const [cancelling, setCancelling] = useState(false)
  const cancel = useCallback(async () => {
    if (mode !== 'hosted') return
    setCancelling(true)
    try {
      await api.post(`${url}/cancel`, { id: job?.id })
    } catch (error) {
      setNotice?.({ tone: 'bad', text: error.message || 'The recapture could not be cancelled.' })
    } finally {
      setCancelling(false)
      refetch()
    }
  }, [mode, url, refetch, setNotice, job?.id])

  // No agent to take a job: the command for these pages, in a dialog (RecaptureCommand).
  const [command, setCommand] = useState(null)
  const showCommand = useCallback(
    (scope) => {
      setSelecting(false)
      setCommand(scope?.pages?.length ? { pages: scope.pages } : null)
    },
    [setSelecting],
  )
  const agents = query.data?.agents
  // Selection mode's action: the same rule as a menu choice.
  const choose = useCallback(
    (pages) => {
      if (mode === 'hosted' && !query.data) return refetch()
      return mode === 'hosted' && !agents?.length ? showCommand({ pages }) : start(pages, { checks: selectionChecks, seo: selectionSeo })
    },
    [mode, agents, showCommand, start, query.data, refetch, selectionChecks, selectionSeo],
  )

  const pageStates = useMemo(() => {
    if (mode === 'hosted') return jobPageStates(shownJob)
    const map = new Map()
    if (localPages) for (const id of localPages) map.set(id, { state: 'capturing', error: null })
    return map
  }, [mode, shownJob, localPages])

  return {
    mode,
    job: shownJob,
    active,
    agents: query.data?.agents || [],
    loaded: mode !== 'hosted' || Boolean(query.data),
    unavailable: mode === 'hosted' && !query.data && Boolean(query.error),
    retry: refetch,
    otherBoard: query.data?.otherBoard || null,
    canRecheck: mode === 'local' ? Boolean(canRecheck) : mode === 'hosted' && Boolean(query.data?.agents?.length),
    selecting,
    setSelecting,
    selected,
    toggle,
    start,
    choose,
    starting,
    command,
    showCommand,
    cancel,
    cancelling,
    dismiss: () => job && setDismissed(job.id),
    pageStates,
  }
}
