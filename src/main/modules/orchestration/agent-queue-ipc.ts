import type { DatabaseSync } from 'node:sqlite'
import type { AgentSessions } from '../agents/sessions'
import { handle } from '../shell/ipc'
import { createAgentQueue } from './agent-queue'
import { createChangeFeed } from './change-feed'

export function registerAgentQueue(
  db: DatabaseSync,
  agents: Pick<AgentSessions, 'liveState' | 'promptable' | 'writePrompt' | 'onSlotAvailable'>,
  onNoteAccepted: (body: string) => void = () => {},
) {
  const feed = createChangeFeed()
  const queue = createAgentQueue(db, agents, (error) => feed.publish({ topic: 'agentQueue', error }))
  // Une place se libère quand un agent finit ou tombe en erreur : seul « fini » déclenche un envoi.
  agents.onSlotAvailable(() => void queue.flush())

  handle('agentQueue:list', (_request, { sender }) => {
    feed.observe(sender)
    return queue.list()
  })
  handle('agentQueue:add', async ({ sessionId, body }) => {
    queue.add(sessionId, body)
    await queue.flush()
    return queue.list()
  })
  handle('agentQueue:update', ({ id, body }) => queue.update(id, body))
  handle('agentQueue:remove', ({ id }) => queue.remove(id))
  handle('agentQueue:move', ({ id, direction }) => queue.move(id, direction))
  handle('agentQueue:sendMany', ({ sessionIds, expectedCount, body }) => {
    if (new Set(sessionIds).size !== sessionIds.length) throw new Error('Un agent est listé deux fois.')
    if (sessionIds.length !== expectedCount)
      throw new Error(`Le nombre d’agents (${sessionIds.length}) ne correspond pas à la confirmation (${expectedCount}).`)
    // Avant l'envoi : fermer l'onglet pendant l'attente ne doit pas supprimer la capture d'une note qui part.
    onNoteAccepted(body)
    return queue.sendMany(sessionIds, body)
  })
  return queue
}
