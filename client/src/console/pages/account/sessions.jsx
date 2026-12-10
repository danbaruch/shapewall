// Account: signed-in devices. Sessions of the same device and address are one
// row (lib/account-lists.js); this browser's row signs this browser out, any
// other row signs its sessions out, and the header signs out every other device.

import { useEffect, useRef, useState } from 'react'
import { LogOut, Monitor, ShieldAlert, Smartphone } from 'lucide-react'
import { Badge, Button, TapTip, Tooltip } from '../../../components/ui'
import { Card, CardHeader, ConfirmDialog, LoadError, Loading, Time } from '../../components'
import { api } from '../../lib/api'
import { groupSessions, isMobileDevice, sameVia } from '../../lib/account-lists'
import { useAction, useLoad, useSession, useSignOut, useToast } from '../../state'

const VIA_WORDS = { tailnet: 'Signed in by tailnet', local: 'Signed in from the terminal' }
const deviceName = (group) => group?.device || 'Unknown device'

export function Sessions() {
  const toast = useToast()
  const sessions = useLoad('/auth/sessions')
  const { me } = useSession()
  // Removing a passkey signs out the other devices: show that.
  const passkeyCount = me.passkeys.length
  const reloadSessions = sessions.reload
  const shownCount = useRef(passkeyCount)
  useEffect(() => {
    if (shownCount.current === passkeyCount) return
    shownCount.current = passkeyCount
    reloadSessions()
  }, [passkeyCount, reloadSessions])
  const [ending, setEnding] = useState(null)
  const [allOthers, setAllOthers] = useState(false)
  const [leaving, setLeaving] = useState(false)
  const endOne = useAction()
  const endOthers = useAction()
  const leave = useAction()
  const list = sessions.data?.sessions || []
  const others = list.filter((item) => !item.current)
  const groups = groupSessions(list)
  // Every session came in the same way (a tailnet-only server): said once in the description, not on each row.
  const allVia = sameVia(list)
  const signOut = useSignOut()
  const description = [
    'Sessions last 30 days from last use (90 at most).',
    allVia && VIA_WORDS[allVia] ? `All ${VIA_WORDS[allVia].charAt(0).toLowerCase()}${VIA_WORDS[allVia].slice(1)}.` : '',
  ]
    .filter(Boolean)
    .join(' ')
  return (
    <Card id="account-devices" className="scroll-mt-36 lg:scroll-mt-20" data-sw-sessions>
      <CardHeader
        icon={Monitor}
        title="Signed-in devices"
        description={description}
        actions={
          others.length ? (
            <Tooltip content="End every session except this browser's.">
              <Button
                size="touch"
                variant="secondary"
                onClick={() => {
                  endOthers.setError(null)
                  setAllOthers(true)
                }}
                className="lg:h-9"
                data-sw-signout-others
              >
                Sign out other devices
              </Button>
            </Tooltip>
          ) : null
        }
      />
      {sessions.loading ? <Loading /> : null}
      {sessions.error ? (
        <div className="p-4">
          <LoadError error={sessions.error} onRetry={sessions.reload} />
        </div>
      ) : null}
      <ul className="divide-y divide-line">
        {groups.map((group) => (
          <li
            key={group.key}
            className="flex flex-wrap items-center gap-3 px-4 py-3 sm:px-5"
            data-sw-session={group.current ? 'current' : 'other'}
            data-sw-session-count={group.count}
          >
            <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-surface-2 text-muted">
              {isMobileDevice(group.device) ? <Smartphone size={16} aria-hidden="true" /> : <Monitor size={16} aria-hidden="true" />}
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-sm font-medium break-words text-fg">{deviceName(group)}</p>
                {group.current ? (
                  <Badge tone="ok" className="px-2 py-0.5 text-[11px] max-lg:text-xs">
                    This device
                  </Badge>
                ) : null}
                {group.count > 1 ? (
                  <TapTip content="Separate sign-ins from this device and address: each browser or terminal that signed in has its own session.">
                    <Badge className="px-2 py-0.5 text-[11px] max-lg:text-xs" data-sw-session-group>
                      {group.count} sessions
                    </Badge>
                  </TapTip>
                ) : null}
                {!allVia && group.via === 'tailnet' ? (
                  <TapTip content="Signed in by your Tailscale login; works only on your tailnet.">
                    <Badge className="px-2 py-0.5 text-[11px] max-lg:text-xs" data-sw-session-tailnet>
                      Signed in by tailnet
                    </Badge>
                  </TapTip>
                ) : null}
                {!allVia && group.via === 'local' ? (
                  <TapTip content="Signed in with a one-time link from the terminal that runs the server.">
                    <Badge className="px-2 py-0.5 text-[11px] max-lg:text-xs" data-sw-session-local>
                      Signed in from the terminal
                    </Badge>
                  </TapTip>
                ) : null}
                {group.via === 'recovery' ? (
                  <TapTip content="Signed in using a one-time recovery code.">
                    <Badge tone="warn" className="px-2 py-0.5 text-[11px] max-lg:text-xs">
                      <ShieldAlert size={11} aria-hidden="true" /> Recovery code
                    </Badge>
                  </TapTip>
                ) : null}
              </div>
              <p className="mt-0.5 text-xs text-muted">
                {group.count > 1 ? 'First signed in' : 'Signed in'} <Time value={group.createdAt} /> · Active{' '}
                <Time value={group.lastSeenAt} />
                {group.ip ? ` · ${group.ip}` : ''}
              </p>
            </div>
            <div className="sw-head-actions flex flex-wrap gap-2">
              {group.current ? (
                <Button
                  size="touch"
                  variant="secondary"
                  onClick={() => {
                    leave.setError(null)
                    setLeaving(true)
                  }}
                  className="lg:h-8"
                  data-sw-signout
                >
                  <LogOut size={15} aria-hidden="true" /> Sign out of this browser
                </Button>
              ) : null}
              {group.others.length ? (
                <Button
                  size="touch"
                  variant="danger"
                  onClick={() => {
                    endOne.setError(null)
                    setEnding(group)
                  }}
                  className="lg:h-8"
                  data-sw-end-session
                >
                  {group.current ? `Sign out the other ${group.others.length}` : 'Sign out'}
                </Button>
              ) : null}
            </div>
          </li>
        ))}
      </ul>
      <ConfirmDialog
        open={Boolean(ending)}
        onClose={() => setEnding(null)}
        title={
          ending?.others.length > 1
            ? `Sign out ${ending.others.length} sessions of ${deviceName(ending)}?`
            : `Sign out ${deviceName(ending)}?`
        }
        confirmLabel={ending?.others.length > 1 ? 'Sign them out' : 'Sign it out'}
        tone="danger"
        busy={endOne.busy}
        error={endOne.error}
        onConfirm={() =>
          endOne.run(async () => {
            // One by one; a session already gone (it expired, or was signed out elsewhere) counts as done, and
            // the rest still go. Whatever really failed is said at the end.
            let failed = null
            for (const item of ending.others) {
              try {
                await api.delete(`/auth/sessions/${item.id}`)
              } catch (error) {
                if (error?.status !== 404) failed = failed || error
              }
            }
            await sessions.reload()
            if (failed) throw failed
            setEnding(null)
            toast(ending.others.length > 1 ? 'Signed out those sessions' : 'Signed out that device')
          })
        }
      >
        <p>
          {ending?.ip ? <>{ending.ip}, last active </> : 'Last active '}
          {ending ? <Time value={ending.lastSeenAt} /> : null}.{' '}
          {ending?.others.length > 1 ? 'Each of those browsers has to sign in again.' : 'That browser has to sign in again.'}
        </p>
      </ConfirmDialog>
      <ConfirmDialog
        open={allOthers}
        onClose={() => setAllOthers(false)}
        title="Sign out every other device?"
        confirmLabel="Sign out others"
        tone="danger"
        busy={endOthers.busy}
        error={endOthers.error}
        onConfirm={() =>
          endOthers.run(async () => {
            const result = await api.post('/auth/sessions/revoke-others', {})
            sessions.setData(result)
            setAllOthers(false)
            toast('Signed out everywhere else')
          })
        }
      >
        <p>Only this browser stays signed in.</p>
      </ConfirmDialog>
      <ConfirmDialog
        open={leaving}
        onClose={() => setLeaving(false)}
        title="Sign out of this browser?"
        confirmLabel="Sign out"
        busy={leave.busy}
        error={leave.error}
        onConfirm={() => leave.run(signOut)}
      >
        <p>
          {me.via === 'tailnet'
            ? 'This browser stays signed out until you choose to continue with your tailnet login. Your other devices stay signed in.'
            : 'You need to sign in again here. Your other devices stay signed in.'}
        </p>
      </ConfirmDialog>
    </Card>
  )
}
