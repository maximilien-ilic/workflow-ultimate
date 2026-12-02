import { expect, it } from 'vitest'
import { autoSpeech, shownBubble } from './bubbles'

const note = { id: 1, sessionId: 's', kind: 'bravo', text: 'Bien joué' } as const

it('choisit une phrase fixe selon l’état et l’activité', () => {
  expect(autoSpeech('working', 'tests')).toBe('On vérifie tout ça')
  expect(autoSpeech('working')).toBe('Je m’en occupe')
  expect(autoSpeech('waiting', 'code')).toBe('J’attends ta réponse')
})

it('garde la bulle neutre quand l’agent attend, sinon la dernière note', () => {
  expect(shownBubble('waiting', undefined, [note])).toEqual({ kind: 'auto', text: 'J’attends ta réponse' })
  expect(shownBubble('done', undefined, [note])).toEqual({ kind: 'bravo', text: 'Bien joué' })
  expect(shownBubble('done', undefined, [])).toEqual({ kind: 'auto', text: 'Terminé, je souffle' })
})
