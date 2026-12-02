import { basename } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import type { AgentSession, TaskPullRequest } from '../../../shared/ipc'
import type { ActivityKind, AwayItem, AwaySummary } from '../../../shared/schedule'

const RETENTION_MS = 7 * 24 * 3_600_000
const SUMMARY_ITEMS = 20
const KINDS: ActivityKind[] = ['question', 'done', 'error', 'pr', 'ci']
const SESSION_KINDS: Partial<Record<AgentSession['state'], ActivityKind>> = { waiting: 'question', done: 'done', error: 'error' }
const CI_LABELS: Partial<Record<NonNullable<TaskPullRequest['ci']>, string>> = { pass: 'verte', fail: 'rouge', cancel: 'annulée' }

// Journal local des événements à résumer au retour de l'utilisateur. Rien n'est envoyé ailleurs.
export function createActivityLog(db: DatabaseSync, now: () => number = Date.now) {
  db.prepare('DELETE FROM activity_log WHERE at < ?').run(now() - RETENTION_MS)
  const insert = db.prepare('INSERT INTO activity_log (at, kind, subject, session_id) VALUES (?, ?, ?, ?)')
  const record = (kind: ActivityKind, subject: string, sessionId: string | null = null) =>
    void insert.run(now(), kind, subject, sessionId)

  return {
    recordSession({ id, state, cwd }: AgentSession): void {
      const kind = SESSION_KINDS[state]
      if (kind) record(kind, basename(cwd), id)
    },
    // Appelé quand la PR d'une tâche change : seuls un nouvel état de PR et un résultat final de CI comptent.
    recordPullRequest(branch: string, pr: TaskPullRequest | undefined, previous: TaskPullRequest | null): void {
      if (!pr) return
      if (previous?.number !== pr.number || previous.state !== pr.state)
        record('pr', `PR #${pr.number} ${pr.state === 'MERGED' ? 'fusionnée' : 'ouverte'} (${branch})`)
      const ci = pr.ci && CI_LABELS[pr.ci]
      if (ci && previous?.ci !== pr.ci) record('ci', `CI ${ci} sur la PR #${pr.number}`)
    },
    summary(since: number): AwaySummary {
      const rows = db.prepare('SELECT id, at, kind, subject FROM activity_log WHERE at >= ? ORDER BY id DESC').all(since) as AwayItem[]
      const counts = Object.fromEntries(KINDS.map((kind) => [kind, 0])) as AwaySummary['counts']
      for (const { kind } of rows) counts[kind]++
      return { since, counts, items: rows.slice(0, SUMMARY_ITEMS) }
    },
  }
}

export type ActivityLog = ReturnType<typeof createActivityLog>
