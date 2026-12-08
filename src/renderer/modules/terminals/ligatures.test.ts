import { expect, it } from 'vitest'
import { ligatureRanges } from './ligatures'

it('repère les séquences de programmation, la plus longue d’abord', () => {
  expect(ligatureRanges('a === b')).toEqual([[2, 5]])
  expect(ligatureRanges('x => y !== z')).toEqual([[2, 4], [7, 10]])
  expect(ligatureRanges('a -> b <= c')).toEqual([[2, 4], [7, 9]])
  expect(ligatureRanges('if (a && b) // ok')).toEqual([[6, 8], [12, 14]])
})

it('ne joint rien dans un texte sans séquence ni à cheval sur deux séquences', () => {
  expect(ligatureRanges('bonjour le monde')).toEqual([])
  expect(ligatureRanges('=====')).toEqual([[0, 3], [3, 5]])
  expect(ligatureRanges('')).toEqual([])
})
