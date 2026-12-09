import { History, ShieldAlert, ShieldCheck } from 'lucide-react'
import { Button, Spinner } from '../../../components/ui'
import { Card, CardHeader, LoadError, Loading, Time } from '../../components'
import { usePagedLoad } from '../../state'
import { securityLabel } from '../../lib/security-labels'
import { collapseEvents } from '../../lib/account-lists'

// What happened to this account, newest first: sign-ins (and how), passkeys
// added or removed, recovery codes, devices signed out. The labels are in
// client/src/console/lib/security-labels.js.

function securityExtra(event) {
  const detail = event.detail || {}
  const parts = []
  if (detail.device) parts.push(detail.device)
  const tailnetLogin =
    (event.action === 'signed_in' && detail.via === 'tailnet') || event.action === 'tailnet_linked' || event.action === 'tailnet_unlinked'
  if (tailnetLogin && typeof detail.tailnet === 'string') parts.push(detail.tailnet)
  if (detail.otherSessionsEnded) parts.push('other devices signed out')
  else if (event.action === 'sessions_revoked' && detail.sessionsEnded > 1) parts.push(`${detail.sessionsEnded} sessions`)
  if (typeof detail.codesLeft === 'number') parts.push(`${detail.codesLeft} ${detail.codesLeft === 1 ? 'code' : 'codes'} left`)
  if (event.ip) parts.push(event.ip)
  return parts.join(' · ')
}

const securityLogUrl = (before) => `/auth/security-log${before ? `?before=${before}` : ''}`

export function SecurityLog() {
  const log = usePagedLoad(securityLogUrl, 'events')
  const events = log.items
  // Repeats in a row (the same sign-in, device and address) are one line: "Signed in by tailnet ×12".
  const rows = collapseEvents(events, (event) => [event.action, securityLabel(event), securityExtra(event)].join('\u0000'))
  return (
    <Card id="activity" className="scroll-mt-36 lg:scroll-mt-20" data-sw-security-log>
      <CardHeader icon={History} title="Account activity" description="Sign-ins and security changes on your account." />
      {log.error ? (
        <div className="p-4">
          <LoadError error={log.error} onRetry={events.length ? log.loadMore : log.reload} />
        </div>
      ) : null}
      {!log.loading && !log.error && !events.length ? <p className="px-4 py-4 text-sm text-muted sm:px-5">Nothing yet.</p> : null}
      <ul className="divide-y divide-line">
        {rows.map((event) => {
          const warn = event.action === 'signed_in' && (event.detail?.via === 'recovery_code' || event.detail?.newDevice)
          return (
            <li key={event.id} className="flex items-start gap-3 px-4 py-3 sm:px-5" data-sw-security-event={event.action}>
              <span
                className={
                  warn
                    ? 'mt-0.5 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-warn/10 text-warn'
                    : 'mt-0.5 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-surface-2 text-muted'
                }
              >
                {warn ? <ShieldAlert size={14} aria-hidden="true" /> : <ShieldCheck size={14} aria-hidden="true" />}
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-sm text-fg">
                  {securityLabel(event)}
                  {event.count > 1 ? (
                    <span className="ml-1.5 text-muted" data-sw-security-repeat={event.count}>
                      ×{event.count}
                    </span>
                  ) : null}
                </p>
                <p className="mt-0.5 text-xs text-muted">
                  {event.count > 1 ? 'Latest ' : null}
                  <Time value={event.at} />
                  {event.count > 1 ? (
                    <>
                      , first <Time value={event.earliestAt} />
                    </>
                  ) : null}
                  {securityExtra(event) ? ` · ${securityExtra(event)}` : ''}
                </p>
              </div>
            </li>
          )
        })}
      </ul>
      {log.loading ? <Loading /> : null}
      {log.next && !log.loading ? (
        <div className="px-4 pb-4 sm:px-5">
          <Button size="touch" variant="secondary" onClick={log.loadMore} disabled={log.more} className="lg:h-9">
            {log.more ? <Spinner /> : null} Show more
          </Button>
        </div>
      ) : null}
    </Card>
  )
}
