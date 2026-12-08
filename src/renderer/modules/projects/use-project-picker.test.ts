import { expect, it } from 'vitest'
import { mergeOffers, type InitOffer } from './use-project-picker'

const offer = (path: string): InitOffer => ({ path, repoRoot: null })
const closeFirst = (queue: InitOffer[]) => queue.slice(1)

it('fermer A atteint B quand les refus A, A, B arrivent ensemble ou en deux fois', () => {
  const queue = mergeOffers(mergeOffers([], [offer('/a'), offer('/a')]), [offer('/a'), offer('/b')])
  expect(queue.map((item) => item.path)).toEqual(['/a', '/b'])
  expect(closeFirst(queue)[0]?.path).toBe('/b')
})

it('accepte une nouvelle demande pour A une fois la proposition retirée', () => {
  const queue = closeFirst(mergeOffers([], [offer('/a')]))
  expect(mergeOffers(queue, [offer('/a')]).map((item) => item.path)).toEqual(['/a'])
})
