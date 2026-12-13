import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { detectInstallKind, planUpdate } from '../src/update/install-kind.js'
import { maybeNotifyCliUpdate, readUpdateCache } from '../src/update/cli-check.js'
import { updateSteps } from '../src/update/signal.js'
import { updateCommand } from '../src/cli/update.js'
import { createProject, signUp, startHostedServer } from './hosted-helpers.js'
import { connectAgent, startLink } from './hosted-chat-helpers.js'
import { tempDir } from './helpers.js'

function fakeFetch(version) {
  let calls = 0
  const impl = async () => {
    calls += 1
    if (version instanceof Error) throw version
    return {
      ok: true,
      status: 200,
      headers: new Headers(),
      text: async () => JSON.stringify({ version }),
    }
  }
  return {
    impl,
    get calls() {
      return calls
    },
  }
}

test('detectInstallKind & planUpdate distinguish global npm, project npm/pnpm/yarn, npx, git, and container', () => {
  const base = tempDir('install-kind')

  const globalRoot = path.join(base, 'home', '.local', 'lib', 'node_modules', 'shapewall')
  fs.mkdirSync(globalRoot, { recursive: true })
  const globalInfo = detectInstallKind(globalRoot, { container: false })
  assert.equal(globalInfo.kind, 'npm')
  assert.equal(globalInfo.npmKind, 'global')
  assert.equal(globalInfo.prefix, path.join(base, 'home', '.local'))
  const globalPlan = planUpdate(globalInfo, '1.7.0', { platform: 'linux' })
  assert.equal(globalPlan.runnable, true)
  assert.deepEqual(globalPlan.argv, ['npm', 'install', '-g', '--prefix', path.join(base, 'home', '.local'), 'shapewall@latest'])

  const projDir = path.join(base, 'my-app')
  const projRoot = path.join(projDir, 'node_modules', 'shapewall')
  fs.mkdirSync(projRoot, { recursive: true })
  fs.writeFileSync(path.join(projDir, 'package.json'), '{"name":"my-app"}\n')
  const npmPlan = planUpdate(detectInstallKind(projRoot, { container: false }), '1.7.0', { platform: 'linux' })
  assert.equal(npmPlan.runnable, true)
  assert.deepEqual(npmPlan.argv, ['npm', 'install', '--save-dev', 'shapewall@latest'])
  assert.equal(npmPlan.cwd, projDir)

  fs.writeFileSync(path.join(projDir, 'pnpm-lock.yaml'), 'lockfileVersion: 9\n')
  const pnpmPlan = planUpdate(detectInstallKind(projRoot, { container: false }), '1.7.0', { platform: 'linux' })
  assert.deepEqual(pnpmPlan.argv, ['pnpm', 'add', '-D', 'shapewall@latest'])
  fs.unlinkSync(path.join(projDir, 'pnpm-lock.yaml'))

  fs.writeFileSync(path.join(projDir, 'yarn.lock'), '# yarn\n')
  const yarnPlan = planUpdate(detectInstallKind(projRoot, { container: false }), '1.7.0', { platform: 'linux' })
  assert.deepEqual(yarnPlan.argv, ['yarn', 'add', '-D', 'shapewall@latest'])

  const npxRoot = path.join(base, '.npm', '_npx', 'abc123', 'node_modules', 'shapewall')
  fs.mkdirSync(npxRoot, { recursive: true })
  const npxPlan = planUpdate(detectInstallKind(npxRoot, { container: false }), '1.7.0')
  assert.equal(npxPlan.runnable, false)
  assert.match(npxPlan.command, /npx shapewall@latest/)

  const gitRoot = path.join(base, 'clone')
  fs.mkdirSync(path.join(gitRoot, '.git'), { recursive: true })
  const gitPlan = planUpdate(detectInstallKind(gitRoot, { container: false }), '1.7.0')
  assert.equal(gitPlan.runnable, false)
  assert.match(gitPlan.command, /git checkout v1\.7\.0/)

  const containerPlan = planUpdate(detectInstallKind(globalRoot, { container: true }), '1.7.0')
  assert.equal(containerPlan.runnable, false)
  assert.match(containerPlan.note, /container/i)

  assert.equal(updateSteps('npm', '1.7.0', { npmKind: 'global' })[0].command, 'shapewall update')
  assert.equal(updateSteps('npm', '1.7.0', { npmKind: 'npx' })[0].command, 'npx shapewall@latest serve')
  assert.equal(updateSteps('npm', '1.7.0')[0].command, 'npm install --save-dev shapewall@latest')
})

test('maybeNotifyCliUpdate prints a 24h-cached hint on serve/watch/hosted/agent connect and stays silent on mcp, --json, CI, or off', async () => {
  const dir = tempDir('cli-update-hint')
  const cacheFile = path.join(dir, 'update-check.json')
  const LIVE = {}
  const net = fakeFetch('1.9.0')
  const lines = []
  let clock = 1_700_000_000_000

  // Suppressed surfaces never fetch or print.
  for (const cases of [
    { command: 'mcp', positional: [], flags: {}, env: {} },
    { command: 'comments', positional: ['list'], flags: {}, env: {} },
    { command: 'serve', positional: [], flags: { json: true }, env: {} },
    { command: 'serve', positional: [], flags: {}, env: { CI: 'true' } },
    { command: 'serve', positional: [], flags: {}, env: { SHAPEWALL_UPDATE_CHECK: 'off' } },
    { command: 'agent', positional: ['setup'], flags: {}, env: {} },
  ]) {
    const res = await maybeNotifyCliUpdate({
      current: '1.6.2',
      ...cases,
      processEnv: LIVE,
      err: (line) => lines.push(line),
      fetchImpl: net.impl,
      now: () => clock,
      cacheFile,
    })
    assert.equal(res, null)
  }
  assert.equal(net.calls, 0)
  assert.equal(lines.length, 0)

  // First call on `serve` fetches once, writes cache, and prints 1 line.
  const first = await maybeNotifyCliUpdate({
    current: '1.6.2',
    command: 'serve',
    flags: {},
    env: {},
    processEnv: LIVE,
    err: (line) => lines.push(line),
    fetchImpl: net.impl,
    now: () => clock,
    cacheFile,
  })
  assert.equal(first.notified, true)
  assert.equal(net.calls, 1)
  assert.deepEqual(lines, ['Update available: 1.6.2 -> 1.9.0 (run: shapewall update)'])
  assert.equal(readUpdateCache(cacheFile).latest, '1.9.0')

  // Second call within 24h on `agent connect` uses cache (no extra fetch).
  lines.length = 0
  clock += 60_000
  const second = await maybeNotifyCliUpdate({
    current: '1.6.2',
    command: 'agent',
    positional: ['connect'],
    flags: {},
    env: {},
    processEnv: LIVE,
    err: (line) => lines.push(line),
    fetchImpl: net.impl,
    now: () => clock,
    cacheFile,
  })
  assert.equal(second.notified, true)
  assert.equal(second.cached, true)
  assert.equal(net.calls, 1)
  assert.equal(lines.length, 1)
})

test('updateCommand checks, dry-runs, reports JSON, and runs npm upgrade without a shell', async () => {
  const base = tempDir('update-cmd')
  const globalRoot = path.join(base, 'prefix', 'lib', 'node_modules', 'shapewall')
  fs.mkdirSync(globalRoot, { recursive: true })
  const cacheFile = path.join(base, 'cache.json')

  const calls = []
  const spawnImpl = (cmd, args, opts) => {
    calls.push({ cmd, args, opts })
    return { status: 0 }
  }

  // --check does not spawn
  const checkOut = []
  assert.equal(
    await updateCommand(
      { check: true },
      (line) => checkOut.push(line),
      () => {},
      { current: '1.6.2', root: globalRoot, container: false, platform: 'linux', fetchImpl: fakeFetch('1.7.0').impl, spawnImpl, cacheFile },
    ),
    0,
  )
  assert.equal(calls.length, 0)
  assert.ok(checkOut.some((line) => /1\.6\.2 -> 1\.7\.0/.test(line)))

  // --json reports structured plan
  const jsonOut = []
  assert.equal(
    await updateCommand(
      { check: true, json: true },
      (line) => jsonOut.push(line),
      () => {},
      { current: '1.6.2', root: globalRoot, container: false, platform: 'linux', fetchImpl: fakeFetch('1.7.0').impl, spawnImpl, cacheFile },
    ),
    0,
  )
  const parsed = JSON.parse(jsonOut.join('\n'))
  assert.equal(parsed.updateAvailable, true)
  assert.equal(parsed.npmKind, 'global')
  assert.equal(parsed.runnable, true)
  assert.equal(parsed.applied, false)

  // Real apply runs npm without a shell
  const applyOut = []
  assert.equal(
    await updateCommand(
      {},
      (line) => applyOut.push(line),
      () => {},
      { current: '1.6.2', root: globalRoot, container: false, platform: 'linux', fetchImpl: fakeFetch('1.7.0').impl, spawnImpl, cacheFile },
    ),
    0,
  )
  assert.equal(calls.length, 1)
  assert.equal(calls[0].cmd, 'npm')
  assert.deepEqual(calls[0].args, ['install', '-g', '--prefix', path.join(base, 'prefix'), 'shapewall@latest'])
  assert.ok(applyOut.some((line) => /Updated to Shapewall 1\.7\.0/.test(line)))

  // Up-to-date exits 0 without spawning
  const upOut = []
  assert.equal(
    await updateCommand(
      {},
      (line) => upOut.push(line),
      () => {},
      { current: '1.6.2', root: globalRoot, container: false, platform: 'linux', fetchImpl: fakeFetch('1.6.2').impl, spawnImpl, cacheFile },
    ),
    0,
  )
  assert.equal(calls.length, 1)
  assert.ok(upOut.some((line) => /up to date/.test(line)))
})

test('agent-to-server version drift flags outdated connected agent in hello response, agent log, and console /agents view', async (t) => {
  const hosted = await startHostedServer('release-162-agent-drift')
  t.after(() => hosted.close())
  const ada = await signUp(hosted, { handle: 'ada', displayName: 'Ada' })
  const ws = ada.workspaceId
  const project = await createProject(ada, ws, 'DriftApp')
  const consoleUrl = (sub) => `/api/workspaces/${ws}/projects/${project.id}${sub}`

  const pkgVersion = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version
  const oldAgent = await connectAgent(hosted, ada, { workspaceId: ws, projectId: project.id, name: 'OldAgent', kind: 'claude' })
  const freshAgent = await connectAgent(hosted, ada, { workspaceId: ws, projectId: project.id, name: 'FreshAgent', kind: 'codex' })
  const linkOld = startLink(hosted, oldAgent.token, { kind: 'claude', version: '1.5.0' })
  const linkFresh = startLink(hosted, freshAgent.token, { kind: 'codex', version: pkgVersion })
  t.after(async () => {
    await linkOld.stop()
    await linkFresh.stop()
  })
  const saidOld = await linkOld.ready
  const saidFresh = await linkFresh.ready
  assert.equal(saidOld.serverVersion, pkgVersion)
  assert.equal(saidFresh.serverVersion, pkgVersion)

  assert.ok(
    linkOld.logs.some((line) => line.includes(`Update available: this agent CLI is 1.5.0, server is ${pkgVersion}`)),
    `expected drift warning in old agent log: ${linkOld.logs.join('\n')}`,
  )
  assert.ok(
    !linkFresh.logs.some((line) => /Update available/.test(line)),
    `unexpected drift warning in fresh agent log: ${linkFresh.logs.join('\n')}`,
  )

  const listed = (await ada.browser.get(consoleUrl('/agents'))).json.agents
  const oldView = listed.find((a) => a.name === 'OldAgent')
  const freshView = listed.find((a) => a.name === 'FreshAgent')
  assert.equal(oldView.link.version, '1.5.0')
  assert.equal(oldView.link.serverVersion, pkgVersion)
  assert.equal(oldView.link.outdated, true)
  assert.equal(freshView.link.version, pkgVersion)
  assert.equal(freshView.link.outdated, false)
})
