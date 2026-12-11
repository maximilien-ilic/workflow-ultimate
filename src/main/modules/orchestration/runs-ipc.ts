import type { DatabaseSync } from 'node:sqlite'
import type { WebContents } from 'electron'
import { handle } from '../shell/ipc'
import type { createAgentQueue } from './agent-queue'
import { createRuns, type RunDeps } from './runs'

type Queue = Pick<ReturnType<typeof createAgentQueue>, 'sendMany'>

// Les fenêtres qui ont lu les runs d'un projet relisent à chaque question, réponse ou escalade.
export function registerRuns(db: DatabaseSync, queue: Queue, humanNeeded: RunDeps['humanNeeded']) {
  const observers = new Set<WebContents>()
  const runs = createRuns(db, {
    send: async (sessionId, text) => (await queue.sendMany([sessionId], text))[0]!.status,
    changed: (projectId) => {
      for (const owner of observers) if (!owner.isDestroyed()) owner.send('runs:changed', projectId)
    },
    humanNeeded,
  })
  const observe = (sender: WebContents) => {
    if (observers.has(sender)) return
    observers.add(sender)
    sender.once('destroyed', () => observers.delete(sender))
  }
  handle('runs:list', ({ projectId }, { sender }) => {
    observe(sender)
    return runs.list(projectId)
  })
  handle('runs:create', (request) => runs.create(request))
  handle('runs:reply', (request) => runs.answer(request))
  return runs
}
