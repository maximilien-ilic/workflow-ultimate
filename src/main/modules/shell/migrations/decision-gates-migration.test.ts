import { DatabaseSync } from 'node:sqlite'
import { expect, it } from 'vitest'
import { migrate } from '../db'
import { migrations } from './index'

const migration = migrations.find(({ name }) => name === 'decision-gates')!

it('ajoute les portes de décision des workers, supprimées avec leur worker', () => {
  using db = new DatabaseSync(':memory:')
  db.exec('PRAGMA foreign_keys = ON')
  migrate(db, migrations.filter(({ version }) => version < migration.version))
  db.prepare("INSERT INTO projects (id, path, git_dir, name, added_at) VALUES ('p', '/p', '/p/.git', 'p', 1)").run()
  db.prepare("INSERT INTO tasks (id, project_id, title, body, status) VALUES (1, 'p', 't', '', 'doing')").run()
  db.prepare(`INSERT INTO workers (id, project_id, task_id, agent, branch, worktree_path, created_at)
    VALUES (1, 'p', 1, 'codex', 'feat/1-t', '/w', 1)`).run()

  migrate(db, migrations.filter(({ version }) => version <= migration.version))
  expect(db.prepare('PRAGMA user_version').get()).toEqual({ user_version: migration.version })

  db.prepare(`INSERT INTO decision_gates (worker_id, question, options, status, created_at)
    VALUES (1, 'Q ?', '["A","B"]', 'open', 1)`).run()
  expect(db.prepare('SELECT status, choice FROM decision_gates').get()).toEqual({ status: 'open', choice: null })
  expect(() => db.prepare("UPDATE decision_gates SET status = 'perdue'").run()).toThrow()
  // Une seule porte ouverte ou en cours d'envoi par worker ; les portes tranchées s'accumulent.
  const add = (status: string) => db.prepare(`INSERT INTO decision_gates (worker_id, question, options, status, created_at)
    VALUES (1, 'Q ?', '["A","B"]', ?, 1)`).run(status)
  db.prepare("UPDATE decision_gates SET status = 'sending'").run()
  expect(() => add('open')).toThrow()
  add('decided')
  add('decided')
  db.prepare('DELETE FROM workers WHERE id = 1').run()
  expect(db.prepare('SELECT COUNT(*) AS n FROM decision_gates').get()).toEqual({ n: 0 })
})
