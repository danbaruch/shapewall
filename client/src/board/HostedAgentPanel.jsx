// Hosted boards: the Agent panel in the side rail (a sheet on a phone). A
// hosted server runs no agent itself: each machine that runs `shapewall
// agent connect` (an agent members can chat with, read and answer only) or
// `shapewall watch --remote` (one that takes comments) with its own project
// token is an agent of the project (src/hosted/agents.js). This panel lists them: face,
// name, machine, state, what each is working on and what waits for it, and
// who may send it work. Below: what waits for a person. Only for people who
// can send comments to an agent (never a share link guest or a public
// viewer).
import { Bot, Eye, FileText, GitBranch, MessageSquare, Settings2, ShieldCheck } from 'lucide-react'
import { Button, InfoTip, Tooltip } from '../components/ui'
import { PanelHeader } from '../components/panel-header'
import { AgentMark } from '../chat/AgentPicker'
import { useState } from 'react'
import { cn, formatRelative } from '../lib/utils'
import { STATE_MARK, agentRoleTag, editsLine, instructionsLine, isInteractiveAgent, stateWords } from './hostedAgents'

const DOCS_URL = 'https://shapewall.com/docs/where-to-run#where-the-work-happens'
const WHY = { approval: 'needs your OK', 'needs-human': 'needs a person', 'branch-ready': 'fix ready on a branch' }
const ITEM =
  'flex min-h-11 w-full items-center gap-2 rounded-md border border-line bg-surface px-2.5 py-1.5 text-left text-sm text-fg outline-none hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-accent lg:min-h-9'

function Items({ title, items, tone, note, onOpen, hook }) {
  if (!items.length) return null
  return (
    <section className="space-y-1.5" data-sw-hosted-agent-list={hook}>
      <h3 className="text-xs font-semibold text-muted">{title}</h3>
      <ul className="space-y-1">
        {items.map((item) => (
          <li key={item.id}>
            <button type="button" onClick={() => onOpen(item.id)} className={ITEM} data-sw-hosted-agent-item={item.id}>
              <span className={`h-2 w-2 shrink-0 rounded-full ${tone}`} aria-hidden="true" />
              <span className="min-w-0 flex-1 truncate">{item.name}</span>
              {note(item) ? <span className="shrink-0 text-xs text-muted">{note(item)}</span> : null}
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}

// Reads only, edits with an OK each time, or edits without asking.
function ModeIcon({ mode }) {
  const Icon = mode === 'none' ? Eye : mode === 'auto' ? ShieldCheck : GitBranch
  return <Icon size={12} className="mt-0.5 shrink-0" aria-hidden="true" />
}

// The comments an agent holds or that wait for it, as small buttons.
function Chips({ label, ids, nameOf, onOpen, hook, tone }) {
  if (!ids.length) return null
  return (
    <div className="flex flex-wrap items-center gap-1" data-sw-hosted-agent-comments={hook}>
      <span className="text-xs lg:text-[11px] text-muted">{label}</span>
      {ids.map((id) => (
        <button
          key={id}
          type="button"
          onClick={() => onOpen(id)}
          className={cn(
            'inline-flex min-h-11 max-w-full items-center rounded-full border px-2 text-xs font-medium outline-none hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-accent lg:min-h-6',
            tone,
          )}
          data-sw-hosted-agent-comment={id}
        >
          <span className="truncate">{nameOf(id)}</span>
        </button>
      ))}
    </div>
  )
}

function AgentRow({ agent, nameOf, onOpen, onChat, manageHref = null, showRole = false }) {
  const waiting = agent.state === 'offline' && agent.queued.length > 0
  // Connected with `shapewall agent connect`: it chats.
  const chats = Boolean(onChat && agent.link?.connected && agent.link.chats)
  const [opening, setOpening] = useState(false)
  // How its edits are allowed, as its own machine set it (hostedAgents.js).
  const interactive = isInteractiveAgent(agent)
  const mode = agent.edits?.mode || 'none'
  const modeLine = editsLine(agent)
  // Its instruction files, as its machine said (names only here; hashes in the console).
  const rules = instructionsLine(agent)
  const elsewhere = (agent.elsewhere?.working || 0) + (agent.elsewhere?.queued || 0)
  const identityContent = (
    <>
      <AgentMark
        label={agent.name}
        state={STATE_MARK[agent.state]}
        icon={agent.icon}
        tint={agent.tint}
        logo={agent.logo}
        className="mt-0.5"
      />
      <div className="min-w-0 flex-1">
        <p className="flex min-w-0 flex-wrap items-center gap-1.5 text-sm">
          <span
            className={cn('truncate font-medium text-fg', manageHref && 'group-hover:text-accent group-hover:underline underline-offset-2')}
          >
            {agent.name}
          </span>
          {showRole ? (
            <span
              className="shrink-0 rounded-full border border-line px-1.5 text-xs leading-4 lg:text-[10px] font-medium text-muted"
              data-sw-agent-role-badge={interactive ? 'chat' : 'watcher'}
            >
              {agentRoleTag(agent)}
            </span>
          ) : null}
          {agent.isDefault ? (
            <span
              className="shrink-0 rounded-full border border-line px-1.5 text-xs leading-4 lg:text-[10px] font-medium text-muted"
              data-sw-agent-default="true"
            >
              Default
            </span>
          ) : null}
        </p>
        <p className={cn('text-xs', waiting ? 'text-fg' : 'text-muted')} data-sw-hosted-agent-state>
          {interactive && agent.state === 'online' ? 'Link connected · Sign-in unverified' : stateWords(agent)}
          {agent.machine ? ` · ${agent.machine}` : ''}
        </p>
        {modeLine ? (
          <p className="flex min-w-0 items-start gap-1 text-xs text-muted" data-sw-hosted-agent-mode={mode}>
            <ModeIcon mode={mode} />
            <span className="min-w-0">{mode === 'none' ? `${modeLine}. No edits, no commands.` : modeLine}</span>
          </p>
        ) : !interactive ? (
          <p className="flex min-w-0 items-start gap-1 text-xs text-muted" data-sw-hosted-agent-mode="watcher">
            <Bot size={12} className="mt-0.5 shrink-0" aria-hidden="true" />
            <span className="min-w-0">Picks up queued comments in the background</span>
          </p>
        ) : null}
        {rules ? (
          <p className="flex min-w-0 items-start gap-1 text-xs text-muted" data-sw-hosted-agent-instructions>
            <FileText size={12} className="mt-0.5 shrink-0" aria-hidden="true" />
            <span className="min-w-0 break-words">Instructions: {rules}</span>
          </p>
        ) : null}
      </div>
    </>
  )
  return (
    <li
      className="space-y-1.5 rounded-lg border border-line bg-surface p-2.5"
      data-sw-hosted-agent-row={agent.id}
      data-sw-hosted-agent-name={agent.name}
      data-sw-agent-state={agent.state}
    >
      {/* Below lg (the phone's sheet) a Chat button beside the name squeezed
          what the agent does into a narrow column: it goes under it instead,
          full width, with Manage beside it. */}
      <div className={cn('flex min-w-0 items-start gap-2.5', chats && 'flex-wrap lg:flex-nowrap')}>
        {manageHref ? (
          <a
            href={manageHref}
            className="group flex min-h-11 min-w-0 flex-1 items-start gap-2.5 rounded-md -m-1 p-1 outline-none transition-colors hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-accent lg:min-h-0"
            data-sw-hosted-agent-manage-link={agent.id}
          >
            {identityContent}
          </a>
        ) : (
          <div className="flex min-w-0 flex-1 items-start gap-2.5">{identityContent}</div>
        )}
        <div className={cn('flex shrink-0 items-center gap-1', chats && 'w-full flex-row-reverse lg:w-auto lg:flex-row')}>
          {manageHref ? (
            <Tooltip content={`Manage ${agent.name} in the Workspace Console.`}>
              <a
                href={manageHref}
                className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-md border border-line bg-surface text-muted outline-none hover:bg-surface-2 hover:text-fg focus-visible:outline-2 focus-visible:outline-accent lg:min-h-8 lg:min-w-8"
                aria-label={`Manage ${agent.name}`}
                data-sw-hosted-agent-settings={agent.id}
              >
                <Settings2 size={14} aria-hidden="true" />
              </a>
            </Tooltip>
          ) : null}
          {chats ? (
            <Tooltip
              content={
                agent.chat?.ok
                  ? `Open a live chat with ${agent.name}.`
                  : agent.chat?.reason || `${agent.name} is offline; chat requires it to be online.`
              }
            >
              <Button
                size="sm"
                variant={agent.chat?.ok ? 'default' : 'secondary'}
                className="min-h-11 flex-1 lg:min-h-8 lg:flex-none"
                disabled={!agent.chat?.ok || opening}
                onClick={async () => {
                  setOpening(true)
                  try {
                    await onChat(agent)
                  } finally {
                    setOpening(false)
                  }
                }}
                aria-label={`Chat with ${agent.name}`}
                data-sw-hosted-agent-chat={agent.id}
              >
                <MessageSquare size={14} aria-hidden="true" /> Chat
              </Button>
            </Tooltip>
          ) : null}
        </div>
      </div>
      {/* Keep the panel minimal: only surface a chat note when chat is blocked or offline for someone who can send work. */}
      {chats && !agent.chat?.ok && agent.canSend ? (
        <p className="text-xs lg:text-[11px] text-muted" data-sw-hosted-agent-chat-note={agent.chat?.code || 'no'}>
          {agent.chat?.code === 'agent_offline'
            ? `${agent.name} is offline: chat needs it online. A comment sent to it waits.`
            : agent.chat?.reason}
        </p>
      ) : null}
      <Chips
        label="Working on"
        ids={agent.working}
        nameOf={nameOf}
        onOpen={onOpen}
        hook="working"
        tone="border-accent/40 bg-accent/10 text-fg"
      />
      <Chips
        label={waiting ? 'Waiting for it' : 'Next'}
        ids={agent.queued}
        nameOf={nameOf}
        onOpen={onOpen}
        hook="queued"
        tone={waiting ? 'border-warn/50 bg-warn/10 text-fg' : 'border-line bg-surface text-fg'}
      />
      {elsewhere ? (
        <p className="text-xs lg:text-[11px] text-muted">
          {elsewhere === 1 ? '1 more comment' : `${elsewhere} more comments`} on other boards of this project.
        </p>
      ) : null}
      <p className="text-xs lg:text-[11px] text-muted" data-sw-hosted-agent-audience={agent.audience.kind}>
        {agent.canSend
          ? `Who can use it: ${lowerFirst(agent.audience.text)}.`
          : chats
            ? String(agent.reason || '').replace('can send work to', 'can use')
            : agent.reason}
      </p>
    </li>
  )
}
// The console's address for a project's agents, or one agent's Manage page: ?tab=agents&agent=.
// `manageUrl` is the project's Agents tab (railLinks.js projectAgentsUrlFor); an
// older /w/:ws/agents/:pid still works (the console redirects), but this skips the hop.
const agentsHref = (manageUrl, agentId = null) => {
  const legacy = /^(.*)\/w\/([^/]+)\/agents\/([^/?#]+)\/?$/.exec(manageUrl || '')
  const base = legacy ? `${legacy[1]}/w/${legacy[2]}/projects/${legacy[3]}?tab=agents` : manageUrl
  if (!agentId || !base) return base
  return `${base}${base.includes('?') ? '&' : '?'}agent=${encodeURIComponent(agentId)}`
}
const lowerFirst = (text) => (/^(Only|Everyone)/.test(text) ? text.charAt(0).toLowerCase() + text.slice(1) : text)

// `agents`: GET api/boards/:id/agents (null: not loaded yet). `listening`:
// { online, name, lastSeenAt } of the project as a whole (0.3.3 servers).
// `activity`: agentActivity(). `approvals`: how many commands wait for an
// admin's OK (answered in the strip at the top of the board). `manageUrl`:
// the project's Agents page in the console, for admins.
export function HostedAgentPanel({
  agents = null,
  listening = null,
  localClients = null,
  localPinEditor = false,
  activity,
  approvals = 0,
  titleOf = () => '',
  manageUrl = null,
  onOpenComment,
  onClose,
  heading = true,
  // Chat with a connected agent: (agent) => opens a chat of this person's
  // own; onBoardChat opens the board's shared chat. null: no chat here.
  onChat = null,
  onBoardChat = null,
  // An admin sees the command that connects an agent.
  admin = false,
}) {
  const list = agents?.agents || []
  const known = Boolean(agents)
  const online = known ? list.some((agent) => agent.state !== 'offline') : Boolean(listening?.online)
  const origin = typeof window === 'undefined' ? '' : window.location.origin
  const nameOf = (id) => {
    const title = titleOf(id)
    return title ? `#${id} ${title}` : `#${id}`
  }
  const unassigned = agents?.unassigned || []
  const busy = list.some((agent) => agent.working.length || agent.queued.length) || unassigned.length
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-sw-hosted-agent="true">
      {heading ? (
        <PanelHeader
          icon={Bot}
          title="Agents"
          onClose={onClose}
          closeLabel="Close the agent panel"
          closeProps={{ 'data-sw-hosted-agent-close': 'true' }}
        />
      ) : null}
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto border-t border-line p-3">
        {localClients ? (
          <section className="space-y-1 rounded-lg border border-line bg-surface-2 p-3 text-xs text-muted" data-sw-local-agents>
            <h3 className="font-semibold text-fg text-sm">Fix a pin in your project</h3>
            <p>
              Open a comment, choose <strong>Fix with a local agent</strong> and{' '}
              {localPinEditor ? 'review the request before starting the edit.' : 'run the copied command in your project terminal.'}
            </p>
            <p>
              {localClients.length
                ? 'CLI found · ' +
                  localClients
                    .map((id) => ({ codex: 'Codex', claude: 'Claude Code', antigravity: 'Antigravity', goose: 'goose' })[id])
                    .join(', ')
                : 'No supported CLI found on PATH.'}{' '}
              Sign-in is checked by the agent when it runs.
            </p>
            <p>Other MCP and ACP clients can use the copied request.</p>
          </section>
        ) : null}
        {list.length ? (
          <section className="space-y-1.5" data-sw-hosted-agent-listening={online ? 'online' : 'none'}>
            <div className="flex items-center gap-2">
              <h3 className="flex-1 text-xs font-semibold text-muted" role="status">
                {online ? 'Agents of this project' : 'No agent is online'}
              </h3>
              {manageUrl ? (
                <a
                  href={agentsHref(manageUrl)}
                  className="inline-flex min-h-11 items-center gap-1 text-xs font-medium text-accent underline-offset-2 hover:underline lg:min-h-0"
                  data-sw-hosted-agent-manage="true"
                >
                  <Settings2 size={12} aria-hidden="true" /> {admin ? 'Manage' : 'My agents'}
                </a>
              ) : null}
            </div>
            {online ? null : <p className="text-xs text-muted">Comments sent to an agent wait until it is back. Nothing is lost.</p>}
            {(() => {
              const interactive = list.filter(isInteractiveAgent)
              const watchers = list.filter((agent) => !isInteractiveAgent(agent))
              const split = interactive.length > 0 && watchers.length > 0
              const rowOf = (agent) => (
                <AgentRow
                  key={agent.id}
                  agent={agent}
                  nameOf={nameOf}
                  onOpen={onOpenComment}
                  onChat={onChat}
                  manageHref={manageUrl && (admin || agent.mine) ? agentsHref(manageUrl, agent.id) : null}
                  showRole={!split}
                />
              )
              if (split) {
                return (
                  <div className="space-y-3" data-sw-hosted-agent-rows>
                    <div className="space-y-1.5" data-sw-hosted-agent-group="interactive">
                      <div className="flex items-center gap-1">
                        <p className="text-xs lg:text-[11px] font-semibold text-muted">Interactive (chat &amp; fixes)</p>
                        <InfoTip
                          label="About interactive agents"
                          content="Agents connected for live chat and interactive fixes from the board."
                        />
                      </div>
                      <ul className="space-y-1.5">{interactive.map(rowOf)}</ul>
                    </div>
                    <div className="space-y-1.5" data-sw-hosted-agent-group="watchers">
                      <div className="flex items-center gap-1">
                        <p className="text-xs lg:text-[11px] font-semibold text-muted">Background watchers (queued comments)</p>
                        <InfoTip
                          label="About background watchers"
                          content="Agents watching in the background that pick up comments sent to them."
                        />
                      </div>
                      <ul className="space-y-1.5">{watchers.map(rowOf)}</ul>
                    </div>
                  </div>
                )
              }
              return (
                <ul className="space-y-1.5" data-sw-hosted-agent-rows>
                  {list.map(rowOf)}
                </ul>
              )
            })()}
            {onBoardChat && list.some((agent) => agent.link?.connected && agent.link.chats) ? (
              <button
                type="button"
                onClick={onBoardChat}
                className="inline-flex min-h-11 items-center gap-1.5 text-xs font-medium text-accent underline-offset-2 outline-none hover:underline focus-visible:outline-2 focus-visible:outline-accent lg:min-h-0"
                data-sw-hosted-agent-board-chat="true"
              >
                <MessageSquare size={12} aria-hidden="true" /> Open the board chat (everyone in the workspace reads it)
              </button>
            ) : null}
          </section>
        ) : (
          <section
            className="rounded-lg border border-line bg-surface-2/60 p-3 text-sm"
            role="status"
            data-sw-hosted-agent-listening={online ? 'online' : 'none'}
          >
            <p className="flex items-center gap-2 font-medium text-fg">
              <span className={`h-2 w-2 shrink-0 rounded-full ${online ? 'bg-ok' : 'bg-faint'}`} aria-hidden="true" />
              {online ? `Agent online: ${listening?.name || 'agent'}` : 'No agent is connected to this project'}
            </p>
            {online ? (
              <p className="mt-1 text-xs text-muted">Last heard {formatRelative(listening.lastSeenAt)}.</p>
            ) : (
              <>
                {admin ? (
                  <>
                    <p className="mt-1 text-xs text-muted">
                      Comments sent to an agent wait until one connects. To chat with your coding agent here, run this in the project's
                      folder, on the machine that has the code:
                    </p>
                    <code
                      className="mt-1.5 block rounded bg-surface px-2 py-1.5 font-mono text-xs break-all text-fg"
                      data-sw-hosted-agent-command="connect"
                    >
                      shapewall agent connect --remote {origin}
                    </code>
                    <p className="mt-1.5 text-xs text-muted">
                      It reads and answers only. For an agent that fixes the comments sent to it, with a project token that may take work,
                      run:
                    </p>
                    <code
                      className="mt-1.5 block rounded bg-surface px-2 py-1.5 font-mono text-xs break-all text-fg"
                      data-sw-hosted-agent-command="watch"
                    >
                      shapewall watch --remote {origin}
                    </code>
                  </>
                ) : (
                  <p className="mt-1 text-xs text-muted">
                    Comments sent to an agent wait until one connects. An admin of this workspace connects one from the machine that has the
                    code.
                  </p>
                )}
                <span className="mt-1.5 flex flex-wrap gap-x-3">
                  <a
                    href={DOCS_URL}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex min-h-11 items-center text-xs font-medium text-accent underline-offset-2 hover:underline lg:min-h-0"
                    data-sw-hosted-agent-docs="true"
                  >
                    Where the agent runs
                  </a>
                  {manageUrl ? (
                    <a
                      href={agentsHref(manageUrl)}
                      className="inline-flex min-h-11 items-center text-xs font-medium text-accent underline-offset-2 hover:underline lg:min-h-0"
                      data-sw-hosted-agent-manage="true"
                    >
                      Connect an agent
                    </a>
                  ) : null}
                </span>
              </>
            )}
          </section>
        )}
        {unassigned.length ? (
          <section className="space-y-1.5" data-sw-hosted-agent-list="unassigned">
            <h3 className="text-xs font-semibold text-muted">Waiting for any agent</h3>
            <Chips
              label=""
              ids={unassigned}
              nameOf={nameOf}
              onOpen={onOpenComment}
              hook="unassigned"
              tone="border-line bg-surface text-fg"
            />
          </section>
        ) : null}
        {approvals ? (
          <p className="rounded-lg border border-warn/40 bg-warn/10 px-3 py-2 text-xs text-fg" data-sw-hosted-agent-approvals={approvals}>
            {approvals === 1 ? 'A request waits' : `${approvals} requests wait`} for your OK: see the strip at the top of the board.
          </p>
        ) : null}
        <Items
          title="Needs you"
          hook="waiting"
          items={activity.waiting}
          tone="bg-warn"
          note={(item) => WHY[item.why] || ''}
          onOpen={onOpenComment}
        />
        {/* Without the per-agent list (an older server), what runs is listed here. */}
        {known ? null : (
          <Items title="Working" hook="working" items={activity.working} tone="bg-accent" note={() => ''} onOpen={onOpenComment} />
        )}
        {!activity.waiting.length && !activity.working.length && !busy ? (
          <p className="text-xs text-muted" data-sw-hosted-agent-idle="true">
            Nothing is running, and nothing waits for you. Open a comment and choose Fix with to get it fixed, or Send to agent to ask about
            it.
          </p>
        ) : null}
      </div>
    </div>
  )
}
