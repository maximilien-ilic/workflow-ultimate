import { agentPortraitFile } from '../../../shared/agent-species'
import type { AgentSession } from '../../../shared/ipc'

const portraits = import.meta.glob<string>('./portraits/*.png', {
  eager: true,
  import: 'default',
})

export function AgentPortrait({ sessionId, agent, size }: {
  sessionId: string
  agent: AgentSession['agent']
  size: number
}) {
  const file = agentPortraitFile(sessionId, agent)
  return <img className="agent-portrait" src={portraits[`./portraits/${file}`]} width={size} height={size} draggable={false} alt="" />
}
