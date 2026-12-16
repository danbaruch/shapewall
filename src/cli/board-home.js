// Where a project's board folders live for the commands that write or read
// captures in place (`capture`, `import`, `links`, `checks`, `variant`, `journeys`, `export`).
//
// Once the solo engine holds the project (its database exists in
// .shapewall/.engine/), its board folders are the engine's:
// .shapewall/.engine/files/<workspace>/<project>/<board>/. So `shapewall
// capture` writes there too, under the same board-job lock the engine's
// capture and pushes respect, and the board shows the new captures on its
// next load, with or without the engine running. Before the engine starts
// for the first time (a new project's first capture), captures land in
// .shapewall/<board>/ and the first `serve` adopts them into the engine folder.

import fs from 'node:fs'
import path from 'node:path'
import { loadConfig } from '../config.js'
import { ENGINE_DB, engineDir, readSoloProjectIds } from '../engine-folder.js'
import { ID_PATTERNS } from '../remote/ids.js'

export class BoardHomeError extends Error {}

// -> { config, engine: true | false }: `config` with outputDir set to the
// engine's project folder when the engine holds the project.
export async function boardHome(config) {
  if (!config?.outputDir || !fs.existsSync(path.join(engineDir(config.outputDir), ENGINE_DB))) return { config, engine: false }
  const ids = await readSoloProjectIds(config.outputDir)
  if (ids?.problem) throw new BoardHomeError(ids.problem)
  if (!ids?.workspaceId || !ids.projectId) return { config, engine: false }
  if (!ID_PATTERNS.workspace.test(ids.workspaceId) || !ID_PATTERNS.project.test(ids.projectId))
    throw new BoardHomeError("The solo engine's database names a project this build cannot read.")
  return { config: { ...config, outputDir: path.join(engineDir(config.outputDir), 'files', ids.workspaceId, ids.projectId) }, engine: true }
}

// The config of `--config` (or the one found here), with outputDir on the
// engine's folders when the engine holds the project: for the commands that
// read or write captures, variants, journeys and check reports in place.
export async function projectConfig(flags = {}) {
  return (await boardHome(loadConfig(flags.config))).config
}

// For a command that falls back to raw local JSON files: refuses once the
// engine holds the project, instead of reading or writing comments that are
// not the board's.
export async function assertNotEngineBoard(config, what, instead) {
  if ((await boardHome(config)).engine)
    throw new BoardHomeError(
      `${what} cannot read the raw local board files once the solo engine holds this project (${config.outputDir}/.engine/). ${instead}`,
    )
}
