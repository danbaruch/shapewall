// A project's guardrails (stored as its agent policy): who may send work to
// an agent, the defaults each agent starts from (draft pull requests,
// mention-only) and the hard limits no agent here goes past (shell, browser,
// trust tier, project totals). Each agent's Manage page can only narrow
// these. The server checks and enforces all of it.

import { useEffect, useMemo, useState } from 'react'
import { ArrowUpRight, Check, ChevronDown, Globe, Lock, Search, ShieldCheck, SlidersHorizontal, Terminal, Users, X } from 'lucide-react'
import { Badge, Button, Collapsible, CollapsibleContent, CollapsibleTrigger, InfoTip, Input, Spinner, Textarea } from '../../components/ui'
import { cn } from '../../lib/utils'
import {
  Card,
  CheckToggle,
  ConfirmDialog,
  Field,
  FormError,
  INFO_TIP_TARGET,
  Loading,
  LoadError,
  Notice,
  SAVE_DISABLED,
} from '../components'
import { TIER_ALLOWS, TIER_DOCS_URL, TIER_IDS, TIER_NAME, TIER_PICKER_INFO } from '../lib/agent-limits'
import { ROLE_LABEL } from '../lib/format'
import { api, wsUrl } from '../lib/api'
import { currentHash, useLeaveGuard } from '../lib/router'
import { useAction, useLoad, useToast } from '../state'
import { useWorkspace } from './workspace'

// [key, label, the most, what an older server that does not send it means, tooltip]
// Project totals: every agent here together (an agent's own limit is set on its Manage page).
export const LIMITS = [
  [
    'dailyClaims',
    'Runs per day (UTC), project total',
    10000,
    50,
    'Comment fixes and background runs all agents here may start each UTC day, together. 0 pauses runs.',
  ],
  ['maxOpenClaims', 'Runs at once, project total', 100, 3, 'Comments all agents here may work on at the same time, together.'],
  // Chat with connected agents (`shapewall agent connect`).
  [
    'dailyTurns',
    'Chat turns per day (UTC), project total',
    100000,
    200,
    'Board chat replies all connected agents here may send each UTC day, together. 0 pauses chat.',
  ],
]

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

const DEFAULT_NORMALIZED = normalizePolicy({})

export function AgentPolicySection({ workspaceId, projectId, boards = [] }) {
  const { data } = useWorkspace()
  const url = wsUrl(workspaceId, `/projects/${projectId}/agent`)
  const [open, setOpen] = useState(() => currentHash() === '#agent-policy')
  const load = useLoad(url)
  useEffect(() => {
    const sync = () => {
      if (currentHash() === '#agent-policy') setOpen(true)
    }
    window.addEventListener('hashchange', sync)
    return () => window.removeEventListener('hashchange', sync)
  }, [])
  useEffect(() => {
    if (currentHash() !== '#agent-policy') return
    setOpen(true)
    document.getElementById('agent-policy')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }, [load.loading])
  const members = useMemo(() => (data?.members || []).filter((item) => ['member', 'admin', 'owner'].includes(item.role)), [data?.members])
  const isCustom = useMemo(() => {
    if (!load.data?.policy) return false
    return JSON.stringify(normalizePolicy(load.data.policy)) !== JSON.stringify(DEFAULT_NORMALIZED)
  }, [load.data?.policy])
  return (
    <Card id="agent-policy" className="scroll-mt-20" data-sw-agent-policy>
      <div className={cn('flex flex-wrap items-center justify-between gap-3 px-4 py-3.5 sm:px-5', open && 'border-b border-line')}>
        <div className="flex min-w-0 flex-1 items-start gap-2.5">
          <span className="mt-0.5 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-line bg-surface-2 text-muted">
            <ShieldCheck size={15} aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-semibold text-fg">Project guardrails</h2>
              {load.data ? (
                <Badge tone={isCustom ? 'accent' : 'neutral'} className="px-2 py-0.5 text-[11px] max-lg:text-xs">
                  {isCustom ? 'Customized' : 'Defaults'}
                </Badge>
              ) : null}
            </div>
            <p className="mt-0.5 text-xs text-muted">
              Who may send work to agents here, the defaults each agent starts from, and hard limits no agent here goes past. Each
              agent&apos;s Manage page can only narrow these.
            </p>
          </div>
        </div>
        <div className="sw-head-actions flex">
          <Button
            size="touch"
            variant="secondary"
            className="lg:h-8"
            aria-expanded={open}
            onClick={() => setOpen((value) => !value)}
            data-sw-project-guardrails-toggle
          >
            {open ? 'Hide' : 'Configure'}
            <ChevronDown size={14} aria-hidden="true" className={cn('transition-transform', open && 'rotate-180')} />
          </Button>
        </div>
      </div>
      {open ? (
        load.loading ? (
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
        ) : null
      ) : null}
    </Card>
  )
}

function SectionHeading({ icon: Icon, title, description, children }) {
  return (
    <div className="mb-3">
      <h3 className="flex items-center gap-1.5 text-sm font-semibold text-fg">
        <Icon size={15} aria-hidden="true" className="text-accent" />
        {title}
      </h3>
      {description ? <p className="mt-0.5 text-xs text-muted">{description}</p> : null}
      {children}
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
  const [memberFilter, setMemberFilter] = useState('')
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
  // Leaving for another tab or page with edits not saved asks first, as the notification settings do.
  useLeaveGuard(dirty, 'Your guardrail changes are not saved. Leave without saving them?')

  const memberHandles = useMemo(() => new Set(members.map((m) => m.handle.toLowerCase())), [members])
  const uncoveredMembers = useMemo(
    () => members.filter((member) => !draft.trustedRoles.includes(member.role)),
    [members, draft.trustedRoles],
  )
  const shownMembers = useMemo(() => {
    const q = memberFilter.trim().toLowerCase()
    if (!q) return uncoveredMembers
    return uncoveredMembers.filter((m) => m.displayName.toLowerCase().includes(q) || m.handle.toLowerCase().includes(q))
  }, [uncoveredMembers, memberFilter])
  const extraSavedHandles = useMemo(() => draft.trustedHandles.filter((h) => !memberHandles.has(h)), [draft.trustedHandles, memberHandles])
  const showBoardOverrides = boards.length > 1 || Object.keys(initial.boards || {}).length > 0

  const toggleHandle = (handle) => {
    const lower = handle.toLowerCase()
    const exists = draft.trustedHandles.includes(lower)
    set('trustedHandles', exists ? draft.trustedHandles.filter((item) => item !== lower) : [...draft.trustedHandles, lower].sort())
  }

  const reset = () => {
    setDraft(initial)
    setLimits(Object.fromEntries(LIMITS.map(([key, , , fallback]) => [key, String(initial[key] ?? fallback)])))
    setOverrides(JSON.stringify(initial.boards || {}, null, 2))
    setMemberFilter('')
    action.setError(null)
  }

  // P-17: no role and nobody named: no one can send work to an agent here.
  const nobody = draft.trustedRoles.length === 0 && draft.trustedHandles.length === 0
  const [confirmNobody, setConfirmNobody] = useState(false)

  const put = () =>
    action.run(async () => {
      await api.put(url, {
        ...draft,
        ...Object.fromEntries(LIMITS.map(([key]) => [key, Number(limits[key])])),
        trustedHandles: draft.trustedHandles,
        boards: parsedOverrides,
      })
      setConfirmNobody(false)
      toast('Guardrails saved')
      await onSaved()
    })

  const save = (event) => {
    event.preventDefault()
    if (invalid || !dirty) return
    if (nobody) {
      setConfirmNobody(true)
      return
    }
    put()
  }

  return (
    <>
      <form className="divide-y divide-line" onSubmit={save} noValidate>
        {/* 1. Who can send work */}
        <section className="space-y-4 px-4 py-4 sm:px-5" data-sw-policy-section="access">
          <SectionHeading
            icon={Users}
            title="Who can send work"
            description="People whose comments and board chat prompts may reach an agent here. Each agent can narrow this to fewer people."
          />

          <fieldset>
            <legend className="mb-1.5 flex items-center gap-1.5 text-ui font-medium text-fg">
              <span>Trusted roles</span>
              <InfoTip
                label="About trusted roles"
                className={INFO_TIP_TARGET}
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
                  data-sw-policy-role={role}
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
                className={INFO_TIP_TARGET}
                content="Pick specific workspace members whose comments can trigger an agent even when their role above is not checked."
              />
            </div>
            {uncoveredMembers.length > 8 ? (
              <Input
                icon={Search}
                size="touch"
                className="mb-2 max-w-xs lg:h-8 lg:text-xs"
                value={memberFilter}
                onChange={(event) => setMemberFilter(event.target.value)}
                placeholder="Filter workspace members"
                aria-label="Filter workspace members"
              />
            ) : null}
            {uncoveredMembers.length || extraSavedHandles.length ? (
              <div className="flex flex-wrap gap-1.5" data-sw-policy-member-chips>
                {shownMembers.map((member) => {
                  const lower = member.handle.toLowerCase()
                  const explicit = draft.trustedHandles.includes(lower)
                  return (
                    <button
                      key={member.userId}
                      type="button"
                      aria-pressed={explicit}
                      onClick={() => toggleHandle(lower)}
                      data-sw-policy-member={lower}
                      className={cn(
                        'inline-flex min-h-11 items-center gap-1.5 rounded-full border px-3 text-xs font-medium lg:min-h-9 transition-colors duration-(--motion-fast) ease-standard outline-none focus-visible:outline-2 focus-visible:outline-accent',
                        explicit
                          ? 'border-accent/50 bg-accent/10 text-fg'
                          : 'border-line bg-surface text-fg hover:border-line-strong hover:bg-surface-2/50',
                      )}
                    >
                      <span
                        className={cn(
                          'inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full border',
                          explicit ? 'border-accent bg-accent text-accent-fg' : 'border-line bg-surface',
                        )}
                        aria-hidden="true"
                      >
                        {explicit ? <Check size={10} /> : null}
                      </span>
                      <span>{member.displayName}</span>
                      <span className="text-muted">@{member.handle}</span>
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
                    <span className="text-[10.5px] max-lg:text-xs text-muted">· left</span>
                    <X size={12} aria-hidden="true" className="text-muted" />
                  </button>
                ))}
              </div>
            ) : (
              <p className="text-xs text-muted" data-sw-policy-all-covered>
                Everyone in the workspace is already covered by Trusted roles above.
              </p>
            )}
          </div>

          {nobody ? (
            <Notice tone="warn" title="Nobody can send work to an agent here" data-sw-policy-nobody>
              No role is checked and no person is picked, so no comment or chat prompt will reach an agent in this project. Check a role or
              pick a person, unless that is what you want.
            </Notice>
          ) : null}

          <CheckToggle
            checked={draft.approveNonAdmin}
            onChange={(checked) => set('approveNonAdmin', checked)}
            info="When on, comments sent to an agent by non-admin members wait for an admin or owner to approve before any agent runs."
          >
            An admin approves runs that other people ask for
          </CheckToggle>
        </section>

        {/* 2. Defaults: where each agent starts; its Manage page can change them. */}
        <section className="space-y-3 px-4 py-4 sm:px-5" data-sw-policy-section="defaults">
          <SectionHeading
            icon={SlidersHorizontal}
            title="Defaults"
            description="Where each agent here starts. An agent's Manage page can change these for that agent."
          />
          <div className="grid gap-2 sm:grid-cols-2">
            <CheckToggle
              checked={draft.draftPr}
              onChange={(checked) => set('draftPr', checked)}
              info="When on, pull requests opened by an agent start as drafts, so they cannot be merged until someone marks them ready for review."
              note="In the repository each agent's machine pushes to."
              data-sw-agent-draft-pr
            >
              Agent pull requests start as drafts
            </CheckToggle>
            <CheckToggle
              checked={draft.onlyMentions}
              onChange={(checked) => set('onlyMentions', checked)}
              info="When on, agents ignore normal comments unless someone mentions @agent or clicks Send to agent."
              data-sw-agent-only-mentions
            >
              Only comments that mention @agent
            </CheckToggle>
          </div>
        </section>

        {/* 3. Hard limits: no agent here goes past these. */}
        <section className="space-y-4 px-4 py-4 sm:px-5" data-sw-policy-section="safety">
          <SectionHeading
            icon={Lock}
            title="Hard limits"
            description="No agent here goes past these, whatever its own settings say. They only take away: nothing here adds what an agent's machine does not allow."
          />
          <div className="grid gap-2 sm:grid-cols-2">
            <CheckToggle
              checked={draft.shell}
              onChange={(checked) => set('shell', checked)}
              info="Off blocks shell and named commands for every agent here. On leaves it to each agent's own settings and machine."
              note={draft.shell ? "Allowed here. Each agent's machine still decides." : 'Off for every agent here.'}
              data-sw-agent-shell
            >
              <span className="inline-flex items-center gap-1.5">
                <Terminal size={14} aria-hidden="true" className="text-muted" /> Shell commands allowed
              </span>
            </CheckToggle>
            <CheckToggle
              checked={draft.browser}
              onChange={(checked) => set('browser', checked)}
              info="Off blocks the agents' browser here. On leaves it to each agent's own settings and machine."
              note={draft.browser ? "Allowed here. Each agent's machine still decides." : 'Off for every agent here.'}
              data-sw-agent-browser
            >
              <span className="inline-flex items-center gap-1.5">
                <Globe size={14} aria-hidden="true" className="text-muted" /> Browser allowed
              </span>
            </CheckToggle>
          </div>

          <fieldset>
            <legend className="mb-1.5 flex flex-wrap items-center gap-1.5 text-ui font-medium text-fg">
              <span>Maximum trust tier</span>
              <InfoTip label="About maximum trust tier" className={INFO_TIP_TARGET} content={TIER_PICKER_INFO} />
              <a
                href={TIER_DOCS_URL}
                target="_blank"
                rel="noreferrer"
                className="inline-flex min-h-11 items-center gap-1 text-xs font-normal text-accent underline-offset-2 hover:underline lg:min-h-6"
                data-sw-tier-docs
              >
                Compare the tiers <ArrowUpRight size={12} aria-hidden="true" />
              </a>
            </legend>
            <div className="grid gap-2 sm:grid-cols-3" role="radiogroup" aria-label="Maximum trust tier" data-sw-agent-max-tier>
              {TIER_IDS.map((value) => {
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
                      {TIER_NAME[value]}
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
                    <span className="mt-1 text-xs leading-relaxed text-muted">{TIER_ALLOWS[value]}</span>
                  </button>
                )
              })}
            </div>
          </fieldset>

          <div className="grid items-start gap-4 sm:grid-cols-3" data-sw-policy-limits>
            {LIMITS.map(([key, label, max, , info]) => (
              <Field
                key={key}
                label={label}
                info={info}
                hint={key === 'dailyTurns' ? '0 pauses board chat.' : key === 'dailyClaims' ? '0 pauses new runs.' : null}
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
                    data-sw-policy-limit={key}
                  />
                )}
              </Field>
            ))}
          </div>

          {showBoardOverrides ? (
            <Collapsible defaultOpen={Object.keys(initial.boards || {}).length > 0}>
              <CollapsibleTrigger className="-mx-2 w-auto" data-sw-agent-overrides-toggle>
                Advanced: different rules for one board
              </CollapsibleTrigger>
              <CollapsibleContent>
                <div className="pt-2">
                  <Field
                    label="Per-board rules (JSON)"
                    info="Optional JSON map of board IDs to rule changes, when one board needs stricter limits or different trusted roles."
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
              {invalid ? (
                <span className="text-xs text-bad" data-sw-policy-invalid>
                  Fix the highlighted field to save.
                </span>
              ) : dirty ? (
                <Badge tone="warn" data-sw-policy-dirty>
                  Unsaved changes
                </Badge>
              ) : (
                <span className="text-xs text-muted">All changes saved</span>
              )}
            </div>
            {/* ml-auto: wrapped under the status on a phone, the buttons still sit on the right like every form's. */}
            <div className="ml-auto flex flex-wrap items-center gap-2">
              {dirty ? (
                <Button type="button" size="touch" variant="secondary" className="lg:h-9" disabled={action.busy} onClick={reset}>
                  Reset
                </Button>
              ) : null}
              <Button
                type="submit"
                size="touch"
                variant="default"
                className={cn('lg:h-9', SAVE_DISABLED)}
                disabled={action.busy || invalid || !dirty}
              >
                {action.busy && !confirmNobody ? <Spinner /> : null} Save guardrails
              </Button>
            </div>
          </div>
        </div>
      </form>
      <ConfirmDialog
        open={confirmNobody}
        onClose={() => setConfirmNobody(false)}
        title="Save with nobody able to send work?"
        confirmLabel="Save guardrails"
        busy={action.busy}
        error={action.error}
        onConfirm={put}
      >
        <p data-sw-policy-nobody-confirm>
          No role is checked and no person is picked. Once saved, no comment or chat prompt reaches an agent in this project until someone
          changes these guardrails.
        </p>
      </ConfirmDialog>
    </>
  )
}
