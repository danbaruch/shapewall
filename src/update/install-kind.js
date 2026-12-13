// Detects how this Shapewall package is installed on disk and builds the
// exact upgrade plan for `shapewall update` and the About & Updates dialog.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { isVersion } from './signal.js'

export const PACKAGE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')

function hasFile(dir, name) {
  try {
    return fs.existsSync(path.join(dir, name))
  } catch {
    return false
  }
}

// Detects how `root` was installed:
//   { kind: 'npm' | 'git', npmKind: 'global' | 'project' | 'npx' | null, prefix: string | null, projectDir: string | null, container: boolean }
export function detectInstallKind(root = PACKAGE_ROOT, { container = hasFile('/', '.dockerenv') } = {}) {
  const resolved = path.resolve(root)
  const parts = resolved.split(path.sep)
  if (parts.includes('_npx')) {
    return { kind: 'npm', npmKind: 'npx', prefix: null, projectDir: null, container }
  }
  const nmIndex = parts.lastIndexOf('node_modules')
  if (nmIndex !== -1) {
    const nmDir = parts.slice(0, nmIndex + 1).join(path.sep) || path.sep
    const parentDir = path.dirname(nmDir)
    if (path.basename(parentDir) === 'lib') {
      return { kind: 'npm', npmKind: 'global', prefix: path.dirname(parentDir), projectDir: null, container }
    }
    if (hasFile(parentDir, 'package.json')) {
      return { kind: 'npm', npmKind: 'project', prefix: null, projectDir: parentDir, container }
    }
    return { kind: 'npm', npmKind: 'global', prefix: parentDir, projectDir: null, container }
  }
  if (hasFile(resolved, '.git')) {
    return { kind: 'git', npmKind: null, prefix: null, projectDir: resolved, container }
  }
  return { kind: 'npm', npmKind: 'project', prefix: null, projectDir: null, container }
}

export function detectProjectPackageManager(projectDir) {
  if (!projectDir) return 'npm'
  if (hasFile(projectDir, 'pnpm-lock.yaml')) return 'pnpm'
  if (hasFile(projectDir, 'yarn.lock')) return 'yarn'
  return 'npm'
}

function formatArg(arg) {
  return /[\s"'$`\\]/.test(arg) ? JSON.stringify(arg) : arg
}

// Builds the exact update plan for a detected installation.
// `runnable: true` means `shapewall update` can safely run `argv` directly.
export function planUpdate(info, latest, { platform = process.platform } = {}) {
  const tag = isVersion(latest) ? `v${String(latest).replace(/^v/, '')}` : 'vX.Y.Z'
  if (info.container) {
    return {
      runnable: false,
      argv: null,
      cwd: null,
      command: null,
      note: 'Shapewall is running inside a container. Pull or rebuild the container image and restart it.',
    }
  }
  if (info.kind === 'git') {
    const command = `git fetch origin --tags && git checkout ${tag} && npm ci && npm run build`
    return {
      runnable: false,
      argv: null,
      cwd: info.projectDir,
      command,
      note: 'This copy is a git checkout; run these steps in your clone and restart Shapewall.',
    }
  }
  if (info.npmKind === 'npx') {
    return {
      runnable: false,
      argv: null,
      cwd: null,
      command: 'npx shapewall@latest <command>',
      note: 'This copy is running from the npx cache; pass shapewall@latest to get the new version.',
    }
  }
  const npmBin = platform === 'win32' ? 'npm.cmd' : 'npm'
  if (info.npmKind === 'global') {
    const argv = info.prefix
      ? [npmBin, 'install', '-g', '--prefix', info.prefix, 'shapewall@latest']
      : [npmBin, 'install', '-g', 'shapewall@latest']
    return {
      runnable: true,
      argv,
      cwd: null,
      command: ['npm', ...argv.slice(1)].map(formatArg).join(' '),
      note: 'Updates the global Shapewall installation.',
    }
  }
  const pm = detectProjectPackageManager(info.projectDir)
  const bin = platform === 'win32' ? `${pm}.cmd` : pm
  const args =
    pm === 'pnpm'
      ? ['add', '-D', 'shapewall@latest']
      : pm === 'yarn'
        ? ['add', '-D', 'shapewall@latest']
        : ['install', '--save-dev', 'shapewall@latest']
  return {
    runnable: Boolean(info.projectDir),
    argv: info.projectDir ? [bin, ...args] : null,
    cwd: info.projectDir,
    command: [pm, ...args].map(formatArg).join(' '),
    note: info.projectDir ? `Updates Shapewall in ${info.projectDir}.` : 'Run inside your project directory to update Shapewall.',
  }
}
