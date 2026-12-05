import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { openDatabase } from './db'
import { migrations } from './migrations'

let dir: string
beforeEach(() => (dir = mkdtempSync(join(tmpdir(), 'wu-migration-schedule-'))))
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const SCHEDULE_MIGRATION = 'schedule-and-activity'

it('ajoute la programmation à une base déjà migrée sans toucher aux données existantes', () => {
  const index = migrations.findIndex(({ name }) => name === SCHEDULE_MIGRATION)
  const file = join(dir, 'app.db')
  const old = openDatabase(file, migrations.slice(0, index))
  old.prepare("INSERT INTO agent_sessions (id, agent, cwd, state, created_at, updated_at) VALUES ('s', 'claude-code', '/w', 'done', 1, 1)").run()
  old.close()

  const db = openDatabase(file, migrations)
  const raw = new DatabaseSync(file)
  const tables = (raw.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map((t) => t.name)
  raw.close()

  expect(tables).toEqual(expect.arrayContaining(['scheduled_prompts', 'activity_log']))
  expect(db.prepare('SELECT id FROM agent_sessions').all()).toEqual([{ id: 's' }])
  db.close()
})

it('refuse deux reprises en attente pour la même session', () => {
  const db = openDatabase(join(dir, 'app.db'), migrations)
  db.prepare("INSERT INTO agent_sessions (id, agent, cwd, state, created_at, updated_at) VALUES ('s', 'claude-code', '/w', 'done', 1, 1)").run()
  const insert = db.prepare("INSERT INTO scheduled_prompts (session_id, kind, prompt, run_at, state, created_at) VALUES ('s', 'resume', 'go', 1, 'pending', 1)")
  insert.run()
  expect(() => insert.run()).toThrow(/UNIQUE/)
  db.close()
})
