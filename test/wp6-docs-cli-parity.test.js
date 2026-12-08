import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { normalizeConfig } from '../src/config.js'
import { openDatabase } from '../src/hosted/db.js'
import { prepareOrigins } from '../src/hosted/rebind.js'
import { tempDir } from './helpers.js'

const ROOT = path.resolve(new URL('..', import.meta.url).pathname)

function readDoc(rel) {
  return fs.readFileSync(path.join(ROOT, rel), 'utf8')
}

function jsonBlocks(md) {
  return [...md.matchAll(/```json\n([\s\S]*?)\n```/g)].map((m) => JSON.parse(m[1]))
}

test('CONSOLE-1 / CONSOLE-3 / CONSOLE-4: documented config examples load cleanly through normalizeConfig', () => {
  const dir = tempDir('wp6-docs-config')
  const configBlocks = jsonBlocks(readDoc('docs/config.md'))
  assert.ok(configBlocks.length >= 1, 'docs/config.md starter example present')
  const starter = normalizeConfig(configBlocks[0], dir)
  assert.equal(starter.boards[0].pages.length, 3)

  const perfBlocks = jsonBlocks(readDoc('docs/performance.md'))
  assert.ok(perfBlocks.length >= 1, 'docs/performance.md budgets example present')
  const withBudgets = normalizeConfig({ baseUrl: 'http://localhost:3000', pages: [{ id: 'home', path: '/' }], ...perfBlocks[0] }, dir)
  assert.equal(withBudgets.checks.budgets.largestContentfulPaintMs, 2500)

  const envMatch = readDoc('docs/config.md').match(/"environments":\s*(\[[^\]]+\])/)
  assert.ok(envMatch, 'docs/config.md environments example uses array form')
  const withEnvs = normalizeConfig(
    {
      baseUrl: 'https://staging.example.com',
      environments: JSON.parse(envMatch[1]),
      pages: [{ id: 'home', path: '/' }],
    },
    dir,
  )
  assert.equal(withEnvs.boards[0].environments.length, 2)

  // Validate docs/journeys.md JSON example through normalizeConfig
  const journeyBlocks = jsonBlocks(readDoc('docs/journeys.md'))
  assert.ok(journeyBlocks.length >= 1, 'docs/journeys.md example present')
  const withJourneys = normalizeConfig(
    {
      baseUrl: 'http://localhost:3000',
      pages: ['home', 'signup', 'welcome', 'dashboard'].map((id) => ({ id, path: id === 'home' ? '/' : `/${id}` })),
      ...journeyBlocks[0],
    },
    dir,
  )
  assert.equal(withJourneys.boards[0].journeys.length, 1)

  // Validate docs/agent-capabilities.md named commands example through normalizeConfig
  const capBlocks = jsonBlocks(readDoc('docs/agent-capabilities.md'))
  assert.ok(capBlocks.length >= 1, 'docs/agent-capabilities.md commands example present')
  const withCommands = normalizeConfig({ baseUrl: 'http://localhost:3000', pages: [{ id: 'home', path: '/' }], ...capBlocks[0] }, dir)
  assert.equal(typeof withCommands.commands.test.run, 'string')
})

test('CONSOLE-1 / CONSOLE-2 / CONSOLE-3 / live-hosted-3: published docs contain no removed or non-existent CLI flags', () => {
  const files = [
    ...fs
      .readdirSync(path.join(ROOT, 'docs'))
      .filter((f) => f.endsWith('.md'))
      .map((f) => `docs/${f}`),
    ...fs
      .readdirSync(path.join(ROOT, 'website/src/docs'))
      .filter((f) => f.endsWith('.md'))
      .map((f) => `website/src/docs/${f}`),
    'website/src/setup.md',
  ]
  const banned = [
    [/shapewall capture [^\n]*--page\b/, 'capture takes --only, not --page'],
    [/shapewall checks lighthouse [^\n]*--(?:page|runs|profile)\b/, 'lighthouse takes --only/--samples/--viewports'],
    [/shapewall checks accessibility [^\n]*--page\b/, 'checks accessibility takes --only, not --page'],
    [/shapewall checks flow\s+flows\//, 'checks flow requires --flow-file FILE'],
    [/shapewall auth record\s+(?:https?:\/\/|<|\[URL\])/, 'auth record takes --url URL, not a positional URL'],
    [/shapewall auth record[^\n]*--out\b/, 'auth record has no --out flag'],
    [/shapewall hosted setup[^\n]*--origin\b/, 'hosted setup takes --domain, not --origin'],
    [/shapewall hosted backup[^\n]*--out\b/, 'hosted backup takes --to, not --out'],
    [/shapewall ci wait\s+<url>/, 'ci wait requires --url <url>'],
    [/shapewall watch[^\n]*--exec[^\n]*\{\{(?:id|page|url|body)\}\}/, 'watch --exec does not substitute {{...}} placeholders'],
    [/\bSHAPEWALL_GITHUB_APP_SLUG\b/, 'SHAPEWALL_GITHUB_APP_SLUG does not exist'],
    [/\bopen_board\b/, 'open_board MCP tool does not exist'],
    [/\bcapture\.completed\b/, 'capture.completed notification event does not exist'],
    [/`shapewall audit`/, 'shapewall audit was removed in 1.2'],
    [/gemini --experimental-acp/, 'Gemini CLI ACP flag is --acp'],
  ]
  for (const file of files) {
    const text = readDoc(file)
    for (const [pattern, reason] of banned) {
      assert.doesNotMatch(text, pattern, `${file}: ${reason}`)
    }
  }
})

test('CONSOLE-7: website/src/docs/cli.md markdown tables have no broken pipe columns', () => {
  const cli = readDoc('website/src/docs/cli.md')
  const lines = cli.split('\n').filter((line) => line.startsWith('| `shapewall '))
  assert.ok(lines.length >= 15)
  for (const line of lines) {
    // Strip escaped pipes `\|` before counting table cell delimiters (2 columns = 3 pipes).
    const cells = line.replace(/\\\|/g, '').split('|').length - 2
    assert.equal(cells, 2, `CLI table row broke column count: ${line}`)
  }
})

test('live-hosted-11: prepareOrigins does not falsely warn that passkeys broke on a port change of the same hostname', async () => {
  const dir = tempDir('wp6-rebind-port')
  const db = await openDatabase(path.join(dir, 'hosted.db'))
  try {
    prepareOrigins({ db, origin: 'http://localhost:4700', rpId: 'localhost', log: () => {} })
    const logs = []
    prepareOrigins({ db, origin: 'http://localhost:4701', rpId: 'localhost', log: (line) => logs.push(line) })
    assert.equal(logs.length, 1)
    assert.match(logs[0], /still work on this hostname/)
    assert.doesNotMatch(logs[0], /do not work here/)
  } finally {
    db.close()
  }
})
