import { basename } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import type { AgentSession, TaskPullRequest } from '../../../shared/ipc'
import type { ActivityKind, AwayItem, AwaySummary } from '../../../shared/schedule'


const RETENTION_MS = 7 * 24 * 3_600_000
const SUMMARY_ITEMS = 20
// La rétention s'applique aussi pendant l'exécution, au plus une fois par heure.
const PRUNE_INTERVAL_MS = 3_600_000
const KINDS: ActivityKind[] = ['question', 'done', 'error', 'pr', 'ci']
const SESSION_KINDS: Partial<Record<AgentSession['state'], ActivityKind>> = { waiting: 'question', done: 'done', error: 'error' }
const CI_LABELS: Partial<Record<NonNullable<TaskPullRequest['ci']>, string>> = { pass: 'verte', fail: 'rouge', cancel: 'annulée' }

// Journal local des événements à résumer au retour de l'utilisateur. Rien n'est envoyé ailleurs.
export function createActivityLog(db: DatabaseSync, now: () => number = Date.now) {
  const prune = db.prepare('DELETE FROM activity_log WHERE at < ?')
  let prunedAt = now()
  prune.run(prunedAt - RETENTION_MS)
  const insert = db.prepare('INSERT INTO activity_log (at, kind, subject, session_id, project_id) VALUES (?, ?, ?, ?, ?)')
  const record = (kind: ActivityKind, subject: string, sessionId: string | null, projectId: string | null) => {
    const at = now()
    if (at - prunedAt >= PRUNE_INTERVAL_MS) {
      prune.run(at - RETENTION_MS)
      prunedAt = at
    }
    insert.run(at, kind, subject, sessionId, projectId)
  }

  return {
    recordSession({ id, state, cwd }: AgentSession): void {
      const kind = SESSION_KINDS[state]
      if (kind) record(kind, basename(cwd), id, null)
    },
    // Appelé quand la PR d'une tâche change : seuls un nouvel état de PR et un résultat final de CI comptent.
    // Le projet de la tâche rattache l'événement : deux dépôts peuvent partager branche et numéro de PR.
    recordPullRequest(projectId: string, branch: string, pr: TaskPullRequest | undefined, previous: TaskPullRequest | null): void {
      if (!pr) return
      if (previous?.number !== pr.number || previous.state !== pr.state)
        record('pr', `PR #${pr.number} ${pr.state === 'MERGED' ? 'fusionnée' : 'ouverte'} (${branch})`, null, projectId)
      const ci = pr.ci && CI_LABELS[pr.ci]
      if (ci && previous?.ci !== pr.ci) record('ci', `CI ${ci} sur la PR #${pr.number}`, null, projectId)
    },
    // Fins d'agent et PR depuis `since`, avec le dossier de la session et le projet s'ils sont connus. Le plus récent d'abord.
    finished(since: number): FinishedEntry[] {
      return db.prepare(`
        SELECT activity_log.kind AS kind, activity_log.subject AS subject, agent_sessions.cwd AS cwd,
          activity_log.project_id AS projectId
        FROM activity_log LEFT JOIN agent_sessions ON agent_sessions.id = activity_log.session_id
        WHERE activity_log.at >= ? AND activity_log.kind IN ('done', 'pr') ORDER BY activity_log.id DESC
      `).all(since) as FinishedEntry[]
    },
    summary(since: number): AwaySummary {
      const counts = Object.fromEntries(KINDS.map((kind) => [kind, 0])) as AwaySummary['counts']
      const totals = db.prepare('SELECT kind, COUNT(*) AS total FROM activity_log WHERE at >= ? GROUP BY kind').all(since) as { kind: ActivityKind; total: number }[]
      for (const { kind, total } of totals) counts[kind] = total
      const items = db
        .prepare('SELECT id, at, kind, subject FROM activity_log WHERE at >= ? ORDER BY id DESC LIMIT ?')
        .all(since, SUMMARY_ITEMS) as AwayItem[]
      return { since, counts, items }
    },
  }
}

export type FinishedEntry = { kind: 'done' | 'pr'; subject: string; cwd: string | null; projectId: string | null }
export type ActivityLog = ReturnType<typeof createActivityLog>
