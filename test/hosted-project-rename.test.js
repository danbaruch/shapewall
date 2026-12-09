// P-15: renaming a hosted project in the console. Who may (the role that
// creates and deletes projects: admins and owners), what a bad name and a
// project of another workspace answer, what stays (id, slug, board URL) and
// the audit entry.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { createProject, invite, signUp, startHostedServer } from './hosted-helpers.js'

let hosted
let owner
let admin
let member
let viewer
let stranger
let ws
let project
const url = (projectId = project.id, workspace = ws) => `/api/workspaces/${workspace}/projects/${projectId}`
const rename = (who, name, target) => who.browser.call('PATCH', target || url(), { body: { name } })
const nameNow = () => hosted.db.prepare('SELECT name FROM projects WHERE id = ?').get(project.id).name

before(async () => {
  hosted = await startHostedServer('hosted-project-rename', { signup: 'open' })
  owner = await signUp(hosted, { handle: 'olive' })
  ws = owner.workspaceId
  admin = await signUp(hosted, { handle: 'adam', invite: await invite(owner, ws, 'admin') })
  member = await signUp(hosted, { handle: 'mia', invite: await invite(owner, ws, 'member') })
  viewer = await signUp(hosted, { handle: 'vic', invite: await invite(owner, ws, 'viewer') })
  stranger = await signUp(hosted, { handle: 'sam' })
  project = await createProject(owner, ws, 'Site')
})
after(() => hosted?.close())

test('P-15: viewers and members may not rename a project', async () => {
  for (const who of [viewer, member]) {
    const result = await rename(who, 'Taken over')
    assert.equal(result.status, 403, result.text)
    assert.equal(result.json.error.code, 'forbidden')
  }
  assert.equal(nameNow(), 'Site')
})

test('P-15: an admin and an owner rename it; id, slug and board URL stay; the audit log says so', async () => {
  const byAdmin = await rename(admin, '  Marketing   site ')
  assert.equal(byAdmin.status, 200, byAdmin.text)
  assert.equal(byAdmin.json.project.name, 'Marketing site')
  assert.equal(byAdmin.json.project.id, project.id)
  assert.equal(byAdmin.json.project.slug, project.slug)
  assert.equal(byAdmin.json.project.boardUrl, project.boardUrl)

  const byOwner = await rename(owner, 'Website')
  assert.equal(byOwner.status, 200, byOwner.text)
  assert.equal(nameNow(), 'Website')

  const audit = await owner.browser.get(`/api/workspaces/${ws}/audit`)
  const entries = audit.json.entries.filter((item) => item.action === 'project_renamed')
  assert.equal(entries.length, 2)
  assert.deepEqual(
    entries.map((entry) => [entry.detail.from, entry.detail.to]).sort(),
    [
      ['Marketing site', 'Website'],
      ['Site', 'Marketing site'],
    ].sort(),
  )

  // The same name again changes nothing and writes no entry.
  assert.equal((await rename(owner, 'Website')).status, 200)
  const again = await owner.browser.get(`/api/workspaces/${ws}/audit`)
  assert.equal(again.json.entries.filter((item) => item.action === 'project_renamed').length, 2)
})

test('P-15: an empty, too long or non-text name is refused', async () => {
  for (const name of ['', '   ', 'x'.repeat(81), 42, null]) {
    const result = await rename(owner, name)
    assert.equal(result.status, 400, `${JSON.stringify(name)}: ${result.text}`)
    assert.equal(result.json.error.code, 'invalid_name')
  }
  assert.equal(nameNow(), 'Website')
})

test('P-15: another workspace, or a project id that does not exist, cannot be renamed', async () => {
  const other = await rename(stranger, 'Mine now')
  assert.ok([403, 404].includes(other.status), other.text)
  const missing = await rename(owner, 'Ghost', url('pr_doesnotexist'))
  assert.equal(missing.status, 404, missing.text)
  assert.equal(nameNow(), 'Website')
})
