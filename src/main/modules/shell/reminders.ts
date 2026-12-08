import type { DatabaseSync } from 'node:sqlite'
import type { AgentSession } from '../../../shared/ipc'
import type { RemindersSettings } from '../../../shared/reminders'

export const CHECK_INTERVAL_MS = 60_000
const MINUTE_MS = 60_000

export type Reminder =
  | { kind: 'stalled'; quests: number; minutes: number }
  | { kind: 'waiting'; session: AgentSession; minutes: number }

type Dependencies = {
  db: DatabaseSync
  settings: () => RemindersSettings
  // Faux quand la fenêtre est au premier plan : le rappel attend, il n'est pas perdu.
  canNotify: () => boolean
  deliver: (reminder: Reminder) => void
  now?: () => number
}

// Rappels rares : un agent qui attend une réponse trop longtemps, ou des quêtes (tâches en cours) où rien n'avance.
// « Avancer » = une session change d'état ou le journal d'activité reçoit un événement. Chaque rappel n'est émis qu'une fois
// par attente ou par période sans avancée.
// shortcut: déplacer une carte du tableau ne compte pas comme une avancée (les tâches n'ont pas d'horodatage), à revoir si les rappels paraissent à tort.
export function createReminders({ db, settings, canNotify, deliver, now = Date.now }: Dependencies) {
  const startedAt = now()
  const waiting = new Map<string, { session: AgentSession; since: number; reminded: boolean }>()
  let stalledAfter: number | null = null
  const questCount = db.prepare("SELECT COUNT(*) AS total FROM tasks WHERE status = 'doing'")
  const lastProgress = db.prepare('SELECT MAX(COALESCE((SELECT MAX(updated_at) FROM agent_sessions), 0), COALESCE((SELECT MAX(at) FROM activity_log), 0)) AS at')

  function checkWaiting(at: number, { waitingMinutes }: RemindersSettings) {
    for (const entry of waiting.values()) {
      if (entry.reminded || at - entry.since < waitingMinutes * MINUTE_MS) continue
      entry.reminded = true
      deliver({ kind: 'waiting', session: entry.session, minutes: Math.floor((at - entry.since) / MINUTE_MS) })
    }
  }

  function checkStalled(at: number, { stallMinutes }: RemindersSettings) {
    const quests = (questCount.get() as { total: number }).total
    const progress = Math.max(startedAt, (lastProgress.get() as { at: number }).at)
    if (quests === 0 || stalledAfter === progress || at - progress < stallMinutes * MINUTE_MS) return
    stalledAfter = progress
    deliver({ kind: 'stalled', quests, minutes: Math.floor((at - progress) / MINUTE_MS) })
  }

  return {
    observe(session: AgentSession) {
      if (session.state !== 'waiting') waiting.delete(session.id)
      else if (!waiting.has(session.id)) waiting.set(session.id, { session, since: session.updatedAt, reminded: false })
    },
    tick() {
      const config = settings()
      if (!config.enabled || !canNotify()) return
      const at = now()
      checkWaiting(at, config)
      checkStalled(at, config)
    },
  }
}

export function startReminders({ tick }: { tick: () => void }): () => void {
  const timer = setInterval(tick, CHECK_INTERVAL_MS)
  return () => clearInterval(timer)
}
