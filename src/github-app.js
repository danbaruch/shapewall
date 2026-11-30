// GitHub App authentication and 1-click Manifest setup for Shapewall.
//
// Why a GitHub App: shared team agents can push fix branches and open Draft PRs
// under a dedicated `<app>[bot]` identity with short-lived 1-hour installation
// tokens scoped to one repository -- no personal PAT on a shared machine, no
// paid machine-user seat, and engineers stay unblocked from approving PRs.
//
// Secrets (the App private key) live strictly in the environment or a 0600 key
// file outside every repository, never in shapewall.config.json, logs or errors.

import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { createSign, randomBytes, timingSafeEqual } from 'node:crypto'
import { CommentError } from './store.js'

export const APP_ID_VAR = 'SHAPEWALL_GITHUB_APP_ID'
export const APP_INSTALLATION_ID_VAR = 'SHAPEWALL_GITHUB_APP_INSTALLATION_ID'
export const APP_PRIVATE_KEY_VAR = 'SHAPEWALL_GITHUB_APP_PRIVATE_KEY'
export const APP_PRIVATE_KEY_FILE_VAR = 'SHAPEWALL_GITHUB_APP_PRIVATE_KEY_FILE'

const NUMERIC_ID_RE = /^[1-9]\d{0,11}$/
const ORG_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/
const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,60}$/
const CODE_RE = /^[A-Za-z0-9_-]{8,120}$/
const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]', '::1'])
const REQUEST_TIMEOUT_MS = 20000
const TOKEN_REFRESH_MARGIN_MS = 5 * 60 * 1000

const tokenCache = new Map()
const slugCache = new Map()

export function clearGithubAppCache() {
  tokenCache.clear()
  slugCache.clear()
}

export function shellQuote(value) {
  return `'${String(value).replace(/'/g, "'\\''")}'`
}

const b64url = (value) => Buffer.from(value).toString('base64url')

function normalizePem(raw) {
  const text = String(raw || '')
    .replace(/\\n/g, '\n')
    .trim()
  if (!text.includes('BEGIN') || !text.includes('PRIVATE KEY')) return null
  return `${text}\n`
}

function checkSetupApiUrl(value) {
  try {
    const url = new URL(value)
    if (url.username || url.password) return 'the GitHub API URL must not contain credentials'
    if (url.protocol === 'https:') return null
    if (url.protocol === 'http:' && LOOPBACK.has(url.hostname)) return null
    return 'the GitHub API URL must be https (http only on 127.0.0.1 or localhost)'
  } catch {
    return 'the GitHub API URL is not a URL'
  }
}

// Reads a private key PEM from disk with strict ownership and mode checks on POSIX.
export function readPrivateKeyFile(file) {
  let fd
  try {
    fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0) | (fs.constants.O_NONBLOCK || 0))
  } catch (error) {
    if (error.code === 'ENOENT') return { pem: null, error: `${APP_PRIVATE_KEY_FILE_VAR}: file not found (${file})` }
    if (error.code === 'ELOOP') return { pem: null, error: `${APP_PRIVATE_KEY_FILE_VAR}: must be a plain file, not a symlink` }
    return { pem: null, error: `${APP_PRIVATE_KEY_FILE_VAR}: could not read file (${error.code || error.message})` }
  }
  try {
    const stat = fs.fstatSync(fd)
    if (!stat.isFile()) return { pem: null, error: `${APP_PRIVATE_KEY_FILE_VAR}: not a regular file` }
    if (stat.size > 64 * 1024) return { pem: null, error: `${APP_PRIVATE_KEY_FILE_VAR}: key file is too large` }
    if (process.platform !== 'win32') {
      if (typeof process.getuid === 'function' && stat.uid !== process.getuid()) {
        return { pem: null, error: `${APP_PRIVATE_KEY_FILE_VAR}: key file belongs to another user` }
      }
      if (stat.mode & 0o077) {
        return { pem: null, error: `${APP_PRIVATE_KEY_FILE_VAR}: key file is readable by others (run: chmod 600 "${file}")` }
      }
    }
    const pem = normalizePem(fs.readFileSync(fd, 'utf8'))
    if (!pem) return { pem: null, error: `${APP_PRIVATE_KEY_FILE_VAR}: file is not a valid PEM private key` }
    return { pem, error: null }
  } finally {
    fs.closeSync(fd)
  }
}

function resolveKey(env) {
  const keyFile = typeof env[APP_PRIVATE_KEY_FILE_VAR] === 'string' ? env[APP_PRIVATE_KEY_FILE_VAR].trim() : ''
  if (keyFile) {
    const loaded = readPrivateKeyFile(keyFile)
    return { source: APP_PRIVATE_KEY_FILE_VAR, pem: loaded.pem, error: loaded.error }
  }
  const inline = typeof env[APP_PRIVATE_KEY_VAR] === 'string' ? env[APP_PRIVATE_KEY_VAR].trim() : ''
  if (inline) {
    const pem = normalizePem(inline)
    return pem
      ? { source: APP_PRIVATE_KEY_VAR, pem, error: null }
      : { source: APP_PRIVATE_KEY_VAR, pem: null, error: `${APP_PRIVATE_KEY_VAR}: value is not a valid PEM private key` }
  }
  return { source: null, pem: null, error: null }
}

// Summarizes GitHub App configuration without returning secrets.
// `envConfigured`: true only when at least one SHAPEWALL_GITHUB_APP_* env var is set
// on this machine. That way committing non-secret `github.appId` in shapewall.config.json
// never breaks teammates who authenticate with GITHUB_TOKEN or `gh auth login`.
export function githubAppConfig(config, env = process.env) {
  const base = config?.github || {}
  const envAppId = String(env[APP_ID_VAR] ?? '').trim()
  const envInstallId = String(env[APP_INSTALLATION_ID_VAR] ?? '').trim()
  const rawAppId = envAppId || String(base.appId ?? '').trim()
  const rawInstallId = envInstallId || String(base.installationId ?? '').trim()
  const key = resolveKey(env)
  const envConfigured = Boolean(envAppId || envInstallId || key.source)
  const configured = Boolean(rawAppId || rawInstallId || key.source)
  if (!configured) {
    return { configured: false, envConfigured: false, ready: false, appId: null, installationId: null, keySource: null, error: null }
  }
  let error = null
  const appId = NUMERIC_ID_RE.test(rawAppId) ? rawAppId : null
  const installationId = rawInstallId ? (NUMERIC_ID_RE.test(rawInstallId) ? rawInstallId : null) : null
  if (!rawAppId) error = `GitHub App key is set in ${key.source}, but ${APP_ID_VAR} (or github.appId) is missing`
  else if (!appId) error = `${APP_ID_VAR}: expected a positive numeric GitHub App ID`
  else if (rawInstallId && !installationId) error = `${APP_INSTALLATION_ID_VAR}: expected a positive numeric installation ID`
  else if (key.error) error = key.error
  else if (!key.pem) error = `GitHub App ${appId} is configured, but set ${APP_PRIVATE_KEY_FILE_VAR} or ${APP_PRIVATE_KEY_VAR}`
  return {
    configured: true,
    envConfigured,
    ready: Boolean(appId && key.pem && !error),
    appId,
    installationId,
    keySource: key.source,
    error,
  }
}

// RS256 JWT valid for 9 minutes (GitHub allows up to 10 minutes).
export function signAppJwt({ appId, privateKeyPem, now = Date.now() }) {
  const nowSec = Math.floor(now / 1000)
  const header = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))
  const payload = b64url(JSON.stringify({ iat: nowSec - 60, exp: nowSec + 540, iss: String(appId) }))
  const signingInput = `${header}.${payload}`
  const signer = createSign('RSA-SHA256')
  signer.update(signingInput)
  signer.end()
  const signature = signer.sign(privateKeyPem).toString('base64url')
  return `${signingInput}.${signature}`
}

export function botAuthorFor(appId, slug) {
  const cleanSlug = typeof slug === 'string' && SLUG_RE.test(slug.trim().toLowerCase()) ? slug.trim().toLowerCase() : null
  const label = cleanSlug || 'shapewall-app'
  return {
    name: `${label}[bot]`,
    email: `${appId}+${label}[bot]@users.noreply.github.com`,
  }
}

async function appRequest(apiUrl, jwt, method, route, { body, fetchImpl = globalThis.fetch } = {}) {
  let response
  try {
    response = await fetchImpl(`${apiUrl}${route}`, {
      method,
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${jwt}`,
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'shapewall',
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      redirect: 'error',
    })
  } catch (error) {
    throw new CommentError(502, 'github_unreachable', `Could not reach GitHub at ${apiUrl} (${error.cause?.code || error.name}).`)
  }
  let data = null
  try {
    data = await response.json()
  } catch {
    data = null
  }
  if (response.ok) return data
  const said = typeof data?.message === 'string' ? data.message.slice(0, 200) : `HTTP ${response.status}`
  if (response.status === 401) {
    throw new CommentError(502, 'github_unauthorized', `GitHub refused the GitHub App credentials (${said}).`)
  }
  if (response.status === 404) {
    throw new CommentError(404, 'github_not_found', `GitHub App is not installed on this repository (${said}).`)
  }
  throw new CommentError(502, 'github_error', `GitHub App auth failed (${response.status}): ${said}`)
}

// Mints (or returns a cached) 1-hour installation access token scoped strictly to `settings.repo`.
export async function getInstallationToken(
  settings,
  env = process.env,
  { fetchImpl = globalThis.fetch, now = Date.now(), forceRefresh = false } = {},
) {
  const app = settings.app
  if (!app?.ready) throw new CommentError(400, 'github_not_configured', app?.error || 'GitHub App is not configured.')
  if (!settings.repo) throw new CommentError(400, 'github_not_configured', 'GitHub App requires "github.repo" ("owner/name").')
  if (settings.apiUrl !== 'https://api.github.com' && !settings.apiConfirmed) {
    throw new CommentError(
      400,
      'github_not_configured',
      `Set SHAPEWALL_GITHUB_API_URL=${settings.apiUrl} to confirm sending GitHub App credentials there.`,
    )
  }
  const cacheKey = [settings.apiUrl, app.appId, app.installationId || 'auto', settings.repo.toLowerCase()].join('|')
  if (!forceRefresh) {
    const cached = tokenCache.get(cacheKey)
    if (cached && cached.expiresAt - TOKEN_REFRESH_MARGIN_MS > now) return cached
  }
  const key = resolveKey(env)
  if (!key.pem) throw new CommentError(400, 'github_not_configured', key.error || 'GitHub App private key is missing.')
  let jwt
  try {
    jwt = signAppJwt({ appId: app.appId, privateKeyPem: key.pem, now })
  } catch (error) {
    throw new CommentError(400, 'github_not_configured', `GitHub App private key could not sign a JWT (${error.message}).`)
  }

  let installationId = app.installationId
  let appSlug = slugCache.get(`${settings.apiUrl}|${app.appId}`) || null
  if (!installationId) {
    const install = await appRequest(settings.apiUrl, jwt, 'GET', `/repos/${settings.repo}/installation`, { fetchImpl })
    if (!Number.isSafeInteger(install?.id) || install.id < 1) {
      throw new CommentError(502, 'github_error', `GitHub did not return an installation ID for ${settings.repo}.`)
    }
    installationId = String(install.id)
    if (typeof install.app_slug === 'string' && install.app_slug.trim()) {
      appSlug = install.app_slug.trim().toLowerCase()
      slugCache.set(`${settings.apiUrl}|${app.appId}`, appSlug)
    }
  }
  if (!appSlug) {
    const meta = await appRequest(settings.apiUrl, jwt, 'GET', '/app', { fetchImpl }).catch(() => null)
    if (typeof meta?.slug === 'string' && meta.slug.trim()) {
      appSlug = meta.slug.trim().toLowerCase()
      slugCache.set(`${settings.apiUrl}|${app.appId}`, appSlug)
    }
  }
  const repoName = settings.repo.split('/')[1]
  const minted = await appRequest(settings.apiUrl, jwt, 'POST', `/app/installations/${installationId}/access_tokens`, {
    body: { repositories: [repoName] },
    fetchImpl,
  })
  if (typeof minted?.token !== 'string' || !minted.token.trim()) {
    throw new CommentError(502, 'github_error', 'GitHub did not return an installation access token.')
  }
  if (
    Array.isArray(minted.repositories) &&
    minted.repositories.length > 0 &&
    !minted.repositories.some((item) => String(item?.full_name || '').toLowerCase() === settings.repo.toLowerCase())
  ) {
    throw new CommentError(403, 'github_not_found', `GitHub App installation ${installationId} does not match repository ${settings.repo}.`)
  }
  const expiresAt = Date.parse(minted.expires_at) || now + 55 * 60 * 1000
  const entry = {
    name: appSlug ? `GitHub App (${appSlug})` : `GitHub App (${app.appId})`,
    value: minted.token.trim(),
    expiresAt,
    installationId,
    appId: app.appId,
    appSlug,
    botAuthor: botAuthorFor(app.appId, appSlug),
  }
  tokenCache.set(cacheKey, entry)
  return entry
}

// ---- 1-click GitHub App Manifest setup (`shapewall github app-setup`) ----

export function defaultConfigDir(env = process.env) {
  const xdg = typeof env.XDG_CONFIG_HOME === 'string' && env.XDG_CONFIG_HOME.trim() ? env.XDG_CONFIG_HOME.trim() : null
  const home = typeof env.HOME === 'string' && env.HOME.trim() ? env.HOME.trim() : os.homedir()
  return path.join(xdg || path.join(home, '.config'), 'shapewall')
}

function githubWebOrigin(apiUrl) {
  const normalized = String(apiUrl || 'https://api.github.com').replace(/\/+$/, '')
  if (normalized === 'https://api.github.com') return 'https://github.com'
  const url = new URL(normalized)
  return url.origin
}

function safePublicBoardOrigin(boardUrl) {
  if (typeof boardUrl !== 'string' || !boardUrl.trim()) return null
  try {
    const parsed = new URL(boardUrl.trim())
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password || LOOPBACK.has(parsed.hostname)) return null
    return parsed.origin
  } catch {
    return null
  }
}

function safeSlugFrom(raw) {
  const cleaned = String(raw || '')
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 61)
  return SLUG_RE.test(cleaned) ? cleaned : 'shapewall'
}

export function buildAppManifest({ name = 'Shapewall Bot', url = 'https://shapewall.com', callbackUrl, webhookUrl = null }) {
  const cleanName = String(name || 'Shapewall Bot')
    .replace(/[\r\n<>"]/g, ' ')
    .trim()
    .slice(0, 34)
  return {
    name: cleanName || 'Shapewall Bot',
    url,
    redirect_url: callbackUrl,
    public: false,
    default_permissions: {
      contents: 'write',
      pull_requests: 'write',
      issues: 'write',
      metadata: 'read',
    },
    default_events: webhookUrl ? ['pull_request'] : [],
    ...(webhookUrl ? { hook_attributes: { url: webhookUrl, active: true } } : {}),
  }
}

function escapeHtml(value) {
  return String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

function writeKeyFileAtomic(dir, slug, pem) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  if (process.platform !== 'win32') fs.chmodSync(dir, 0o700)
  const safeSlug = safeSlugFrom(slug)
  const target = path.join(dir, `github-app-${safeSlug}.pem`)
  const tmp = `${target}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`
  try {
    fs.writeFileSync(tmp, pem, { mode: 0o600, flag: 'wx' })
    if (process.platform !== 'win32') fs.chmodSync(tmp, 0o600)
    fs.renameSync(tmp, target)
    return target
  } catch (error) {
    fs.rmSync(tmp, { force: true })
    throw error
  }
}

// Starts a loopback-only HTTP server for the GitHub App Manifest flow, exchanges
// the callback code for the App credentials, saves the private key as 0600, and
// resolves with { id, slug, htmlUrl, installUrl, keyFile }.
// Explicit state machine: listening -> exchanging -> settled.
export async function runGithubAppSetup({
  org = null,
  name = 'Shapewall Bot',
  port = 0,
  apiUrl = 'https://api.github.com',
  boardUrl = null,
  configDir = null,
  env = process.env,
  fetchImpl = globalThis.fetch,
  out = () => {},
  timeoutMs = 10 * 60 * 1000,
  onReady = null,
} = {}) {
  const cleanOrg = org ? String(org).trim() : null
  if (cleanOrg && !ORG_RE.test(cleanOrg)) throw new Error(`--org: "${cleanOrg}" is not a valid GitHub organization name.`)
  const normalizedApi = String(apiUrl || 'https://api.github.com')
    .trim()
    .replace(/\/+$/, '')
  const apiError = checkSetupApiUrl(normalizedApi)
  if (apiError) throw new Error(`GitHub API URL: ${apiError}.`)
  const webOrigin = githubWebOrigin(normalizedApi)
  const state = randomBytes(24).toString('hex')
  const stateBuf = Buffer.from(state)
  const dir = configDir || defaultConfigDir(env)
  const publicOrigin = safePublicBoardOrigin(boardUrl)

  return new Promise((resolve, reject) => {
    let phase = 'listening'
    let server
    const exchangeAbort = new AbortController()
    const finish = (err, value) => {
      if (phase === 'settled') return
      phase = 'settled'
      clearTimeout(timer)
      exchangeAbort.abort()
      try {
        server?.close()
        server?.closeIdleConnections?.()
      } catch {
        /* already closed */
      }
      if (err) reject(err)
      else resolve(value)
    }

    const timer = setTimeout(() => {
      finish(new Error('Timed out waiting for GitHub App setup callback. Run "shapewall github app-setup" again.'))
    }, timeoutMs)

    server = http.createServer(async (req, res) => {
      try {
        const reqUrl = new URL(req.url || '/', 'http://127.0.0.1')
        res.setHeader('Cache-Control', 'no-store')
        res.setHeader('Connection', 'close')
        res.setHeader('X-Content-Type-Options', 'nosniff')
        res.setHeader('X-Frame-Options', 'DENY')

        if (req.method === 'GET' && reqUrl.pathname === '/') {
          if (phase !== 'listening') {
            res.writeHead(409, { 'Content-Type': 'text/plain; charset=utf-8' })
            res.end('GitHub App setup is already in progress or finished.')
            return
          }
          const addr = server.address()
          const callbackUrl = `http://127.0.0.1:${addr.port}/callback`
          const manifest = buildAppManifest({
            name,
            url: publicOrigin || 'https://shapewall.com',
            callbackUrl,
            webhookUrl: publicOrigin ? `${publicOrigin}/api/github/webhook` : null,
          })
          const action = cleanOrg
            ? `${webOrigin}/organizations/${encodeURIComponent(cleanOrg)}/settings/apps/new?state=${state}`
            : `${webOrigin}/settings/apps/new?state=${state}`
          const html = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Create Shapewall GitHub App</title>
<style>body{font-family:system-ui,sans-serif;max-width:540px;margin:4rem auto;padding:0 1.25rem;line-height:1.5;color:#111}
button{background:#0f766e;color:#fff;border:0;padding:.75rem 1.25rem;border-radius:8px;font-size:1rem;cursor:pointer}
code{background:#f3f4f6;padding:.15rem .35rem;border-radius:4px}</style></head>
<body>
<h1>Create a Shapewall GitHub App</h1>
<p>This creates a private GitHub App owned by ${cleanOrg ? `<strong>${escapeHtml(cleanOrg)}</strong>` : 'your GitHub account'} with scoped permissions (<code>contents: write</code>, <code>pull_requests: write</code>, <code>issues: write</code>, <code>metadata: read</code>).</p>
<p>The private key is saved locally on this machine (<code>0600</code>) and never sent to Shapewall servers.</p>
<form method="post" action="${escapeHtml(action)}">
  <input type="hidden" name="manifest" value="${escapeHtml(JSON.stringify(manifest))}">
  <button type="submit">Create GitHub App on GitHub</button>
</form>
</body></html>`
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
          res.end(html)
          return
        }

        if (req.method === 'GET' && reqUrl.pathname === '/callback') {
          if (phase !== 'listening') {
            res.writeHead(409, { 'Content-Type': 'text/plain; charset=utf-8' })
            res.end('GitHub App callback already handled.')
            return
          }
          const gotState = String(reqUrl.searchParams.get('state') || '')
          const gotCode = String(reqUrl.searchParams.get('code') || '')
          const gotBuf = Buffer.from(gotState)
          if (gotBuf.length !== stateBuf.length || !timingSafeEqual(gotBuf, stateBuf)) {
            res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' })
            res.end('Invalid state parameter. Start "shapewall github app-setup" again.')
            return
          }
          if (!CODE_RE.test(gotCode)) {
            res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' })
            res.end('Missing or invalid code from GitHub.')
            return
          }
          phase = 'exchanging'
          const response = await fetchImpl(`${normalizedApi}/app-manifests/${encodeURIComponent(gotCode)}/conversions`, {
            method: 'POST',
            headers: {
              Accept: 'application/vnd.github+json',
              'X-GitHub-Api-Version': '2022-11-28',
              'User-Agent': 'shapewall',
            },
            signal: AbortSignal.any([exchangeAbort.signal, AbortSignal.timeout(REQUEST_TIMEOUT_MS)]),
            redirect: 'error',
          })
          if (phase !== 'exchanging') {
            res.writeHead(408, { 'Content-Type': 'text/plain; charset=utf-8' })
            res.end('GitHub App setup timed out before completion.')
            return
          }
          const created = await response.json().catch(() => null)
          if (!response.ok || !Number.isSafeInteger(created?.id) || created.id < 1 || typeof created?.pem !== 'string') {
            const msg = typeof created?.message === 'string' ? created.message.slice(0, 200) : `HTTP ${response.status}`
            res.writeHead(502, { 'Content-Type': 'text/plain; charset=utf-8' })
            res.end(`GitHub manifest exchange failed: ${msg}`)
            finish(new Error(`GitHub manifest exchange failed: ${msg}`))
            return
          }
          const slug = safeSlugFrom(created.slug)
          const pem = normalizePem(created.pem)
          if (!pem) {
            res.writeHead(502, { 'Content-Type': 'text/plain; charset=utf-8' })
            res.end('GitHub returned an invalid private key.')
            finish(new Error('GitHub returned an invalid private key.'))
            return
          }
          if (phase !== 'exchanging') {
            res.writeHead(408, { 'Content-Type': 'text/plain; charset=utf-8' })
            res.end('GitHub App setup timed out before completion.')
            return
          }
          const keyFile = writeKeyFileAtomic(dir, slug, pem)
          let htmlUrl = `${webOrigin}/apps/${slug}`
          if (typeof created.html_url === 'string') {
            try {
              const parsed = new URL(created.html_url)
              if (parsed.origin === webOrigin && !parsed.username && !parsed.password && !parsed.search && !parsed.hash) {
                htmlUrl = parsed.href
              }
            } catch {
              /* fall back to webOrigin/apps/slug */
            }
          }
          const installUrl = `${htmlUrl.replace(/\/+$/, '')}/installations/new`
          const result = { id: String(created.id), slug, htmlUrl, installUrl, keyFile }
          const html = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Shapewall GitHub App Created</title>
<style>body{font-family:system-ui,sans-serif;max-width:600px;margin:4rem auto;padding:0 1.25rem;line-height:1.5;color:#111}
pre{background:#f3f4f6;padding:.85rem;border-radius:8px;overflow:auto}
a.btn{display:inline-block;background:#0f766e;color:#fff;text-decoration:none;padding:.75rem 1.25rem;border-radius:8px;font-weight:600}</style></head>
<body>
<h1>GitHub App created: ${escapeHtml(slug)}[bot]</h1>
<p>Your private key was saved with <code>0600</code> permissions at <code>${escapeHtml(keyFile)}</code>.</p>
<p><strong>Next step 1:</strong> Install the app on the repository you want Shapewall to open PRs in:</p>
<p><a class="btn" href="${escapeHtml(installUrl)}">Install ${escapeHtml(slug)} on GitHub</a></p>
<p><strong>Next step 2:</strong> Export these two environment variables where your agent runs (you can close this tab after installing):</p>
<pre>export ${APP_ID_VAR}=${escapeHtml(result.id)}
export ${APP_PRIVATE_KEY_FILE_VAR}=${escapeHtml(shellQuote(keyFile))}</pre>
</body></html>`
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
          res.end(html)
          finish(null, result)
          return
        }

        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
        res.end('Not found')
      } catch (error) {
        if (!res.headersSent) {
          res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' })
          res.end('Setup error')
        }
        finish(error)
      }
    })

    server.on('error', (error) => finish(error))
    server.listen(port, '127.0.0.1', () => {
      try {
        const addr = server.address()
        const setupUrl = `http://127.0.0.1:${addr.port}/`
        out(`Open this link in your browser to create a private Shapewall GitHub App:\n  ${setupUrl}\n`)
        out('Waiting for GitHub callback (Ctrl-C to cancel)...')
        onReady?.({ port: addr.port, url: setupUrl, state })
      } catch (error) {
        finish(error)
      }
    })
  })
}
