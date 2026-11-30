import type { AgentActivity, AgentSession, WorktreePrState } from '../../../shared/ipc'

export type CityAgent = {
  session: AgentSession
  task?: string
  activity?: AgentActivity
}

export type CityWorktree = {
  path: string
  label: string
  project: string
  pullRequest?: WorktreePrState
}

export type CityData = {
  agents: readonly CityAgent[]
  worktrees: readonly CityWorktree[]
}

export const landmarkLabels = {
  square: 'La place',
  inn: 'L’auberge',
  port: 'Le port',
  lighthouse: 'Le phare',
  observatory: 'L’observatoire',
}
