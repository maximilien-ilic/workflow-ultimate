import type { WebContents } from 'electron'
import type { OrchestrationChanged } from '../../../shared/ipc'

// Fenêtres qui ont lu la file ou les recettes : elles reçoivent chaque changement et relisent le sujet.
export function createChangeFeed() {
  const observers = new Set<WebContents>()
  return {
    observe(sender: WebContents): void {
      if (observers.has(sender)) return
      observers.add(sender)
      sender.once('destroyed', () => observers.delete(sender))
    },
    publish(message: OrchestrationChanged): void {
      for (const owner of observers) if (!owner.isDestroyed()) owner.send('orchestration:changed', message)
    },
  }
}
