// Product surface checks: help experimental markers, keepVersions, Buzz bridge,
// stability guide, checks lighthouse flag scoping, and hosted push wire format.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { main, parseArgs } from '../src/cli.js'
import { HELP, SHORT_HELP, EXPERIMENTAL, commandHelp } from '../src/cli/help.js'
import { normalizeConfig } from '../src/config.js'
import { configKeyWarnings } from '../src/config-keys.js'
import { DOCS } from '../website/src/routes.js'
import { cleanDefinition } from '../src/hosted/push.js'
import { pushDefinition } from '../src/remote/remote.js'
import { SAMPLE, sampleConfig, tempDir } from './helpers.js'

const read = (name) => fs.readFileSync(new URL(`../${name}`, import.meta.url), 'utf8')

async function run(argv) {
  const out = []
  const err = []
  let code
  let error = null
  try {
    code = await main(argv, { out: (line) => out.push(line), err: (line) => err.push(line) })
  } catch (caught) {
    error = caught
  }
  return { code, error, out: out.join('\n'), err: err.join('\n') }
}

test('checks lighthouse parses its flags and refuses stray positional board args', async () => {
  const dir = tempDir('v1-audit')
  const file = path.join(dir, 'shapewall.config.json')
  fs.writeFileSync(file, JSON.stringify({ baseUrl: 'http://127.0.0.1:9', pages: [{ id: 'home', path: '/' }] }))
  const parsed = parseArgs(['checks', 'lighthouse', '--viewports', 'phone', '--samples', '2', '--build-mode', 'development'], {
    strict: true,
  })
  assert.deepEqual(parsed.positional, ['lighthouse'])
  assert.equal(parsed.flags['build-mode'], 'development')
  const result = await run(['checks', 'lighthouse', '--config', file, '--build-mode', 'unknown', '--json'])
  if (result.error) assert.match(result.error.message, /lighthouse/i)
  else assert.equal(typeof result.code, 'number')
  assert.equal(result.err, '')
  const board = await run(['checks', 'lighthouse', 'site', '--config', file])
  assert.match(board.error.message, /takes no arguments; pick the board with --board ID/)
})

test('agent sandbox subcommands validate arguments and print usage on unknown actions', async () => {
  const now = await run(['agent', 'sandbox', 'build-image', '--runtime', 'nope'])
  assert.equal(now.err, '')
  assert.match(now.error.message, /podman or docker/)
  assert.match((await run(['agent', 'sandbox', 'bogus'])).error.message, /usage: shapewall agent connect .*agent sandbox run/)
  if (process.stdin.isTTY) assert.match((await run(['agent', 'sandbox'])).error.message, /usage/)
})

test('the help marks experimental commands and options with one suffix, and leaves settings out of the lists', () => {
  for (const line of [
    '  checks [run|list]         check original pages and save private diagnostic reports',
    '  checks lighthouse         run bounded Chrome Lighthouse lab audits on original pages',
    '  agent sandbox run --comment ID  ',
    '  admin projects list|create NAME | members list | agents list | invites create  ',
    '      --tailnet-sign-in     with --tailscale: sign tailnet users in by their tailnet login',
    '      --tailnet-passkeys    with --tailnet-sign-in: also allow passkeys',
    '      --funnel              share links public through Tailscale Funnel',
    '  hosted claim --data DIR --login LOGIN  ',
    '  join --remote URL         join a workspace on a server with tailnet sign-in',
    '  buzz-bridge               run a private foreground gateway to existing Buzz agents',
  ]) {
    const found = HELP.split('\n').find((item) => item.startsWith(line.trimEnd()))
    assert.ok(found, `in the help: ${line.trim()}`)
    assert.ok(found.endsWith(EXPERIMENTAL.trim()), `marked experimental: ${found}`)
  }
  assert.doesNotMatch(HELP, /\(beta\)|\[experimental\]|experimental:/i)
  assert.match(HELP, /\(experimental\): may change in a minor release/)
  assert.doesNotMatch(HELP, /^ {2}settings /m)
  assert.doesNotMatch(SHORT_HELP, /\bsettings\b/)
  assert.match(commandHelp('settings'), /--open/)
  for (const gone of ['audit  ', 'agent run --comment', '  migrate  ', '  devices  ']) assert.ok(!HELP.includes(gone), gone)
})

test('keepVersions validates bounds and typo suggestions', () => {
  const dir = tempDir('v1-keep-versions')
  const file = path.join(dir, 'shapewall.config.json')
  assert.equal(normalizeConfig({ ...structuredClone(SAMPLE), keepVersions: 2 }, { dir, file }).versions, 2)
  assert.throws(
    () => normalizeConfig({ ...structuredClone(SAMPLE), keepVersions: 99 }, { dir, file }),
    (error) => error.problems.some((problem) => problem.startsWith('keepVersions:')),
  )
  assert.deepEqual(
    configKeyWarnings({ ...structuredClone(SAMPLE), keepVersion: 3 }).map((warning) => warning.suggestion),
    ['keepVersions'],
  )
})

test('the Buzz bridge is in the command line, the package and the site, marked experimental', async () => {
  await assert.rejects(main(['buzz-bridge'], { out: () => {}, err: () => {} }), /--bridge-config FILE/)
  assert.ok(fs.existsSync(new URL('../src/buzz/gateway.js', import.meta.url)))
  assert.match(read('docs/buzz.md'), /^# Buzz (bridge|integration)\b/)
  assert.match(read('docs/buzz.md'), /experimental/i)
  assert.match(read('docs/stability.md'), /Buzz bridge/)
  assert.doesNotMatch(read('docs/stability.md'), /Buzz bridge[^\n]*removed/i)
  assert.match(SHORT_HELP, /\bbuzz-bridge\b/)
  const pkg = JSON.parse(read('package.json'))
  assert.ok(pkg.files.includes('docs/buzz.md'))
  for (const name of ['@noble/curves', '@scure/base']) assert.ok(pkg.dependencies[name], name)
  assert.ok(DOCS.some((doc) => doc.path === '/docs/buzz'))
  assert.doesNotMatch(read('website/deploy/shapewall.Caddyfile'), /docs\/buzz/)
})

test('the stability guide is published with the docs and states the promise', () => {
  const doc = DOCS.find((item) => item.path === '/docs/stability')
  assert.equal(doc?.repo, 'stability')
  const pkg = JSON.parse(read('package.json'))
  assert.ok(pkg.files.includes('docs/stability.md'))
  const text = read('docs/stability.md')
  for (const part of [
    'Semantic Versioning',
    '## Experimental / beta features',
    '## Internal files',
    '`shapewall.config.json`',
    '.shapewall/.engine/',
    'shapewall comments --json',
    'shapewall mcp',
  ])
    assert.ok(text.includes(part), part)
  assert.ok(!text.includes('—'), 'no em dashes')
})

test('checks takes the Lighthouse flags only for checks lighthouse, and its own flags only for its other actions', () => {
  const strict = (argv) => parseArgs(argv, { strict: true })
  for (const argv of [
    ['checks', 'run', '--samples', '3'],
    ['checks', 'run', '--cache', 'warm'],
    ['checks', '--cache', 'warm'],
    ['checks', 'list', '--viewports', 'phone'],
    ['checks', 'run', '--production', 'development'],
    ['checks', 'run', '--build-mode', 'development'],
    ['checks', '--samples', '2', 'run'],
  ])
    assert.throws(() => strict(argv), /unknown option --[a-z-]+ for "checks"/, argv.join(' '))
  for (const argv of [
    ['checks', 'lighthouse', '--flow-file', 'flow.json'],
    ['checks', 'lighthouse', '--limit', '2'],
  ])
    assert.throws(() => strict(argv), /unknown option --[a-z-]+ for "checks lighthouse".*checks lighthouse --help/, argv.join(' '))
  assert.throws(() => strict(['checks', 'lighthouse', '--viewport', 'phone']), /did you mean --viewports\?/)
  assert.deepEqual(strict(['checks', 'run', '--viewport', 'phone', '--limit', '2', '--json']).flags, {
    viewport: 'phone',
    limit: '2',
    json: true,
  })
  assert.equal(strict(['checks', '--samples', '2', 'lighthouse']).flags.samples, '2')
})

test('a hosted push carries the kept-versions count', () => {
  const config = sampleConfig('v1-push-keep-versions')
  config.versions = 4
  const wire = pushDefinition(config, config.boards[0])
  assert.equal(wire.versions, 4)
  assert.equal(cleanDefinition(wire).versions, 4)
  const { versions, ...rest } = wire
  assert.equal(versions, 4)
  assert.equal(cleanDefinition({ ...rest, keepVersions: 2 }).versions, 2, 'keepVersions is taken too')
})
