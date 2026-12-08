import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import type { AgentCredits } from '../../../shared/credits'
import type { AgentInfo } from './agent-store'
import { CreditsPanel } from './CreditsPanel'

const session: [string, AgentInfo] = ['terminal', {
  sessionId: 'session', agent: 'claude-code', title: 'Claude Code · alpha', startedAt: 0, state: 'done', exited: false,
}]
const known = (usedPercent: number, resetsAt: number | null): AgentCredits =>
  ({ agent: 'claude-code', status: 'known', windows: [{ usedPercent, resetsAt, windowMinutes: 300 }], checkedAt: 1 })
const render = (credits: AgentCredits) =>
  renderToStaticMarkup(<CreditsPanel credits={[credits]} scheduled={[]} sessions={[session]} onRefresh={() => {}} onArm={() => {}} onCancel={() => {}} />)

it.each([
  ['inconnu', { agent: 'claude-code', status: 'unknown', reason: 'Aucune limite reçue', checkedAt: null } as AgentCredits],
  ['suffisant', known(42, 1_000)],
  ['épuisé sans heure annoncée', known(100, null)],
])('n’affiche pas le bouton de reprise quand le quota est %s', (_label, credits) => {
  expect(render(credits)).not.toContain('Reprendre')
})

it('affiche le bouton de reprise, actif, quand le quota est épuisé avec une heure annoncée', () => {
  const html = render(known(100, 1_000))
  expect(html).toContain('Reprendre Claude Code · alpha à l’heure annoncée')
  expect(html).not.toContain('disabled')
})
