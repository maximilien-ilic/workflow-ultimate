import type { AgentSession } from '../../../shared/ipc'
import { agentLabel } from '../../../shared/agent-label'
import { AgentStateIcon } from '../agents/AgentStateIcon'
import { stateLabel } from '../agents/agent-store'
import type { ShownBubble } from './bubbles'
import { jobs } from './agent-jobs'
import type { Species } from './placement'

export function JobIcon({ species, agent }: { species: Species; agent: AgentSession['agent'] }) {
  return (
    <span className="city-job" data-agent={agent} aria-hidden="true">
      <svg viewBox="0 0 24 24">
        <path d={jobs[species].path} />
      </svg>
    </span>
  )
}

export function Bubble({ bubble }: { bubble: ShownBubble }) {
  return (
    <span className="city-bubble" data-kind={bubble.kind} aria-hidden="true">
      {bubble.text}
    </span>
  )
}

export function BadgeText({ session, name, species }: { session: AgentSession; name: string; species: Species }) {
  return (
    <span className="city-badge-text">
      <b>
        <span className="city-badge-name">{name}</span> <AgentStateIcon state={session.state} />
      </b>
      <small>
        <span className="city-badge-name">
          {jobs[species].name} · {agentLabel[session.agent]}
        </span>
        <span> · {stateLabel[session.state].text}</span>
      </small>
      {session.model && <small className="city-badge-model">{session.model}</small>}
    </span>
  )
}
