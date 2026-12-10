// Account: the passkeys you sign in with (add, rename, remove).

import { useEffect, useState } from 'react'
import { Cloud, KeyRound, Pencil, Plus, Smartphone, Trash2 } from 'lucide-react'
import { Badge, Button, Dialog, Input, Spinner, TapTip, Tooltip } from '../../../components/ui'
import { Card, CardHeader, ConfirmDialog, Field, FormError, Notice, Time, demoNote } from '../../components'
import { DEMO } from '../../../lib/demo'
import { api } from '../../lib/api'
import { formatDateTime } from '../../lib/format'
import { createPasskey } from '../../lib/webauthn'
import { useAction, useSession, useToast } from '../../state'
import { currentHash, navigate } from '../../lib/router'
import { ADD_PASSKEY_EVENT } from '../../lib/events'
import { passkeyStorage, passkeyTransports } from '../../lib/security-labels'

export function Passkeys() {
  const { me, refresh } = useSession()
  const toast = useToast()
  const [adding, setAdding] = useState(false)
  const [renaming, setRenaming] = useState(null)
  const [removing, setRemoving] = useState(null)
  const remove = useAction()
  const keys = me.passkeys
  // Mid-move: passkeys made for the old host name stop working when it ends.
  const oldKey = (key) => Boolean(me.movedFrom && key.rpId && key.rpId !== me.rpId)
  const noneHere = Boolean(me.movedFrom) && !keys.some((key) => !oldKey(key))
  // The last passkey that will keep working: old-address ones do not count.
  const working = keys.filter((key) => !oldKey(key))
  const isLast = (key) => (working.length ? working.length === 1 && working[0].id === key.id : keys.length === 1)
  // A passkey a tailnet session added, still on hold: a tailnet session may always take it away again.
  const heldHere = (key) => Boolean(me.heldPasskeys?.some((held) => held.id === key.id && held.canRemove))
  const cannotRemove = (key) => isLast(key) && me.recoveryCodesLeft === 0 && !heldHere(key)
  const cannotRemoveLast = keys.some(cannotRemove)
  const onlyOneDevice = keys.length === 1 && !keys[0].synced
  useEffect(() => {
    const open = () => {
      if (currentHash() !== '#add-passkey') return
      navigate('/account', { replace: true })
      setAdding(true)
    }
    open()
    window.addEventListener(ADD_PASSKEY_EVENT, open)
    return () => window.removeEventListener(ADD_PASSKEY_EVENT, open)
  }, [])

  return (
    <Card id="account-passkeys" className="scroll-mt-36 lg:scroll-mt-20" data-sw-passkeys>
      <CardHeader
        icon={KeyRound}
        title="Passkeys"
        description={demoNote('Add one for each device or password manager you sign in from.')}
        actions={
          <Tooltip content={DEMO ? 'Disabled in the demo.' : 'Register a passkey on this device or in your password manager.'}>
            <Button size="touch" variant="default" onClick={() => setAdding(true)} disabled={DEMO} className="lg:h-9" data-sw-add-passkey>
              <Plus size={16} aria-hidden="true" /> Add a passkey
            </Button>
          </Tooltip>
        }
      />
      <ul className="divide-y divide-line">
        {keys.map((key) => (
          <li key={key.id} className="flex flex-wrap items-center gap-3 px-4 py-3 sm:px-5" data-sw-passkey={key.nickname || 'Passkey'}>
            <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-surface-2 text-muted">
              {key.synced ? <Cloud size={16} aria-hidden="true" /> : <Smartphone size={16} aria-hidden="true" />}
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <p className="truncate text-sm font-medium text-fg">{key.nickname || 'Passkey'}</p>
                <TapTip
                  content={
                    key.synced
                      ? 'Synced across your devices via your password manager or cloud account.'
                      : 'Stored only on this physical device.'
                  }
                >
                  <Badge
                    tone={key.synced ? 'accent' : 'neutral'}
                    className="px-2 py-0.5 text-[11px] max-lg:text-xs"
                    data-sw-passkey-storage={key.storage}
                  >
                    {passkeyStorage(key)}
                  </Badge>
                </TapTip>
                {key.onHoldUntil ? (
                  <TapTip content="Can sign in right away, but waits 24 hours before confirming sensitive changes.">
                    <Badge tone="warn" className="px-2 py-0.5 text-[11px] max-lg:text-xs">
                      On hold until {formatDateTime(key.onHoldUntil)}
                    </Badge>
                  </TapTip>
                ) : null}
                {oldKey(key) ? (
                  <TapTip content="Belongs to the previous server address and stops working after the move ends.">
                    <Badge tone="warn" className="px-2 py-0.5 text-[11px] max-lg:text-xs" data-sw-passkey-old>
                      For {key.rpId}
                    </Badge>
                  </TapTip>
                ) : null}
              </div>
              <p className="mt-0.5 text-xs text-muted">
                {passkeyTransports(key) ? `${passkeyTransports(key)} · ` : ''}Added <Time value={key.createdAt} /> · Last used{' '}
                <Time value={key.lastUsedAt} empty="never" />
              </p>
            </div>
            <div className="flex gap-1">
              <Button
                size="touch"
                variant="ghost"
                onClick={() => setRenaming(key)}
                className="lg:h-8"
                aria-label={`Rename ${key.nickname || 'passkey'}`}
              >
                <Pencil size={15} aria-hidden="true" /> <span className="hidden sm:inline">Rename</span>
              </Button>
              <Tooltip
                content={
                  cannotRemove(key)
                    ? 'Cannot remove your only working passkey with no recovery codes left.'
                    : 'Remove this passkey and sign out other devices.'
                }
              >
                <Button
                  size="touch"
                  variant="danger"
                  onClick={() => {
                    remove.setError(null)
                    setRemoving(key)
                  }}
                  disabled={cannotRemove(key)}
                  className="lg:h-8"
                  aria-label={`Remove ${key.nickname || 'passkey'}`}
                >
                  <Trash2 size={15} aria-hidden="true" /> <span className="hidden sm:inline">Remove</span>
                </Button>
              </Tooltip>
            </div>
          </li>
        ))}
      </ul>
      {noneHere ? (
        <div className="px-4 pb-4 sm:px-5">
          <Notice tone="warn" title={`Add a passkey for ${me.rpId}`} data-sw-passkey-move-notice>
            This server moved from {me.movedFrom.rpId}. Your passkeys belong to the old address and stop working after{' '}
            {formatDateTime(me.movedFrom.endsAt)}. Add one for this address now.
          </Notice>
        </div>
      ) : null}
      {onlyOneDevice && !noneHere ? (
        <div className="px-4 pb-4 sm:px-5">
          <Notice tone="info" title="Add a passkey on another device" data-sw-passkey-another>
            Your only passkey lives on this device. Add one on your phone or in a password manager, so losing this device does not lock you
            out.
          </Notice>
        </div>
      ) : null}
      {cannotRemoveLast ? (
        <div className="px-4 pb-4 sm:px-5">
          <Notice tone="warn">
            {keys.length === 1 ? 'This is your only passkey' : 'Only one of your passkeys works at this address'} and you have no recovery
            codes left, so it cannot be removed. Add another passkey first.
          </Notice>
        </div>
      ) : keys.some((key) => key.onHoldUntil) ? (
        <div className="px-4 pb-4 sm:px-5">
          <Notice tone="info">
            A passkey added after a recovery-code sign-in, or as the first passkey of an account your tailnet signs in, signs you in at
            once, but confirms sensitive changes only after 24 hours.
          </Notice>
        </div>
      ) : null}
      <AddPasskey
        open={adding}
        onClose={() => setAdding(false)}
        onAdded={async () => {
          await refresh()
          setAdding(false)
          toast('Passkey added')
        }}
      />
      <RenamePasskey
        passkey={renaming}
        onClose={() => setRenaming(null)}
        onSaved={async () => {
          await refresh()
          setRenaming(null)
          toast('Passkey renamed')
        }}
      />
      <ConfirmDialog
        open={Boolean(removing)}
        onClose={() => setRemoving(null)}
        title={`Remove ${removing?.nickname || 'this passkey'}?`}
        confirmLabel="Remove passkey"
        tone="danger"
        busy={remove.busy}
        error={remove.error}
        onConfirm={() =>
          remove.run(async () => {
            await api.delete(`/auth/passkeys/${encodeURIComponent(removing.id)}`)
            await refresh()
            setRemoving(null)
            toast('Passkey removed. Other devices were signed out.')
          })
        }
      >
        <p>It stops working at once, and every other device signed in to your account is signed out (this one stays).</p>
        {removing && isLast(removing) ? (
          <p className="text-warn">This is your last working passkey: after this you can only sign in with a recovery code.</p>
        ) : null}
      </ConfirmDialog>
    </Card>
  )
}

function AddPasskey({ open, onClose, onAdded }) {
  const [nickname, setNickname] = useState('')
  // The first passkey of an account that its tailnet signs in: the server asks to confirm the device by name.
  const [confirmDevice, setConfirmDevice] = useState(null)
  const { run, busy, error, setError } = useAction()
  useEffect(() => {
    if (open) {
      setNickname('')
      setConfirmDevice(null)
      setError(null)
    }
  }, [open, setError])
  const add = (event) => {
    event.preventDefault()
    run(async () => {
      const confirmed = confirmDevice ? { confirmDevice } : {}
      let options
      try {
        ;({ options } = await api.post('/auth/passkeys/options', confirmed))
      } catch (failure) {
        if (failure.code !== 'confirm_device' || !failure.details?.device || confirmDevice) throw failure
        setConfirmDevice(failure.details.device)
        return
      }
      const response = await createPasskey(options)
      await api.post('/auth/passkeys/verify', { response, nickname, ...confirmed })
      await onAdded()
    })
  }
  return (
    <Dialog open={open} onClose={() => (busy ? null : onClose())} title="Add a passkey" description="Your browser asks where to save it.">
      <form onSubmit={add} className="space-y-4 px-5 py-4">
        <Field label="Name" hint="So you can tell your passkeys apart.">
          {(props) => (
            <Input
              {...props}
              size="touch"
              value={nickname}
              onChange={(event) => setNickname(event.target.value)}
              maxLength={60}
              placeholder="Work laptop"
              data-sw-passkey-name
            />
          )}
        </Field>
        {confirmDevice ? (
          <Notice tone="warn" title={`Add a passkey from ${confirmDevice}?`} data-sw-passkey-confirm-device>
            This is your account’s first passkey, and your tailnet signed you in, so nothing checks that it is you. It will be on hold for
            24 hours, and every device signed in to your account shows a notice with “Remove it” until then.
          </Notice>
        ) : null}
        <FormError error={error} />
        <div className="sw-dialog-actions flex justify-end gap-2">
          <Button size="touch" variant="secondary" onClick={onClose} disabled={busy} className="lg:h-10">
            Cancel
          </Button>
          <Button type="submit" size="touch" variant="default" disabled={busy} className="lg:h-10" data-sw-passkey-create>
            {busy ? <Spinner /> : <KeyRound size={16} aria-hidden="true" />}{' '}
            {confirmDevice ? 'Yes, add it from this device' : 'Create passkey'}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}

function RenamePasskey({ passkey, onClose, onSaved }) {
  const [nickname, setNickname] = useState('')
  const { run, busy, error, setError } = useAction()
  useEffect(() => {
    if (passkey) {
      setNickname(passkey.nickname || '')
      setError(null)
    }
  }, [passkey, setError])
  const save = (event) => {
    event.preventDefault()
    if (busy || !passkey) return
    run(async () => {
      await api.patch(`/auth/passkeys/${encodeURIComponent(passkey.id)}`, { nickname })
      await onSaved()
    })
  }
  return (
    <Dialog open={Boolean(passkey)} onClose={() => (busy ? null : onClose())} title="Rename passkey">
      <form onSubmit={save} className="space-y-4 px-5 py-4">
        <Field label="Name">
          {(props) => (
            <Input {...props} size="touch" value={nickname} onChange={(event) => setNickname(event.target.value)} maxLength={60} />
          )}
        </Field>
        <FormError error={error} />
        <div className="sw-dialog-actions flex justify-end gap-2">
          <Button size="touch" variant="secondary" onClick={onClose} disabled={busy} className="lg:h-10">
            Cancel
          </Button>
          <Button type="submit" size="touch" variant="default" disabled={busy} className="lg:h-10">
            {busy ? <Spinner /> : null} Save
          </Button>
        </div>
      </form>
    </Dialog>
  )
}
