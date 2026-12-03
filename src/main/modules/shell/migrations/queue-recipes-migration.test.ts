import { DatabaseSync } from 'node:sqlite'
import { expect, it } from 'vitest'
import { migrate } from '../db'
import { migrations } from './index'

const PREVIOUS_VERSION = 14
const queueMigration = migrations.find(({ name }) => name === 'agent-queue-recipes')!

it('ajoute la file et les recettes à une base déjà migrée jusqu’à la version précédente', () => {
  const db = new DatabaseSync(':memory:')
  db.exec('PRAGMA foreign_keys = ON')
  migrate(db, migrations.slice(0, PREVIOUS_VERSION))
  db.prepare("INSERT INTO projects (id, path, git_dir, name, added_at) VALUES ('p', '/p', '/p/.git', 'p', 1)").run()
  expect(queueMigration.version).toBe(PREVIOUS_VERSION + 1)

  migrate(db, migrations)

  expect(db.prepare('SELECT COUNT(*) AS n FROM projects').get()).toEqual({ n: 1 })
  db.prepare("INSERT INTO agent_sessions (id, agent, cwd, state, created_at, updated_at) VALUES ('s', 'codex', '/p', 'done', 1, 1)").run()
  db.prepare("INSERT INTO agent_prompt_queue (session_id, position, body) VALUES ('s', 1, 'suite')").run()
  db.prepare("DELETE FROM agent_sessions WHERE id = 's'").run()
  expect(db.prepare('SELECT COUNT(*) AS n FROM agent_prompt_queue').get()).toEqual({ n: 0 })
})
