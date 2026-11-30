import type { AgentSession } from './ipc'

export const species = ['renard', 'héron', 'loutre', 'ours', 'hibou'] as const
export type Species = (typeof species)[number]

export function speciesFor(sessionId: string): Species {
  let hash = 2166136261
  for (const character of sessionId) hash = Math.imul(hash ^ character.charCodeAt(0), 16777619)
  return species[(hash >>> 0) % species.length]!
}

export function agentPortraitFile(id: string, agent: AgentSession['agent']): string {
  const animal = speciesFor(id).replace('é', 'e')
  const model = agent === 'claude-code' ? 'claude' : agent
  return `${animal}-${model}.png`
}
