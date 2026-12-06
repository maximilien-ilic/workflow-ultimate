import { DatabaseSync } from 'node:sqlite'
import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'
import { migrate } from '../shell/db'
import { migrations } from '../shell/migrations'
import { promptLibrary } from './library'

test('recherche littérale, suppression, expiration et désactivation de l’historique', () => {
  const db = new DatabaseSync(':memory:')
  db.exec(readFileSync('src/main/modules/shell/migrations/014-prompt-library.sql', 'utf8'))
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

test('la migration 014 conserve les projets de la version 013 et initialise le composeur une fois', () => {
  using db = new DatabaseSync(':memory:')
  migrate(db, migrations.filter(m => m.version <= 13))
  db.exec("INSERT INTO projects(id, path, git_dir, name, added_at) VALUES ('p', '/repo', '/repo/.git', 'Avant', 1)")
  migrate(db, migrations.filter(m => m.version <= 14))
  migrate(db, migrations.filter(m => m.version <= 14))
  expect(db.prepare('PRAGMA user_version').get()).toMatchObject({ user_version: 14 })
  expect(db.prepare('SELECT name FROM projects WHERE id=?').get('p')).toMatchObject({ name: 'Avant' })
  expect(promptLibrary(db).catalog().templates).toHaveLength(6)
})

test('une vue périmée ne supprime pas une entrée créée après la suppression de l’ancienne', () => {
  using db = new DatabaseSync(':memory:')
  migrate(db, migrations)
  const library = promptLibrary(db)
  library.remember('ancien')
  const firstView = library.search('')
  const secondView = library.search('')
  library.remove(firstView[0]!.id)
  library.remember('nouveau')
  expect(library.search('')[0]!.id).not.toBe(secondView[0]!.id)
  library.remove(secondView[0]!.id)
  expect(library.search('').map(entry => entry.body)).toEqual(['nouveau'])
})

test('la migration d’historique conserve les entrées et les préférences existantes', () => {
  using db = new DatabaseSync(':memory:')
  migrate(db, migrations.filter(m => m.version <= 17))
  db.exec("INSERT INTO prompt_history(id, body, created) VALUES (3, 'gardé', unixepoch()), (7, 'aussi', unixepoch())")
  db.exec('UPDATE prompt_preferences SET enabled=0, days=7')
  migrate(db, migrations)
  const library = promptLibrary(db)
  expect(db.prepare('SELECT id, body FROM prompt_history ORDER BY id').all()).toEqual([
    { id: 3, body: 'gardé' }, { id: 7, body: 'aussi' },
  ])
  expect(library.catalog()).toMatchObject({ enabled: false, days: 7 })
})
