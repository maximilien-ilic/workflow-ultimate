import type { AgentState } from '../../../shared/ipc'
import { stateLabel } from './agent-store'
import './agent-state.css'

export function AgentStateIcon({ state }: { state: AgentState }) {
  return (
    <span className="agent-state-icon" data-state={state} aria-hidden="true">
      {stateLabel[state].icon}
    </span>
  )
}
