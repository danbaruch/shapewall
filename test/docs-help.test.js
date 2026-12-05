// The help text printed on the website's CLI page is the real `shapewall --help`, so a flag
// added to src/cli/help.js cannot be forgotten in the docs. To refresh both after a change:
//   node bin/shapewall.js --help all    (paste everything from "Usage:" on into its ```text block)
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { HELP, SECTIONS } from '../src/cli/help.js'
import { COMMAND_FLAGS } from '../src/cli/args.js'

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

const read = (name) => fs.readFileSync(new URL(`../${name}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n')
// Without the first line: it carries the version, which changes every release.
const body = HELP.trim().split('\n').slice(2).join('\n')

test('the website CLI page carries the current --help text', () => {
  for (const file of ['website/src/docs/cli.md']) {
    assert.ok(read(file).includes(body), `${file}: the help block is out of date (see the top of this test)`)
  }
})

test('every command and every option it takes is in its help section', () => {
  for (const [command, flags] of Object.entries(COMMAND_FLAGS)) {
    assert.ok(SECTIONS[command], `${command}: no help section`)
    // Operator subcommand flags of `hosted admin` are listed by `shapewall hosted admin` itself.
    if (command === 'hosted') continue
    for (const flag of flags) {
      assert.ok(HELP.includes(`--${flag}`), `${command} --${flag} is not in the help text`)
    }
  }
})

test('no Node version the help names is older than the one package.json requires', () => {
  const minimum = JSON.parse(read('package.json'))
    .engines.node.match(/(\d+)\.(\d+)/)
    .slice(1)
    .map(Number)
  const named = [...HELP.matchAll(/Node (\d+)\.(\d+)/g)].map((match) => [Number(match[1]), Number(match[2])])
  for (const [major, minor] of named)
    assert.ok(major > minimum[0] || (major === minimum[0] && minor >= minimum[1]), 'help says Node ' + major + '.' + minor)
})

test('every shapewall CLI command shown in docs/*.md and website/src/docs/*.md code blocks is a valid command', () => {
  const validCommands = new Set([...Object.keys(COMMAND_FLAGS), 'help', 'version', '--help', '-h', '--version', '-v'])
  const docDirs = [path.join(REPO_ROOT, 'docs'), path.join(REPO_ROOT, 'website', 'src', 'docs')]
  const bad = []
  for (const dir of docDirs) {
    for (const file of fs.readdirSync(dir).filter((name) => name.endsWith('.md'))) {
      const full = path.join(dir, file)
      const rel = path.relative(REPO_ROOT, full)
      const md = fs.readFileSync(full, 'utf8').replace(/\r\n/g, '\n')
      for (const block of md.matchAll(/```(?:sh|bash|shell|zsh)?\n([\s\S]*?)```/g)) {
        for (const rawLine of block[1].split('\n')) {
          const line = rawLine.trim()
          if (!line || line.startsWith('#')) continue
          // Match `shapewall <cmd>` or `npx shapewall <cmd>` at start of a command segment.
          const match = /(?:^|[;&|]\s*)(?:npx\s+(?:--yes\s+)?|node\s+\S+bin\/shapewall\.js\s+)?shapewall\s+([a-z][a-z0-9-]*)(?=\s|$)/.exec(
            line,
          )
          if (!match) continue
          const cmd = match[1]
          if (cmd.startsWith('<') || cmd === 'command') continue
          if (!validCommands.has(cmd)) bad.push(`${rel}: unknown command "shapewall ${cmd}" in: ${line}`)
        }
      }
    }
  }
  assert.deepEqual(bad, [], `Unknown CLI commands in docs:\n${bad.join('\n')}`)
})
