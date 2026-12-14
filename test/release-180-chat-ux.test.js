import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { remotePreamble } from '../src/agent/context.js'
import { readOnlySession } from '../src/agent/backends/acp.js'
import { cleanJob } from '../src/remote/agent-job.js'
import { chatPermissionState, loadPermissionPref, savePermissionPref } from '../client/src/chat/composerModel.js'

test('remotePreamble permits attached shapewall MCP board tools while preserving file-edit rules', () => {
  const text = remotePreamble({ approvals: 'owner', auto: false })
  assert.match(text, /This chat reads and answers only/)
  assert.match(text, /shapewall.*MCP tools/i)
  assert.match(text, /save_journey/)
  assert.match(text, /run_checks/)
  assert.doesNotMatch(text, /[\u2013\u2014]/, 'no en or em dashes')
})

test('readOnlySession sets persistSession false only when ephemeral is true', () => {
  const normal = readOnlySession('claude')
  const probe = readOnlySession('claude', { ephemeral: true })
  assert.equal(normal._meta.claudeCode.options.persistSession, undefined)
  assert.equal(probe._meta.claudeCode.options.persistSession, false)
})

test('cleanJob validates permissionMode and strips unknown values', () => {
  const base = {
    turn: { id: 'turn_' + 'a'.repeat(24), kind: 'chat', board: 'main', thread: 'board' },
    messages: [{ id: 'm1', role: 'user', text: 'hi' }],
    context: { board: { id: 'main', title: 'Main', pages: [] } },
  }
  assert.equal(cleanJob({ ...base, permissionMode: 'read-only' }).permissionMode, 'read-only')
  assert.equal(cleanJob({ ...base, permissionMode: 'ask' }).permissionMode, 'ask')
  assert.equal(cleanJob({ ...base, permissionMode: 'auto' }).permissionMode, 'auto')
  assert.equal(cleanJob({ ...base, permissionMode: 'yolo' }).permissionMode, undefined)
  assert.equal(cleanJob(base).permissionMode, undefined)
})

test('chatPermissionState enforces hosted ceilings and maps local ACP modes cleanly', () => {
  // Hosted: owner connected with --approvals owner (ask-only, no --auto)
  const askAgent = {
    configured: true,
    edits: { mode: 'ask', text: 'Edits on a branch, each approved by you here', owner: true },
    chatCan: { lines: [{ id: 'shell', state: 'ask' }] },
  }
  const askDefault = chatPermissionState({ hosted: true, agent: askAgent })
  assert.equal(askDefault.visible, true)
  assert.equal(askDefault.current, 'ask')
  assert.equal(askDefault.choices.find((c) => c.id === 'auto').available, false)
  // Requesting 'auto' on an ask-only agent clamps down to 'ask'
  const clamped = chatPermissionState({ hosted: true, agent: askAgent, pickedMode: 'auto' })
  assert.equal(clamped.current, 'ask')
  // Dropping down to 'read-only' is allowed
  const steppedDown = chatPermissionState({ hosted: true, agent: askAgent, pickedMode: 'read-only' })
  assert.equal(steppedDown.current, 'read-only')

  // Hosted: agent with auto edits allows Auto and highlights warn tone
  const autoAgent = {
    configured: true,
    edits: { mode: 'auto', text: 'Edits on a branch, allowed without asking', owner: true },
    chatCan: { lines: [] },
  }
  const autoState = chatPermissionState({ hosted: true, agent: autoAgent })
  assert.equal(autoState.current, 'auto')
  assert.equal(autoState.tone, 'warn')

  // Local ACP mode mapping
  const localOptions = [
    {
      id: 'mode',
      category: 'mode',
      currentValue: 'default',
      values: [
        { value: 'plan', name: 'Plan', permission: 'reads' },
        { value: 'default', name: 'Ask', permission: 'asks' },
      ],
    },
  ]
  const localState = chatPermissionState({ hosted: false, options: localOptions })
  assert.equal(localState.visible, true)
  assert.equal(localState.current, 'ask')
  assert.equal(localState.choices.find((c) => c.id === 'read-only').localOption.value, 'plan')
  assert.equal(localState.choices.find((c) => c.id === 'auto').available, false)

  // Storage round-trip
  const mem = new Map()
  const store = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v) }
  savePermissionPref('ag_1', 'read-only', store)
  assert.equal(loadPermissionPref('ag_1', store), 'read-only')
})

test('PermissionPicker overrides fixed single-line menu height and ChatPanel links to valid console agent settings route', () => {
  const parts = fs.readFileSync(new URL('../client/src/chat/composerParts.jsx', import.meta.url), 'utf8')
  const match = parts.match(/data-sw-chat-permission-option=\{choice\.id\}[\s\S]{0,160}className="([^"]+)"/)
  assert.ok(match, 'permission option item found')
  assert.match(match[1], /\bh-auto\b/, 'overrides mobile h-11')
  assert.match(match[1], /\blg:h-auto\b/, 'overrides desktop lg:h-8 so descriptions never overlap')

  const panel = fs.readFileSync(new URL('../client/src/chat/ChatPanel.jsx', import.meta.url), 'utf8')
  assert.match(
    panel,
    /\/w\/\$\{match\[1\]\}\/projects\/\$\{match\[2\]\}\?tab=agents&agent=/,
    'uses valid console project agents query route',
  )
  assert.doesNotMatch(panel, /\/projects\/\$\{match\[2\]\}\/agents\//, 'does not link to non-existent /projects/:pid/agents/:aid route')
})

test('1.8.2 polish: tailnet probe paths stay quiet, waitfor-required finding is explicit, capture runner and checks empty states are clear', () => {
  const proof = fs.readFileSync(new URL('../src/tailnet-proof.js', import.meta.url), 'utf8')
  assert.match(proof, /isProbePath = \(url\) => \/\^\\\/\(\?:api\\\/health\|metrics\)/)

  const flows = fs.readFileSync(new URL('../src/checks/flows.js', import.meta.url), 'utf8')
  assert.match(flows, /waitfor-required/)
  assert.match(flows, /Add a waitFor selector for this page in shapewall\.config\.json/)

  const recapture = fs.readFileSync(new URL('../client/src/board/RecaptureMenu.jsx', import.meta.url), 'utf8')
  assert.match(recapture, /No capture runner is connected\./)

  const issues = fs.readFileSync(new URL('../client/src/board/checks/IssuesTab.jsx', import.meta.url), 'utf8')
  assert.match(issues, /No checks have run yet\./)
})
