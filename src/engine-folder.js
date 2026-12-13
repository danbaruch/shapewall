// Where the solo engine keeps a project's data: <outputDir>/.engine/.
// Core on purpose: needs nothing from src/hosted/.
//
// Board folders are named by board id (ID_RE: a lowercase letter or digit
// first), so a dotted name can never be a board's, and no board id has to be
// reserved for it.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'

export const ENGINE_DIR = '.engine'
export const ENGINE_DB = 'shapewall.db'
export const engineDir = (outputDir) => path.join(outputDir, ENGINE_DIR)

export class EngineFolderError extends Error {}

// The project's own output folder for an outputDir that may be the engine's
// project folder (<root>/.engine/files/<workspace>/<project>, what
// src/cli/board-home.js points the board writers at): <root>. Any other
// folder is its own. -> { root, engine }.
export function projectRoot(outputDir) {
  const dir = path.resolve(outputDir)
  const files = path.dirname(path.dirname(dir))
  if (path.basename(files) === 'files' && path.basename(path.dirname(files)) === ENGINE_DIR)
    return { root: path.dirname(path.dirname(files)), engine: true }
  return { root: dir, engine: false }
}

// The engine's workspace and project ids, read from a private copy of its
// database (so a WAL database is never touched on disk): { workspaceId,
// projectId, problem }, or null when the engine has no database yet.
export async function readSoloProjectIds(outputDir) {
  const file = path.join(engineDir(outputDir), ENGINE_DB)
  if (!fs.existsSync(file)) return null
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shapewall-engine-'))
  let db
  try {
    for (const suffix of ['', '-wal']) if (fs.existsSync(file + suffix)) fs.copyFileSync(file + suffix, path.join(dir, ENGINE_DB + suffix))
    const { DatabaseSync } = await import('node:sqlite')
    db = new DatabaseSync(path.join(dir, ENGINE_DB))
    const hasTable = (name) => Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name))
    if (hasTable('solo_binding')) {
      const bound = db.prepare('SELECT workspace_id, project_id FROM solo_binding WHERE id = 1').get()
      if (bound) return { workspaceId: bound.workspace_id, projectId: bound.project_id, problem: null }
    }
    if (!hasTable('users') || !hasTable('workspaces') || !hasTable('projects')) return { workspaceId: null, projectId: null, problem: null }
    const users = db.prepare('SELECT id FROM users ORDER BY created_at').all()
    const workspaces = db.prepare('SELECT id FROM workspaces ORDER BY created_at').all()
    if (!users.length && !workspaces.length) return { workspaceId: null, projectId: null, problem: null }
    if (users.length !== 1 || workspaces.length !== 1)
      return {
        workspaceId: null,
        projectId: null,
        problem: 'The engine folder holds more than one account or workspace, so it is not a solo engine.',
      }
    const projects = db.prepare('SELECT id FROM projects WHERE workspace_id = ?').all(workspaces[0].id)
    if (projects.length > 1)
      return {
        workspaceId: null,
        projectId: null,
        problem: 'The engine folder holds more than one project, so it is not a solo engine.',
      }
    return { workspaceId: workspaces[0].id, projectId: projects[0]?.id || null, problem: null }
  } finally {
    try {
      db?.close()
    } catch {
      /* already closed */
    }
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

// The engine's folder must never be committed: it holds the database, the
// signing secret and sign-in keys. Refuses when git tracks anything in it,
// and drops a .gitignore of `*` in it (for an outputDir that `shapewall
// init` did not add to the project's .gitignore). Returns the folder.
// skipGitCheck (serve --skip-git-check): for a folder git cannot be asked
// about; the person checks it themselves.
export function prepareEngineFolder(config, { git = 'git', skipGitCheck = false } = {}) {
  const dir = engineDir(config.outputDir)
  const tracked = skipGitCheck ? [] : gitTracked(dir, { git })
  if (tracked.length)
    throw new EngineFolderError(
      `Refusing to start: git tracks files in ${dir} (${tracked.slice(0, 3).join(', ')}${tracked.length > 3 ? ', ...' : ''}). It holds the engine's database and secrets; remove them from git (git rm -r --cached) and keep the folder ignored.`,
    )
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  try {
    fs.chmodSync(dir, 0o700)
  } catch {
    /* not ours to change (Windows) */
  }
  const ignore = path.join(dir, '.gitignore')
  if (!fs.existsSync(ignore)) fs.writeFileSync(ignore, '# The solo engine: database and secrets. Never commit.\n*\n')
  return dir
}

const realpath = (file) => {
  try {
    return fs.realpathSync(file)
  } catch {
    return path.resolve(file)
  }
}

// The nearest folder at or above `start` with a `.git` (a folder, or the
// file a submodule or worktree has), or null.
function enclosingRepo(start) {
  for (let dir = path.resolve(start); ; dir = path.dirname(dir)) {
    if (fs.existsSync(path.join(dir, '.git'))) return dir
    if (path.dirname(dir) === dir) return null
  }
}

// Paths under `dir` that git tracks. Asked from the folder that holds `dir`,
// so the repository that could track it answers, whatever it is: the
// project's, a nested repository or submodule the output folder is, or one
// the output folder sits in outside the project. [] only when no repository
// holds the folder (no `.git` above it, or git sees none there); anything
// else git cannot answer there refuses (fails closed).
export function gitTracked(dir, { git = 'git' } = {}) {
  let existing = path.dirname(path.resolve(dir))
  while (!fs.existsSync(existing) && path.dirname(existing) !== existing) existing = path.dirname(existing)
  const repo = enclosingRepo(existing)
  if (!repo && !process.env.GIT_DIR) return []
  const gitIn = (...args) =>
    spawnSync(git, ['-C', existing, ...args], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      // LC_ALL=C: the "not a git repository" answer below is read from git's own words.
      env: { ...process.env, GIT_OPTIONAL_LOCKS: '0', LC_ALL: 'C' },
      timeout: 15_000,
    })
  const failed = (run) =>
    run.error?.code === 'ENOENT'
      ? 'git is not installed'
      : String(run.stderr || run.error?.message || `git exited with ${run.status}`)
          .trim()
          .split('\n')[0]
  let why = null
  // The repository git answers for must be the nearest one: a damaged nearer .git makes git skip to an outer one.
  const top = gitIn('rev-parse', '--show-toplevel')
  // git sees no repository here (a stray `.git` above the project, such as an empty folder): nothing is tracked,
  // since git can neither commit nor push from a repository it does not see (rev54 N4). Any other error refuses.
  if (top.status !== 0 && !top.error && /^fatal: not a git repository\b/m.test(String(top.stderr || ''))) return []
  if (top.status !== 0) why = failed(top)
  else if (repo && realpath(top.stdout.trim()) !== realpath(repo)) why = `git answers for ${top.stdout.trim()}, not ${repo}`
  if (!why) {
    const run = gitIn('ls-files', '-z', '--full-name', '--', path.relative(existing, dir) || '.')
    if (run.status === 0 && typeof run.stdout === 'string') return run.stdout.split('\0').filter(Boolean)
    why = failed(run)
  }
  throw new EngineFolderError(
    `Refusing to start: could not check whether git tracks ${dir} (${why}); ${repo || 'a repository'} holds it. The folder keeps the engine's database and secrets. Fix git, or check that nothing in it is committed and start with --skip-git-check.`,
  )
}
