export const species = ['renard', 'héron', 'loutre', 'ours', 'hibou'] as const
export type Species = (typeof species)[number]

export function speciesFor(sessionId: string): Species {
  let hash = 2166136261
  for (const character of sessionId) hash = Math.imul(hash ^ character.charCodeAt(0), 16777619)
  return species[(hash >>> 0) % species.length]!
}
