import { agentLabel } from '../../../shared/agent-label'
import type { AgentState, TaskCardDetails, TaskPullRequest, TaskQueueItem } from '../../../shared/ipc'
import { stateLabel } from '../agents/agent-store'
import { AgentPortrait } from '../agents/AgentPortrait'
import { AgentStateIcon } from '../agents/AgentStateIcon'

const ciLabels: Record<NonNullable<TaskPullRequest['ci']>, string> = {
  pass: 'CI réussie',
  fail: 'CI en échec',
  pending: 'CI en cours',
  cancel: 'CI annulée',
}

export function TaskCardMetadata({ detail, currentState, queued, issue }: {
  detail?: TaskCardDetails
  currentState?: AgentState
  queued?: TaskQueueItem
  issue: number | null
}) {
  const { agent, branch, pullRequest, progress } = detail ?? {}
  const state = currentState ?? agent?.state
  return (
    <>
      {agent && state && (
        <div className="task-card-agent">
          <AgentPortrait sessionId={agent.id} agent={agent.kind} size={24} />
          <span>{agentLabel[agent.kind]}</span>
          {agent.model && <span>{agent.model}</span>}
          <AgentStateIcon state={state} />
          <span>{stateLabel[state].text}</span>
        </div>
      )}
      {progress && <p className="task-card-progress">{progress}</p>}
      {queued && <p className="task-card-agent">{agentLabel[queued.agent]} · En file d’attente</p>}
      {(issue || branch || pullRequest) && (
        <div className="task-card-labels">
          {issue && <span>Ticket #{issue}</span>}
          {branch && <span>{branch}</span>}
          {pullRequest && <span>PR #{pullRequest.number}{pullRequest.state === 'MERGED' && ' fusionnée'}</span>}
          {pullRequest?.ci && <span data-ci={pullRequest.ci}>{ciLabels[pullRequest.ci]}</span>}
        </div>
      )}
    </>
  )
}
