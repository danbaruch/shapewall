// Agents on a team server.
//
// - /w/:ws/agents (AgentsOverview): every agent of the workspace in one
//   table: the project it serves, its state, when it was last seen, who may
//   send it work and who connected it, each with a link to manage it.
// - /w/:ws/agents/:pid (ProjectAgentsPage): one project's agents. Rename,
//   icon and tint (the editor the local Agents page uses), the default
//   agent, the audience, the approval rule, revoke, and how to connect one.
//
// An agent is a project API token that may take work (the claim scope),
// with a face and rules (src/hosted/agents.js). The server checks every
// change; these pages only hide what it would refuse. Admins and owners.

import { useEffect, useId, useState } from 'react'
import {
  ArrowLeft,
  ArrowUpRight,
  Bot,
  Check,
  ChevronRight,
  FolderKanban,
  Gauge,
  Globe,
  Laptop,
  MessageSquare,
  Pencil,
  Plug,
  Plus,
  ShieldCheck,
  Star,
  Terminal,
  UserRound,
  Users,
} from 'lucide-react'
import {
  Badge,
  Button,
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  Dialog,
  EmptyState,
  InfoTip,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Spinner,
  TapTip,
  Tooltip,
} from '../../components/ui'
import { cn } from '../../lib/utils'
import { DEMO } from '../../lib/demo.js'
import { AgentFace } from '../../chat/agentIcons'
import { IconPicker, NameField, nameProblem } from '../../settings/AgentIdentity'
import {
  Card,
  CardHeader,
  CheckToggle,
  ConfirmDialog,
  CopyField,
  Field,
  FormError,
  INFO_TIP_TARGET,
  LoadError,
  Loading,
  Notice,
  PageHeader,
  SAVE_DISABLED,
  Time,
} from '../components'
import {
  TIER_ALLOWS,
  TIER_DOCS_URL,
  TIER_IDS,
  TIER_NAME,
  TIER_PICKER_INFO,
  TIER_RANK,
  draftState,
  limitState,
  loosens,
} from '../lib/agent-limits'
import { api, serverOrigin, wsUrl } from '../lib/api'
import { ROLE_LABEL } from '../lib/format'
import { Link, navigateSoon, useLeaveGuard } from '../lib/router'
import { canChangeApprovalRoles, canChangeApprovalRule, isAudienceWidening } from '../../../../src/shared/permissions.js'
import { useAction, useLoad, useToast } from '../state'
import { CreateToken } from './tokens'
import { CapabilityCard } from '../components/CapabilityCard.jsx'
import { useWorkspace } from './workspace'

const DOCS_URL = 'https://shapewall.com/docs/hosted#agents-on-a-hosted-board'
const STATE_LABEL = { online: 'Online', busy: 'Working', offline: 'Offline', revoked: 'Revoked' }
const STATE_TONE = { online: 'ok', busy: 'accent', offline: 'neutral', revoked: 'neutral' }
const KIND_LABEL = {
  watcher: 'Watcher (shapewall watch)',
  claude: 'Claude Code',
  codex: 'Codex',
  goose: 'goose',
  antigravity: 'Antigravity',
  gemini: 'Gemini CLI',
  custom: 'Another program',
}
const AUDIENCE_CHOICES = [
  ['owner', 'Only the person who connected it', 'The default for a new agent.'],
  ['members', 'Named members', 'The person who connected it, and the people you choose.'],
  ['trusted', "Everyone this project's guardrails trust", 'The team case: whoever may send work to an agent here may use this one.'],
]
// The scopes an agent needs to take comments and answer them.
const AGENT_SCOPES = ['read', 'reply', 'status', 'claim']

// ---- Edits from the board: the mode, in words ---------------------------------
//
// `agent.approval` (src/hosted/agents.js consoleView): `mode` is what is in
// effect ('none': reads and answers, 'ask': each edit allowed by a person,
// 'auto': allowed without asking); `machine` is what the agent's own machine
// allows, the ceiling for everything set here; `rules` says, per kind,
// whether a request is asked or allowed.

const modeOf = (agent) => agent?.approval?.mode || 'none'
export const MODE_TITLE = {
  none: 'Reads and answers',
  ask: 'Edits on a branch, asking every time',
  auto: 'Edits on a branch, allowed without asking',
}
// What "without asking" covers: "edits", "the listed commands", or both.
const kindsWords = (kinds) => {
  const words = [kinds.includes('edits') ? 'edits' : null, kinds.includes('commands') ? 'the listed commands' : null].filter(Boolean)
  return words.join(' and ')
}
const autoKinds = (agent) => ['edits', 'commands'].filter((kind) => agent?.approval?.rules?.[kind] === 'auto')
// Who answers its requests on the board.
const answerers = (agent) =>
  agent?.approval?.machine?.approvals === 'owner'
    ? `Only ${agent.createdBy ? personName(agent.createdBy) : 'the person who connected it'} answers`
    : `${ROLE_LABEL[agent?.approval?.answerRole || 'admin']}s and up answer`
// The command that lets an agent's machine allow things without asking.
export const AUTO_COMMAND = 'shapewall agent connect --approvals owner --auto edits'
// Why "Allow without asking" cannot be chosen (null: it can).
function autoBlocked(agent) {
  if (!agent || agent.approval.autoAvailable) return null
  if (!agent.link?.connected)
    return 'This agent takes comments on its own and asks before each command. Nothing here can go without asking.'
  if (agent.approval.machine.approvals === 'none')
    return `${agent.name}'s machine takes no approvals from the board, so there is nothing to allow. This is switched on on the agent's machine, never from here.`
  return `${agent.name}'s machine did not say anything may go without asking. This is switched on on the agent's machine, never from here.`
}

// What the agent's machine allows, as facts: set there, shown here.
function MachineFacts({ agent }) {
  const machine = agent.approval.machine
  const rows = [
    [
      'Approvals from the board',
      machine.approvals === 'none'
        ? 'None. It reads and answers only.'
        : machine.approvals === 'owner'
          ? `Only ${agent.createdBy ? personName(agent.createdBy) : 'the person who connected it'} may answer.`
          : 'Admins of this project may answer.',
      'approvals',
      machine.approvals,
    ],
    [
      'Commands it may ask to run',
      machine.commands.length ? null : machine.approvals === 'none' ? 'None.' : 'None. It only asks to edit files.',
      'commands',
      String(machine.commands.length),
    ],
    [
      'May go without asking',
      machine.auto.length ? `${kindsWords(machine.auto).replace(/^./, (c) => c.toUpperCase())}, when the rule below says so.` : 'Nothing.',
      'auto',
      machine.auto.join(',') || 'none',
    ],
  ]
  return (
    <section className="rounded-lg border border-line bg-surface-2/50 p-3" data-sw-agent-machine={machine.approvals}>
      <h3 className="flex items-center gap-1.5 text-xs font-semibold text-fg">
        <Laptop size={13} aria-hidden="true" /> Set on the agent's machine
      </h3>
      <dl className="mt-2 space-y-2 text-xs">
        {rows.map(([label, text, hook, value]) => (
          <div key={hook} className="grid gap-x-3 gap-y-0.5 sm:grid-cols-[11rem_1fr]" data-sw-agent-machine-fact={hook} data-value={value}>
            <dt className="text-muted">{label}</dt>
            <dd className="min-w-0 text-fg">
              {text}
              {hook === 'commands' && machine.commands.length ? (
                <ul className="flex flex-wrap gap-1">
                  {machine.commands.map((command) => (
                    <li key={command} className="max-w-full">
                      <code className="block truncate rounded border border-line bg-surface px-1.5 py-0.5 font-mono text-[11px] max-lg:text-xs">
                        {command}
                      </code>
                    </li>
                  ))}
                </ul>
              ) : null}
            </dd>
          </div>
        ))}
      </dl>
      <p className="mt-2 text-xs text-muted">
        These are read from the machine each time it connects. Change them there with{' '}
        <code className="font-mono">shapewall agent connect</code>; nothing on this page can widen them.
      </p>
    </section>
  )
}

const SCOPE_WORDS = { project: 'project', 'agent-config': 'agent config' }
// The instruction files its sessions read, as its machine said at hello:
// names, sizes and short sha256 hashes. Their text never reaches the server.
function InstructionsLine({ list }) {
  if (!Array.isArray(list) || !list.length) return null
  return (
    <span data-sw-agent-instructions>
      {list.map((file, index) => (
        <span key={`${file.scope}:${file.path}`}>
          {index ? ', ' : ''}
          <span className="text-fg">{file.path}</span> ({SCOPE_WORDS[file.scope] || file.scope}, {file.bytes} bytes,{' '}
          <Tooltip content="First 12 characters of this instruction file's SHA-256 fingerprint; file contents stay on the agent's machine.">
            <code className="font-mono">{file.sha}</code>
          </Tooltip>
          )
        </span>
      ))}
    </span>
  )
}

const personName = (person) => person?.displayName || (person?.handle ? `@${person.handle}` : 'someone who left')
// "A", "A and B", "A, B and C".
const listWords = (names) => (names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0] || '')
const projectAgentsWords = (list) =>
  `${list.length === 1 ? 'an agent' : `${list.length} agents`}: ${listWords(list.map((item) => item.name))}`

// An agent that takes comments with a program of its own (shapewall watch --remote).
const WATCHER_NOTE =
  'It takes comments with a program of its own (shapewall watch --remote), so that program is its own boundary and Shapewall cannot say what it can do. An agent connected with shapewall agent connect shows its lines here.'
// Shown under the card's copyable commands only.
const AS_NOTE =
  'If you used --as when connecting, add it with the original connection name. Renaming the agent here does not change that name.'

const STATE_TIP = {
  online: 'The link is connected. This does not verify provider sign-in or edit access.',
  busy: 'Currently running a chat turn or fixing a comment.',
  offline: 'Not currently connected; queued comments wait until its machine reconnects.',
  revoked: 'Permanently disconnected; its token no longer works and cannot be restored.',
}

export function StateBadge({ agent }) {
  return (
    <TapTip content={STATE_TIP[agent.state] || null}>
      <Badge
        tone={STATE_TONE[agent.state] || 'neutral'}
        className="px-2 py-0.5 text-[11px] max-lg:text-xs"
        data-sw-agent-state={agent.state}
      >
        {agent.state === 'online' && agent.kind !== 'watcher' ? 'Link connected' : STATE_LABEL[agent.state] || agent.state}
      </Badge>
    </TapTip>
  )
}

// P-26: one way to say it everywhere: "Connected 2 hours ago", "Online now",
// "Last seen 5 minutes ago", "Never connected".
function LastSeen({ agent }) {
  if (agent.state === 'online' || agent.state === 'busy')
    return agent.link?.connectedAt ? <Time value={agent.link.connectedAt} prefix="Connected " /> : <span>Online now</span>
  return agent.lastSeenAt ? <Time value={agent.lastSeenAt} prefix="Last seen " /> : <span>Never connected</span>
}

function Face({ agent, size = 'lg' }) {
  return <AgentFace label={agent.name} icon={agent.icon} tint={agent.tint} logo={agent.logo} src={agent.iconUrl || null} size={size} />
}

// Interactive agents (`agent connect`) hold a live link and chat/fix; watchers (`shapewall watch`) only pick up queued comments.
const isInteractiveAgent = (agent) => Boolean(agent?.link?.chats || agent?.link?.connected)
// Its badge: "Chat & fix" when it may make edits from the board, "Chat" when it only reads and answers.
const agentRoleTag = (agent) => (isInteractiveAgent(agent) ? (modeOf(agent) === 'none' ? 'Chat' : 'Chat & fix') : 'Watcher')

// ---- The workspace overview ----

export function AgentsOverview() {
  const { workspaceId, data, isAdmin } = useWorkspace()
  const meUserId = data.me?.userId || null
  const load = useLoad(wsUrl(workspaceId, '/agents'))
  const agents = load.data?.agents || []
  const live = agents.filter((agent) => agent.state !== 'revoked')
  const served = new Set(live.map((agent) => agent.projectId))
  const without = data.projects.filter((project) => !served.has(project.id))
  return (
    <>
      <PageHeader
        title={isAdmin ? 'Agents' : 'My agents'}
        badge={
          <Badge tone="neutral">
            <FolderKanban size={11} aria-hidden="true" /> Across projects
          </Badge>
        }
        description={
          isAdmin
            ? 'Agents belong to individual projects. Open a project, or choose Manage below, to edit its agents and policy.'
            : 'Agents you connected from your own machine, grouped across your projects. Open a project to manage its agents; only you can widen who can use them.'
        }
      />
      <Card data-sw-agents-overview>
        {load.loading ? <Loading /> : null}
        {load.error ? (
          <div className="p-4">
            <LoadError error={load.error} onRetry={load.reload} />
          </div>
        ) : null}
        {load.data && !load.error ? (
          live.length ? (
            <div>
              <div
                aria-hidden="true"
                className="hidden gap-3 border-b border-line px-5 py-2 text-xs font-medium text-muted md:grid md:grid-cols-[minmax(0,2fr)_minmax(0,0.9fr)_minmax(0,1fr)_minmax(0,1.3fr)_minmax(0,0.9fr)_7rem]"
              >
                <span>Agent</span>
                <span>Project</span>
                <span>State</span>
                <span>Who can use it</span>
                <span>Owner</span>
                <span className="w-20 text-right" />
              </div>
              <ul className="divide-y divide-line" aria-label="Agents in this workspace">
                {live.map((agent) => {
                  const isOwn = Boolean(meUserId && agent.createdBy?.userId === meUserId)
                  return (
                    <li
                      key={agent.id}
                      className="grid gap-2 px-4 py-3 text-sm sm:px-5 md:grid-cols-[minmax(0,2fr)_minmax(0,0.9fr)_minmax(0,1fr)_minmax(0,1.3fr)_minmax(0,0.9fr)_7rem] md:items-center md:gap-3"
                      data-sw-overview-agent={agent.name}
                      data-sw-overview-project={agent.projectName}
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        <Face agent={agent} size="md" />
                        <div className="min-w-0">
                          <p className="flex min-w-0 items-center gap-1.5">
                            <span className="truncate font-medium text-fg">{agent.name}</span>
                            {agent.isDefault ? (
                              <Badge tone="neutral" className="shrink-0 px-1.5 py-0.5 text-[10.5px] max-lg:text-xs">
                                Default
                              </Badge>
                            ) : null}
                            <Badge
                              tone="neutral"
                              className="shrink-0 px-1.5 py-0.5 text-[10.5px] max-lg:text-xs"
                              data-sw-overview-type={isInteractiveAgent(agent) ? 'interactive' : 'watcher'}
                            >
                              {agentRoleTag(agent)}
                            </Badge>
                          </p>
                          <p className="truncate text-xs text-muted" data-sw-overview-kind={agent.kind}>
                            {KIND_LABEL[agent.kind] || agent.kind}
                            {agent.machine ? ` on ${agent.machine}` : ''}
                          </p>
                        </div>
                      </div>
                      <div className="min-w-0 truncate text-fg">
                        <span className="mr-1 text-xs text-muted md:hidden">Project:</span>
                        {agent.projectName}
                      </div>
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted md:block">
                        <StateBadge agent={agent} />
                        <p className="md:mt-0.5" {...(agent.link?.connectedAt ? { 'data-sw-overview-connected': true } : {})}>
                          <LastSeen agent={agent} />
                        </p>
                      </div>
                      <div className="min-w-0 text-xs text-muted" data-sw-overview-audience={agent.audience.kind}>
                        <span className="mr-1 md:hidden">Who can use it:</span>
                        <span className="text-fg">{audienceShort(agent.audience)}</span>
                      </div>
                      <div className="min-w-0 truncate text-xs text-muted" data-sw-overview-owner>
                        <span className="mr-1 md:hidden">Owner:</span>
                        <span className="font-medium text-fg">{personName(agent.createdBy)}</span>
                        {isOwn ? <span className="ml-1 text-muted">(you)</span> : null}
                      </div>
                      <div className="md:text-right">
                        <Button asChild size="touch" variant="secondary" className="lg:h-8">
                          <Link
                            to={`/w/${workspaceId}/projects/${agent.projectId}?tab=agents&agent=${agent.id}`}
                            aria-label={`Manage ${agent.name} in ${agent.projectName}`}
                            data-sw-overview-manage={agent.name}
                          >
                            Manage <ChevronRight size={14} aria-hidden="true" />
                          </Link>
                        </Button>
                      </div>
                    </li>
                  )
                })}
              </ul>
            </div>
          ) : (
            <EmptyState icon={Bot} title="No agents yet">
              {data.projects.length
                ? 'Open a project below to connect a machine that has its code.'
                : isAdmin
                  ? 'Create a project first, then connect a machine that has its code.'
                  : 'Wait for an admin to create a project, then connect a machine that has its code.'}
            </EmptyState>
          )
        ) : null}
      </Card>
      {load.data && without.length ? (
        <Card className="mt-5" data-sw-agents-without>
          <CardHeader
            icon={Plug}
            title="Projects without an agent"
            description="Comments sent to an agent in these projects wait until one is connected."
          />
          <ul className="divide-y divide-line">
            {without.map((project) => (
              <li key={project.id} className="flex flex-wrap items-center gap-3 px-4 py-2.5 text-sm sm:px-5">
                <span className="min-w-0 flex-1 truncate font-medium text-fg">{project.name}</span>
                <Link
                  to={`/w/${workspaceId}/projects/${project.id}?tab=agents`}
                  className="inline-flex h-11 items-center gap-1 text-sm font-medium text-accent underline-offset-2 hover:underline lg:h-auto"
                  data-sw-overview-connect={project.name}
                >
                  Connect an agent
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}
    </>
  )
}

// Who may use an agent, short enough for a list row: the usual case (the
// project's guardrails decide) in two words; a narrower one by its names.
// The agent's Manage page says it in full.
const audienceShort = (audience) => (audience.kind === 'trusted' ? 'Trusted members' : audience.text)

// ---- One project's agents (list view at /agents/:pid, focused Manage view at /agents/:pid/:aid) ----

export function ProjectAgentsPage({ projectId, agentId = null, embedded = false, onChanged = null }) {
  const { workspaceId, data, role, isAdmin } = useWorkspace()
  const meUserId = data.me?.userId || null
  const project = data.projects.find((item) => item.id === projectId)
  const url = wsUrl(workspaceId, `/projects/${projectId}/agents`)
  const load = useLoad(project ? url : null)
  const toast = useToast()
  const [editing, setEditing] = useState(null)
  const [audience, setAudience] = useState(null)
  const [approval, setApproval] = useState(null)
  const [revoking, setRevoking] = useState(null)
  const [connectOpen, setConnectOpen] = useState(false)
  const [tokenOpen, setTokenOpen] = useState(false)
  const makeDefault = useAction()
  const revoke = useAction()
  // An agent goes online or offline without anyone clicking here.
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') load.reload()
    }, 20000)
    return () => window.clearInterval(timer)
  }, [load.reload]) // eslint-disable-line react-hooks/exhaustive-deps

  if (!project) {
    return (
      <Card className="p-8 text-center">
        <h1 className="text-lg font-semibold text-fg">Project not found</h1>
        <Link
          to={`/w/${workspaceId}`}
          className="mt-3 inline-flex min-h-11 items-center text-sm font-medium text-accent underline-offset-2 hover:underline"
        >
          Back to projects
        </Link>
      </Card>
    )
  }
  const agents = load.data?.agents || []
  const live = agents.filter((agent) => agent.state !== 'revoked')
  const revoked = agents.filter((agent) => agent.state === 'revoked')
  const interactive = live.filter(isInteractiveAgent)
  const watchers = live.filter((agent) => !isInteractiveAgent(agent))
  const splitGroups = interactive.length > 0 && watchers.length > 0
  const selected = agentId ? live.find((agent) => agent.id === agentId) || null : null
  // P-10: saved at once; the toast says what changed.
  const setDefault = (agent, was = null) =>
    makeDefault.run(async () => {
      await api.put(wsUrl(workspaceId, `/projects/${projectId}/default-agent`), { agentId: agent ? agent.id : null })
      toast(
        agent
          ? `${agent.name} is now the default agent: new comments go to it`
          : `${was?.name || 'It'} is no longer the default agent: any agent takes new comments`,
      )
      await load.reload()
    })
  const base = (agent) => wsUrl(workspaceId, `/projects/${projectId}/agents/${agent.id}`)

  const renderSummaryRow = (agent) => {
    const isOwn = Boolean(meUserId && agent.createdBy?.userId === meUserId)
    return (
      <li key={agent.id} className="px-4 py-3.5 sm:px-5 lg:py-4" data-sw-agent-row={agent.name} data-sw-agent-id={agent.id}>
        {/* A desktop reads the row in columns: who the agent is, who owns
            and uses it and how it works, then Manage. Narrower, the details
            stack under the name. */}
        <div className="flex flex-wrap items-center gap-3 lg:grid lg:grid-cols-[auto_minmax(0,1.1fr)_minmax(0,1fr)_auto] lg:gap-x-6">
          <Face agent={agent} size="md" />
          <div className="min-w-0 flex-[1_1_14rem]">
            <p className="flex flex-wrap items-center gap-1.5">
              <span className="truncate text-sm font-semibold text-fg">{agent.name}</span>
              <StateBadge agent={agent} />
              {agent.isDefault ? (
                <Badge tone="accent" className="px-2 py-0.5 text-[11px] max-lg:text-xs" data-sw-agent-default>
                  <Star size={10} aria-hidden="true" /> Default
                </Badge>
              ) : null}
              {agent.link?.outdated ? (
                <Badge tone="warn" className="px-2 py-0.5 text-[11px] max-lg:text-xs" data-sw-agent-outdated>
                  Update CLI ({agent.link.version} → {agent.link.serverVersion})
                </Badge>
              ) : null}
              {!splitGroups ? (
                <Badge tone="neutral" className="px-1.5 py-0.5 text-[10.5px] max-lg:text-xs">
                  {agentRoleTag(agent)}
                </Badge>
              ) : null}
            </p>
            <p className="mt-1 text-xs text-muted">
              {KIND_LABEL[agent.kind] || agent.kind}
              {agent.machine ? ` on ${agent.machine}` : ''} · <LastSeen agent={agent} />
            </p>
          </div>
          <div className="min-w-0 basis-full space-y-1 pl-10 text-xs text-muted lg:basis-auto lg:pl-0" data-sw-agent-details>
            <p className="flex min-w-0 items-center gap-1" data-sw-agent-owner>
              <UserRound size={12} className="shrink-0" aria-hidden="true" />
              <span className="truncate">
                Owner <span className="font-medium text-fg">{personName(agent.createdBy)}</span>
                {isOwn ? ' (you)' : ''}
              </span>
            </p>
            <p>
              <span>
                <span className="text-fg">{audienceShort(agent.audience)}</span> ·{' '}
                {agent.link?.connected ? MODE_TITLE[modeOf(agent)] : 'Asks before each command'}
                {agent.counts.working || agent.counts.queued
                  ? ` · ${[
                      agent.counts.working ? `working on ${agent.counts.working}` : null,
                      agent.counts.queued ? `${agent.counts.queued} waiting` : null,
                    ]
                      .filter(Boolean)
                      .join(', ')}`
                  : ''}
              </span>
            </p>
          </div>
          {/* Narrower, Manage starts on the details' left edge (the name's),
              so the eye goes straight down the row. */}
          <div className="flex basis-full flex-wrap items-center gap-1.5 pl-10 lg:basis-auto lg:pl-0" data-sw-agent-actions>
            <Button asChild size="touch" variant="secondary" className="lg:h-8">
              <Link to={`/w/${workspaceId}/projects/${projectId}?tab=agents&agent=${agent.id}`} data-sw-agent-manage={agent.name}>
                Manage <ChevronRight size={14} aria-hidden="true" />
              </Link>
            </Button>
          </div>
        </div>
      </li>
    )
  }

  const policyHref = `/w/${workspaceId}/projects/${projectId}?tab=agents#agent-policy`
  const guardrailsLink = (text = "this project's guardrails") =>
    isAdmin ? (
      <Link to={policyHref} className="font-medium text-accent underline-offset-2 hover:underline" data-sw-agent-policy-link>
        {text}
      </Link>
    ) : (
      text
    )

  const renderDetail = (agent) => {
    const isOwn = Boolean(meUserId && agent.createdBy?.userId === meUserId)
    const canManageThis = isAdmin || isOwn
    const link = agent.link?.connected ? agent.link : null
    // P-19: labelled facts, not one run-on line.
    const facts = [
      ['Runs', `${KIND_LABEL[agent.kind] || agent.kind}${agent.machine ? ` on ${agent.machine}` : ''}`, 'runs'],
      [
        'Status',
        link?.connectedAt ? (
          <span data-sw-agent-link="open">
            Connected <Time value={link.connectedAt} />
          </span>
        ) : link ? (
          <span data-sw-agent-link="closed">
            Not connected now · <LastSeen agent={agent} />
          </span>
        ) : (
          <LastSeen agent={agent} />
        ),
        'status',
      ],
      [
        'Owner',
        <span key="owner" data-sw-agent-owner>
          <span className="font-medium text-fg">{personName(agent.createdBy)}</span>
          {isOwn ? ' (you)' : ''}
        </span>,
        'owner',
      ],
      link ? ['Can do', `${link.chats ? 'Chats on the board. ' : ''}${MODE_TITLE[modeOf(agent)]}.`, 'mode'] : null,
      link?.policy
        ? [
            'Responds to',
            link.policy.respond === 'thread'
              ? 'Every message in a private chat; in shared threads, an @mention or Send to agent, or every message where set that way'
              : 'Every message in a private chat; in shared threads, an @mention or Send to agent',
            'responds',
          ]
        : null,
      link?.policy?.audience === 'owner'
        ? ['Takes questions from', `Only ${personName(agent.createdBy)} (set on its machine)`, 'asks']
        : null,
      link?.instructions?.length
        ? ['Instructions', <InstructionsLine key="instructions" list={link.instructions} />, 'instructions']
        : null,
      link?.version
        ? [
            'Shapewall version',
            link.outdated && link.serverVersion
              ? `${link.version} (server is ${link.serverVersion}; run shapewall update on this machine)`
              : link.version,
            'version',
          ]
        : null,
      agent.counts.working || agent.counts.queued
        ? [
            'Work',
            <span key="counts" data-sw-agent-counts>
              {[
                agent.counts.working ? `working on ${agent.counts.working}` : null,
                agent.counts.queued ? `${agent.counts.queued} waiting for it` : null,
              ]
                .filter(Boolean)
                .join(', ')}
            </span>,
            'work',
          ]
        : null,
    ].filter(Boolean)
    return (
      <Card data-sw-project-agents data-sw-agent-detail={agent.id}>
        <div className="space-y-4 px-4 py-4 sm:px-5" data-sw-agent-row={agent.name} data-sw-agent-id={agent.id}>
          {/* Phones: face and name on top, then the facts and the buttons at full width on one
              left edge. Wider: the facts sit under the name and the buttons at the right. */}
          <div className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 gap-y-3 sm:grid-cols-[auto_minmax(0,1fr)_auto] sm:items-start sm:gap-y-2">
            <Face agent={agent} />
            <div className="min-w-0 sm:self-center">
              <p className="flex flex-wrap items-center gap-2">
                <span className="truncate text-base font-semibold text-fg">{agent.name}</span>
                <StateBadge agent={agent} />
                <Badge tone="neutral" className="px-2 py-0.5 text-[11px] max-lg:text-xs">
                  {isInteractiveAgent(agent)
                    ? modeOf(agent) === 'none'
                      ? 'Interactive agent (chat only)'
                      : 'Interactive agent (chat & fix)'
                    : 'Background watcher'}
                </Badge>
                {agent.isDefault ? (
                  <Badge tone="accent" className="px-2 py-0.5 text-[11px] max-lg:text-xs" data-sw-agent-default>
                    <Star size={10} aria-hidden="true" /> Default
                  </Badge>
                ) : null}
                {agent.link?.outdated ? (
                  <Badge tone="warn" className="px-2 py-0.5 text-[11px] max-lg:text-xs" data-sw-agent-outdated>
                    Update CLI ({agent.link.version} → {agent.link.serverVersion})
                  </Badge>
                ) : null}
              </p>
            </div>
            <dl
              className="col-span-2 grid grid-cols-[7rem_minmax(0,1fr)] gap-x-3 gap-y-1.5 text-xs sm:col-span-2 sm:col-start-2 sm:grid-cols-[9rem_minmax(0,1fr)] sm:gap-x-4 sm:gap-y-1 xl:grid-cols-2 xl:gap-x-8 xl:gap-y-3 xl:border-t xl:border-line xl:pt-4"
              data-sw-agent-facts
            >
              {facts.map(([label, value, hook]) => (
                <div key={hook} className="contents xl:flex xl:min-w-0 xl:flex-col xl:gap-1 xl:text-sm" data-sw-agent-fact={hook}>
                  <dt className="text-muted xl:text-xs xl:font-medium">{label}</dt>
                  <dd className="min-w-0 text-fg wrap-anywhere">{value}</dd>
                </div>
              ))}
            </dl>
            {canManageThis ? (
              <div className="col-span-2 flex flex-wrap gap-1.5 sm:col-span-1 sm:col-start-3 sm:row-start-1 sm:gap-4">
                <Button size="touch" className="lg:h-8" onClick={() => setEditing(agent)} data-sw-agent-edit={agent.name}>
                  <Pencil size={13} aria-hidden="true" /> Edit
                </Button>
                <Tooltip content="Immediately disconnects this agent and invalidates its token; queued work returns to any available agent.">
                  <Button
                    size="touch"
                    variant="danger"
                    className="max-lg:border max-lg:border-line lg:h-8"
                    onClick={() => {
                      revoke.setError(null)
                      setRevoking(agent)
                    }}
                    data-sw-agent-revoke={agent.name}
                  >
                    Revoke
                  </Button>
                </Tooltip>
              </div>
            ) : null}
          </div>
          {isAdmin ? (
            // P-10: an action that applies at once, set apart from the forms that wait for Save.
            <div
              className="flex flex-wrap items-center gap-x-3 gap-y-2.5 rounded-lg border border-line px-3 py-2.5 text-xs"
              data-sw-agent-default-row={agent.isDefault ? 'yes' : 'no'}
            >
              <Star size={13} aria-hidden="true" className={cn('shrink-0', agent.isDefault ? 'text-accent' : 'text-muted')} />
              <span className="min-w-0 flex-[1_1_0] text-muted">
                <span className="font-medium text-fg">
                  {agent.isDefault ? 'The default agent of this project.' : 'Not the default agent.'}
                </span>{' '}
                The default gets new comments and Send to agent requests. This changes at once.
              </span>
              <div className="sw-head-actions flex">
                {agent.isDefault ? (
                  <Button
                    size="touch"
                    className="lg:h-8"
                    disabled={makeDefault.busy}
                    onClick={() => setDefault(null, agent)}
                    data-sw-agent-undefault={agent.name}
                  >
                    Stop being the default
                  </Button>
                ) : (
                  <Button
                    size="touch"
                    className="lg:h-8"
                    disabled={makeDefault.busy}
                    onClick={() => setDefault(agent)}
                    data-sw-agent-make-default={agent.name}
                  >
                    <Star size={13} aria-hidden="true" /> Make default
                  </Button>
                )}
              </div>
            </div>
          ) : null}
          <div
            className="grid divide-y divide-line rounded-lg border border-line bg-surface-2/50 text-xs sm:grid-cols-2 sm:divide-x sm:divide-y-0"
            data-sw-agent-access
          >
            <div className="flex items-start gap-3 p-3" data-sw-agent-audience={agent.audience.kind}>
              <dl className="min-w-0 flex-1">
                <dt className="flex items-center gap-1.5 font-medium text-fg">
                  <Users size={13} aria-hidden="true" /> Who can use this agent
                  <InfoTip
                    label="About who can use this agent"
                    className={INFO_TIP_TARGET}
                    content="Who may send this agent prompts or comments. It can only narrow who this project's guardrails let send work, and only the person who connected it can widen it."
                  />
                </dt>
                <dd className="mt-1 text-muted">
                  <span className="text-fg">{agent.audience.text}.</span>{' '}
                  {agent.audience.inherited ? (
                    <>
                      This agent was connected on an older version of Shapewall, when {guardrailsLink("the project's guardrails")} alone
                      decided who could use it. It keeps that setting so nothing changed when you updated. New agents start with only the
                      person who connected them.
                    </>
                  ) : agent.audience.kind === 'trusted' ? (
                    isAdmin ? (
                      <>Set in {guardrailsLink()}.</>
                    ) : null
                  ) : (
                    <>They must also be allowed by {guardrailsLink()}.</>
                  )}
                </dd>
              </dl>
              {canManageThis ? (
                <div className="shrink-0">
                  <Button size="touch" className="lg:h-8" onClick={() => setAudience(agent)} data-sw-agent-audience-edit={agent.name}>
                    Change
                  </Button>
                </div>
              ) : null}
            </div>
            <div className="flex items-start gap-3 p-3" data-sw-agent-approval={agent.approval.effectiveRule}>
              <dl className="min-w-0 flex-1">
                <dt className="flex items-center gap-1.5 font-medium text-fg">
                  <ShieldCheck size={13} aria-hidden="true" /> Approvals
                  <InfoTip
                    label="About agent approvals"
                    className={INFO_TIP_TARGET}
                    content="Whether file edits and commands wait for a person to approve them on the board before they run."
                  />
                </dt>
                <dd className="mt-1 text-muted" data-sw-agent-mode={agent.link?.connected ? modeOf(agent) : 'watch'}>
                  {!agent.link?.connected ? (
                    <>
                      <span className="text-fg">Ask every time.</span> It asks before each command it runs for a comment.{' '}
                      {ROLE_LABEL[agent.approval.answerRole]}s and up answer; {ROLE_LABEL[agent.approval.changeRole].toLowerCase()}s and up
                      change this rule.
                    </>
                  ) : modeOf(agent) === 'none' ? (
                    <>
                      <span className="text-fg">{MODE_TITLE.none}.</span> Nothing to approve: its machine takes no edits or commands from
                      the board. That is switched on on the machine itself.
                    </>
                  ) : modeOf(agent) === 'auto' ? (
                    <>
                      <span className="text-fg">{MODE_TITLE.auto}.</span> Applies to {kindsWords(autoKinds(agent))}. Anything else waits for
                      an answer on the board.
                    </>
                  ) : (
                    <>
                      <span className="text-fg">{MODE_TITLE.ask}.</span> {answerers(agent)}.
                    </>
                  )}
                </dd>
              </dl>
              {canManageThis ? (
                <div className="shrink-0">
                  <Button size="touch" className="lg:h-8" onClick={() => setApproval(agent)} data-sw-agent-approval-edit={agent.name}>
                    Change
                  </Button>
                </div>
              ) : null}
            </div>
          </div>
          <AgentSettingsPanel
            stale={Boolean(load.error)}
            key={`${agent.id}:${JSON.stringify(agent.settings || {})}:${JSON.stringify(agent.overrides || {})}`}
            agent={agent}
            canEdit={canManageThis}
            isConnector={isOwn}
            url={`${base(agent)}/settings`}
            onSaved={async () => {
              toast('Agent settings saved')
              await load.reload()
              onChanged?.()
            }}
          />
          <CapabilityCard
            id="capabilities"
            card={agent.link?.connected ? agent.link.card || null : null}
            empty={agent.link?.connected ? null : WATCHER_NOTE}
            fixNote={agent.link?.connected && agent.link.card ? AS_NOTE : null}
            settingsLink={
              isAdmin &&
              (agent.projectCaps?.shell === false ||
                agent.projectCaps?.browser === false ||
                (agent.projectCaps?.maxTier && agent.projectCaps.maxTier !== 'solo')) ? (
                <Link to={policyHref} className="font-medium text-accent underline-offset-2 hover:underline" data-sw-cap-settings>
                  Change project guardrails
                </Link>
              ) : null
            }
            testId={agent.name}
          />
          <FormError error={makeDefault.error} />
        </div>
      </Card>
    )
  }

  // P-22: one address for a project's agents (the older /w/:ws/agents/:pid redirects there).
  const backToList = `/w/${workspaceId}/projects/${projectId}?tab=agents`
  return (
    <>
      {!embedded || agentId ? (
        <div className={cn('flex flex-wrap items-center gap-3', embedded ? '-mt-2 -mb-3' : 'mb-3')} data-sw-agents-back-row>
          <Link
            to={agentId ? backToList : `/w/${workspaceId}/agents`}
            className="inline-flex h-11 items-center gap-1.5 rounded-md text-sm text-muted outline-none hover:text-fg focus-visible:outline-2 focus-visible:outline-accent lg:h-8"
            data-sw-agents-back
          >
            <ArrowLeft size={15} aria-hidden="true" />{' '}
            {agentId ? (isAdmin ? `Agents of ${project.name}` : `My agents in ${project.name}`) : isAdmin ? 'All agents' : 'My agents'}
          </Link>
          {agentId && !embedded ? (
            <Link
              to={`/w/${workspaceId}/agents`}
              className="inline-flex h-11 items-center rounded-md text-xs text-muted underline-offset-2 outline-none hover:text-fg hover:underline lg:h-8"
            >
              {isAdmin ? 'All workspace agents' : 'All my agents'}
            </Link>
          ) : null}
        </div>
      ) : null}
      {agentId ? (
        <>
          {!embedded ? (
            <PageHeader
              title={selected ? `Manage ${selected.name}` : `Manage agent`}
              description={`Settings, access, approvals and capabilities for this agent in ${project.name}.`}
              actions={
                isAdmin ? (
                  <Button asChild size="touch" className="lg:h-9">
                    <Link to={`/w/${workspaceId}/projects/${projectId}`}>Project page</Link>
                  </Button>
                ) : null
              }
            />
          ) : null}
          {load.loading && !load.data ? <Loading /> : null}
          {load.error ? (
            <Card className="p-4">
              <LoadError error={load.error} onRetry={load.reload} />
            </Card>
          ) : null}
          {load.data && (!load.error || ![401, 403, 404].includes(load.error.status)) ? (
            selected ? (
              renderDetail(selected)
            ) : (
              <Card className="p-8 text-center">
                <h2 className="text-base font-semibold text-fg">Agent not found</h2>
                <p className="mt-1 text-sm text-muted">It may have been revoked or belongs to another project.</p>
                <Link
                  to={backToList}
                  className="mt-3 inline-flex min-h-11 items-center text-sm font-medium text-accent underline-offset-2 hover:underline"
                >
                  Back to {isAdmin ? `agents of ${project.name}` : `my agents in ${project.name}`}
                </Link>
              </Card>
            )
          ) : null}
        </>
      ) : (
        <>
          {!embedded ? (
            <PageHeader
              title={isAdmin ? `Agents of ${project.name}` : `My agents in ${project.name}`}
              description={
                isAdmin
                  ? 'Choose an agent to manage its identity, access, approvals and capabilities. Each runs where the code is; this server never runs an agent.'
                  : 'Agents you connected to this project from your own machine. Only you can widen who may use them.'
              }
              actions={
                isAdmin ? (
                  <Button asChild size="touch" className="lg:h-9">
                    <Link to={`/w/${workspaceId}/projects/${projectId}`}>Project page</Link>
                  </Button>
                ) : null
              }
            />
          ) : null}
          <div className="grid gap-5">
            <Card data-sw-project-agents>
              <CardHeader
                icon={Bot}
                title={isAdmin ? 'Connected agents' : 'Your connected agents'}
                description={
                  isAdmin
                    ? "The default agent is the one Send to agent names, and where a trusted member's new comment goes. Choose Manage on an agent to configure it."
                    : 'Agents you connected to this project. Choose Manage on an agent to configure it.'
                }
                actions={
                  live.length ? (
                    <Button
                      size="touch"
                      variant="default"
                      className="lg:h-9"
                      onClick={() => setConnectOpen(true)}
                      data-sw-open-connect-agent
                    >
                      <Plus size={16} aria-hidden="true" /> Connect agent
                    </Button>
                  ) : null
                }
              />
              {load.loading ? <Loading /> : null}
              {load.error ? (
                <div className="p-4">
                  <LoadError error={load.error} onRetry={load.reload} />
                </div>
              ) : null}
              {load.data && !load.error ? (
                live.length ? (
                  splitGroups ? (
                    <div className="divide-y divide-line">
                      <section data-sw-agents-group="interactive">
                        <div className="flex items-center gap-1.5 bg-surface-2/40 px-4 py-2.5 text-xs text-muted sm:px-5">
                          <MessageSquare size={12} aria-hidden="true" /> <span className="font-semibold text-fg">Interactive agents</span> ·
                          board chat and comment fixes
                        </div>
                        <ul className="divide-y divide-line">{interactive.map(renderSummaryRow)}</ul>
                      </section>
                      <section data-sw-agents-group="watchers">
                        <div className="flex items-center gap-1.5 bg-surface-2/40 px-4 py-2.5 text-xs text-muted sm:px-5">
                          <Bot size={12} aria-hidden="true" /> <span className="font-semibold text-fg">Background watchers</span> · queued
                          comments, no chat
                        </div>
                        <ul className="divide-y divide-line">{watchers.map(renderSummaryRow)}</ul>
                      </section>
                    </div>
                  ) : (
                    <ul className="divide-y divide-line">{live.map(renderSummaryRow)}</ul>
                  )
                ) : isAdmin || !load.data.projectAgents?.length ? (
                  <EmptyState icon={Bot} title="No agent is connected to this project">
                    Comments sent to an agent wait here until one is. Connect one below.
                  </EmptyState>
                ) : (
                  <EmptyState icon={Bot} title="You haven't connected an agent here" data-sw-agents-member-empty>
                    This project already has {projectAgentsWords(load.data.projectAgents)}
                    {load.data.projectAgents.some((item) => item.isDefault)
                      ? `; new comments go to ${load.data.projectAgents.find((item) => item.isDefault).name}, its default agent`
                      : ''}
                    . You can send them work from the board. Connect your own below only if you want one that runs on your machine.
                  </EmptyState>
                )
              ) : null}
              {load.data?.claimTokens ? (
                <div className="px-4 pb-3 sm:px-5">
                  <Notice tone="info" title="Older tokens with agent access" data-sw-agents-claim-tokens={load.data.claimTokens}>
                    {load.data.claimTokenList?.length ? (
                      <>
                        {listWords(load.data.claimTokenList.map((token) => token.name))}{' '}
                        {load.data.claimTokenList.length === 1 ? 'may' : 'may each'} take comments but{' '}
                        {load.data.claimTokenList.length === 1 ? 'is' : 'are'} not listed here
                      </>
                    ) : (
                      <>
                        {load.data.claimTokens === 1 ? 'One token' : `${load.data.claimTokens} tokens`} of this project may take comments
                        but {load.data.claimTokens === 1 ? 'is' : 'are'} not listed here
                      </>
                    )}
                    : an older Shapewall made {load.data.claimTokens === 1 ? 'it' : 'them'}, or nothing was heard from{' '}
                    {load.data.claimTokens === 1 ? 'it' : 'them'} in 90 days. Nothing was deleted.{' '}
                    <Link
                      to={`/w/${workspaceId}/projects/${projectId}?tab=tokens`}
                      className="font-medium text-accent underline-offset-2 hover:underline"
                    >
                      See API tokens
                    </Link>
                  </Notice>
                </div>
              ) : null}
              <div className="px-4 pb-3 sm:px-5">
                <FormError error={makeDefault.error} />
              </div>
            </Card>

            {!live.length ? <ConnectCard project={project} isAdmin={isAdmin} onNewToken={() => setTokenOpen(true)} /> : null}

            {revoked.length ? (
              <Card data-sw-agents-revoked>
                <CardHeader icon={Bot} title="Revoked" description="These no longer work. Their replies on threads keep their names." />
                <ul className="divide-y divide-line">
                  {revoked.map((agent) => (
                    <li key={agent.id} className="flex flex-wrap items-center gap-3 px-4 py-2.5 text-sm text-muted sm:px-5">
                      <Face agent={agent} size="md" />
                      <span className="min-w-0 flex-1 truncate">{agent.name}</span>
                      <span className="text-xs">
                        <LastSeen agent={agent} />
                      </span>
                    </li>
                  ))}
                </ul>
              </Card>
            ) : null}
          </div>
        </>
      )}

      <EditAgentDialog
        agent={editing}
        kinds={load.data?.options?.kinds || Object.keys(KIND_LABEL)}
        url={editing ? base(editing) : null}
        onClose={() => setEditing(null)}
        onSaved={async () => {
          toast('Agent saved')
          await load.reload()
        }}
      />
      <AudienceDialog
        agent={audience}
        members={load.data?.members || []}
        meUserId={meUserId}
        policyHref={isAdmin ? `/w/${workspaceId}/projects/${projectId}#agent-policy` : null}
        url={audience ? `${base(audience)}/audience` : null}
        onClose={() => setAudience(null)}
        onSaved={async () => {
          toast('Audience saved')
          await load.reload()
        }}
      />
      <ApprovalDialog
        agent={approval}
        role={role}
        meUserId={meUserId}
        url={approval ? `${base(approval)}/approval` : null}
        onClose={() => setApproval(null)}
        onSaved={async () => {
          toast('Approval settings saved')
          await load.reload()
        }}
      />
      <ConfirmDialog
        open={Boolean(revoking)}
        onClose={() => setRevoking(null)}
        title={`Revoke ${revoking?.name}?`}
        confirmLabel="Revoke agent"
        tone="danger"
        busy={revoke.busy}
        error={revoke.error}
        onConfirm={() =>
          revoke.run(async () => {
            const wasDetail = Boolean(agentId)
            await api.delete(base(revoking))
            setRevoking(null)
            toast('Agent revoked')
            await load.reload()
            onChanged?.()
            if (wasDetail) navigateSoon(backToList)
          })
        }
      >
        <p>
          Its token stops working at once, so the machine that uses it stops picking up comments. What it was working on and what waited for
          it go to any agent. This cannot be undone: connect it again with a new token.
        </p>
      </ConfirmDialog>
      <ConnectAgentDialog
        open={connectOpen}
        onClose={() => setConnectOpen(false)}
        project={project}
        isAdmin={isAdmin}
        onNewToken={() => {
          setConnectOpen(false)
          setTokenOpen(true)
        }}
      />
      <CreateToken
        open={tokenOpen}
        onClose={() => setTokenOpen(false)}
        projects={data.projects}
        projectId={projectId}
        defaultScopes={AGENT_SCOPES}
        onCreated={() => {
          load.reload()
          onChanged?.()
        }}
      />
    </>
  )
}

function ConnectAgentBody({ isAdmin = true, inDialog = false }) {
  const origin = serverOrigin()
  const step = 'flex gap-3'
  const number =
    'mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-surface-2 text-[11px] max-lg:text-xs font-semibold text-fg'
  return (
    <>
      <div className={cn('space-y-2 px-4 py-4 text-sm text-muted sm:px-5', isAdmin && 'border-b border-line')} data-sw-connect-agent-chat>
        <p className="font-medium text-fg">Chat with your coding agent on the board</p>
        <p>
          Direct board chat supports Claude Code with its ACP adapter. For Codex, Antigravity or goose on a local board, open a pin and
          choose Fix with a local agent. For Claude Code, run this in the project folder and approve the code on{' '}
          <Link to="/device" className="font-medium text-accent underline-offset-2 hover:underline">
            the approval page
          </Link>
          , where you name the agent and choose who may use it.
        </p>
        <CopyField value={`shapewall agent connect --remote ${origin}`} testId="connect-agent" command />
        <p className="text-xs">
          Members then chat with it from the board's Agents panel. By default it reads and answers; its machine can allow fixes on a branch,
          each approved on the board. Leave it running (or run it as a service); Ctrl+C disconnects it.
        </p>
      </div>
      {isAdmin ? (
        <>
          <p className="px-4 pt-4 text-sm font-medium text-fg sm:px-5">An agent that fixes comments</p>
          <ol className="space-y-4 px-4 py-4 text-sm text-muted sm:px-5">
            <li className={step}>
              <span className={number}>1</span>
              <div className="min-w-0 flex-1 space-y-1.5">
                <p className="text-fg">Sign the machine in, in the project's folder.</p>
                <CopyField value={`shapewall login --remote ${origin}`} testId="connect-login" command />
                <p className="text-xs">
                  Approve the code it shows, choose this project and tick <strong className="font-medium text-fg">Take agent work</strong>.
                  Or make a token here with New agent token and set it as SHAPEWALL_TOKEN on that machine.
                </p>
              </div>
            </li>
            <li className={step}>
              <span className={number}>2</span>
              <div className="min-w-0 flex-1 space-y-1.5">
                <p className="text-fg">Start watching, with the command that runs your coding agent.</p>
                <CopyField value={`shapewall watch --remote ${origin} --exec "<your agent command>"`} testId="connect-watch" command />
                <p className="text-xs">It runs your command once for each comment sent to it. Leave it running; Ctrl+C stops it.</p>
              </div>
            </li>
            <li className={step}>
              <span className={number}>3</span>
              <div className="min-w-0 flex-1 space-y-1.5">
                <p className="text-fg">{inDialog ? 'It appears in Connected agents as online.' : 'It appears above as online.'}</p>
                <p className="text-xs">
                  Give it a name and an icon, and choose who may send it work: a new agent only takes comments from the person who connected
                  it.
                </p>
              </div>
            </li>
          </ol>
        </>
      ) : null}
      <p className="border-t border-line px-4 py-3 text-xs text-muted sm:px-5">
        <a
          href={DOCS_URL}
          target="_blank"
          rel="noreferrer"
          className="inline-flex min-h-11 items-center gap-1 font-medium text-accent underline-offset-2 hover:underline"
          data-sw-connect-agent-docs
        >
          Agents on a hosted board <ArrowUpRight size={12} aria-hidden="true" />
        </a>{' '}
        has recipes for Claude Code, Codex and goose, and how to run it as a service.
      </p>
    </>
  )
}

// Inline empty-state card (shown when a project has no agents connected yet).
function ConnectCard({ project, isAdmin = true, onNewToken }) {
  return (
    <Card data-sw-connect-agent>
      <CardHeader
        icon={Plug}
        title="Connect an agent"
        description={`On a machine that has the code of ${project.name}. The agent runs there; this server only passes messages.`}
        actions={
          isAdmin ? (
            <Button size="touch" variant="secondary" className="lg:h-9" onClick={onNewToken} data-sw-connect-agent-token>
              <Plus size={16} aria-hidden="true" /> New agent token
            </Button>
          ) : null
        }
      />
      <ConnectAgentBody isAdmin={isAdmin} />
    </Card>
  )
}

// Modal dialog opened from "+ Connect agent" when the project already has agents.
function ConnectAgentDialog({ open, onClose, project, isAdmin = true, onNewToken }) {
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={`Connect an agent to ${project.name}`}
      description="Run on a machine that has this project's code. The agent runs there; this server only passes messages."
      wrapDescription
      className="sm:max-w-2xl"
      footer={
        <>
          {isAdmin ? (
            <Button size="touch" variant="secondary" className="lg:h-9" onClick={onNewToken} data-sw-connect-agent-token>
              <Plus size={16} aria-hidden="true" /> New agent token
            </Button>
          ) : null}
          <Button size="touch" variant="default" className="lg:h-9" onClick={onClose}>
            Done
          </Button>
        </>
      }
    >
      <div data-sw-connect-agent>
        <ConnectAgentBody isAdmin={isAdmin} inDialog />
      </div>
    </Dialog>
  )
}

// ---- Dialogs ----

// Name, icon, tint and what runs behind it. Uses the local Agents page's
// IconPicker (settings/AgentIdentity.jsx); custom picture upload is enabled
// on real hosted servers and disabled on the static public demo.
function EditAgentDialog({ agent, kinds, url, onClose, onSaved }) {
  const id = useId()
  const [value, setValue] = useState({ name: '', icon: null, tint: null, png: null })
  const [kind, setKind] = useState('watcher')
  const save = useAction()
  useEffect(() => {
    if (!agent) return
    setValue({ name: agent.name, icon: agent.icon || null, tint: agent.tint || null, png: null })
    setKind(agent.kind)
    save.setError(null)
  }, [agent]) // eslint-disable-line react-hooks/exhaustive-deps
  const name = value.name.trim()
  const problem = nameProblem(value.name) || (agent && !name ? 'Give it a name.' : null)
  // The product mark the chosen kind shows by default.
  const logo = { claude: 'claude', codex: 'openai', goose: 'goose', gemini: 'gemini' }[kind] || null
  const hasUpload = Boolean(value.png)
  const change = agent
    ? {
        ...(name !== agent.name ? { name } : {}),
        ...(!hasUpload && value.icon !== (agent.icon || null) ? { icon: value.icon } : {}),
        ...(!hasUpload && value.tint !== (agent.tint || null) ? { tint: value.tint } : {}),
        ...(kind !== agent.kind ? { kind } : {}),
      }
    : {}
  const changed = hasUpload || Object.keys(change).length > 0
  const submit = () =>
    save.run(async () => {
      if (Object.keys(change).length > 0) await api.patch(url, change)
      if (value.png) await api.put(`${url}/icon`, { png: value.png })
      await onSaved()
      onClose()
    })
  return (
    <Dialog
      open={Boolean(agent)}
      onClose={() => (save.busy ? null : onClose())}
      title="Edit agent"
      description="How it is shown on boards. Its replies are signed with this name from now on; what it already wrote keeps the old one."
      wrapDescription
      size="md"
      footer={
        <>
          <Button size="touch" className="lg:h-9" onClick={onClose} disabled={save.busy}>
            Cancel
          </Button>
          <Button
            size="touch"
            variant="default"
            className={cn('lg:h-9', SAVE_DISABLED)}
            onClick={submit}
            disabled={save.busy || !changed || Boolean(problem)}
            data-sw-agent-edit-save
          >
            {save.busy ? <Spinner /> : null} Save
          </Button>
        </>
      }
    >
      <form
        onSubmit={(event) => {
          event.preventDefault()
          if (!save.busy && changed && !problem) submit()
        }}
        className="space-y-4 p-5"
        data-sw-agent-edit-dialog
      >
        <NameField
          id={`${id}-name`}
          value={value}
          onChange={setValue}
          touch
          problem={problem}
          disabled={save.busy}
          hint="Shown on boards, in Send to agent and on its replies."
        />
        <Field label="What runs behind it" hint="Only changes the default icon: a known program shows its mark.">
          {(field) => (
            <Select value={kind} onValueChange={setKind} disabled={save.busy}>
              <SelectTrigger {...field} size="touch" className="w-full lg:h-9" data-sw-agent-kind>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {kinds.map((item) => (
                  <SelectItem key={item} value={item} data-sw-agent-kind-option={item}>
                    {KIND_LABEL[item] || item}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        </Field>
        <IconPicker
          value={value}
          onChange={setValue}
          label={name || agent?.name || 'Agent'}
          logo={logo}
          upload={!DEMO}
          existingSrc={agent?.iconUrl || null}
          disabled={save.busy}
        />
        <FormError error={save.error} />
      </form>
    </Dialog>
  )
}

// Who may send the agent work. Saving asks for a passkey check.
function AudienceDialog({ agent, members, meUserId = null, policyHref = null, url, onClose, onSaved }) {
  const [kind, setKind] = useState('owner')
  const [users, setUsers] = useState([])
  const save = useAction()
  useEffect(() => {
    if (!agent) return
    setKind(agent.audience.kind)
    setUsers(agent.audience.users.map((user) => user.userId))
    save.setError(null)
  }, [agent]) // eslint-disable-line react-hooks/exhaustive-deps
  const owner = agent?.createdBy?.userId || null
  const isConnector = Boolean(meUserId && owner && meUserId === owner)
  const before = agent
    ? { audience: agent.audience.kind, users: agent.audience.users.map((u) => u.userId) }
    : { audience: 'owner', users: [] }
  const currentUsers = new Set(before.users)
  const wideningBlocked = !isConnector && isAudienceWidening(before, { audience: kind, users: kind === 'members' ? users : [] })
  const others = members.filter((member) => member.userId !== owner)
  const toggle = (userId) => {
    if (!isConnector && !users.includes(userId) && before.audience !== 'trusted' && !currentUsers.has(userId)) return
    setUsers((list) => (list.includes(userId) ? list.filter((item) => item !== userId) : [...list, userId]))
  }
  const submit = () =>
    save.run(async () => {
      await api.put(url, { audience: kind, users: kind === 'members' ? users : [] })
      await onSaved()
      onClose()
    })
  return (
    <Dialog
      open={Boolean(agent)}
      onClose={() => (save.busy ? null : onClose())}
      title={`Who can use ${agent?.name || 'this agent'}`}
      description="Work sent to an agent runs on the machine of the person who connected it."
      wrapDescription
      size="md"
      footer={
        <>
          <Button size="touch" className="lg:h-9" onClick={onClose} disabled={save.busy}>
            Cancel
          </Button>
          <Button
            size="touch"
            variant="default"
            className={cn('lg:h-9', SAVE_DISABLED)}
            onClick={submit}
            disabled={save.busy || wideningBlocked}
            data-sw-agent-audience-save
          >
            {save.busy ? <Spinner /> : null} Save
          </Button>
        </>
      }
    >
      <div className="space-y-4 p-5" data-sw-agent-audience-dialog>
        {!isConnector && agent?.createdBy ? (
          <Notice tone="info" data-sw-agent-audience-narrow-only>
            Only {personName(agent.createdBy)} can widen who may use {agent.name}. Admins and owners can narrow this audience or revoke the
            agent.
          </Notice>
        ) : null}
        <div role="radiogroup" aria-label="Audience" className="space-y-2">
          {AUDIENCE_CHOICES.map(([value, label, hint]) => {
            const optionBlocked =
              !isConnector &&
              ((value === 'trusted' && before.audience !== 'trusted') || (value === 'members' && before.audience === 'owner'))
            return (
              <button
                key={value}
                type="button"
                role="radio"
                aria-checked={kind === value}
                aria-disabled={optionBlocked || undefined}
                onClick={() => (optionBlocked ? null : setKind(value))}
                disabled={save.busy || optionBlocked}
                className={cn(
                  'flex min-h-11 w-full items-start gap-3 rounded-lg border px-3 py-2.5 text-left text-sm outline-none focus-visible:outline-2 focus-visible:outline-accent',
                  kind === value ? 'border-accent/50 bg-accent/10' : 'border-line hover:bg-surface-2',
                  optionBlocked && 'cursor-not-allowed opacity-60 hover:bg-transparent',
                )}
                data-sw-agent-audience-option={value}
              >
                <span
                  className={`mt-0.5 inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${
                    kind === value ? 'border-accent bg-accent text-accent-fg' : 'border-line bg-surface'
                  }`}
                  aria-hidden="true"
                >
                  {kind === value ? <Check size={11} /> : null}
                </span>
                <span className="min-w-0">
                  <span className="block font-medium text-fg">
                    {value === 'owner' && agent?.createdBy ? `Only ${personName(agent.createdBy)}` : label}
                  </span>
                  <span className="block text-xs text-muted">{hint}</span>
                </span>
              </button>
            )
          })}
        </div>
        {kind === 'members' ? (
          <fieldset data-sw-agent-audience-members>
            <legend className="mb-1.5 block text-ui font-medium text-fg">Members</legend>
            {others.length ? (
              <div className="grid gap-2 sm:grid-cols-2">
                {others.map((member) => {
                  const checked = users.includes(member.userId)
                  const memberBlocked = !isConnector && !checked && before.audience !== 'trusted' && !currentUsers.has(member.userId)
                  return (
                    <CheckToggle
                      key={member.userId}
                      checked={checked}
                      disabled={save.busy || memberBlocked}
                      onChange={() => toggle(member.userId)}
                    >
                      <span className="min-w-0" data-sw-agent-audience-member={member.handle}>
                        <span className="block truncate">{member.displayName}</span>
                        <span className="block truncate text-xs text-muted">
                          @{member.handle} · {ROLE_LABEL[member.role]}
                          {member.trusted ? '' : " · not trusted by this project's guardrails"}
                        </span>
                      </span>
                    </CheckToggle>
                  )
                })}
              </div>
            ) : (
              <p className="text-sm text-muted">Nobody else in this workspace can comment yet. Invite a member first.</p>
            )}
          </fieldset>
        ) : null}
        <Notice>
          An audience only narrows who may use this agent. The{' '}
          {policyHref ? (
            <Link
              to={policyHref}
              onClick={(event) => {
                if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
                event.preventDefault()
                onClose()
                navigateSoon(policyHref)
              }}
              className="font-medium text-accent underline-offset-2 hover:underline"
              data-sw-agent-policy-dialog-link
            >
              project's guardrails
            </Link>
          ) : (
            "project's guardrails"
          )}{' '}
          still decides who may send work to an agent at all, and the machine that runs the agent has the last word. It also decides whose
          replies the agent reads. A comment the agent is already working on stays with it until it is done.
        </Notice>
        <FormError error={save.error} />
      </div>
    </Dialog>
  )
}

// The approval rule and who decides it. The agent's own machine has the
// last word: what it allows is shown as facts, and "Allow without asking"
// can be chosen only when the machine itself said something may go without
// asking.
function RuleOption({ value, checked, disabled, onChoose, title, children, ...rest }) {
  return (
    <div
      role="radio"
      aria-checked={checked ? 'true' : 'false'}
      aria-disabled={disabled ? 'true' : undefined}
      tabIndex={disabled ? -1 : 0}
      onClick={disabled ? undefined : () => onChoose(value)}
      onKeyDown={
        disabled
          ? undefined
          : (event) => {
              if (event.key !== ' ' && event.key !== 'Enter') return
              event.preventDefault()
              onChoose(value)
            }
      }
      className={cn(
        'flex items-start gap-3 rounded-lg border px-3 py-2.5 text-sm outline-none focus-visible:outline-2 focus-visible:outline-accent',
        checked ? 'border-accent/50 bg-accent/10' : 'border-line',
        disabled ? (checked ? '' : 'bg-surface-2/40') : 'cursor-pointer hover:border-accent/50',
      )}
      data-sw-agent-approval-option={value}
      {...rest}
    >
      {checked ? (
        <span className="mt-0.5 inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full border border-accent bg-accent text-accent-fg">
          <Check size={11} aria-hidden="true" />
        </span>
      ) : (
        <span className="mt-0.5 inline-flex h-4 w-4 shrink-0 rounded-full border border-line bg-surface" aria-hidden="true" />
      )}
      <div className="min-w-0 flex-1">
        <span className={cn('block font-medium', disabled && !checked ? 'text-muted' : 'text-fg')}>{title}</span>
        {children}
      </div>
    </div>
  )
}

function ApprovalDialog({ agent, role, meUserId = null, url, onClose, onSaved }) {
  const [rule, setRule] = useState('ask')
  const [changeRole, setChangeRole] = useState('admin')
  const [answerRole, setAnswerRole] = useState('admin')
  const save = useAction()
  useEffect(() => {
    if (!agent) return
    setRule(agent.approval.effectiveRule)
    setChangeRole(agent.approval.changeRole)
    setAnswerRole(agent.approval.answerRole)
    save.setError(null)
  }, [agent]) // eslint-disable-line react-hooks/exhaustive-deps
  const current = agent ? { approvalChangeRole: agent.approval.changeRole, approvalAnswerRole: agent.approval.answerRole } : null
  const isConnector = Boolean(meUserId && agent?.createdBy?.userId === meUserId)
  const linked = Boolean(agent?.link?.connected)
  const machineLocksOwner = linked && agent?.approval?.machine?.approvals === 'owner'
  const mayRule =
    canChangeApprovalRule(role, current) ||
    (current?.approvalChangeRole !== 'owner' && role === 'member' && isConnector && machineLocksOwner)
  const mayRoles = canChangeApprovalRoles(role)
  const blocked = autoBlocked(agent)
  const mode = modeOf(agent)
  // Nothing to ask about: the rule is not a choice for an agent that only reads.
  const ruleOff = !mayRule || save.busy
  const ruleChanged = agent ? rule !== agent.approval.effectiveRule : false
  const changed = agent ? ruleChanged || changeRole !== agent.approval.changeRole || answerRole !== agent.approval.answerRole : false
  const submit = () =>
    save.run(async () => {
      await api.put(url, {
        ...(ruleChanged ? { rule } : {}),
        ...(changeRole !== agent.approval.changeRole ? { changeRole } : {}),
        ...(answerRole !== agent.approval.answerRole ? { answerRole } : {}),
      })
      await onSaved()
      onClose()
    })
  const roleSelect =
    (value, onChange, hook, extraDisabled = false) =>
    (field) => (
      <Select value={value} onValueChange={onChange} disabled={!mayRoles || save.busy || extraDisabled}>
        <SelectTrigger {...field} size="touch" className="w-full lg:h-9" data-sw-agent-approval-role={hook}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="admin">Admins and owners</SelectItem>
          <SelectItem value="owner">Owners only</SelectItem>
        </SelectContent>
      </Select>
    )
  const machineAuto = agent ? kindsWords(agent.approval.machine.auto) : ''
  return (
    <Dialog
      open={Boolean(agent)}
      onClose={() => (save.busy ? null : onClose())}
      title={`Approvals for ${agent?.name || 'this agent'}`}
      description="Whether what the agent asks to do waits for a person, and who decides."
      wrapDescription
      size="md"
      footer={
        <>
          <Button size="touch" className="lg:h-9" onClick={onClose} disabled={save.busy}>
            {mayRoles || mayRule ? 'Cancel' : 'Close'}
          </Button>
          {mayRoles || mayRule ? (
            <Button
              size="touch"
              variant="default"
              className={cn('lg:h-9', SAVE_DISABLED)}
              onClick={submit}
              disabled={save.busy || !changed}
              data-sw-agent-approval-save
            >
              {save.busy ? <Spinner /> : null} Save
            </Button>
          ) : null}
        </>
      }
    >
      {agent ? (
        <div className="space-y-4 p-5" data-sw-agent-approval-dialog>
          <p className="flex items-start gap-2 text-sm" data-sw-agent-approval-mode={linked ? mode : 'watch'}>
            <ShieldCheck size={15} className="mt-0.5 shrink-0 text-muted" aria-hidden="true" />
            <span className="min-w-0">
              <span className="text-muted">Now: </span>
              <span className="font-medium text-fg">{linked ? MODE_TITLE[mode] : 'Asks before each command'}.</span>{' '}
              <span className="text-muted">
                {!linked
                  ? 'It takes comments on its own (shapewall watch) and makes its changes where it runs.'
                  : mode === 'none'
                    ? 'It makes no changes from the board.'
                    : mode === 'auto'
                      ? `A fix is made on a branch on its machine. Without asking: ${kindsWords(autoKinds(agent))}.`
                      : 'A fix is made on a branch on its machine, and each edit waits for an answer on the board.'}
              </span>
            </span>
          </p>
          {linked ? <MachineFacts agent={agent} /> : null}
          <div role="radiogroup" aria-label="Approval rule" className="space-y-2">
            <RuleOption value="ask" checked={rule === 'ask'} disabled={ruleOff} onChoose={setRule} title="Ask every time">
              <span className="block text-xs text-muted">
                {linked && mode === 'none'
                  ? 'Once its machine takes edits from the board, each one waits for a person with the role below.'
                  : agent.approval.machine.approvals === 'owner'
                    ? `Everything the agent asks to do waits for ${agent.createdBy ? personName(agent.createdBy) : 'the person who connected it'}: its machine takes answers from nobody else.`
                    : 'Everything the agent asks to do waits for a person with the role below.'}
              </span>
            </RuleOption>
            <RuleOption
              value="auto"
              checked={rule === 'auto'}
              disabled={ruleOff || Boolean(blocked) || (!isConnector && machineLocksOwner)}
              onChoose={setRule}
              title={blocked ? 'Allow without asking (not available)' : 'Allow without asking'}
              {...(blocked ? { 'data-sw-agent-approval-unavailable': true } : {})}
            >
              {blocked ? (
                <span className="block text-xs text-muted" data-sw-agent-approval-why>
                  {blocked}
                </span>
              ) : (
                <span className="block text-xs text-muted" data-sw-agent-approval-applies>
                  Applies to {machineAuto}, as its machine allows. Files that run something (settings, scripts, tests, CI) and anything else
                  still wait for an answer. A fix is always made on a branch, and one made without asking is not pushed until someone looks
                  at its whole diff on the board.
                  {agent.approval.autoBy === 'owner' ? (
                    <span className="mt-1 block" data-sw-agent-approval-owner-only>
                      Only {agent.createdBy ? personName(agent.createdBy) : 'the person who connected it'} can switch this on: its machine
                      takes approvals from them alone.
                    </span>
                  ) : null}
                </span>
              )}
            </RuleOption>
          </div>
          {blocked && linked ? (
            <div className="space-y-1 rounded-lg border border-line bg-surface-2/40 p-3">
              <p className="text-xs text-muted">To allow it, run this on the agent&apos;s machine, in the project&apos;s folder:</p>
              <CopyField value={`npx ${AUTO_COMMAND} --remote ${serverOrigin()}`} testId="approval-auto" command />
            </div>
          ) : null}
          {mayRule ? null : (
            <Notice tone="info">
              Changing this agent's approval rule needs the {ROLE_LABEL[agent.approval.changeRole || 'owner'].toLowerCase()} role.
            </Notice>
          )}
          <div className="grid items-start gap-4 sm:grid-cols-2">
            {machineLocksOwner ? (
              // P-13: what is in effect, not a role select that does not apply.
              <div className="space-y-1.5" data-sw-agent-approval-answer-locked>
                <p className="text-ui font-medium text-fg">Who answers its requests</p>
                <p className="text-sm text-fg">
                  Only {agent.createdBy ? personName(agent.createdBy) : 'the person who connected it'} (set on its machine)
                </p>
                <p className="text-xs text-muted">Its machine takes answers from nobody else, whatever role is set here.</p>
              </div>
            ) : (
              <Field label="Minimum role to answer approvals" hint="Owners always count as admins.">
                {roleSelect(answerRole, setAnswerRole, 'answer')}
              </Field>
            )}
            <Field
              label="Minimum role to change this rule"
              hint={mayRoles ? null : 'Only an owner can change who answers and who changes this rule.'}
            >
              {roleSelect(changeRole, setChangeRole, 'change')}
            </Field>
          </div>
          <FormError error={save.error} />
        </div>
      ) : null}
    </Dialog>
  )
}

// [key, label, the most, hint]: this agent's own limits; the project totals still apply to all agents together.
const AGENT_LIMIT_FIELDS = [
  ['dailyClaims', 'Runs per day (UTC), this agent', 10000, '0 pauses comment runs on this agent.'],
  ['maxOpenClaims', 'Runs at once, this agent', 100, null],
  ['dailyTurns', 'Chat turns per day (UTC), this agent', 100000, '0 pauses board chat with this agent.'],
]
const LIMIT_SHORT = { dailyClaims: 'runs/day', maxOpenClaims: 'at once', dailyTurns: 'chat turns/day' }

function normalizeAgentSettings(settings) {
  return {
    maxTier: ['solo', 'team', 'open'].includes(settings?.maxTier) ? settings.maxTier : 'solo',
    shell: settings?.shell !== false,
    browser: settings?.browser !== false,
    draftPr: settings?.draftPr !== false,
    onlyMentions: Boolean(settings?.onlyMentions),
    dailyClaims: Number(settings?.dailyClaims ?? 50),
    maxOpenClaims: Number(settings?.maxOpenClaims ?? 3),
    dailyTurns: Number(settings?.dailyTurns ?? 200),
  }
}

const SETTING_KEYS = ['maxTier', 'shell', 'browser', 'draftPr', 'onlyMentions', 'dailyClaims', 'maxOpenClaims', 'dailyTurns']
// P-08: what only a connected agent's link applies (src/hosted/agent-link.js:
// the narrowing it sends with each job, and the draft flag on a fix's pull
// request; chat turns exist only there). A watcher (shapewall watch) takes
// comments through the claim API, where only mention-only and the run limits apply.
const LINK_ONLY = new Set(['maxTier', 'shell', 'browser', 'draftPr', 'dailyTurns'])
const WATCHER_LIMITS_NOTE =
  'Shell, browser, trust tier, draft pull requests and chat turns apply only to agents connected with shapewall agent connect. This watcher runs a program of its own, which decides those itself.'
const SETTING_LABEL = {
  maxTier: 'Maximum trust tier',
  shell: 'Shell commands allowed',
  browser: 'Browser allowed',
  draftPr: 'Pull requests start as drafts',
  onlyMentions: 'Only comments that mention @agent or its name',
  dailyClaims: 'Runs per day',
  maxOpenClaims: 'Runs at once',
  dailyTurns: 'Chat turns per day',
}
const valueWords = (key, value) =>
  typeof value === 'boolean' ? (value ? 'on' : 'off') : key === 'maxTier' ? TIER_NAME[value] || value : String(value)

// Per-agent safety, triggers, PR mode, and daily limits right inside Manage.
// Stores sparse overrides so unmodified fields keep inheriting the project's
// guardrails. A value set back to the project's is no override (P-05).
function AgentSettingsPanel({ agent, stale, canEdit, isConnector, url, onSaved }) {
  const defaults = normalizeAgentSettings(agent.projectDefaults || agent.settings)
  // What it has now, for the "only its connector loosens" rule (P-16).
  const saved = normalizeAgentSettings(agent.settings)
  const savedOverrides = agent.overrides && typeof agent.overrides === 'object' ? agent.overrides : {}
  const savedKey = JSON.stringify(savedOverrides)
  const caps = agent.projectCaps || { maxTier: 'solo', shell: true, browser: true }
  const linked = Boolean(agent.link?.connected)
  const shown = (key) => linked || !LINK_ONLY.has(key)
  // P-16: an admin or owner who did not connect it may tighten, never loosen (the server refuses: connector_only).
  const guarded = canEdit && !isConnector && Boolean(agent.createdBy)
  const connector = personName(agent.createdBy)
  const numbersOf = (overrides) =>
    Object.fromEntries(AGENT_LIMIT_FIELDS.map(([key]) => [key, String(Object.hasOwn(overrides, key) ? overrides[key] : defaults[key])]))
  const [draftOverrides, setDraftOverrides] = useState(() => ({ ...savedOverrides }))
  const [numberText, setNumberText] = useState(() => numbersOf(savedOverrides))
  const [limitsOpen, setLimitsOpen] = useState(
    () =>
      AGENT_LIMIT_FIELDS.some(([key]) => Object.hasOwn(savedOverrides, key)) ||
      defaults.dailyClaims !== 50 ||
      defaults.maxOpenClaims !== 3 ||
      defaults.dailyTurns !== 200,
  )
  const save = useAction()

  useEffect(() => {
    const next = agent.overrides && typeof agent.overrides === 'object' ? { ...agent.overrides } : {}
    setDraftOverrides(next)
    setNumberText(numbersOf(next))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [agent.id, savedKey])

  const shellCapped = caps.shell === false
  const browserCapped = caps.browser === false
  const capTierRank = TIER_RANK[caps.maxTier] ?? 2

  const isOverridden = (key) => Object.hasOwn(draftOverrides, key)
  const effectiveOf = (key) => (isOverridden(key) ? draftOverrides[key] : defaults[key])
  // P-05: choosing the project's own value again is no override.
  const setOverride = (key, value) => {
    setDraftOverrides((prev) => {
      const next = { ...prev }
      if (value === defaults[key]) delete next[key]
      else next[key] = value
      return next
    })
  }
  const clearOverride = (key) => {
    setDraftOverrides((prev) => {
      const next = { ...prev }
      delete next[key]
      return next
    })
    if (AGENT_LIMIT_FIELDS.some(([field]) => field === key)) setNumberText((prev) => ({ ...prev, [key]: String(defaults[key]) }))
  }
  const blockedLoosen = (key, value) => guarded && loosens(key, value, saved)
  const resetAllBlocked = guarded && Object.keys(draftOverrides).some((key) => loosens(key, defaults[key], saved))
  const resetAll = () => {
    setDraftOverrides({})
    setNumberText(numbersOf({}))
  }

  const maxTier = effectiveOf('maxTier')
  const shell = shellCapped ? false : effectiveOf('shell')
  const browser = browserCapped ? false : effectiveOf('browser')
  const draftPr = effectiveOf('draftPr')
  const onlyMentions = effectiveOf('onlyMentions')

  // P-04: each limit says what is wrong with it, as the project form does.
  const limitProblem = (key, max) => {
    const raw = numberText[key].trim()
    const parsed = Number(raw)
    if (!raw || !Number.isInteger(parsed) || parsed < 0 || parsed > max) return `Whole number from 0 to ${max}.`
    if (blockedLoosen(key, parsed)) return `Only ${connector} can raise this above ${saved[key]}. You can lower it.`
    return null
  }
  const problems = Object.fromEntries(AGENT_LIMIT_FIELDS.filter(([key]) => shown(key)).map(([key, , max]) => [key, limitProblem(key, max)]))
  const numbersInvalid = Object.values(problems).some(Boolean)

  // Compute sparse delta: only keys added, modified, or cleared (sent as null).
  const payload = {}
  for (const key of SETTING_KEYS) {
    const had = Object.hasOwn(savedOverrides, key)
    const has = Object.hasOwn(draftOverrides, key)
    if (has && (!had || draftOverrides[key] !== savedOverrides[key])) {
      payload[key] = draftOverrides[key]
    } else if (!has && had) {
      payload[key] = null
    }
  }
  const dirty = Object.keys(payload).length > 0
  const hasAnyOverride = Object.keys(draftOverrides).length > 0

  useLeaveGuard((dirty || numbersInvalid) && !save.busy, 'Discard unsaved agent settings?')

  const submit = (event) => {
    event.preventDefault()
    if (stale || !canEdit || save.busy || numbersInvalid || !dirty) return
    save.run(async () => {
      await api.put(url, payload)
      await onSaved()
    })
  }

  // P-07, P-11: the inherited value, or "Custom" with Reset, beside the control (never inside it).
  const fieldBadge = (key) =>
    isOverridden(key) ? (
      <span className="inline-flex items-center gap-1 text-[11px] max-lg:text-xs text-accent" data-sw-agent-setting-custom={key}>
        <span>Custom</span>
        <span className="text-muted">(project default: {valueWords(key, defaults[key])})</span>
        {canEdit ? (
          <button
            type="button"
            disabled={save.busy || blockedLoosen(key, defaults[key])}
            onClick={() => clearOverride(key)}
            className="-my-3.5 inline-flex min-h-11 items-center rounded px-1.5 underline lg:my-0 underline-offset-2 outline-none hover:text-fg focus-visible:outline-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:no-underline disabled:opacity-60 lg:min-h-6"
            aria-label={`Reset ${SETTING_LABEL[key].toLowerCase()} to the project default (${valueWords(key, defaults[key])})`}
            data-sw-agent-setting-reset={key}
          >
            Reset
          </button>
        ) : null}
      </span>
    ) : (
      <span className="text-[11px] max-lg:text-xs text-muted" data-sw-agent-setting-inherited={key}>
        Project default: {valueWords(key, defaults[key])}
      </span>
    )
  const limitNote = (key, capped) => {
    if (!linked) return null
    const { state, text } = limitState({ key, allowedHere: key === 'shell' ? shell : browser, cappedByProject: capped, agent, maxTier })
    return (
      <span className={cn(state === 'on' ? 'text-fg' : 'text-muted')} data-sw-agent-effective={key} data-state={state}>
        {text}
      </span>
    )
  }
  const draftNote = () => {
    if (!linked) return null
    const { state, text } = draftState({ drafts: draftPr, agent })
    return (
      <span data-sw-agent-effective="draftPr" data-state={state}>
        {text}
      </span>
    )
  }

  return (
    <form
      onSubmit={submit}
      className="space-y-4 border-t border-line pt-4 sm:rounded-lg sm:border sm:bg-surface-2/40 sm:p-4"
      data-sw-agent-settings-panel={agent.name}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="flex items-center gap-1.5 text-xs font-semibold text-fg">
            <ShieldCheck size={13} aria-hidden="true" className="text-accent" />
            Safety &amp; behavior
          </h3>
          <p className="mt-0.5 text-xs text-muted">
            Limits for {agent.name} only. A setting it does not change keeps the project&apos;s. Nothing here can go past what its machine
            or the project guardrails allow.
          </p>
        </div>
        {canEdit && hasAnyOverride ? (
          <Button
            type="button"
            size="touch"
            variant="ghost"
            disabled={save.busy || resetAllBlocked}
            onClick={resetAll}
            className="text-xs text-muted hover:text-fg max-sm:-ml-3 lg:h-8"
            data-sw-agent-settings-reset-all
          >
            Reset all to project defaults
          </Button>
        ) : null}
      </div>

      {guarded ? (
        <Notice tone="info" data-sw-agent-settings-narrow-only>
          Only {connector} can loosen these. You can tighten them; a change that would loosen one is turned off here.
        </Notice>
      ) : null}
      {!linked ? (
        <p className="text-xs text-muted" data-sw-agent-settings-watcher>
          {WATCHER_LIMITS_NOTE}
        </p>
      ) : null}

      <div className="grid gap-2.5 sm:grid-cols-2">
        {shown('draftPr') ? (
          <CheckToggle
            checked={draftPr}
            disabled={!canEdit || save.busy || blockedLoosen('draftPr', !draftPr)}
            onChange={(next) => setOverride('draftPr', next)}
            after={fieldBadge('draftPr')}
            note={draftNote()}
            data-sw-agent-setting="draftPr"
          >
            {SETTING_LABEL.draftPr}
          </CheckToggle>
        ) : null}
        <CheckToggle
          checked={onlyMentions}
          disabled={!canEdit || save.busy || blockedLoosen('onlyMentions', !onlyMentions)}
          onChange={(next) => setOverride('onlyMentions', next)}
          after={fieldBadge('onlyMentions')}
          data-sw-agent-setting="onlyMentions"
        >
          {SETTING_LABEL.onlyMentions}
        </CheckToggle>
        {shown('shell') ? (
          <CheckToggle
            checked={shell}
            disabled={!canEdit || save.busy || shellCapped || blockedLoosen('shell', !shell)}
            onChange={(next) => setOverride('shell', next)}
            after={shellCapped ? null : fieldBadge('shell')}
            note={limitNote('shell', shellCapped)}
            data-sw-agent-setting="shell"
          >
            <span className="inline-flex items-center gap-1.5">
              <Terminal size={13} aria-hidden="true" className="text-muted" />
              <span>{SETTING_LABEL.shell}</span>
            </span>
          </CheckToggle>
        ) : null}
        {shown('browser') ? (
          <CheckToggle
            checked={browser}
            disabled={!canEdit || save.busy || browserCapped || blockedLoosen('browser', !browser)}
            onChange={(next) => setOverride('browser', next)}
            after={browserCapped ? null : fieldBadge('browser')}
            note={limitNote('browser', browserCapped)}
            data-sw-agent-setting="browser"
          >
            <span className="inline-flex items-center gap-1.5">
              <Globe size={13} aria-hidden="true" className="text-muted" />
              <span>{SETTING_LABEL.browser}</span>
            </span>
          </CheckToggle>
        ) : null}
      </div>

      {shown('maxTier') ? (
        <div>
          <p className="mb-2 flex flex-wrap items-center gap-1.5 text-xs font-medium text-fg">
            <span>Maximum trust tier</span>
            <InfoTip label="About maximum trust tier" className={INFO_TIP_TARGET} content={TIER_PICKER_INFO} />
            {fieldBadge('maxTier')}
            <a
              href={TIER_DOCS_URL}
              target="_blank"
              rel="noreferrer"
              className="inline-flex min-h-11 items-center gap-1 font-normal text-accent underline-offset-2 hover:underline lg:min-h-6"
            >
              Compare the tiers <ArrowUpRight size={12} aria-hidden="true" />
            </a>
          </p>
          <div role="radiogroup" aria-label="Maximum trust tier" className="grid gap-2 sm:grid-cols-3">
            {TIER_IDS.map((value) => {
              const capped = (TIER_RANK[value] ?? 2) > capTierRank
              const narrowOnly = !capped && blockedLoosen('maxTier', value)
              const blocked = capped || narrowOnly
              const active = maxTier === value
              return (
                <button
                  key={value}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  disabled={!canEdit || save.busy || blocked}
                  onClick={() => (blocked ? null : setOverride('maxTier', value))}
                  data-sw-agent-setting-tier={value}
                  className={cn(
                    'flex min-h-11 flex-col items-start rounded-lg border px-3 py-2 text-left text-xs transition-colors outline-none focus-visible:outline-2 focus-visible:outline-accent',
                    active ? 'border-accent/50 bg-accent/10 text-fg' : 'border-line bg-surface text-fg hover:bg-surface-2',
                    blocked && 'cursor-not-allowed opacity-55 hover:bg-surface',
                  )}
                >
                  <span className="flex w-full items-center justify-between gap-2 font-medium">
                    <span>{TIER_NAME[value]}</span>
                    {active ? (
                      <span className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-accent text-accent-fg">
                        <Check size={10} aria-hidden="true" />
                      </span>
                    ) : null}
                  </span>
                  <span className="mt-0.5 text-[11px] max-lg:text-xs text-muted">
                    {capped
                      ? 'Not allowed by the project guardrails.'
                      : narrowOnly
                        ? `Only ${connector} can raise the tier.`
                        : TIER_ALLOWS[value]}
                  </span>
                </button>
              )
            })}
          </div>
        </div>
      ) : null}

      <Collapsible open={limitsOpen} onOpenChange={setLimitsOpen}>
        <CollapsibleTrigger
          type="button"
          className="inline-flex min-h-11 flex-wrap items-center gap-x-1.5 gap-y-0.5 rounded-md text-left text-xs font-medium text-muted outline-none hover:text-fg focus-visible:outline-2 focus-visible:outline-accent lg:min-h-8"
          data-sw-agent-limits-toggle
        >
          <Gauge size={13} aria-hidden="true" className="shrink-0" />
          <span>Limits for this agent</span>
          <span className="text-[11px] max-lg:text-xs font-normal text-faint">
            {numbersInvalid
              ? '(a limit needs fixing)'
              : `(${AGENT_LIMIT_FIELDS.filter(([key]) => shown(key))
                  .map(([key]) => `${numberText[key].trim()} ${LIMIT_SHORT[key]}`)
                  .join(' · ')})`}
          </span>
        </CollapsibleTrigger>
        <CollapsibleContent className="pt-2">
          <p className="mb-2 text-xs text-muted">The project totals in the guardrails still count every agent here together.</p>
          <div className="grid items-start gap-3 sm:grid-cols-3">
            {AGENT_LIMIT_FIELDS.filter(([key]) => shown(key)).map(([key, label, max, hint]) => (
              <div key={key} className="space-y-1">
                <Field label={label} hint={hint} error={problems[key]}>
                  {(props) => (
                    <Input
                      {...props}
                      type="number"
                      min={0}
                      max={guarded ? Math.min(max, saved[key]) : max}
                      step={1}
                      size="touch"
                      className="lg:h-9"
                      disabled={!canEdit || save.busy}
                      value={numberText[key]}
                      onChange={(event) => {
                        const nextRaw = event.target.value
                        setNumberText((prev) => ({ ...prev, [key]: nextRaw }))
                        const parsed = Number(nextRaw.trim())
                        if (nextRaw.trim() !== '' && Number.isInteger(parsed) && parsed >= 0 && parsed <= max) {
                          setOverride(key, parsed)
                        }
                      }}
                      data-sw-agent-limit={key}
                    />
                  )}
                </Field>
                <div className="flex flex-wrap items-center gap-1">{fieldBadge(key)}</div>
              </div>
            ))}
          </div>
        </CollapsibleContent>
      </Collapsible>

      <FormError error={save.error} />
      {canEdit ? (
        <div
          className={cn(
            'flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3',
            dirty && 'sticky bottom-0 z-10 bg-surface pb-3',
          )}
        >
          {numbersInvalid ? (
            <span className="text-xs text-bad" data-sw-agent-settings-invalid>
              Fix the highlighted limit to save.
            </span>
          ) : (
            <span className="text-xs text-muted">{stale ? 'Refresh before saving' : dirty ? 'Unsaved changes' : 'All changes saved'}</span>
          )}
          <Button
            type="submit"
            size="touch"
            variant="default"
            className={cn('lg:h-8', SAVE_DISABLED)}
            disabled={stale || save.busy || !dirty || numbersInvalid}
            data-sw-agent-settings-save
          >
            {save.busy ? <Spinner /> : null} Save settings
          </Button>
        </div>
      ) : null}
    </form>
  )
}
