// Account -> Notifications: personal triggers (@mentions, thread replies,
// my agent needs approval, my agent finished), chat user IDs for channel @pings
// and bot DMs, multiple personal destinations (Buzz, Slack, Discord, Webhook),
// and opt-in email (off by default).

import { useEffect, useRef, useState } from 'react'
import { Bell, MessageSquare, Plus, Send, Trash2, Webhook } from 'lucide-react'
import { Badge, Button, Input, Select, SelectContent, SelectItem, SelectTrigger, SelectValue, Spinner } from '../../../components/ui'
import { AnimatePresence, m, rise } from '../../../lib/animate'
import { Card, CardHeader, CheckToggle, Field, FormError, LoadError, Loading, Switch } from '../../components'
import { api } from '../../lib/api'
import { useAction, useLoad, useToast } from '../../state'

const ENDPOINT_KINDS = {
  buzz: {
    label: 'Buzz DM',
    placeholder: 'https://buzz.example.com/notify',
    supportsSecret: true,
    icon: MessageSquare,
  },
  slack: {
    label: 'Slack webhook',
    placeholder: 'https://hooks.slack.com/services/...',
    supportsSecret: false,
    icon: MessageSquare,
  },
  discord: {
    label: 'Discord webhook',
    placeholder: 'https://discord.com/api/webhooks/...',
    supportsSecret: false,
    icon: MessageSquare,
  },
  webhook: {
    label: 'Signed webhook',
    placeholder: 'https://...',
    supportsSecret: true,
    icon: Webhook,
  },
}

export function AccountNotifications() {
  const toast = useToast()
  const loaded = useLoad('/api/account/notifications')
  const saveAction = useAction()
  const endpointAction = useAction()
  const testAction = useAction()

  const [email, setEmail] = useState('')
  const [emailEnabled, setEmailEnabled] = useState(false)
  const [savedEmailEnabled, setSavedEmailEnabled] = useState(false)
  const [dmEnabled, setDmEnabled] = useState(true)
  const [triggers, setTriggers] = useState({ mentions: true, replies: true, agentNeedsOk: true, agentDone: true })
  const [handles, setHandles] = useState({ slack: '', discord: '', telegram: '', buzz: '' })
  const [endpoints, setEndpoints] = useState([])
  const hydratedRef = useRef(false)

  const [addingEndpoint, setAddingEndpoint] = useState(false)
  const [newKind, setNewKind] = useState('buzz')
  const [newLabel, setNewLabel] = useState('')
  const [newUrl, setNewUrl] = useState('')
  const [newSecret, setNewSecret] = useState('')

  const hydratePrefs = (n) => {
    setEmail(n.email || '')
    setEmailEnabled(Boolean(n.emailEnabled))
    setSavedEmailEnabled(Boolean(n.emailEnabled))
    setDmEnabled(Boolean(n.dmEnabled))
    setTriggers({
      mentions: Boolean(n.triggers?.mentions),
      replies: Boolean(n.triggers?.replies),
      agentNeedsOk: Boolean(n.triggers?.agentNeedsOk),
      agentDone: Boolean(n.triggers?.agentDone),
    })
    setHandles({
      slack: n.handles?.slack || '',
      discord: n.handles?.discord || '',
      telegram: n.handles?.telegram || '',
      buzz: n.handles?.buzz || '',
    })
  }

  useEffect(() => {
    const n = loaded.data?.notifications
    if (!n) return
    setEndpoints(n.personalEndpoints || [])
    if (!hydratedRef.current) {
      hydratedRef.current = true
      hydratePrefs(n)
    }
  }, [loaded.data])

  const newMeta = ENDPOINT_KINDS[newKind] || ENDPOINT_KINDS.webhook

  const save = (event) => {
    event.preventDefault()
    if (saveAction.busy) return
    saveAction.run(async () => {
      const res = await api.patch('/api/account/notifications', {
        email,
        emailEnabled,
        dmEnabled,
        triggers,
        handles,
      })
      if (res?.notifications) {
        hydratePrefs(res.notifications)
        setEndpoints(res.notifications.personalEndpoints || [])
      } else {
        setSavedEmailEnabled(emailEnabled)
      }
      toast('Notification preferences saved')
    })
  }

  const addEndpoint = (event) => {
    event?.preventDefault()
    if (endpointAction.busy || !newUrl.trim()) return
    endpointAction.run(async () => {
      const res = await api.patch('/api/account/notifications', {
        addPersonalEndpoint: {
          kind: newKind,
          label: newLabel.trim(),
          url: newUrl.trim(),
          ...(newMeta.supportsSecret && newSecret.trim() ? { signingSecret: newSecret.trim() } : {}),
        },
      })
      if (res?.notifications) setEndpoints(res.notifications.personalEndpoints || [])
      else await loaded.reload()
      setNewLabel('')
      setNewUrl('')
      setNewSecret('')
      setAddingEndpoint(false)
      toast(`${newMeta.label} destination added`)
    })
  }

  const removeEndpoint = (ep) => {
    if (endpointAction.busy) return
    endpointAction.run(async () => {
      const res = await api.patch('/api/account/notifications', { removePersonalEndpointId: ep.id })
      if (res?.notifications) setEndpoints(res.notifications.personalEndpoints || [])
      else await loaded.reload()
      toast(`Removed ${ep.label || ENDPOINT_KINDS[ep.kind]?.label || 'destination'}`)
    })
  }

  const sendTest = () =>
    testAction.run(async () => {
      const res = await api.post('/api/account/notifications/test', {})
      if (res.ok) toast('Personal test notification sent')
      else toast(res.error || 'Could not send test notification', 'bad')
    })

  return (
    <Card id="account-notifications" className="scroll-mt-20" data-sw-account-notifications>
      <CardHeader
        icon={Bell}
        title="Notifications"
        description="Personal alerts just for you across Slack, Discord, Buzz, Telegram, webhooks, or optional email. Shared team channels live in Workspace or Project Notifications."
      />
      {loaded.loading && !loaded.data ? (
        <div className="p-4">
          <Loading label="Loading notification preferences" rows={3} />
        </div>
      ) : null}
      {loaded.error ? (
        <div className="p-4">
          <LoadError error={loaded.error} onRetry={loaded.reload} />
        </div>
      ) : null}
      {loaded.data && !loaded.error ? (
        <div className="divide-y divide-line">
          <form onSubmit={save} className="space-y-5 px-4 py-4 sm:px-5">
            <fieldset className="space-y-2">
              <legend className="text-sm font-medium text-fg">Notify me when</legend>
              <div className="grid gap-2 sm:grid-cols-2">
                <CheckToggle
                  checked={triggers.mentions}
                  onChange={(v) => setTriggers((t) => ({ ...t, mentions: v }))}
                  data-sw-acct-trigger="mentions"
                >
                  Someone @mentions me on a comment
                </CheckToggle>
                <CheckToggle
                  checked={triggers.replies}
                  onChange={(v) => setTriggers((t) => ({ ...t, replies: v }))}
                  data-sw-acct-trigger="replies"
                >
                  Someone replies in a thread I am in
                </CheckToggle>
                <CheckToggle
                  checked={triggers.agentNeedsOk}
                  onChange={(v) => setTriggers((t) => ({ ...t, agentNeedsOk: v }))}
                  data-sw-acct-trigger="agentNeedsOk"
                >
                  My agent needs approval or a person
                </CheckToggle>
                <CheckToggle
                  checked={triggers.agentDone}
                  onChange={(v) => setTriggers((t) => ({ ...t, agentDone: v }))}
                  data-sw-acct-trigger="agentDone"
                >
                  My agent finishes work on a comment
                </CheckToggle>
              </div>
            </fieldset>

            <div className="space-y-3 border-t border-line pt-4">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <div className="text-sm font-medium text-fg">Chat IDs &amp; direct messages</div>
                  <div className="text-xs text-muted">
                    Fill in as many platforms as you use. Every connected platform notifies you in parallel when a project has a matching
                    bot.
                  </div>
                </div>
                <Switch checked={dmEnabled} onChange={setDmEnabled} label="Direct messages" />
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Slack member ID" hint="Profile -> Copy member ID (starts with U).">
                  {(props) => (
                    <Input
                      {...props}
                      size="touch"
                      value={handles.slack}
                      onChange={(e) => setHandles((h) => ({ ...h, slack: e.target.value }))}
                      placeholder="U0123456789"
                      autoComplete="off"
                      data-1p-ignore
                      data-sw-acct-handle-slack
                    />
                  )}
                </Field>
                <Field label="Discord user ID" hint="Numeric user ID (Developer Mode -> Copy User ID).">
                  {(props) => (
                    <Input
                      {...props}
                      size="touch"
                      value={handles.discord}
                      onChange={(e) => setHandles((h) => ({ ...h, discord: e.target.value }))}
                      placeholder="123456789012345678"
                      autoComplete="off"
                      data-1p-ignore
                      data-sw-acct-handle-discord
                    />
                  )}
                </Field>
                <Field label="Telegram user ID" hint="Numeric ID from @userinfobot (start your team's bot first).">
                  {(props) => (
                    <Input
                      {...props}
                      size="touch"
                      value={handles.telegram}
                      onChange={(e) => setHandles((h) => ({ ...h, telegram: e.target.value }))}
                      placeholder="123456789"
                      autoComplete="off"
                      data-1p-ignore
                      data-sw-acct-handle-telegram
                    />
                  )}
                </Field>
                <Field label="Buzz handle" hint="Your handle on Buzz.">
                  {(props) => (
                    <Input
                      {...props}
                      size="touch"
                      value={handles.buzz}
                      onChange={(e) => setHandles((h) => ({ ...h, buzz: e.target.value }))}
                      placeholder="dan"
                      autoComplete="off"
                      data-1p-ignore
                      data-sw-acct-handle-buzz
                    />
                  )}
                </Field>
              </div>
            </div>

            <div className="space-y-3 border-t border-line pt-4">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <div className="text-sm font-medium text-fg">Email notifications</div>
                  <div className="text-xs text-muted">
                    Off by default. Uses the project&apos;s email channel (BYO SMTP or Resend) or the server&apos;s mail config.
                  </div>
                </div>
                <Switch checked={emailEnabled} onChange={setEmailEnabled} label="Email notifications" />
              </div>
              {emailEnabled ? (
                <Field label="Notification email">
                  {(props) => (
                    <Input
                      {...props}
                      type="email"
                      size="touch"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="you@example.com"
                      autoComplete="email"
                      data-sw-acct-notify-email
                    />
                  )}
                </Field>
              ) : null}
            </div>

            <FormError error={saveAction.error || testAction.error} />
            <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
              <Button
                type="button"
                size="touch"
                variant="secondary"
                className="lg:h-9"
                disabled={testAction.busy || saveAction.busy || (!endpoints.length && !savedEmailEnabled)}
                onClick={sendTest}
                data-sw-acct-notify-test
              >
                {testAction.busy ? <Spinner /> : <Send size={14} aria-hidden="true" />} Send test
              </Button>
              <Button type="submit" size="touch" variant="default" className="lg:h-9" disabled={saveAction.busy} data-sw-acct-notify-save>
                {saveAction.busy ? <Spinner /> : null} Save preferences
              </Button>
            </div>
          </form>

          <div className="space-y-3 px-4 py-4 sm:px-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="text-sm font-medium text-fg">Personal destinations</div>
                <div className="text-xs text-muted">
                  Add one or more personal endpoints (e.g. Buzz DM + Slack + Discord + WhatsApp bridge). Saved independently; all active
                  destinations fire together.
                </div>
              </div>
              {!addingEndpoint ? (
                <Button
                  type="button"
                  size="touch"
                  variant="secondary"
                  className="lg:h-8"
                  onClick={() => {
                    endpointAction.setError(null)
                    setAddingEndpoint(true)
                  }}
                  data-sw-acct-endpoint-add-open
                >
                  <Plus size={14} aria-hidden="true" /> Add destination
                </Button>
              ) : null}
            </div>

            {endpoints.length ? (
              <ul className="divide-y divide-line rounded-lg border border-line bg-surface" data-sw-acct-endpoint-list>
                {endpoints.map((ep) => {
                  const meta = ENDPOINT_KINDS[ep.kind] || ENDPOINT_KINDS.webhook
                  const Icon = meta.icon
                  return (
                    <li key={ep.id} className="flex flex-wrap items-center gap-3 px-3.5 py-2.5 text-sm" data-sw-acct-endpoint={ep.id}>
                      <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-surface-2 text-muted">
                        <Icon size={14} aria-hidden="true" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-medium text-fg">{ep.label || meta.label}</span>
                          <Badge tone="neutral">{meta.label}</Badge>
                          {ep.hasSigningSecret ? <Badge tone="neutral">Signed</Badge> : null}
                        </div>
                        <div className="truncate text-xs text-muted">{ep.hostHint}</div>
                      </div>
                      <Button
                        type="button"
                        size="touch"
                        variant="ghost"
                        className="text-bad hover:text-bad lg:h-8"
                        disabled={endpointAction.busy}
                        onClick={() => removeEndpoint(ep)}
                        aria-label={`Remove ${ep.label || meta.label}`}
                        data-sw-acct-endpoint-remove={ep.id}
                      >
                        <Trash2 size={13} aria-hidden="true" />
                      </Button>
                    </li>
                  )
                })}
              </ul>
            ) : !addingEndpoint ? (
              <div className="rounded-lg border border-dashed border-line px-3.5 py-3 text-xs text-muted">
                No personal endpoints added yet. Add Buzz DM, a personal Slack or Discord webhook, or a signed webhook to get pinged across
                multiple platforms.
              </div>
            ) : null}

            <AnimatePresence initial={false}>
              {addingEndpoint ? (
                <m.form
                  key="add-endpoint-form"
                  onSubmit={addEndpoint}
                  {...rise}
                  className="space-y-3 rounded-lg border border-line bg-surface-2/40 p-4"
                  data-sw-acct-endpoint-form
                >
                  <div className="grid gap-4 sm:grid-cols-2">
                    <Field label="Platform">
                      {(props) => (
                        <Select value={newKind} onValueChange={setNewKind}>
                          <SelectTrigger {...props} size="touch" className="w-full" data-sw-acct-webhook-kind>
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {Object.entries(ENDPOINT_KINDS).map(([id, meta]) => (
                              <SelectItem key={id} value={id}>
                                {meta.label}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      )}
                    </Field>
                    <Field label="Label (optional)" hint="e.g. Personal Buzz, Work Slack.">
                      {(props) => (
                        <Input
                          {...props}
                          size="touch"
                          value={newLabel}
                          onChange={(e) => setNewLabel(e.target.value)}
                          placeholder={newMeta.label}
                          maxLength={60}
                          autoComplete="off"
                          data-1p-ignore
                          data-sw-acct-webhook-label
                        />
                      )}
                    </Field>
                  </div>
                  <Field label="Endpoint URL">
                    {(props) => (
                      <Input
                        {...props}
                        type="url"
                        size="touch"
                        value={newUrl}
                        onChange={(e) => setNewUrl(e.target.value)}
                        placeholder={newMeta.placeholder}
                        autoComplete="off"
                        data-1p-ignore
                        data-sw-acct-webhook-url
                      />
                    )}
                  </Field>
                  {newMeta.supportsSecret ? (
                    <Field label="Secret (optional)" hint="Sent as HMAC X-Shapewall-Signature-256 (and Bearer on Buzz).">
                      {(props) => (
                        <Input
                          {...props}
                          type="password"
                          size="touch"
                          value={newSecret}
                          onChange={(e) => setNewSecret(e.target.value)}
                          placeholder="Optional secret"
                          autoComplete="new-password"
                          data-1p-ignore
                          data-sw-acct-webhook-secret
                        />
                      )}
                    </Field>
                  ) : null}
                  <FormError error={endpointAction.error} />
                  <div className="flex justify-end gap-2">
                    <Button
                      type="button"
                      size="touch"
                      variant="ghost"
                      className="lg:h-8"
                      disabled={endpointAction.busy}
                      onClick={() => {
                        setAddingEndpoint(false)
                        setNewLabel('')
                        setNewUrl('')
                        setNewSecret('')
                        endpointAction.setError(null)
                      }}
                    >
                      Cancel
                    </Button>
                    <Button
                      type="submit"
                      size="touch"
                      variant="default"
                      className="lg:h-8"
                      disabled={endpointAction.busy || !newUrl.trim()}
                      data-sw-acct-endpoint-save
                    >
                      {endpointAction.busy ? <Spinner /> : <Plus size={14} aria-hidden="true" />} Add destination
                    </Button>
                  </div>
                </m.form>
              ) : null}
            </AnimatePresence>
          </div>
        </div>
      ) : null}
    </Card>
  )
}
