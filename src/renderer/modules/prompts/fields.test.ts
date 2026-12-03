import { expect, test } from 'vitest'
import { editFields, templateFields, missingField, structure } from './fields'

test('Tab ignore les crochets libres et les champs remplis', () => {
  const text = 'Test [0] [fichier] [cas]'
  const fields = templateFields(text, ['[fichier]', '[cas]'])
  expect(missingField(text, fields, 0)).toEqual([9, 18])
  expect(missingField(text, fields, 18)).toEqual([19, 24])
  expect(missingField(text, fields, 24)).toBeNull()
  const filled = text.replace('[fichier]', 'tests[0]')
  expect(missingField(filled, editFields(fields, text, filled, 17), 0)).toEqual([18, 23])
  expect(structure('Changer le titre')).toContain('Objectif : Changer le titre')
})

test('effacer un champ ou le remplacer par une espace le laisse obligatoire', () => {
  const text = 'Lire [fichier].'
  const fields = templateFields(text, ['[fichier]'])
  for (const value of ['', ' ']) {
    const next = text.replace('[fichier]', value)
    const edited = editFields(fields, text, next, 5 + value.length)
    expect(missingField(next, edited, 0)).toEqual([5, 5 + value.length])
    const filled = next.replace(value + '.', 'a.ts.')
    expect(missingField(filled, editFields(edited, next, filled, 9), 0)).toBeNull()
  }
})
