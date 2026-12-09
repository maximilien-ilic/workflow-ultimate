import { DatabaseSync } from 'node:sqlite'
import { expect, it } from 'vitest'
import { migrate } from '../db'
import { migrations } from './index'

const migration = migrations.find(({ name }) => name === 'workers')!

it('ajoute les workers et leurs essais, supprimés avec leur tâche', () => {
  using db = new DatabaseSync(':memory:')
  db.exec('PRAGMA foreign_keys = ON')
  migrate(db, migrations.filter(({ version }) => version < migration.version))
  expect(db.prepare('PRAGMA user_version').get()).toEqual({ user_version: 21 })
  db.prepare("INSERT INTO projects (id, path, git_dir, name, added_at) VALUES ('p', '/p', '/p/.git', 'p', 1)").run()
  db.prepare("INSERT INTO tasks (id, project_id, title, body, status) VALUES (1, 'p', 't', '', 'doing')").run()
  db.prepare("INSERT INTO agent_sessions (id, agent, cwd, state, created_at, updated_at) VALUES ('s', 'codex', '/w', 'done', 1, 1)").run()

  migrate(db, migrations.filter(({ version }) => version <= migration.version))
  expect(db.prepare('PRAGMA user_version').get()).toEqual({ user_version: 22 })

  db.prepare(`INSERT INTO workers (id, project_id, task_id, agent, branch, worktree_path, created_at)
    VALUES (1, 'p', 1, 'codex', 'feat/1-t', '/w', 1)`).run()
  db.prepare(`INSERT INTO worker_attempts (worker_id, session_id, status, started_at, updated_at)
    VALUES (1, 's', 'running', 1, 1)`).run()
  expect(db.prepare('SELECT status, output FROM worker_attempts').get()).toEqual({ status: 'running', output: '' })
  expect(() => db.prepare("UPDATE worker_attempts SET status = 'perdu'").run()).toThrow()
  db.prepare('DELETE FROM tasks WHERE id = 1').run()
  expect(db.prepare('SELECT COUNT(*) AS n FROM worker_attempts').get()).toEqual({ n: 0 })
})
