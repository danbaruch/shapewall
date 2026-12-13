// API tokens: what each one can do, who made it (and whether they left;
// such a token is inactive), when it was last used. Tokens are shown once, when made.

import { useMemo, useState } from 'react'
import { AlertTriangle, Bot, FolderKanban, KeyRound, Pencil, Plus, Terminal } from 'lucide-react'
import {
  Badge,
  Button,
  Dialog,
  EmptyState,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Spinner,
  TapTip,
  Toggle,
  ToggleGroup,
  Tooltip,
} from '../../components/ui'
import {
  Card,
  CardHeader,
  ConfirmDialog,
  CopyField,
  Field,
  FormError,
  LoadError,
  Loading,
  Notice,
  PageHeader,
  SecretResultDialog,
  ShownOnceNotice,
  Time,
  useSecretResult,
} from '../components'
import { api, serverOrigin, wsUrl } from '../lib/api'
import { SCOPES } from '../lib/format'
import { Link } from '../lib/router'
import { useAction, useLoad, useToast } from '../state'
import { useWorkspace } from './workspace'

const STATUS_TONE = { active: 'ok', inactive: 'warn', revoked: 'neutral', expired: 'neutral' }
const STATUS_LABEL = { inactive: 'Inactive', revoked: 'Revoked', expired: 'Expired' }
// What a new token starts with. Each one is a toggle in the dialog, so what
// is pressed is exactly what the token gets.
const DEFAULT_SCOPES = ['read', 'reply', 'status', 'resolve']
const EXPIRY = [
  ['never', 'No expiry', null],
  ['30', '30 days', 30],
  ['90', '90 days', 90],
  ['365', '1 year', 365],
]

export function TokensSection() {
  const { workspaceId, data } = useWorkspace()
  const tokens = useLoad(wsUrl(workspaceId, '/tokens'))
  const [filter, setFilter] = useState('active')
  const [creating, setCreating] = useState(false)
  const list = tokens.data?.tokens || []
  // Active, Stopped (its maker is no longer an admin: it works again if they
  // come back), Ended (revoked or expired, for good), All.
  const group = (item) => (item.status === 'active' ? 'active' : item.status === 'inactive' ? 'inactive' : 'ended')
  const shown = list.filter((item) => filter === 'all' || group(item) === filter)
  const count = (id) => (counted ? list.filter((item) => group(item) === id).length : undefined)
  // A token works only while its maker is an admin here: these stopped.
  const orphans = list.filter((item) => item.status === 'inactive')
  const counted = Boolean(tokens.data) && !tokens.error
  return (
    <>
      <PageHeader
        title="API tokens"
        badge={
          <Badge tone="neutral">
            <FolderKanban size={11} aria-hidden="true" /> Across projects
          </Badge>
        }
        description="API tokens belong to individual projects. Open a project's API tokens tab to manage tokens in context, or review tokens across projects here."
        actions={
          <Button
            variant="default"
            size="touch"
            onClick={() => setCreating(true)}
            className="lg:h-9"
            disabled={!data.projects.length}
            data-sw-new-token
          >
            <Plus size={16} aria-hidden="true" /> New token
          </Button>
        }
      />
      {orphans.length ? (
        <Notice
          tone="warn"
          className="mb-4"
          title={`${orphans.length} ${orphans.length === 1 ? 'token stopped' : 'tokens stopped'} working`}
        >
          {orphans.length === 1 ? 'It was' : 'They were'} made by someone who is no longer an admin or owner here, and{' '}
          {orphans.length === 1 ? 'works' : 'work'} again only if they come back as one. Revoke{' '}
          {orphans.length === 1 ? 'it, and make a new one' : 'them, and make new ones'} where needed.
        </Notice>
      ) : null}
      <div className="mb-3">
        <ToggleGroup
          label="Show tokens"
          value={filter}
          onChange={setFilter}
          className="w-full sm:inline-flex sm:w-auto"
          itemClassName="h-11 px-3 lg:h-8"
          options={[
            // Counts on every option, so "Stopped" matches the notice above;
            // none while the list has not loaded (a count of 0 would be a claim).
            { id: 'active', label: 'Active', count: count('active') },
            ...(orphans.length ? [{ id: 'inactive', label: 'Stopped', count: count('inactive') }] : []),
            { id: 'ended', label: 'Revoked or expired', count: count('ended') },
            { id: 'all', label: 'All', count: counted ? list.length : undefined },
          ]}
        />
      </div>
      <Card>
        {tokens.loading ? <Loading /> : null}
        {tokens.error ? (
          <div className="p-4">
            <LoadError error={tokens.error} onRetry={tokens.reload} />
          </div>
        ) : null}
        {!tokens.loading && !tokens.error ? (
          shown.length ? (
            <TokenList tokens={shown} onChanged={tokens.reload} showProject />
          ) : (
            <EmptyState icon={KeyRound} title={filter === 'active' ? 'No active tokens' : 'Nothing here'}>
              {data.projects.length
                ? 'Make a token for a project to push captures or let an agent read comments.'
                : 'Create a project first.'}
            </EmptyState>
          )
        ) : null}
      </Card>
      <ClaimTokens onChanged={tokens.reload} />
      <CreateToken open={creating} onClose={() => setCreating(false)} projects={data.projects} onCreated={tokens.reload} />
    </>
  )
}

// Tokens that may take comments (the claim scope) but are not listed as
// agents: made by an older Shapewall and not used since, or hidden after
// 90 days without activity (src/hosted/agents.js). Nothing was deleted:
// make one an agent again, or take its claim access away.
function ClaimTokens({ onChanged }) {
  const { workspaceId } = useWorkspace()
  const load = useLoad(wsUrl(workspaceId, '/claim-tokens'))
  const action = useAction()
  const toast = useToast()
  // Removing claim access asks first (W-03): the token stops taking work, and nothing here gives it back.
  const [removing, setRemoving] = useState(null)
  const list = load.data?.tokens || []
  if (!list.length) return null
  const base = (token) => wsUrl(workspaceId, `/projects/${token.projectId}/claim-tokens/${token.id}`)
  const run = (token, kind) =>
    action.run(async () => {
      if (kind === 'agent') await api.post(`${base(token)}/agent`, {})
      else await api.delete(`${base(token)}/claim`)
      toast(kind === 'agent' ? `${token.name} is an agent again` : `${token.name} no longer takes comments`)
      setRemoving(null)
      await load.reload()
      await onChanged?.()
    })
  return (
    <Card className="mt-5" data-sw-claim-tokens>
      <CardHeader
        icon={Bot}
        title="Has agent access (claim)"
        description="These tokens can take comments to work on but are not listed as agents: an older version of Shapewall made them, or they were hidden after 90 days without use. Nothing was deleted."
      />
      <ul className="divide-y divide-line">
        {list.map((token) => (
          <li
            key={token.id}
            className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3 text-sm sm:px-5"
            data-sw-claim-token={token.name}
          >
            <div className="min-w-0 flex-[1_1_14rem]">
              <p className="truncate font-medium text-fg">{token.name}</p>
              <p className="truncate text-xs text-muted">
                {token.projectName} · <code className="font-mono">{token.prefix}</code> ·{' '}
                {token.lastUsedAt ? <Time value={token.lastUsedAt} prefix="last used " /> : 'never used'}
              </p>
            </div>
            <div className="flex flex-wrap gap-1.5">
              <Button
                size="touch"
                className="lg:h-8"
                disabled={action.busy}
                onClick={() => run(token, 'agent')}
                data-sw-claim-make={token.name}
              >
                Make this an agent
              </Button>
              <Button
                size="touch"
                variant="secondary"
                className="lg:h-8"
                disabled={action.busy}
                onClick={() => {
                  action.setError(null)
                  setRemoving(token)
                }}
                data-sw-claim-remove={token.name}
              >
                Remove claim access
              </Button>
            </div>
          </li>
        ))}
      </ul>
      <div className="px-4 pb-3 sm:px-5">
        <FormError error={removing ? null : action.error} />
      </div>
      <ConfirmDialog
        open={Boolean(removing)}
        onClose={() => setRemoving(null)}
        title={`Remove claim access from ${removing?.name || 'this token'}?`}
        confirmLabel="Remove claim access"
        tone="danger"
        busy={action.busy}
        error={action.error}
        onConfirm={() => run(removing, 'remove')}
      >
        <p>
          Whatever uses this token can no longer pick up comments to work on. Its other permissions stay as they are. To let it take
          comments again, make a new token.
        </p>
      </ConfirmDialog>
    </Card>
  )
}

const SCOPE_TIP = {
  read: 'Read pages, comments, screenshots, and live HTML in this project.',
  reply: 'Post replies to comments as an agent.',
  status: "Update a comment's agent status (in progress, done, or needs a person).",
  claim: 'Pick up and work on comments sent to an agent.',
  resolve: 'Resolve and reopen comment threads.',
  push: 'Upload board captures and screenshots to this project.',
  import: 'One-time permission to import comments from a local board.',
}

const TOKEN_STATUS_TIP = {
  inactive: 'Paused because the person who created this token is no longer an admin or owner here.',
  revoked: 'Permanently cancelled; anything using this token is rejected.',
  expired: 'Passed its expiration date and can no longer authenticate.',
}

export function ScopeBadges({ scopes }) {
  return (
    <span className="flex flex-wrap gap-1">
      {scopes.map((scope) => (
        <TapTip key={scope} content={SCOPE_TIP[scope] || null}>
          <Badge tone={scope === 'push' ? 'warn' : 'neutral'} className="px-1.5 py-0.5 text-[11px] max-lg:text-xs">
            {scope}
          </Badge>
        </TapTip>
      ))}
    </span>
  )
}

export function TokenList({ tokens, onChanged, showProject = false }) {
  const { workspaceId } = useWorkspace()
  const toast = useToast()
  const [revoking, setRevoking] = useState(null)
  const revoke = useAction()
  // { token, name }: the token being renamed and what is typed.
  const [renaming, setRenaming] = useState(null)
  const rename = useAction()
  const renamed = renaming?.name.trim() || ''
  const saveName = () =>
    rename.run(async () => {
      await api.patch(wsUrl(workspaceId, `/projects/${renaming.token.projectId}/tokens/${renaming.token.id}`), { name: renamed })
      setRenaming(null)
      toast('Token renamed')
      await onChanged()
    })
  return (
    <>
      <ul className="divide-y divide-line" data-sw-token-list>
        {tokens.map((token) => (
          <li
            key={token.id}
            // A phone stacks the row; its last line holds the use and expiry on the left and the buttons on the right.
            className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2.5 px-4 py-3.5 sm:px-5 md:grid-cols-[minmax(0,2.5fr)_minmax(0,0.85fr)_minmax(0,0.9fr)_14.5rem]"
            data-sw-token={token.name}
          >
            <div className="col-span-2 min-w-0 md:col-span-1">
              <div className="flex flex-wrap items-center gap-2">
                <p className="truncate text-sm font-medium text-fg">{token.name}</p>
                <code className="shrink-0 rounded bg-surface-2 px-1.5 py-0.5 font-mono text-[11px] max-lg:text-xs text-muted">
                  {token.prefix}…
                </code>
                {token.agent ? (
                  // P-18: a connected agent uses this token; it is managed as that agent.
                  <Badge tone="accent" className="px-2 py-0.5 text-[11px] max-lg:text-xs" data-sw-token-agent={token.agent.name}>
                    <Bot size={10} aria-hidden="true" /> Agent: {token.agent.name}
                  </Badge>
                ) : token.unlisted ? (
                  // P-30: may take comments, but is not listed as an agent (see the Agents tab).
                  <TapTip content="This token may take comments sent to an agent, but is not listed in the Agents tab: an older Shapewall made it, or nothing was heard from it in 90 days.">
                    <Badge tone="warn" className="px-2 py-0.5 text-[11px] max-lg:text-xs" data-sw-token-unlisted>
                      <Bot size={10} aria-hidden="true" /> Agent access, not listed
                    </Badge>
                  </TapTip>
                ) : null}
                {token.status !== 'active' ? (
                  <TapTip content={TOKEN_STATUS_TIP[token.status] || null}>
                    <Badge tone={STATUS_TONE[token.status]} className="px-2 py-0.5 text-[11px] max-lg:text-xs">
                      {STATUS_LABEL[token.status] || token.status}
                    </Badge>
                  </TapTip>
                ) : null}
              </div>
              <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-muted">
                {showProject ? <span className="font-medium text-fg">{token.projectName}</span> : null}
                <ScopeBadges scopes={token.scopes} />
              </div>
            </div>
            <div className="col-span-2 text-xs text-muted max-md:flex max-md:flex-wrap max-md:gap-x-1.5 md:col-span-1">
              <p>
                By {token.createdBy ? token.createdBy.displayName || `@${token.createdBy.handle}` : 'unknown'}{' '}
                {token.createdBy?.left ? (
                  <TapTip content="Tokens stop working when their creator leaves the workspace; revoke and replace it.">
                    <Badge tone="warn" className="ml-1 px-1.5 py-0.5 text-[10.5px] max-lg:text-xs" data-sw-token-orphan>
                      <AlertTriangle size={10} aria-hidden="true" /> Left the workspace
                    </Badge>
                  </TapTip>
                ) : token.status === 'inactive' ? (
                  <TapTip content="Tokens only work while their creator holds the admin or owner role.">
                    <Badge tone="warn" className="ml-1 px-1.5 py-0.5 text-[10.5px] max-lg:text-xs" data-sw-token-orphan>
                      <AlertTriangle size={10} aria-hidden="true" /> No longer an admin
                    </Badge>
                  </TapTip>
                ) : null}
              </p>
              <p className="mt-0.5 max-md:mt-0 max-md:before:mr-1.5 max-md:before:content-['·']">
                <Time value={token.createdAt} prefix="Made " />
              </p>
            </div>
            {/* Two short lines everywhere: on a phone one line wrapped with a stray dot. */}
            <div className="col-span-2 text-xs text-muted md:col-span-1">
              <p>{token.lastUsedAt ? <Time value={token.lastUsedAt} prefix="Last used " /> : 'Never used'}</p>
              <p className="mt-0.5">
                {/* A revoked token says when it stopped, not when it would have expired. */}
                {token.status === 'revoked' && token.revokedAt ? (
                  <Time value={token.revokedAt} prefix="Revoked " />
                ) : token.expiresAt ? (
                  <Time value={token.expiresAt} prefix={token.status === 'expired' ? 'Expired ' : 'Expires '} />
                ) : (
                  'No expiry'
                )}
              </p>
            </div>
            {/* On a phone the buttons get a line of their own, under the dates. */}
            <div className="col-span-2 flex flex-wrap gap-2 md:col-span-1 md:justify-end md:gap-1.5" data-sw-token-actions>
              {token.agent && (token.status === 'active' || token.status === 'inactive') ? (
                <Button asChild size="touch" className="lg:h-8">
                  <Link
                    to={`/w/${workspaceId}/projects/${token.projectId}?tab=agents&agent=${token.agent.id}`}
                    data-sw-token-manage-agent={token.agent.name}
                  >
                    <Bot size={13} aria-hidden="true" /> Manage agent
                  </Link>
                </Button>
              ) : token.status === 'active' || token.status === 'inactive' ? (
                <Button
                  size="touch"
                  onClick={() => {
                    rename.setError(null)
                    setRenaming({ token, name: token.name })
                  }}
                  className="lg:h-8"
                  data-sw-rename-token={token.name}
                >
                  <Pencil size={13} aria-hidden="true" /> Rename
                </Button>
              ) : null}
              {token.status === 'active' || token.status === 'inactive' ? (
                <Button
                  size="touch"
                  variant="danger"
                  onClick={() => {
                    revoke.setError(null)
                    setRevoking(token)
                  }}
                  className="max-lg:border max-lg:border-line lg:h-8"
                  data-sw-revoke-token={token.name}
                >
                  Revoke
                </Button>
              ) : null}
            </div>
          </li>
        ))}
      </ul>
      <ConfirmDialog
        open={Boolean(revoking)}
        onClose={() => setRevoking(null)}
        title={revoking?.agent ? `Revoke "${revoking.name}" and disconnect ${revoking.agent.name}?` : `Revoke "${revoking?.name}"?`}
        confirmLabel={revoking?.agent ? 'Revoke and disconnect' : 'Revoke token'}
        tone="danger"
        busy={revoke.busy}
        error={revoke.error}
        onConfirm={() =>
          revoke.run(async () => {
            await api.delete(wsUrl(workspaceId, `/projects/${revoking.projectId}/tokens/${revoking.id}`))
            setRevoking(null)
            toast('Token revoked')
            await onChanged()
          })
        }
      >
        {revoking?.agent ? (
          <p data-sw-revoke-token-agent={revoking.agent.name}>
            This is the token of the agent <strong className="font-medium text-fg">{revoking.agent.name}</strong>. It disconnects at once,
            and what it was working on and what waited for it go to any agent. Anything else using the token stops too. This cannot be
            undone: connect the agent again with a new token.
          </p>
        ) : (
          <p>Anything using it (CI, an agent, a teammate's machine) stops working at once. This cannot be undone.</p>
        )}
      </ConfirmDialog>
      <Dialog
        open={Boolean(renaming)}
        onClose={() => (rename.busy ? null : setRenaming(null))}
        title="Rename token"
        description="An agent that uses this token signs its replies with this name."
        wrapDescription
        footer={
          <>
            <Button size="touch" className="lg:h-9" onClick={() => setRenaming(null)} disabled={rename.busy}>
              Cancel
            </Button>
            <Button
              size="touch"
              variant="default"
              className="lg:h-9"
              onClick={saveName}
              disabled={rename.busy || !renamed || renamed === renaming?.token.name}
              data-sw-rename-token-save
            >
              {rename.busy ? 'Saving...' : 'Save'}
            </Button>
          </>
        }
      >
        <form
          className="space-y-2 p-5"
          onSubmit={(event) => {
            event.preventDefault()
            if (renamed && renamed !== renaming?.token.name && !rename.busy) saveName()
          }}
        >
          <label htmlFor="sw-rename-token" className="block text-xs font-medium text-fg">
            Name
          </label>
          <Input
            id="sw-rename-token"
            size="touch"
            className="lg:h-9"
            value={renaming?.name || ''}
            maxLength={60}
            onChange={(event) => setRenaming((current) => (current ? { ...current, name: event.target.value } : current))}
            data-sw-rename-token-input
          />
          <p className="text-xs text-muted">
            What it already wrote keeps the old name. The token itself, its scopes and its expiry do not change.
          </p>
          {rename.error ? (
            <p className="text-sm text-bad" role="alert">
              {rename.error}
            </p>
          ) : null}
        </form>
      </Dialog>
    </>
  )
}

// `defaultScopes`: what a new token starts with (the Agents page starts with
// the scopes an agent needs).
export function CreateToken({ open, onClose, projects, projectId = null, onCreated, defaultScopes = DEFAULT_SCOPES }) {
  const { workspaceId } = useWorkspace()
  const [project, setProject] = useState(projectId || '')
  const [name, setName] = useState('')
  const [scopes, setScopes] = useState(defaultScopes)
  const [expiry, setExpiry] = useState('90')
  const { run, busy, error, setError } = useAction()
  const [result, setResult] = useSecretResult(open, () => {
    setProject(projectId || projects[0]?.id || '')
    setName('')
    setScopes(defaultScopes)
    setExpiry('90')
    setError(null)
  })
  const toggle = (scope) => setScopes((list) => (list.includes(scope) ? list.filter((item) => item !== scope) : [...list, scope]))
  const projectName = useMemo(() => projects.find((item) => item.id === project)?.name, [projects, project])
  // What still stands between the form and Create, in words; null when it is ready.
  const notReady = !project
    ? 'Pick a project first.'
    : !name.trim()
      ? 'Enter a name for this token.'
      : !scopes.length
        ? 'Select at least one scope.'
        : null
  const create = (event) => {
    event.preventDefault()
    if (busy || !project || !name.trim() || !scopes.length) return
    run(async () => {
      const days = EXPIRY.find(([id]) => id === expiry)[2]
      const made = await api.post(wsUrl(workspaceId, `/projects/${project}/tokens`), {
        name,
        scopes,
        ...(days ? { expiresInDays: days } : {}),
      })
      setResult(made)
      await onCreated?.()
    })
  }
  return (
    <SecretResultDialog
      open={open}
      onClose={onClose}
      busy={busy}
      result={result}
      title="New API token"
      resultTitle="Token created"
      doneProps={{ 'data-sw-token-done': true }}
      renderResult={(made) => (
        <>
          <ShownOnceNotice>
            Store it as SHAPEWALL_TOKEN in an environment variable or your CI secrets, never in a repository.
          </ShownOnceNotice>
          <CopyField value={made.token} testId="token" />
          {scopes.includes('push') ? (
            <div>
              <p className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-muted">
                <Terminal size={13} aria-hidden="true" /> Push from your project folder (this command includes the token)
              </p>
              <CopyField value={`SHAPEWALL_TOKEN=${made.token} shapewall push --remote ${serverOrigin()}`} testId="token-command" />
              <p className="mt-2 text-xs text-muted">
                On your own machine, <code className="font-mono text-fg">shapewall login --remote {serverOrigin()}</code> makes and stores a
                token for you instead.
              </p>
            </div>
          ) : scopes.includes('claim') ? (
            <div>
              <p className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-muted">
                <Terminal size={13} aria-hidden="true" /> Use this token with a watcher on a machine that has the code
              </p>
              <CopyField
                value={`SHAPEWALL_TOKEN=${made.token} shapewall watch --remote ${serverOrigin()} --exec "<your agent command>"`}
                testId="token-command"
              />
            </div>
          ) : null}
        </>
      )}
    >
      {
        <form onSubmit={create} className="space-y-4 px-5 py-4">
          {projectId ? null : (
            <Field label="Project">
              {(props) => (
                <Select value={project} onValueChange={setProject}>
                  <SelectTrigger size="touch" className="w-full" {...props} data-sw-token-project>
                    <SelectValue placeholder="Pick a project" />
                  </SelectTrigger>
                  <SelectContent>
                    {projects.map((item) => (
                      <SelectItem key={item.id} value={item.id}>
                        {item.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            </Field>
          )}
          <Field label="Name" hint="Where it is used, like GitHub Actions or Ada's agent.">
            {(props) => (
              <Input
                {...props}
                size="touch"
                value={name}
                onChange={(event) => setName(event.target.value)}
                maxLength={60}
                placeholder="CI"
                data-sw-token-name
              />
            )}
          </Field>
          <fieldset>
            <legend className="mb-1.5 block text-[13px] font-medium text-fg">
              What it can do{projectName ? ` in ${projectName}` : ''}
            </legend>
            <div className="grid gap-2 sm:grid-cols-2">
              {SCOPES.map(([id, label, hint]) => (
                <Toggle
                  key={id}
                  pressed={scopes.includes(id)}
                  onPressedChange={() => toggle(id)}
                  size="touch"
                  className="h-auto min-h-11 w-full flex-col items-start justify-center gap-0 px-3 py-2 text-left whitespace-normal"
                  data-sw-scope={id}
                >
                  <span className="text-sm font-medium text-fg">{label}</span>
                  <span className="text-xs font-normal text-muted">{hint}</span>
                </Toggle>
              ))}
            </div>
          </fieldset>
          <Field label="Expires">
            {(props) => (
              <Select value={expiry} onValueChange={setExpiry}>
                <SelectTrigger size="touch" className="w-full sm:w-56" {...props} data-sw-token-expiry>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {EXPIRY.map(([id, label]) => (
                    <SelectItem key={id} value={id}>
                      {label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </Field>
          <FormError error={error} />
          {/* Why Create is not ready yet, as text under it: a tooltip on a disabled button never shows on a phone. */}
          <div className="sw-dialog-actions flex flex-wrap justify-end gap-2">
            <Button size="touch" variant="secondary" onClick={onClose} disabled={busy} className="lg:h-10">
              Cancel
            </Button>
            <Button
              type="submit"
              size="touch"
              variant="default"
              disabled={busy || Boolean(notReady)}
              className="lg:h-10"
              aria-describedby={notReady ? 'sw-token-create-why' : undefined}
              data-sw-token-create
            >
              {busy ? <Spinner /> : null} Create token
            </Button>
            {notReady ? (
              <p id="sw-token-create-why" className="basis-full text-right text-xs text-muted" data-sw-token-create-why>
                {notReady}
              </p>
            ) : null}
          </div>
        </form>
      }
    </SecretResultDialog>
  )
}
