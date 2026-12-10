import { expect, it } from 'vitest'
import { closeTab, openTabs } from './file-tabs'

it('ouvre les fichiers à la suite sans doublon et sélectionne le premier demandé', () => {
  expect(openTabs({ paths: ['a'], current: null }, ['b', 'a', 'c'])).toEqual({ paths: ['a', 'b', 'c'], current: 'b' })
})

it('ne change rien quand aucun fichier n’est demandé', () => {
  const state = { paths: ['a'], current: null }
  expect(openTabs(state, [])).toBe(state)
})

it('ferme l’onglet actif en revenant au diff, un autre onglet sans changer la sélection', () => {
  expect(closeTab({ paths: ['a', 'b'], current: 'a' }, 'a')).toEqual({ paths: ['b'], current: null })
  expect(closeTab({ paths: ['a', 'b'], current: 'a' }, 'b')).toEqual({ paths: ['a'], current: 'a' })
})
