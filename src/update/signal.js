// The "update available" check, shared by the server (src/update/release-check.js,
// which runs it) and the client (the profile menu dot and the About dialog,
// which read it), so both agree on what each state means.
//
// States:
//   off         the check is turned off (SHAPEWALL_UPDATE_CHECK=off, or under test)
//   unknown     not checked yet in this process
//   checking    a check is running (no earlier answer is shown meanwhile)
//   up-to-date  the registry's latest is not newer than the running version
//   available   the registry's latest is newer than the running version
//   error       the last check failed (network, timeout, a bad answer)
//
// One transition table, one guard: `nextReleaseCheck`. Only a successful
// check with a valid, strictly newer version reaches "available", and
// starting a new check or failing one clears it, so a stale or failed check
// never shows a false "available".

export const RELEASE_STATES = ['off', 'unknown', 'checking', 'up-to-date', 'available', 'error']

// Where the release notes live (the dialog links here; no notes are fetched).
export const RELEASES_URL = 'https://github.com/danbaruch/shapewall/releases'
// The env var that turns the check off.
export const CHECK_ENV = 'SHAPEWALL_UPDATE_CHECK'

// SemVer 2.0.0 (an optional leading "v"); build metadata is ignored.
const SEMVER =
  /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*)(?:\.(?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*))*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/

export function parseVersion(value) {
  if (typeof value !== 'string' || value.length > 80) return null
  const match = SEMVER.exec(value.trim())
  if (!match) return null
  return { major: Number(match[1]), minor: Number(match[2]), patch: Number(match[3]), pre: match[4] ? match[4].split('.') : [] }
}

export const isVersion = (value) => parseVersion(value) !== null

// -1, 0 or 1 as a is older, the same as, or newer than b (SemVer precedence,
// prereleases included: 1.5.0-beta.2 < 1.5.0-beta.10 < 1.5.0). null when
// either is not a version.
export function compareVersions(a, b) {
  const x = parseVersion(a)
  const y = parseVersion(b)
  if (!x || !y) return null
  for (const key of ['major', 'minor', 'patch']) if (x[key] !== y[key]) return x[key] < y[key] ? -1 : 1
  if (!x.pre.length || !y.pre.length) return x.pre.length === y.pre.length ? 0 : x.pre.length ? -1 : 1
  for (let i = 0; i < Math.max(x.pre.length, y.pre.length); i += 1) {
    if (i >= x.pre.length) return -1
    if (i >= y.pre.length) return 1
    const [p, q] = [x.pre[i], y.pre[i]]
    if (p === q) continue
    const [pn, qn] = [/^\d+$/.test(p), /^\d+$/.test(q)]
    if (pn && qn) return Number(p) < Number(q) ? -1 : 1
    if (pn !== qn) return pn ? -1 : 1
    return p < q ? -1 : 1
  }
  return 0
}

// The state machine. `check` is { state, latest, checkedAt }; events:
//   { type: 'start' }                              unknown | up-to-date | available | error -> checking
//   { type: 'success', latest, current, at }       checking -> available | up-to-date (error when latest is not a version)
//   { type: 'failure', at }                        checking -> error
// Anything else (and every event while off) leaves it as it is.
export function nextReleaseCheck(check, event) {
  const state = check?.state
  if (state === 'off' || !RELEASE_STATES.includes(state)) return check
  if (event?.type === 'start') return state === 'checking' ? check : { state: 'checking', latest: null, checkedAt: check.checkedAt || null }
  if (state !== 'checking') return check
  if (event?.type === 'success') {
    const order = compareVersions(event.latest, event.current)
    if (order === null) return { state: 'error', latest: null, checkedAt: event.at }
    return order > 0
      ? { state: 'available', latest: event.latest, checkedAt: event.at }
      : { state: 'up-to-date', latest: event.latest, checkedAt: event.at }
  }
  if (event?.type === 'failure') return { state: 'error', latest: null, checkedAt: event.at }
  return check
}

// What the client shows: the newer version, or null (no dot, no row). Checks
// the running server's version again, so an answer from before a restart
// onto the new version never reads as an update.
export function updateSignal(status) {
  const release = status?.release
  if (!release || release.state !== 'available') return null
  const running = status.current?.version
  if (!isVersion(release.latest) || compareVersions(release.latest, running) !== 1) return null
  return { latest: release.latest, current: running }
}

// How to update by hand, per install type (docs/updates.md says the same).
// Each step: { command } to copy, or { text } to read.
export function updateSteps(install, latest, { npmKind = null } = {}) {
  const tag = isVersion(latest) ? `v${String(latest).replace(/^v/, '')}` : 'vX.Y.Z'
  if (install === 'git')
    return [
      { command: 'git fetch origin --tags' },
      { command: `git checkout ${tag}` },
      { command: 'npm ci' },
      { command: 'npm run build' },
      { text: 'Then restart Shapewall.' },
    ]
  if (install === 'hosted')
    return [
      { text: 'Back up first:' },
      { command: 'npx shapewall hosted backup --to ./shapewall-backups' },
      { command: 'npm install shapewall@latest' },
      { text: 'Then restart Shapewall.' },
    ]
  if (npmKind === 'global')
    return [
      { command: 'shapewall update' },
      { text: 'Or update with npm directly:' },
      { command: 'npm install -g shapewall@latest' },
      { text: 'Then restart Shapewall.' },
    ]
  if (npmKind === 'npx') return [{ command: 'npx shapewall@latest serve' }, { text: 'Passing @latest bypasses the cached npx copy.' }]
  return [
    { command: 'npm install --save-dev shapewall@latest' },
    { text: 'Or run shapewall update in this project, then restart Shapewall.' },
  ]
}

export const INSTALL_TYPES = [
  { id: 'npm', label: 'npm project' },
  { id: 'git', label: 'Git clone' },
  { id: 'hosted', label: 'Hosted' },
]
