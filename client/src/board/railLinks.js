// The account page sits beside the workspace in the same console: "/w/<id>"
// becomes "/account", and the demo's "console.html#/w/<id>" keeps its file.
export const accountUrlFor = (consoleUrl) => String(consoleUrl).replace(/\/w\/[^/#?]+.*$/, '/account')

// A project's Agents tab in the same console (preserves the demo's
// "console.html#/w/..." hash prefix when present).
export const projectAgentsUrlFor = (consoleUrl, workspaceId, projectId, agentId = null) => {
  if (!workspaceId || !projectId) return null
  const query = agentId ? `?tab=agents&agent=${encodeURIComponent(agentId)}` : '?tab=agents'
  const route = `/w/${workspaceId}/projects/${projectId}${query}`
  const base = String(consoleUrl || '')
  const hashIdx = base.indexOf('#/w/')
  if (hashIdx >= 0) return `${base.slice(0, hashIdx)}#${route}`
  return route
}
