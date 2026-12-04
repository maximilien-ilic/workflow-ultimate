import { DatabaseSync } from 'node:sqlite'
import type { IpcMainInvokeEvent } from 'electron'
import { expect, it, vi } from 'vitest'
import type { SessionHit, SessionSearchResult } from '../../../shared/ipc'
import { handle } from '../shell/ipc'
import { linkSessions, registerSessionSearch } from './ipc'
import { searchSessions } from './session-search'

vi.mock('../shell/ipc', () => ({ handle: vi.fn() }))
vi.mock('./session-search', { spy: true })

const hit = (source: SessionHit['source'], id: string): SessionHit => ({
  source, id, project: 'p', date: '2026-12-04T00:00:00.000Z', excerpt: 'x',
})

it('cancels the running search and starts only the latest request after cleanup', async () => {
  using db = new DatabaseSync(':memory:')
  db.exec('CREATE TABLE agent_sessions (id TEXT, external_id TEXT)')
  const empty = { hits: [], unavailable: false }
  let finish!: (result: SessionSearchResult) => void
  const pending = new Promise<SessionSearchResult>((resolve) => { finish = resolve })
  const search = vi.mocked(searchSessions).mockReturnValueOnce(pending).mockResolvedValue(empty)
  registerSessionSearch(db, '/scrollback')
  const handler = vi.mocked(handle).mock.lastCall?.[1]
  if (!handler) throw new Error('Canal de recherche absent')
  const invoke = (query: string) => handler({ query }, {} as IpcMainInvokeEvent)

  const first = invoke('first')
  await vi.waitFor(() => expect(search).toHaveBeenCalledTimes(1))
  const next = invoke('next')
  const latest = invoke('latest')
  const aborted = search.mock.calls[0]?.[3]?.aborted
  const inFlight = search.mock.calls.map(([query]) => query)

  finish(empty)
  await Promise.all([first, next, latest])
  expect(aborted).toBe(true)
  expect(inFlight).toEqual(['first'])
  expect(search.mock.calls.map(([query]) => query)).toEqual(['first', 'latest'])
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
