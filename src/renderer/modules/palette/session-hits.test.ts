import { expect, it, vi } from 'vitest'
import type { SessionHit } from '../../../shared/ipc'
import { sessionHitCommands } from './session-hits'

const hit: SessionHit = {
  source: 'claude-code', id: 'a', sessionId: 'app', project: 'demo',
  date: '2026-12-04T10:20:30.000Z', excerpt: 'migration ratée',
}

it('shows session, project, date and excerpt, and opens linked sessions', () => {
  const open = vi.fn()
  const [command] = sessionHitCommands([hit], open)
  expect(command?.title).toBe('Claude Code · demo · 2026-12-04 · migration ratée')
  command?.run()
  expect(open).toHaveBeenCalledWith(hit)
})

it('marks hits that cannot be opened and leaves them inert', () => {
  const open = vi.fn()
  const [command] = sessionHitCommands([{ ...hit, sessionId: undefined }], open)
  expect(command?.title).toContain('hors de l’appli')
  command?.run()
  expect(open).not.toHaveBeenCalled()
})
