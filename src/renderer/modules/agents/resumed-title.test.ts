import { expect, it } from 'vitest'
import { resumedTitle } from './resumed-title'

it('ajoute « (reprise) » une seule fois', () => {
  expect(resumedTitle('Claude Code · alpha')).toBe('Claude Code · alpha (reprise)')
  expect(resumedTitle(resumedTitle('Claude Code · alpha'))).toBe('Claude Code · alpha (reprise)')
})
