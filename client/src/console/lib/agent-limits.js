// One meaning of a trust tier for every place that names one (P-02): the
// project guardrails picker, an agent's Manage page, the "What it can do"
// card and docs/agent-security.md (#capability-tiers). A turn's tier comes
// from who wrote the text it reads (src/agent/capabilities.js tierOf); a
// "maximum trust tier" holds every turn at or below one tier. The stored ids
// stay solo, team and open.
//
// And what the board's switches for shell, browser and draft pull requests
// are (P-01): limits over what an agent's machine allows, never grants. Each
// shows its effective state next to it, from the line states the machine
// sent when it connected (agent.link.summary), so a switch and the card
// below it never disagree.

export const TIER_DOCS_URL = 'https://shapewall.com/docs/agent-security#capability-tiers'

// Most permissive first.
export const TIER_IDS = ['solo', 'team', 'open']
export const TIER_RANK = { open: 0, team: 1, solo: 2 }
export const TIER_NAME = { solo: 'Solo', team: 'Team', open: 'Open' }

// Who wrote a turn of each tier.
export const TIER_WHO = {
  solo: "Only the agent's owner wrote it, on an agent only they use.",
  team: 'Only people its machine trusts (its team) wrote it.',
  open: 'Anyone else wrote some of it: a guest, another member, a mixed thread.',
}

// What holding every turn at that tier allows: one line each.
export const TIER_ALLOWS = {
  solo: "No cap. Its owner's own turns get all its machine allows: shell, edits, browser with saved logins.",
  team: 'Even its owner is held to team turns: no shell unless its machine allows it for the team, edits ask first, browser without logins.',
  open: 'Every turn is held to outside turns: no shell, every edit and command asks first, browser only on fixes, without logins.',
}

export const TIER_PICKER_INFO =
  "Each turn gets a tier from who wrote it: Solo (only the agent's owner), Team (people its machine trusts) or Open (anyone else). This holds every turn here at or below the tier you pick; it never adds anything its machine does not allow."

const PATHS = ['chat', 'fix']

// What an agent's machine allows for these card lines, on turns up to
// `maxTier`: "on" (on or asks first on some turn), "off" or "unknown" (it
// did not say: a watcher, or an older Shapewall).
export function machineAllows(agent, ids, maxTier = 'solo') {
  const summary = agent?.link?.connected ? agent.link.summary : null
  if (!summary) return 'unknown'
  let known = false
  for (const path of PATHS) {
    for (const tier of TIER_IDS) {
      if (TIER_RANK[tier] > (TIER_RANK[maxTier] ?? 2)) continue
      const states = summary[path]?.[tier]
      if (!states) continue
      for (const id of ids) {
        const state = states[id]
        if (state === 'on' || state === 'ask') return 'on'
        if (state === 'off') known = true
      }
    }
  }
  return known ? 'off' : 'unknown'
}

// The lines of the card each switch limits.
export const LIMIT_LINES = { shell: ['shell', 'commands'], browser: ['browser'], draftPr: ['push'] }

// The effective state of a shell or browser switch, in words:
// { state: 'on' | 'off', text }.
export function limitState({ key, allowedHere, cappedByProject, agent, maxTier }) {
  if (cappedByProject) return { state: 'off', text: 'Off in project guardrails' }
  if (!allowedHere) return { state: 'off', text: 'Off for this agent' }
  const machine = machineAllows(agent, LIMIT_LINES[key], maxTier)
  if (machine === 'on') return { state: 'on', text: 'On: its machine allows it' }
  if (machine === 'off') return { state: 'off', text: 'Allowed here, but off on its machine' }
  return { state: 'unknown', text: 'Allowed here; its machine did not say' }
}

// The effective state of the draft pull request switch.
export function draftState({ drafts, agent }) {
  const machine = machineAllows(agent, LIMIT_LINES.draftPr)
  if (machine === 'off') return { state: 'off', text: 'Its machine opens no pull requests' }
  return drafts
    ? { state: 'on', text: 'On: its pull requests start as drafts' }
    : { state: 'off', text: 'Off: its pull requests may open ready for review' }
}

// What an admin who did not connect an agent may not do to it (P-16): the
// server (agent-policy.js isAgentSettingsLoosening) refuses any loosening by
// anyone but the person who connected it. `saved`: its effective settings now.
export function loosens(key, value, saved) {
  if (!saved) return false
  switch (key) {
    case 'maxTier':
      return (TIER_RANK[value] ?? 2) > (TIER_RANK[saved.maxTier] ?? 2)
    case 'shell':
    case 'browser':
      return value === true && saved[key] === false
    case 'draftPr':
    case 'onlyMentions':
      return value === false && saved[key] === true
    default:
      return Number(value) > Number(saved[key])
  }
}
