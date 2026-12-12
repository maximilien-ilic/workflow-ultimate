import type { DatabaseSync } from 'node:sqlite'
import type { ScheduledKind, ScheduledPrompt, ScheduledResult } from '../../../shared/schedule'

// Latence normale d'un minuteur. Au-delà (réveil après une veille, même courte), l'heure est signalée manquée au lieu d'être rattrapée en silence.
export const LATENCY_TOLERANCE_MS = 5_000
const MAX_TIMER_MS = 2 ** 31 - 1
const RECENT_LIMIT = 50

type Row = ScheduledPrompt
type Options = {
  send: (sessionId: string, text: string, kind: ScheduledKind, armedAt: number) => Promise<void>
  // Interrompt le tour de l'agent (Échap dans son terminal).
  interrupt: (sessionId: string) => Promise<void>
  now?: () => number
  onChange?: () => void
}
export type NewScheduled = { sessionId: string; kind: ScheduledKind; prompt: string; runAt: number; createdAt?: number }

const COLUMNS = `id, session_id AS sessionId, kind, prompt, run_at AS runAt, created_at AS createdAt, state, detail,
  started_at AS startedAt, ended_at AS endedAt, result`
// Exécution en cours : l'envoi a commencé (le tour peut finir avant sa confirmation) et le tour de l'agent n'est pas fini.
const RUNNING = "state IN ('pending', 'sent') AND started_at IS NOT NULL AND ended_at IS NULL"

// Envois programmés, exécutés seulement tant que l'appli est ouverte : un seul essai, jamais rattrapé en silence.
export function createScheduler(db: DatabaseSync, { send, interrupt, now = Date.now, onChange = () => {} }: Options) {
  const timers = new Map<number, ReturnType<typeof setTimeout>>()
  let closed = false

  // Un échec clôt l'exécution commencée ; un envoi réussi reste en cours jusqu'à la fin du tour de l'agent.
  const settle = (id: number, state: ScheduledPrompt['state'], detail: string | null = null) => {
    db.prepare(`UPDATE scheduled_prompts SET state = ?, detail = ?,
      ended_at = CASE WHEN ? = 'failed' THEN coalesce(ended_at, ?) ELSE ended_at END WHERE id = ? AND state = 'pending'`).run(state, detail, state, now(), id)
    onChange()
  }
  const end = (where: string, result: ScheduledResult, detail: string | null, ...params: (number | string)[]) => {
    const { changes } = db
      .prepare(`UPDATE scheduled_prompts SET ended_at = ?, result = ?, detail = coalesce(?, detail) WHERE ${RUNNING} AND ${where}`)
      .run(now(), result, detail, ...params)
    if (changes) onChange()
  }

  // Envois commencés dont la promesse n'est pas finie : ni réarmés ni envoyés une seconde fois.
  const sending = new Set<number>()
  // Exécutions dont l'interruption a été envoyée : leur fin de tour sera notée interrompue.
  const interrupting = new Set<number>()
  // Interruptions dont l'écriture n'est pas encore confirmée : le résultat d'une fin de tour arrivée entre-temps y est gardé.
  const writing = new Map<number, Exclude<ScheduledResult, 'interrupted'> | null>()
  let suspendedAt: number | null = null

  async function fire(item: Row): Promise<void> {
    timers.delete(item.id)
    // Pendant la veille rien ne part : `resume()` tranche entre manqué et réarmé.
    if (closed || suspendedAt !== null) return
    const late = now() - item.runAt
    if (late > LATENCY_TOLERANCE_MS)
      return settle(item.id, 'missed', `Heure dépassée de ${Math.max(1, Math.round(late / 1000))} s (machine en veille ?) : rien n’a été envoyé.`)
    sending.add(item.id)
    db.prepare('UPDATE scheduled_prompts SET started_at = ? WHERE id = ?').run(now(), item.id)
    try {
      await send(item.sessionId, item.prompt, item.kind, item.createdAt)
      if (!closed) settle(item.id, 'sent')
    } catch (error) {
      if (!closed) settle(item.id, 'failed', (error as Error).message)
    } finally {
      sending.delete(item.id)
    }
  }

  function arm(item: Row): void {
    if (suspendedAt !== null) return // armé au réveil
    // setTimeout plafonne à ~24 jours : on se réarme jusqu'à l'heure prévue.
    const delay = item.runAt - now()
    const timer = setTimeout(() => (item.runAt - now() > 0 ? arm(item) : void fire(item)), Math.min(Math.max(delay, 0), MAX_TIMER_MS))
    timer.unref()
    timers.set(item.id, timer)
  }

  const pending = () => db.prepare(`SELECT ${COLUMNS} FROM scheduled_prompts WHERE state = 'pending' ORDER BY run_at`).all() as Row[]

  return {
    // Au démarrage : les heures passées pendant que l'appli était fermée sont signalées manquées.
    start(): void {
      end("state = 'sent'", 'interrupted', 'L’application a été fermée pendant l’exécution.')
      for (const item of pending()) {
        if (item.runAt <= now()) settle(item.id, 'missed', 'L’application était fermée à l’heure prévue : rien n’a été envoyé.')
        else arm(item)
      }
    },
    add({ sessionId, kind, prompt, runAt, createdAt = now() }: NewScheduled): ScheduledPrompt {
      if (runAt <= now()) throw new Error('L’heure prévue est déjà passée.')
      let id: number
      try {
        const result = db
          .prepare("INSERT INTO scheduled_prompts (session_id, kind, prompt, run_at, state, created_at) VALUES (?, ?, ?, ?, 'pending', ?)")
          .run(sessionId, kind, prompt, runAt, createdAt)
        id = Number(result.lastInsertRowid)
      } catch (error) {
        const message = (error as Error).message
        if (/UNIQUE/.test(message)) throw new Error('Une reprise est déjà programmée pour cette session.', { cause: error })
        if (/FOREIGN KEY/.test(message)) throw new Error('Session inconnue.', { cause: error })
        throw error
      }
      const item = db.prepare(`SELECT ${COLUMNS} FROM scheduled_prompts WHERE id = ?`).get(id) as Row
      arm(item)
      onChange()
      return item
    },
    // Veille de la machine (powerMonitor) : un envoi dont l'heure tombe pendant la veille est manqué, jamais envoyé au réveil.
    suspend(): void {
      suspendedAt = now()
      for (const timer of timers.values()) clearTimeout(timer)
      timers.clear()
    },
    resume(): void {
      if (suspendedAt === null) return
      suspendedAt = null
      for (const item of pending()) {
        if (sending.has(item.id)) continue
        // Échu sans être parti : l'heure est tombée pendant la veille. Les autres sont réarmés (un minuteur ne compte pas la veille).
        if (item.runAt <= now()) settle(item.id, 'missed', 'La machine était en veille à l’heure prévue : rien n’a été envoyé.')
        else arm(item)
      }
    },
    cancel(id: number): void {
      if (sending.has(id)) throw new Error('Il est trop tard pour annuler : l’envoi est déjà engagé.')
      clearTimeout(timers.get(id))
      timers.delete(id)
      settle(id, 'cancelled')
    },
    // Envoie Échap à l'agent. L'exécution reste en cours jusqu'à la fin réelle du tour, alors notée interrompue.
    async interrupt(id: number): Promise<void> {
      const running = db.prepare(`SELECT session_id AS sessionId FROM scheduled_prompts WHERE id = ? AND state = 'sent' AND ${RUNNING}`)
        .get(id) as { sessionId: string } | undefined
      if (!running) throw new Error('Aucune exécution en cours à interrompre.')
      writing.set(id, null)
      try {
        await interrupt(running.sessionId)
      } catch (error) {
        const early = writing.get(id)
        writing.delete(id)
        if (early) end('id = ?', early, null, id)
        throw error
      }
      const early = writing.get(id)
      writing.delete(id)
      if (early) end('id = ?', 'interrupted', null, id)
      else interrupting.add(id)
    },
    // Fin du tour de l'agent (état « terminé » ou « en erreur ») : clôt son exécution en cours.
    finish(sessionId: string, result: Exclude<ScheduledResult, 'interrupted'>): void {
      const ids = db.prepare(`SELECT id FROM scheduled_prompts WHERE session_id = ? AND ${RUNNING}`).all(sessionId) as { id: number }[]
      for (const { id } of ids) {
        if (writing.has(id)) writing.set(id, result)
        else end('id = ?', interrupting.delete(id) ? 'interrupted' : result, null, id)
      }
    },
    // Les envois en attente et les exécutions en cours d'abord, puis les 50 derniers terminés (dont les manqués, à signaler).
    list(): ScheduledPrompt[] {
      return db
        .prepare(`
          SELECT ${COLUMNS} FROM scheduled_prompts
          WHERE state = 'pending' OR (${RUNNING}) OR id IN (
            SELECT id FROM scheduled_prompts WHERE state <> 'pending' AND NOT (${RUNNING}) ORDER BY id DESC LIMIT ?
          )
          ORDER BY state = 'pending' DESC, CASE WHEN state = 'pending' THEN run_at END, id DESC`)
        .all(RECENT_LIMIT) as Row[]
    },
    close(): void {
      closed = true
      for (const timer of timers.values()) clearTimeout(timer)
      timers.clear()
      for (const id of sending) settle(id, 'failed', 'La fermeture a interrompu la confirmation de l’envoi.')
    },
  }
}

export type Scheduler = ReturnType<typeof createScheduler>
