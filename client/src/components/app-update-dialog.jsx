import { useCallback, useEffect, useRef, useState } from 'react'
import { ArrowUpCircle, Check, Copy, ExternalLink, RefreshCw } from 'lucide-react'
import { api, STATIC } from '../lib/api'
import { DEMO } from '../lib/demo'
import { Button, Dialog, Input, Spinner, ToggleGroup } from './ui'
import { BUILD, VERSION } from '../lib/app-version'
import { shareUpdateStatus } from '../lib/update-signal'
import { CHECK_ENV, INSTALL_TYPES, RELEASES_URL, updateSignal, updateSteps } from '../../../src/update/signal.js'

const ENDPOINT = '/api/app-update'

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    // No clipboard permission (an insecure origin): the hidden-textarea way.
    const area = document.createElement('textarea')
    area.value = text
    area.setAttribute('readonly', '')
    area.style.cssText = 'position:fixed;top:-1000px;opacity:0'
    document.body.append(area)
    area.select()
    let ok
    try {
      ok = document.execCommand('copy')
    } catch {
      ok = false
    }
    area.remove()
    return ok
  }
}

// One command to run, with a Copy button. Long commands wrap (no sideways scroll).
function CommandRow({ command }) {
  const [copied, setCopied] = useState(null)
  const timer = useRef(0)
  useEffect(() => () => window.clearTimeout(timer.current), [])
  const copy = async () => {
    const ok = await copyText(command)
    setCopied(ok ? 'ok' : 'failed')
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setCopied(null), 1600)
  }
  return (
    <div className="flex items-center gap-1 rounded-md border border-line bg-sunken pl-2.5" data-sw-update-command={command}>
      <code className="min-w-0 flex-1 py-2 font-mono text-xs [overflow-wrap:anywhere] whitespace-pre-wrap text-fg">{command}</code>
      <Button
        variant="ghost"
        size="touch"
        className="shrink-0 gap-1 px-2 font-normal text-muted lg:h-8"
        onClick={copy}
        aria-label={copied === 'ok' ? `Copied: ${command}` : `Copy: ${command}`}
        data-sw-update-copy={copied || 'ready'}
      >
        {copied === 'ok' ? <Check size={13} className="text-ok" aria-hidden="true" /> : <Copy size={13} aria-hidden="true" />}
        <span className="text-xs">{copied === 'ok' ? 'Copied' : copied === 'failed' ? 'Copy failed' : 'Copy'}</span>
      </Button>
    </div>
  )
}

// How to update by hand, for the way this copy was installed (the server
// says which; the person can pick another). Matches docs/updates.md.
function ManualSteps({ install, latest }) {
  const [picked, setPicked] = useState(INSTALL_TYPES.some((type) => type.id === install) ? install : 'npm')
  return (
    <div className="space-y-2" data-sw-update-steps={picked}>
      <p className="font-medium text-fg">How to update</p>
      <ToggleGroup
        label="How Shapewall is installed"
        options={INSTALL_TYPES}
        value={picked}
        onChange={setPicked}
        className="w-full"
        itemClassName="flex-1 px-2 max-lg:h-11"
      />
      {updateSteps(picked, latest).map((step, index) =>
        step.command ? (
          <CommandRow key={index} command={step.command} />
        ) : (
          <p key={index} className="text-xs text-muted">
            {step.text}
          </p>
        ),
      )}
    </div>
  )
}

export default function AppUpdateDialog({ open, onClose, onCloseAutoFocus, transport = api }) {
  const [status, setStatus] = useState(null)
  const [loading, setLoading] = useState(false)
  const [action, setAction] = useState(null)
  const [error, setError] = useState(null)
  const [reconnecting, setReconnecting] = useState(false)
  const [updated, setUpdated] = useState(false)
  // A server without passkeys (the solo engine) asks for a typed confirmation before an apply:
  // { phrase, message } from its confirm_required answer, and what the person typed.
  const [confirmAsk, setConfirmAsk] = useState(null)
  const [typed, setTyped] = useState('')
  const alive = useRef(true)
  const staticView = DEMO || STATIC
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])

  const readStatus = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const result = await transport.get(ENDPOINT)
      shareUpdateStatus(result)
      if (alive.current) setStatus(result)
    } catch (err) {
      if (alive.current)
        setError(err.status === 404 ? 'This installation needs a manual update before in-app updates are available.' : err.message)
    } finally {
      if (alive.current) setLoading(false)
    }
  }, [transport])
  useEffect(() => {
    if (open && !staticView) void readStatus()
    if (open) {
      setConfirmAsk(null)
      setTyped('')
    }
  }, [open, staticView, readStatus])

  const run = async (nextAction, confirmed = null) => {
    setAction(nextAction)
    setError(null)
    setUpdated(false)
    const target = nextAction === 'apply' ? status?.latest : null
    const atTarget = (result) =>
      target &&
      result.job?.state !== 'running' &&
      result.current?.version === target.version &&
      (!target.revision || result.current?.revision === target.revision)
    const deadline = Date.now() + (nextAction === 'apply' ? 960_000 : 90_000)
    try {
      if (nextAction === 'apply' && (!target || (!target.revision && target.version === status?.current?.version))) {
        throw new Error('This update has no distinct build identity. Ask the installer to prepare a versioned release.')
      }
      let result = await transport.post(
        `${ENDPOINT}/${nextAction}`,
        {},
        confirmed ? { headers: { 'X-Shapewall-Confirm': encodeURIComponent(confirmed) } } : undefined,
      )
      if (!alive.current) return
      setConfirmAsk(null)
      setTyped('')
      shareUpdateStatus(result)
      setStatus(result)
      while (
        alive.current &&
        (result.job?.state === 'running' || (nextAction === 'apply' && result.job?.state !== 'failed' && !atTarget(result)))
      ) {
        if (Date.now() >= deadline) throw new Error('Still waiting for the update service. Reopen this panel to refresh its status.')
        await new Promise((resolve) => window.setTimeout(resolve, 1200))
        if (!alive.current) return
        try {
          result = await transport.get(ENDPOINT)
          if (!alive.current) return
          setReconnecting(false)
          shareUpdateStatus(result)
          setStatus(result)
          // A restarted service has a new build and no in-memory job.
          if (nextAction === 'apply' && atTarget(result)) {
            setUpdated(true)
            return
          }
        } catch (err) {
          if (nextAction !== 'apply' || (err.status && err.status < 500)) throw err
          setReconnecting(true)
        }
      }
      if (!alive.current) return
      if (result.job?.state === 'failed')
        throw new Error(result.job.error || 'The update could not finish. Try again or contact the installer.')
      if (nextAction === 'apply' && atTarget(result)) setUpdated(true)
    } catch (err) {
      if (!alive.current) return
      if (nextAction === 'apply' && err.code === 'confirm_required' && err.confirm) {
        setConfirmAsk({ phrase: err.confirm, message: err.message })
        // A wrong phrase says so; the first ask is only the question.
        if (confirmed) setError('That did not match. Type it exactly as shown.')
        return
      }
      setError(err.message || 'Could not reach Shapewall. Check your connection and try again.')
    } finally {
      if (alive.current) {
        setAction(null)
        setReconnecting(false)
      }
    }
  }

  // The background check (src/update/signal.js): only the installation owner gets `release`.
  const release = status?.release || null
  const signal = updateSignal(status)
  // The owner of an install without an update helper: the steps to run by hand.
  const manual = Boolean(release) && !(status?.supported && status?.canUpdate)
  const releaseMessage = signal
    ? null
    : release?.state === 'up-to-date'
      ? 'You are up to date.'
      : release?.state === 'checking'
        ? 'Looking for a newer version…'
        : release?.state === 'error'
          ? 'Could not check for a newer version. Shapewall tries again tomorrow.'
          : null

  // Opened while the server's check runs: read once more when it has had time to answer.
  const releaseState = release?.state
  useEffect(() => {
    if (!open || releaseState !== 'checking') return
    const timer = window.setTimeout(async () => {
      try {
        const result = await transport.get(ENDPOINT)
        shareUpdateStatus(result)
        if (alive.current) setStatus(result)
      } catch {
        // The next open reads it again.
      }
    }, 4000)
    return () => window.clearTimeout(timer)
  }, [open, releaseState, transport])

  const running = action || status?.job?.state === 'running'
  const hasActions = updated || (status?.canUpdate && status?.supported) || error || status?.job?.state === 'running'
  const message = reconnecting
    ? 'Shapewall is restarting. Reconnecting…'
    : action === 'apply'
      ? 'Installing the update. This page may briefly disconnect.'
      : action === 'check'
        ? 'Checking for updates…'
        : updated
          ? 'Update installed. Reload to use the new version.'
          : status?.job?.state === 'running'
            ? 'An update operation is running. Refresh its status in a moment.'
            : status?.job?.state === 'failed'
              ? 'The last update operation did not finish. You can try again.'
              : status?.updateAvailable
                ? `An update is available${status.latest ? `: ${VERSION(status.latest)}` : ''}.`
                : status?.checkedAt
                  ? 'You are up to date.'
                  : 'Check when you want the latest version.'

  return (
    <Dialog
      open={open}
      onClose={onClose}
      onCloseAutoFocus={onCloseAutoFocus}
      title="About & Updates"
      description="Shapewall"
      footer={
        staticView || !hasActions ? null : (
          <div className="flex w-full flex-wrap justify-end gap-2">
            {updated ? (
              <Button size="touch" className="lg:h-9" onClick={() => window.location.reload()} data-sw-app-reload>
                <RefreshCw size={15} aria-hidden="true" /> Reload Shapewall
              </Button>
            ) : null}
            {!updated && status?.canUpdate && status?.supported ? (
              <>
                <Button
                  variant="secondary"
                  size="touch"
                  className="lg:h-9"
                  disabled={Boolean(running || loading)}
                  onClick={() => run('check')}
                  data-sw-app-check
                >
                  <RefreshCw size={15} aria-hidden="true" /> Check for updates
                </Button>
                {status.updateAvailable ? (
                  <Button
                    size="touch"
                    className="lg:h-9"
                    disabled={Boolean(running || loading || (confirmAsk && typed.trim() !== confirmAsk.phrase.trim()))}
                    onClick={() => run('apply', confirmAsk ? typed.trim() : null)}
                    data-sw-app-update
                  >
                    <ArrowUpCircle size={15} aria-hidden="true" /> {confirmAsk ? 'Confirm update' : 'Update now'}
                  </Button>
                ) : null}
              </>
            ) : null}
            {!action && (error || status?.job?.state === 'running') ? (
              <Button variant="secondary" size="touch" className="lg:h-9" disabled={loading} onClick={readStatus}>
                Refresh status
              </Button>
            ) : null}
          </div>
        )
      }
    >
      <div className="space-y-4 p-5 text-sm" data-sw-app-updates>
        <div>
          <p className="font-semibold text-fg">Shapewall {VERSION(BUILD)}</p>
          <p className="mt-1 text-xs text-muted">Created by Dan Baruch</p>
        </div>
        {staticView ? (
          <p className="text-muted">
            {DEMO ? 'This is the public demo.' : 'This is a static export.'} It cannot update a Shapewall installation. Ask the installer
            for a new build.
          </p>
        ) : (
          <>
            {signal ? (
              <div className="rounded-md border border-line bg-surface-2 p-3" data-sw-update-whats-new>
                <p className="font-medium text-fg">Update available</p>
                <p className="mt-1 text-fg tabular-nums">
                  <span aria-hidden="true" data-sw-update-jump>
                    {signal.current} → {signal.latest}
                  </span>
                  <span className="sr-only">
                    From {signal.current} to {signal.latest}
                  </span>
                </p>
                <a
                  href={RELEASES_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mt-1 inline-flex min-h-11 items-center gap-1 text-accent underline-offset-2 hover:underline lg:min-h-8"
                  data-sw-update-notes
                >
                  What’s new <ExternalLink size={12} aria-hidden="true" />
                </a>
              </div>
            ) : null}
            <p className="text-muted">Shapewall never installs an update by itself.</p>
            {status?.current && VERSION(status.current) !== VERSION(BUILD) ? (
              <p className="text-xs text-muted">Server: {VERSION(status.current)}. Reload this page to load its current interface.</p>
            ) : null}
            {loading ? (
              <p className="flex items-start gap-2 text-muted" role="status">
                <Spinner /> Reading installation details…
              </p>
            ) : status ? (
              <>
                {manual ? (
                  releaseMessage ? (
                    <p className="flex items-start gap-2 text-fg" role="status" data-sw-app-update-status>
                      {release.state === 'checking' ? <Spinner /> : null}
                      <span>{releaseMessage}</span>
                    </p>
                  ) : null
                ) : (
                  <>
                    <p className="flex items-start gap-2 text-fg" role="status" data-sw-app-update-status>
                      {action ? <Spinner /> : null}
                      <span>{message}</span>
                    </p>
                    {!status.supported || !status.canUpdate ? (
                      <p className="text-muted">{status.reason || 'Updates are managed by the person who installed Shapewall.'}</p>
                    ) : null}
                  </>
                )}
                {signal && manual ? <ManualSteps install={release.install} latest={signal.latest} /> : null}
                {!manual && status.checkedAt ? (
                  <p className="text-xs text-muted">Last checked: {new Date(status.checkedAt).toLocaleString()}</p>
                ) : null}
                {release ? (
                  <p className="text-xs text-muted" data-sw-update-privacy>
                    {release.state === 'off'
                      ? `Update checks are off (${CHECK_ENV}=off).`
                      : `Shapewall asks npm once a day for the latest version number, nothing else. Turn this off with ${CHECK_ENV}=off.`}
                  </p>
                ) : null}
              </>
            ) : null}
            {confirmAsk && !action && !updated ? (
              <label className="block space-y-2" data-sw-app-update-confirm>
                <span className="block text-fg">{confirmAsk.message}</span>
                <Input
                  value={typed}
                  onChange={(event) => setTyped(event.target.value)}
                  autoFocus
                  autoComplete="off"
                  spellCheck={false}
                  placeholder={confirmAsk.phrase}
                />
              </label>
            ) : null}
            {error ? (
              <p className="text-bad" role="alert">
                {error}
              </p>
            ) : null}
          </>
        )}
      </div>
    </Dialog>
  )
}
