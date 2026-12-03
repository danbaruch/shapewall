// The launch switch: one place that says whether Shapewall is public yet. Every page, the head tags and the docs
// read it, so flipping it changes the whole site at once.
//
//   SHAPEWALL_LAUNCHED=1 (the default)  launched: the public repository, a real install command, a free Offer in
//                                       the structured data, Changelog and Security links to GitHub.
//   SHAPEWALL_LAUNCHED=0                private early access: the repository is invite only, no install command.
//
// It is a build-time setting (see README.md, "Launch runbook"). Vite replaces __SHAPEWALL_LAUNCHED__ in the client
// and the prerender bundle (vite.config.js); plain Node (scripts, tests) reads the environment variable itself.
// Search indexing is a separate switch, SHAPEWALL_STEALTH (scripts/prerender.mjs).
/* global __SHAPEWALL_LAUNCHED__ */
const flag = typeof __SHAPEWALL_LAUNCHED__ !== 'undefined' ? __SHAPEWALL_LAUNCHED__ : process.env.SHAPEWALL_LAUNCHED

export const LAUNCHED = String(flag ?? '1').trim() !== '0'

// True once `shapewall` is on the npm registry: the install command and the docs then use the registry.
export const NPM_PUBLISHED = true

export const GITHUB_REPO = 'danbaruch/shapewall'
export const GITHUB_URL = `https://github.com/${GITHUB_REPO}`

// How to add Shapewall to a project: from the npm registry once it is published, before that from GitHub (npm clones
// the repository and builds the board with the package's prepare script).
export const INSTALL_PACKAGE = NPM_PUBLISHED ? 'shapewall' : `github:${GITHUB_REPO}`
// The command on the marketing pages. Null before launch: the repository is not readable without an invitation.
export const INSTALL_COMMAND = LAUNCHED ? `npm install --save-dev ${INSTALL_PACKAGE}` : null

export const GITHUB_LABEL = LAUNCHED ? 'GitHub' : 'GitHub (invite only)'
export const ACCESS_LABEL = LAUNCHED ? 'Free to use' : 'Private early access'
// One sentence on the two licenses, the same wording wherever the site states them.
export const LICENSE_SUMMARY =
  'The CLI, capture and the MCP server are open source under Apache 2.0. The engine that runs your board, on your machine or as the self-hosted team server, is under the Functional Source License: free to use and change, not to offer as competing hosting, and each release becomes Apache 2.0 two years after it ships.'
// The team server (`shapewall hosted`) is in beta. Other pages show a Beta badge; this sentence, on the Licenses
// page only, says what that means for the reader.
export const BETA_NOTE = 'The team server is in beta: keep backups and expect changes between releases.'
