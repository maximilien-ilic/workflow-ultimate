import { DatabaseSync } from 'node:sqlite'
import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'
import { promptLibrary } from './library'

test('recherche littérale, suppression, expiration et désactivation de l’historique', () => {
  const db = new DatabaseSync(':memory:')
  db.exec(readFileSync('src/main/modules/shell/migrations/013-prompt-library.sql', 'utf8'))
  const library = promptLibrary(db)
  library.remember('100% prêt')
  library.remember('autre')
  expect(library.search('%')).toHaveLength(1)
  library.remove(library.search('%')[0]!.id)
  expect(library.search('%')).toEqual([])
  db.exec('UPDATE prompt_history SET created = 0')
  expect(library.search('')).toEqual([])
  library.configure(false, 7)
  library.remember('privé')
  expect(library.search('')).toEqual([])
  expect(library.catalog().enabled).toBe(false)
  expect(library.catalog().templates).toHaveLength(6)
  db.close()
})
