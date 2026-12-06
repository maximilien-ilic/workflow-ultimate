import { Check, Circle, CircleDot, CircleHelp, X, type LucideIcon } from 'lucide-react'
import { iconSize } from '../shell/icon-size'
import type { AgentState } from '../../../shared/ipc'
import './agent-state.css'

const stateIcons: Record<AgentState, LucideIcon> = {
  starting: Circle,
  working: CircleDot,
  waiting: CircleHelp,
  done: Check,
  error: X,
}

export function AgentStateIcon({ state }: { state: AgentState }) {
  const Icon = stateIcons[state]
  return (
    <span className="agent-state-icon" data-state={state}>
      <Icon size={iconSize.state} aria-hidden="true" />
    </span>
  )
}
