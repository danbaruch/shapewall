// Who may do what in a hosted workspace: the rules in one place, as plain
// functions with no imports, so the server (app.js, admin.js, shares.js), the
// console and the public demo's in-browser backend (client/src/demo) all
// decide the same way. The server still enforces every rule itself; the
// console only uses these to hide what would be refused.
//
//   viewer   sees projects, boards and comments
//   member   + comments, replies, reactions, resolve and reopen; edits and deletes their own
//   member   + their own agent usage (and that of agents they connected)
//   admin    + projects, tokens, invites (up to admin), share links, members
//              and viewers, any comment, the access overview, audit log, settings,
//              the workspace's usage, everyone's activity, the access review
//   owner    + admins and owners, owner invites, deleting the workspace
//   guest    a share link visitor: one project; comments and replies on a
//            comment link, nothing else

export const ROLES = ['viewer', 'member', 'admin', 'owner']
export const roleAtLeast = (role, wanted) => ROLES.indexOf(role) >= ROLES.indexOf(wanted) && ROLES.includes(role)

// What each workspace role can do on every project of the workspace (Access).
export const ROLE_ACCESS = {
  viewer: 'view',
  member: 'comment',
  admin: 'manage',
  owner: 'own',
}

// The least role for each part of the console API.
export const NEEDS = {
  workspace: 'viewer',
  members: 'viewer',
  leave: 'viewer',
  rename: 'admin',
  settings: 'admin',
  invites: 'admin',
  changeRole: 'admin',
  projects: 'admin',
  tokens: 'admin',
  shares: 'admin',
  access: 'admin',
  audit: 'admin',
  export: 'admin',
  // Usage: a member reads their own turns and the agents they connected;
  // admins and owners the workspace (src/hosted/usage.js usageScope).
  usage: 'member',
  // Activity: anyone in the workspace reads their own; admins and owners all of it.
  activity: 'viewer',
  accessReview: 'admin',
  // The layout of the Usage dashboard that everyone in the workspace starts from.
  usageDefaultLayout: 'owner',
  deleteWorkspace: 'owner',
}
export const can = (role, need) => roleAtLeast(role, NEEDS[need])

// What a person may do on a board, from their workspace role.
// `react`: emoji reactions on comments and replies.
// `recapture`: ask a connected machine to capture pages again (src/hosted/board-recapture.js).
export function boardPermissions(role) {
  const write = roleAtLeast(role, 'member')
  const manage = roleAtLeast(role, NEEDS.projects)
  return {
    comment: write,
    reply: write,
    resolve: write,
    edit: write,
    delete: write,
    react: write,
    recapture: write,
    exportBoard: write,
    importBoard: manage,
  }
}

// What a share link guest may do: comment links add comments and replies.
// Guests do not react: a link has no account to tell its guests apart.
export function guestPermissions(mode) {
  const comment = mode === 'comment'
  return {
    comment,
    reply: comment,
    resolve: false,
    edit: false,
    delete: false,
    react: false,
    recapture: false,
    exportBoard: false,
    importBoard: false,
  }
}

// Comment changes beyond resolving: only the author edits the text; the
// author or an admin deletes.
export const canEditComment = ({ isAuthor }) => Boolean(isAuthor)
export const canDeleteComment = ({ role, isAuthor }) => roleAtLeast(role, 'member') && (Boolean(isAuthor) || roleAtLeast(role, 'admin'))

// Fixed scope set of a connected agent token (`shapewall agent connect`).
// Any token carrying extra scopes (push, resolve, import) is NEVER treated as a member-eligible agent token.
const AGENT_ONLY_SCOPES = ['read', 'reply', 'status', 'claim', 'agent']
export const isAgentToken = (scopes) => {
  let list = null
  if (Array.isArray(scopes)) list = scopes
  else if (typeof scopes === 'string') {
    try {
      const parsed = JSON.parse(scopes)
      if (Array.isArray(parsed)) list = parsed
    } catch {
      return false
    }
  }
  return Boolean(list && list.includes('agent') && list.every((scope) => AGENT_ONLY_SCOPES.includes(scope)))
}

// Rename, icon, default agent, audience, revoke: admins/owners for workspace agents;
// members may connect and manage their own connected agents when `memberAgents` is enabled.
export const canManageAgents = (role) => roleAtLeast(role, NEEDS.tokens)
export const canConnectAgent = (role, { memberAgents = true } = {}) =>
  roleAtLeast(role, NEEDS.tokens) || (role === 'member' && Boolean(memberAgents))
export const canViewAgents = (role, { memberAgents = true } = {}) => canConnectAgent(role, { memberAgents })
export const canChangeApprovalRule = (role, agent) => canManageAgents(role) && roleAtLeast(role, agent?.approvalChangeRole || 'admin')
// Which role those two take is itself an owner's decision.
export const canChangeApprovalRoles = (role) => role === 'owner'

// Whether changing an agent's audience from `before` to `next` grants access to
// anyone who did not already have it. Lattice: owner ⊂ members(U) ⊂ trusted.
// Only the person who connected the agent may widen; admins/owners may always narrow.
export function isAudienceWidening(before, next) {
  const prev = before?.audience || 'owner'
  const dest = next?.audience || 'owner'
  if (prev === 'trusted') return false
  if (dest === 'trusted') return true
  if (dest === 'owner') return false
  // Moving from 'owner' to 'members' (even with an empty user list) changes the
  // audience kind from solo to team/members, so only the connector may make it.
  if (prev === 'owner') return true
  const nextUsers = [...new Set(Array.isArray(next?.users) ? next.users : [])]
  const prevUsers = new Set(Array.isArray(before?.users) ? before.users : [])
  return nextUsers.some((id) => !prevUsers.has(id))
}
// Roles: admins manage members and viewers (and may make admins); only
// owners change owners or admins. `newRole` null asks about removing.
export function canManage(actorRole, targetRole, newRole = null) {
  if (actorRole === 'owner') return true
  if (actorRole !== 'admin') return false
  if (['owner', 'admin'].includes(targetRole)) return false
  return newRole === null || newRole !== 'owner'
}

// What the actor may set the target's role to (empty: nothing).
export function assignableRoles(actorRole, targetRole) {
  return ROLES.filter((role) => canManage(actorRole, targetRole, role) && roleAtLeast(actorRole, 'admin'))
}

export const canRemoveMember = (actorRole, targetRole, { self = false } = {}) => self || canManage(actorRole, targetRole)

// Invites go up to the inviter's own level; only owners invite owners.
export const canInvite = (actorRole, role) =>
  can(actorRole, 'invites') && ROLES.includes(role) && (role !== 'owner' || actorRole === 'owner')
export const invitableRoles = (actorRole) => ROLES.filter((role) => canInvite(actorRole, role))

// Which of these ask for the passkey again is in src/hosted/step-up.js:
// anything that makes, changes or removes an owner always does; the same
// for an admin only when the workspace's owner switched that on.

// A workspace always keeps an owner.
export const leavesNoOwner = ({ targetRole, newRole = null, owners }) => targetRole === 'owner' && newRole !== 'owner' && owners <= 1

// What goes when someone leaves (newRole null), is removed or demoted: the
// pending invites they can no longer make (all of them below admin, owner
// invites below owner) and, below admin, their share links and API tokens.
// (Removing someone may keep their tokens, revoked or not they stop working:
// tokenCreatorOk below is checked on every request.)
export function grantsToRevoke(newRole) {
  if (newRole === 'owner') return { invites: 'none', shares: false, tokens: false }
  if (newRole === 'admin') return { invites: 'owner', shares: false, tokens: false }
  return { invites: 'all', shares: true, tokens: true }
}

// An invite works only while its creator could still make it; a share link
// only while its creator is still an admin or owner.
export const inviteCreatorOk = (creatorRole, inviteRole) => Boolean(creatorRole) && canInvite(creatorRole, inviteRole)
export const shareCreatorOk = (creatorRole) => roleAtLeast(creatorRole, 'admin')
// An API token works only while the person who made it is still in a role
// that may hold it: admins/owners for all tokens, and members for connected
// agent tokens (`agent` scope) while the workspace allows member agents.
export const tokenCreatorOk = (creatorRole, { scopes = null, memberAgents = true } = {}) =>
  roleAtLeast(creatorRole, NEEDS.tokens) || (isAgentToken(scopes) && creatorRole === 'member' && Boolean(memberAgents))
