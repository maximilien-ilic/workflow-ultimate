import { expect, it } from 'vitest'
import { pointsOfSession } from './checkpoint-view'

const loaded = { sessionId: 'A', points: [{ id: '000001', createdAt: 1 }], unsaved: true }

it('ne propose que les points chargés pour la session affichée', () => {
  expect(pointsOfSession(loaded, 'A')).toEqual(loaded)
  expect(pointsOfSession(loaded, 'B')).toBeNull() // B charge encore : les points de A ne sont pas actionnables
  expect(pointsOfSession(null, 'A')).toBeNull()
})
