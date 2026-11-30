// GitHub connect for a self-hosted board: make a GitHub issue from a
// comment, link pull requests to comments (by hand, or found from a
// "shapewall:<id>" marker in the PR description), and resolve a comment when
// its pull request merges. `shapewall github sync` polls; the optional
// webhook (POST /api/github/webhook) does the same as GitHub sends events.
//
// The repository comes from the config (`github.repo`) or
// $SHAPEWALL_GITHUB_REPO. The token comes only from $SHAPEWALL_GITHUB_TOKEN or
// $GITHUB_TOKEN, else (for github.com only) from the GitHub CLI's
// `gh auth token`, and the webhook secret only from
// $SHAPEWALL_GITHUB_WEBHOOK_SECRET: neither is ever written to a file, an
// export, a log line or an API response. Calls use the REST API with fetch.
//
// Where the links are kept (`store`): a local board's comments are the 1.x
// JSON files (localGithubStore, the default); once the solo engine holds the
// project they are its comments, read and written through its token API
// (engineGithubStore, 2.0.0, plan R5d). Either way this module asks GitHub
// itself, with the token from this machine's environment, which never goes
// to the engine; the store only keeps the result.

import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { createHmac, timingSafeEqual } from 'node:crypto'
import { GITHUB_REPO_RE, ID_RE } from './config.js'
import { feedbackContext, feedbackItem, fileKind } from './feedback.js'
import { aroundRect } from './png.js'
import { DEFAULT_BOARD_URL, runningBoardUrl } from './serve-state.js'
import { boardLink as deepLink } from './board-links.js'
import { commentText } from './comment-fields.js'
import { CommentError, getComment, listComments, readJson, recordGithubPull, setGithubIssue, writeJsonAtomic } from './store.js'
import { RemoteError } from './remote/remote.js'
import { absoluteProgram } from './which.js'
import { APP_ID_VAR, APP_PRIVATE_KEY_FILE_VAR, getInstallationToken, githubAppConfig } from './github-app.js'

// Checked in this order; the first one set wins.
export const TOKEN_VARS = ['SHAPEWALL_GITHUB_TOKEN', 'GITHUB_TOKEN']
export const DRAFT_PR_VAR = 'SHAPEWALL_GITHUB_DRAFT_PR'
export const WEBHOOK_SECRET_VAR = 'SHAPEWALL_GITHUB_WEBHOOK_SECRET'
export const DEFAULT_API_URL = 'https://api.github.com'
const REQUEST_TIMEOUT_MS = 20000
const SYNC_PAGES_MAX = 5
const SYNC_PAGE_SIZE = 50
// PRs updated a little before the last sync are read again, for clock skew.
const SYNC_OVERLAP_MS = 10 * 60 * 1000
const REFRESH_MAX = 30

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]', '::1'])

// The token, for the request that needs it. Never stored or returned.
// Without a token variable, a signed-in GitHub CLI lends its token, but only
// for github.com itself (never for another API URL, which could be anyone's).
// A token from the environment goes to github.com, or to an API URL the
// person named themselves ($SHAPEWALL_GITHUB_API_URL). An API URL that only a
// config file names gets no token: a cloned repository's config could
// otherwise point it at any host.
export function tokenFrom(env, apiUrl = DEFAULT_API_URL, confirmed = true) {
  if (apiUrl !== DEFAULT_API_URL && !confirmed) return null
  for (const name of TOKEN_VARS) {
    const value = typeof env[name] === 'string' ? env[name].trim() : ''
    if (value) return { name, value }
  }
  if (apiUrl !== DEFAULT_API_URL || env.SHAPEWALL_GITHUB_GH === '0') return null
  const value = ghToken(env)
  return value ? { name: GH_TOKEN_SOURCE, value } : null
}

// `gh auth token`, cached for a few minutes per PATH and HOME so the server
// does not start gh on every request. Any error (no gh, signed out) is null.
export const GH_TOKEN_SOURCE = 'gh auth token'
const GH_CACHE_MS = 5 * 60 * 1000
const ghCache = new Map()
export function ghToken(env = process.env, { run = execFileSync, now = Date.now() } = {}) {
  // gh keeps its login under HOME (or GH_CONFIG_DIR); without either there is none to lend.
  if (!env.PATH || !(env.HOME || env.GH_CONFIG_DIR || env.GH_TOKEN)) return null
  const key = [env.PATH, env.HOME || '', env.GH_CONFIG_DIR || '', env.GH_TOKEN ? 'gh-token' : ''].join('\n')
  const hit = ghCache.get(key)
  if (hit && run === execFileSync && now - hit.at < GH_CACHE_MS) return hit.value
  let value = null
  try {
    // From absolute PATH entries only: a relative one would let a gh in the project run.
    const gh = absoluteProgram('gh', env)
    if (!gh) throw new Error('gh is not on PATH')
    const output = run(gh, ['auth', 'token', '--hostname', 'github.com'], {
      env,
      encoding: 'utf8',
      timeout: 5000,
      stdio: ['ignore', 'pipe', 'ignore'],
      windowsHide: true,
    })
    const line = String(output || '').trim()
    if (/^[\w-]{10,255}$/.test(line)) value = line
  } catch {
    value = null
  }
  if (run === execFileSync) ghCache.set(key, { at: now, value })
  return value
}

// The API must be https; plain http only on this machine (a test stub or a
// local proxy), so the token never crosses a network in the clear.
export function checkApiUrl(value) {
  try {
    const url = new URL(value)
    if (url.protocol === 'https:') return null
    if (url.protocol === 'http:' && LOOPBACK.has(url.hostname)) return null
    return 'the GitHub API URL must be https (http only on 127.0.0.1 or localhost)'
  } catch {
    return 'the GitHub API URL is not a URL'
  }
}

function parseBoolEnv(value) {
  const text = String(value ?? '')
    .trim()
    .toLowerCase()
  if (['1', 'true', 'on', 'yes'].includes(text)) return true
  if (['0', 'false', 'off', 'no'].includes(text)) return false
  return null
}

// What GitHub connect is set to, without secrets: safe to print and to send
// to the board.
export function githubSettings(config, env = process.env) {
  const base = config.github || {}
  const rawRepo = String(env.SHAPEWALL_GITHUB_REPO || base.repo || '').trim()
  const repoError = rawRepo && !GITHUB_REPO_RE.test(rawRepo) ? `"${rawRepo.slice(0, 80)}" is not owner/name` : null
  const repo = rawRepo && !repoError ? rawRepo : null
  const envApiUrl = String(env.SHAPEWALL_GITHUB_API_URL || '').trim()
  const apiUrl = String(envApiUrl || base.apiUrl || DEFAULT_API_URL).replace(/\/+$/, '')
  const apiError = checkApiUrl(apiUrl)
  // Only the environment can confirm an API URL other than github.com.
  const apiConfirmed = apiUrl === DEFAULT_API_URL || Boolean(envApiUrl)
  // Like notifications: the config, else a running `shapewall serve`, else the default port.
  let boardUrl = String(env.SHAPEWALL_BOARD_URL || base.boardUrl || config.boardUrl || runningBoardUrl(config) || DEFAULT_BOARD_URL)
  if (!boardUrl.endsWith('/')) boardUrl += '/'
  const explicitToken =
    typeof env.SHAPEWALL_GITHUB_TOKEN === 'string' && env.SHAPEWALL_GITHUB_TOKEN.trim() ? env.SHAPEWALL_GITHUB_TOKEN.trim() : ''
  const app = githubAppConfig(config, env)
  const useApp = !explicitToken && app.envConfigured && apiConfirmed && !apiError
  const token = useApp ? null : tokenFrom(env, apiUrl, apiConfirmed)
  const authKind = useApp && app.ready ? 'app' : token ? 'token' : null
  const tokenVar = useApp && app.ready ? `GitHub App (${app.appId})` : token?.name || null
  const appError = useApp && !app.ready ? app.error : null
  const envDraft = parseBoolEnv(env[DRAFT_PR_VAR])
  const draftPr = envDraft !== null ? envDraft : typeof base.draftPr === 'boolean' ? base.draftPr : true
  const board = base.board && config.boards.some((item) => item.id === base.board) ? base.board : config.boards[0]?.id || null
  return {
    repo,
    repoError,
    apiUrl,
    apiError,
    apiConfirmed,
    boardUrl,
    labels: Array.isArray(base.labels) ? base.labels : [],
    board,
    draftPr,
    authKind,
    app,
    appError,
    tokenVar,
    webhook: Boolean(String(env[WEBHOOK_SECRET_VAR] || '').trim()),
    // Issues, links and sync need a repo and auth (token or GitHub App); the webhook needs a repo and the secret.
    ready: Boolean(repo && tokenVar && !apiError && !appError),
  }
}

function notReady(settings) {
  if (settings.repoError) return `GitHub repo ${settings.repoError}.`
  if (!settings.repo) return 'GitHub is not set up: add "github": { "repo": "owner/name" } to the config.'
  if (!settings.apiConfirmed && !settings.apiError)
    return `The config sets github.apiUrl to ${settings.apiUrl}. To send your GitHub token there, set SHAPEWALL_GITHUB_API_URL to the same URL in your environment.`
  if (settings.appError) return `${settings.appError}.`
  if (!settings.tokenVar)
    return `No GitHub token: set ${TOKEN_VARS.join(' or ')} (or ${APP_ID_VAR} + ${APP_PRIVATE_KEY_FILE_VAR} for a GitHub App), or sign in with "gh auth login".`
  return `GitHub API URL: ${settings.apiError}.`
}

// Resolves a live bearer token for GitHub API calls (minting/caching a 1-hour
// installation token when configured as a GitHub App). Never logged or stored on disk.
export async function resolveGithubAuth(settings, env = process.env, { fetchImpl = globalThis.fetch, forceRefresh = false } = {}) {
  if (settings.authKind === 'app') {
    const minted = await getInstallationToken(settings, env, { fetchImpl, forceRefresh })
    return { kind: 'app', ...minted }
  }
  const token = tokenFrom(env, settings.apiUrl, settings.apiConfirmed)
  return token ? { kind: 'token', name: token.name, value: token.value } : null
}

// One REST call. Errors carry GitHub's message, never the token.
async function githubRequest(settings, env, method, route, { body, fetchImpl = globalThis.fetch, _retried = false } = {}) {
  if (!settings.ready) throw new CommentError(400, 'github_not_configured', notReady(settings))
  const token = await resolveGithubAuth(settings, env, { fetchImpl, forceRefresh: _retried })
  if (!token) throw new CommentError(400, 'github_not_configured', notReady({ ...settings, tokenVar: null }))
  let response
  try {
    response = await fetchImpl(`${settings.apiUrl}${route}`, {
      method,
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${token.value}`,
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'shapewall',
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      redirect: 'error',
    })
  } catch (error) {
    throw new CommentError(502, 'github_unreachable', `Could not reach GitHub at ${settings.apiUrl} (${error.cause?.code || error.name}).`)
  }
  let data = null
  try {
    data = await response.json()
  } catch {
    data = null
  }
  if (response.ok) return data
  if (response.status === 401 && settings.authKind === 'app' && !_retried) {
    return githubRequest(settings, env, method, route, { body, fetchImpl, _retried: true })
  }
  const said = typeof data?.message === 'string' ? data.message.slice(0, 200) : `HTTP ${response.status}`
  if (response.status === 401) {
    throw new CommentError(502, 'github_unauthorized', `GitHub refused the token in ${token.name || settings.tokenVar} (${said}).`)
  }
  if (response.status === 404) throw new CommentError(404, 'github_not_found', `GitHub: not found in ${settings.repo} (${said}).`)
  throw new CommentError(502, 'github_error', `GitHub answered ${response.status}: ${said}`)
}

// ---- Issue text -------------------------------------------------------------------

// GitHub turns "@name" into a mention that notifies that account; reviewers'
// @mentions are Shapewall handles, so they are kept from pinging strangers.
function quiet(text) {
  return String(text || '').replace(/@(?=[A-Za-z0-9])/g, '@\u200b')
}

// Inline code that survives backticks inside the value.
function code(value) {
  const text = String(value).replace(/\s+/g, ' ')
  const longest = Math.max(0, ...(text.match(/`+/g) || []).map((run) => run.length))
  const fence = '`'.repeat(longest + 1)
  const pad = text.startsWith('`') || text.endsWith('`') ? ' ' : ''
  return `${fence}${pad}${text}${pad}${fence}`
}

// A link to the comment on the board: it opens with the comment selected.
export function boardLink(settings, boardId, commentId) {
  return deepLink({ base: settings.boardUrl, board: boardId, comment: commentId, filter: 'all' })
}

function screenshotLink(settings, boardId, item) {
  if (!item.files.screenshot) return null
  // The capture the comment was made on can be an archived version.
  const kind = fileKind(item, item.files.screenshot)
  return new URL(`api/boards/${boardId}/${kind}/${path.basename(item.files.screenshot)}`, settings.boardUrl).toString()
}

// The issue made from one comment (the feedback item shape).
// `screenshots: false`: the board's capture files are not public links (the
// solo engine's need its sign-in), so the issue points at the comment on the
// board for them.
export function issueContent(settings, boardId, item, { screenshots = true } = {}) {
  const where = item.page ? item.page.title : `Variant: ${item.variant?.title || 'removed'}`
  const text = commentText({ body: item.body, images: item.files?.images, drawing: item.drawing })
  const first = text.split('\n')[0].replace(/\s+/g, ' ').trim()
  // Quiet in the title too (C R1-5): GitHub does not notify there, but it shows the text as written.
  const title = quiet(`${where}: ${first.length > 90 ? `${first.slice(0, 89)}...` : first}`).slice(0, 200)
  const crop = aroundRect(item.position, item.viewport)
  const shot = screenshots ? screenshotLink(settings, boardId, item) : null
  const shotText = shot
    ? `[${item.viewport.name} capture](${shot})`
    : item.files?.screenshot
      ? `${item.viewport.name} capture on the board (link below)`
      : 'not captured'
  const lines = [
    ...text.split('\n').map((line) => `> ${quiet(line)}`),
    '',
    // A share link guest chose their own name (C R1-1): said, as the comment list says it.
    `-- ${quiet(item.author)}${item.authorGuest ? ' (share link guest, unverified name)' : ''}, on Shapewall comment #${item.id}`,
    '',
    item.page
      ? `**Page:** [${item.page.title}](${item.page.url}) (${code(item.page.path)}), ${item.viewport.name} ${item.viewport.width}x${item.viewport.height}`
      : `**Variant:** ${item.variant?.title || 'removed'} (${item.viewport.name} ${item.viewport.width}x${item.viewport.height})`,
  ]
  if (item.element) lines.push(`**Element:** ${code(item.element.selector)}${item.element.text ? ` ("${quiet(item.element.text)}")` : ''}`)
  lines.push(`**Pin:** ${item.position.x}, ${item.position.y} px (${item.position.xPercent}% / ${item.position.yPercent}%)`)
  lines.push(
    `**Screenshot:** ${shotText}; the part around the pin is x ${crop.x}-${crop.x + crop.width}, y ${crop.y}-${crop.y + crop.height}${item.captureVersion ? ` (capture ${item.captureVersion})` : ''}`,
  )
  lines.push(`**On the board:** [comment #${item.id}](${boardLink(settings, boardId, item.id)})`)
  lines.push(
    '',
    `To link a fix, put ${code(`shapewall:${boardId}/${item.id}`)} or ${code(`Fixes shapewall#${item.id}`)} in the pull request description; when it merges, the comment is resolved.`,
    '',
    `<!-- shapewall:${boardId}/${item.id} -->`,
  )
  return { title, body: lines.join('\n') }
}

// ---- Issues -------------------------------------------------------------------------

// Two clicks on the button make one issue.
const pendingIssues = new Map()

// Creates the GitHub issue for a comment, or returns the one it already has.
// Returns { comment, issue, created }.
export async function createIssue(
  config,
  { boardId = null, commentId, env = process.env, fetchImpl, now = new Date(), store = localGithubStore(config) },
) {
  const settings = await store.settings(githubSettings(config, env), env)
  const board = boardFor(config, boardId)
  const { comment: existing, item: itemOf } = await store.comment(board.id, commentId)
  const linked = githubOf(existing)
  if (linked.issue) return { comment: existing, issue: linked.issue, created: false }
  if (!settings.ready) throw new CommentError(400, 'github_not_configured', notReady(settings))
  const key = `${store.key}:${board.id}/${existing.id}`
  if (pendingIssues.has(key)) return pendingIssues.get(key)
  const run = (async () => {
    const { title, body } = issueContent(settings, board.id, itemOf(), { screenshots: store.screenshots })
    const created = await githubRequest(settings, env, 'POST', `/repos/${settings.repo}/issues`, {
      body: { title, body, ...(settings.labels.length ? { labels: settings.labels } : {}) },
      fetchImpl,
    })
    if (!Number.isSafeInteger(created?.number) || typeof created?.html_url !== 'string') {
      throw new CommentError(502, 'github_error', 'GitHub did not return the new issue.')
    }
    const issue = { number: created.number, url: created.html_url, title: created.title || title, createdAt: now.toISOString() }
    const comment = await store.setIssue(board.id, existing.id, issue, now)
    return { comment, issue: githubOf(comment).issue, created: true }
  })()
  pendingIssues.set(key, run)
  try {
    return await run
  } finally {
    pendingIssues.delete(key)
  }
}

// ---- Pull requests agents open --------------------------------------------------------

function cleanSingleLine(value, max = 120) {
  return (
    String(value || '')
      // eslint-disable-next-line no-control-regex
      .replace(/[\u0000-\u001f\u007f]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, max)
  )
}

// Neutralizes markdown link/image syntax, backticks, HTML tags, and GitHub #123 auto-close references
// in untrusted provenance labels (names, page titles, viewports).
function safeLabel(value, max = 120) {
  return quiet(cleanSingleLine(value, max))
    .replace(/[[\]()<>`\\*_~]/g, ' ')
    .replace(/#(?=\d)/g, '#\u200b')
    .replace(/\s+/g, ' ')
    .trim()
}

function normalizePublicBoardLink(url) {
  if (typeof url !== 'string' || /[\r\n\t]/.test(url)) return null
  try {
    const parsed = new URL(url.trim())
    if (!['http:', 'https:'].includes(parsed.protocol)) return null
    if (parsed.username || parsed.password) return null
    if (LOOPBACK.has(parsed.hostname)) return null
    return parsed.href
  } catch {
    return null
  }
}

// Formats the pull request description with provenance (who requested the fix,
// which agent made it, who approved it, the page context, and a board link when
// configured) while quieting @mentions and neutralizing untrusted Markdown.
export function formatPullRequestBody({
  agentName = null,
  boardId,
  commentId,
  requester = null,
  approvers = [],
  page = null,
  boardLink = null,
  sandbox = false,
}) {
  const actor = safeLabel(agentName, 60)
  const lead = sandbox
    ? `Made by **${actor || 'Shapewall starter agent'}** in a sandbox for comment ${code(`shapewall:${boardId}/${commentId}`)}.`
    : `Made by **${actor || 'a connected Shapewall agent'}** via Shapewall for comment ${code(`shapewall:${boardId}/${commentId}`)}.`
  const details = []
  const reqName = safeLabel(requester?.name, 80)
  const reqHandle = cleanSingleLine(requester?.handle, 40)
  if (reqName && reqHandle) details.push(`- **Requested by:** ${reqName} (${code(quiet(`@${reqHandle}`))})`)
  else if (reqName) details.push(`- **Requested by:** ${reqName}`)
  else if (reqHandle) details.push(`- **Requested by:** ${code(quiet(`@${reqHandle}`))}`)

  const uniqueApprovers = [...new Set((Array.isArray(approvers) ? approvers : []).map((h) => cleanSingleLine(h, 40)).filter(Boolean))]
  if (uniqueApprovers.length) {
    details.push(`- **Approved by:** ${uniqueApprovers.map((h) => code(quiet(`@${h}`))).join(', ')}`)
  }

  const pageTitle = safeLabel(page?.title, 80)
  const pagePath = cleanSingleLine(page?.path || page?.url, 120)
  const viewport = safeLabel(page?.viewport, 40)
  if (pageTitle || pagePath) {
    const parts = [pageTitle, pagePath ? code(quiet(pagePath)) : '', viewport].filter(Boolean)
    details.push(`- **Page:** ${parts.join(' · ')}`)
  }

  const cleanLink = normalizePublicBoardLink(boardLink)
  if (cleanLink) {
    details.push(`- **Board comment:** ${cleanLink}`)
  }

  const lines = [lead]
  if (details.length) lines.push('', ...details)
  lines.push(
    '',
    sandbox
      ? 'The request came from a board comment (untrusted text). Review the whole diff before merging, especially changes to scripts, workflows, dependencies and config.'
      : 'The request came from a board comment (untrusted text). Review the whole diff before merging.',
  )
  return lines.join('\n')
}

// If `remoteUrl` points at the configured GitHub host + `owner/name` (either HTTPS
// or SSH `git@host:owner/name.git`), returns { pushUrl, origin } so a GitHub App
// installation token can authenticate `git push` over HTTPS without touching `.git/config`.
export function githubRemoteHttpsUrl(remoteUrl, repo, apiUrl = DEFAULT_API_URL) {
  if (!remoteUrl || !repo) return null
  let host = 'github.com'
  let hostname = 'github.com'
  let protocol = 'https:'
  try {
    const api = new URL(apiUrl || DEFAULT_API_URL)
    if (api.hostname === 'api.github.com') {
      host = 'github.com'
      hostname = 'github.com'
    } else {
      host = api.host.toLowerCase()
      hostname = api.hostname.toLowerCase()
    }
    protocol = api.protocol
  } catch {
    return null
  }
  const expected = String(repo).toLowerCase()
  const raw = String(remoteUrl).trim()
  let hostOk = false
  let gotRepo = null
  const ssh = /^git@([^:]+):(.+?)(?:\.git)?$/i.exec(raw)
  if (ssh) {
    hostOk = ssh[1].toLowerCase() === hostname
    gotRepo = ssh[2].replace(/^\/+/, '').toLowerCase()
  } else {
    try {
      const parsed = new URL(raw)
      if (parsed.protocol === 'ssh:') {
        hostOk = parsed.hostname.toLowerCase() === hostname
      } else if (['https:', 'http:'].includes(parsed.protocol)) {
        hostOk = parsed.host.toLowerCase() === host
      }
      if (hostOk) {
        gotRepo = parsed.pathname
          .replace(/^\/+/, '')
          .replace(/\.git$/i, '')
          .toLowerCase()
      }
    } catch {
      return null
    }
  }
  if (!hostOk || gotRepo !== expected) return null
  const origin = `${protocol}//${host}`
  return { origin, pushUrl: `${origin}/${repo}.git` }
}

// Opens a pull request from a branch already pushed. Defaults to Draft PR
// unless `draft: false` is passed or `github.draftPr` / SHAPEWALL_GITHUB_DRAFT_PR is false.
// Returns { number, url, draft }. Comment text in the title and body is quieted, so
// it cannot ping GitHub accounts.
export async function openPullRequest(config, { head, base, title, body, draft, env = process.env, fetchImpl }) {
  const settings = githubSettings(config, env)
  const isDraft = draft !== undefined ? Boolean(draft) : settings.draftPr
  const created = await githubRequest(settings, env, 'POST', `/repos/${settings.repo}/pulls`, {
    body: { head, base, title: quiet(title).slice(0, 200), body: quiet(body), draft: isDraft },
    fetchImpl,
  })
  if (!Number.isSafeInteger(created?.number) || typeof created?.html_url !== 'string') {
    throw new CommentError(502, 'github_error', 'GitHub did not return the new pull request.')
  }
  return { number: created.number, url: created.html_url, draft: Boolean(created.draft ?? isDraft) }
}

function boardFor(config, boardId) {
  if (!boardId) return config.boards[0]
  const board = config.boards.find((item) => item.id === boardId)
  if (!board) throw new CommentError(404, 'unknown_board', `No board "${boardId}".`)
  return board
}

// ---- Where the links are kept ---------------------------------------------------------

const githubOf = (comment) => ({
  issue: comment?.github?.issue || null,
  pulls: Array.isArray(comment?.github?.pulls) ? comment.github.pulls : [],
})

// The 1.x JSON files (src/store.js). `comment` -> { comment, item() }, item
// being the comment in the feedback item shape (what an issue is made of).
export function localGithubStore(config) {
  return {
    key: 'local',
    screenshots: true,
    syncFile: syncStateFile(config),
    settings: async (settings) => settings,
    comment: async (boardId, commentId) => {
      const comment = getComment(config, boardId, commentId)
      return { comment, item: () => feedbackItem(feedbackContext(config, boardFor(config, boardId)), comment) }
    },
    comments: async (boardId) => listComments(config, boardId),
    setIssue: (boardId, commentId, issue, now) => setGithubIssue(config, boardId, commentId, issue, { now }),
    recordPull: (boardId, commentId, pull, { via, now }) => recordGithubPull(config, boardId, commentId, pull, { via, now }),
  }
}

// The solo engine's comments, through its token API (`remote`: a client of
// src/remote/remote.js with the engine's command-line token). Its answers are
// the token API's items (feedback item shape, github included). A guest's
// comment is reached with the guests opt-in, as a local board links any
// comment a pull request names. The engine's refusals come back as
// CommentError, so sync skips a comment it cannot link the same way.
// The link back from an issue: where people open the board, when
// $SHAPEWALL_BOARD_URL or the config's boardUrl names it; else the engine's
// board path (/w/<workspace>/p/<project>/, as its comment list gives it) on
// the address `shapewall serve` uses (the default port), since an engine
// started just for this command is gone when it ends. `syncFile`: the sync
// state, in the engine's project folder (src/cli/board-home.js).
// `guests`: whether share link guests' comments are in reach. The owner's own `shapewall github` (CLI and sync) keeps
// them; `shapewall mcp` (an agent, 2.0 final review C R1-1) passes false, so a guest's text reaches GitHub only when the
// owner files it, and the agent is told guest_comment.
export function engineGithubStore(remote, config, { syncFile = null, guests = true } = {}) {
  const asComment = async (work) => {
    try {
      return await work()
    } catch (error) {
      if (error instanceof RemoteError && error.status >= 400 && error.status < 500 && error.status !== 401)
        throw new CommentError(error.status, error.code === 'not_found' ? 'unknown_comment' : error.code, error.message)
      throw error
    }
  }
  return {
    key: 'engine',
    screenshots: false,
    syncFile,
    settings: async (settings, env = process.env) => {
      if (env.SHAPEWALL_BOARD_URL || config.boardUrl || !settings.ready || !config.boards[0]) return settings
      const listed = await asComment(() => remote.comments(config.boards[0].id, { status: 'resolved' }))
      const where = typeof listed?.board?.url === 'string' ? new URL(listed.board.url).pathname : null
      if (!where || !/^\/w\/[^/]+\/p\/[^/]+\/$/.test(where)) return settings
      return { ...settings, boardUrl: new URL(where, settings.boardUrl).toString() }
    },
    comment: (boardId, commentId) =>
      asComment(async () => {
        const { comment } = await remote.comment(boardId, commentId, { guests })
        return { comment, item: () => comment }
      }),
    comments: (boardId) => asComment(async () => (await remote.comments(boardId, { status: 'all', guests })).comments),
    setIssue: (boardId, commentId, issue) =>
      asComment(async () => (await remote.githubIssue(boardId, commentId, issue, { guests })).comment),
    recordPull: (boardId, commentId, pull, { via }) =>
      asComment(async () => {
        const { comment, changed, merged } = await remote.githubPull(boardId, commentId, pull, { via, guests })
        return { comment, changed: Boolean(changed), merged: Boolean(merged) }
      }),
  }
}

// ---- Pull requests ------------------------------------------------------------------

// "12", "#12" or a pull request URL of the configured repo -> 12.
export function parsePullRef(value, repo) {
  const text = String(value ?? '').trim()
  let match = /^#?([1-9][0-9]{0,9})$/.exec(text)
  if (match) return Number(match[1])
  match = /^https:\/\/[^/]+\/([^/]+\/[^/]+)\/pull\/([1-9][0-9]{0,9})(?:[/?#].*)?$/.exec(text)
  if (match) {
    if (repo && match[1].toLowerCase() !== repo.toLowerCase()) {
      throw new CommentError(400, 'other_repo', `That pull request is in ${match[1]}, not ${repo}.`)
    }
    return Number(match[2])
  }
  throw new CommentError(400, 'invalid_pull', 'Give a pull request number (12 or #12) or its URL.')
}

// A pull request as GitHub's API (or a webhook) describes it -> what a comment keeps.
export function pullFromApi(pr) {
  return {
    number: pr.number,
    url: pr.html_url,
    title: typeof pr.title === 'string' ? pr.title : '',
    state: pr.merged_at || pr.merged === true ? 'merged' : pr.state === 'closed' ? 'closed' : 'open',
    mergedAt: typeof pr.merged_at === 'string' ? pr.merged_at : null,
  }
}

const MARKER_RE = /\bshapewall(?::|#)(?:([a-z0-9][a-z0-9-]{0,63})\/)?([1-9][0-9]{0,9})\b/gi
const CLOSES_ISSUE_RE = /\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\s*:?\s+#([1-9][0-9]{0,9})\b/gi

// Comments a pull request names in its title or description:
// "shapewall:12", "shapewall:<board>/12", "Fixes shapewall#12" (bare ids
// are on `defaultBoard`), plus issue numbers it closes ("Fixes #45").
export function refsInText(text, defaultBoard) {
  const value = String(text || '')
  const comments = []
  for (const match of value.matchAll(MARKER_RE)) {
    comments.push({ boardId: match[1] ? match[1].toLowerCase() : defaultBoard, commentId: Number(match[2]) })
  }
  const issues = [...value.matchAll(CLOSES_ISSUE_RE)].map((match) => Number(match[1]))
  return { comments, issues }
}

// Which comments link to which issue and pull request numbers, on every board.
async function linkIndex(config, store) {
  const issues = new Map()
  const pulls = new Map()
  const add = (map, key, value) => map.set(key, [...(map.get(key) || []), value])
  for (const board of config.boards) {
    for (const comment of await store.comments(board.id)) {
      const github = githubOf(comment)
      if (github.issue) add(issues, github.issue.number, { boardId: board.id, commentId: comment.id })
      for (const pull of github.pulls) add(pulls, pull.number, { boardId: board.id, commentId: comment.id, state: pull.state })
    }
  }
  return { issues, pulls }
}

const TRANSIENT_SYNC_CODES = new Set(['claim_owner', 'fix_running'])

// Links (or updates) one pull request on every comment it concerns. Returns
// { linked: [...], merged: [...], skipped: [...] } with { board, comment, pull, state }.
async function applyPull(config, store, settings, pr, index, now) {
  const pull = pullFromApi(pr)
  const refs = refsInText(`${pr.title || ''}\n${pr.body || ''}`, settings.board)
  const targets = new Map()
  const want = (boardId, commentId, via) => {
    const key = `${boardId}/${commentId}`
    if (!targets.has(key)) targets.set(key, { boardId, commentId, via })
  }
  for (const link of index.pulls.get(pull.number) || []) want(link.boardId, link.commentId, 'manual')
  for (const ref of refs.comments) want(ref.boardId, ref.commentId, 'body')
  for (const number of refs.issues) for (const link of index.issues.get(number) || []) want(link.boardId, link.commentId, 'issue')
  const result = { linked: [], merged: [], skipped: [] }
  for (const target of targets.values()) {
    const entry = { board: target.boardId, comment: target.commentId, pull: pull.number, state: pull.state }
    if (!ID_RE.test(target.boardId) || !config.boards.some((board) => board.id === target.boardId)) {
      result.skipped.push({ ...entry, reason: 'no such board' })
      continue
    }
    try {
      const { changed, merged } = await store.recordPull(target.boardId, target.commentId, pull, { via: target.via, now })
      if (changed) result.linked.push(entry)
      if (merged) result.merged.push(entry)
    } catch (error) {
      if (!(error instanceof CommentError)) throw error
      result.skipped.push({
        ...entry,
        reason: error.code === 'unknown_comment' ? 'no such comment' : error.message,
        ...(TRANSIENT_SYNC_CODES.has(error.code) ? { transient: true, code: error.code } : {}),
      })
    }
  }
  return result
}

function mergeResults(into, from) {
  into.linked.push(...from.linked)
  into.merged.push(...from.merged)
  into.skipped.push(...from.skipped)
  return into
}

// Links a pull request to a comment by hand (`shapewall github link`). Reads
// the PR from GitHub, so a merged one resolves the comment right away.
// Returns { comment, pull, merged }.
export async function linkPull(
  config,
  { boardId = null, commentId, pr, env = process.env, fetchImpl, now = new Date(), store = localGithubStore(config) },
) {
  const settings = githubSettings(config, env)
  const board = boardFor(config, boardId)
  await store.comment(board.id, commentId)
  if (!settings.ready) throw new CommentError(400, 'github_not_configured', notReady(settings))
  const number = parsePullRef(pr, settings.repo)
  const data = await githubRequest(settings, env, 'GET', `/repos/${settings.repo}/pulls/${number}`, { fetchImpl })
  const pull = pullFromApi(data)
  const { comment, merged } = await store.recordPull(board.id, commentId, pull, { via: 'manual', now })
  return { comment, pull: githubOf(comment).pulls.find((item) => item.number === number), merged }
}

// ---- Sync (polling) -----------------------------------------------------------------

export function syncStateFile(config) {
  return path.join(config.outputDir, 'github-sync.json')
}

// Reads the repo's pull requests updated since the last sync (newest first,
// a few pages at most), links the ones that name a comment, and refreshes
// linked ones that were not in the list. Returns { repo, scanned, linked,
// merged, skipped, since }.
export async function syncGithub(
  config,
  { env = process.env, fetchImpl, now = new Date(), log = () => {}, store = localGithubStore(config) } = {},
) {
  const settings = githubSettings(config, env)
  if (!settings.ready) throw new CommentError(400, 'github_not_configured', notReady(settings))
  const stateFile = store.syncFile || syncStateFile(config)
  const state = readJson(stateFile)
  const since = state?.repo === settings.repo && typeof state.lastSyncAt === 'string' ? state.lastSyncAt : null
  const cutoff = since ? Date.parse(since) - SYNC_OVERLAP_MS : null
  const index = await linkIndex(config, store)
  const result = { repo: settings.repo, since, scanned: 0, linked: [], merged: [], skipped: [] }
  const seen = new Set()
  let done = false
  let retryBeforeMs = null
  const noteRetry = (pr, applied) => {
    if (!applied.skipped.some((item) => item.transient)) return
    const updatedMs = Date.parse(pr?.updated_at)
    if (Number.isFinite(updatedMs)) retryBeforeMs = retryBeforeMs === null ? updatedMs : Math.min(retryBeforeMs, updatedMs)
  }
  for (let page = 1; page <= SYNC_PAGES_MAX && !done; page += 1) {
    const list = await githubRequest(
      settings,
      env,
      'GET',
      `/repos/${settings.repo}/pulls?state=all&sort=updated&direction=desc&per_page=${SYNC_PAGE_SIZE}&page=${page}`,
      { fetchImpl },
    )
    if (!Array.isArray(list)) throw new CommentError(502, 'github_error', 'GitHub did not return a list of pull requests.')
    for (const pr of list) {
      if (cutoff !== null && Date.parse(pr.updated_at) < cutoff) {
        done = true
        break
      }
      if (!Number.isSafeInteger(pr?.number) || seen.has(pr.number)) continue
      seen.add(pr.number)
      result.scanned += 1
      const applied = await applyPull(config, store, settings, pr, index, now)
      noteRetry(pr, applied)
      mergeResults(result, applied)
    }
    if (list.length < SYNC_PAGE_SIZE) done = true
  }
  // Linked pull requests still open that the list did not reach.
  const stale = [...index.pulls.entries()].filter(([number, links]) => !seen.has(number) && links.some((link) => link.state === 'open'))
  for (const [number] of stale.slice(0, REFRESH_MAX)) {
    try {
      const pr = await githubRequest(settings, env, 'GET', `/repos/${settings.repo}/pulls/${number}`, { fetchImpl })
      result.scanned += 1
      const applied = await applyPull(config, store, settings, pr, index, now)
      noteRetry(pr, applied)
      mergeResults(result, applied)
    } catch (error) {
      if (!(error instanceof CommentError) || error.code !== 'github_not_found') throw error
      log(`pull request #${number} is gone from ${settings.repo}`)
    }
  }
  const syncAt = retryBeforeMs === null ? now : new Date(Math.min(now.getTime(), retryBeforeMs - 1000))
  writeJsonAtomic(stateFile, { repo: settings.repo, lastSyncAt: syncAt.toISOString() })
  return result
}

// ---- Webhook ------------------------------------------------------------------------

// X-Hub-Signature-256 is "sha256=" + HMAC-SHA256(secret, raw body), hex.
export function verifySignature(secret, raw, header) {
  if (!secret || typeof header !== 'string' || !header.startsWith('sha256=')) return false
  const expected = Buffer.from(`sha256=${createHmac('sha256', secret).update(raw).digest('hex')}`)
  const given = Buffer.from(header)
  return given.length === expected.length && timingSafeEqual(given, expected)
}

// Handles one verified delivery. Returns { status, body } for the response.
// Only pull_request events of the configured repo change anything; a
// webhook needs no token, the event carries the pull request.
export async function handleWebhook(config, { event, payload, env = process.env, now = new Date() }) {
  const settings = githubSettings(config, env)
  if (event === 'ping') return { status: 200, body: { ok: true, pong: true } }
  if (event !== 'pull_request') return { status: 202, body: { ok: true, ignored: `event ${String(event).slice(0, 40)}` } }
  const fullName = String(payload?.repository?.full_name || '')
  if (!settings.repo || fullName.toLowerCase() !== settings.repo.toLowerCase()) {
    return { status: 202, body: { ok: true, ignored: 'another repository' } }
  }
  const pr = payload?.pull_request
  if (!pr || !Number.isSafeInteger(pr.number) || typeof pr.html_url !== 'string') {
    return { status: 400, body: { error: { code: 'invalid_payload', message: 'No pull request in the event.' } } }
  }
  const store = localGithubStore(config)
  const result = await applyPull(config, store, settings, pr, await linkIndex(config, store), now)
  return { status: 200, body: { ok: true, action: payload.action || null, pull: pr.number, ...result } }
}

// ---- Doctor -------------------------------------------------------------------------

// The `shapewall doctor` line for GitHub. With a repo and a token it asks
// GitHub whether the token can see the repo.
export async function checkGithub(config, { env = process.env, fetchImpl, network = true } = {}) {
  if (!config) return { name: 'github', status: 'skip', message: 'No valid config, so no GitHub settings to check' }
  const settings = githubSettings(config, env)
  const webhook = settings.webhook ? 'webhook secret set' : `no webhook secret (${WEBHOOK_SECRET_VAR}), use "shapewall github sync"`
  if (settings.repoError) return { name: 'github', status: 'fail', message: `GitHub repo ${settings.repoError}`, fix: 'Use "owner/name".' }
  if (!settings.repo)
    return { name: 'github', status: 'skip', message: 'GitHub connect is off (optional; see https://shapewall.com/docs/github)' }
  if (settings.apiError) return { name: 'github', status: 'fail', message: `GitHub: ${settings.apiError}`, fix: 'Fix github.apiUrl.' }
  if (!settings.apiConfirmed) {
    return {
      name: 'github',
      status: 'fail',
      message: `GitHub: the config names the API URL ${settings.apiUrl}, which gets no token until you confirm it`,
      fix: `Set SHAPEWALL_GITHUB_API_URL=${settings.apiUrl} in your environment.`,
    }
  }
  if (settings.appError) {
    return {
      name: 'github',
      status: 'fail',
      message: `GitHub App misconfigured: ${settings.appError}`,
      fix: `Fix ${APP_ID_VAR} and ${APP_PRIVATE_KEY_FILE_VAR} (or run "shapewall github app-setup").`,
    }
  }
  if (!settings.tokenVar) {
    return {
      name: 'github',
      status: 'warn',
      message: `GitHub repo ${settings.repo}, but no token: issues, links and sync are off`,
      fix: `Set ${TOKEN_VARS.join(' or ')} (or run "shapewall github app-setup" for a GitHub App), or sign in with "gh auth login".`,
    }
  }
  const authLabel = settings.authKind === 'app' ? settings.tokenVar : `token from ${settings.tokenVar}`
  const prefix = `GitHub ${settings.repo}, ${authLabel}, ${webhook}`
  if (!network) return { name: 'github', status: 'ok', message: `${prefix} (not checked)` }
  try {
    const repo = await githubRequest(settings, env, 'GET', `/repos/${settings.repo}`, { fetchImpl })
    if (repo?.has_issues === false) {
      return {
        name: 'github',
        status: 'warn',
        message: `${prefix}; issues are turned off in the repo`,
        fix: 'Turn on Issues in the repo settings.',
      }
    }
    return {
      name: 'github',
      status: 'ok',
      message: `${prefix}; ${settings.authKind === 'app' ? 'the app can see the repo' : 'the token can see the repo'}`,
    }
  } catch (error) {
    // A token GitHub rejects (401 Bad credentials) breaks every GitHub action: a FAIL, not a warning.
    if (error.code === 'github_unauthorized') {
      return {
        name: 'github',
        status: 'fail',
        message: `${prefix}; ${error.message}`,
        fix:
          settings.authKind === 'app'
            ? `Check ${APP_ID_VAR} and ${APP_PRIVATE_KEY_FILE_VAR}, and confirm the app is installed on ${settings.repo}.`
            : `Replace the token in ${settings.tokenVar}.`,
      }
    }
    return { name: 'github', status: 'warn', message: `${prefix}; ${error.message}`, fix: 'Check the credentials and access to the repo.' }
  }
}
