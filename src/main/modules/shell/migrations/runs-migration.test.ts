import { DatabaseSync } from 'node:sqlite'
import { expect, it } from 'vitest'
import { migrate } from '../db'
import { migrations } from './index'

const migration = migrations.find(({ name }) => name === 'runs')!

it('ajoute les runs, leurs workers et leurs questions, supprimés avec leur projet', () => {
  using db = new DatabaseSync(':memory:')
  db.exec('PRAGMA foreign_keys = ON')
  migrate(db, migrations.filter(({ version }) => version < migration.version))
  expect(db.prepare('PRAGMA user_version').get()).toEqual({ user_version: 22 })
  db.prepare("INSERT INTO projects (id, path, git_dir, name, added_at) VALUES ('p', '/p', '/p/.git', 'p', 1)").run()
  db.prepare("INSERT INTO tasks (id, project_id, title, body, status) VALUES (1, 'p', 't', '', 'doing')").run()
  db.prepare(`INSERT INTO workers (id, project_id, task_id, agent, branch, worktree_path, created_at)
    VALUES (1, 'p', 1, 'codex', 'feat/1-t', '/w', 1)`).run()

  migrate(db, migrations.filter(({ version }) => version <= migration.version))
  expect(db.prepare('PRAGMA user_version').get()).toEqual({ user_version: 23 })

  db.prepare("INSERT INTO runs (id, project_id, title, created_at) VALUES (1, 'p', 'Run', 1)").run()
  db.prepare('INSERT INTO run_workers (worker_id, run_id) VALUES (1, 1)').run()
  expect(() => db.prepare("INSERT INTO runs (id, project_id, title, created_at) VALUES (2, 'p', 'Autre', 1)").run()).not.toThrow()
  // Un worker n'appartient qu'à un run.
  expect(() => db.prepare('INSERT INTO run_workers (worker_id, run_id) VALUES (1, 2)').run()).toThrow()
  db.prepare(`INSERT INTO run_messages (run_id, from_worker_id, to_worker_id, question, status, deadline_at, created_at)
    VALUES (1, 1, NULL, 'Q ?', 'pending', 2, 1)`).run()
  expect(db.prepare('SELECT status, answer, answered_by AS answeredBy FROM run_messages').get())
    .toEqual({ status: 'pending', answer: null, answeredBy: null })
  expect(() => db.prepare("UPDATE run_messages SET status = 'perdu'").run()).toThrow()
  expect(() => db.prepare("UPDATE run_messages SET answered_by = 'robot'").run()).toThrow()
  db.prepare("DELETE FROM projects WHERE id = 'p'").run()
  expect(db.prepare('SELECT COUNT(*) AS n FROM run_messages').get()).toEqual({ n: 0 })
  expect(db.prepare('SELECT COUNT(*) AS n FROM runs').get()).toEqual({ n: 0 })
})
