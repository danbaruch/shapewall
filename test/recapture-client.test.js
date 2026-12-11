// The Recapture menu's sums (client/src/lib/recapture.js): each choice's
// pages and count, the command for a board with no agent, the per-page
// states and the toolbar's words for a job.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { jobPageStates, jobStatus, pageCount, recaptureCommand, recaptureLabel, recaptureScopes } from '../client/src/lib/recapture.js'
import { toolbarItems } from '../client/src/board/toolbarFit.js'

const PAGES = [
  { id: 'home', group: 'Marketing' },
  { id: 'pricing', group: 'Marketing' },
  { id: 'app', group: 'App' },
  { id: 'settings', group: 'App' },
]

test('scopes: all, the focused group, selected and pages with open comments, with their pages', () => {
  const scopes = recaptureScopes({
    pages: PAGES,
    focusedPage: 'app',
    selected: ['pricing', 'settings', 'gone'],
    comments: [
      { pageId: 'home', status: 'open' },
      { pageId: 'home', status: 'open' },
      { pageId: 'pricing', status: 'resolved' },
      { pageId: 'variant:v1', status: 'open' },
    ],
    pageOf: (id) => (id === 'variant:v1' ? 'settings' : id),
  })
  assert.deepEqual(
    scopes.map((scope) => [scope.id, scope.pages]),
    [
      ['all', ['home', 'pricing', 'app', 'settings']],
      ['group', ['app', 'settings']],
      ['selected', ['pricing', 'settings']],
      ['comments', ['home', 'settings']],
    ],
  )
  assert.equal(scopes[1].label, 'This group: App')
  // Nothing focused: no group choice.
  assert.deepEqual(
    recaptureScopes({ pages: PAGES }).map((scope) => scope.id),
    ['all', 'selected', 'comments'],
  )
})

test('words: counts and the action', () => {
  assert.equal(pageCount(1), '1 page')
  assert.equal(pageCount(12), '12 pages')
  assert.equal(recaptureLabel(3), 'Recapture 3 pages')
  assert.equal(recaptureLabel(1), 'Recapture 1 page')
})

test('the command: the real push syntax, ids only', () => {
  assert.equal(
    recaptureCommand({ origin: 'https://wall.example.com', board: 'marketing', pages: ['home', 'pricing'] }),
    'npx shapewall push --remote https://wall.example.com --board marketing --pages "home,pricing" --capture',
  )
})

test('job states for the cards, and the toolbar words', () => {
  const job = {
    state: 'capturing',
    total: 4,
    done: 1,
    failed: 1,
    pages: {
      home: { state: 'done' },
      pricing: { state: 'capturing' },
      app: { state: 'waiting' },
      settings: { state: 'failed', error: 'Timed out' },
    },
  }
  const states = jobPageStates(job)
  assert.equal(states.has('home'), false, 'a page done shows its new capture, no mark')
  assert.equal(states.get('pricing').state, 'capturing')
  assert.equal(states.get('app').state, 'waiting')
  assert.deepEqual(states.get('settings'), { state: 'failed', error: 'Timed out' })
  assert.equal(jobStatus(job), 'Recapturing 2 of 4')
  assert.equal(jobStatus({ ...job, state: 'queued', done: 0, failed: 0 }), 'Waiting for an agent (4 pages)')
  assert.equal(jobStatus({ ...job, state: 'done', failed: 0, done: 4 }), 'Recaptured 4 pages')
  assert.equal(jobStatus({ ...job, state: 'done' }), '1 of 4 failed')
  assert.equal(jobStatus({ ...job, state: 'cancelled' }), 'Recapture cancelled')
  assert.equal(jobStatus({ ...job, state: 'expired', error: 'No agent picked it up.' }), 'No agent picked it up.')
  // Ended: only the failures stay.
  const ended = jobPageStates({ ...job, state: 'done' })
  assert.deepEqual([...ended.keys()], ['settings'])
  assert.equal(jobPageStates(null).size, 0)
})

test('the toolbar fit counts the recapture status', () => {
  const text = (value) => value.length * 7
  const without = toolbarItems({ text, title: 'Board', capture: true })
  const withStatus = toolbarItems({ text, title: 'Board', capture: true, recapture: 'Recapturing 3 of 12' })
  assert.equal(withStatus.left.length, without.left.length + 1)
  assert.ok(withStatus.left.find((item) => item.id === 'recapture-status').full > 100)
})
