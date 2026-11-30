import { expect, it } from 'vitest'
import type { AgentActivity, AgentState } from '../../../shared/ipc'
import { createActivityDestinations, minimumActivityDuration } from './activity-destinations'
import type { CityAgent } from './city-data'

function agent(activity?: AgentActivity, state: AgentState = 'working'): CityAgent {
  return { session: { id: 'a', agent: 'claude-code', state, cwd: '/tree', terminalId: 'tty', updatedAt: 0 }, activity }
}

it('attend une activité stable avant de quitter le chantier et évite les allers-retours', () => {
  const resolve = createActivityDestinations()
  expect(resolve([agent('tests')], 0).places.size).toBe(0)
  expect(resolve([agent('review')], 500).places.size).toBe(0)
  expect(resolve([agent('tests')], 1000)).toMatchObject({ places: new Map(), delay: minimumActivityDuration })
  const settled = 1000 + minimumActivityDuration
  expect(resolve([agent('tests')], settled).places.get('a')).toBe('observatory')
  expect(resolve([agent('review')], settled + 10).places.get('a')).toBe('observatory')
  expect(resolve([agent('review')], settled + 10 + minimumActivityDuration).places.get('a')).toBe('lighthouse')
  expect(resolve([agent('code')], settled + 20 + minimumActivityDuration).places.get('a')).toBe('lighthouse')
  expect(resolve([agent('code')], settled + 20 + 2 * minimumActivityDuration).places.has('a')).toBe(false)
})

it.each([agent(), agent('tests', 'waiting'), agent('tests', 'done'), agent('tests', 'error')])(
  'oublie le bâtiment dès la fin de l’activité ou du travail',
  (ended) => {
    const resolve = createActivityDestinations()
    resolve([agent('tests')], 0)
    expect(resolve([agent('tests')], minimumActivityDuration).places.size).toBe(1)
    expect(resolve([ended], minimumActivityDuration + 1)).toEqual({ places: new Map(), delay: undefined })
  },
)
