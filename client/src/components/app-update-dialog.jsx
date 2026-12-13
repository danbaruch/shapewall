import { useCallback, useEffect, useRef, useState } from 'react'
import { Check, Copy, ExternalLink } from 'lucide-react'
import { api, STATIC } from '../lib/api'
import { DEMO } from '../lib/demo'
import { Button, Dialog, Spinner, ToggleGroup } from './ui'
import { BUILD, VERSION } from '../lib/app-version'
import { fetchUpdateStatus, useUpdateStatus } from '../lib/update-signal'
import { CHECK_ENV, INSTALL_TYPES, RELEASES_URL, updateSignal, updateSteps } from '../../../src/update/signal.js'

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
function ManualSteps({ install, installKind = null, latest }) {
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
      {updateSteps(picked, latest, { npmKind: picked === 'npm' ? installKind : null }).map((step, index) =>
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
  const status = useUpdateStatus()
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(null)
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
      await fetchUpdateStatus(transport, 0)
    } catch (err) {
      if (alive.current) setError(err.status === 404 ? 'This installation does not report update status yet.' : err.message)
    } finally {
      if (alive.current) setLoading(false)
    }
  }, [transport])

  useEffect(() => {
    if (open && !staticView) void readStatus()
  }, [open, staticView, readStatus])

  const release = status?.release || null
  const signal = updateSignal(status)
  const releaseMessage = signal
    ? null
    : release?.state === 'up-to-date'
      ? 'You are up to date.'
      : release?.state === 'checking'
        ? 'Looking for a newer version…'
        : release?.state === 'error'
          ? 'Could not check for a newer version. Shapewall tries again in an hour.'
          : null

  return (
    <Dialog
      open={open}
      onClose={onClose}
      onCloseAutoFocus={onCloseAutoFocus}
      title="About & Updates"
      description="Shapewall"
      footer={
        staticView || !error ? null : (
          <div className="flex w-full flex-wrap justify-end gap-2">
            <Button variant="secondary" size="touch" className="lg:h-9" disabled={loading} onClick={readStatus}>
              Refresh status
            </Button>
          </div>
        )
      }
    >
      <div className="space-y-4 p-5 text-sm" data-sw-app-updates>
        <div>
          <p className="font-semibold text-fg">Shapewall {VERSION(BUILD)}</p>
          <p className="mt-1 text-xs text-muted">
            Created by{' '}
            <a href="https://danbaruch.com" target="_blank" rel="noopener noreferrer" className="text-inherit no-underline hover:text-fg">
              Dan Baruch
            </a>
          </p>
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
            {loading && !status ? (
              <p className="flex items-start gap-2 text-muted" role="status">
                <Spinner /> Reading installation details…
              </p>
            ) : status ? (
              <>
                {release ? (
                  releaseMessage ? (
                    <p className="flex items-start gap-2 text-fg" role="status" data-sw-app-update-status>
                      {release.state === 'checking' ? <Spinner /> : null}
                      <span>{releaseMessage}</span>
                    </p>
                  ) : null
                ) : (
                  <p className="text-muted" role="status" data-sw-app-update-status>
                    {status.reason || 'Updates are managed by the person who installed Shapewall.'}
                  </p>
                )}
                {signal && release ? (
                  <ManualSteps install={release.install} installKind={release.installKind} latest={signal.latest} />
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
