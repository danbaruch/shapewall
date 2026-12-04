// Account -> Notifications: personal triggers (@mentions, thread replies,
// my agent needs approval, my agent finished), chat user IDs for channel @pings
// and bot DMs, personal email, and optional personal Buzz / DM webhook.

import { useEffect, useState } from 'react'
import { Bell, Send, Trash2 } from 'lucide-react'
import { Button, Input, Select, SelectContent, SelectItem, SelectTrigger, SelectValue, Spinner } from '../../../components/ui'
import { Card, CardHeader, CheckToggle, Field, FormError, LoadError, Loading, Switch } from '../../components'
import { api } from '../../lib/api'
import { useAction, useLoad, useToast } from '../../state'

export function AccountNotifications() {
  const toast = useToast()
  const loaded = useLoad('/api/account/notifications')
  const saveAction = useAction()
  const testAction = useAction()

  const [email, setEmail] = useState('')
  const [emailEnabled, setEmailEnabled] = useState(false)
  const [dmEnabled, setDmEnabled] = useState(true)
  const [triggers, setTriggers] = useState({ mentions: true, replies: true, agentNeedsOk: true, agentDone: true })
  const [handles, setHandles] = useState({ slack: '', discord: '', telegram: '', buzz: '' })
  const [webhookKind, setWebhookKind] = useState('buzz')
  const [webhookUrl, setWebhookUrl] = useState('')
  const [webhookSecret, setWebhookSecret] = useState('')
  const [clearWebhook, setClearWebhook] = useState(false)

  useEffect(() => {
    const n = loaded.data?.notifications
    if (!n) return
    setEmail(n.email || '')
    setEmailEnabled(Boolean(n.emailEnabled))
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
    setWebhookKind(n.personalWebhook?.kind || 'buzz')
    setWebhookUrl('')
    setWebhookSecret('')
    setClearWebhook(false)
  }, [loaded.data])

  const currentWebhook = loaded.data?.notifications?.personalWebhook || null
  const webhookKindChanged = Boolean(currentWebhook && !clearWebhook && webhookKind !== currentWebhook.kind)

  const save = (event) => {
    event.preventDefault()
    if (saveAction.busy) return
    const body = {
      email,
      emailEnabled,
      dmEnabled,
      triggers,
      handles,
      ...(clearWebhook ? { clearPersonalWebhook: true } : {}),
      ...(!clearWebhook && (webhookUrl.trim() || webhookSecret.trim() || webhookKindChanged)
        ? {
            personalWebhook: {
              kind: webhookKind,
              ...(webhookUrl.trim() ? { url: webhookUrl.trim() } : {}),
              ...(webhookSecret.trim() ? { signingSecret: webhookSecret.trim() } : {}),
            },
          }
        : {}),
    }
    saveAction.run(async () => {
      await api.patch('/api/account/notifications', body)
      await loaded.reload()
      toast('Notification preferences saved')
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
        description="Choose what reaches you directly via email, Slack/Discord/Telegram DMs, or a personal Buzz/webhook endpoint."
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
        <form onSubmit={save} className="space-y-5 px-4 py-4 sm:px-5">
          <div className="space-y-2">
            <div className="text-sm font-medium text-fg">Notify me when</div>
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
          </div>

          <div className="space-y-3 border-t border-line pt-4">
            <div className="flex items-center justify-between gap-3">
              <div>
                <div className="text-sm font-medium text-fg">Email notifications</div>
                <div className="text-xs text-muted">
                  Uses the project&apos;s email channel (BYO SMTP or Resend) or the server&apos;s mail config.
                </div>
              </div>
              <Switch checked={emailEnabled} onChange={setEmailEnabled} label="Email notifications" />
            </div>
            <Field label="Notification email">
              {(props) => (
                <Input
                  {...props}
                  type="email"
                  size="touch"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                  data-sw-acct-notify-email
                />
              )}
            </Field>
          </div>

          <div className="space-y-3 border-t border-line pt-4">
            <div className="flex items-center justify-between gap-3">
              <div>
                <div className="text-sm font-medium text-fg">Chat IDs &amp; direct messages</div>
                <div className="text-xs text-muted">
                  Used to @ping you in shared project channels and send direct DMs when a project connects a Slack, Discord, or Telegram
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
                    data-sw-acct-handle-buzz
                  />
                )}
              </Field>
            </div>
          </div>

          <div className="space-y-3 border-t border-line pt-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="text-sm font-medium text-fg">Personal DM endpoint (Buzz / Webhook)</div>
                <div className="text-xs text-muted">
                  Optional HTTPS endpoint for personal DMs (e.g. Buzz DM relay, WhatsApp bridge, or personal webhook).
                  {currentWebhook && !clearWebhook ? ` Connected: ${currentWebhook.hostHint}.` : ''}
                  {clearWebhook ? ' Will disconnect when you click Save preferences.' : ''}
                </div>
              </div>
              {currentWebhook && !clearWebhook ? (
                <Button
                  type="button"
                  size="touch"
                  variant="ghost"
                  className="text-bad hover:text-bad lg:h-8"
                  onClick={() => setClearWebhook(true)}
                  data-sw-acct-webhook-clear
                >
                  <Trash2 size={13} aria-hidden="true" /> Disconnect
                </Button>
              ) : clearWebhook ? (
                <Button
                  type="button"
                  size="touch"
                  variant="ghost"
                  className="lg:h-8"
                  onClick={() => setClearWebhook(false)}
                  data-sw-acct-webhook-undo
                >
                  Undo
                </Button>
              ) : null}
            </div>
            <div className="grid gap-4 sm:grid-cols-3">
              <Field label="Type">
                {(props) => (
                  <Select value={webhookKind} onValueChange={setWebhookKind}>
                    <SelectTrigger {...props} size="touch" data-sw-acct-webhook-kind>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="buzz">Buzz DM</SelectItem>
                      <SelectItem value="webhook">Signed webhook</SelectItem>
                    </SelectContent>
                  </Select>
                )}
              </Field>
              <Field label="Endpoint URL">
                {(props) => (
                  <Input
                    {...props}
                    type="url"
                    size="touch"
                    value={webhookUrl}
                    onChange={(e) => {
                      setClearWebhook(false)
                      setWebhookUrl(e.target.value)
                    }}
                    placeholder={currentWebhook && !clearWebhook ? 'Leave blank to keep existing' : 'https://...'}
                    data-sw-acct-webhook-url
                  />
                )}
              </Field>
              <Field label="Secret (optional)">
                {(props) => (
                  <Input
                    {...props}
                    type="password"
                    size="touch"
                    value={webhookSecret}
                    onChange={(e) => {
                      setClearWebhook(false)
                      setWebhookSecret(e.target.value)
                    }}
                    placeholder={currentWebhook?.hasSigningSecret && !clearWebhook ? 'Leave blank to keep existing' : 'Optional secret'}
                    data-sw-acct-webhook-secret
                  />
                )}
              </Field>
            </div>
          </div>

          <FormError error={saveAction.error || testAction.error} />
          <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
            <Button
              type="button"
              size="touch"
              variant="secondary"
              className="lg:h-9"
              disabled={testAction.busy || saveAction.busy || clearWebhook}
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
      ) : null}
    </Card>
  )
}
