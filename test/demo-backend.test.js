// The public demo's in-browser backend (client/src/demo): its console and
// board flows, the guest view, the scripted chat, and parity with the real
// hosted server: for every role, the same requests get the same answers.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { createDemoBackend } from '../client/src/demo/backend.js'
import { demoChecks } from '../client/src/demo/checks.js'
import { agentRows } from '../client/src/settings/agentRows.js'
import { KNOWN_AGENTS } from '../src/agent/acp/detect.js'
import { logoForAgent } from '../src/agent/agent-logos.js'
import { validateReport } from '../src/checks/schema.js'
import { compareReports } from '../src/checks/comparison.js'
import {
  INVITE_DAYS,
  NOTES_PROJECT,
  PERSONA_ORDER,
  REVIEW_SHARE,
  SHARE_DAYS,
  TOKEN_SCOPES,
  USERS,
  WEBSITE_PROJECT,
  WORKSPACE_ID,
  seedState,
} from '../client/src/demo/fixtures.js'
import { INVITE_DAYS as SERVER_INVITE_DAYS, TOKEN_SCOPES as SERVER_SCOPES } from '../src/hosted/app.js'
import { SHARE_DAYS as SERVER_SHARE_DAYS } from '../src/hosted/shares.js'
import {
  DEFAULT_POLICY as SERVER_DEFAULT_POLICY,
  effectiveAgentSettings as serverEffective,
  isAgentSettingsLoosening as serverLoosening,
} from '../src/hosted/agent-policy.js'
import {
  effectiveDemoAgentSettings,
  isDemoSettingsLoosening,
  nextDemoOverrides,
  projectAgentDefaults,
} from '../client/src/demo/backend/routes-agents.js'
import { followProjectDefaults } from '../client/src/demo/backend/routes-projects.js'
import { createProject, invite, reauth, signUp, startHostedServer } from './hosted-helpers.js'

const userId = (handle) => USERS.find((item) => item.handle === handle).id
const ws = (rest = '') => `/api/workspaces/${WORKSPACE_ID}${rest}`

// A small export: the board view and comments the backend reads.
const PAGES = [
  { id: 'home', title: 'Home', group: 'Marketing', viewports: ['desktop', 'phone'] },
  { id: 'pricing', title: 'Pricing', group: 'Marketing', viewports: ['desktop', 'phone'] },
  { id: 'dashboard', title: 'Dashboard', group: 'App', viewports: ['desktop', 'phone'] },
]
const EXPORT = {
  'data/boards/demo.json': {
    board: { id: 'demo', title: 'Lumen Notes (demo)', groups: ['Marketing', 'App'], pages: PAGES },
    viewports: { desktop: { width: 1440, height: 2200 }, phone: { width: 390, height: 1800 } },
    manifest: { pages: { home: {}, pricing: {}, dashboard: {} } },
    captures: { home: {}, pricing: {}, dashboard: {} },
    links: { home: ['pricing', 'dashboard'] },
    // Steps are page ids (and forks), as the server's listJourneys gives them.
    journeys: [
      { id: 'buy', name: 'Buy', steps: ['home', 'pricing'] },
      {
        id: 'tour',
        name: 'Tour',
        steps: [
          'home',
          {
            branches: [
              { id: 'plans', label: 'Plans', steps: ['pricing'] },
              { id: 'app', label: 'App', steps: ['dashboard'] },
            ],
          },
        ],
      },
      { id: 'sign-in', name: 'Sign in', steps: ['home', 'dashboard'] },
    ],
    versions: {},
    environments: [{ id: 'staging' }, { id: 'production' }],
    variants: [],
    commentCounts: {},
  },
  'data/boards/demo/comments.json': {
    comments: [
      {
        id: 1,
        pageId: 'pricing',
        viewport: 'desktop',
        x: 10,
        y: 10,
        body: 'Make Plus primary. @agent',
        author: 'Robin',
        status: 'open',
        createdAt: '2026-09-30T10:00:00.000Z',
        replies: [{ id: 1, author: 'Coding agent', body: 'Done.', createdAt: '2026-09-30T11:00:00.000Z' }],
        agentStatus: 'done',
      },
      {
        id: 2,
        pageId: 'home',
        viewport: 'phone',
        x: 50,
        y: 50,
        body: 'Shorter label.',
        author: 'Mei',
        status: 'open',
        createdAt: '2026-09-30T12:00:00.000Z',
        replies: [],
      },
    ],
  },
}

function demo(change = () => {}, location = { project: NOTES_PROJECT }) {
  const state = seedState(Date.parse('2026-10-01T15:00:00.000Z'))
  change(state)
  const saves = { count: 0 }
  const backend = createDemoBackend({
    state,
    location,
    now: () => Date.parse('2026-10-01T15:00:00.000Z'),
    loadJson: async (url) => structuredClone(EXPORT[url] ?? Promise.reject(new Error(url))),
    save: () => (saves.count += 1),
  })
  const call = async (method, path, body) => {
    const [pathname, search = ''] = path.split('?')
    return backend.handle({ method, path: pathname, search: search ? `?${search}` : '', body })
  }
  return { state, backend, call, saves }
}
const as = (role) => (state) => (state.viewAs = role)

test('demo checks count the same on every poll (the shared fixtures are never changed)', () => {
  // Pages whose fixtures list findings and get run-level duplicates added.
  const base = EXPORT['data/boards/demo.json']
  const extra = ['blog', 'blog-post', 'features', 'templates', 'status'].map((id) => ({
    id,
    title: id,
    path: `/${id}`,
    group: 'Marketing',
    viewports: ['desktop'],
  }))
  const view = { ...base, board: { ...base.board, pages: [...base.board.pages, ...extra] } }
  const now = Date.parse('2026-10-01T15:00:00.000Z')
  const count = () =>
    demoChecks(view, { now })
      .views.flatMap((v) => v.runs.filter((r) => r.runner === 'playwright').map((r) => r.report.findings.length))
      .reduce((a, b) => a + b, 0)
  const first = count()
  assert.ok(first > 0)
  assert.equal(count(), first)
  assert.equal(count(), first)
})

test('fictional diagnostic fixtures are valid reports and demo guest access is explicitly scoped', async () => {
  const checks = demoChecks(EXPORT['data/boards/demo.json'], { now: Date.parse('2026-10-01T15:00:00.000Z') })
  assert.equal(checks.demo, true)
  assert.equal(checks.views[0].canvasCapture, true)
  const other = demoChecks(EXPORT['data/boards/demo.json'], { environment: 'production' })
  assert.equal(other.views[0].captureUnverified, true)
  assert.notEqual(other.views[0].report.id, checks.views[0].report.id)
  const reports = checks.views.flatMap((v) => v.runs.flatMap((r) => r.history))
  for (const report of reports) {
    validateReport(report)
    assert.ok(report.completeness.limitations.some((s) => s.includes('Sample data')))
    if (report.profile.runner === 'axe') assert.equal(report.state, 'partial')
  }
  assert.deepEqual([...new Set(reports.map((r) => r.profile.runner))].sort(), ['axe', 'lighthouse', 'playwright', 'playwright-flow'])
  // B-24: plain sample-data wording, never builder words like "fixture".
  assert.doesNotMatch(JSON.stringify(checks), /fixture|fictional/i)
  const run = checks.views.find((v) => v.pageId === 'pricing').runs.find((r) => r.runner === 'lighthouse')
  assert.equal(compareReports(run.history[1], run.history[0]).comparable, false)
  assert.equal(compareReports(run.history[1], run.history[0], { allowBuildChange: true }).comparable, true)
  const owner = demo()
  assert.equal((await owner.call('GET', '/api/info')).json.checksAvailable, true)
  assert.equal((await owner.call('GET', '/api/boards/demo/checks')).json.demo, true)
  const guest = demo(as('guest'))
  assert.equal((await guest.call('GET', '/api/boards/demo/checks')).status, 404)
  const share = guest.state.shares.find((s) => s.id === REVIEW_SHARE)
  share.includeChecks = true
  assert.equal((await guest.call('GET', '/api/info')).json.checksAvailable, true)
  assert.equal((await guest.call('GET', '/api/boards/demo/checks')).status, 200)
  share.revokedAt = '2026-10-01T14:00:00.000Z'
  assert.equal((await guest.call('GET', '/api/boards/demo/checks')).status, 401)
})

test('the demo offers the same choices as the server', () => {
  assert.deepEqual(INVITE_DAYS, SERVER_INVITE_DAYS)
  assert.deepEqual(SHARE_DAYS, SERVER_SHARE_DAYS)
  assert.deepEqual(
    TOKEN_SCOPES,
    // Not in the demo: moving a project, and the link of a connected agent
    // (granted by approving `shapewall agent connect`, never ticked).
    SERVER_SCOPES.filter((scope) => !['import', 'agent'].includes(scope)),
  )
})

test('fixtures: fictional, with every role, pending invites, share links, tokens and an audit trail', () => {
  const state = seedState()
  const roles = new Set(state.memberships.filter((item) => item.workspaceId === WORKSPACE_ID).map((item) => item.role))
  assert.deepEqual([...roles].sort(), ['admin', 'member', 'owner', 'viewer'])
  assert.ok(state.memberships.filter((item) => item.workspaceId === WORKSPACE_ID).length >= 6)
  assert.ok(state.invites.some((item) => !item.usedAt && !item.revokedAt))
  assert.ok(state.shares.filter((item) => !item.revokedAt).length >= 2)
  assert.ok(state.tokens.length >= 3)
  assert.ok(state.audit.length >= 20)
  assert.equal(state.projects.filter((item) => item.workspaceId === WORKSPACE_ID).length, 2)
  const text = JSON.stringify(state)
  for (const email of text.match(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g) || []) assert.match(email, /@example\.com$/, email)
  assert.ok(!/localhost|127\.0\.0\.1/.test(text))
})

test('invite as an admin: it shows in invites, the access overview and the audit log', async () => {
  const { call } = demo(as('admin'))
  const made = await call('POST', ws('/invites'), { role: 'member', expiresInDays: 7 })
  assert.equal(made.status, 201)
  assert.match(made.json.url, /^https:\/\/shapewall\.example\/invite#/)
  const invites = await call('GET', ws('/invites'))
  assert.ok(invites.json.pending.some((item) => item.id === made.json.invite.id && item.createdBy.handle === 'jo'))
  const access = await call('GET', ws('/access'))
  assert.equal(access.json.pendingInvites.member, 2)
  const log = await call('GET', ws('/audit'))
  assert.equal(log.json.entries[0].action, 'invite_created')
  assert.equal(log.json.entries[0].actor.label, 'Jo Park')
  // Admins invite up to admin, never an owner.
  assert.equal((await call('POST', ws('/invites'), { role: 'owner', expiresInDays: 7 })).status, 403)
})

test('change a role: members and access follow, the audit log says so, and demoting revokes their links', async () => {
  const { call, state } = demo()
  const priya = userId('priya')
  // Priya made a share link; demoting her below admin ends it.
  state.shares.push({ ...state.shares[0], id: 'sh_4c756d0000000000000000ff', createdBy: priya, revokedAt: null })
  const changed = await call('PATCH', ws(`/members/${priya}`), { role: 'member' })
  assert.equal(changed.status, 200)
  assert.deepEqual(changed.json.revoked, { invites: 0, shares: 1, tokens: 1 }, "her agent's token goes with her admin role")
  const detail = await call('GET', ws())
  assert.equal(detail.json.members.find((item) => item.userId === priya).role, 'member')
  const access = await call('GET', ws('/access'))
  assert.equal(access.json.people.find((item) => item.userId === priya).access, 'comment')
  const log = await call('GET', ws('/audit?limit=2'))
  assert.deepEqual(
    log.json.entries.map((item) => item.action),
    ['member_grants_revoked', 'member_role_changed'],
  )
})

test('share links: create, open as its guest, guest comments are audited, revoke ends the visit', async () => {
  const { call, state, backend } = demo()
  const made = await call('POST', ws(`/projects/${WEBSITE_PROJECT}/shares`), { mode: 'comment', expiresInDays: 7, name: 'Review' })
  assert.equal(made.status, 201)
  assert.match(made.json.url, /index\.html\?share=sh_[a-f0-9]{24}$/)
  backend.setViewAs('guest', { shareId: made.json.share.id })
  const info = await call('GET', '/api/info')
  assert.equal(info.json.role, 'guest')
  assert.deepEqual(info.json.permissions, {
    comment: true,
    reply: true,
    resolve: false,
    edit: false,
    delete: false,
    react: false,
    recapture: false,
    exportBoard: false,
    importBoard: false,
  })
  assert.equal(info.json.agent, undefined, 'no chat for guests')
  assert.equal(info.json.consoleUrl, undefined)
  const boards = await call('GET', '/api/boards')
  assert.deepEqual(
    boards.json.boards.map((item) => item.id),
    ['website'],
  )
  const view = await call('GET', '/api/boards/website')
  assert.deepEqual(
    view.json.board.pages.map((page) => page.id),
    ['home', 'pricing'],
  )
  const posted = await call('POST', '/api/boards/website/comments', { pageId: 'home', viewport: 'desktop', x: 5, y: 5, body: 'Looks good' })
  assert.equal(posted.status, 201)
  assert.equal(posted.json.comment.author, 'Taylor (guest)')
  assert.equal(posted.json.comment.authorGuest, true)
  assert.equal((await call('POST', `/api/boards/website/comments/${posted.json.comment.id}/resolve`, {})).status, 403)
  // Members' handles and agent details never reach a guest.
  const list = await call('GET', '/api/boards/website/comments')
  assert.ok(list.json.comments.every((item) => item.authorHandle === undefined && item.agentStatus === null))
  backend.setViewAs('owner')
  const log = await call('GET', ws('/audit?limit=1'))
  assert.equal(log.json.entries[0].action, 'guest_commented')
  assert.equal(log.json.entries[0].actor.type, 'guest')
  assert.equal((await call('DELETE', ws(`/projects/${WEBSITE_PROJECT}/shares/${made.json.share.id}`))).status, 200)
  backend.setViewAs('guest')
  assert.equal((await call('GET', '/api/info')).status, 401)
  assert.equal(state.guestShareId, made.json.share.id)
})

test('board: comments seeded from the export as accounts; edit own, delete own or as admin', async () => {
  const member = demo(as('member'))
  const list = await member.call('GET', '/api/boards/demo/comments')
  const robins = list.json.comments.find((item) => item.id === 1)
  assert.equal(robins.author, 'Robin Ash')
  assert.equal(robins.authorHandle, 'robin')
  assert.equal(robins.replies[0].agent, true)
  assert.equal(robins.authorUserId, undefined, 'internal fields stay inside')
  assert.equal((await member.call('PATCH', '/api/boards/demo/comments/1', { body: 'Changed' })).status, 403)
  assert.equal((await member.call('PATCH', '/api/boards/demo/comments/2', { body: 'Changed' })).status, 200)
  assert.equal((await member.call('DELETE', '/api/boards/demo/comments/1')).status, 403)
  assert.equal((await member.call('POST', '/api/boards/demo/comments/1/resolve', {})).status, 200)
  const admin = demo(as('admin'))
  assert.equal((await admin.call('DELETE', '/api/boards/demo/comments/1')).status, 200)
  const viewer = demo(as('viewer'))
  assert.equal((await viewer.call('POST', '/api/boards/demo/comments', { pageId: 'home', x: 1, y: 1, body: 'x' })).status, 403)
  assert.equal((await viewer.call('GET', '/api/info')).json.readOnly, true)
  // Journeys and captures are refused like on a hosted board.
  assert.equal((await admin.call('POST', '/api/boards/demo/journeys', {})).status, 403)
  assert.equal((await admin.call('POST', '/api/boards/demo/capture', {})).status, 403)
})

test('board: a comment placed on one side of a compare card keeps its environment, as on the server', async () => {
  const member = demo(as('member'))
  const spot = { pageId: 'home', viewport: 'desktop', x: 20, y: 30, body: 'Only on production' }
  const posted = await member.call('POST', '/api/boards/demo/comments', { ...spot, environment: 'production' })
  assert.equal(posted.status, 201)
  assert.equal(posted.json.comment.environment, 'production')
  const listed = (await member.call('GET', '/api/boards/demo/comments')).json.comments.find((item) => item.id === posted.json.comment.id)
  assert.equal(listed.environment, 'production')
  const plain = await member.call('POST', '/api/boards/demo/comments', spot)
  assert.equal(plain.json.comment.environment, undefined)
  const bad = await member.call('POST', '/api/boards/demo/comments', { ...spot, environment: 'nowhere' })
  assert.equal(bad.status, 400)
  assert.equal(bad.json.error.code, 'invalid_environment')
})

test('the second project is made from part of the export', async () => {
  const { call } = demo(() => {}, { project: WEBSITE_PROJECT })
  const view = await call('GET', '/api/boards/website')
  assert.equal(view.json.board.id, 'website')
  assert.deepEqual(view.json.board.groups, ['Marketing'])
  assert.deepEqual(Object.keys(view.json.captures), ['home', 'pricing'])
  assert.deepEqual(view.json.links.home, ['pricing'])
  // Journeys keep their steps on the board's pages: "Sign in" loses its
  // second page and goes; "Tour" loses a branch and falls back to its path.
  assert.deepEqual(
    view.json.journeys.map((item) => [item.id, item.steps, item.pages, item.paths.length, item.branching]),
    [
      ['buy', ['home', 'pricing'], ['home', 'pricing'], 1, false],
      ['tour', ['home', 'pricing'], ['home', 'pricing'], 1, false],
    ],
  )
  assert.deepEqual((await call('GET', '/api/boards/website/journeys')).json.journeys, view.json.journeys)
  assert.equal(view.json.environments.length, 1)
  const comments = await call('GET', '/api/boards/website/comments')
  assert.ok(comments.json.comments.length >= 2)
})

test('comment routes answer like the server: unknown boards, pages, viewports, anchors, statuses and filters', async () => {
  const { call } = demo(as('owner'))
  for (const [method, path] of [
    ['GET', '/api/boards/nope/comments'],
    ['POST', '/api/boards/nope/comments'],
    ['PATCH', '/api/boards/nope/comments/1'],
    ['POST', '/api/boards/nope/comments/1/replies'],
    ['POST', '/api/boards/nope/comments/1/reactions'],
    ['POST', '/api/boards/nope/comments/1/resolve'],
    ['DELETE', '/api/boards/nope/comments/1'],
  ]) {
    const answer = await call(method, path, { body: 'x', pageId: 'home', viewport: 'desktop', x: 1, y: 1, emoji: '👍' })
    assert.equal(answer.status, 404, `${method} ${path}`)
    assert.equal(answer.json.error.code, 'unknown_board', `${method} ${path}`)
  }
  const post = (body) => call('POST', '/api/boards/demo/comments', { pageId: 'home', viewport: 'desktop', x: 5, y: 5, body: 'Hi', ...body })
  const code = async (body) => (await post(body)).json.error?.code
  assert.equal((await post({ pageId: 'nowhere' })).status, 404)
  assert.equal(await code({ pageId: 'nowhere' }), 'unknown_page')
  assert.equal(await code({ viewport: 'tablet' }), 'invalid_viewport')
  assert.equal(await code({ viewport: undefined }), 'invalid_viewport')
  assert.equal(await code({ x: '5' }), 'invalid_position')
  assert.equal(await code({ y: Number.NaN }), 'invalid_position')
  assert.equal(await code({ anchor: { selector: 'script; alert(1)', dx: 0.5, dy: 0.5 } }), 'invalid_anchor')
  assert.equal(await code({ anchor: { selector: '#plans', dx: 2, dy: 0.5 } }), 'invalid_anchor')
  const anchored = await post({ anchor: { selector: '#plans', text: '  Plans  ', dx: 0.123456, dy: 0.5, extra: true }, body: 'Ask @mei' })
  assert.equal(anchored.status, 201)
  assert.deepEqual(anchored.json.comment.anchor, { selector: '#plans', text: 'Plans', dx: 0.1235, dy: 0.5 })
  const id = anchored.json.comment.id

  const patch = (body) => call('PATCH', `/api/boards/demo/comments/${id}`, body)
  assert.equal((await patch({ status: 'done' })).json.error.code, 'invalid_status')
  assert.equal((await patch({ resolution: 5 })).json.error.code, 'invalid_resolution')
  assert.equal((await patch({ fixRef: 'a\nb' })).json.error.code, 'invalid_fix_ref')
  const note = 'n'.repeat(1500)
  const resolved = await patch({ status: 'resolved', resolution: note, fixRef: ' https://example.com/pr/1 ' })
  assert.equal(resolved.json.comment.resolution, note, 'notes up to the comment limit')
  assert.equal(resolved.json.comment.fixRef, 'https://example.com/pr/1')
  assert.equal((await patch({ resolution: 'Shorter' })).json.comment.resolution, 'Shorter')
  assert.equal((await patch({ fixRef: null })).json.comment.fixRef, undefined)

  const ids = async (query) => (await call('GET', `/api/boards/demo/comments${query}`)).json.comments.map((item) => item.id).sort()
  assert.deepEqual(await ids('?status=resolved'), [id])
  assert.deepEqual(await ids('?status=open'), [1, 2])
  assert.deepEqual(await ids('?status=everything'), [1, 2, id])
  assert.deepEqual(await ids('?mention=mei'), [id])
  assert.deepEqual(await ids('?mention=@mei'), [id])
  assert.deepEqual(await ids('?mention=agent'), [1])
})

test('console caps and cleanup: project names, tokens per project, deleted projects forget their boards', async () => {
  const { call, state } = demo(as('owner'))
  const named = (name) => call('POST', ws('/projects'), { name })
  assert.equal((await named('p'.repeat(80))).status, 201)
  assert.equal((await named('q'.repeat(81))).json.error.code, 'invalid_name')
  const tokens = ws(`/projects/${NOTES_PROJECT}/tokens`)
  const live = state.tokens.filter((item) => item.projectId === NOTES_PROJECT && !item.revokedAt).length
  for (let n = live; n < 50; n += 1) assert.equal((await call('POST', tokens, { name: `t${n}` })).status, 201)
  const over = await call('POST', tokens, { name: 'one too many' })
  assert.equal(over.status, 409)
  assert.equal(over.json.error.code, 'too_many_tokens')

  // Comments and chat threads go with their project, and with its workspace.
  await call('GET', '/api/boards/demo/comments')
  assert.ok(Object.keys(state.comments).some((key) => key.startsWith(`${NOTES_PROJECT}/`)))
  assert.ok(Object.keys(state.threads).some((key) => key.startsWith(`${NOTES_PROJECT}/`)))
  assert.equal((await call('DELETE', ws(`/projects/${NOTES_PROJECT}`))).status, 200)
  assert.deepEqual(
    [...Object.keys(state.comments), ...Object.keys(state.threads)].filter((key) => key.startsWith(`${NOTES_PROJECT}/`)),
    [],
  )
  const website = demo(as('owner'), { project: WEBSITE_PROJECT })
  await website.call('GET', '/api/boards/website/comments')
  assert.ok(Object.keys(website.state.comments).length)
  // The demo keeps its main workspace (View as needs its people); the console
  // is told so, and shows Delete workspace switched off.
  assert.equal((await website.call('GET', ws())).json.features.deleteWorkspace, false)
  const kept = await website.call('DELETE', ws(), { confirm: 'Lumen' })
  assert.equal(kept.status, 409)
  assert.equal(kept.json.error.code, 'demo')
  assert.ok(Object.keys(website.state.comments).length)
  // Any other workspace deletes as on a server.
  const made = await website.call('POST', '/api/workspaces', { name: 'Scratch' })
  const scratch = made.json.workspace.id
  assert.equal((await website.call('GET', '/api/workspaces/' + scratch)).json.features.deleteWorkspace, undefined)
  assert.equal((await website.call('DELETE', '/api/workspaces/' + scratch, { confirm: 'Scratch' })).status, 200)
  assert.equal(
    website.state.workspaces.some((item) => item.id === scratch),
    false,
  )
})

test('each backend has its own copy of the fixtures', async () => {
  const one = demo(as('owner'))
  const two = demo(as('owner'))
  assert.equal((await one.call('PATCH', '/auth/me', { displayName: 'Renamed' })).status, 200)
  assert.equal(one.state.users.find((item) => item.handle === 'robin').displayName, 'Renamed')
  assert.equal(two.state.users.find((item) => item.handle === 'robin').displayName, 'Robin Ash')
  assert.equal(USERS.find((item) => item.handle === 'robin').displayName, 'Robin Ash')
  one.state.projects[1].boards[0].groups.push('App')
  assert.deepEqual(two.state.projects[1].boards[0].groups, ['Marketing', 'Content'])
})

test('a board that fails to load is tried again, and a failed chat leaves the thread free', async () => {
  const state = seedState(Date.parse('2026-10-01T15:00:00.000Z'))
  let failing = true
  const backend = createDemoBackend({
    state,
    location: { project: NOTES_PROJECT },
    now: () => Date.parse('2026-10-01T15:00:00.000Z'),
    loadJson: async (url) => {
      if (failing) throw new Error(`offline: ${url}`)
      return structuredClone(EXPORT[url])
    },
  })
  const key = `${NOTES_PROJECT}/demo/board`
  const before = structuredClone(state.threads[key] || [])
  const message = () =>
    backend.handle({
      method: 'POST',
      path: '/api/agent/boards/demo/threads/board/messages',
      search: '',
      body: { text: "What's still open?" },
    })
  await assert.rejects(message(), /offline/)
  assert.deepEqual(state.threads[key] || [], before, 'no message left behind')
  const thread = await backend.handle({ method: 'GET', path: '/api/agent/boards/demo/threads/board', search: '' })
  assert.equal(thread.json.running, false)
  await assert.rejects(backend.handle({ method: 'GET', path: '/api/boards/demo', search: '' }), /offline/)
  failing = false
  assert.equal((await backend.handle({ method: 'GET', path: '/api/boards/demo', search: '' })).status, 200)
  const answer = await message()
  assert.equal(answer.status, 200)
  for await (const event of answer.events) void event
  assert.equal(state.threads[key].at(-1).role, 'assistant')
})

test('demo chat: model and effort are known and settable before the first message', async () => {
  const { call } = demo()
  const path = '/api/agent/boards/demo/threads/chat-aaaaaaaaaaaaaaaa'
  const fresh = await call('GET', path)
  assert.deepEqual(
    fresh.json.options.map((option) => option.id),
    ['model', 'effort'],
  )
  const model = await call('POST', path + '/options', { configId: 'model', value: 'scripted-thorough' })
  assert.equal(model.status, 200)
  const effort = await call('POST', path + '/options', { configId: 'effort', value: 'high' })
  assert.deepEqual(
    effort.json.options.map((option) => option.currentValue),
    ['scripted-thorough', 'high'],
  )
  assert.equal((await call('POST', path + '/options', { configId: 'effort', value: 'max' })).status, 400)
  // Before the first message, as on the server: the choices kept in the browser apply.
  const other = '/api/agent/boards/demo/threads/chat-bbbbbbbbbbbbbbbb'
  const prepared = await call('POST', other + '/prepare', { choices: { model: 'scripted-thorough', effort: 'nope' } })
  assert.deepEqual(
    prepared.json.options.map((option) => option.currentValue),
    ['scripted-thorough', 'medium'],
  )
  assert.equal(prepared.json.options[0].values[1].description, 'Slower, more careful')
  // The answer's meta line names the model and level it ran with.
  const answer = await call('POST', other + '/messages', { text: "What's still open?", options: { effort: 'high' } })
  let done = null
  for await (const [name, data] of answer.events) if (name === 'done') done = data.message
  assert.deepEqual(done.options, [
    { category: 'model', name: 'Model', value: 'Demo Thorough' },
    { category: 'thought_level', name: 'Thinking', value: 'High' },
  ])
  // The second scripted agent has its own list.
  assert.equal((await call('POST', other + '/profile', { profileId: 'second' })).status, 200)
  assert.deepEqual(
    (await call('GET', other)).json.options[0].values.map((item) => item.name),
    ['Brief', 'Brief Plus'],
  )
})

test('scripted chat: streams, asks before it edits, and Stop ends the answer', async () => {
  const { call } = demo()
  const collect = async (answer) => {
    const events = []
    for await (const event of answer.events) events.push(event)
    return events
  }
  const summary = await collect(await call('POST', '/api/agent/boards/demo/threads/board/messages', { text: "What's still open?" }))
  assert.deepEqual(summary[0][0], 'user')
  assert.ok(summary.some(([name]) => name === 'tool'))
  assert.equal(summary.at(-1)[0], 'done')
  assert.match(summary.at(-1)[1].message.text, /2 open comments/)

  const answer = await call('POST', '/api/agent/boards/demo/threads/comment-2/messages', { text: 'Please fix this' })
  const seen = []
  for await (const [name, data] of answer.events) {
    seen.push(name)
    if (name === 'tool' && data.kind === 'permission' && data.state === 'pending') {
      const approved = await call('POST', `/api/agent/boards/demo/threads/comment-2/permissions/${data.id}`, { optionId: 'allow' })
      assert.equal(approved.json.state, 'approved')
    }
    if (name === 'done') assert.match(data.message.text, /Done\./)
  }
  assert.ok(seen.includes('done'))

  const stopping = await call('POST', '/api/agent/boards/demo/threads/board/messages', { text: 'Fix the next @agent comment' })
  let stopped = null
  for await (const [name, data] of stopping.events) {
    if (name === 'text') await call('POST', '/api/agent/boards/demo/threads/board/stop', {})
    if (name === 'done') stopped = data.message
  }
  assert.equal(stopped.status, 'stopped')
  const thread = await call('GET', '/api/agent/boards/demo/threads/board')
  assert.equal(thread.json.running, false)
  assert.ok(thread.json.messages.length >= 6, 'seeded exchange plus two turns')
  // Viewers get no chat.
  const viewer = demo(as('viewer'))
  assert.equal((await viewer.call('GET', '/api/agent/boards/demo/threads')).status, 404)
})

test('batch fixes in the demo: off by default, then one fix after another through the Fix with agent route', async () => {
  const { call, state } = demo()
  assert.equal((await call('GET', '/api/agent/settings/batch-fixes')).json.enabled, false)
  assert.equal((await call('GET', '/api/agent/settings/branch-mode')).json.enabled, false)
  // #2 is open; #1 is open with an earlier fix done, which may be fixed again.
  const ids = [2, 1]
  assert.equal((await call('POST', '/api/agent/boards/demo/batch', { commentIds: ids })).status, 403)
  assert.equal((await call('POST', '/api/agent/settings/batch-fixes', { enabled: true, max: 21 })).status, 400)
  assert.equal((await call('POST', '/api/agent/settings/batch-fixes', { enabled: true, max: 1 })).json.max, 1)
  assert.equal((await call('POST', '/api/agent/settings/branch-mode', { enabled: true })).json.enabled, true)
  assert.deepEqual(state.agentWork.batchFixes, { enabled: true, max: 1 })
  assert.equal((await call('POST', '/api/agent/boards/demo/batch', { commentIds: [999999] })).status, 404)

  const started = await call('POST', '/api/agent/boards/demo/batch', { commentIds: ids })
  assert.equal(started.status, 200)
  assert.equal(started.json.batch.requested, 2)
  assert.deepEqual(
    started.json.batch.items.map((item) => item.commentId),
    ids.slice(0, 1),
    'only the first max run',
  )
  assert.equal((await call('POST', '/api/agent/boards/demo/batch', { commentIds: ids })).status, 409)
  // The item asks before it edits; the batch waits, and the card answers in its thread.
  let batch = null
  for (let tries = 0; tries < 200; tries += 1) {
    batch = (await call('GET', '/api/agent/boards/demo/batch')).json.batch
    if (batch.state === 'waiting') {
      const answer = await call('POST', `/api/agent/boards/demo/threads/${batch.waiting.threadId}/permissions/${batch.waiting.card.id}`, {
        optionId: 'allow',
      })
      assert.equal(answer.json.state, 'approved')
    }
    if (['done', 'stopped', 'cancelled'].includes(batch.state)) break
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  assert.equal(batch.state, 'done')
  assert.deepEqual(
    batch.items.map((item) => item.state),
    ['fixed'],
  )
  const fixed = (await call('GET', '/api/boards/demo/comments')).json.comments.find((item) => item.id === ids[0])
  assert.equal(fixed.agentStatus, 'branch-ready')
  assert.equal(fixed.agentBranch, `shapewall/comment-${ids[0]}`)
  assert.equal((await call('DELETE', '/api/agent/boards/demo/batch')).json.batch, null)
  assert.equal((await call('GET', '/api/agent/boards/demo/batch')).json.batch, null)
})

test('one-click sign in and sign up', async () => {
  const { call, state } = demo()
  await call('POST', '/auth/logout', {})
  assert.equal((await call('GET', '/auth/me')).json.user, null)
  await call('POST', '/auth/demo/signup', {})
  const me = await call('GET', '/auth/me')
  assert.equal(me.json.user.displayName, 'Demo visitor')
  assert.deepEqual(me.json.workspaces.map((item) => item.role).sort(), ['member', 'owner'])
  assert.equal(state.viewAs, 'self')
  await call('POST', '/auth/demo/signin', { role: 'admin' })
  assert.equal((await call('GET', '/auth/me')).json.user.handle, 'jo')
})

// ---- Parity with the real server -------------------------------------------

let hosted
const people = {}
let realWs
let realProject

before(async () => {
  hosted = await startHostedServer('demo-parity')
  people.owner = await signUp(hosted, { handle: 'olive' })
  realWs = people.owner.workspaceId
  await reauth(people.owner)
  for (const [key, role] of [
    ['admin', 'admin'],
    ['adminTarget', 'admin'],
    ['member', 'member'],
    ['memberTarget', 'member'],
    ['viewer', 'viewer'],
    ['viewerTarget', 'viewer'],
  ]) {
    hosted.rateLimiter.reset()
    await reauth(people.owner)
    people[key] = await signUp(hosted, { handle: `${key.toLowerCase()}x`, invite: await invite(people.owner, realWs, role) })
    await reauth(people[key])
  }
  realProject = await createProject(people.owner, realWs, 'Parity')
})
after(async () => hosted?.close())

const realCall = async (who, method, path, body) => {
  // The test makes many passkey checks; the server's per-IP ceremony limit is not what is tested here.
  hosted.rateLimiter.reset()
  await reauth(people[who])
  const response = await people[who].browser.call(method, path, { body })
  return response.status
}
const realRole = (who) => ({ owner: 'owner', admin: 'admin', member: 'member', viewer: 'viewer' })[who]

// Mock people for the same seats: actors are the personas, targets the next in line.
const MOCK_TARGET = { owner: 'robin', admin: 'priya', member: 'sam', viewer: 'lee' }
function mockFor(actor) {
  return demo((state) => {
    state.viewAs = actor
    // A second viewer to act on (Lee left in the fixtures; here they are back).
    state.memberships.push({
      workspaceId: WORKSPACE_ID,
      userId: userId('lee'),
      role: 'viewer',
      createdAt: state.seededAt,
      lastActiveAt: null,
    })
  })
}

test('parity: console reads and invites answer the same for every role', async () => {
  for (const actor of ['owner', 'admin', 'member', 'viewer']) {
    for (const [method, rest, body] of [
      ['GET', '', undefined],
      ['GET', '/invites', undefined],
      ['GET', '/access', undefined],
      ['GET', '/tokens', undefined],
      ['GET', '/shares', undefined],
      ['GET', '/audit', undefined],
      ['GET', '/audit/filters', undefined],
      ['POST', '/invites', { role: 'viewer', expiresInDays: 1 }],
      ['POST', '/invites', { role: 'admin', expiresInDays: 1 }],
      ['POST', '/invites', { role: 'owner', expiresInDays: 1 }],
      ['POST', '/invites', { role: 'member', expiresInDays: 2 }],
      ['PATCH', '', { name: 'Renamed' }],
    ]) {
      const real = await realCall(actor, method, `/api/workspaces/${realWs}${rest}`, body)
      const mock = (await mockFor(actor).call(method, ws(rest), body)).status
      assert.equal(mock, real, `${actor} ${method} ${rest || '/'} ${JSON.stringify(body || {})}: server ${real}, demo ${mock}`)
    }
    const real = await realCall(actor, 'GET', `/w/${realWs}/p/${realProject.id}/api/info`)
    assert.equal(real, 200)
    const realInfo = (await people[actor].browser.get(`/w/${realWs}/p/${realProject.id}/api/info`)).json
    const mockInfo = (await mockFor(actor).call('GET', '/api/info')).json
    assert.deepEqual(mockInfo.permissions, realInfo.permissions, `${actor}: board permissions`)
    assert.equal(mockInfo.readOnly, realInfo.readOnly, `${actor}: read-only`)
    assert.equal(mockInfo.role, realRole(actor))
  }
})

test('parity: role changes and removals answer the same for every actor, target and new role', async () => {
  const realTarget = { owner: 'owner', admin: 'adminTarget', member: 'memberTarget', viewer: 'viewerTarget' }
  for (const actor of ['owner', 'admin', 'member', 'viewer']) {
    for (const target of ['owner', 'admin', 'member', 'viewer']) {
      const targetId = people[realTarget[target]].user.id
      for (const role of ['viewer', 'member', 'admin', 'owner']) {
        if (role === target) continue
        const real = await realCall(actor, 'PATCH', `/api/workspaces/${realWs}/members/${targetId}`, { role })
        // Put the target back.
        if (real === 200)
          assert.equal(await realCall('owner', 'PATCH', `/api/workspaces/${realWs}/members/${targetId}`, { role: target }), 200)
        const mock = (await mockFor(actor).call('PATCH', ws(`/members/${userId(MOCK_TARGET[target])}`), { role })).status
        assert.equal(mock, real, `${actor} makes the ${target} a ${role}: server ${real}, demo ${mock}`)
      }
      if (target === actor) continue
      // Removing: only try it on the server when the demo says it is refused (a removal cannot be undone here).
      const mock = (await mockFor(actor).call('DELETE', ws(`/members/${userId(MOCK_TARGET[target])}`))).status
      if (mock !== 200) {
        const real = await realCall(actor, 'DELETE', `/api/workspaces/${realWs}/members/${targetId}`)
        assert.equal(mock, real, `${actor} removes the ${target}: server ${real}, demo ${mock}`)
      } else {
        assert.ok(['owner', 'admin'].includes(actor), `${actor} may remove the ${target} in the demo`)
      }
    }
  }
})

test('parity: the guest of a share link gets the server guest permissions', async () => {
  const { call, backend } = demo()
  backend.setViewAs('guest', { shareId: REVIEW_SHARE })
  const info = (await call('GET', '/api/info')).json
  assert.deepEqual(info.permissions, {
    comment: true,
    reply: true,
    resolve: false,
    edit: false,
    delete: false,
    react: false,
    recapture: false,
    exportBoard: false,
    importBoard: false,
  })
  assert.equal(info.readOnly, false)
})

test('demo answer ratings: rate, take back, regenerate with versions, and the admin-only Agent ratings page', async () => {
  const { call, state } = demo()
  const collect = async (answer) => {
    const events = []
    for await (const event of answer.events) events.push(event)
    return events
  }
  const done = (await collect(await call('POST', '/api/agent/boards/demo/threads/board/messages', { text: "What's still open?" }))).at(
    -1,
  )[1].message
  const path = (id) => '/api/agent/boards/demo/threads/board/messages/' + id + '/rating'
  assert.equal((await call('POST', path(done.id), { rating: 'down', reasons: ['rude'] })).status, 400)
  assert.equal((await call('POST', path('msg_nope123'), { rating: 'up' })).status, 404)
  const rated = await call('POST', path(done.id), { rating: 'down', reasons: ['wrong'], note: 'Missed one.' })
  assert.deepEqual(rated.json.rating, { rating: 'down', reasons: ['wrong'], note: 'Missed one.' })
  const thread = await call('GET', '/api/agent/boards/demo/threads/board')
  assert.equal(thread.json.ratings[done.id].rating, 'down')
  assert.equal((await call('DELETE', path(done.id))).json.rating, null)
  await call('POST', path(done.id), { rating: 'up' })

  // Regenerate: the latest answer only; the old one becomes version 1.
  assert.equal((await call('POST', '/api/agent/boards/demo/threads/board/messages', { regenerate: 'msg_seed2' })).status, 409)
  const again = (await collect(await call('POST', '/api/agent/boards/demo/threads/board/messages', { regenerate: done.id }))).at(-1)[1]
    .message
  assert.match(again.text, /^Another take/)
  assert.deepEqual(
    again.versions.map((item) => item.id),
    [done.id],
  )
  const key = NOTES_PROJECT + '/demo/board'
  assert.equal(state.threads[key].at(-1).id, again.id)
  assert.equal(state.threads[key].filter((item) => item.role === 'user').length, 2, 'no new person message')

  // The console page: admins and owners, with the seeded and the new ratings.
  const review = await call('GET', ws('/agent-feedback?days=30&rating=down'))
  assert.equal(review.status, 200)
  assert.ok(review.json.summary.total >= 9)
  assert.ok(review.json.items.every((item) => item.rating === 'down'))
  assert.ok(review.json.items.every((item) => item.boardTitle === 'Lumen Notes'))
  const exported = await call('GET', ws('/agent-feedback/export'))
  assert.equal(exported.json.format, 'shapewall-agent-feedback')
  assert.ok(exported.json.entries.some((item) => item.messageId === done.id && item.rating === 'up'))
  const detail = await call('GET', ws())
  assert.equal(detail.json.features.agentFeedback, true)
  const member = demo(as('member'))
  assert.equal((await member.call('GET', ws('/agent-feedback'))).status, 403)
})

test('two scripted agents: status lists both, a chat switches, the second answers in its own voice', async () => {
  const { call, state } = demo()
  const collect = async (answer) => {
    const events = []
    for await (const event of answer.events) events.push(event)
    return events
  }
  const status = (await call('GET', '/api/agent/status')).json
  assert.equal(status.label, 'Demo agent')
  assert.equal(status.demo, true)
  assert.deepEqual(
    status.profiles.map((item) => [item.id, item.label, item.state, item.sameAs || null]),
    [
      ['default', 'Demo agent', 'ready', 'demo'],
      ['demo', 'Demo agent', 'ready', null],
      ['second', 'Second agent', 'ready', null],
    ],
  )
  assert.match(status.settingsUrl, /^console\.html#\/w\/ws_[a-f0-9]{24}\/agents$/)

  const path = '/api/agent/boards/demo/threads/board'
  const before = (await call('GET', path)).json
  assert.equal(before.profileId, 'default')
  assert.equal(before.agent.label, 'Demo agent')
  assert.equal((await call('POST', path + '/profile', { profileId: 'nope' })).status, 400)
  const switched = await call('POST', path + '/profile', { profileId: 'second' })
  assert.equal(switched.json.profileId, 'second')
  assert.equal(switched.json.agent.label, 'Second agent')
  const after = (await call('GET', path)).json
  assert.equal(after.profileId, 'second')
  assert.equal(after.agent.label, 'Second agent')
  const second = (await collect(await call('POST', path + '/messages', { text: "What's still open?" }))).at(-1)[1].message
  assert.match(second.text, /^Short version\. /)
  assert.match(second.text, /Second agent, scripted for the demo/)
  // While an answer runs, the agent stays as it is.
  const running = await call('POST', path + '/messages', { text: "What's still open?" })
  assert.equal((await call('POST', path + '/profile', { profileId: 'demo' })).status, 409)
  await collect(running)
  // Back to the default: the thread forgets its pick, the first voice again.
  assert.equal((await call('POST', path + '/profile', { profileId: 'default' })).json.profileId, 'default')
  assert.equal((await call('GET', path)).json.profileId, 'default')
  const first = (await collect(await call('POST', path + '/messages', { text: "What's still open?" }))).at(-1)[1].message
  assert.doesNotMatch(first.text, /Short version/)
  // The pick lives in the browser's demo state; the default leaves no mark.
  assert.equal(
    Object.values(state.threadMeta || {}).some((meta) => meta.profileId),
    false,
  )
})

test('the demo Agents page: the real settings answer from sample data, the default switches and the chat follows', async () => {
  const { call, state } = demo()
  const view = (await call('GET', '/api/agent/settings')).json
  assert.equal(view.editable, true)
  assert.equal(view.demo, true)
  // The rows the Agents card draws (settings/agentRows.js), in order.
  assert.deepEqual(
    agentRows(view).map((row) => [row.id, row.kind, row.profile?.default || false]),
    [
      ['demo', 'connected', true],
      ['second', 'connected', false],
      ['claude', 'needs-adapter', false],
      ['codex', 'found', false],
      ['goose', 'missing', false],
      ['antigravity', 'missing', false],
      ['gemini', 'missing', false],
    ],
  )
  assert.equal(agentRows(view).find((row) => row.id === 'claude').install, 'npm install -g @agentclientprotocol/claude-agent-acp')
  // The agents Shapewall knows, as the server knows them.
  for (const known of KNOWN_AGENTS) {
    const demoKnown = view.known.find((item) => item.id === known.id)
    assert.ok(demoKnown, known.id)
    assert.deepEqual(demoKnown, {
      id: known.id,
      label: known.label,
      adapter: known.adapter,
      cli: known.cli,
      install: known.install,
      logo: logoForAgent(known.id),
    })
  }
  // Fictional folder and endpoint only.
  assert.equal(view.project.root, '/home/robin/code/lumen-notes')
  assert.equal(view.saved.baseUrl, 'https://api.example.com/v1')
  assert.equal(view.endpoint.host, 'api.example.com')

  // The default switches, and the chat's default connection follows.
  const switched = (await call('POST', '/api/agent/settings/profiles/second/default', {})).json
  assert.equal(switched.profiles.find((item) => item.default).id, 'second')
  const status = (await call('GET', '/api/agent/status')).json
  assert.equal(status.label, 'Second agent')
  assert.equal(status.profiles.find((item) => item.id === 'default').sameAs, 'second')
  const thread = (await call('GET', '/api/agent/boards/demo/threads/board')).json
  assert.equal(thread.agent.label, 'Second agent')

  // Test connection: a scripted success.
  const tested = (await call('POST', '/api/agent/settings/test', { profileId: 'demo' })).json
  assert.equal(tested.ok, true)
  assert.match(tested.message, /Demo agent answered/)

  // Remove a scripted agent: the default moves, it can be connected again.
  const removed = (await call('DELETE', '/api/agent/settings/profiles/second')).json
  assert.deepEqual(
    removed.profiles.map((item) => [item.id, item.default]),
    [['demo', true]],
  )
  assert.equal(agentRows(removed).find((row) => row.id === 'second').kind, 'found')
  assert.deepEqual(
    (await call('GET', '/api/agent/status')).json.profiles.map((item) => item.id),
    ['default', 'demo'],
  )
  // The last one stays, with a note rather than an error.
  assert.match((await call('DELETE', '/api/agent/settings/profiles/demo')).json.demoNote, /keeps one agent connected/)
  const back = (await call('POST', '/api/agent/settings/profiles/connect', { agentId: 'second' })).json
  assert.equal(back.connected, true)
  assert.equal(back.profiles.length, 2)

  // Anything that would run a command or save on a computer: a neutral note.
  for (const [method, path, body] of [
    ['POST', '/api/agent/settings/profiles/connect', { agentId: 'codex' }],
    ['POST', '/api/agent/settings', { settings: { backend: 'openai-compatible' } }],
    ['POST', '/api/agent/settings/profiles/endpoint/default', {}],
  ]) {
    const answer = await call(method, path, body)
    assert.equal(answer.status, 200, path)
    assert.match(answer.json.demoNote, /^In the demo /, path)
  }
  assert.equal((await call('DELETE', '/api/agent/settings/profiles/codex')).status, 404)

  // Reset (a fresh seed) puts both agents back with the first as the default.
  state.agents = { default: 'second', removed: ['demo'] }
  const fresh = demo()
  assert.deepEqual(
    (await fresh.call('GET', '/api/agent/settings')).json.profiles.map((item) => [item.id, item.default]),
    [
      ['demo', true],
      ['second', false],
    ],
  )
})

test('the demo takes a drawing or an image with no text, and resolving ends the agent status', async () => {
  const { call, state } = demo(as('member'))
  const shapes = [
    {
      tool: 'box',
      ink: 'accent',
      width: 4,
      points: [
        [0.1, 0.1],
        [0.4, 0.3],
      ],
    },
  ]
  const replies = '/api/boards/demo/comments/2/replies'
  const empty = await call('POST', replies, { body: '' })
  assert.equal(empty.status, 400)
  assert.equal(empty.json.error.code, 'empty_comment')
  assert.equal((await call('POST', replies, { body: ' ', drawing: { shapes: [] } })).status, 400)
  const drawn = await call('POST', replies, { body: '', drawing: { shapes } })
  assert.equal(drawn.status, 201)
  assert.equal(drawn.json.reply.body, '')
  assert.equal(drawn.json.reply.drawing.shapes.length, 1)

  const pin = { pageId: 'home', viewport: 'desktop', x: 5, y: 5 }
  assert.equal((await call('POST', '/api/boards/demo/comments', { ...pin, body: '' })).json.error.code, 'empty_comment')
  const made = await call('POST', '/api/boards/demo/comments', { ...pin, body: '', drawing: { shapes } })
  assert.equal(made.status, 201)
  assert.equal(made.json.comment.body, '')
  // Its author may leave the text empty on an edit; a comment without media may not.
  assert.equal((await call('PATCH', `/api/boards/demo/comments/${made.json.comment.id}`, { body: '' })).status, 200)
  assert.equal((await call('PATCH', '/api/boards/demo/comments/2', { body: '' })).json.error.code, 'empty_comment')

  const stored = Object.values(state.comments)
    .flatMap((store) => store.list)
    .find((item) => item.id === made.json.comment.id)
  stored.agentStatus = 'working'
  const resolved = await call('POST', `/api/boards/demo/comments/${stored.id}/resolve`, {})
  assert.deepEqual([resolved.json.comment.status, resolved.json.comment.agentStatus], ['resolved', 'done'])
})

// The state-machine review (F3, F4, F6): the demo's board clears a stuck
// "Agent working" with the server's rules and permissions.
test('the demo board clears a stuck agent status and starts no work on a resolved comment', async () => {
  const { call, state } = demo()
  const pin = { pageId: 'home', viewport: 'desktop', x: 6, y: 6 }
  const made = (await call('POST', '/api/boards/demo/comments', { ...pin, body: 'Stuck' })).json.comment
  const stored = Object.values(state.comments)
    .flatMap((store) => store.list)
    .find((item) => item.id === made.id)
  // A fix whose tab went away: still "working", with its claim.
  Object.assign(stored, { agentStatus: 'working', agentStatusAt: new Date().toISOString(), agentClaim: 'claim_gone' })
  const listed = (await call('GET', '/api/boards/demo/comments')).json.comments.find((item) => item.id === made.id)
  assert.equal(listed.agentClaim, undefined, 'the claim stays in the backend')
  const cleared = await call('PATCH', `/api/boards/demo/comments/${made.id}`, { agentStatus: null })
  assert.equal(cleared.status, 200)
  assert.equal(cleared.json.comment.agentStatus, null)
  assert.equal(stored.agentClaim, undefined)
  // Nothing new starts on a resolved comment, with the server's answer.
  await call('POST', `/api/boards/demo/comments/${made.id}/resolve`, {})
  const refused = await call('PATCH', `/api/boards/demo/comments/${made.id}`, { agentStatus: 'working' })
  assert.equal(refused.status, 409)
  assert.equal(refused.json.error.code, 'invalid_transition')
  // Reopening clears it; a fix waiting on its branch would stay.
  stored.agentStatus = 'branch-ready'
  stored.agentBranch = 'shapewall/comment-x'
  const reopened = (await call('POST', `/api/boards/demo/comments/${made.id}/reopen`, {})).json.comment
  assert.deepEqual([reopened.status, reopened.agentStatus, reopened.agentBranch], ['open', 'branch-ready', 'shapewall/comment-x'])
})

test('the demo Agents page: a scripted agent takes a name, a built-in icon and a colour; the chat and replies follow; Reset restores', async () => {
  const { call, state } = demo()
  const before = (await call('GET', '/api/agent/settings')).json
  assert.equal(before.iconUpload, false, 'no uploaded pictures in the demo')
  assert.deepEqual(
    before.profiles.map((item) => [item.id, item.label, item.icon, item.tint]),
    [
      ['demo', 'Demo agent', null, null],
      ['second', 'Second agent', null, null],
    ],
  )
  const renamed = (await call('POST', '/api/agent/settings/identity', { id: 'demo', name: '  Scout ', icon: 'owl', tint: 'green' })).json
  assert.deepEqual(
    renamed.profiles.map((item) => [item.id, item.label, item.icon, item.tint]),
    [
      ['demo', 'Scout', 'owl', 'green'],
      ['second', 'Second agent', null, null],
    ],
  )
  assert.equal(renamed.effective.label, 'Scout')
  // Everywhere the board reads the agent from.
  const status = (await call('GET', '/api/agent/status')).json
  assert.deepEqual([status.label, status.icon, status.tint], ['Scout', 'owl', 'green'])
  assert.deepEqual(
    status.profiles.map((item) => [item.id, item.label, item.icon]),
    [
      ['default', 'Scout', 'owl'],
      ['demo', 'Scout', 'owl'],
      ['second', 'Second agent', null],
    ],
  )
  assert.equal((await call('GET', '/api/agent/boards/demo/threads/board')).json.agent.label, 'Scout')
  assert.match((await call('POST', '/api/agent/settings/test', { profileId: 'demo' })).json.message, /^Scout answered/)
  // The other changes on the page keep the name.
  await call('POST', '/api/agent/settings/profiles/second/default', {})
  await call('POST', '/api/agent/settings/profiles/demo/default', {})
  assert.equal((await call('GET', '/api/agent/status')).json.label, 'Scout')
  // The server's rules.
  for (const [body, code] of [
    [{ id: 'demo', name: 'x'.repeat(41) }, 'invalid_name'],
    [{ id: 'demo', name: 'two\nlines' }, 'invalid_name'],
    [{ id: 'demo', icon: `upload:${'a'.repeat(32)}` }, 'invalid_icon'],
    [{ id: 'demo', icon: 'nope' }, 'invalid_icon'],
    [{ id: 'demo', tint: '#fff' }, 'invalid_tint'],
    [{ id: 'codex', name: 'x' }, 'unknown_profile'],
  ]) {
    const refused = await call('POST', '/api/agent/settings/identity', body)
    assert.equal(refused.json.error.code, code, JSON.stringify(body))
  }
  assert.match((await call('POST', '/api/agent/settings/identity/icon', { id: 'demo', png: 'AAAA' })).json.demoNote, /^In the demo /)
  // An emptied name and "no icon" go back to the defaults.
  const cleared = (await call('POST', '/api/agent/settings/identity', { id: 'demo', name: '', icon: null, tint: null })).json
  assert.deepEqual(
    cleared.profiles.map((item) => [item.label, item.icon, item.tint]),
    [
      ['Demo agent', null, null],
      ['Second agent', null, null],
    ],
  )
  assert.equal(state.agents.identity, undefined, 'nothing is kept for an agent with the defaults')
  // Reset (a fresh seed) forgets a name.
  await call('POST', '/api/agent/settings/identity', { id: 'second', name: 'Fixer' })
  assert.equal(state.agents.identity.second.label, 'Fixer')
  assert.equal((await demo().call('GET', '/api/agent/settings')).json.profiles[1].label, 'Second agent')
})

test('the demo console: an API token can be renamed by those who may revoke it', async () => {
  const { call, state } = demo()
  const ws = state.workspaces[0].id
  const token = state.tokens.find((item) => item.workspaceId === ws && !item.revokedAt)
  const url = `/api/workspaces/${ws}/projects/${token.projectId}/tokens/${token.id}`
  const renamed = await call('PATCH', url, { name: '  Scout  ' })
  assert.equal(renamed.status, 200)
  assert.equal(renamed.json.token.name, 'Scout')
  assert.equal(state.audit.at(0).action === 'token_renamed' || state.audit.at(-1).action === 'token_renamed', true)
  assert.equal((await call('PATCH', url, { name: '' })).json.error.code, 'invalid_name')
  assert.equal((await call('PATCH', url, { name: 'x'.repeat(61) })).json.error.code, 'invalid_name')
  assert.equal((await call('PATCH', url.replace(token.id, 'tk_missing'), { name: 'x' })).json.error.code, 'unknown_token')
  // A viewer may not.
  const viewer = demo(as('viewer'))
  assert.equal((await viewer.call('PATCH', url, { name: 'Mallory' })).status, 403)
})

test('the demo console: a token name over 60 characters is refused when a token is made, as on the server', async () => {
  const { call, state } = demo()
  const ws = state.workspaces[0].id
  const project = state.projects.find((item) => item.workspaceId === ws)
  const url = `/api/workspaces/${ws}/projects/${project.id}/tokens`
  const count = state.tokens.length
  const refused = await call('POST', url, { name: 'x'.repeat(61), scopes: ['read'] })
  assert.equal(refused.status, 400)
  assert.equal(refused.json.error.message, 'Token name: 1 to 60 characters.')
  assert.equal(state.tokens.length, count)
  assert.equal((await call('POST', url, { name: 'y'.repeat(60), scopes: ['read'] })).status, 201)
})

test('the demo console: hosted agents overview, project list, edits, default, audience, approval, and revoke', async () => {
  const { call, state } = demo()
  const wsId = state.workspaces[0].id
  const overview = await call('GET', `/api/workspaces/${wsId}/agents`)
  assert.equal(overview.status, 200)
  assert.equal(overview.json.agents.length >= 3, true)
  const first = overview.json.agents[0]
  assert.equal(first.state, 'online')
  assert.equal(first.isDefault, true)

  const projectAgents = await call('GET', `/api/workspaces/${wsId}/projects/${first.projectId}/agents`)
  assert.equal(projectAgents.status, 200)
  assert.equal(projectAgents.json.defaultAgentId, first.id)

  const renamed = await call('PATCH', `/api/workspaces/${wsId}/projects/${first.projectId}/agents/${first.id}`, {
    name: 'Atlas',
    icon: 'owl',
    tint: 'green',
  })
  assert.equal(renamed.status, 200)
  assert.equal(renamed.json.agent.name, 'Atlas')
  assert.equal(renamed.json.agent.icon, 'owl')

  const audience = await call('PUT', `/api/workspaces/${wsId}/projects/${first.projectId}/agents/${first.id}/audience`, {
    audience: 'owner',
    users: [],
  })
  assert.equal(audience.status, 200)
  assert.equal(audience.json.agent.audience.kind, 'owner')

  const approval = await call('PUT', `/api/workspaces/${wsId}/projects/${first.projectId}/agents/${first.id}/approval`, {
    rule: 'auto',
  })
  assert.equal(approval.status, 200)
  assert.equal(approval.json.agent.approval.effectiveRule, 'auto')

  const revoked = await call('DELETE', `/api/workspaces/${wsId}/projects/${first.projectId}/agents/${first.id}`)
  assert.equal(revoked.status, 200)
  const after = await call('GET', `/api/workspaces/${wsId}/projects/${first.projectId}/agents`)
  assert.equal(after.json.agents.find((a) => a.id === first.id).state, 'revoked')

  // Viewers cannot list or manage hosted agents.
  const viewer = demo(as('viewer'))
  assert.equal((await viewer.call('GET', `/api/workspaces/${wsId}/agents`)).status, 403)
})

// P-16, P-31: per-agent settings in the demo follow the server's rules: sparse
// overrides that show as Custom or Project default, values equal to the
// project default are no override, and only the person who connected an
// agent may loosen it (or widen who may use it).
test('the demo console: per-agent overrides, Reset, and only the connector loosens an agent', async () => {
  const { call, state } = demo(as('admin'))
  const wsId = state.workspaces[0].id
  const list = (await call('GET', `/api/workspaces/${wsId}/projects/${NOTES_PROJECT}/agents`)).json
  // Robin connected "Demo agent"; the admin (Jo) manages it but did not connect it.
  const robins = list.agents.find((agent) => agent.createdBy?.userId === userId('robin'))
  assert.ok(robins, 'an agent someone else connected')
  assert.deepEqual(robins.overrides, {})
  assert.equal(robins.projectDefaults.draftPr, true)
  const url = `/api/workspaces/${wsId}/projects/${NOTES_PROJECT}/agents/${robins.id}/settings`
  const loosen = await call('PUT', url, { draftPr: false })
  assert.equal(loosen.status, 403)
  assert.equal(loosen.json.error.code, 'connector_only')
  assert.match(loosen.json.error.message, /Only Robin Ash can loosen/)
  // Tightening is fine and shows as Custom (an override); null is Reset.
  const tighter = (await call('PUT', url, { dailyTurns: 20 })).json.agent
  assert.deepEqual(tighter.overrides, { dailyTurns: 20 })
  assert.equal(tighter.settings.dailyTurns, 20)
  assert.equal((await call('PUT', url, { dailyTurns: 200 })).status, 403, 'back up to the default is loosening for the admin')
  // A value equal to the project default is no override.
  assert.deepEqual((await call('PUT', url, { draftPr: true })).json.agent.overrides, { dailyTurns: 20 })
  // Bad values are refused as on the server.
  assert.equal((await call('PUT', url, { dailyTurns: -5 })).status, 400)
  assert.equal((await call('PUT', url, { maxTier: 'everyone' })).status, 400)

  // Robin may loosen their own agent, and Reset it.
  const robin = { call: (...args) => ((state.viewAs = 'owner'), call(...args)) }
  const jo = (...args) => ((state.viewAs = 'admin'), call(...args))
  const own = (await robin.call('PUT', url, { draftPr: false, dailyTurns: null })).json.agent
  assert.deepEqual(own.overrides, { draftPr: false })
  assert.equal(own.settings.draftPr, false)
  assert.deepEqual((await robin.call('PUT', url, { draftPr: null })).json.agent.overrides, {})

  // Who may use it: the admin may narrow it, only Robin may widen it again.
  const audience = `/api/workspaces/${wsId}/projects/${NOTES_PROJECT}/agents/${robins.id}/audience`
  assert.equal((await jo('PUT', audience, { audience: 'owner' })).status, 200)
  const widen = await jo('PUT', audience, { audience: 'trusted' })
  assert.equal(widen.status, 403)
  assert.equal(widen.json.error.code, 'connector_only')
  assert.equal((await robin.call('PUT', audience, { audience: 'trusted' })).status, 200)
})

test('the demo per-agent settings rules agree with the server', () => {
  const policies = [{}, { maxTier: 'team', shell: false, draftPr: false, dailyTurns: 50 }, { maxTier: 'open', browser: false }]
  const owns = [
    {},
    { maxTier: 'open' },
    { shell: false, dailyClaims: 5 },
    { draftPr: false, onlyMentions: true },
    { maxTier: 'solo', browser: true },
  ]
  for (const policy of policies) {
    const t = { get: () => ({ agent_policy: JSON.stringify(policy) }) }
    const defaults = projectAgentDefaults({ ...SERVER_DEFAULT_POLICY, ...policy })
    for (const own of owns) {
      const server = serverEffective(t, { project_id: 'p', settings: JSON.stringify(own) })
      assert.deepEqual(effectiveDemoAgentSettings(defaults, own), server, JSON.stringify({ policy, own }))
      for (const other of owns) {
        const next = serverEffective(t, { project_id: 'p', settings: JSON.stringify(other) })
        assert.equal(isDemoSettingsLoosening(server, next), serverLoosening(server, next), JSON.stringify({ policy, own, other }))
      }
    }
  }
  // An override that matched the old default follows the project, unless that loosens the agent.
  const base = projectAgentDefaults({})
  assert.deepEqual(followProjectDefaults({ dailyTurns: 200 }, base, { ...base, dailyTurns: 100 }), {})
  assert.deepEqual(followProjectDefaults({ dailyTurns: 200 }, base, { ...base, dailyTurns: 300 }), { dailyTurns: 200 })
  assert.deepEqual(nextDemoOverrides({ shell: false }, { shell: true, dailyTurns: 9 }, base), { dailyTurns: 9 })
})

// P-03: a member's own agents, the way the server lists them for a member.
test("the demo console: a member gets their own agents, the project's agents by name and no default id, as on the server", async () => {
  const { call, state } = demo(as('member'))
  const wsId = state.workspaces[0].id
  // The person "View as: Member" is (fixtures.js PERSONA_ORDER).
  const member = PERSONA_ORDER.map(userId).find((id) =>
    state.memberships.some((item) => item.workspaceId === wsId && item.userId === id && item.role === 'member'),
  )
  for (const project of state.projects.filter((item) => item.workspaceId === wsId)) {
    const answer = await call('GET', `/api/workspaces/${wsId}/projects/${project.id}/agents`)
    assert.equal(answer.status, 200)
    assert.equal(answer.json.scope, 'own')
    assert.equal(answer.json.defaultAgentId, null)
    assert.ok(answer.json.agents.every((agent) => agent.createdBy?.userId === member))
    // The project's agents by name, and which is the default (server P-03).
    for (const item of answer.json.projectAgents) assert.deepEqual(Object.keys(item).sort(), ['isDefault', 'name'])
    assert.ok(answer.json.projectAgents.filter((item) => item.isDefault).length <= 1)
  }
  const first = state.projects.find((item) => item.workspaceId === wsId)
  const named = await call('GET', `/api/workspaces/${wsId}/projects/${first.id}/agents`)
  assert.ok(named.json.projectAgents.length > 0, 'the project has agents a member can name')
})
