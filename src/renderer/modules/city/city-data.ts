import type { AgentSession } from '../../../shared/ipc'

export type CityAgent = {
  session: AgentSession
  task?: string
}

export type CityWorktree = {
  path: string
  label: string
  pullRequest?: 'OPEN' | 'MERGED'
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
