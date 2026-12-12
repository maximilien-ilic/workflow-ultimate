import type { DatabaseSync, StatementResultingChanges } from 'node:sqlite'
import type { PlannedTask, Task, TaskStatus } from '../../../shared/ipc'

type TaskDraft = Pick<Task, 'title' | 'body'>
export type IssueTask = Omit<Task, 'id' | 'issueNumber' | 'issueUrl'> & { issueNumber: number; issueUrl: string }

// La taille estimée par le planificateur voyage dans les labels, que l'évaluation locale de la taille lit déjà.
const plannedSizeLabel: Record<PlannedTask['size'], string> = { small: 'size:S', medium: 'size:M', large: 'size:L' }

export const taskColumns =
  'id, title, body, status, issue_number AS issueNumber, issue_url AS issueUrl, github_labels AS labels'

// Les labels sont stockés en JSON ; une tâche sans label n'a pas de champ `labels`.
export function parseTaskRow<T extends { labels?: unknown }>({ labels, ...row }: T): Omit<T, 'labels'> & Pick<Task, 'labels'> {
  const parsed = typeof labels === 'string' ? (JSON.parse(labels) as string[]) : []
  return { ...row, ...(parsed.length > 0 && { labels: parsed }) }
}

// Une porte ouverte ou en cours d'envoi attend l'humain : la tâche ne peut ni passer en revue ni finir.
export const NO_PENDING_GATE = `NOT EXISTS (SELECT 1 FROM decision_gates JOIN workers ON workers.id = decision_gates.worker_id
  WHERE workers.task_id = tasks.id AND decision_gates.status IN ('open', 'sending'))`
const GATED_STATUSES: readonly TaskStatus[] = ['review', 'done']

// Le renderer désigne une tâche par son id : on refuse celle d'un autre projet comme une inconnue.
function expectOneTask({ changes }: StatementResultingChanges, id: number): void {
  if (changes === 0) throw new Error(`Tâche inconnue (${id})`)
}

export function createTasks(db: DatabaseSync) {
  const select = db.prepare(`SELECT ${taskColumns} FROM tasks WHERE project_id = ? ORDER BY id`)
  const insert = db.prepare(
    `INSERT INTO tasks (project_id, title, body, status) VALUES (?, ?, ?, 'todo') RETURNING ${taskColumns}`,
  )
  const insertPlanned = db.prepare(
    "INSERT INTO tasks (project_id, title, body, status, github_labels) VALUES (?, ?, ?, 'todo', ?)",
  )
  const edit = db.prepare('UPDATE tasks SET title = ?, body = ? WHERE id = ? AND project_id = ?')
  const setStatus = db.prepare('UPDATE tasks SET status = ? WHERE id = ? AND project_id = ?')
  const hasPendingGate = db.prepare(`SELECT 1 FROM tasks WHERE id = ? AND project_id = ? AND NOT ${NO_PENDING_GATE}`)
  // Une issue fermée termine la tâche, sauf si une porte attend l’humain ; sinon la réimportation garde la colonne choisie dans l'appli.
  // Un champ ne suit GitHub que s'il correspond encore à la dernière version reçue.
  // Les lignes sans référence (créées avant la migration) gardent leur texte au premier import.
  const upsertIssue = db.prepare(`
    INSERT INTO tasks (project_id, title, body, status, issue_number, issue_url, github_title, github_body, github_labels)
    VALUES ($projectId, $title, $body, $status, $issueNumber, $issueUrl, $title, $body, $labels)
    ON CONFLICT (project_id, issue_number) DO UPDATE SET
      title = CASE WHEN tasks.title = tasks.github_title THEN excluded.title ELSE tasks.title END,
      body = CASE WHEN tasks.body = tasks.github_body THEN excluded.body ELSE tasks.body END,
      github_title = excluded.github_title,
      github_body = excluded.github_body,
      issue_url = excluded.issue_url,
      github_labels = excluded.github_labels,
      status = CASE WHEN excluded.status = 'done' AND ${NO_PENDING_GATE} THEN 'done' ELSE tasks.status END
  `)
  return {
    ownsLocalBranch(projectId: string, branch: string): boolean {
      return Boolean(db.prepare(
        'SELECT 1 FROM tasks WHERE project_id = ? AND issue_number IS NULL AND agent_branch = ?',
      ).get(projectId, branch))
    },
    list: (projectId: string) => (select.all(projectId) as Record<string, unknown>[]).map(parseTaskRow) as Task[],
    create: (projectId: string, { title, body }: TaskDraft) =>
      parseTaskRow(insert.get(projectId, title, body) as Record<string, unknown>) as Task,
    // Tout ou rien : un plan à moitié ajouté serait plus difficile à rattraper qu'à refaire.
    createPlanned(projectId: string, planned: readonly PlannedTask[]) {
      db.exec('BEGIN')
      try {
        for (const { title, body, size } of planned)
          insertPlanned.run(projectId, title, body, JSON.stringify([plannedSizeLabel[size]]))
        db.exec('COMMIT')
      } catch (error) {
        if (db.isTransaction) db.exec('ROLLBACK')
        throw error
      }
    },
    update(projectId: string, id: number, { title, body }: TaskDraft) {
      expectOneTask(edit.run(title, body, id, projectId), id)
    },
    move(projectId: string, id: number, status: TaskStatus) {
      if (GATED_STATUSES.includes(status) && hasPendingGate.get(id, projectId))
        throw new Error('Une porte attend la décision de l’humain : la tâche ne peut pas avancer.')
      expectOneTask(setStatus.run(status, id, projectId), id)
    },
    saveIssue(projectId: string, { title, body, status, issueNumber, issueUrl, labels = [] }: IssueTask) {
      const stored = labels.length > 0 ? JSON.stringify(labels) : null
      upsertIssue.run({ projectId, title, body, status, issueNumber, issueUrl, labels: stored })
    },
  }
}
