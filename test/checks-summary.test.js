import { test } from 'node:test'
import assert from 'node:assert/strict'
import { categoryTotals, checkedViews, collectIssues } from '../client/src/board/checks/model.js'

const report = (runner, { state = 'complete', budgets = null, findings = [] } = {}) => ({
  state,
  profile: { runner, seo: false },
  budgets,
  metrics: {},
  findings,
})
const view = (pageId, viewport, runs) => ({ pageId, viewport, runs: runs.map(([r, state = 'current']) => ({ report: r, state })) })

test('a category with no checked views is "Not checked", never "No issues" (B-03)', () => {
  const views = [view('home', 'desktop', [[report('playwright')]]), view('pricing', 'desktop', [])]
  const totals = Object.fromEntries(categoryTotals(views, collectIssues(views)).map((t) => [t.id, t]))
  assert.equal(totals.reliability.checked, 1)
  assert.equal(totals.reliability.unchecked, false)
  for (const id of ['performance', 'accessibility']) {
    assert.equal(totals[id].checked, 0, id)
    assert.equal(totals[id].unchecked, true, id)
    assert.equal(totals[id].warnings, 0, id)
  }
})

test('nothing ran at all: every category is unchecked', () => {
  const views = [view('home', 'desktop', []), view('home', 'phone', [])]
  for (const t of categoryTotals(views, [])) assert.equal(t.unchecked, true, t.id)
})

test('runner coverage: lighthouse and budgeted load runs check performance, axe checks accessibility, stale and failed runs do not count', () => {
  assert.equal(checkedViews([view('a', 'desktop', [[report('lighthouse')]])], 'performance'), 1)
  assert.equal(checkedViews([view('a', 'desktop', [[report('playwright')]])], 'performance'), 0)
  assert.equal(checkedViews([view('a', 'desktop', [[report('playwright', { budgets: { thresholds: {} } })]])], 'performance'), 1)
  assert.equal(checkedViews([view('a', 'desktop', [[report('axe')]])], 'accessibility'), 1)
  assert.equal(checkedViews([view('a', 'desktop', [[report('axe'), 'stale']])], 'accessibility'), 0)
  assert.equal(checkedViews([view('a', 'desktop', [[report('axe', { state: 'failed' })]])], 'accessibility'), 0)
  assert.equal(checkedViews([view('a', 'desktop', [[report('playwright-flow')]])], 'reliability'), 1)
})
