// A project's agent policy: who may send comments to an agent, daily limits,
// and project-wide safety & capability ceilings. Individual agents (via Manage)
// can only narrow these rules. The server checks and enforces all of it.

import { useEffect, useMemo, useState } from 'react'
import { Check, Gauge, Globe, Plus, ShieldCheck, Terminal, Users, X } from 'lucide-react'
import {
  Badge,
  Button,
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  InfoTip,
  Input,
  Spinner,
  Textarea,
  Tooltip,
} from '../../components/ui'
import { cn } from '../../lib/utils'
import { Card, CardHeader, CheckToggle, Field, FormError, Loading, LoadError, Notice } from '../components'
import { ROLE_LABEL } from '../lib/format'
import { api, wsUrl } from '../lib/api'
import { currentHash } from '../lib/router'
import { useAction, useLoad, useToast } from '../state'
import { useWorkspace } from './workspace'

// [key, label, the most, what an older server that does not send it means, tooltip]
const LIMITS = [
  [
    'dailyClaims',
    'Runs per day (UTC)',
    10000,
    50,
    'Maximum comment fixes or background runs agents can start each UTC day; set to 0 to pause runs.',
  ],
  ['maxOpenClaims', 'Runs in progress at once', 100, 3, 'Maximum number of comments agents can work on at the same time in this project.'],
  // Chat with connected agents (`shapewall agent connect`).
  [
    'dailyTurns',
    'Chat turns per day (UTC)',
    100000,
    200,
    'Maximum board chat replies connected agents can send each UTC day; set to 0 to pause chat.',
  ],
]

const TIER_CHOICES = [
  ['solo', 'Solo (default)', 'Allows up to each agent machine’s solo tier when only its owner prompts it.'],
  ['team', 'Team', 'Caps turns at the team tier even for the agent’s owner.'],
  ['open', 'Open (strictest)', 'Caps every turn at the open tier (strictest sandbox, no full shell).'],
]

const HANDLE_RE = /^[a-z][\w.-]{0,39}$/

function normalizePolicy(policy) {
  return {
    trustedHandles: [...new Set((policy.trustedHandles || []).map((h) => String(h).trim().toLowerCase()).filter(Boolean))].sort(),
    trustedRoles: [...new Set(policy.trustedRoles || ['admin', 'owner'])].sort(),
    onlyMentions: Boolean(policy.onlyMentions),
    approveNonAdmin: policy.approveNonAdmin !== false,
    draftPr: policy.draftPr !== false,
    shell: policy.shell !== false,
    browser: policy.browser !== false,
    maxTier: ['solo', 'team', 'open'].includes(policy.maxTier) ? policy.maxTier : 'solo',
    dailyClaims: Number(policy.dailyClaims ?? 50),
    maxOpenClaims: Number(policy.maxOpenClaims ?? 3),
    dailyTurns: Number(policy.dailyTurns ?? 200),
    boards: policy.boards || {},
  }
}

export function AgentPolicySection({ workspaceId, projectId, boards = [] }) {
  const { data } = useWorkspace()
  const url = wsUrl(workspaceId, `/projects/${projectId}/agent`)
  const load = useLoad(url)
  useEffect(() => {
    if (currentHash() !== '#agent-policy') return
    document.getElementById('agent-policy')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }, [load.loading])
  const members = useMemo(() => (data?.members || []).filter((item) => ['member', 'admin', 'owner'].includes(item.role)), [data?.members])
  return (
    <Card id="agent-policy" className="scroll-mt-20" data-sw-agent-policy>
      <CardHeader
        icon={ShieldCheck}
        title="Agent policy"
        description="Project-wide ceiling for every agent in this project. Individual agents (via Manage above) can only narrow these rules."
      />
      {load.loading ? (
        <Loading />
      ) : load.error ? (
        <div className="p-4">
          <LoadError error={load.error} onRetry={load.reload} />
        </div>
      ) : load.data ? (
        // Keyed by the saved policy: the form starts over from what the server kept.
        <PolicyForm
          key={JSON.stringify(load.data.policy)}
          policy={load.data.policy}
          members={members}
          boards={boards}
          url={url}
          onSaved={load.reload}
        />
      ) : null}
    </Card>
  )
}

function SectionHeading({ icon: Icon, title, description }) {
  return (
    <div className="mb-3">
      <h3 className="flex items-center gap-1.5 text-sm font-semibold text-fg">
        <Icon size={15} aria-hidden="true" className="text-accent" />
        {title}
      </h3>
      {description ? <p className="mt-0.5 text-xs text-muted">{description}</p> : null}
    </div>
  )
}

function PolicyForm({ policy, members, boards, url, onSaved }) {
  const toast = useToast()
  const initial = useMemo(() => normalizePolicy(policy), [policy])
  const [draft, setDraft] = useState(initial)
  // Kept as typed: an emptied field is a mistake to point out, not a limit of 0.
  const [limits, setLimits] = useState(() =>
    Object.fromEntries(LIMITS.map(([key, , , fallback]) => [key, String(initial[key] ?? fallback)])),
  )
  const [overrides, setOverrides] = useState(() => JSON.stringify(initial.boards || {}, null, 2))
  const [extraHandle, setExtraHandle] = useState('')
  const [handleError, setHandleError] = useState(null)
  const action = useAction()
  const set = (key, value) => setDraft((current) => ({ ...current, [key]: value }))

  const limitProblem = (key, max) => {
    const text = limits[key].trim()
    const value = Number(text)
    return text !== '' && Number.isInteger(value) && value >= 0 && value <= max ? null : `Whole number from 0 to ${max}.`
  }
  const { parsedOverrides, overridesProblem } = useMemo(() => {
    try {
      const parsed = JSON.parse(overrides)
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return { parsedOverrides: {}, overridesProblem: 'This must be a JSON object, such as {}.' }
      }
      return { parsedOverrides: parsed, overridesProblem: null }
    } catch {
      return { parsedOverrides: {}, overridesProblem: 'This is not valid JSON.' }
    }
  }, [overrides])
  const invalid = Boolean(overridesProblem) || LIMITS.some(([key, , max]) => limitProblem(key, max))

  const currentPayload = useMemo(() => {
    if (invalid) return null
    return normalizePolicy({
      ...draft,
      ...Object.fromEntries(LIMITS.map(([key]) => [key, Number(limits[key])])),
      boards: parsedOverrides,
    })
  }, [draft, invalid, limits, parsedOverrides])

  const dirty = useMemo(() => {
    if (!currentPayload) return true
    return JSON.stringify(currentPayload) !== JSON.stringify(initial)
  }, [currentPayload, initial])

  const memberHandles = useMemo(() => new Set(members.map((m) => m.handle.toLowerCase())), [members])
  const extraSavedHandles = useMemo(() => draft.trustedHandles.filter((h) => !memberHandles.has(h)), [draft.trustedHandles, memberHandles])
  const showBoardOverrides = boards.length > 1 || Object.keys(initial.boards || {}).length > 0

  const toggleHandle = (handle) => {
    const lower = handle.toLowerCase()
    const exists = draft.trustedHandles.includes(lower)
    set('trustedHandles', exists ? draft.trustedHandles.filter((item) => item !== lower) : [...draft.trustedHandles, lower].sort())
  }

  const addCustomHandle = () => {
    const entries = extraHandle
      .split(',')
      .map((s) => s.trim().replace(/^@/, '').toLowerCase())
      .filter(Boolean)
    if (!entries.length) return
    const bad = entries.find((h) => !HANDLE_RE.test(h))
    if (bad) {
      setHandleError(`Invalid handle "${bad}". Handles start with a letter and use letters, numbers, dots, hyphens, or underscores.`)
      return
    }
    setHandleError(null)
    set('trustedHandles', [...new Set([...draft.trustedHandles, ...entries])].sort())
    setExtraHandle('')
  }

  const reset = () => {
    setDraft(initial)
    setLimits(Object.fromEntries(LIMITS.map(([key, , , fallback]) => [key, String(initial[key] ?? fallback)])))
    setOverrides(JSON.stringify(initial.boards || {}, null, 2))
    setExtraHandle('')
    setHandleError(null)
    action.setError(null)
  }

  const save = (event) => {
    event.preventDefault()
    if (invalid || !dirty) return
    action.run(async () => {
      await api.put(url, {
        ...draft,
        ...Object.fromEntries(LIMITS.map(([key]) => [key, Number(limits[key])])),
        trustedHandles: draft.trustedHandles,
        boards: parsedOverrides,
      })
      toast('Agent policy saved')
      await onSaved()
    })
  }

  return (
    <form className="divide-y divide-line" onSubmit={save} noValidate>
      {/* 1. Who can send work */}
      <section className="space-y-4 px-4 py-4 sm:px-5" data-sw-policy-section="access">
        <SectionHeading
          icon={Users}
          title="Who can send work"
          description="People whose comments and board chat prompts are allowed to trigger an agent here."
        />

        <fieldset>
          <legend className="mb-1.5 flex items-center gap-1.5 text-ui font-medium text-fg">
            <span>Trusted roles</span>
            <InfoTip
              label="About trusted roles"
              content="Anyone with a checked role can send comments to this project's agents; guests are never trusted."
            />
          </legend>
          <div className="grid gap-2 sm:grid-cols-3">
            {['member', 'admin', 'owner'].map((role) => (
              <CheckToggle
                key={role}
                checked={draft.trustedRoles.includes(role)}
                onChange={(checked) =>
                  set('trustedRoles', checked ? [...draft.trustedRoles, role] : draft.trustedRoles.filter((item) => item !== role))
                }
              >
                {ROLE_LABEL[role] || role}
              </CheckToggle>
            ))}
          </div>
        </fieldset>

        <div>
          <div className="mb-1.5 flex items-center gap-1.5 text-ui font-medium text-fg">
            <span>Extra trusted people</span>
            <InfoTip
              label="About extra trusted people"
              content="Pick specific members whose comments can trigger an agent even when their role above is not checked."
            />
          </div>
          {members.length ? (
            <div className="flex flex-wrap gap-1.5" data-sw-policy-member-chips>
              {members.map((member) => {
                const lower = member.handle.toLowerCase()
                const byRole = draft.trustedRoles.includes(member.role)
                const explicit = draft.trustedHandles.includes(lower)
                const active = byRole || explicit
                return (
                  <button
                    key={member.userId}
                    type="button"
                    disabled={byRole}
                    aria-pressed={active}
                    onClick={() => toggleHandle(lower)}
                    data-sw-policy-member={lower}
                    className={cn(
                      'inline-flex min-h-9 items-center gap-1.5 rounded-full border px-3 text-xs font-medium transition-colors duration-(--motion-fast) ease-standard outline-none focus-visible:outline-2 focus-visible:outline-accent',
                      byRole
                        ? 'cursor-default border-line bg-surface-2/70 text-muted'
                        : explicit
                          ? 'border-accent/50 bg-accent/10 text-fg'
                          : 'border-line bg-surface text-fg hover:border-line-strong hover:bg-surface-2/50',
                    )}
                  >
                    <span
                      className={cn(
                        'inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full border',
                        byRole
                          ? 'border-line-strong bg-surface text-muted'
                          : explicit
                            ? 'border-accent bg-accent text-accent-fg'
                            : 'border-line bg-surface',
                      )}
                      aria-hidden="true"
                    >
                      {active ? <Check size={10} /> : null}
                    </span>
                    <span>{member.displayName}</span>
                    <span className="text-muted">@{member.handle}</span>
                    {byRole ? <span className="text-[10.5px] text-faint">· by role</span> : null}
                  </button>
                )
              })}
              {extraSavedHandles.map((handle) => (
                <button
                  key={handle}
                  type="button"
                  onClick={() => toggleHandle(handle)}
                  className="inline-flex min-h-9 items-center gap-1.5 rounded-full border border-accent/50 bg-accent/10 px-3 text-xs font-medium text-fg outline-none hover:bg-accent/15 focus-visible:outline-2 focus-visible:outline-accent"
                  data-sw-policy-extra-handle={handle}
                >
                  <span>@{handle}</span>
                  <X size={12} aria-hidden="true" className="text-muted" />
                </button>
              ))}
            </div>
          ) : null}
          <div className="mt-2.5 flex flex-wrap items-center gap-2">
            <Input
              size="touch"
              className="w-48 lg:h-8 lg:text-xs"
              value={extraHandle}
              onChange={(event) => {
                setExtraHandle(event.target.value)
                if (handleError) setHandleError(null)
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault()
                  addCustomHandle()
                }
              }}
              autoCapitalize="none"
              spellCheck={false}
              placeholder="Add handle (e.g. ada)"
              aria-label="Add trusted handle"
              data-sw-policy-add-handle-input
            />
            <Button
              type="button"
              size="touch"
              variant="secondary"
              className="lg:h-8 lg:text-xs"
              disabled={!extraHandle.trim()}
              onClick={addCustomHandle}
              data-sw-policy-add-handle
            >
              <Plus size={13} aria-hidden="true" /> Add handle
            </Button>
          </div>
          {handleError ? <p className="mt-1 text-xs text-bad">{handleError}</p> : null}
        </div>

        <CheckToggle
          checked={draft.approveNonAdmin}
          onChange={(checked) => set('approveNonAdmin', checked)}
          info="When on, comments sent to an agent by non-admin members wait for an admin or owner to approve before any agent runs."
        >
          An admin approves runs that other people ask for
        </CheckToggle>
      </section>

      {/* 2. Triggers & daily limits */}
      <section className="space-y-4 px-4 py-4 sm:px-5" data-sw-policy-section="limits">
        <SectionHeading
          icon={Gauge}
          title="Triggers &amp; daily limits"
          description="Control how comments wake agents up and cap daily volume across this project."
        />
        <div className="grid items-start gap-4 sm:grid-cols-3">
          {LIMITS.map(([key, label, max, , info]) => (
            <Field
              key={key}
              label={label}
              info={info}
              hint={key === 'dailyTurns' ? '0 pauses board chat.' : '0 pauses new runs.'}
              error={limitProblem(key, max)}
            >
              {(field) => (
                <Input
                  {...field}
                  size="touch"
                  type="number"
                  inputMode="numeric"
                  min="0"
                  max={max}
                  value={limits[key]}
                  onChange={(event) => setLimits({ ...limits, [key]: event.target.value })}
                />
              )}
            </Field>
          ))}
        </div>
        <CheckToggle
          checked={draft.onlyMentions}
          onChange={(checked) => set('onlyMentions', checked)}
          info="When on, agents ignore normal comments unless someone mentions @agent or clicks Send to agent."
        >
          Only comments that mention @agent
        </CheckToggle>
      </section>

      {/* 3. Safety & capabilities */}
      <section className="space-y-4 px-4 py-4 sm:px-5" data-sw-policy-section="safety">
        <SectionHeading
          icon={ShieldCheck}
          title="Safety &amp; capabilities"
          description="Narrow what connected agents may do in this project. Nothing here can widen what an agent's own machine allows."
        />
        <div className="space-y-2">
          <CheckToggle
            checked={draft.draftPr}
            onChange={(checked) => set('draftPr', checked)}
            info="When on, pull requests opened by an agent start as drafts so they cannot be merged until marked ready for review."
            data-sw-agent-draft-pr
          >
            Open agent pull requests as drafts
          </CheckToggle>
          <div className="grid gap-2 sm:grid-cols-2">
            <CheckToggle
              checked={draft.shell}
              onChange={(checked) => set('shell', checked)}
              info="Turn off to block connected agents from running shell commands in this project, even if their machine permits it."
              data-sw-agent-shell
            >
              <span className="inline-flex items-center gap-1.5">
                <Terminal size={14} aria-hidden="true" className="text-muted" /> Allow shell commands
              </span>
            </CheckToggle>
            <CheckToggle
              checked={draft.browser}
              onChange={(checked) => set('browser', checked)}
              info="Turn off to block connected agents from driving a browser during runs in this project."
              data-sw-agent-browser
            >
              <span className="inline-flex items-center gap-1.5">
                <Globe size={14} aria-hidden="true" className="text-muted" /> Allow browser actions
              </span>
            </CheckToggle>
          </div>
        </div>

        <fieldset>
          <legend className="mb-1.5 flex items-center gap-1.5 text-ui font-medium text-fg">
            <span>Maximum trust tier</span>
            <InfoTip
              label="About maximum trust tier"
              content="Caps the highest capability tier an agent can use in this project. Solo lets the agent's owner use their machine's full tier; Team and Open apply stricter sandboxes."
            />
          </legend>
          <div className="grid gap-2 sm:grid-cols-3" role="radiogroup" aria-label="Maximum trust tier" data-sw-agent-max-tier>
            {TIER_CHOICES.map(([value, title, detail]) => {
              const selected = draft.maxTier === value
              return (
                <button
                  key={value}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  onClick={() => set('maxTier', value)}
                  data-sw-agent-tier={value}
                  className={cn(
                    'flex flex-col rounded-lg border p-3 text-left transition-colors duration-(--motion-fast) ease-standard outline-none focus-visible:outline-2 focus-visible:outline-accent',
                    selected
                      ? 'border-accent bg-accent/8 text-fg'
                      : 'border-line bg-surface text-fg hover:border-line-strong hover:bg-surface-2/40',
                  )}
                >
                  <span className="flex items-center justify-between gap-2 text-xs font-semibold">
                    {title}
                    <span
                      className={cn(
                        'inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full border',
                        selected ? 'border-accent bg-accent text-accent-fg' : 'border-line bg-surface',
                      )}
                      aria-hidden="true"
                    >
                      {selected ? <Check size={10} /> : null}
                    </span>
                  </span>
                  <span className="mt-1 text-xs leading-relaxed text-muted">{detail}</span>
                </button>
              )
            })}
          </div>
        </fieldset>

        {showBoardOverrides ? (
          <Collapsible defaultOpen={Object.keys(initial.boards || {}).length > 0}>
            <CollapsibleTrigger className="-mx-2 w-auto" data-sw-agent-overrides-toggle>
              Advanced: different rules for one board
            </CollapsibleTrigger>
            <CollapsibleContent>
              <div className="pt-2">
                <Field
                  label="Per-board rules (JSON)"
                  info="Optional JSON map of board IDs to policy overrides when one board needs stricter limits or different trusted roles."
                  hint="Keyed by board id. Leave it as {} unless one board needs different rules from the project."
                  error={overridesProblem}
                >
                  {(field) => (
                    <Textarea
                      {...field}
                      size="touch"
                      className="font-mono lg:text-sm"
                      rows={4}
                      spellCheck={false}
                      value={overrides}
                      onChange={(event) => setOverrides(event.target.value)}
                    />
                  )}
                </Field>
              </div>
            </CollapsibleContent>
          </Collapsible>
        ) : null}
      </section>

      {/* Footer: rule reminder + Save/Reset */}
      <div className="space-y-3 bg-surface-2/25 px-4 py-4 sm:px-5">
        <Notice>Agents never act on guest comments or their own comments. Editing a comment clears its approval.</Notice>
        <FormError error={action.error} />
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            {dirty ? (
              <Badge tone="warn" data-sw-policy-dirty>
                Unsaved changes
              </Badge>
            ) : (
              <span className="text-xs text-muted">All changes saved</span>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {dirty ? (
              <Button type="button" size="touch" variant="ghost" className="lg:h-9" disabled={action.busy} onClick={reset}>
                Reset
              </Button>
            ) : null}
            <Tooltip content={invalid ? 'Fix the invalid limit or per-board JSON before saving.' : null}>
              <Button type="submit" size="touch" variant="default" className="lg:h-9" disabled={action.busy || invalid || !dirty}>
                {action.busy ? <Spinner /> : null} Save agent policy
              </Button>
            </Tooltip>
          </div>
        </div>
      </div>
    </form>
  )
}
