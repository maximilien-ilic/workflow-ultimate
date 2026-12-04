import { DatabaseSync } from 'node:sqlite'
import { expect, it } from 'vitest'
import type { SessionHit } from '../../../shared/ipc'
import { linkSessions } from './ipc'

const hit = (source: SessionHit['source'], id: string): SessionHit => ({
  source, id, project: 'p', date: '2026-12-04T00:00:00.000Z', excerpt: 'x',
})

it('links journal hits to the app session that owns them', () => {
  const db = new DatabaseSync(':memory:')
  db.exec('CREATE TABLE agent_sessions (id TEXT, external_id TEXT)')
  db.exec("INSERT INTO agent_sessions VALUES ('claude-app', NULL), ('codex-app', 'thread-1')")
  const linked = linkSessions(db, [
    hit('claude-code', 'claude-app'), hit('codex', 'thread-1'), hit('codex', 'foreign'), hit('terminal', 'pane'),
  ])
  expect(linked.map(({ sessionId }) => sessionId)).toEqual(['claude-app', 'codex-app', undefined, undefined])
})
