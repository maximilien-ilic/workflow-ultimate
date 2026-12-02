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

it('affiche le modèle sur sa propre ligne, hors du texte tronqué qui précède l’état', () => {
  const model = 'un-modele-vraiment-tres-long-pour-le-badge-de-la-mascotte'
  const html = render(session({ model }))
  expect(html).toContain(`<small class="city-badge-model">${model}</small>`)
  const truncated = [...html.matchAll(/<span class="city-badge-name">(.*?)<\/span>/g)].map(([, text]) => text)
  expect(truncated.join('')).not.toContain(model)
  expect(html).toContain('<span> · travaille</span>')
})

it('n’affiche aucun modèle quand il est inconnu', () => {
  expect(render(session())).not.toContain('city-badge-model')
})
