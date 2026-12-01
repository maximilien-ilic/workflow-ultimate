import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { migrate } from '../shell/db'
import { migrations } from '../shell/migrations'
import { createAgentBubbles } from './bubbles'

const sessionId = 'session-1'
let db: DatabaseSync

beforeEach(() => {
  db = new DatabaseSync(':memory:', { enableForeignKeyConstraints: true })
  migrate(db, migrations)
  db.prepare(
    "INSERT INTO agent_sessions (id, agent, cwd, state, created_at, updated_at) VALUES (?, 'codex', '/repo', 'done', 0, 0)",
  ).run(sessionId)
})
afterEach(() => db.close())

it('ajoute puis retire des bulles conservées par session', () => {
  const bubbles = createAgentBubbles(db)
  const [added] = bubbles.add({ sessionId, kind: 'bravo', text: '<b>Bravo</b>' })
  expect(added).toMatchObject({ sessionId, kind: 'bravo', text: '<b>Bravo</b>' })
  expect(bubbles.remove(added!.id)).toEqual([])
})

it('supprime les bulles avec leur session et refuse un texte trop long', () => {
  const bubbles = createAgentBubbles(db)
  bubbles.add({ sessionId, kind: 'note', text: 'Rappel' })
  expect(() => bubbles.add({ sessionId, kind: 'note', text: 'x'.repeat(61) })).toThrow()
  db.prepare('DELETE FROM agent_sessions WHERE id = ?').run(sessionId)
  expect(bubbles.list()).toEqual([])
})
