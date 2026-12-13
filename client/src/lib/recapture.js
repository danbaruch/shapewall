// The Recapture menu's sums (board/RecaptureMenu.jsx): which pages each
// choice covers, the words for a count, the terminal command for a board
// with no agent connected, and the per-page state of a running job. Pure;
// tested in test/recapture-client.test.js.
import { ACTIVE_STATES as JOB_ACTIVE, isActive as jobActive } from '../../../src/shared/recapture-job.js'

export { JOB_ACTIVE, jobActive }

// "1 page", "12 pages".
export const pageCount = (count) => `${count} ${count === 1 ? 'page' : 'pages'}`
// The action, with its count: "Recapture 12 pages".
export const recaptureLabel = (count) => `Recapture ${pageCount(count)}`

// The choices, in menu order: { id, label, pages: [id] }.
//   all       every page of the board
//   group     the group of the focused page (none when nothing is focused)
//   selected  the pages ticked in selection mode
//   comments  the pages with open comments
// `pages`: the board's pages ({ id, group }); `comments`: { pageId, status };
// variants' comments count for their page (`pageOf`).
export function recaptureScopes({ pages = [], focusedPage = null, selected = [], comments = [], pageOf = (id) => id } = {}) {
  const ids = pages.map((page) => page.id)
  const known = new Set(ids)
  const group = focusedPage ? pages.find((page) => page.id === focusedPage)?.group || null : null
  const open = new Set()
  for (const comment of comments) {
    if (comment?.status !== 'open') continue
    const id = pageOf(comment.pageId)
    if (known.has(id)) open.add(id)
  }
  const ticked = new Set(selected)
  return [
    { id: 'all', label: 'All pages', pages: ids },
    group
      ? { id: 'group', label: `This group: ${group}`, group, pages: pages.filter((page) => page.group === group).map((page) => page.id) }
      : null,
    { id: 'selected', label: 'Selected pages', pages: ids.filter((id) => ticked.has(id)) },
    { id: 'comments', label: 'Pages with open comments', pages: ids.filter((id) => open.has(id)) },
  ].filter(Boolean)
}

// The command that does the same from the project folder: capture these
// pages there, then push them (`shapewall push --pages ... --capture`).
// Ids only (they match [a-z0-9-]), so nothing needs more quoting.
export function recaptureCommand({ origin, board, pages }) {
  const remote = origin ? ` --remote ${origin}` : ''
  return `npx shapewall push${remote} --board ${board} --pages "${pages.join(',')}" --capture`
}

// Each page's state on the board while a job runs (and the failures of the
// one that just ended): Map(pageId -> { state, error }). Pages done are left
// out: their new capture is on the board.
export function jobPageStates(job) {
  const map = new Map()
  if (!job?.pages) return map
  const active = jobActive(job)
  for (const [id, page] of Object.entries(job.pages)) {
    if (page.state === 'failed') map.set(id, { state: 'failed', error: page.error || 'Not captured' })
    else if (active && page.state !== 'done') map.set(id, { state: page.state === 'capturing' ? 'capturing' : 'waiting', error: null })
  }
  return map
}

// The toolbar's words for a job: "Recapturing 3 of 12", "Checking 3 of 12", "Waiting for an agent".
export function jobStatus(job) {
  if (!job) return null
  const { done = 0, total = 0, failed = 0 } = job
  const checksOnly = job.mode === 'checks'
  if (job.state === 'queued') return `Waiting for an agent (${pageCount(total)})`
  if (jobActive(job)) return `${checksOnly ? 'Checking' : 'Recapturing'} ${done + failed} of ${total}`
  if (job.state === 'cancelled') return checksOnly ? 'Checks cancelled' : 'Recapture cancelled'
  if (job.state === 'expired') return job.error || (checksOnly ? 'Checks stopped' : 'Recapture stopped')
  if (failed) return `${failed} of ${total} failed`
  return `${checksOnly ? 'Checked' : 'Recaptured'} ${pageCount(done)}`
}
