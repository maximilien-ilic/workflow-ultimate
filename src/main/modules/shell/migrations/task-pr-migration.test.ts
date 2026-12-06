import { DatabaseSync } from 'node:sqlite'
import { expect, it } from 'vitest'
import { migrate } from '../db'
import { migrations } from './index'

const migration = migrations.find(({ name }) => name === 'task-pull-request')!

it('ajoute la PR fusionnée aux tâches existantes, qui restent lisibles', () => {
  using db = new DatabaseSync(':memory:')
  migrate(db, migrations.filter(({ version }) => version < migration.version))
  expect(db.prepare('PRAGMA user_version').get()).toEqual({ user_version: 19 })
  db.prepare("INSERT INTO projects (id, path, git_dir, name, added_at) VALUES ('p', '/p', '/p/.git', 'p', 1)").run()
  db.prepare("INSERT INTO tasks (id, project_id, title, body, status) VALUES (1, 'p', 'Ancienne', '', 'done')").run()

  migrate(db, migrations.filter(({ version }) => version <= migration.version))
  expect(db.prepare('PRAGMA user_version').get()).toEqual({ user_version: 20 })

  expect(db.prepare('SELECT title, status, pr_number, pr_ci FROM tasks WHERE id = 1').get())
    .toEqual({ title: 'Ancienne', status: 'done', pr_number: null, pr_ci: null })
  db.prepare('UPDATE tasks SET pr_number = 7, pr_ci = ? WHERE id = 1').run('pass')
  expect(db.prepare('SELECT pr_number, pr_ci FROM tasks WHERE id = 1').get()).toEqual({ pr_number: 7, pr_ci: 'pass' })
})
