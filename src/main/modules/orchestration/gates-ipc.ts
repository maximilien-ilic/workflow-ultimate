import type { DatabaseSync } from 'node:sqlite'
import type { WebContents } from 'electron'
import { handle } from '../shell/ipc'
import { createGates, type GateDeps } from './gates'

// Les fenêtres qui ont lu les portes relisent à chaque ouverture ou décision.
export function registerGates(db: DatabaseSync, queue: GateDeps['queue'], opened: GateDeps['opened']) {
  const observers = new Set<WebContents>()
  const gates = createGates(db, {
    queue,
    changed: () => {
      for (const owner of observers) if (!owner.isDestroyed()) owner.send('gates:changed')
    },
    opened,
  })
  handle('gates:list', (_request, { sender }) => {
    if (!observers.has(sender)) {
      observers.add(sender)
      sender.once('destroyed', () => observers.delete(sender))
    }
    return gates.list()
  })
  handle('gates:decide', (request) => gates.decide(request))
  return gates
}
