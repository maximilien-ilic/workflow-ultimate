import { DatabaseSync } from 'node:sqlite'
import { expect, it } from 'vitest'
import { migrate } from '../db'
import { migrations } from './index'

const migration = migrations.find(({ name }) => name === 'activity-project')!

it('rattache les événements à un projet, les anciennes lignes restant sans projet', () => {
  using db = new DatabaseSync(':memory:')
  migrate(db, migrations.filter(({ version }) => version < migration.version))
  expect(db.prepare('PRAGMA user_version').get()).toEqual({ user_version: 20 })
  db.prepare("INSERT INTO activity_log (at, kind, subject) VALUES (1, 'pr', 'PR #7 fusionnée (feat/x)')").run()

  migrate(db, migrations.filter(({ version }) => version <= migration.version))
  expect(db.prepare('PRAGMA user_version').get()).toEqual({ user_version: 21 })

  expect(db.prepare('SELECT subject, project_id FROM activity_log').get()).toEqual({ subject: 'PR #7 fusionnée (feat/x)', project_id: null })
  db.prepare("INSERT INTO activity_log (at, kind, subject, project_id) VALUES (2, 'ci', 'CI verte sur la PR #7', 'p')").run()
  expect(db.prepare('SELECT project_id FROM activity_log WHERE at = 2').get()).toEqual({ project_id: 'p' })
})
