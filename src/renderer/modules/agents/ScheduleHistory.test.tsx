import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import type { ScheduledPrompt } from '../../../shared/schedule'

// Le store des agents s'abonne au preload dès son import : la table n'en a pas besoin.
vi.mock('./agent-store', () => ({ agentStore: {} }))
const { ScheduleHistoryTable } = await import('./ScheduleHistory')

const item = (fields: Partial<ScheduledPrompt>): ScheduledPrompt => ({
  id: 1, sessionId: 's', kind: 'prompt', prompt: 'Relis la PR', runAt: 1_000, createdAt: 0, state: 'sent', detail: null,
  startedAt: 1_000, endedAt: null, result: null, ...fields,
})
const render = (scheduled: ScheduledPrompt[]) =>
  renderToStaticMarkup(<ScheduleHistoryTable scheduled={scheduled} titles={new Map([['s', 'Claude Code · alpha']])} onCancel={() => {}} onInterrupt={() => {}} />)

it('liste chaque exécution avec son début, sa fin et son résultat', () => {
  const html = render([
    item({ id: 1 }),
    item({ id: 2, kind: 'resume', sessionId: 'fermée', endedAt: 13_000, result: 'done' }),
    item({ id: 3, state: 'pending', startedAt: null }),
    item({ id: 4, state: 'failed', endedAt: 1_000, detail: 'PTY fermé' }),
  ])
  expect(html).toContain('En cours')
  expect(html).toContain('Interrompre')
  expect(html).toContain('Terminé')
  expect(html).toContain('12 s')
  expect(html).toContain('Reprise')
  expect(html).toContain('Session fermée')
  expect(html).toContain('Annuler')
  expect(html).toContain('PTY fermé')
  expect(html.match(/<tr/g)).toHaveLength(5)
})

it('dit qu’aucune exécution n’est enregistrée', () => {
  expect(render([])).toContain('Aucune exécution programmée')
})
