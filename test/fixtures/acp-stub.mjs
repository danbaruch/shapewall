#!/usr/bin/env node
// A stub ACP agent for the tests: newline-delimited JSON-RPC on stdio, written
// by hand (not with the SDK) so the tests check Shapewall against the wire
// format. It never calls a model. What it does depends on the prompt's last
// text block:
//
//   "stream"            -> three text chunks and a thought, then end_turn
//   "tools"             -> a plan, a tool call that runs and completes, a failed one, then text
//   "permission"        -> asks session/request_permission, then says which option came back
//   "slowly"            -> a word every 30 ms until session/cancel (then stopReason cancelled)
//   "ignore cancel"     -> a word every 30 ms and ignores session/cancel
//   "read PATH"         -> fs/read_text_file, then the content or the error message
//   "write PATH"        -> fs/write_text_file with "written by stub", then ok or the error
//   "writein REL"       -> the same for REL inside the session cwd, then where it wrote
//   "run CMD ARGS..."   -> terminal/create, wait_for_exit, output, release; then the output or the error
//   "env"               -> the names of its environment variables, as JSON
//   "caps"              -> the client capabilities it was given, as JSON
//   "newparams"         -> the params of session/new, as JSON
//   "exec TOOL [JSON]"  -> calls TOOL of the shapewall_exec server session/new named (exec-mcp.js), then
//                          "exec TOOL ok|error: TEXT", or "exec: no exec tools in this session";
//                          [[stub-exec:TOOL]] anywhere in the prompt does the same
//   "pid"               -> its process id
//   "extcall TOOL [FIRST]" -> asks session/request_permission for TOOL (an extension's MCP tool); with
//                          FIRST, a completed tool call titled FIRST comes before it (a board tool, say).
//                          Then "extcall TOOL: OPTION" (or "cancelled")
//   "cwd"               -> its working folder, what is in it, and the session cwd
//   "runenv N=V CMD..."  -> like run, with env for the terminal
//   "echo"              -> every prompt block it got, as JSON
//   "crash"             -> exits with code 3 mid-turn
//   "edit PATH"         -> asks to edit PATH with ACP diff content (oldText/newText), then the option
//   "fix REL"           -> asks to edit REL in the session cwd (rawInput Hello -> Hi there), then does it when
//                          allowed; [[stub-fix:REL]] anywhere in the prompt does the same
//   "rawedit PATH"      -> asks to edit PATH with Claude Code style rawInput (old_string/new_string)
//   "longedit PATH"     -> like edit, adding a 1000-character line with a bidi override
//   "loginsay"          -> answers only "Invalid API key · Please run /login" (an auth stop)
//   "usage"             -> a usage_update (32000 of 128000) and the turn's token counts in the answer
//   "nextsteps"         -> text that ends with a <next-steps> block
//   "config"            -> the session's model and effort values, as JSON
//   "mode"              -> the session's mode
//   anything else       -> "Hello from the ACP stub."
//
// STUB_ACP_MODE=auth: session/new answers auth_required. STUB_ACP_MODE=silent:
// never answers initialize. STUB_ACP_MODE=noimage: no image prompt capability.
// STUB_ACP_MODE=promptauth: the session starts, every prompt fails with auth_required.
// --options: session/new lists model, thought_level and mode config options,
// and session/set_config_option switches them. --modes: the older way, a
// `modes` list in session/new switched with session/set_mode. --slow-new:
// session/new takes 400 ms (the composer's "Loading options").
// --start-mode=<id>: the session starts in that mode (yolo, bypassPermissions).
// --v106: the session as claude-agent-acp 0.106.0 reports it. Its mode comes
// both ways (`modes` and a "mode" config option: default, acceptEdits, plan,
// auto) and starts in "auto"; a switch through session/set_config_option
// sends current_mode_update BEFORE its answer, and one through
// session/set_mode sends config_option_update before its answer. With it:
//   "selfswitch ID"   -> the agent moves itself to mode ID and says so with
//                        current_mode_update alone, then goes on talking
// --agent-info=NAME@VERSION: what initialize says the adapter is.
// --system-prompt: initialize advertises sessionCapabilities.systemPrompt (as
// claude-agent-acp does); "newparams" then shows the appended prompt.
// --new-fails=TEXT: session/new writes "stub stderr: TEXT" to stderr and
// fails with TEXT. --new-exits: it writes to stderr and exits with code 7.

import fs from 'node:fs'
import process from 'node:process'
import { spawn } from 'node:child_process'

const MODE = process.env.STUB_ACP_MODE || ''
const OPTIONS = process.argv.includes('--options')
const RO_MODES = process.argv.includes('--ro-modes')
const CODEX_MODES = process.argv.includes('--codex-modes')
const GOOSE_MODES = process.argv.includes('--goose-modes')
const V106 = process.argv.includes('--v106')
const SYSTEM_PROMPT = process.argv.includes('--system-prompt')
const MODES = process.argv.includes('--modes') || RO_MODES || CODEX_MODES || GOOSE_MODES || V106
const SLOW_NEW = process.argv.includes('--slow-new')
const argOf = (name) => process.argv.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3)
const AGENT_INFO = argOf('agent-info')
const NEW_FAILS = argOf('new-fails')
const NEW_EXITS = process.argv.includes('--new-exits')
const V106_MODES = [
  { id: 'default', name: 'Manual', description: 'Always ask before making changes' },
  { id: 'acceptEdits', name: 'Accept edits', description: 'Automatically accept all file edits' },
  { id: 'plan', name: 'Plan', description: 'Create a plan before making changes' },
  { id: 'auto', name: 'Auto', description: 'Claude handles permission decisions' },
]
const v106Mode = () => (mode === 'ask' ? 'auto' : mode)
const v106Options = () => [
  {
    id: 'mode',
    name: 'Mode',
    category: 'mode',
    type: 'select',
    currentValue: v106Mode(),
    options: V106_MODES.map((item) => ({ value: item.id, name: item.name, description: item.description })),
  },
]
// --slow-init=<ms>: the handshake takes that long, as a real agent's does (the stub's is instant).
const SLOW_INIT = Number(process.argv.find((arg) => arg.startsWith('--slow-init='))?.slice(12)) || 0
const config = { model: 'stub-fast', effort: 'medium' }
// --start-mode=<id>: the mode the session starts in (a profile set to act without asking).
let mode = process.argv.find((arg) => arg.startsWith('--start-mode='))?.slice(13) || 'ask'
// --ro-modes: the modes Claude Code's adapter lists (default, acceptEdits, plan, bypassPermissions).
const roModes = () => ({
  currentModeId: mode === 'ask' ? 'default' : mode,
  availableModes: [
    { id: 'default', name: 'Manual' },
    { id: 'acceptEdits', name: 'Accept edits' },
    { id: 'plan', name: 'Plan' },
    { id: 'bypassPermissions', name: 'Bypass permissions' },
  ],
})
const codexModes = () => ({
  currentModeId: mode === 'ask' ? process.env.INITIAL_AGENT_MODE || 'auto' : mode,
  availableModes: [
    { id: 'read-only', name: 'Read Only' },
    { id: 'auto', name: 'Auto' },
    { id: 'full-access', name: 'Full Access' },
  ],
})
const gooseModes = () => ({
  currentModeId: mode === 'ask' ? process.env.GOOSE_MODE || 'auto' : mode,
  availableModes: [
    { id: 'chat', name: 'Chat' },
    { id: 'approve', name: 'Approve' },
    { id: 'auto', name: 'Auto' },
  ],
})
const modes = () => (RO_MODES ? roModes() : CODEX_MODES ? codexModes() : GOOSE_MODES ? gooseModes() : plainModes())
const plainModes = () => ({
  currentModeId: mode,
  availableModes: [
    { id: 'ask', name: 'Ask' },
    { id: 'architect', name: 'Architect', description: 'Plans before it edits' },
    { id: 'bypassPermissions', name: 'Bypass permissions' },
  ],
})
const configOptions = () => [
  {
    id: 'model',
    name: 'Model',
    category: 'model',
    type: 'select',
    currentValue: config.model,
    options: [
      { value: 'stub-fast', name: 'Stub fast', description: 'Quick answers' },
      { value: 'stub-deep', name: 'Stub deep', description: 'Slower, more careful' },
    ],
  },
  {
    id: 'effort',
    name: 'Effort',
    category: 'thought_level',
    type: 'select',
    currentValue: config.effort,
    options: [
      { value: 'low', name: 'Low' },
      { value: 'medium', name: 'Medium' },
      { value: 'high', name: 'High' },
    ],
  },
  // Shapewall offers Ask and Plan, never Yolo (it would act without asking).
  {
    id: 'mode',
    name: 'Mode',
    category: 'mode',
    type: 'select',
    currentValue: mode,
    options: [
      { value: 'ask', name: 'Ask' },
      { value: 'plan', name: 'Plan' },
      { value: 'yolo', name: 'Yolo' },
    ],
  },
  // Never shown by Shapewall: a permission setting.
  {
    id: 'approvals',
    name: 'Approval policy',
    type: 'select',
    currentValue: 'ask',
    options: [
      { value: 'ask', name: 'Ask' },
      { value: 'never', name: 'Never ask' },
    ],
  },
]
let nextId = 1
const waiting = new Map()
let clientCapabilities = null
let cancelled = new Set()
let buffer = ''
let sessionCwd = null
// What session/new carried ("newparams" says it back).
let newParams = null

const send = (message) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`)
const request = (method, params) =>
  new Promise((resolve, reject) => {
    const id = nextId++
    waiting.set(id, { resolve, reject })
    send({ id, method, params })
  })
const update = (sessionId, value) => send({ method: 'session/update', params: { sessionId, update: value } })
const say = (sessionId, text) => update(sessionId, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } })
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

process.stdin.on('data', (chunk) => {
  buffer += chunk.toString('utf8')
  let index
  while ((index = buffer.indexOf('\n')) >= 0) {
    const line = buffer.slice(0, index).trim()
    buffer = buffer.slice(index + 1)
    if (!line) continue
    let message
    try {
      message = JSON.parse(line)
    } catch {
      continue
    }
    handle(message)
  }
})
const slowRetirement = process.argv.includes('--retire-slow')
if (slowRetirement) process.on('SIGTERM', () => {})
process.stdin.on('end', () => (slowRetirement ? setTimeout(() => process.exit(0), 350) : process.exit(0)))

function handle(message) {
  if (message.id !== undefined && !message.method) {
    const entry = waiting.get(message.id)
    waiting.delete(message.id)
    if (message.error) entry?.reject(Object.assign(new Error(message.error.message), { code: message.error.code }))
    else entry?.resolve(message.result)
    return
  }
  if (message.method === 'session/cancel') {
    cancelled.add(message.params.sessionId)
    return
  }
  const reply = (result) => send({ id: message.id, result })
  const fail = (code, text) => send({ id: message.id, error: { code, message: text } })
  if (message.method === 'initialize') {
    if (MODE === 'silent') return
    clientCapabilities = message.params.clientCapabilities
    const answer = () =>
      reply({
        protocolVersion: 1,
        agentCapabilities: {
          loadSession: false,
          promptCapabilities: { image: MODE !== 'noimage', embeddedContext: true },
          ...(SYSTEM_PROMPT ? { sessionCapabilities: { systemPrompt: { mode: { override: {} } } } } : {}),
        },
        agentInfo: AGENT_INFO
          ? {
              name: AGENT_INFO.slice(0, AGENT_INFO.lastIndexOf('@')),
              title: 'Claude Agent',
              version: AGENT_INFO.slice(AGENT_INFO.lastIndexOf('@') + 1),
            }
          : { name: 'acp-stub', title: 'ACP stub', version: '1.0.0' },
        authMethods: [{ id: 'stub-login', name: 'Log in to the stub' }],
      })
    if (SLOW_INIT) return void sleep(SLOW_INIT).then(answer)
    return answer()
  }
  if (message.method === 'session/new') {
    if (MODE === 'auth') return fail(-32000, 'Authentication required')
    if (NEW_FAILS) {
      process.stderr.write(`stub stderr: ${NEW_FAILS}\n`)
      return fail(-32603, NEW_FAILS)
    }
    if (NEW_EXITS) {
      process.stderr.write('stub stderr: cannot go on\n')
      return void process.stderr.write('', () => process.exit(7))
    }
    sessionCwd = message.params.cwd
    newParams = message.params
    const answer = () =>
      reply(
        V106
          ? {
              sessionId: `stub-session-${process.pid}`,
              modes: { currentModeId: v106Mode(), availableModes: V106_MODES },
              configOptions: v106Options(),
            }
          : {
              sessionId: `stub-session-${process.pid}`,
              ...(OPTIONS ? { configOptions: configOptions() } : {}),
              ...(MODES ? { modes: modes() } : {}),
            },
      )
    if (SLOW_NEW) return void setTimeout(answer, 400)
    return answer()
  }
  if (V106 && message.method === 'session/set_mode') {
    if (!V106_MODES.some((item) => item.id === message.params.modeId)) return fail(-32602, 'unknown mode')
    mode = message.params.modeId
    update(message.params.sessionId, { sessionUpdate: 'config_option_update', configOptions: v106Options() })
    return reply({})
  }
  if (V106 && message.method === 'session/set_config_option') {
    if (message.params.configId !== 'mode' || !V106_MODES.some((item) => item.id === message.params.value))
      return fail(-32602, 'unknown option')
    mode = message.params.value
    // As the real adapter does: the mode's own update first, the option's new value only in the answer.
    update(message.params.sessionId, { sessionUpdate: 'current_mode_update', currentModeId: mode })
    return reply({ configOptions: v106Options() })
  }
  if (message.method === 'session/set_mode') {
    if (!MODES || !modes().availableModes.some((item) => item.id === message.params.modeId)) return fail(-32602, 'unknown mode')
    mode = message.params.modeId
    return reply({})
  }
  if (message.method === 'session/set_config_option') {
    const option = OPTIONS && configOptions().find((item) => item.id === message.params.configId)
    if (!option || !option.options.some((item) => item.value === message.params.value)) return fail(-32602, 'unknown option')
    if (option.id === 'mode') mode = message.params.value
    else config[option.id] = message.params.value
    return reply({ configOptions: configOptions() })
  }
  if (message.method === 'session/prompt') {
    prompt(message.params)
      .then((result) => reply(typeof result === 'string' ? { stopReason: result } : result))
      .catch((error) => fail(error.code || -32603, error.message))
    return
  }
  if (message.id !== undefined) fail(-32601, `Method not found: ${message.method}`)
}

async function prompt({ sessionId, prompt: blocks }) {
  cancelled.delete(sessionId)
  if (MODE === 'promptauth') throw Object.assign(new Error('Authentication required'), { code: -32000 })
  let last =
    [...blocks]
      .reverse()
      .find((block) => block.type === 'text')
      ?.text?.trim() || ''
  // [[stub-exec:TOOL]] anywhere in the prompt (a comment's text in the board context, say): "exec TOOL".
  const marked = blocks
    .map((block) => block.text || '')
    .join('\n')
    .match(/\[\[stub-exec:([a-z_]+)\]\]/)
  if (marked) last = 'exec ' + marked[1]
  // [[stub-fix:REL]] anywhere in the prompt (a comment's text): "fix REL".
  const fixMark = blocks
    .map((block) => block.text || '')
    .join('\n')
    .match(/\[\[stub-fix:([A-Za-z0-9._/-]+)\]\]/)
  if (fixMark) last = 'fix ' + fixMark[1]
  const [word, ...rest] = last.split(/\s+/)
  if (last === 'quota warning') {
    say(sessionId, '⚠️ Individual quota reached. Please upgrade your subscription to increase your limits. Resets in 9h38m7s.')
    return 'end_turn'
  }
  if (last === 'unsupported model') {
    say(sessionId, "The 'unavailable-model' model is not supported when using Codex with a ChatGPT account.")
    return 'end_turn'
  }
  if (last === 'stream') {
    update(sessionId, { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'Thinking about it.' } })
    for (const part of ['Hello ', 'from ', 'the stream.']) {
      say(sessionId, part)
      await sleep(20)
    }
    return 'end_turn'
  }
  if (last === 'tools') {
    update(sessionId, {
      sessionUpdate: 'plan',
      entries: [
        { content: 'Read the page', priority: 'high', status: 'completed' },
        { content: 'Suggest a fix', priority: 'medium', status: 'in_progress' },
      ],
    })
    update(sessionId, {
      sessionUpdate: 'tool_call',
      toolCallId: 'call-1',
      title: 'Read index.html',
      kind: 'read',
      status: 'pending',
      locations: [{ path: `${sessionCwd}/index.html` }],
    })
    await sleep(20)
    update(sessionId, { sessionUpdate: 'tool_call_update', toolCallId: 'call-1', status: 'in_progress' })
    await sleep(20)
    update(sessionId, { sessionUpdate: 'tool_call_update', toolCallId: 'call-1', status: 'completed' })
    update(sessionId, { sessionUpdate: 'tool_call', toolCallId: 'call-2', title: 'Search the web', kind: 'fetch', status: 'in_progress' })
    update(sessionId, { sessionUpdate: 'tool_call_update', toolCallId: 'call-2', status: 'failed' })
    say(sessionId, 'Done with tools.')
    return 'end_turn'
  }
  if (last === 'permission') {
    const result = await request('session/request_permission', {
      sessionId,
      toolCall: { toolCallId: 'call-edit', title: 'Edit styles.css', kind: 'edit', rawInput: { file_path: 'styles.css' } },
      options: [
        { optionId: 'allow', name: 'Allow', kind: 'allow_once' },
        { optionId: 'reject', name: 'Reject', kind: 'reject_once' },
      ],
    })
    say(sessionId, result.outcome.outcome === 'selected' ? `Permission: ${result.outcome.optionId}.` : 'Permission: cancelled.')
    return cancelled.has(sessionId) ? 'cancelled' : 'end_turn'
  }
  if (last === 'slowly' || last === 'ignore cancel') {
    for (let index = 0; index < 400; index += 1) {
      if (last === 'slowly' && cancelled.has(sessionId)) return 'cancelled'
      say(sessionId, `word${index} `)
      await sleep(30)
    }
    return 'end_turn'
  }
  if (word === 'read') {
    try {
      const result = await request('fs/read_text_file', { sessionId, path: rest.join(' ') })
      say(sessionId, `Read: ${result.content}`)
    } catch (error) {
      say(sessionId, `Read refused: ${error.message}`)
    }
    return 'end_turn'
  }
  if (word === 'write') {
    try {
      await request('fs/write_text_file', { sessionId, path: rest.join(' '), content: 'written by stub' })
      say(sessionId, 'Write ok.')
    } catch (error) {
      say(sessionId, `Write refused: ${error.message}`)
    }
    return 'end_turn'
  }
  if (word === 'writein') {
    // Agent branch mode: the session cwd is the turn's worktree, not the checkout.
    const target = `${sessionCwd}/${rest.join(' ')}`
    try {
      await request('fs/write_text_file', { sessionId, path: target, content: 'written by stub\n' })
      say(sessionId, `Wrote ${target}`)
    } catch (error) {
      say(sessionId, `Write refused: ${error.message}`)
    }
    return 'end_turn'
  }
  if (word === 'run' || word === 'runenv') {
    // runenv NAME=VALUE[,NAME=VALUE] CMD ARGS...
    const env =
      word === 'runenv'
        ? rest
            .shift()
            .split(',')
            .map((pair) => ({ name: pair.split('=')[0], value: pair.split('=').slice(1).join('=') }))
        : undefined
    try {
      const { terminalId } = await request('terminal/create', {
        sessionId,
        command: rest[0],
        args: rest.slice(1),
        env,
        outputByteLimit: 4096,
      })
      const exit = await request('terminal/wait_for_exit', { sessionId, terminalId })
      const output = await request('terminal/output', { sessionId, terminalId })
      await request('terminal/release', { sessionId, terminalId })
      say(sessionId, `Ran (exit ${exit.exitCode}): ${output.output.trim()}`)
    } catch (error) {
      say(sessionId, `Run refused: ${error.message}`)
    }
    return 'end_turn'
  }
  if (last === 'env') {
    say(sessionId, JSON.stringify(Object.keys(process.env).sort()))
    return 'end_turn'
  }
  if (word === 'exec') {
    const entry = (newParams?.mcpServers || []).find((server) => server?.name === 'shapewall_exec')
    if (!entry) {
      say(sessionId, 'exec: no exec tools in this session')
      return 'end_turn'
    }
    const tool = rest[0]
    let args = {}
    try {
      args = rest.length > 1 ? JSON.parse(rest.slice(1).join(' ')) : {}
    } catch {
      args = {}
    }
    const answer = await execCall(entry, tool, args)
    const text = (answer?.result?.content || []).map((part) => part.text || '').join('')
    say(sessionId, 'exec ' + tool + (answer?.result?.isError ? ' error: ' : ' ok: ') + text.slice(0, 3000))
    return 'end_turn'
  }
  if (last === 'newparams') {
    say(sessionId, JSON.stringify(newParams))
    return 'end_turn'
  }
  if (last === 'caps') {
    say(sessionId, JSON.stringify(clientCapabilities))
    return 'end_turn'
  }
  if (last === 'cwd') {
    say(sessionId, JSON.stringify({ cwd: process.cwd(), files: fs.readdirSync(process.cwd()), sessionCwd }))
    return 'end_turn'
  }
  if (word === 'extcall') {
    const [tool, first] = rest
    if (first) {
      update(sessionId, { sessionUpdate: 'tool_call', toolCallId: 'call-board', title: first, kind: 'other', status: 'pending' })
      update(sessionId, { sessionUpdate: 'tool_call_update', toolCallId: 'call-board', status: 'completed' })
    }
    const result = await request('session/request_permission', {
      sessionId,
      toolCall: { toolCallId: 'call-ext', title: tool, kind: 'other', rawInput: {} },
      options: [
        { optionId: 'allow', name: 'Allow', kind: 'allow_once' },
        { optionId: 'reject', name: 'Reject', kind: 'reject_once' },
      ],
    })
    say(sessionId, 'extcall ' + tool + ': ' + (result.outcome.outcome === 'selected' ? result.outcome.optionId : 'cancelled'))
    return 'end_turn'
  }
  if (last === 'pid') {
    say(sessionId, `pid ${process.pid}`)
    return 'end_turn'
  }
  // "@agent reply TEXT": answers TEXT as it is (an @mention in it too), for
  // the chat trigger tests: an agent's own mention never starts a turn.
  const bare = last.replace(/^(@\S+\s+)+/, '')
  if (bare.startsWith('reply ')) {
    say(sessionId, bare.slice('reply '.length))
    return 'end_turn'
  }
  if (last === 'echo') {
    say(sessionId, JSON.stringify(blocks))
    return 'end_turn'
  }
  if (word === 'edit' || word === 'rawedit' || word === 'longedit') {
    const file = rest.join(' ')
    // longedit: a 1000-character line with a bidi override in it.
    const long = 'L'.repeat(500) + String.fromCharCode(0x202e) + 'R'.repeat(499)
    const toolCall =
      word === 'edit' || word === 'longedit'
        ? {
            toolCallId: 'call-diff',
            title: 'Edit ' + file,
            kind: 'edit',
            content: [
              word === 'edit'
                ? { type: 'diff', path: file, oldText: 'one\ntwo\nthree\n', newText: 'one\n2\nthree\n' }
                : { type: 'diff', path: file, oldText: 'one\n', newText: 'one\n' + long + '\n' },
            ],
          }
        : {
            toolCallId: 'call-raw',
            title: 'Edit ' + file,
            kind: 'edit',
            rawInput: { file_path: file, old_string: 'Hello', new_string: 'Hi there' },
          }
    const result = await request('session/request_permission', {
      sessionId,
      toolCall,
      options: [
        { optionId: 'allow', name: 'Allow', kind: 'allow_once' },
        { optionId: 'reject', name: 'Reject', kind: 'reject_once' },
      ],
    })
    say(sessionId, result.outcome.outcome === 'selected' ? 'Permission: ' + result.outcome.optionId + '.' : 'Permission: cancelled.')
    return 'end_turn'
  }
  if (word === 'fix') {
    // As Claude Code edits: ask with rawInput (old_string/new_string) for REL inside the session cwd, then do the
    // edit itself (Hello -> Hi there) when allowed.
    const target = sessionCwd + '/' + rest.join(' ')
    const result = await request('session/request_permission', {
      sessionId,
      toolCall: {
        toolCallId: 'call-fix',
        title: 'Edit ' + rest.join(' '),
        kind: 'edit',
        rawInput: { file_path: target, old_string: 'Hello', new_string: 'Hi there' },
      },
      options: [
        { optionId: 'allow', name: 'Allow', kind: 'allow_once' },
        { optionId: 'reject', name: 'Reject', kind: 'reject_once' },
      ],
    })
    const allowed = result.outcome.outcome === 'selected' && result.outcome.optionId === 'allow'
    if (allowed) fs.writeFileSync(target, fs.readFileSync(target, 'utf8').replace('Hello', 'Hi there'))
    say(sessionId, allowed ? 'Fixed ' + rest.join(' ') + '.' : 'Not fixed.')
    return 'end_turn'
  }
  if (last === 'loginsay') {
    say(sessionId, 'Invalid API key · Please run /login')
    return 'end_turn'
  }
  if (last === 'crash') {
    say(sessionId, 'About to crash.')
    process.stderr.write('stub: crashing on purpose\n')
    setTimeout(() => process.exit(3), 20)
    await sleep(1000)
    return 'end_turn'
  }
  if (last === 'usage') {
    update(sessionId, { sessionUpdate: 'usage_update', used: 32000, size: 128000 })
    say(sessionId, 'Counted.')
    return { stopReason: 'end_turn', usage: { totalTokens: 1500, inputTokens: 1200, outputTokens: 300 } }
  }
  if (last === 'nextsteps') {
    say(sessionId, 'Here you go.\n<next-steps>\nFix comment #1\n- Show the phone layout\n</next-steps>')
    return 'end_turn'
  }
  if (last === 'mode') {
    say(sessionId, V106 ? v106Mode() : mode)
    return 'end_turn'
  }
  if (word === 'selfswitch') {
    mode = rest[0]
    update(sessionId, { sessionUpdate: 'current_mode_update', currentModeId: mode })
    for (let index = 0; index < 40; index += 1) {
      say(sessionId, `still here ${index} `)
      await sleep(30)
    }
    return 'end_turn'
  }
  if (last === 'config') {
    say(sessionId, JSON.stringify(config))
    return 'end_turn'
  }
  say(sessionId, 'Hello from the ACP stub.')
  return 'end_turn'
}

// One tools/call to the exec server, started as an adapter starts an MCP
// server: its command, args and env, over stdio; closed after the answer.
function execCall(entry, tool, args) {
  return new Promise((resolve) => {
    const env = Object.fromEntries((entry.env || []).map((item) => [item.name, item.value]))
    const child = spawn(entry.command, entry.args, { env, stdio: ['pipe', 'pipe', 'ignore'] })
    let buffer = ''
    const done = (value) => {
      child.kill()
      resolve(value)
    }
    child.on('error', () => done(null))
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk) => {
      buffer += chunk
      let index
      while ((index = buffer.indexOf('\n')) >= 0) {
        const message = JSON.parse(buffer.slice(0, index))
        buffer = buffer.slice(index + 1)
        if (message.id === 1) {
          child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n')
          child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: tool, arguments: args } }) + '\n')
        } else if (message.id === 2) done(message)
      }
    })
    child.stdin.write(
      JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'stub', version: '1' } },
      }) + '\n',
    )
  })
}
