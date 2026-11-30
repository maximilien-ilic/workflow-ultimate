import { speciesFor } from '../../../shared/agent-species'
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
  const species = speciesFor(sessionId).replace('é', 'e')
  const model = agent === 'claude-code' ? 'claude' : agent
  return <img className="agent-portrait" src={portraits[`./portraits/${species}-${model}.png`]} width={size} height={size} alt="" />
}
