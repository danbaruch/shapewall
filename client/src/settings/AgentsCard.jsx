// The Agents card: the home for choosing and setting up agents. It lives in
// the local Workspace Console's Settings page (console/LocalConsole.jsx), in
// the agent dialog the chat opens (Connect another agent...), and in the
// host-only settings window (Management.jsx); the board's general Settings
// dialog links to it.
//
// - Every agent Shapewall knows how to run (src/agent/acp/detect.js), with
//   its state on this machine: Connected; Found, not connected (Connect,
//   with the same confirmation as anywhere else); the CLI without its ACP
//   adapter (the install line to copy, and Check again: Shapewall never
//   installs or downloads anything); Not installed (where to get it).
// - The default agent for new chats and fixes, saved through
//   POST /api/agent/settings/profiles/:id/default.
// - Per connected agent: Test connection, Edit (its name and icon,
//   AgentIdentity.jsx), Remove, and how to sign in. Connect asks for the
//   name in its confirmation.
// - Other: an OpenAI-compatible endpoint, in the existing form.
//
// Connecting and removing run commands as this machine's owner, so they need
// the settings token (src/agent/settings-routes.js). Without it the card is
// read-only: the connected agents from /api/agent/status, and how to open
// the owner link. The public demo shows the full card from sample data
// (client/src/demo/backend/routes-agents.js): an action that would run a
// command there answers `{ demoNote }`, shown as a neutral note on its row.

import { useCallback, useEffect, useState } from 'react'
import { AlertTriangle, Bot, ExternalLink, Globe, Lock, Pencil, Plug, Plus, RefreshCw, Trash2 } from 'lucide-react'
import { api, forgetSettingsToken } from '../lib/api'
import { useAgentsChanged } from '../lib/agentEvents'
import { cn } from '../lib/utils'
import { Badge, Button, Collapsible, CollapsibleContent, CollapsibleTrigger, Dialog, Spinner, Tooltip } from '../components/ui'
import { AgentMark } from '../chat/AgentPicker'
import { faceOf } from '../chat/agentIcons'
import { pickerProfiles, signInHint, stateLine } from '../chat/profiles'
import { DOCS_URL } from '../chat/QuickConnect'
import { ConfirmDialog, CopyLine, TestResult } from './AgentSettingsParts'
import { agentRows } from './agentRows'
import { AgentIdentityDialog, ConnectIdentity, identityValue, nameProblem, saveIdentity } from './AgentIdentity'

// Where to get an agent that is not on this machine: one line and its docs.
const GET_IT = {
  claude: { text: 'Install Claude Code and its adapter, then check again.', anchor: 'claude-code' },
  codex: { text: 'Install Codex and its adapter, then check again.', anchor: 'codex' },
  goose: { text: 'Install goose from its install guide, then check again.', anchor: 'goose' },
  antigravity: { text: 'Install Antigravity CLI (agy), then check again.', anchor: 'antigravity' },
  gemini: { text: 'Install Gemini CLI, then check again.', anchor: 'gemini-cli' },
}

const DEMO_CHECK = 'In the demo nothing runs on a computer. On your install this looks for the agent again.'

const ROW_STATE = {
  connected: 'Connected',
  found: 'Found, not connected',
  'needs-adapter': 'Found, but its adapter is missing',
  'needs-shell': 'Found, but only as a .cmd wrapper',
  missing: 'Not installed',
}

// Wrap a button or badge in the kit's Radix Tooltip. Disabled buttons swallow
// pointer events in browsers, so wrapping them in an inline-flex span keeps
// hover explanations (e.g. while a connection test is running) reachable.
function ActionTip({ content, disabled = false, children }) {
  if (!content) return children
  return <Tooltip content={content}>{disabled ? <span className="inline-flex">{children}</span> : children}</Tooltip>
}

// `view`: the settings answer when the parent already has it (AgentSettings),
// else the card loads it. `disabled`: unsaved edits elsewhere on the screen.
// `onChanged`: after a connect, a removal or a new default. `onOpenEndpoint`:
// the Other row's form (null: the card opens it itself, in a dialog, through
// `endpointForm`).
export function AgentsCard({
  view: given = null,
  disabled = false,
  touch = false,
  onBusy = null,
  onChanged = null,
  onProjectRoot = null,
  endpointForm = null,
  onOpenEndpoint = null,
  // /api/info's `agent`, when the page has it: a tab without the owner's
  // settings token asks nothing of the agent routes and shows the default.
  agent = null,
}) {
  const [loaded, setLoaded] = useState(null)
  // null, or why the editable card is not there: 'owner' (no settings token),
  // or the server's message (a shared board, a remote browser).
  const [locked, setLocked] = useState(null)
  const [status, setStatus] = useState(null)
  const [busy, setBusy] = useState(null)
  const [confirm, setConfirm] = useState(null)
  const [results, setResults] = useState({})
  const [endpointOpen, setEndpointOpen] = useState(false)
  const [addOpen, setAddOpen] = useState(false)
  // The agent whose name and icon are being edited (AgentIdentityDialog), or null.
  const [editing, setEditing] = useState(null)
  // The name and icon typed in the Connect confirmation.
  const [naming, setNaming] = useState(identityValue())
  useEffect(() => onBusy?.(Boolean(busy)), [busy, onBusy])

  const load = useCallback(async () => {
    if (agent && !agent.settingsEditable) {
      setLocked(agent.settingsReadonly ? 'Change agents on the computer running Shapewall.' : 'owner')
      setStatus(agent)
      return
    }
    try {
      const next = await api.get('/api/agent/settings')
      if (next.editable === false) {
        setLocked(next.message || 'owner')
        setStatus(await api.get('/api/agent/status').catch(() => null))
        return
      }
      setLoaded(next)
      setLocked(null)
    } catch (caught) {
      if (caught.status === 404) forgetSettingsToken()
      setLocked(caught.status === 404 ? 'owner' : caught.message)
      setStatus(await api.get('/api/agent/status').catch(() => null))
    }
  }, [agent])
  useEffect(() => {
    if (!given) load()
  }, [given, load])
  // Changed elsewhere (another tab, `shapewall settings`, the agents file):
  // the list is read-only, so it follows at once. A running action reloads
  // when it finishes.
  useAgentsChanged(() => {
    if (!busy) load()
  }, !given)
  const view = given || loaded
  useEffect(() => {
    if (view?.project?.root) onProjectRoot?.(view.project.root)
  }, [view?.project?.root, onProjectRoot])
  // A connection test this page did not start (the page was reloaded while a
  // Connect was testing, or another tab runs it): look again until it ends,
  // also where the "agents changed" events do not reach.
  const testRunning = Boolean(view?.testing)
  useEffect(() => {
    if (!testRunning || given || busy) return undefined
    const timer = window.setInterval(load, 1500)
    return () => window.clearInterval(timer)
  }, [testRunning, given, busy, load])
  const changed = async (next) => {
    if (next && !given) setLoaded(next)
    else if (!given) await load()
    await onChanged?.()
  }

  // The demo's answer for something only a computer can do: a note, not an error.
  const noted = (id, next) => {
    if (!next?.demoNote) return false
    setConfirm(null)
    setResults((current) => ({ ...current, [id]: { note: next.demoNote } }))
    return true
  }

  // Connect: the server's own command for that agent, after the same
  // confirmation as any new command; then the handshake.
  const connect = async (agentId, hash = null) => {
    setBusy(agentId)
    setResults((current) => ({ ...current, [agentId]: null }))
    try {
      // With the confirmation come the name and icon typed in it.
      const identity = hash
        ? {
            name: naming.name.trim(),
            ...(naming.icon && !naming.png ? { icon: naming.icon } : {}),
            ...(naming.tint ? { tint: naming.tint } : {}),
          }
        : {}
      let next = await api.post('/api/agent/settings/profiles/connect', { agentId, confirm: hash, ...identity })
      if (noted(agentId, next)) return
      if (next.confirm) {
        // The Name field starts with the agent's built-in name.
        setNaming(identityValue({ label: rows.find((row) => row.id === agentId)?.label || '' }))
        setConfirm({ agentId, items: next.confirm, hash: next.confirmHash })
        return
      }
      setConfirm(null)
      // A picture chosen in the confirmation is saved once the agent is there.
      if (next.connected && hash && naming.png) {
        const withIcon = await saveIdentity(agentId, {}, { ...naming, name: '', tint: null }).catch(() => null)
        if (withIcon) next = { ...next, ...withIcon }
      }
      setResults((current) => ({ ...current, [agentId]: next.result }))
      if (next.connected) await changed(next)
    } catch (error) {
      setConfirm(null)
      setResults((current) => ({ ...current, [agentId]: { ok: false, message: error.message, details: [] } }))
    } finally {
      setBusy(null)
    }
  }
  const remove = async (id) => {
    setBusy(id)
    try {
      const next = await api.delete(`/api/agent/settings/profiles/${encodeURIComponent(id)}`)
      if (noted(id, next)) return
      await changed(next)
      setResults((current) => ({ ...current, [id]: null }))
    } catch (error) {
      setResults((current) => ({ ...current, [id]: { ok: false, message: error.message, details: [] } }))
    } finally {
      setBusy(null)
    }
  }
  // `asDefault`: test the default connection (the endpoint, or a command
  // saved before profiles), not a profile.
  const test = async (id, asDefault = false) => {
    setBusy(id)
    setResults((current) => ({ ...current, [id]: null }))
    try {
      const result = await api.post('/api/agent/settings/test', asDefault ? {} : { profileId: id })
      if (noted(id, result)) return
      setResults((current) => ({ ...current, [id]: result }))
      if (!given) await load()
    } catch (error) {
      setResults((current) => ({ ...current, [id]: { ok: false, message: error.message, details: [] } }))
    } finally {
      setBusy(null)
    }
  }
  const makeDefault = async (id) => {
    setBusy(`default:${id}`)
    try {
      const next = await api.post(`/api/agent/settings/profiles/${encodeURIComponent(id)}/default`, {})
      if (noted('default', next)) return
      await changed(next)
    } catch (error) {
      setResults((current) => ({ ...current, default: { ok: false, message: error.message, details: [] } }))
    } finally {
      setBusy(null)
    }
  }

  const size = touch ? 'touch' : 'sm'

  if (locked) return <ReadOnlyAgents locked={locked} status={status} />
  if (!view) {
    return (
      <p className="flex items-center gap-2 p-1 text-sm text-muted" data-sw-agents-card="loading">
        <Spinner /> Looking for agents on this machine
      </p>
    )
  }
  const overridden = Boolean(view.env?.acp)
  const rows = agentRows(view)
  const connected = rows.filter((row) => row.kind === 'connected')
  const available = rows.filter((row) => row.kind !== 'connected')
  const readyCount = available.filter((row) => row.kind === 'found').length
  const connectedCount = connected.length + (view.endpoint ? 1 : 0) + (overridden && view.effective?.configured ? 1 : 0)
  // While a connection test runs the server takes no other change of this
  // page (it would answer "a connection test is running"): those controls
  // wait for it, and say why. Edit does not: a name is saved through it.
  const testing = view.testing || null
  const testedLabel = testing ? rows.find((row) => row.id === testing.id)?.label || view.effective?.label || 'the agent' : null
  const waitReason = testing ? `Testing the connection to ${testedLabel}. This is available when the test finishes.` : undefined
  const overrideReason = overridden
    ? `Locked by ${view.env.acp === 'flag' ? '--agent-acp' : 'SHAPEWALL_AGENT_ACP'}. Restart shapewall serve without it to change agents.`
    : undefined
  const blockedReason = waitReason || overrideReason
  const off = Boolean(busy) || disabled || overridden || Boolean(testing)
  // The name and icon are display only: Edit stays on when a flag fixes the command.
  const editOff = Boolean(busy) || disabled
  const confirming = confirm ? rows.find((row) => row.id === confirm.agentId) : null
  // The agent a flag or the environment fixes: it has no row of its own, so
  // it gets one, with Edit only.
  const fixed = overridden && view.effective?.configured ? { id: 'default', label: view.effective.label, ...faceOf(view.effective) } : null

  const renderEndpointRow = () => (
    <li className="space-y-2 p-3" data-sw-agent-row="endpoint" data-sw-agent-row-state={view.endpoint ? 'connected' : 'none'}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        {view.endpoint?.icon || view.endpoint?.tint ? (
          <AgentMark label={view.endpoint.label} state={view.endpoint.state || 'ready'} {...faceOf(view.endpoint)} />
        ) : (
          <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-line bg-surface-2 text-muted">
            <Globe size={14} aria-hidden="true" />
          </span>
        )}
        <div className="min-w-[10rem] flex-1">
          <p className="flex flex-wrap items-center gap-1.5 text-sm font-medium text-fg">
            {view.endpoint ? view.endpoint.label : 'Custom endpoint or ACP command'}
            {view.endpoint?.default ? (
              <Badge tone="accent" data-sw-agent-default>
                Default
              </Badge>
            ) : null}
          </p>
          <p className="text-xs text-muted">
            {view.endpoint
              ? `Custom endpoint${view.endpoint.host ? ` · ${view.endpoint.host}` : ''}`
              : 'OpenAI-compatible API (OpenAI, DeepSeek, OpenRouter, Ollama, LM Studio) or a custom ACP command.'}
          </p>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {view.endpoint && !view.endpoint.default && connectedCount > 1 ? (
            <ActionTip
              content={blockedReason || 'Used for new chats and Fix with agent. Existing chats keep their current agent.'}
              disabled={off}
            >
              <Button
                size={size}
                variant="secondary"
                disabled={off}
                title={waitReason}
                onClick={() => makeDefault('endpoint')}
                data-sw-agents-default-option="endpoint"
              >
                {busy === 'default:endpoint' ? <Spinner size={12} /> : null} Set default
              </Button>
            </ActionTip>
          ) : null}
          {view.endpoint?.default ? (
            <ActionTip content={blockedReason || 'Runs a quick connection check without touching your files.'} disabled={off}>
              <Button size={size} disabled={off} title={waitReason} onClick={() => test('endpoint', true)} data-sw-agent-test="endpoint">
                {busy === 'endpoint' ? <Spinner /> : null} Test
              </Button>
            </ActionTip>
          ) : null}
          {view.endpoint ? (
            <ActionTip content="Change this agent's display name and icon." disabled={editOff}>
              <Button
                size={size}
                disabled={editOff}
                onClick={() =>
                  setEditing({ id: 'endpoint', label: view.endpoint.label, ...faceOf(view.endpoint), builtIn: view.endpoint.model })
                }
                aria-label={`Name and icon of ${view.endpoint.label}`}
                data-sw-agent-edit="endpoint"
              >
                <Pencil size={13} aria-hidden="true" /> Name & icon
              </Button>
            </ActionTip>
          ) : null}
          {endpointForm || onOpenEndpoint ? (
            <ActionTip
              content={
                view.endpoint
                  ? 'Edit endpoint URL, model, API key, or custom ACP command.'
                  : 'Connect an OpenAI-compatible API or custom ACP command.'
              }
              disabled={Boolean(busy) || disabled}
            >
              <Button
                size={size}
                variant={view.endpoint ? 'secondary' : 'default'}
                disabled={Boolean(busy) || disabled}
                onClick={() => (onOpenEndpoint ? onOpenEndpoint() : setEndpointOpen(true))}
                data-sw-agent-endpoint
              >
                {view.endpoint ? 'Edit connection' : 'Set up'}
              </Button>
            </ActionTip>
          ) : null}
        </div>
      </div>
      <TestResult result={results.endpoint} />
    </li>
  )

  const availableList = (
    <div className="space-y-2">
      <p className="text-xs text-muted">Shapewall checks this computer's PATH and never installs or downloads anything on its own.</p>
      <ul className="divide-y divide-line rounded-md border border-line" aria-label="Available agents on this machine">
        {available.map((row) => (
          <li key={row.id} className="space-y-2 p-3" data-sw-agent-row={row.id} data-sw-agent-row-state={row.kind}>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
              <AgentMark label={row.label} state="unavailable" {...faceOf(row.profile)} logo={row.logo} />
              <div className="min-w-[10rem] flex-1">
                <p className="flex flex-wrap items-center gap-1.5 text-sm font-medium text-fg">{row.label}</p>
                <p className="text-xs text-muted">{ROW_STATE[row.kind]}</p>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {row.kind === 'found' ? (
                  <ActionTip content={blockedReason || 'Connect this CLI so it can answer chats and fix comments.'} disabled={off}>
                    <Button
                      size={size}
                      variant="default"
                      disabled={off}
                      title={waitReason}
                      onClick={() => connect(row.id)}
                      data-sw-profile-connect={row.id}
                      data-sw-agent-connect-row={row.id}
                    >
                      {busy === row.id ? <Spinner /> : <Plug size={13} aria-hidden="true" />}{' '}
                      {busy === row.id ? 'Connecting...' : 'Connect'}
                    </Button>
                  </ActionTip>
                ) : row.kind === 'needs-adapter' || row.kind === 'missing' ? (
                  <ActionTip content="Re-scan this computer's PATH for this agent." disabled={Boolean(busy)}>
                    <Button
                      size={size}
                      variant="ghost"
                      disabled={Boolean(busy)}
                      onClick={() => (view.demo ? noted(row.id, { demoNote: DEMO_CHECK }) : changed())}
                      data-sw-agent-check={row.id}
                    >
                      <RefreshCw size={13} aria-hidden="true" /> Check again
                    </Button>
                  </ActionTip>
                ) : null}
              </div>
            </div>
            {row.kind === 'needs-adapter' && row.install ? (
              <div className="space-y-1">
                <p className="text-xs text-muted">Install its adapter in a terminal, then check again:</p>
                <CopyLine text={row.install} label={`${row.label} install`} touch={touch} />
              </div>
            ) : null}
            {row.kind === 'needs-shell' ? (
              <p className="text-xs text-muted">
                It needs a shell, which Shapewall never starts. Under Custom endpoint or ACP command, set the agent command to{' '}
                <code className="font-mono">node</code> and the path of its script (see the docs).
              </p>
            ) : null}
            {row.kind === 'missing' ? (
              <p className="text-xs text-muted">
                {GET_IT[row.id]?.text || 'Install it, then check again.'}{' '}
                <a
                  className="inline-flex items-center gap-0.5 text-accent underline-offset-2 hover:underline"
                  href={`${DOCS_URL}#${GET_IT[row.id]?.anchor || 'connect-an-agent-cli-over-acp'}`}
                  target="_blank"
                  rel="noreferrer"
                >
                  How to set it up <ExternalLink size={11} aria-hidden="true" />
                </a>
              </p>
            ) : null}
            <TestResult result={results[row.id]} />
          </li>
        ))}
        {!view.endpoint ? renderEndpointRow() : null}
      </ul>
    </div>
  )

  return (
    <div className="space-y-5" data-sw-agents-card={view.demo ? 'demo' : 'editable'} data-sw-native-profiles>
      {view.demo ? (
        <p
          className="flex items-start gap-2 rounded-md border border-line bg-surface-2/60 px-3 py-2.5 text-xs text-muted"
          role="note"
          data-sw-agents-demo-note
        >
          <Bot size={14} className="mt-px shrink-0" aria-hidden="true" />
          <span>
            This is a demo with sample agents on a pretend computer. The two scripted agents answer in this browser, and nothing is sent
            anywhere. Choosing the default, testing, removing and connecting them works here; Reset puts everything back.
          </span>
        </p>
      ) : null}
      {testing && !busy ? (
        <p
          className="flex items-center gap-2 rounded-md border border-line bg-surface-2/60 px-3 py-2.5 text-xs text-fg"
          role="status"
          data-sw-agents-testing={testing.id}
        >
          <Spinner size={12} />
          <span>
            Testing the connection to {testedLabel}. Connect, Test, Remove and Set default wait for it; a name or an icon can be changed
            meanwhile.
          </span>
        </p>
      ) : null}
      {overridden ? (
        <p className="flex items-start gap-1.5 text-xs text-fg" data-sw-agents-override>
          <AlertTriangle size={13} className="mt-px shrink-0 text-warn" aria-hidden="true" />
          <span>
            The agent command comes from {view.env.acp === 'flag' ? '--agent-acp' : 'SHAPEWALL_AGENT_ACP'}, which wins over these settings.
            Change it there, or restart <code className="font-mono">shapewall serve</code> without it.
          </span>
        </p>
      ) : null}

      {connectedCount > 0 ? (
        <div className="space-y-2" data-sw-agents-connected>
          <ul className="divide-y divide-line rounded-md border border-line" aria-label="Connected agents">
            {fixed ? (
              <li className="p-3" data-sw-agent-row="default" data-sw-agent-row-state="fixed">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                  <AgentMark label={fixed.label} state={view.effective.problem ? 'unavailable' : 'ready'} {...faceOf(fixed)} />
                  <div className="min-w-[10rem] flex-1">
                    <p className="flex flex-wrap items-center gap-1.5 text-sm font-medium text-fg">
                      {fixed.label}{' '}
                      <Badge tone="accent" data-sw-agent-default>
                        Default
                      </Badge>
                    </p>
                    <p className="text-xs text-muted">Started from {view.env.acp === 'flag' ? '--agent-acp' : 'SHAPEWALL_AGENT_ACP'}</p>
                  </div>
                  <ActionTip content="Change this agent's display name and icon." disabled={editOff}>
                    <Button
                      size={size}
                      disabled={editOff}
                      onClick={() => setEditing({ ...fixed, builtIn: view.effective.builtInLabel || fixed.label })}
                      aria-label={`Edit ${fixed.label}: name and icon`}
                      data-sw-agent-edit="default"
                    >
                      <Pencil size={13} aria-hidden="true" /> Name & icon
                    </Button>
                  </ActionTip>
                </div>
              </li>
            ) : null}
            {connected.map((row) => (
              <li key={row.id} className="space-y-2 p-3" data-sw-agent-row={row.id} data-sw-agent-row-state="connected">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                  <AgentMark label={row.label} state={row.profile.state} {...faceOf(row.profile)} logo={row.logo} />
                  <div className="min-w-[10rem] flex-1">
                    <p className="flex flex-wrap items-center gap-1.5 text-sm font-medium text-fg">
                      {row.label}
                      {row.profile?.default ? (
                        <Badge tone="accent" data-sw-agent-default>
                          Default
                        </Badge>
                      ) : null}
                    </p>
                    <p className={cn('text-xs', row.profile.state === 'login' ? 'text-fg' : 'text-muted')}>
                      {row.profile.state === 'testing' ? 'Connecting. Testing the connection...' : `Connected. ${stateLine(row.profile)}`}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {!row.profile?.default ? (
                      <ActionTip
                        content={blockedReason || 'Used for new chats and Fix with agent. Existing chats keep their current agent.'}
                        disabled={off}
                      >
                        <Button
                          size={size}
                          variant="secondary"
                          disabled={off}
                          title={waitReason}
                          onClick={() => makeDefault(row.id)}
                          data-sw-agents-default-option={row.id}
                        >
                          {busy === `default:${row.id}` ? <Spinner size={12} /> : null} Set default
                        </Button>
                      </ActionTip>
                    ) : null}
                    <ActionTip content={blockedReason || 'Runs a quick connection check without touching your files.'} disabled={off}>
                      <Button
                        size={size}
                        disabled={off}
                        title={waitReason}
                        onClick={() => test(row.id, row.profile.legacy)}
                        data-sw-agent-test={row.id}
                      >
                        {busy === row.id ? <Spinner /> : null} Test
                      </Button>
                    </ActionTip>
                    <ActionTip content="Change this agent's display name and icon." disabled={editOff}>
                      <Button
                        size={size}
                        disabled={editOff}
                        onClick={() =>
                          setEditing({ id: row.id, label: row.label, ...faceOf(row.profile), logo: row.logo, builtIn: row.builtIn })
                        }
                        aria-label={`Edit ${row.label}: name and icon`}
                        data-sw-agent-edit={row.id}
                      >
                        <Pencil size={13} aria-hidden="true" /> Name & icon
                      </Button>
                    </ActionTip>
                    <ActionTip
                      content={blockedReason || 'Disconnects from Shapewall. Does not uninstall the CLI from this computer.'}
                      disabled={off}
                    >
                      <Button
                        size={size}
                        variant="danger"
                        disabled={off}
                        title={waitReason}
                        onClick={() => remove(row.id)}
                        data-sw-agent-remove={row.id}
                      >
                        <Trash2 size={13} aria-hidden="true" /> Remove
                      </Button>
                    </ActionTip>
                  </div>
                </div>
                {row.profile.state === 'login' && row.profile.loginHint ? (
                  <p className="text-xs text-muted" data-sw-agent-sign-in={row.id}>
                    {signInHint(row.profile.loginHint)}, then test again.
                  </p>
                ) : null}
                <TestResult result={results[row.id]} />
              </li>
            ))}
            {view.endpoint ? renderEndpointRow() : null}
          </ul>
          {results.default ? <TestResult result={results.default} /> : null}
        </div>
      ) : (
        <p className="text-xs text-muted" data-sw-agents-empty>
          No agents connected yet. Connect a coding agent installed on this computer below, or set up a custom endpoint.
        </p>
      )}

      {available.length > 0 || !view.endpoint ? (
        connectedCount > 0 ? (
          <Collapsible open={addOpen} onOpenChange={setAddOpen} data-sw-agents-available>
            <CollapsibleTrigger className="-mx-2 w-auto" data-sw-agents-add-toggle>
              <Plus size={14} className="shrink-0 text-muted" aria-hidden="true" />
              <span>Add another agent</span>
              {readyCount > 0 ? (
                <Tooltip
                  content={`${readyCount} installed ${readyCount === 1 ? 'agent' : 'agents'} on this computer's PATH, ready to connect.`}
                >
                  <Badge tone="ok" className="ml-1 px-1.5 py-0 text-[11px]">
                    {readyCount} ready
                  </Badge>
                </Tooltip>
              ) : null}
            </CollapsibleTrigger>
            <CollapsibleContent>
              <div className="pt-2">{availableList}</div>
            </CollapsibleContent>
          </Collapsible>
        ) : (
          <div className="space-y-2" data-sw-agents-available>
            <div className="flex items-center gap-1.5">
              <p className="text-sm font-medium text-fg">Available on this machine</p>
              {readyCount > 0 ? (
                <Tooltip
                  content={`${readyCount} installed ${readyCount === 1 ? 'agent' : 'agents'} on this computer's PATH, ready to connect.`}
                >
                  <Badge tone="ok" className="px-1.5 py-0 text-[11px]">
                    {readyCount} ready
                  </Badge>
                </Tooltip>
              ) : null}
            </div>
            {availableList}
          </div>
        )
      ) : null}
      <ConfirmDialog
        items={confirm?.items || null}
        keyVar=""
        busy={Boolean(busy)}
        touch={touch}
        onCancel={() => setConfirm(null)}
        onConfirm={() => connect(confirm.agentId, confirm.hash)}
        confirmLabel="Allow and connect"
        blocked={Boolean(nameProblem(naming.name))}
      >
        <ConnectIdentity
          value={naming}
          onChange={setNaming}
          builtIn={confirming?.builtIn || confirming?.label || ''}
          logo={confirming?.logo}
          upload={view.iconUpload !== false}
          touch={touch}
          disabled={Boolean(busy)}
        />
      </ConfirmDialog>
      <AgentIdentityDialog
        agent={editing}
        // Its own Connect is still testing: Save waits for the test.
        waiting={Boolean(testing && editing && (testing.id === editing.id || (editing.id === 'default' && testing.id === 'default')))}
        upload={view.iconUpload !== false}
        touch={touch}
        onClose={() => setEditing(null)}
        onSaved={(next) => (next ? changed(next) : null)}
      />
      {endpointForm ? (
        <Dialog
          open={endpointOpen}
          onClose={() => {
            setEndpointOpen(false)
            changed()
          }}
          title="Custom endpoint or ACP command"
          size="md"
        >
          <div className="p-5" data-sw-agent-endpoint-dialog>
            {endpointOpen ? endpointForm({ onSaved: () => changed() }) : null}
          </div>
        </Dialog>
      ) : null}
    </div>
  )
}

// Without the owner's capability: the connected agents as
// they are, and one sentence on how to change them.
function ReadOnlyAgents({ locked, status }) {
  const { options } = pickerProfiles({ profileId: 'default', profiles: status?.profiles || [] })
  const list = options.length
    ? options
    : status?.configured
      ? [
          {
            id: 'default',
            label: status.label || 'Agent',
            state: status.state || 'ready',
            isDefault: true,
            configured: true,
            ...faceOf(status),
          },
        ]
      : []
  const note =
    locked === 'owner'
      ? 'To change agents, open the owner link that shapewall serve prints in your terminal (or run shapewall serve --open).'
      : locked
  return (
    <div className="space-y-3" data-sw-agents-card="readonly">
      <p className="flex items-start gap-2 rounded-md border border-line bg-surface-2/60 px-3 py-2.5 text-xs text-muted" role="note">
        <Lock size={14} className="mt-px shrink-0" aria-hidden="true" />
        <span>{note}</span>
      </p>
      {list.length ? (
        <ul className="divide-y divide-line rounded-md border border-line" aria-label="Connected agents">
          {list.map((option) => (
            <li key={option.id} className="flex items-center gap-3 p-3" data-sw-agent-row={option.id} data-sw-agent-row-state="connected">
              <AgentMark label={option.label} state={option.state} icon={option.icon} tint={option.tint} logo={option.logo} />
              <div className="min-w-0 flex-1">
                <p className="flex flex-wrap items-center gap-1.5 text-sm font-medium text-fg">
                  {option.label}
                  {option.isDefault ? <Badge tone="accent">Default</Badge> : null}
                </p>
                <p className="text-xs text-muted">{stateLine(option)}</p>
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-xs text-muted">No agent is connected.</p>
      )}
    </div>
  )
}
