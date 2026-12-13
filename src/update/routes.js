// Update status for a local or solo board: reports the running version and,
// to the installation owner, the daily npm release check (src/update/release-check.js).
// Shapewall never downloads or installs an update by itself.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import express from 'express'
import { settingsRefusal, settingsTokenOk } from '../agent/settings-routes.js'
import { detectInstallKind } from './install-kind.js'
import { createReleaseCheck } from './release-check.js'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const PACKAGE = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'))
const REVISION = /^[a-f0-9]{7,40}$/i
const MANUAL = 'Updates are managed by the person who installed Shapewall.'

function revision(value) {
  return typeof value === 'string' && REVISION.test(value) ? value.toLowerCase() : null
}

export function runningVersion(env = process.env) {
  let metadata
  for (const file of ['dist/client/build-info.json', 'build-info.json']) {
    try {
      metadata = JSON.parse(fs.readFileSync(path.join(ROOT, file), 'utf8'))
      if (revision(metadata?.revision)) break
    } catch {
      metadata = null
    }
  }
  return { version: PACKAGE.version, revision: revision(env.SHAPEWALL_BUILD_REVISION) || revision(metadata?.revision) }
}

// How this copy was installed, for the update steps the dialog shows:
// 'npm' (a project's node_modules, or npx), 'git' (a clone), else 'npm'.
// The solo engine says 'hosted' itself.
export function installType(root = ROOT) {
  return detectInstallKind(root).kind
}

export function appUpdateRouter({
  env = process.env,
  settingsToken = null,
  shared = false,
  readOnly = false,
  owner = null,
  install = null,
  releaseCheck = null,
} = {}) {
  const router = express.Router()
  const current = runningVersion(env)
  const releases = releaseCheck || createReleaseCheck({ env, current: current.version })
  const detected = detectInstallKind()
  const installedAs = ['npm', 'git', 'hosted'].includes(install) ? install : detected.kind
  const installKind = installedAs === 'npm' ? detected.npmKind : null
  const isOwner =
    typeof owner === 'function'
      ? (req) => owner(req) === true
      : (req) => settingsTokenOk(req, settingsToken) && !settingsRefusal(req, { shared })

  router.use((req, res, next) => {
    res.setHeader('Cache-Control', 'no-store')
    next()
  })
  router.get('/', (req, res) => {
    const allowed = !readOnly && isOwner(req)
    // An owner reading the status starts the day's check when one is due; the
    // answer never waits for it (the next read has the result).
    if (allowed) releases.refresh()
    res.json({
      current,
      reason: readOnly ? 'This board is read-only.' : MANUAL,
      // The background check's answer: the installation owner's only (a
      // read-only board shows it to nobody). null for everyone else.
      release: allowed ? { ...releases.view(), install: installedAs, installKind } : null,
    })
  })
  return router
}
