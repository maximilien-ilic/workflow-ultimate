import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import type { AgentSession } from '../../../shared/ipc'
import { BadgeText } from './AgentBadge'

// Le magasin d'agents écoute `window.wu` dès son import : seul `stateLabel` sert ici.
vi.mock('../agents/agent-store', () => ({ stateLabel: { working: { icon: '●', text: 'travaille' } } }))

const session = (extra: Partial<AgentSession> = {}): AgentSession => ({
  id: 's1', agent: 'codex', cwd: '/repo', state: 'working', terminalId: null, updatedAt: 0, ...extra,
})
const render = (value: AgentSession) =>
  renderToStaticMarkup(<BadgeText session={value} name="Sorrel" species="renard" />)

it('affiche le modèle connu à côté de l’agent, avant l’état', () => {
  const html = render(session({ model: 'gpt-6.2-sol' }))
  expect(html).toContain('Codex · gpt-6.2-sol')
  expect(html.indexOf('gpt-6.2-sol')).toBeLessThan(html.indexOf('travaille'))
})

it('n’affiche aucun modèle quand il est inconnu', () => {
  expect(render(session())).not.toContain('gpt')
})
