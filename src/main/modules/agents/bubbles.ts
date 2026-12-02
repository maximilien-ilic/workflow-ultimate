import type { DatabaseSync } from 'node:sqlite'
import type { AgentBubble } from '../../../shared/ipc'
import { handle } from '../shell/ipc'

// Les bulles restent des notes de l'utilisateur : elles ne quittent jamais la base vers un agent.
export function createAgentBubbles(db: DatabaseSync) {
  const list = () =>
    db.prepare('SELECT id, session_id AS sessionId, kind, text FROM agent_bubbles ORDER BY id').all() as AgentBubble[]
  return {
    list,
    add({ sessionId, kind, text }: Omit<AgentBubble, 'id'>) {
      db.prepare('INSERT INTO agent_bubbles (session_id, kind, text) VALUES (?, ?, ?)').run(sessionId, kind, text)
      return list()
    },
    remove(id: number) {
      db.prepare('DELETE FROM agent_bubbles WHERE id = ?').run(id)
      return list()
    },
  }
}

export function registerBubbleHandlers(db: DatabaseSync): void {
  const bubbles = createAgentBubbles(db)
  handle('bubbles:list', bubbles.list)
  handle('bubbles:add', bubbles.add)
  handle('bubbles:remove', ({ id }) => bubbles.remove(id))
}
