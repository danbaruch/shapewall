// Project Settings -> Notifications: configure shared channels (Slack webhook
// or bot, Discord webhook or bot, Buzz, Telegram, Email via Resend/BYO SMTP,
// and signed generic webhooks). Bot-mode Slack/Discord and Telegram channels
// also unlock direct DMs to workspace members who set their chat IDs in Account.

import { useEffect, useId, useState } from 'react'
import {
  ArrowRight,
  Bell,
  CheckCircle2,
  FolderKanban,
  Globe,
  Mail,
  MessageSquare,
  Pencil,
  Plus,
  Send,
  Trash2,
  UserRound,
  Webhook,
  XCircle,
} from 'lucide-react'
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
} from '../../components/ui'
import {
  Card,
  CardHeader,
  CheckToggle,
  ConfirmDialog,
  Field,
  FormError,
  LoadError,
  Loading,
  PageHeader,
  Switch,
  Time,
  WorkspaceBadge,
} from '../components'
import { api, wsUrl } from '../lib/api'
import { Link } from '../lib/router'
import { useAction, useLoad, useToast } from '../state'

const KIND_META = {
  slack: { label: 'Slack', description: 'Incoming webhook or Bot token (+ DMs)', icon: MessageSquare },
  discord: { label: 'Discord', description: 'Incoming webhook or Bot token (+ DMs)', icon: MessageSquare },
  buzz: { label: 'Buzz', description: 'Shared Buzz channel or relay endpoint', icon: MessageSquare },
  telegram: { label: 'Telegram', description: 'Bot token + chat ID (+ DMs)', icon: Send },
  email: { label: 'Email', description: 'Bring your own SMTP or Resend', icon: Mail },
  webhook: { label: 'Webhook', description: 'Signed HTTPS JSON (WhatsApp, n8n, Zapier, custom)', icon: Webhook },
}

const EVENT_OPTIONS = [
  { id: 'comment.created', label: 'New comments' },
  { id: 'comment.replied', label: 'Replies' },
  { id: 'comment.mentioned', label: '@mentions' },
  { id: 'comment.resolved', label: 'Resolved' },
  { id: 'comment.reopened', label: 'Reopened' },
  { id: 'comment.agent_status_changed', label: 'Agent finished or needs a person' },
  { id: 'agent.approval_needed', label: 'Agent needs command approval' },
  { id: 'push.committed', label: 'New capture pushed' },
]

const DEFAULT_EVENTS_BY_KIND = {
  slack: ['comment.created', 'comment.replied', 'comment.resolved', 'comment.agent_status_changed', 'agent.approval_needed'],
  discord: ['comment.created', 'comment.replied', 'comment.resolved', 'comment.agent_status_changed', 'agent.approval_needed'],
  buzz: ['comment.created', 'comment.replied', 'comment.resolved', 'comment.agent_status_changed', 'agent.approval_needed'],
  telegram: ['comment.created', 'comment.replied', 'comment.resolved', 'comment.agent_status_changed', 'agent.approval_needed'],
  webhook: EVENT_OPTIONS.map((item) => item.id),
  email: ['comment.mentioned', 'agent.approval_needed'],
}

function channelSubtitle(ch) {
  const cfg = ch.config || {}
  if (ch.kind === 'slack' || ch.kind === 'discord') {
    return cfg.mode === 'bot' ? `Bot · channel ${cfg.channelId || ''} · DMs on` : `Webhook · ${cfg.hostHint || ''}`
  }
  if (ch.kind === 'telegram') return `Bot · chat ${cfg.chatId || ''} · DMs on`
  if (ch.kind === 'buzz' || ch.kind === 'webhook') {
    return `${cfg.hostHint || 'HTTPS'}${cfg.hasSigningSecret ? ' · signed' : ''}`
  }
  if (ch.kind === 'email') {
    const via = cfg.provider === 'smtp' ? `SMTP (${cfg.smtpHost || ''}:${cfg.smtpPort || 587})` : 'Resend'
    const rcpts = cfg.to?.length ? ` · ${cfg.to.length} recipient${cfg.to.length === 1 ? '' : 's'}` : ' · personal emails only'
    return `${via}${rcpts}`
  }
  return ''
}

function ChannelDialog({ open, onClose, apiBase, scope = 'project', boards = [], editing = null, onSaved }) {
  const toast = useToast()
  const action = useAction()
  const formId = useId()
  const isEdit = Boolean(editing)
  const isWorkspace = scope === 'workspace'

  const [kind, setKind] = useState('slack')
  const [name, setName] = useState('')
  const [mode, setMode] = useState('webhook')
  const [url, setUrl] = useState('')
  const [botToken, setBotToken] = useState('')
  const [channelId, setChannelId] = useState('')
  const [chatId, setChatId] = useState('')
  const [signingSecret, setSigningSecret] = useState('')
  const [emailProvider, setEmailProvider] = useState('smtp')
  const [emailFrom, setEmailFrom] = useState('')
  const [emailTo, setEmailTo] = useState('')
  const [resendKey, setResendKey] = useState('')
  const [smtpHost, setSmtpHost] = useState('')
  const [smtpPort, setSmtpPort] = useState('587')
  const [smtpSecure, setSmtpSecure] = useState(false)
  const [smtpUser, setSmtpUser] = useState('')
  const [smtpPass, setSmtpPass] = useState('')
  const [events, setEvents] = useState(DEFAULT_EVENTS_BY_KIND.slack)
  const [boardScope, setBoardScope] = useState('__all')
  const [boardTouched, setBoardTouched] = useState(false)

  useEffect(() => {
    if (!open) return
    action.setError(null)
    setBoardTouched(false)
    if (editing) {
      const cfg = editing.config || {}
      setKind(editing.kind)
      setName(editing.name || '')
      setMode(cfg.mode || 'webhook')
      setUrl('')
      setBotToken('')
      setChannelId(cfg.channelId || '')
      setChatId(cfg.chatId || '')
      setSigningSecret('')
      setEmailProvider(cfg.provider || 'smtp')
      setEmailFrom(cfg.from || '')
      setEmailTo((cfg.to || []).join(', '))
      setResendKey('')
      setSmtpHost(cfg.smtpHost || '')
      setSmtpPort(String(cfg.smtpPort || 587))
      setSmtpSecure(Boolean(cfg.smtpSecure))
      setSmtpUser(cfg.smtpUser || '')
      setSmtpPass('')
      setEvents(editing.events?.length ? editing.events : DEFAULT_EVENTS_BY_KIND[editing.kind] || [])
      setBoardScope(editing.boards?.length === 1 ? editing.boards[0] : editing.boards?.length > 1 ? '__multi' : '__all')
    } else {
      setKind('slack')
      setName('')
      setMode('webhook')
      setUrl('')
      setBotToken('')
      setChannelId('')
      setChatId('')
      setSigningSecret('')
      setEmailProvider('smtp')
      setEmailFrom('')
      setEmailTo('')
      setResendKey('')
      setSmtpHost('')
      setSmtpPort('587')
      setSmtpSecure(false)
      setSmtpUser('')
      setSmtpPass('')
      setEvents(DEFAULT_EVENTS_BY_KIND.slack)
      setBoardScope('__all')
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, editing?.id])

  const changeKind = (next) => {
    setKind(next)
    if (!isEdit) setEvents(DEFAULT_EVENTS_BY_KIND[next] || [])
  }

  const toggleEvent = (id, checked) => {
    setEvents((prev) => (checked ? [...new Set([...prev, id])] : prev.filter((item) => item !== id)))
  }

  const submit = (event) => {
    event.preventDefault()
    if (action.busy) return
    const payload = {
      name,
      kind,
      events,
      ...(boardTouched || !isEdit
        ? { boards: boardScope === '__all' ? null : boardScope === '__multi' ? editing?.boards || null : [boardScope] }
        : {}),
      config: {},
      secrets: {},
    }
    if (kind === 'slack' || kind === 'discord') {
      payload.config.mode = mode
      if (mode === 'bot') {
        payload.config.channelId = channelId
        if (botToken.trim()) payload.secrets.botToken = botToken.trim()
      } else {
        if (url.trim()) payload.secrets.url = url.trim()
      }
    } else if (kind === 'telegram') {
      payload.config.chatId = chatId
      if (botToken.trim()) payload.secrets.botToken = botToken.trim()
    } else if (kind === 'buzz' || kind === 'webhook') {
      if (url.trim()) payload.secrets.url = url.trim()
      if (signingSecret.trim()) payload.secrets.signingSecret = signingSecret.trim()
    } else if (kind === 'email') {
      payload.config.provider = emailProvider
      payload.config.from = emailFrom
      payload.config.to = emailTo
      if (emailProvider === 'smtp') {
        payload.config.smtpHost = smtpHost
        payload.config.smtpPort = Number(smtpPort) || 587
        payload.config.smtpSecure = smtpSecure
        payload.config.smtpUser = smtpUser
        if (smtpPass) payload.secrets.smtpPass = smtpPass
      } else {
        if (resendKey.trim()) payload.secrets.apiKey = resendKey.trim()
      }
    }

    action.run(async () => {
      if (isEdit) {
        await api.patch(`${apiBase}/${editing.id}`, payload)
        toast('Notification channel updated')
      } else {
        await api.post(apiBase, payload)
        toast('Notification channel added')
      }
      await onSaved?.()
      onClose()
    })
  }

  const sameMode = isEdit && mode === (editing?.config?.mode || 'webhook')
  const sameEmailProvider = isEdit && emailProvider === (editing?.config?.provider || 'smtp')
  const modeSecretPlaceholder = sameMode ? 'Leave blank to keep existing secret' : ''
  const emailSecretPlaceholder =
    sameEmailProvider && (emailProvider !== 'smtp' || editing?.config?.hasPassword !== false) ? 'Leave blank to keep existing secret' : ''
  const secretPlaceholder = isEdit && editing?.config?.hasSigningSecret ? 'Leave blank to keep existing secret' : 'Optional HMAC secret'
  const closeDialog = () => (action.busy ? null : onClose())

  return (
    <Dialog
      open={open}
      onClose={closeDialog}
      title={isEdit ? `Edit ${editing.name}` : isWorkspace ? 'Add workspace notification channel' : 'Add notification channel'}
      description={
        isWorkspace
          ? 'A channel here gets events from every project in this workspace. With a chat bot or email, it can also message members directly.'
          : 'Route board comments, @mentions, and agent updates to a team channel, plus direct DMs when using a bot token.'
      }
      wrapDescription
      size="md"
      className="sm:max-w-2xl"
      footer={
        <>
          {/* Why the button is greyed out, until it is not (W-14). */}
          {!action.busy && (!name.trim() || !events.length) ? (
            <span className="mr-auto self-center text-xs text-muted" data-sw-notify-missing>
              {!name.trim() ? 'Give the channel a name.' : 'Pick at least one event to send.'}
            </span>
          ) : null}
          <Button type="button" size="touch" variant="secondary" className="lg:h-9" onClick={onClose} disabled={action.busy}>
            Cancel
          </Button>
          <Button
            type="submit"
            form={formId}
            size="touch"
            variant="default"
            className="lg:h-9"
            disabled={action.busy || !name.trim() || !events.length}
            data-sw-notify-save
          >
            {action.busy ? <Spinner /> : null} {isEdit ? 'Save changes' : 'Add channel'}
          </Button>
        </>
      }
    >
      <form id={formId} onSubmit={submit} className="space-y-4 px-4 py-4 sm:px-5">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Channel type">
            {(props) => (
              <Select value={kind} onValueChange={changeKind} disabled={isEdit}>
                <SelectTrigger {...props} size="touch" className="w-full" data-sw-notify-kind>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {Object.entries(KIND_META).map(([id, meta]) => (
                    <SelectItem key={id} value={id}>
                      {meta.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </Field>
          <Field label="Name" hint="Shown in this list (e.g. #design-reviews).">
            {(props) => (
              <Input
                {...props}
                size="touch"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="#design-reviews"
                maxLength={80}
                autoComplete="off"
                data-1p-ignore
                required
                data-sw-notify-name
              />
            )}
          </Field>
        </div>

        {kind === 'slack' || kind === 'discord' ? (
          <>
            <Field
              label="Connection mode"
              hint="Webhook posts to one channel. Bot token posts to a channel and enables direct DMs to tagged members."
            >
              {(props) => (
                <Select value={mode} onValueChange={setMode}>
                  <SelectTrigger {...props} size="touch" className="w-full" data-sw-notify-mode>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="webhook">Incoming webhook (shared channel only)</SelectItem>
                    <SelectItem value="bot">Bot token (shared channel + direct DMs)</SelectItem>
                  </SelectContent>
                </Select>
              )}
            </Field>
            {mode === 'webhook' ? (
              <Field
                label={kind === 'slack' ? 'Slack webhook URL' : 'Discord webhook URL'}
                hint="Stored encrypted; never shown again after saving."
              >
                {(props) => (
                  <Input
                    {...props}
                    type="url"
                    size="touch"
                    value={url}
                    onChange={(e) => setUrl(e.target.value)}
                    placeholder={
                      modeSecretPlaceholder ||
                      (kind === 'slack' ? 'https://hooks.slack.com/services/...' : 'https://discord.com/api/webhooks/...')
                    }
                    autoComplete="off"
                    data-1p-ignore
                    required={!sameMode}
                    data-sw-notify-url
                  />
                )}
              </Field>
            ) : (
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Channel ID" hint={kind === 'slack' ? 'e.g. C0123456789' : 'Numeric channel ID (snowflake)'}>
                  {(props) => (
                    <Input
                      {...props}
                      size="touch"
                      value={channelId}
                      onChange={(e) => setChannelId(e.target.value)}
                      placeholder={kind === 'slack' ? 'C0123456789' : '123456789012345678'}
                      autoComplete="off"
                      data-1p-ignore
                      required
                      data-sw-notify-channel-id
                    />
                  )}
                </Field>
                <Field label="Bot token" hint="Stored encrypted; never shown again.">
                  {(props) => (
                    <Input
                      {...props}
                      type="password"
                      size="touch"
                      value={botToken}
                      onChange={(e) => setBotToken(e.target.value)}
                      placeholder={modeSecretPlaceholder || (kind === 'slack' ? 'xoxb-...' : 'Bot token')}
                      autoComplete="new-password"
                      data-1p-ignore
                      required={!sameMode}
                      data-sw-notify-bot-token
                    />
                  )}
                </Field>
              </div>
            )}
          </>
        ) : null}

        {kind === 'telegram' ? (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Chat ID" hint="Group ID (e.g. -1001234567890) or @channelname.">
              {(props) => (
                <Input
                  {...props}
                  size="touch"
                  value={chatId}
                  onChange={(e) => setChatId(e.target.value)}
                  placeholder="-1001234567890"
                  autoComplete="off"
                  data-1p-ignore
                  required
                  data-sw-notify-chat-id
                />
              )}
            </Field>
            <Field label="Bot token" hint="From @BotFather. Also enables direct DMs to members.">
              {(props) => (
                <Input
                  {...props}
                  type="password"
                  size="touch"
                  value={botToken}
                  onChange={(e) => setBotToken(e.target.value)}
                  placeholder={secretPlaceholder || '123456789:AA...'}
                  autoComplete="new-password"
                  data-1p-ignore
                  required={!isEdit}
                  data-sw-notify-bot-token
                />
              )}
            </Field>
          </div>
        ) : null}

        {kind === 'buzz' || kind === 'webhook' ? (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field
              label={kind === 'buzz' ? 'Buzz endpoint URL' : 'Webhook URL'}
              hint={kind === 'buzz' ? 'HTTPS URL for your Buzz channel or relay.' : 'HTTPS URL (works with WhatsApp bridges, n8n, Zapier).'}
            >
              {(props) => (
                <Input
                  {...props}
                  type="url"
                  size="touch"
                  value={url}
                  onChange={(e) => setUrl(e.target.value)}
                  placeholder={secretPlaceholder || 'https://...'}
                  autoComplete="off"
                  data-1p-ignore
                  required={!isEdit}
                  data-sw-notify-url
                />
              )}
            </Field>
            <Field label="Signing / bearer secret (optional)" hint="Sent as HMAC X-Shapewall-Signature-256 (and Bearer on Buzz).">
              {(props) => (
                <Input
                  {...props}
                  type="password"
                  size="touch"
                  value={signingSecret}
                  onChange={(e) => setSigningSecret(e.target.value)}
                  placeholder={secretPlaceholder || 'Optional secret'}
                  autoComplete="new-password"
                  data-1p-ignore
                  data-sw-notify-secret
                />
              )}
            </Field>
          </div>
        ) : null}

        {kind === 'email' ? (
          <>
            <Field label="Email provider" hint="Also powers personal @mention emails for workspace members.">
              {(props) => (
                <Select value={emailProvider} onValueChange={setEmailProvider}>
                  <SelectTrigger {...props} size="touch" className="w-full" data-sw-notify-email-provider>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="smtp">Bring your own SMTP</SelectItem>
                    <SelectItem value="resend">Resend API</SelectItem>
                  </SelectContent>
                </Select>
              )}
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="From address">
                {(props) => (
                  <Input
                    {...props}
                    type="email"
                    size="touch"
                    value={emailFrom}
                    onChange={(e) => setEmailFrom(e.target.value)}
                    placeholder="wall@example.com"
                    autoComplete="off"
                    data-1p-ignore
                    required
                    data-sw-notify-email-from
                  />
                )}
              </Field>
              <Field label="Shared recipients (optional)" hint="Comma-separated. Leave empty to use only for personal member emails.">
                {(props) => (
                  <Input
                    {...props}
                    size="touch"
                    value={emailTo}
                    onChange={(e) => setEmailTo(e.target.value)}
                    placeholder="team@example.com"
                    autoComplete="off"
                    data-1p-ignore
                    data-sw-notify-email-to
                  />
                )}
              </Field>
            </div>
            {emailProvider === 'smtp' ? (
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="SMTP host">
                  {(props) => (
                    <Input
                      {...props}
                      size="touch"
                      value={smtpHost}
                      onChange={(e) => setSmtpHost(e.target.value)}
                      placeholder="smtp.example.com"
                      autoComplete="off"
                      data-1p-ignore
                      required
                      data-sw-notify-smtp-host
                    />
                  )}
                </Field>
                <Field label="Port" hint="587 (STARTTLS) or 465 (implicit TLS).">
                  {(props) => (
                    <Input
                      {...props}
                      type="number"
                      size="touch"
                      value={smtpPort}
                      onChange={(e) => setSmtpPort(e.target.value)}
                      min={1}
                      max={65535}
                      required
                      data-sw-notify-smtp-port
                    />
                  )}
                </Field>
                <Field label="SMTP username (optional)">
                  {(props) => (
                    <Input
                      {...props}
                      size="touch"
                      value={smtpUser}
                      onChange={(e) => setSmtpUser(e.target.value)}
                      placeholder="noreply@example.com"
                      autoComplete="off"
                      data-1p-ignore
                      data-sw-notify-smtp-user
                    />
                  )}
                </Field>
                <Field label="SMTP password (optional)">
                  {(props) => (
                    <Input
                      {...props}
                      type="password"
                      size="touch"
                      value={smtpPass}
                      onChange={(e) => setSmtpPass(e.target.value)}
                      placeholder={secretPlaceholder || 'Password or app password'}
                      autoComplete="new-password"
                      data-1p-ignore
                      data-sw-notify-smtp-pass
                    />
                  )}
                </Field>
                <div className="sm:col-span-2">
                  <CheckToggle checked={smtpSecure} onChange={setSmtpSecure}>
                    Use implicit TLS (port 465; leave off for STARTTLS on port 587)
                  </CheckToggle>
                </div>
              </div>
            ) : (
              <Field label="Resend API key" hint="Stored encrypted; never shown again.">
                {(props) => (
                  <Input
                    {...props}
                    type="password"
                    size="touch"
                    value={resendKey}
                    onChange={(e) => setResendKey(e.target.value)}
                    placeholder={emailSecretPlaceholder || 're_...'}
                    autoComplete="new-password"
                    data-1p-ignore
                    required={!sameEmailProvider}
                    data-sw-notify-resend-key
                  />
                )}
              </Field>
            )}
          </>
        ) : null}

        {!isWorkspace && boards.length > 1 ? (
          <Field label="Boards" hint="Limit this channel to one board or keep all boards.">
            {(props) => (
              <Select
                value={boardScope}
                onValueChange={(value) => {
                  setBoardScope(value)
                  setBoardTouched(true)
                }}
              >
                <SelectTrigger {...props} size="touch" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="__all">All boards in this project</SelectItem>
                  {editing?.boards?.length > 1 ? (
                    <SelectItem value="__multi">Keep current {editing.boards.length} boards</SelectItem>
                  ) : null}
                  {boards.map((board) => (
                    <SelectItem key={board.id} value={board.id}>
                      {board.id}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </Field>
        ) : null}

        <fieldset className="space-y-2">
          <legend className="text-sm font-medium text-fg">Events to send</legend>
          <div className="grid gap-2 sm:grid-cols-2">
            {EVENT_OPTIONS.map((ev) => (
              <CheckToggle
                key={ev.id}
                checked={events.includes(ev.id)}
                onChange={(checked) => toggleEvent(ev.id, checked)}
                data-sw-notify-event={ev.id}
              >
                {ev.label}
              </CheckToggle>
            ))}
          </div>
        </fieldset>

        <FormError error={action.error} />
      </form>
    </Dialog>
  )
}

function NotificationsCard({ workspaceId, projectId = null, boards = [] }) {
  const isWorkspace = !projectId
  const toast = useToast()
  const url = isWorkspace ? wsUrl(workspaceId, '/notifications') : wsUrl(workspaceId, `/projects/${projectId}/notifications`)
  const list = useLoad(url)
  const [dialogOpen, setDialogOpen] = useState(false)
  const [editing, setEditing] = useState(null)
  const [removing, setRemoving] = useState(null)
  const [testingIds, setTestingIds] = useState(() => new Set())
  const toggleAction = useAction()
  const testAction = useAction()
  const removeAction = useAction()

  const toggleEnabled = (channel, next) =>
    toggleAction.run(async () => {
      try {
        await api.patch(`${url}/${channel.id}`, { enabled: next })
        await list.reload()
        toast(next ? `${channel.name} is on` : `${channel.name} is paused`)
      } catch (err) {
        if (err?.code !== 'reauth_required') toast(err.message || `Could not update ${channel.name}`, 'bad')
        throw err
      }
    })

  const runTest = (channel) => {
    if (testingIds.has(channel.id)) return
    setTestingIds((prev) => new Set(prev).add(channel.id))
    return testAction
      .run(async () => {
        try {
          const res = await api.post(`${url}/${channel.id}/test`, {})
          await list.reload()
          if (res.skipped) toast(`${channel.name}: skipped (no shared recipients configured)`)
          else if (res.ok) toast(`Test notification sent to ${channel.name}`)
          else toast(res.error || `Test to ${channel.name} failed`, 'bad')
        } catch (err) {
          if (err?.code !== 'reauth_required') toast(err.message || 'Test notification failed', 'bad')
          throw err
        }
      })
      .finally(() => {
        setTestingIds((prev) => {
          const next = new Set(prev)
          next.delete(channel.id)
          return next
        })
      })
  }

  const workspaceChannels = !isWorkspace ? list.data?.workspaceChannels || [] : []

  return (
    <>
      <Card data-sw-project-notifications={isWorkspace ? undefined : ''} data-sw-workspace-notifications={isWorkspace ? '' : undefined}>
        <CardHeader
          icon={isWorkspace ? Globe : Bell}
          title={isWorkspace ? 'Workspace-wide channels' : 'Notifications'}
          description={
            isWorkspace
              ? 'They get events from every project in this workspace. A chat bot or email channel here can also message members directly.'
              : 'Send board comments, @mentions, and agent updates to Slack, Discord, Buzz, Telegram, Email (BYO SMTP/Resend), or webhooks. Add as many platforms as you want.'
          }
          actions={
            <Button
              size="touch"
              variant="default"
              className="lg:h-9"
              onClick={() => {
                setEditing(null)
                setDialogOpen(true)
              }}
              data-sw-notify-add
            >
              <Plus size={15} aria-hidden="true" /> Add channel
            </Button>
          }
        />
        {list.loading && !list.data ? (
          <div className="p-4">
            <Loading label="Loading notification channels" rows={2} />
          </div>
        ) : null}
        {list.error ? (
          <div className="p-4">
            <LoadError error={list.error} onRetry={list.reload} />
          </div>
        ) : null}
        {list.data && !list.error ? (
          <>
            {list.data.channels.length ? (
              <ul className="divide-y divide-line">
                {list.data.channels.map((ch) => {
                  const meta = KIND_META[ch.kind] || KIND_META.webhook
                  const Icon = meta.icon
                  return (
                    <li
                      key={ch.id}
                      className="flex flex-col gap-3 px-4 py-3 text-sm sm:flex-row sm:items-center sm:px-5"
                      data-sw-notify-channel={ch.id}
                    >
                      <div className="flex min-w-0 flex-1 items-start gap-3 sm:items-center">
                        <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-surface-2 text-muted">
                          <Icon size={15} aria-hidden="true" />
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-medium text-fg">{ch.name}</span>
                            <Badge tone="neutral">{meta.label}</Badge>
                            {ch.config?.supportsDm ? <Badge tone="accent">Channel + DMs</Badge> : null}
                            {ch.lastStatus === 'ok' ? (
                              <Badge tone="ok">
                                <CheckCircle2 size={10} aria-hidden="true" /> Delivered
                              </Badge>
                            ) : ch.lastStatus === 'error' ? (
                              <Badge tone="bad">
                                <XCircle size={10} aria-hidden="true" /> Failed
                              </Badge>
                            ) : null}
                          </div>
                          <div className="mt-0.5 text-xs text-muted">
                            {channelSubtitle(ch)}
                            {ch.lastSentAt ? (
                              <>
                                {' · last sent '}
                                <Time value={ch.lastSentAt} />
                              </>
                            ) : null}
                          </div>
                          {ch.lastError ? <div className="mt-0.5 text-xs text-bad">{ch.lastError}</div> : null}
                        </div>
                      </div>
                      <div className="flex items-center justify-end gap-1.5 sm:shrink-0">
                        <Switch
                          checked={ch.enabled}
                          onChange={(next) => toggleEnabled(ch, next)}
                          disabled={toggleAction.busy}
                          label={`Enable ${ch.name}`}
                        />
                        <Button
                          size="touch"
                          variant="ghost"
                          className="lg:h-8"
                          disabled={testingIds.has(ch.id)}
                          onClick={() => runTest(ch)}
                          data-sw-notify-test={ch.id}
                        >
                          {testingIds.has(ch.id) ? <Spinner /> : <Send size={13} aria-hidden="true" />} Test
                        </Button>
                        <Button
                          size="touch"
                          variant="ghost"
                          className="lg:h-8"
                          onClick={() => {
                            setEditing(ch)
                            setDialogOpen(true)
                          }}
                          aria-label={`Edit ${ch.name}`}
                          data-sw-notify-edit={ch.id}
                        >
                          <Pencil size={13} aria-hidden="true" />
                        </Button>
                        <Button
                          size="touch"
                          variant="ghost"
                          className="text-bad hover:text-bad lg:h-8"
                          onClick={() => {
                            removeAction.setError(null)
                            setRemoving(ch)
                          }}
                          aria-label={`Remove ${ch.name}`}
                          data-sw-notify-delete={ch.id}
                        >
                          <Trash2 size={13} aria-hidden="true" />
                        </Button>
                      </div>
                    </li>
                  )
                })}
              </ul>
            ) : (
              <EmptyState
                icon={isWorkspace ? Globe : Bell}
                title={isWorkspace ? 'No workspace-wide channels yet' : 'No project channels yet'}
              >
                {isWorkspace
                  ? 'Add Slack, Discord, Buzz, Telegram, Email, or webhooks once here to cover every project in this workspace.'
                  : workspaceChannels.length
                    ? 'This project already inherits the workspace channels below. Add project-specific channels here if you want extra destinations.'
                    : 'Connect Slack, Discord, Buzz, Telegram, Email (BYO SMTP/Resend), or webhooks so board updates and @mentions reach your team.'}
              </EmptyState>
            )}

            {workspaceChannels.length ? (
              <div className="border-t border-line bg-surface-2/35 px-4 py-3 sm:px-5" data-sw-inherited-workspace-notifications>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs font-medium text-muted">Inherited from workspace (applies to all projects)</div>
                  <Link to={`/w/${workspaceId}/notifications`} className="text-xs font-medium text-accent hover:underline">
                    Manage workspace channels
                  </Link>
                </div>
                <ul className="mt-2 space-y-1.5">
                  {workspaceChannels.map((ch) => {
                    const meta = KIND_META[ch.kind] || KIND_META.webhook
                    return (
                      <li key={ch.id} className="flex flex-wrap items-center gap-2 text-xs text-fg">
                        <span className="font-medium">{ch.name}</span>
                        <Badge tone="neutral">{meta.label}</Badge>
                        {ch.config?.supportsDm ? <Badge tone="accent">Channel + DMs</Badge> : null}
                        {!ch.enabled ? <Badge tone="neutral">Paused</Badge> : null}
                        <span className="text-muted">{channelSubtitle(ch)}</span>
                      </li>
                    )
                  })}
                </ul>
              </div>
            ) : null}
          </>
        ) : null}
      </Card>

      <ChannelDialog
        open={dialogOpen}
        onClose={() => setDialogOpen(false)}
        apiBase={url}
        scope={isWorkspace ? 'workspace' : 'project'}
        boards={boards}
        editing={editing}
        onSaved={list.reload}
      />

      <ConfirmDialog
        open={Boolean(removing)}
        onClose={() => setRemoving(null)}
        title={`Remove ${removing?.name || ''}?`}
        confirmLabel="Remove channel"
        tone="danger"
        busy={removeAction.busy}
        error={removeAction.error}
        onConfirm={() =>
          removeAction.run(async () => {
            await api.delete(`${url}/${removing.id}`)
            await list.reload()
            toast(`Removed ${removing.name}`)
            setRemoving(null)
          })
        }
      >
        <p>Notifications to this destination will stop immediately and its stored credentials will be deleted.</p>
      </ConfirmDialog>
    </>
  )
}

export function ProjectNotificationsCard({ workspaceId, projectId, boards = [] }) {
  return <NotificationsCard workspaceId={workspaceId} projectId={projectId} boards={boards} />
}

export function WorkspaceNotificationsCard({ workspaceId }) {
  return <NotificationsCard workspaceId={workspaceId} projectId={null} />
}

export function WorkspaceNotificationsPage({ workspaceId, projects = [] }) {
  return (
    <>
      <PageHeader
        title="Notifications"
        badge={<WorkspaceBadge />}
        description="Where comments, @mentions and agent updates go: your team's chat, email or a webhook, for the whole workspace or for one project."
      />
      <div className="grid gap-5">
        <WorkspaceNotificationsCard workspaceId={workspaceId} />

        <Card data-sw-workspace-project-notifications>
          <CardHeader
            icon={FolderKanban}
            title="Per-project channels"
            description="Every project also uses the workspace-wide channels above. Open a project to add channels just for it."
          />
          {projects.length ? (
            <ul className="divide-y divide-line">
              {projects.map((project) => (
                <li key={project.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm sm:px-5">
                  <div className="min-w-0">
                    <div className="font-medium text-fg">{project.name}</div>
                    <div className="text-xs text-muted">
                      {project.boards.length} {project.boards.length === 1 ? 'board' : 'boards'}
                    </div>
                  </div>
                  <Link
                    to={`/w/${workspaceId}/projects/${project.id}?tab=notifications`}
                    className="inline-flex h-11 items-center gap-1.5 text-sm font-medium text-accent hover:underline lg:h-auto"
                    data-sw-project-notify-link={project.id}
                  >
                    Project channels <ArrowRight size={14} aria-hidden="true" />
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState icon={FolderKanban} title="No projects yet">
              The workspace-wide channels above apply to every project you create.
            </EmptyState>
          )}
        </Card>

        <Card>
          <CardHeader
            icon={UserRound}
            title="Personal messages and email"
            description="Each member chooses what they are told about, their chat IDs, their own destinations and email, in Account and security."
            actions={
              <Button asChild size="touch" variant="secondary" className="lg:h-8">
                <Link to="/account#account-notifications">
                  My notifications <ArrowRight size={14} aria-hidden="true" />
                </Link>
              </Button>
            }
          />
        </Card>
      </div>
    </>
  )
}
