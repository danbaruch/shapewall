// The console API for agents (src/hosted/app.js): the workspace overview,
// a project's Agents page, and each agent setting. Thin on purpose: every
// setting is changed by one function in src/hosted/agents.js (setIdentity,
// setDefault, setAudience, setApprovalRule, revoke), which checks the role,
// validates, writes and audits. These routes only read the request and call
// it, so a CLI command or an admin tool can call the same function later.
//
// Listing and managing agents is for the people who manage tokens (admins
// and owners). Widening who may use an agent, and its approval rule, ask
// for a fresh passkey check, like the agent policy.

import { agentPolicy } from './agent-policy.js'
import { transaction } from './db.js'
import { HttpError } from './http.js'
import { AGENT_AUDIENCES, APPROVAL_ROLES, APPROVAL_RULES, NEEDS, canConnectAgent, roleAtLeast } from './permissions.js'
import { AGENT_KINDS } from './agents.js'

export function mountAgentRoutes(consoleApi, { db, publicOrigin, handle, inWorkspace, inProject, stepUp, auditOf, agentsFor }) {
  const actorOf = (req) => ({
    userId: req.user.id,
    role: req.role,
    audit: (action, target, detail) => auditOf(req, action, target, detail),
  })
  // Admins/owners manage all workspace agents; members manage only their own connected agents
  // when the workspace allows member-connected agents.
  const requireAgentScope = (req) => {
    const memberAgents = Boolean(req.t.get('SELECT member_agents FROM workspaces WHERE workspace_id = :ws')?.member_agents)
    if (!canConnectAgent(req.role, { memberAgents })) {
      throw new HttpError(
        403,
        req.role === 'member' ? 'member_agents_disabled' : 'forbidden',
        req.role === 'member'
          ? 'Only admins and owners may connect and manage agents in this workspace.'
          : 'Managing agents needs the admin role or higher.',
      )
    }
    const isAdmin = roleAtLeast(req.role, NEEDS.tokens)
    return { isAdmin, ownerId: isAdmin ? null : req.user.id, scope: isAdmin ? 'workspace' : 'own', memberAgents }
  }
  // What the editors offer, so the console never hardcodes a list the
  // server would refuse.
  const options = { audiences: AGENT_AUDIENCES, approvalRules: APPROVAL_RULES, approvalRoles: APPROVAL_ROLES, kinds: AGENT_KINDS }

  // Every agent of the workspace (or the caller's own agents for a member), with the project each serves.
  consoleApi.get(
    '/workspaces/:ws/agents',
    inWorkspace('member'),
    handle((req, res) => {
      const { ownerId, scope, memberAgents } = requireAgentScope(req)
      res.json({
        agents: transaction(db, () => agentsFor(req.t).consoleList(null, { audit: actorOf(req).audit, ownerId })),
        scope,
        memberAgents,
        options,
      })
    }),
  )

  // One project's agents, its default agent, and what the audience editor
  // needs: the members who could be named, and whom the agent policy trusts.
  consoleApi.get(
    '/workspaces/:ws/projects/:pid/agents',
    inWorkspace('member'),
    inProject,
    handle((req, res) => {
      const { isAdmin, ownerId, scope, memberAgents } = requireAgentScope(req)
      const agents = agentsFor(req.t)
      const policy = agentPolicy(req.t, req.project.id)
      const members = req.t
        .all(
          'SELECT m.user_id, m.role, u.handle, u.display_name FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.workspace_id = :ws ORDER BY u.display_name, u.handle',
        )
        .filter((row) => roleAtLeast(row.role, 'member'))
        .map((row) => ({
          userId: row.user_id,
          handle: row.handle,
          displayName: row.display_name,
          role: row.role,
          // Whether the agent policy lets this person send work to an agent at all.
          trusted: agents.trusted(req.project.id, null, row.user_id),
        }))
      res.json({
        agents: transaction(db, () => agents.consoleList(req.project.id, { audit: actorOf(req).audit, ownerId })),
        defaultAgentId: isAdmin ? agents.defaultAgent(req.project.id)?.id || null : null,
        members,
        policy: { trustedRoles: policy.trustedRoles, trustedHandles: policy.trustedHandles },
        // Tokens that may take work but are not listed as agents (admins/owners only).
        claimTokens: isAdmin ? agents.claimTokens(req.project.id).length : 0,
        scope,
        memberAgents,
        connect: { origin: publicOrigin },
        options,
      })
    }),
  )

  // Name, icon, tint, kind: { name?, icon?, tint?, kind? }.
  consoleApi.patch(
    '/workspaces/:ws/projects/:pid/agents/:aid',
    inWorkspace('member'),
    inProject,
    handle((req, res) => {
      requireAgentScope(req)
      const { name, icon, tint, kind } = req.body || {}
      const agent = transaction(db, () =>
        agentsFor(req.t).setIdentity(actorOf(req), req.project.id, req.params.aid, { name, icon, tint, kind }),
      )
      res.json({ agent })
    }),
  )

  // Who may send it work: { audience, users }.
  consoleApi.put(
    '/workspaces/:ws/projects/:pid/agents/:aid/audience',
    inWorkspace('member'),
    stepUp('agents'),
    inProject,
    handle((req, res) => {
      requireAgentScope(req)
      const { audience, users } = req.body || {}
      const agent = transaction(db, () => agentsFor(req.t).setAudience(actorOf(req), req.project.id, req.params.aid, { audience, users }))
      // Narrowing an agent's audience stops any in-flight turns whose asker is no longer in it.
      const agents = agentsFor(req.t)
      const row = agents.get(req.project.id, req.params.aid)
      req.app.locals.chat?.stopTurnsOf?.(req.t.workspaceId, (id, live) =>
        Boolean(live && live.agentId === req.params.aid && (!row || !agents.inAudience(row, id))),
      )
      res.json({ agent })
    }),
  )

  // The approval rule and who decides: { rule?, changeRole?, answerRole? }.
  consoleApi.put(
    '/workspaces/:ws/projects/:pid/agents/:aid/approval',
    inWorkspace('member'),
    stepUp('agents'),
    inProject,
    handle((req, res) => {
      requireAgentScope(req)
      const { rule, changeRole, answerRole } = req.body || {}
      const agent = transaction(db, () =>
        agentsFor(req.t).setApprovalRule(actorOf(req), req.project.id, req.params.aid, { rule, changeRole, answerRole }),
      )
      res.json({ agent })
    }),
  )

  // Per-agent safety narrowing, PR draft mode, @agent mention filter, and daily/concurrency limits.
  consoleApi.put(
    '/workspaces/:ws/projects/:pid/agents/:aid/settings',
    inWorkspace('member'),
    stepUp('agents'),
    inProject,
    handle((req, res) => {
      requireAgentScope(req)
      const agent = transaction(db, () => agentsFor(req.t).setSettings(actorOf(req), req.project.id, req.params.aid, req.body || {}))
      res.json({ agent })
    }),
  )

  // The project's default agent: { agentId } (null: any agent).
  consoleApi.put(
    '/workspaces/:ws/projects/:pid/default-agent',
    inWorkspace(NEEDS.tokens),
    inProject,
    handle((req, res) => {
      const agentId = req.body?.agentId
      if (agentId !== null && typeof agentId !== 'string')
        throw new HttpError(400, 'invalid_agent', 'agentId: an agent id, or null for any agent.')
      const defaultAgentId = transaction(db, () => agentsFor(req.t).setDefault(actorOf(req), req.project.id, agentId))
      res.json({ defaultAgentId })
    }),
  )

  // The same for every project of the workspace (the Tokens page).
  consoleApi.get(
    '/workspaces/:ws/claim-tokens',
    inWorkspace(NEEDS.tokens),
    handle((req, res) => {
      const agents = agentsFor(req.t)
      const projects = req.t.all('SELECT id, name FROM projects WHERE workspace_id = :ws ORDER BY name')
      res.json({
        tokens: projects.flatMap((project) =>
          agents.claimTokens(project.id).map((token) => ({ ...token, projectId: project.id, projectName: project.name })),
        ),
      })
    }),
  )
  // Tokens with the claim scope that are not listed as agents: ones from an
  // older build nobody used, and hidden ones (src/hosted/agents.js dormant).
  consoleApi.get(
    '/workspaces/:ws/projects/:pid/claim-tokens',
    inWorkspace(NEEDS.tokens),
    inProject,
    handle((req, res) => {
      res.json({ tokens: agentsFor(req.t).claimTokens(req.project.id) })
    }),
  )
  // "Make this an agent".
  consoleApi.post(
    '/workspaces/:ws/projects/:pid/claim-tokens/:tid/agent',
    inWorkspace(NEEDS.tokens),
    inProject,
    handle((req, res) => {
      const agent = transaction(db, () => agentsFor(req.t).makeAgent(actorOf(req), req.project.id, req.params.tid))
      res.json({ agent })
    }),
  )
  // "Remove claim access": the token keeps its other scopes.
  consoleApi.delete(
    '/workspaces/:ws/projects/:pid/claim-tokens/:tid/claim',
    inWorkspace(NEEDS.tokens),
    inProject,
    handle((req, res) => {
      res.json(transaction(db, () => agentsFor(req.t).removeClaim(actorOf(req), req.project.id, req.params.tid)))
    }),
  )

  // Revokes the agent's token (the same as revoking it on the Tokens page).
  consoleApi.delete(
    '/workspaces/:ws/projects/:pid/agents/:aid',
    inWorkspace('member'),
    inProject,
    handle((req, res) => {
      requireAgentScope(req)
      res.json(transaction(db, () => agentsFor(req.t).revoke(actorOf(req), req.project.id, req.params.aid)))
    }),
  )
}
