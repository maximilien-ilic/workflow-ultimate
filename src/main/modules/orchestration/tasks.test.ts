import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { migrate } from '../shell/db'
import { migrations } from '../shell/migrations'
import { createTasks } from './tasks'

const PROJECT = 'project'
const OTHER_PROJECT = 'other'
let db: DatabaseSync

const insertProject = (id: string) =>
  db.prepare('INSERT INTO projects (id, path, git_dir, name, added_at) VALUES (?, ?, ?, ?, ?)').run(
    id, `/${id}`, `/${id}/.git`, id, 0,
  )

beforeEach(() => {
  db = new DatabaseSync(':memory:', { enableForeignKeyConstraints: true })
  migrate(db, migrations)
  insertProject(PROJECT)
  insertProject(OTHER_PROJECT)
})
afterEach(() => db.close())

it('crée une tâche « À faire » et la liste seulement dans son projet', () => {
  const tasks = createTasks(db)
  tasks.create(PROJECT, { title: 'Écrire le test', body: 'Avant le code.' })
  tasks.create(OTHER_PROJECT, { title: 'Ailleurs', body: '' })
  expect(tasks.list(PROJECT)).toEqual([
    { id: expect.any(Number), title: 'Écrire le test', body: 'Avant le code.', status: 'todo', issueNumber: null, issueUrl: null },
  ])
})

it('édite et déplace une tâche', () => {
  const tasks = createTasks(db)
  const created = tasks.create(PROJECT, { title: 'Brouillon', body: '' })
  tasks.update(PROJECT, created.id, { title: 'Titre final', body: 'Détails' })
  tasks.move(PROJECT, created.id, 'review')
  expect(tasks.list(PROJECT)).toEqual([
    { id: created.id, title: 'Titre final', body: 'Détails', status: 'review', issueNumber: null, issueUrl: null },
  ])
})

it('refuse de modifier la tâche d’un autre projet', () => {
  const tasks = createTasks(db)
  const foreign = tasks.create(OTHER_PROJECT, { title: 'Ailleurs', body: '' })
  expect(() => tasks.move(PROJECT, foreign.id, 'done')).toThrow('Tâche inconnue')
  expect(() => tasks.update(PROJECT, foreign.id, { title: 'x', body: '' })).toThrow('Tâche inconnue')
  expect(tasks.list(OTHER_PROJECT)[0]).toMatchObject({ title: 'Ailleurs', status: 'todo' })
})

it('supprime les tâches avec leur projet', () => {
  createTasks(db).create(PROJECT, { title: 'Orpheline', body: '' })
  db.prepare('DELETE FROM projects WHERE id = ?').run(PROJECT)
  expect(createTasks(db).list(PROJECT)).toEqual([])
})

it('migre les tâches existantes et efface seulement le lien quand la session est supprimée', () => {
  using previous = new DatabaseSync(':memory:', { enableForeignKeyConstraints: true })
  migrate(previous, migrations.slice(0, 7))
  previous.exec("INSERT INTO projects (id, path, git_dir, name, added_at) VALUES ('p', '/p', '/p/.git', 'p', 0)")
  previous.exec("INSERT INTO tasks (id, project_id, title, body, status) VALUES (1, 'p', 'Ancienne tâche', 'À conserver', 'todo')")
  migrate(previous, migrations)
  const linked = previous.prepare('SELECT agent_session_id, agent_branch FROM tasks WHERE id = ?')
  expect(linked.get(1)).toEqual({ agent_session_id: null, agent_branch: null })
  expect(createTasks(previous).list('p')).toEqual([
    { id: 1, title: 'Ancienne tâche', body: 'À conserver', status: 'todo', issueNumber: null, issueUrl: null },
  ])

  previous.exec("INSERT INTO agent_sessions (id, agent, cwd, state, created_at, updated_at) VALUES ('a', 'codex', '/p', 'done', 0, 0)")
  previous.prepare('UPDATE tasks SET agent_session_id = ?, agent_branch = ? WHERE id = ?').run('a', 'feat/1-tache', 1)
  previous.exec("DELETE FROM agent_sessions WHERE id = 'a'")
  expect(linked.get(1)).toEqual({ agent_session_id: null, agent_branch: 'feat/1-tache' })
})


it('reconnaît une ancienne branche de tâche locale sans masquer celle d’une issue importée', () => {
  const tasks = createTasks(db)
  const associate = db.prepare('UPDATE tasks SET agent_branch = ? WHERE project_id = ?')
  tasks.create(PROJECT, { title: 'Tâche locale', body: '' })
  tasks.saveIssue(OTHER_PROJECT, {
    title: 'Issue importée', body: '', status: 'todo', issueNumber: 42, issueUrl: 'https://github.com/a/b/issues/42',
  })
  const branch = 'feat/42-contexte'
  associate.run(branch, PROJECT)
  associate.run(branch, OTHER_PROJECT)

  expect(tasks.ownsLocalBranch(PROJECT, branch)).toBe(true)
  expect(tasks.ownsLocalBranch(OTHER_PROJECT, branch)).toBe(false)
  expect(tasks.ownsLocalBranch(PROJECT, 'feat/7-autre')).toBe(false)
})

it('ajoute en bloc des tâches planifiées « À faire », avec leur taille en label', () => {
  const tasks = createTasks(db)
  tasks.createPlanned(PROJECT, [
    { title: 'Petite', body: 'a', size: 'small' },
    { title: 'Grande', body: 'b', size: 'large' },
  ])
  expect(tasks.list(PROJECT)).toMatchObject([
    { title: 'Petite', status: 'todo', labels: ['size:S'] },
    { title: 'Grande', status: 'todo', labels: ['size:L'] },
  ])
})

it('n’ajoute aucune tâche planifiée si l’une échoue', () => {
  const tasks = createTasks(db)
  expect(() => tasks.createPlanned(PROJECT, [
    { title: 'Valide', body: '', size: 'small' },
    { title: null as unknown as string, body: '', size: 'small' },
  ])).toThrow()
  expect(tasks.list(PROJECT)).toEqual([])
})

it('préserve l’erreur d’insertion si SQLite a déjà annulé la transaction', () => {
  db.exec(`CREATE TRIGGER abort_planned_task BEFORE INSERT ON tasks
    BEGIN SELECT RAISE(ROLLBACK, 'insertion annulée'); END`)
  const tasks = createTasks(db)
  expect(() => tasks.createPlanned(PROJECT, [
    { title: 'Annulée', body: '', size: 'small' },
  ])).toThrow('insertion annulée')
})

function addGate(taskId: number, status: string): void {
  db.prepare("INSERT INTO workers (id, project_id, task_id, agent, branch, worktree_path, created_at) VALUES (?, ?, ?, 'codex', 'b', '/w', 0)")
    .run(taskId, PROJECT, taskId)
  db.prepare("INSERT INTO decision_gates (worker_id, question, options, status, created_at) VALUES (?, 'Q', '[]', ?, 0)").run(taskId, status)
}

it.each(['open', 'sending'])('refuse revue et terminé tant qu’une porte est %s, sans bloquer une autre tâche', (gate) => {
  const tasks = createTasks(db)
  const blocked = tasks.create(PROJECT, { title: 'Bloquée', body: '' })
  const free = tasks.create(PROJECT, { title: 'Libre', body: '' })
  addGate(blocked.id, gate)
  expect(() => tasks.move(PROJECT, blocked.id, 'done')).toThrow(/porte/)
  expect(() => tasks.move(PROJECT, blocked.id, 'review')).toThrow(/porte/)
  tasks.move(PROJECT, blocked.id, 'doing')
  tasks.move(PROJECT, free.id, 'done')
  db.prepare("UPDATE decision_gates SET status = 'decided'").run()
  tasks.move(PROJECT, blocked.id, 'done')
  expect(tasks.list(PROJECT).map((t) => t.status)).toEqual(['done', 'done'])
})

it.each(['open', 'sending'])('une issue fermée ne termine pas une tâche dont la porte est %s, mais met à jour le reste', (gate) => {
  const tasks = createTasks(db)
  const issue = { title: 'Issue', body: '', status: 'todo' as const, issueNumber: 7, issueUrl: 'https://github.com/a/b/issues/7' }
  tasks.saveIssue(PROJECT, issue)
  const { id } = tasks.list(PROJECT)[0]!
  tasks.move(PROJECT, id, 'doing')
  addGate(id, gate)
  tasks.saveIssue(PROJECT, { ...issue, title: 'Nouveau titre', status: 'done' })
  expect(tasks.list(PROJECT)).toMatchObject([{ title: 'Nouveau titre', status: 'doing' }])
  db.prepare("UPDATE decision_gates SET status = 'decided'").run()
  tasks.saveIssue(PROJECT, { ...issue, status: 'done' })
  expect(tasks.list(PROJECT)).toMatchObject([{ status: 'done' }])
})
