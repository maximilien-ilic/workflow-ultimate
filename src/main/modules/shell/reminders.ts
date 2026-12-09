import type { DatabaseSync } from 'node:sqlite'
import type { AgentSession } from '../../../shared/ipc'
import type { RemindersSettings } from '../../../shared/reminders'

export const CHECK_INTERVAL_MS = 60_000
const MINUTE_MS = 60_000
// Deux vérifications plus éloignées que cela : la machine était en veille ou l'horloge a sauté.
const MAX_TICK_GAP_MS = 3 * CHECK_INTERVAL_MS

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
// « Avancer » = une session change d'état, un agent est en train de travailler ou le journal d'activité reçoit un événement.
// Chaque rappel n'est émis qu'une fois par attente ou par période sans avancée. Les quêtes et l'avancée sont globales,
// tous projets confondus. La veille et les sauts d'horloge ne comptent pas : les délais repartent au réveil.
// shortcut: déplacer une carte du tableau ne compte pas comme une avancée (les tâches n'ont pas d'horodatage), à revoir si les rappels paraissent à tort.
// shortcut: après un recul de l'horloge, une avancée écrite en SQLite avec un horodatage inférieur à l'ancien maximum est masquée par ce maximum ;
// elle compte quand même si elle passe par un agent qui travaille. À revoir si un rappel « rien n'avance » paraît à tort.
// shortcut: seuls les changements d'état vus depuis le lancement sont suivis ; un agent déjà en attente ou au travail à
// l'ouverture de l'appli n'est ni rappelé ni compté, à revoir en lisant leur état au démarrage.
export function createReminders({ db, settings, canNotify, deliver, now = Date.now }: Dependencies) {
  const startedAt = now()
  const waiting = new Map<string, { session: AgentSession; since: number; reminded: boolean }>()
  const working = new Set<string>()
  let floor = startedAt
  let workedAt = startedAt
  let lastTick = startedAt
  let stalledAfter: number | null = null
  // Horodatage SQLite le plus récent écrit avant un recul de l'horloge : tant qu'il reste le maximum, il ne compte pas.
  let staleProgress = 0
  const questCount = db.prepare("SELECT COUNT(*) AS total FROM tasks WHERE status = 'doing'")
  const lastProgress = db.prepare('SELECT MAX(COALESCE((SELECT MAX(updated_at) FROM agent_sessions), 0), COALESCE((SELECT MAX(at) FROM activity_log), 0)) AS at')

  // Après un recul de l'horloge, les horodatages situés dans le futur repartent de la correction, une fois pour toutes.
  // Fait à chaque vérification, même fenêtre au premier plan : sinon le délai repartirait de la perte du focus.
  function discardFutureTimestamps(at: number) {
    for (const entry of waiting.values()) entry.since = Math.min(entry.since, at)
    workedAt = Math.min(workedAt, at)
    const recorded = (lastProgress.get() as { at: number }).at
    if (recorded > at) staleProgress = Math.max(staleProgress, recorded)
  }

  function checkWaiting(at: number, { waitingMinutes }: RemindersSettings) {
    for (const entry of waiting.values()) {
      const since = Math.max(entry.since, floor)
      if (entry.reminded || at - since < waitingMinutes * MINUTE_MS) continue
      entry.reminded = true
      deliver({ kind: 'waiting', session: entry.session, minutes: Math.floor((at - since) / MINUTE_MS) })
    }
  }

  function checkStalled(at: number, { stallMinutes }: RemindersSettings) {
    const quests = (questCount.get() as { total: number }).total
    if (working.size > 0) workedAt = at
    const recorded = (lastProgress.get() as { at: number }).at
    const progress = Math.max(floor, workedAt, recorded === staleProgress ? 0 : recorded)
    if (quests === 0 || stalledAfter === progress || at - progress < stallMinutes * MINUTE_MS) return
    stalledAfter = progress
    deliver({ kind: 'stalled', quests, minutes: Math.floor((at - progress) / MINUTE_MS) })
  }

  return {
    observe(session: AgentSession) {
      if (session.state === 'working') working.add(session.id)
      else working.delete(session.id)
      if (session.state !== 'waiting') waiting.delete(session.id)
      else if (!waiting.has(session.id)) waiting.set(session.id, { session, since: session.updatedAt, reminded: false })
    },
    // Réveil de la machine : les délais repartent de maintenant.
    resume() {
      floor = now()
    },
    tick() {
      try {
        const at = now()
        if (at - lastTick > MAX_TICK_GAP_MS || at < lastTick) floor = at
        lastTick = at
        discardFutureTimestamps(at)
        const config = settings()
        if (!config.enabled || !canNotify()) return
        checkWaiting(at, config)
        checkStalled(at, config)
      } catch (error) {
        console.warn('Vérification des rappels impossible :', error)
      }
    },
  }
}

export function startReminders({ tick }: { tick: () => void }): () => void {
  const timer = setInterval(tick, CHECK_INTERVAL_MS)
  return () => clearInterval(timer)
}
