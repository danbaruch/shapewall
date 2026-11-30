import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createVerify, generateKeyPairSync } from 'node:crypto'
import { normalizeConfig } from '../src/config.js'
import {
  checkGithub,
  formatPullRequestBody,
  githubRemoteHttpsUrl,
  githubSettings,
  openPullRequest,
  resolveGithubAuth,
} from '../src/github.js'
import { botAuthorFor, clearGithubAppCache, githubAppConfig, readPrivateKeyFile, runGithubAppSetup, signAppJwt } from '../src/github-app.js'
import { DEFAULT_POLICY, cleanPolicy } from '../src/hosted/agent-policy.js'
import { cleanJob } from '../src/remote/agent-job.js'
import { pushFix } from '../src/remote/agent-fix.js'
import { git } from '../src/agent/starter/worktree.js'

const { privateKey: TEST_PRIVATE_PEM, publicKey: TEST_PUBLIC_PEM } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  privateKeyEncoding: { type: 'pkcs1', format: 'pem' },
  publicKeyEncoding: { type: 'spki', format: 'pem' },
})

function baseConfig(github = { repo: 'acme/site' }, extra = {}) {
  return normalizeConfig({
    baseUrl: 'https://example.com',
    pages: [{ id: 'home', path: '/', title: 'Home' }],
    github,
    ...extra,
  })
}

function mockFetch(routes) {
  const calls = []
  const fetchImpl = async (url, init = {}) => {
    const method = (init.method || 'GET').toUpperCase()
    const body = init.body ? JSON.parse(init.body) : null
    const parsed = new URL(url)
    const key = `${method} ${parsed.pathname}`
    calls.push({ method, path: parsed.pathname, headers: init.headers || {}, body })
    const handler = routes[key]
    if (!handler) {
      return { ok: false, status: 404, json: async () => ({ message: `unexpected ${key}` }) }
    }
    const res =
      typeof handler === 'function' ? await handler({ method, path: parsed.pathname, headers: init.headers || {}, body, calls }) : handler
    const status = res.status ?? 200
    return {
      ok: status >= 200 && status < 300,
      status,
      json: async () => res.body ?? {},
    }
  }
  return { fetchImpl, calls }
}

test('formatPullRequestBody includes requester, agent, approvers, page and public board link while neutralizing markdown and loopback/bad links', () => {
  const body = formatPullRequestBody({
    agentName: 'Claude Studio',
    boardId: 'main',
    commentId: 42,
    requester: { name: 'Ada [click](https://evil.test) Fixes #9', handle: 'ada' },
    approvers: ['jo', 'jo', 'dan'],
    page: { title: 'Pricing', path: '/pricing', viewport: 'desktop' },
    boardLink: 'https://board.example.com/?c=42',
  })
  assert.match(body, /Made by \*\*Claude Studio\*\* via Shapewall for comment `shapewall:main\/42`\./)
  assert.match(body, /- \*\*Requested by:\*\* Ada click https:\/\/evil\.test Fixes #\u200b9 \(`@\u200bada`\)/)
  assert.doesNotMatch(body, /\[click\]\(/)
  assert.match(body, /- \*\*Approved by:\*\* `@\u200bjo`, `@\u200bdan`/)
  assert.match(body, /- \*\*Page:\*\* Pricing · `\/pricing` · desktop/)
  assert.match(body, /- \*\*Board comment:\*\* https:\/\/board\.example\.com\/\?c=42/)

  for (const badLink of [
    'http://127.0.0.1:4600/?c=7',
    'https://board.example.com/\n\nFixes #1',
    'https://user:pass@board.example.com/?c=7',
  ]) {
    const res = formatPullRequestBody({ agentName: null, boardId: 'main', commentId: 7, boardLink: badLink })
    assert.doesNotMatch(res, /Board comment:/)
  }
})

test('draftPr defaults to true and respects config, env, hosted policy, and openPullRequest override', async () => {
  const cfgDefault = baseConfig({ repo: 'acme/site' })
  assert.equal(githubSettings(cfgDefault, { SHAPEWALL_GITHUB_TOKEN: 'ghp_testtoken12345' }).draftPr, true)

  const cfgReady = baseConfig({ repo: 'acme/site', draftPr: false })
  assert.equal(githubSettings(cfgReady, { SHAPEWALL_GITHUB_TOKEN: 'ghp_testtoken12345' }).draftPr, false)
  assert.equal(githubSettings(cfgReady, { SHAPEWALL_GITHUB_TOKEN: 'ghp_testtoken12345', SHAPEWALL_GITHUB_DRAFT_PR: 'true' }).draftPr, true)
  assert.equal(githubSettings(cfgDefault, { SHAPEWALL_GITHUB_TOKEN: 'ghp_testtoken12345', SHAPEWALL_GITHUB_DRAFT_PR: '0' }).draftPr, false)

  // Hosted project agent policy + job cleaning
  assert.equal(DEFAULT_POLICY.draftPr, true)
  assert.equal(cleanPolicy({}).draftPr, true)
  assert.equal(cleanPolicy({ draftPr: false }).draftPr, false)
  assert.throws(() => cleanPolicy({ draftPr: 'no' }), /Invalid draftPr/)

  const cleanedDefault = cleanJob({
    turn: { id: 'turn_0123456789abcdef01234567', board: 'main', thread: 'comment-1', kind: 'fix', comment: 1 },
    messages: [{ role: 'user', text: 'fix it' }],
  })
  assert.equal(cleanedDefault.pr.draft, undefined, 'missing pr.draft stays undefined so repo config draftPr can apply')
  const cleanedReady = cleanJob({
    turn: { id: 'turn_0123456789abcdef01234567', board: 'main', thread: 'comment-1', kind: 'fix', comment: 1 },
    pr: { draft: false },
    messages: [{ role: 'user', text: 'fix it' }],
  })
  assert.equal(cleanedReady.pr.draft, false)

  // openPullRequest sends draft: true by default and honors explicit draft: false
  const { fetchImpl, calls } = mockFetch({
    'POST /repos/acme/site/pulls': ({ body }) => ({
      status: 201,
      body: { number: 99, html_url: 'https://github.com/acme/site/pull/99', draft: body.draft },
    }),
  })
  const env = { SHAPEWALL_GITHUB_TOKEN: 'ghp_testtoken12345' }
  const pr1 = await openPullRequest(cfgDefault, {
    head: 'shapewall/fix-1',
    base: 'main',
    title: 'Fix @someone',
    body: 'Requested by @ada',
    env,
    fetchImpl,
  })
  assert.equal(pr1.draft, true)
  assert.equal(calls[0].body.draft, true)
  assert.match(calls[0].body.body, /@\u200bada/)

  const pr2 = await openPullRequest(cfgDefault, {
    head: 'shapewall/fix-2',
    base: 'main',
    title: 'Ready fix',
    body: 'Ready',
    draft: false,
    env,
    fetchImpl,
  })
  assert.equal(pr2.draft, false)
  assert.equal(calls[1].body.draft, false)
})

test('config refuses GitHub App private keys in shapewall.config.json and accepts numeric appId/installationId', () => {
  assert.throws(
    () => baseConfig({ repo: 'acme/site', privateKey: '-----BEGIN RSA PRIVATE KEY-----' }),
    /github\.privateKey: never put secrets in the config/,
  )
  assert.throws(() => baseConfig({ repo: 'acme/site', appPrivateKey: 'secret' }), /github\.appPrivateKey: never put secrets in the config/)
  const ok = baseConfig({ repo: 'acme/site', appId: 123456, installationId: '789012', draftPr: false })
  assert.equal(ok.github.appId, '123456')
  assert.equal(ok.github.installationId, '789012')
  assert.equal(ok.github.draftPr, false)
  // Committing github.appId in shapewall.config.json must not break contributors using GITHUB_TOKEN without a PEM.
  const contribSettings = githubSettings(ok, { GITHUB_TOKEN: 'ghp_contributor_token123' })
  assert.equal(contribSettings.authKind, 'token')
  assert.equal(contribSettings.appError, null)
  assert.equal(contribSettings.ready, true)
})

test('GitHub App JWT signing, key file permission checks, installation token minting, caching, 401 refresh, and doctor', async (t) => {
  clearGithubAppCache()
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sw-gh-app-'))
  t.after(() => {
    clearGithubAppCache()
    fs.rmSync(tmp, { recursive: true, force: true })
  })

  // 1. Verify RS256 JWT signature
  const jwt = signAppJwt({ appId: '4242', privateKeyPem: TEST_PRIVATE_PEM, now: Date.UTC(2026, 10, 30, 12, 0, 0) })
  const [h, p, sig] = jwt.split('.')
  const verifier = createVerify('RSA-SHA256')
  verifier.update(`${h}.${p}`)
  assert.equal(verifier.verify(TEST_PUBLIC_PEM, Buffer.from(sig, 'base64url')), true)
  const payload = JSON.parse(Buffer.from(p, 'base64url').toString('utf8'))
  assert.equal(payload.iss, '4242')
  assert.equal(payload.exp - payload.iat, 600)

  // 2. Key file mode enforcement (POSIX)
  const keyFile = path.join(tmp, 'app.pem')
  fs.writeFileSync(keyFile, TEST_PRIVATE_PEM, { mode: 0o600 })
  if (process.platform !== 'win32') {
    fs.chmodSync(keyFile, 0o644)
    const badPerm = readPrivateKeyFile(keyFile)
    assert.equal(badPerm.pem, null)
    assert.match(badPerm.error, /chmod 600/)

    const link = path.join(tmp, 'link.pem')
    fs.symlinkSync(keyFile, link)
    const badLink = readPrivateKeyFile(link)
    assert.equal(badLink.pem, null)
    assert.match(badLink.error, /symlink/)

    fs.chmodSync(keyFile, 0o600)
  }
  const goodKey = readPrivateKeyFile(keyFile)
  assert.equal(goodKey.error, null)
  assert.ok(goodKey.pem.includes('BEGIN RSA PRIVATE KEY'))

  // 3. Auto-discover installation + repo-scoped token mint + cache + 401 retry + doctor
  const cfg = baseConfig({ repo: 'acme/site' })
  const env = {
    SHAPEWALL_GITHUB_APP_ID: '4242',
    SHAPEWALL_GITHUB_APP_PRIVATE_KEY_FILE: keyFile,
  }
  const appCfg = githubAppConfig(cfg, env)
  assert.equal(appCfg.ready, true)
  assert.equal(appCfg.appId, '4242')

  const settings = githubSettings(cfg, env)
  assert.equal(settings.authKind, 'app')
  assert.equal(settings.ready, true)

  let mintCount = 0
  let repoCallCount = 0
  const { fetchImpl, calls } = mockFetch({
    'GET /repos/acme/site/installation': () => ({
      status: 200,
      body: { id: 98765, app_slug: 'acme-shapewall' },
    }),
    'POST /app/installations/98765/access_tokens': ({ body }) => {
      assert.deepEqual(body, { repositories: ['site'] })
      mintCount += 1
      return {
        status: 201,
        body: {
          token: `ghs_ephemeral_token_${mintCount}`,
          expires_at: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
        },
      }
    },
    'GET /repos/acme/site': ({ headers }) => {
      repoCallCount += 1
      if (repoCallCount === 1) {
        assert.equal(headers.Authorization, 'Bearer ghs_ephemeral_token_1')
        return { status: 401, body: { message: 'Bad credentials' } }
      }
      assert.equal(headers.Authorization, 'Bearer ghs_ephemeral_token_2')
      return { status: 200, body: { full_name: 'acme/site', has_issues: true } }
    },
  })

  const first = await resolveGithubAuth(settings, env, { fetchImpl })
  const second = await resolveGithubAuth(settings, env, { fetchImpl })
  assert.equal(first.value, 'ghs_ephemeral_token_1')
  assert.equal(second.value, 'ghs_ephemeral_token_1')
  assert.equal(mintCount, 1, 'cached installation token reused')
  assert.deepEqual(first.botAuthor, botAuthorFor('4242', 'acme-shapewall'))
  assert.equal(first.botAuthor.name, 'acme-shapewall[bot]')
  assert.equal(first.botAuthor.email, '4242+acme-shapewall[bot]@users.noreply.github.com')

  // Doctor triggers GET /repos/acme/site -> 401 -> refreshes token once -> succeeds!
  const doc = await checkGithub(cfg, { env, fetchImpl })
  assert.equal(doc.status, 'ok')
  assert.match(doc.message, /GitHub App \(4242\)/)
  assert.match(doc.message, /the app can see the repo/)
  assert.equal(mintCount, 2, '401 cleared cache and refreshed installation token')
  assert.ok(calls.some((c) => c.path === '/repos/acme/site/installation'))

  // Half-configured App fails loudly in doctor
  const brokenDoc = await checkGithub(cfg, { env: { SHAPEWALL_GITHUB_APP_ID: '4242' }, network: false })
  assert.equal(brokenDoc.status, 'fail')
  assert.match(brokenDoc.message, /GitHub App misconfigured/)
})

test('githubRemoteHttpsUrl matches SSH and HTTPS remotes including custom ports and rejects mismatches', () => {
  assert.deepEqual(githubRemoteHttpsUrl('git@github.com:acme/site.git', 'acme/site'), {
    origin: 'https://github.com',
    pushUrl: 'https://github.com/acme/site.git',
  })
  assert.deepEqual(githubRemoteHttpsUrl('https://github.com/acme/site', 'acme/site'), {
    origin: 'https://github.com',
    pushUrl: 'https://github.com/acme/site.git',
  })
  assert.deepEqual(githubRemoteHttpsUrl('https://git.corp:8443/acme/site.git', 'acme/site', 'https://git.corp:8443/api/v3'), {
    origin: 'https://git.corp:8443',
    pushUrl: 'https://git.corp:8443/acme/site.git',
  })
  assert.equal(githubRemoteHttpsUrl('https://git.corp:9999/acme/site.git', 'acme/site', 'https://git.corp:8443/api/v3'), null)
  assert.equal(githubRemoteHttpsUrl('git@github.com:other/repo.git', 'acme/site'), null)
  assert.equal(githubRemoteHttpsUrl('https://evil.example/acme/site.git', 'acme/site'), null)
})

test('runGithubAppSetup 1-click manifest flow verifies CSRF state, rejects bad apiUrl/html_url, and writes 0600 key outside repo', async (t) => {
  await assert.rejects(() => runGithubAppSetup({ apiUrl: 'http://attacker.example' }), /must be https/)
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sw-gh-setup-'))
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }))

  const { fetchImpl } = mockFetch({
    'POST /app-manifests/validcode12345/conversions': () => ({
      status: 201,
      body: {
        id: 777001,
        slug: 'acme-shapewall-bot',
        pem: TEST_PRIVATE_PEM,
        // Cross-origin phishing html_url must be ignored in favor of github.com/apps/<slug>
        html_url: 'https://phishing.example/apps/acme-shapewall-bot',
      },
    }),
  })

  let setupInfo = null
  const setupPromise = runGithubAppSetup({
    org: 'acme',
    name: 'Acme Shapewall Bot',
    configDir: tmp,
    fetchImpl,
    timeoutMs: 10000,
    onReady: (info) => {
      setupInfo = info
    },
  })

  // Wait until loopback server is ready
  while (!setupInfo) await new Promise((r) => setTimeout(r, 10))

  const homeRes = await fetch(setupInfo.url)
  assert.equal(homeRes.status, 200)
  const homeHtml = await homeRes.text()
  assert.match(homeHtml, /https:\/\/github\.com\/organizations\/acme\/settings\/apps\/new/)
  assert.match(homeHtml, /pull_requests/)

  // Bad CSRF state is refused with 400
  const badRes = await fetch(`${setupInfo.url}callback?code=validcode12345&state=wrongstate`)
  assert.equal(badRes.status, 400)

  // Valid CSRF state completes exchange and saves 0600 key
  const okRes = await fetch(`${setupInfo.url}callback?code=validcode12345&state=${setupInfo.state}`)
  assert.equal(okRes.status, 200)
  const okHtml = await okRes.text()
  assert.match(okHtml, /acme-shapewall-bot\[bot\]/)
  assert.doesNotMatch(okHtml, /BEGIN RSA PRIVATE KEY/, 'private key never rendered in HTML')

  const result = await setupPromise
  assert.equal(result.id, '777001')
  assert.equal(result.slug, 'acme-shapewall-bot')
  assert.equal(result.installUrl, 'https://github.com/apps/acme-shapewall-bot/installations/new')
  assert.equal(fs.readFileSync(result.keyFile, 'utf8'), TEST_PRIVATE_PEM)
  if (process.platform !== 'win32') {
    assert.equal(fs.statSync(result.keyFile).mode & 0o777, 0o600)
  }
})

test('pushFix with GitHub App pushes via ephemeral HTTPS token and opens attributed Draft PR (or ready PR when toggled off)', async (t) => {
  clearGithubAppCache()
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sw-pushfix-app-'))
  t.after(() => {
    clearGithubAppCache()
    fs.rmSync(tmp, { recursive: true, force: true })
  })
  const repoDir = path.join(tmp, 'repo')
  fs.mkdirSync(repoDir, { recursive: true })
  await git(['init', '-b', 'main'], { cwd: repoDir })
  await git(['config', 'user.name', 'Test Dev'], { cwd: repoDir })
  await git(['config', 'user.email', 'dev@example.com'], { cwd: repoDir })
  fs.writeFileSync(path.join(repoDir, 'index.html'), '<h1>before</h1>\n')
  await git(['add', 'index.html'], { cwd: repoDir })
  await git(['commit', '-m', 'init'], { cwd: repoDir })
  const base = (await git(['rev-parse', 'HEAD'], { cwd: repoDir })).trim()
  await git(['remote', 'add', 'origin', 'git@github.com:acme/site.git'], { cwd: repoDir })

  await git(['checkout', '-b', 'shapewall/fix-42'], { cwd: repoDir })
  fs.writeFileSync(path.join(repoDir, 'index.html'), '<h1>after</h1>\n')
  await git(['add', 'index.html'], { cwd: repoDir })
  await git(['commit', '-m', 'fix'], { cwd: repoDir })
  const commit = (await git(['rev-parse', 'HEAD'], { cwd: repoDir })).trim()
  await git(['checkout', 'main'], { cwd: repoDir })

  const keyFile = path.join(tmp, 'app.pem')
  fs.writeFileSync(keyFile, TEST_PRIVATE_PEM, { mode: 0o600 })
  const env = {
    SHAPEWALL_GITHUB_APP_ID: '5555',
    SHAPEWALL_GITHUB_APP_PRIVATE_KEY_FILE: keyFile,
  }
  const config = baseConfig({ repo: 'acme/site' }, { dir: repoDir, boardUrl: 'https://board.example.com/' })
  config.dir = repoDir

  const { fetchImpl, calls } = mockFetch({
    'GET /repos/acme/site/installation': () => ({ status: 200, body: { id: 11111, app_slug: 'team-bot' } }),
    'POST /app/installations/11111/access_tokens': () => ({
      status: 201,
      body: { token: 'ghs_push_token_abc', expires_at: new Date(Date.now() + 60 * 60 * 1000).toISOString() },
    }),
    'POST /repos/acme/site/pulls': ({ body }) => ({
      status: 201,
      body: { number: 123, html_url: 'https://github.com/acme/site/pull/123', draft: body.draft },
    }),
  })

  const pushedWith = []
  const record = {
    id: 'run1',
    branch: 'shapewall/fix-42',
    commit,
    base,
    baseName: 'main',
    gitDir: path.join(repoDir, '.git'),
    repo: repoDir,
    board: 'main',
    comment: 42,
    subject: 'Fix hero alignment',
    agentName: 'Team Bot',
    requester: { name: 'Ada Chen', handle: 'ada' },
    approvers: ['jo'],
    page: { title: 'Home', path: '/', viewport: 'desktop' },
    draftPr: true,
    files: [{ rel: 'index.html', path: 'index.html', status: 'modified' }],
  }

  const resDraft = await pushFix({
    config,
    policy: { remote: 'origin' },
    record,
    approvers: ['dan'],
    env,
    fetchImpl,
    push: async (opts) => pushedWith.push(opts),
  })
  assert.equal(resDraft.pushed, true)
  assert.equal(pushedWith[0].pushUrl, 'https://github.com/acme/site.git')
  assert.equal(pushedWith[0].authOrigin, 'https://github.com')
  assert.equal(pushedWith[0].authToken, 'ghs_push_token_abc')
  assert.equal(resDraft.summary.pr.draft, true)
  assert.match(resDraft.line, /Fix ready \(draft PR\): https:\/\/github\.com\/acme\/site\/pull\/123/)
  const prCall = calls.find((c) => c.path === '/repos/acme/site/pulls')
  assert.equal(prCall.body.draft, true)
  assert.match(prCall.body.body, /Made by \*\*Team Bot\*\* via Shapewall/)
  assert.match(prCall.body.body, /Requested by:\*\* Ada Chen/)
  assert.match(prCall.body.body, /Approved by:\*\* `@\u200bjo`, `@\u200bdan`/)
  assert.match(prCall.body.body, /Board comment:\*\* https:\/\/board\.example\.com\//)

  // Toggling draftPr off opens a ready-for-review PR
  const resReady = await pushFix({
    config,
    policy: { remote: 'origin' },
    record,
    draftPr: false,
    env,
    fetchImpl,
    push: async () => {},
  })
  assert.equal(resReady.summary.pr.draft, false)
  assert.match(resReady.line, /^Fix ready: https:\/\/github\.com\/acme\/site\/pull\/123/)
})
