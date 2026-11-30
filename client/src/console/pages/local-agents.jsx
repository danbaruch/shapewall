// Workspace > Agents on a local installation and in the public demo:
//   1. Connected agents (per-agent actions: default, test, edit, remove, and a
//      collapsible "Add another agent" drawer; custom OpenAI-compatible / ACP
//      command settings open in a dialog instead of sprawling at the bottom).
//   2. Project defaults (project-wide settings that apply to every agent here:
//      source folder, branch mode, batch fixes, and capability summary).
// Self-hosted multiplayer (`shapewall hosted`) has its own model (project
// agent tokens, pages/agents.jsx) and never renders this.

import { useState } from 'react'
import { Bot } from 'lucide-react'
import { AgentsCard } from '../../settings/AgentsCard'
import { AgentDetails } from '../../settings/LocalSettings'
import { AgentWorkOptions } from '../../settings/AgentWorkOptions'
import { useMediaQuery } from '../../lib/hooks'
import { DESKTOP_LAYOUT_QUERY } from '../../lib/layout'
import { notifyAgentsChanged } from '../../lib/agentEvents'
import { Card, CardHeader, PageHeader } from '../components'
import { CapabilityCard } from '../components/CapabilityCard.jsx'

// The Agents page's one line, in the local console and the demo.
export const AGENTS_DESCRIPTION = 'Manage the agents connected on this computer and project-wide defaults.'

export function LocalAgents({ agent = null, touch, onChanged, onProjectRoot = null, endpointForm = null, onOpenEndpoint = null }) {
  return (
    <Card id="agents" className="scroll-mt-20" data-sw-local-console-agents>
      <CardHeader
        icon={Bot}
        title="Connected agents"
        description="Per-agent settings on this computer. Set the default, test or edit an agent, or add another."
      />
      <div className="px-4 py-4 sm:px-5">
        <AgentsCard
          touch={touch}
          agent={agent}
          onChanged={onChanged}
          onProjectRoot={onProjectRoot}
          endpointForm={endpointForm}
          onOpenEndpoint={onOpenEndpoint}
        />
      </div>
    </Card>
  )
}

export function AgentsPage({ info, touch, onChanged }) {
  const [projectRoot, setProjectRoot] = useState(null)
  const agentsChanged = async () => {
    notifyAgentsChanged('local')
    await onChanged?.()
  }
  const editable = Boolean(info?.agent?.settingsEditable)
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-5">
      {info?.agent ? (
        <LocalAgents
          agent={info.agent}
          touch={touch}
          onChanged={agentsChanged}
          onProjectRoot={setProjectRoot}
          endpointForm={editable ? ({ onSaved }) => <AgentDetails info={info} onSaved={onSaved} touch={touch} agentsHome /> : null}
        />
      ) : (
        <Card className="scroll-mt-20" data-sw-local-console-agent-details>
          <div className="px-4 py-4 sm:px-5">
            <AgentDetails info={info} onSaved={onChanged} touch={touch} />
          </div>
        </Card>
      )}
      {editable ? <AgentWorkOptions touch={touch} projectRoot={projectRoot} Card={Card} CardHeader={CardHeader} /> : null}
      {info?.agent?.capabilities ? (
        <Card className="scroll-mt-20" data-sw-local-console-capabilities>
          <div className="px-4 py-4 sm:px-5">
            <CapabilityCard
              card={info.agent.capabilities}
              note="Project-wide rules for every agent here (same lines as shapewall agent status). Copy a command to change a line; the next turn uses it."
              testId="local"
            />
          </div>
        </Card>
      ) : null}
    </div>
  )
}

// What the demo's pretend computer says about its agent settings: editable
// from this browser, as on the machine running Shapewall.
const DEMO_INFO = { agent: { settingsEditable: true } }

// The demo console's Agents page (pages/workspace.jsx lists it only in the demo).
export function AgentsSection() {
  const wide = useMediaQuery(DESKTOP_LAYOUT_QUERY)
  return (
    <>
      <PageHeader title="Agents" description={AGENTS_DESCRIPTION} />
      <AgentsPage info={DEMO_INFO} touch={!wide} onChanged={() => {}} />
    </>
  )
}
