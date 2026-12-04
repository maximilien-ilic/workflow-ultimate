import { expect, it } from 'vitest'
import { fixCiPrompt, fixSelectionPrompt, MAX_SELECTION_CHARACTERS } from './fix-error-prompt'

it('prépare un prompt depuis la sélection en gardant la fin d’une longue sortie', () => {
  const prompt = fixSelectionPrompt(`${'a'.repeat(MAX_SELECTION_CHARACTERS)}\nTypeError: x is undefined \n`)
  expect(prompt).toContain('TypeError: x is undefined')
  expect(prompt).not.toContain('a'.repeat(MAX_SELECTION_CHARACTERS))
  expect(() => fixSelectionPrompt('  \n')).toThrow(/Sélectionnez/)
})

it('nomme la PR et chaque vérification en échec', () => {
  const prompt = fixCiPrompt({ title: 'Ma PR', url: 'https://github.com/o/r/pull/2', failing: ['lint', 'e2e'] })
  expect(prompt).toMatch(/Ma PR[\s\S]*pull\/2[\s\S]*- lint\n- e2e/)
  expect(() => fixCiPrompt({ title: 't', url: 'u', failing: [] })).toThrow(/Aucune vérification/)
})
