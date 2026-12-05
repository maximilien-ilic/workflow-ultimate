import { DatabaseSync } from 'node:sqlite'
import { expect, it } from 'vitest'
import { migrate } from '../db'
import { migrations } from './index'

const PREVIOUS_VERSION = 18
const idsMigration = migrations.find(({ name }) => name === 'agent-queue-unique-ids')!

it('garde les files existantes et ne réutilise plus l’id de la dernière entrée supprimée', () => {
  const db = new DatabaseSync(':memory:')
  db.exec('PRAGMA foreign_keys = ON')
  migrate(db, migrations.slice(0, PREVIOUS_VERSION))
  db.prepare("INSERT INTO agent_sessions (id, agent, cwd, state, created_at, updated_at) VALUES ('s', 'codex', '/p', 'done', 1, 1)").run()
  db.prepare("INSERT INTO agent_prompt_queue (session_id, position, body) VALUES ('s', 1, 'un'), ('s', 2, 'deux')").run()
  expect(idsMigration.version).toBe(PREVIOUS_VERSION + 1)

  migrate(db, migrations)

  expect(db.prepare('SELECT id, session_id AS sessionId, position, body FROM agent_prompt_queue ORDER BY id').all()).toEqual([
    { id: 1, sessionId: 's', position: 1, body: 'un' },
    { id: 2, sessionId: 's', position: 2, body: 'deux' },
  ])
  db.prepare('DELETE FROM agent_prompt_queue WHERE id = 2').run()
  db.prepare("INSERT INTO agent_prompt_queue (session_id, position, body) VALUES ('s', 2, 'trois')").run()
  expect(db.prepare("SELECT id FROM agent_prompt_queue WHERE body = 'trois'").get()).toEqual({ id: 3 })
  expect(db.prepare("SELECT 1 AS found FROM sqlite_master WHERE name = 'agent_prompt_queue_session'").get()).toEqual({ found: 1 })
  db.prepare("DELETE FROM agent_sessions WHERE id = 's'").run()
  expect(db.prepare('SELECT COUNT(*) AS n FROM agent_prompt_queue').get()).toEqual({ n: 0 })
})
