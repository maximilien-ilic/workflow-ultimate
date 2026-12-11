import { DatabaseSync } from 'node:sqlite'
import { expect, it } from 'vitest'
import { migrate } from '../db'
import { migrations } from './index'

const migration = migrations.find(({ name }) => name === 'scheduled-runs')!

it('ajoute le début, la fin et le résultat de chaque exécution programmée', () => {
  using db = new DatabaseSync(':memory:')
  db.exec('PRAGMA foreign_keys = ON')
  migrate(db, migrations.filter(({ version }) => version < migration.version))
  expect(db.prepare('PRAGMA user_version').get()).toEqual({ user_version: 26 })
  db.prepare("INSERT INTO agent_sessions (id, agent, cwd, state, created_at, updated_at) VALUES ('s', 'codex', '/w', 'done', 1, 1)").run()
  db.prepare(`INSERT INTO scheduled_prompts (session_id, kind, prompt, run_at, state, created_at)
    VALUES ('s', 'prompt', 'go', 2, 'sent', 1)`).run()

  migrate(db, migrations.filter(({ version }) => version <= migration.version))
  expect(db.prepare('PRAGMA user_version').get()).toEqual({ user_version: 27 })

  // Un envoi antérieur garde son état, sans heures d'exécution connues.
  expect(db.prepare('SELECT state, started_at AS startedAt, ended_at AS endedAt, result FROM scheduled_prompts').get())
    .toEqual({ state: 'sent', startedAt: null, endedAt: null, result: null })
  for (const result of ['done', 'error', 'interrupted'])
    expect(() => db.prepare('UPDATE scheduled_prompts SET started_at = 3, ended_at = 4, result = ?').run(result)).not.toThrow()
  expect(() => db.prepare("UPDATE scheduled_prompts SET result = 'perdu'").run()).toThrow()
})
